// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  LineSegments,
  Material,
  Matrix4,
  Mesh,
  Sphere,
  Vector3,
} from "three";
import { finishOf } from "@core/ldraw/colors";
import { GHOST, GHOST_FINISH, GHOST_MIX, LEVEL_STEP, lineUniforms, shadowDepthMaterial } from "./materials";
import { SKY_LAYER } from "./SkyOcclusion";
import { TriangleOrder, eyeIn } from "./triangleOrder";
import { SUN_FILTER_LAYER } from "./volume/sunShadow";
import type { ColorDef, LodData, MeshData, PartGeometryData } from "@core/types";
import { bendTable, bendsOf, type Bent, type PieceRange } from "./bend";

/** Attribute names of SharedAttributes.bevel (read in materials.ts). */
const BEVEL_ATTRIBUTES = ["bevelD0", "bevelD1", "bevelS0", "bevelS1"];

function write2(a: Float32Array, o: number, v: [number, number]) {
  a[o] = v[0];
  a[o + 1] = v[1];
}

/** A colour faded as copies outside the submodel being edited are (see GHOST in materials.ts). */
const ghostOf = (rgb: readonly number[]): [number, number, number] => [
  rgb[0] + (GHOST - rgb[0]) * GHOST_MIX,
  rgb[1] + (GHOST - rgb[1]) * GHOST_MIX,
  rgb[2] + (GHOST - rgb[2]) * GHOST_MIX,
];

/** A ghosted transparent colour: a colour of its own (its own code), as transparent materials are made per colour. */
const ghostDef = (c: ColorDef): ColorDef => ({
  ...c,
  code: c.code + 1_000_000,
  rgb: ghostOf(c.rgb),
  edge: ghostOf(c.edge),
  alpha: c.alpha * 0.5,
  material: "plastic",
});

/**
 * A transparent colour at a depth level above 0: its alpha carries the level
 * (see DEPTH_BIAS in materials.ts), so its material (made per code and alpha)
 * draws it nearer.
 */
const levelDef = (c: ColorDef, level: number): ColorDef => (level === 0 ? c : { ...c, alpha: c.alpha + level * LEVEL_STEP });

function write4(a: Float32Array, o: number, rgb: [number, number, number], alpha = 1) {
  a[o] = rgb[0];
  a[o + 1] = rgb[1];
  a[o + 2] = rgb[2];
  a[o + 3] = alpha;
}

export interface Placement {
  /** The copy's key in the document (see core/document/flatten.ts); absent for studs and the ground. */
  key?: string;
  matrix: Matrix4;
  color: number;
  /** 0..1, fixed per copy (kept when it moves; its studs share it): drives colour variation */
  seed: number;
  /**
   * For a stud: the part copy it sits on (its placement matrix and the
   * part's bounds), so a transparent stud is depth-sorted with that brick
   * (see TransparentLayer.set).
   */
  parent?: { matrix: Matrix4; sphere: Sphere };
  /** For a stud: the key of the part copy it sits on (it is ghosted with it). */
  owner?: string;
}

/**
 * Real bricks vary slightly from moulding batch to batch: a little lighter or
 * darker, more or less saturated, warmer or cooler. Writes `rgb` (linear)
 * varied by `seed` into `a` at `o`. `amount` 1 is subtle: about +/-2% in
 * lightness, so a wall of one colour looks assembled from real bricks
 * without any brick looking like the wrong colour.
 */
function writeVaried(a: Float32Array, o: number, rgb: [number, number, number], seed: number, amount: number) {
  // Three independent values in [-1, 1] from the seed (fract of large multiples: cheap,
  // as this runs for every copy whenever the detail levels are rewritten).
  const h = (k: number) => {
    const x = seed * k;
    return (x - Math.floor(x)) * 2 - 1;
  };
  const light = 1 + 0.06 * amount * h(9301.123);
  const sat = 1 + 0.1 * amount * h(4973.871);
  const warm = 0.02 * amount * h(7919.337);
  const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  const tint = [1 + warm, 1, 1 - warm];
  for (let k = 0; k < 3; k++) {
    const v = (lum + (rgb[k] - lum) * sat) * light * tint[k];
    a[o + k] = Math.min(Math.max(v, 0), 1);
  }
  a[o + 3] = 1;
}

/**
 * Materials etc. from the Viewer. The material getters return the current
 * renderer's (editor or realistic); call PartBatch.applyStyle after switching.
 */
export interface BatchContext {
  colorOf(code: number): ColorDef;
  /** Whether a copy (by key) is outside the submodel being edited, and drawn faded. */
  isGhost(key: string | undefined): boolean;
  /**
   * A copy's (by key) depth level: how much nearer it is drawn where it
   * shares a plane with others (see DEPTH_BIAS in materials.ts). 0 for most.
   */
  depthLevel(key: string | undefined): number;
  /** true: realistic renderer (rounded-edge geometry, physical materials) */
  readonly realistic: boolean;
  /** Per-copy colour variation of opaque parts, 0 = exact colours (realistic renderer only). */
  readonly colorVariation: number;
  opaqueMaterial: Material;
  /** for transparent copies drawn as individual meshes (`printed`: the part has texmaps) */
  transparentMaterial(color: ColorDef, printed?: boolean): Material | Material[];
  /** for transparent copies drawn as one sorted InstancedMesh (`printed`: the part has texmaps) */
  transparentInstancedMaterial(printed?: boolean): Material | Material[];
  lineMaterial: Material;
  condMaterial: Material;
}

/**
 * Up to this many copies in a transparent layer are drawn as separate meshes,
 * so three.js sorts them exactly against every other transparent object.
 * Above it, they become one InstancedMesh whose instances we sort ourselves.
 */
const MAX_INDIVIDUAL_TRANSPARENT = 32;

interface SharedAttributes {
  position: BufferAttribute;
  normal: BufferAttribute;
  vcol: BufferAttribute;
  vfin: BufferAttribute;
  /** Texmaps' (u, v, layer + 1) per vertex (see MeshData.texcoords), for a part with any. */
  vtex?: BufferAttribute;
  /** null for the realistic renderer's non-indexed geometry */
  index: BufferAttribute | null;
  /** realistic only: per-corner rounded-edge data (see MeshData.bevel) */
  bevel?: BufferAttribute[];
  box: Box3;
  sphere: Sphere;
}

/**
 * Non-indexed copy of a mesh for the realistic renderer: one vertex per
 * triangle corner, in index order, so the shader can tell corners apart
 * (gl_VertexID % 3) and every triangle carries its own rounded-edge data.
 * Built the first time the realistic renderer is used.
 */
function realisticShared(m: MeshData, box: Box3, sphere: Sphere): SharedAttributes {
  const idx = m.indices;
  const n = idx.length;
  const pos = new Float32Array(n * 3),
    nor = new Float32Array(n * 3);
  const col = new Float32Array(n * 4),
    fin = new Float32Array(n * 4);
  const tex = m.texcoords ? new Float32Array(n * 3) : null;
  // 7 rounded edges per triangle (see MeshData.bevel), packed into 4 attributes and vfin's spare half
  // (WebGL has 16 attributes, and the realistic renderer's instanced parts with texmaps use them all):
  //   bevelD0 = this corner's distance to edges 0-3
  //   bevelD1 = distance to edges 4-6, and edge 3's "along" coordinate
  //   bevelS0 = codes of edges 0-3
  //   bevelS1 = codes of edges 4-6, and edge 4's along
  //   vfin.zw = edges 5-6's along (vfin.xy is the finish)
  const b = BEVEL_ATTRIBUTES.map(() => new Float32Array(n * 4));
  for (let i = 0; i < n; i++) {
    const v = idx[i];
    pos.set(m.positions.subarray(v * 3, v * 3 + 3), i * 3);
    nor.set(m.normals.subarray(v * 3, v * 3 + 3), i * 3);
    col.set(m.colors.subarray(v * 4, v * 4 + 4), i * 4);
    fin.set(m.finishes.subarray(v * 2, v * 2 + 2), i * 4);
    if (tex) tex.set(m.texcoords!.subarray(v * 3, v * 3 + 3), i * 3);
    const t = ((i / 3) | 0) * 49;
    const c = i % 3;
    const code = (k: number) => m.bevel[t + k * 7];
    const dist = (k: number) => m.bevel[t + k * 7 + 1 + c];
    const along = (k: number) => m.bevel[t + k * 7 + 4 + c];
    const j = i * 4;
    b[0].set([dist(0), dist(1), dist(2), dist(3)], j);
    b[1].set([dist(4), dist(5), dist(6), along(3)], j);
    b[2].set([code(0), code(1), code(2), code(3)], j);
    b[3].set([code(4), code(5), code(6), along(4)], j);
    fin[i * 4 + 2] = along(5);
    fin[i * 4 + 3] = along(6);
  }
  return {
    position: new BufferAttribute(pos, 3),
    normal: new BufferAttribute(nor, 3),
    vcol: new BufferAttribute(col, 4),
    vfin: new BufferAttribute(fin, 4),
    ...(tex ? { vtex: new BufferAttribute(tex, 3) } : {}),
    index: null,
    bevel: b.map((a) => new BufferAttribute(a, 4)),
    box,
    sphere,
  };
}

/** Builds (once) and caches a part's attributes for each renderer. */
class GeometrySource {
  private editor: SharedAttributes;
  private real: SharedAttributes | null = null;
  constructor(
    private readonly data: MeshData,
    box: Box3,
    sphere: Sphere,
  ) {
    this.editor = sharedOf(data, box, sphere);
  }
  get box() {
    return this.editor.box;
  }
  get sphere() {
    return this.editor.sphere;
  }
  get(realistic: boolean): SharedAttributes {
    if (!realistic) return this.editor;
    return (this.real ??= realisticShared(this.data, this.editor.box, this.editor.sphere));
  }
}

/** A geometry for an index range of a part, per renderer, created on first use. */
class RangeGeometry {
  private readonly cache: (BufferGeometry | null)[] = [null, null];
  constructor(
    readonly source: GeometrySource,
    readonly start: number,
    readonly count: number,
    /** called on each new geometry, e.g. to add instanced attributes */
    private readonly decorate: (g: BufferGeometry) => void = () => {},
  ) {}
  get(realistic: boolean): BufferGeometry {
    const k = realistic ? 1 : 0;
    let g = this.cache[k];
    if (!g) {
      g = rangeGeometry(this.source.get(realistic), this.start, this.count);
      this.decorate(g);
      this.cache[k] = g;
    }
    return g;
  }
  dispose() {
    for (const g of this.cache) g?.dispose();
  }
}

function sharedOf(m: MeshData, box: Box3, sphere: Sphere): SharedAttributes {
  return {
    position: new BufferAttribute(m.positions, 3),
    normal: new BufferAttribute(m.normals, 3),
    vcol: new BufferAttribute(m.colors, 4),
    vfin: new BufferAttribute(m.finishes, 2),
    ...(m.texcoords ? { vtex: new BufferAttribute(m.texcoords, 3) } : {}),
    index: new BufferAttribute(m.indices, 1),
    box,
    sphere,
  };
}

function meshBytes(m: MeshData) {
  return (
    m.positions.byteLength +
    m.normals.byteLength +
    m.colors.byteLength +
    m.finishes.byteLength +
    m.indices.byteLength +
    (m.texcoords?.byteLength ?? 0)
  );
}

/**
 * Stud level of detail, from the on-screen size of one stud pitch (20 LDU).
 * Level codes:
 *   0  >= LOD_LOGO px      full detail with LEGO-logo studs (realistic renderer;
 *                          the editor draws full detail)
 *   1  >= LOD_FULL px      full detail
 *   2  >= LOD_NO_STUDS px  LDraw Fast-Draw primitives (8-segment studs and cylinders)
 *   3  below               studs removed
 */
export const LOD_LOGO = 32;
export const LOD_FULL = 12;
export const LOD_NO_STUDS = 4;
/**
 * Hysteresis: a copy only switches to a coarser level once it is this much
 * (as a fraction) below the threshold, and back to a finer one once it is
 * this much above it. Zooming back and forth near a threshold then doesn't
 * make bricks flicker between levels.
 */
export const LOD_HYSTERESIS = 0.15;
const LOD_THRESHOLDS = [LOD_LOGO, LOD_FULL, LOD_NO_STUDS];

/** Detail level for `pps` px per stud, given the copy's current level. */
function lodLevel(pps: number, current: number): number {
  let l = current;
  while (l < 3 && pps < LOD_THRESHOLDS[l] * (1 - LOD_HYSTERESIS)) l++;
  while (l > 0 && pps >= LOD_THRESHOLDS[l - 1] * (1 + LOD_HYSTERESIS)) l--;
  return l;
}

/**
 * One detail level of a part: an opaque InstancedMesh of its solid triangles
 * and its instanced edge + conditional lines, each holding the copies
 * currently drawn at this level.
 */
interface Level {
  geometry: RangeGeometry;
  mesh: InstancedMesh | null;
  icol: InstancedBufferAttribute;
  ifin: InstancedBufferAttribute;
  /** placement index per opaque instance */
  slots: number[];
  lineGeo: InstancedBufferGeometry | null;
  condGeo: InstancedBufferGeometry | null;
  lines: LineSegments | null;
  cond: LineSegments | null;
  iMatrix: InstancedBufferAttribute;
  iMain: InstancedBufferAttribute;
  iEdge: InstancedBufferAttribute;
  /** per line instance: its bend table entry (see bend.ts) */
  lBend: InstancedBufferAttribute;
  lineCount: number;
}

/** A geometry over the shared vertex buffers, limited to an index range. */
function rangeGeometry(a: SharedAttributes, start: number, count: number) {
  const g = new BufferGeometry();
  g.setAttribute("position", a.position);
  g.setAttribute("normal", a.normal);
  g.setAttribute("vcol", a.vcol);
  g.setAttribute("vfin", a.vfin);
  if (a.vtex) g.setAttribute("vtex", a.vtex);
  if (a.bevel) a.bevel.forEach((b, k) => g.setAttribute(BEVEL_ATTRIBUTES[k], b));
  g.setIndex(a.index);
  g.setDrawRange(start, count);
  g.boundingBox = a.box;
  g.boundingSphere = a.sphere;
  return g;
}

const instanceWorld = new Matrix4();
const eye = new Vector3();

/**
 * Transparent copies of one index range of a part, kept in back-to-front
 * order: individual meshes for few copies, one sorted InstancedMesh for many.
 */
class TransparentLayer {
  meshes: Mesh[] = [];
  readonly instanced: InstancedMesh | null = null;
  readonly slots: number[] = [];
  /** Most copies the instanced mesh holds (unbounded with individual meshes). */
  readonly capacity: number = Infinity;

  private readonly icol: InstancedBufferAttribute | null = null;
  private readonly ifin: InstancedBufferAttribute | null = null;
  private centers = new Float32Array(0);
  private depth = new Float32Array(0);
  private order: number[] = [];
  private readonly sortedFor = new Matrix4();
  private dirty = true;

  /** for individual meshes */
  private readonly plain: RangeGeometry;
  /** for the instanced mesh: same GPU buffers plus its own colours */
  private readonly withColours: RangeGeometry | null = null;

  constructor(
    private readonly batch: PartBatch,
    source: GeometrySource,
    start: number,
    count: number,
    expectedCopies: number,
    private readonly ctx: BatchContext,
    private readonly group: Group,
  ) {
    // Each geometry draws its triangles back to front as seen (see triangleOrder.ts).
    this.plain = new RangeGeometry(source, start, count, (g) => (g.userData.order = new TriangleOrder(g)));
    if (expectedCopies > MAX_INDIVIDUAL_TRANSPARENT) {
      const icol = new InstancedBufferAttribute(new Float32Array(expectedCopies * 4), 4).setUsage(DynamicDrawUsage);
      const ifin = new InstancedBufferAttribute(new Float32Array(expectedCopies * 2), 2).setUsage(DynamicDrawUsage);
      this.icol = icol;
      this.ifin = ifin;
      this.withColours = new RangeGeometry(source, start, count, (g) => {
        g.setAttribute("icol", icol);
        g.setAttribute("ifin", ifin);
        g.userData.order = new TriangleOrder(g);
      });
      const m = new InstancedMesh(this.withColours.get(ctx.realistic), ctx.transparentInstancedMaterial(this.printed), expectedCopies);
      m.instanceMatrix.setUsage(DynamicDrawUsage);
      m.userData.batch = batch;
      // The copies' triangles in the order for the nearest copy (the last, back to front),
      // which covers most of what is behind it. Copies turned differently share it.
      m.layers.enable(SUN_FILTER_LAYER); // through which the sun shines (see sunShadow.ts)
      m.onBeforeRender = (_r, _s, camera, geometry) => {
        if (m.count === 0 || camera.userData.unordered) return;
        instanceWorld.fromArray(m.instanceMatrix.array, (m.count - 1) * 16).premultiply(m.matrixWorld);
        (geometry.userData.order as TriangleOrder | undefined)?.seenFrom(eyeIn(instanceWorld, camera, eye));
      };
      this.instanced = m;
      this.capacity = expectedCopies;
      group.add(m);
    }
  }

  private get geometry() {
    return this.plain.get(this.ctx.realistic);
  }

  get count() {
    return this.meshes.length + (this.instanced ? this.slots.length : 0);
  }

  /** Switches geometry and materials to the current renderer. */
  applyStyle() {
    if (this.instanced) {
      this.instanced.geometry = this.withColours!.get(this.ctx.realistic);
      this.instanced.material = this.ctx.transparentInstancedMaterial(this.printed);
    }
    for (const m of this.meshes) {
      m.geometry = this.geometry;
      m.material = this.materialFor(this.batch.placements[m.userData.index]);
    }
  }

  /** Material for a copy drawn as its own mesh: its colour, ghosted when outside the submodel being edited. */
  private materialFor(p: Placement): Material | Material[] {
    const c = this.ctx.colorOf(p.color);
    const def = this.ctx.isGhost(p.key ?? p.owner) ? ghostDef(c) : c;
    return this.ctx.transparentMaterial(levelDef(def, this.ctx.depthLevel(p.key ?? p.owner)), this.printed);
  }

  /** Whether the part has texmaps (see inkDepth in materials.ts). */
  private get printed(): boolean {
    return !!this.plain.source.get(false).vtex;
  }

  /** Rewrites colours (which copies are ghosted changed). */
  refreshColours() {
    for (const m of this.meshes) m.material = this.materialFor(this.batch.placements[m.userData.index]);
    this.dirty = true; // the instanced copies' colours are written when sorted
  }

  /** Replaces the set of placements drawn by this layer. */
  set(placementIndices: number[]) {
    for (const m of this.meshes) this.group.remove(m);
    this.meshes = [];
    this.slots.length = 0;
    const placements = this.batch.placements;

    if (!this.instanced) {
      for (const i of placementIndices) {
        const p = placements[i];
        const mesh = new Mesh(this.geometry, this.materialFor(p));
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(p.matrix);
        mesh.userData = { batch: this.batch, index: i, studOf: p.parent ? true : undefined };
        mesh.layers.enable(SUN_FILTER_LAYER);
        mesh.onBeforeRender = (_r, _s, camera, geometry) => {
          if (!camera.userData.unordered)
            (geometry.userData.order as TriangleOrder | undefined)?.seenFrom(eyeIn(mesh.matrixWorld, camera, eye));
        };
        if (p.parent) {
          // Transparent surfaces don't write depth, so draw order decides what
          // covers what, and three.js orders meshes by their bounding-sphere
          // centres. A stud's centre can sort behind its brick's (the far stud,
          // seen from above): the brick would then paint over it. So the stud
          // takes the brick's sphere (in its own space), which three.js uses for
          // sorting and culling, and ties go to the stud (see Viewer).
          const toStud = new Matrix4().copy(p.matrix).invert().multiply(p.parent.matrix);
          const sphere = p.parent.sphere.clone().applyMatrix4(toStud);
          (mesh as Mesh & { boundingSphere: Sphere | null }).boundingSphere = sphere;
        }
        this.meshes.push(mesh);
        this.group.add(mesh);
      }
      return;
    }

    this.slots.push(...placementIndices);
    const k = this.slots.length;
    this.instanced.count = k;
    this.instanced.visible = k > 0;
    this.centers = new Float32Array(k * 3);
    this.depth = new Float32Array(k);
    const c = this.geometry.boundingSphere!.center;
    const v = new Vector3();
    this.slots.forEach((pi, s) => {
      v.copy(c).applyMatrix4(placements[pi].matrix);
      this.centers[s * 3] = v.x;
      this.centers[s * 3 + 1] = v.y;
      this.centers[s * 3 + 2] = v.z;
    });
    this.order = this.slots.map((_, s) => s);
    this.dirty = true;
  }

  /** Re-sorts instances back-to-front. `toView` maps model space to view space. */
  sort(toView: Matrix4) {
    const tm = this.instanced;
    if (!tm || this.slots.length === 0) return;
    if (!this.dirty && this.sortedFor.equals(toView)) return;
    this.sortedFor.copy(toView);
    this.dirty = false;

    // View-space z (camera looks down -z: more negative = farther).
    const e = toView.elements;
    const cs = this.centers,
      depth = this.depth;
    for (let s = 0; s < depth.length; s++) {
      depth[s] = e[2] * cs[s * 3] + e[6] * cs[s * 3 + 1] + e[10] * cs[s * 3 + 2] + e[14];
    }
    this.order.sort((a, b) => depth[a] - depth[b]);

    const placements = this.batch.placements;
    const slots = this.slots.slice();
    const mat = tm.instanceMatrix.array as Float32Array;
    const col = this.icol!.array as Float32Array;
    const fin = this.ifin!.array as Float32Array;
    const newCenters = new Float32Array(cs.length);
    this.order.forEach((s, d) => {
      const p = placements[slots[s]];
      mat.set(p.matrix.elements, d * 16);
      const c = this.ctx.colorOf(p.color);
      const ghost = this.ctx.isGhost(p.key ?? p.owner);
      const front = this.ctx.depthLevel(p.key ?? p.owner) * LEVEL_STEP;
      if (ghost) write4(col, d * 4, ghostOf(c.rgb), c.alpha * 0.5 + front);
      else write4(col, d * 4, c.rgb, c.alpha + front);
      write2(fin, d * 2, ghost ? GHOST_FINISH : finishOf(c));
      newCenters[d * 3] = cs[s * 3];
      newCenters[d * 3 + 1] = cs[s * 3 + 1];
      newCenters[d * 3 + 2] = cs[s * 3 + 2];
      this.slots[d] = slots[s];
    });
    this.centers = newCenters;
    this.order = this.order.map((_, d) => d);

    tm.instanceMatrix.needsUpdate = true;
    this.icol!.needsUpdate = true;
    this.ifin!.needsUpdate = true;
    tm.boundingSphere = null;
  }

  pickTargets(out: Mesh[]) {
    if (this.instanced && this.instanced.count > 0) out.push(this.instanced);
    out.push(...this.meshes);
  }

  placementForHit(object: unknown, instanceId: number | undefined): number | undefined {
    if (object === this.instanced) return this.slots[instanceId!];
    if (this.meshes.includes(object as Mesh)) return (object as Mesh).userData.index as number;
    return undefined;
  }

  dispose() {
    this.plain.dispose();
    this.withColours?.dispose();
    this.instanced?.dispose();
  }
}

/**
 * Everything drawn for ONE unique part. All objects share the same vertex
 * buffers; the index buffer is split into a solid range and a "glass" range
 * (triangles with a fixed transparent colour, e.g. a window's pane).
 *
 *   levels     per detail level (full, Fast-Draw, no studs; only those that
 *              differ): opaque InstancedMesh of the solid range + edge and
 *              conditional lines, for the copies currently at that level
 *   whole      TransparentLayer, all triangles, copies in a transparent colour
 *   glass      TransparentLayer, glass range, copies in an opaque colour
 *
 * Transparent geometry is always full detail. Editing a placement only
 * rewrites this part's instance buffers.
 */
export class PartBatch {
  readonly group = new Group();
  /** Full-detail solid range; its bounds are the whole part's. */
  readonly geometry: BufferGeometry;
  readonly bytesGeometry: number;
  readonly levels: Level[] = [];
  readonly whole: TransparentLayer | null = null;
  readonly glass: TransparentLayer | null = null;

  /** Detail level 0/1/2 -> index into `levels` (levels without own geometry fall back). */
  private readonly levelOf = {
    editor: [0, 0, 0, 0],
    realistic: [0, 0, 0, 0],
  };
  /** Placements with an opaque colour, and every placement's bounding-sphere centre. */
  private opaqueIdx: number[] = [];
  /** Per placement, its bend (see bend.ts), or null; and the part's Y range the shader blends over. */
  private bent: (Bent | null)[] = [];
  /** Per placement, its bend's entry in the bend table, or 0. */
  private bendEntry = new Uint32Array(0);
  private readonly range: PieceRange;
  private centers = new Float32Array(0);
  private readonly radius: number;
  /** Part-space bounding sphere of the whole part, studs included. */
  readonly sphere: Sphere;
  /** Per placement: detail level | 4 if its lines are skipped. */
  private lod = new Uint8Array(0);
  private readonly lodFor = new Matrix4();
  private lodKey = 0;
  private lodDirty = true;
  private showEdges = true;
  private showConditional = true;

  /** Most copies the instance buffers hold. */
  readonly capacity: number;

  constructor(
    readonly data: PartGeometryData,
    readonly placements: Placement[],
    private readonly ctx: BatchContext,
    /** extra part-space bounds to include (the part's instanced studs) */
    extraBounds?: Box3,
    /** room for this many copies (at least placements.length), so adding copies needn't recreate the batch */
    capacity = 0,
    /** whether copies that meet end to end bend (see bend.ts): not for studs, whose stretched copies are cylinders */
    private readonly bends = true,
  ) {
    const n = Math.max(placements.length, capacity);
    this.capacity = n;
    const spare = n - placements.length;
    const total = data.indices.length;
    const solid = data.solidIndexCount;

    // Bounds come from the whole full-detail part (frame + glass).
    const all = new BufferGeometry();
    all.setAttribute("position", new BufferAttribute(data.positions, 3));
    all.computeBoundingBox();
    all.computeBoundingSphere();
    {
      const b = all.boundingBox!;
      this.range = { lo: b.min.y, hi: b.max.y, cx: (b.min.x + b.max.x) / 2, cz: (b.min.z + b.max.z) / 2 };
    }
    if (extraBounds && !extraBounds.isEmpty()) {
      all.boundingBox!.union(extraBounds);
      all.boundingBox!.getBoundingSphere(all.boundingSphere!);
    }
    const source = new GeometrySource(data, all.boundingBox!, all.boundingSphere!);
    this.radius = source.sphere.radius;
    this.sphere = source.sphere;
    this.geometry = rangeGeometry(source.get(false), 0, solid);

    // levels[0] is always full detail (also used for transparent copies' lines).
    let bytes = this.addLevel(data, source, n);
    // Lower detail levels, only where they differ from the level above.
    const { editor, realistic } = this.levelOf;
    [data.lod1, data.lod2].forEach((d, k) => {
      const code = k + 2;
      editor[code] = realistic[code] = editor[code - 1];
      if (!d) return;
      editor[code] = realistic[code] = this.levels.length;
      bytes += this.addLevel(d, new GeometrySource(d, source.box, source.sphere), n);
    });
    // Logo studs: realistic renderer only.
    if (data.logo) {
      realistic[0] = this.levels.length;
      bytes += this.addLevel(data.logo, new GeometrySource(data.logo, source.box, source.sphere), n);
    }
    this.bytesGeometry = bytes;

    if (total > 0) {
      const transparentCopies = placements.filter((p) => ctx.colorOf(p.color).alpha < 1).length;
      if (transparentCopies > 0) {
        this.whole = new TransparentLayer(this, source, 0, total, transparentCopies + spare, ctx, this.group);
      }
      if (total > solid) {
        this.glass = new TransparentLayer(this, source, solid, total - solid, n - transparentCopies, ctx, this.group);
      }
    }

    this.rebuild();
  }

  /** Adds the objects for one detail level; returns its geometry's byte size. */
  private addLevel(d: LodData, source: GeometrySource, n: number): number {
    const icol = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage);
    // Finish (metalness, roughness) and bend table entry.
    const ifin = new InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage);
    const geometry = new RangeGeometry(source, 0, d.solidIndexCount, (g) => {
      g.setAttribute("icol", icol);
      g.setAttribute("ifin", ifin);
    });
    let mesh: InstancedMesh | null = null;
    if (d.solidIndexCount > 0) {
      mesh = new InstancedMesh(geometry.get(this.ctx.realistic), this.opaqueMaterial, n);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // (Its shadow as it is drawn: bent, see bend.ts.)
      mesh.customDepthMaterial = shadowDepthMaterial;
      mesh.layers.enable(SKY_LAYER);
      mesh.userData.batch = this;
      mesh.count = 0;
      this.group.add(mesh);
    }

    // Per-instance data for lines, shared by both line geometries.
    const iMatrix = new InstancedBufferAttribute(new Float32Array(n * 16), 16).setUsage(DynamicDrawUsage);
    const iMain = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage);
    const iEdge = new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage);
    const lBend = new InstancedBufferAttribute(new Float32Array(n), 1).setUsage(DynamicDrawUsage);
    const withInstances = (lg: InstancedBufferGeometry) => {
      lg.setAttribute("iMatrix", iMatrix);
      lg.setAttribute("icol", iMain);
      lg.setAttribute("iedge", iEdge);
      lg.setAttribute("ibendEntry", lBend);
      return lg;
    };
    const segments = (lg: InstancedBufferGeometry, material: Material) => {
      const l = new LineSegments(lg, material);
      l.frustumCulled = false;
      l.renderOrder = 1; // after all opaque meshes (see lineMaterial)
      this.group.add(l);
      return l;
    };

    let lineGeo: InstancedBufferGeometry | null = null,
      lines: LineSegments | null = null;
    if (d.linePositions.length > 0) {
      lineGeo = withInstances(new InstancedBufferGeometry());
      lineGeo.setAttribute("position", new BufferAttribute(d.linePositions, 3));
      lineGeo.setAttribute("vcol", new BufferAttribute(d.lineColors, 4));
      lines = segments(lineGeo, this.ctx.lineMaterial);
    }
    let condGeo: InstancedBufferGeometry | null = null,
      cond: LineSegments | null = null;
    if (d.condPositions.length > 0) {
      condGeo = withInstances(new InstancedBufferGeometry());
      condGeo.setAttribute("position", new BufferAttribute(d.condPositions, 3));
      condGeo.setAttribute("otherEnd", new BufferAttribute(d.condOther, 3));
      condGeo.setAttribute("control1", new BufferAttribute(d.condControl1, 3));
      condGeo.setAttribute("control2", new BufferAttribute(d.condControl2, 3));
      condGeo.setAttribute("vcol", new BufferAttribute(d.condColors, 4));
      cond = segments(condGeo, this.ctx.condMaterial);
    }

    this.levels.push({
      geometry,
      mesh,
      icol,
      ifin,
      slots: [],
      lineGeo,
      condGeo,
      lines,
      cond,
      iMatrix,
      iMain,
      iEdge,
      lBend,
      lineCount: 0,
    });
    return meshBytes(d) + d.linePositions.byteLength + d.lineColors.byteLength + d.condPositions.byteLength * 4 + d.condColors.byteLength;
  }

  get triangleCount() {
    return this.data.indices.length / 3;
  }

  /**
   * Whether `list` fits this batch's buffers and transparent layers, so
   * replacing the placements and calling rebuild() is enough. Otherwise the
   * caller makes a new batch.
   */
  canHold(list: readonly Placement[]): boolean {
    if (list.length > this.capacity) return false;
    let t = 0;
    for (const p of list) if (this.ctx.colorOf(p.color).alpha < 1) t++;
    const o = list.length - t;
    if (t > 0 && !this.whole && this.data.indices.length > 0) return false;
    for (const [layer, k] of [
      [this.whole, t],
      [this.glass, o],
    ] as const) {
      if (!layer) continue;
      if (k > layer.capacity) return false;
      // Many copies as individual meshes: better as one sorted instanced mesh.
      if (!layer.instanced && k > MAX_INDIVIDUAL_TRANSPARENT) return false;
    }
    return true;
  }

  /** Placements drawn with blending: transparent colour, or opaque with glass. */
  get transparentCount() {
    return this.whole?.count ?? 0;
  }

  /** Rewrites this part's instance buffers from `placements`. */
  rebuild() {
    const transparent: number[] = [];
    const opaque: number[] = [];
    for (let i = 0; i < this.placements.length; i++) {
      (this.ctx.colorOf(this.placements[i].color).alpha < 1 ? transparent : opaque).push(i);
    }
    this.whole?.set(transparent);
    this.glass?.set(opaque);

    this.opaqueIdx = opaque;
    const c = this.geometry.boundingSphere!.center;
    const v = new Vector3();
    this.centers = new Float32Array(this.placements.length * 3);
    for (let i = 0; i < this.placements.length; i++) {
      v.copy(c).applyMatrix4(this.placements[i].matrix);
      this.centers[i * 3] = v.x;
      this.centers[i * 3 + 1] = v.y;
      this.centers[i * 3 + 2] = v.z;
    }
    this.bent = this.bends
      ? bendsOf(
          this.placements.map((p) => p.matrix),
          this.range,
        )
      : new Array<null>(this.placements.length).fill(null);
    bendTable.remove(this.bendEntry);
    this.bendEntry = Uint32Array.from(this.bent, (b) => (b ? bendTable.add(b, this.range) : 0));
    // Full detail until the next updateLod (normally later this frame).
    this.lod = new Uint8Array(this.placements.length);
    this.lodDirty = true;
    this.writeInstances();
  }

  /**
   * Picks a detail level per copy from its on-screen stud size and, if any
   * copy changed level, rewrites the instance buffers. A no-op while the camera
   * is still. `pxScale` is 0.5 * viewport height * projection[1][1], so a
   * length L at view depth z covers L * pxScale / z pixels (L * pxScale at
   * any depth for an orthographic camera).
   */
  updateLod(toView: Matrix4, pxScale: number, studLod: boolean, skipFarLines: boolean, orthographic = false) {
    const key = pxScale * (studLod ? 1 : -1) * (skipFarLines ? 1 : 3) * (orthographic ? 5 : 1);
    if (!this.lodDirty && this.lodKey === key && this.lodFor.equals(toView)) return;
    this.lodDirty = false;
    this.lodKey = key;
    this.lodFor.copy(toView);

    const e = toView.elements;
    const cs = this.centers;
    const unit = Math.hypot(e[0], e[1], e[2]); // view-space length of 1 LDU
    const r = this.radius * unit;
    const stud = 20 * unit * pxScale; // pixels per stud pitch at view depth 1
    const fadeFar = lineUniforms.uFadeFar.value;
    let changed = false;
    for (let i = 0; i < this.lod.length; i++) {
      const z = -(e[2] * cs[i * 3] + e[6] * cs[i * 3 + 1] + e[10] * cs[i * 3 + 2] + e[14]);
      // The nearest point of the bounding sphere decides, so big parts stay detailed.
      // (Orthographic: the same size at every depth, and pxScale is per LDU.)
      const pps = orthographic ? stud : stud / Math.max(z - r, 1e-3);
      const old = this.lod[i];
      let code = studLod ? lodLevel(pps, old & 3) : 0;
      // Fully faded lines (see edgeFade in materials.ts) aren't worth drawing.
      // They come back slightly above the fade limit, where they're still invisible.
      if (skipFarLines && pps < fadeFar * (old & 4 ? 1 + LOD_HYSTERESIS : 1)) code |= 4;
      if (old !== code) {
        this.lod[i] = code;
        changed = true;
      }
    }
    if (changed) this.writeInstances();
  }

  /** Writes every copy into the instance buffers of its detail level. */
  private writeInstances() {
    const levelOf = this.ctx.realistic ? this.levelOf.realistic : this.levelOf.editor;
    for (const l of this.levels) {
      l.slots.length = 0;
      l.lineCount = 0;
    }
    const vary = this.ctx.realistic ? this.ctx.colorVariation : 0;
    const isOpaque = new Uint8Array(this.placements.length);
    for (const i of this.opaqueIdx) isOpaque[i] = 1;

    for (let i = 0; i < this.placements.length; i++) {
      const code = this.lod[i];
      // Transparent copies are drawn at full detail; their lines match.
      const l = this.levels[isOpaque[i] ? levelOf[code & 3] : 0];
      const p = this.placements[i];
      const c = this.ctx.colorOf(p.color);
      const ghost = this.ctx.isGhost(p.key ?? p.owner);
      const front = this.ctx.depthLevel(p.key ?? p.owner) * LEVEL_STEP;
      const bent = this.bent[i];
      const at = bent ? bent.lo : p.matrix;
      if (isOpaque[i] && l.mesh) {
        const o = l.slots.length;
        l.mesh.setMatrixAt(o, at);
        if (ghost)
          write4(l.icol.array as Float32Array, o * 4, c.rgb, 2); // alpha 2: the shader fades it, own-colour faces too
        // (A flexible part's bent pieces, as one part: the first's variation.)
        else if (vary > 0) writeVaried(l.icol.array as Float32Array, o * 4, c.rgb, bent ? this.placements[bent.first].seed : p.seed, vary);
        else write4(l.icol.array as Float32Array, o * 4, c.rgb);
        (l.icol.array as Float32Array)[o * 4 + 3] += front;
        const fin = l.ifin.array as Float32Array;
        write2(fin, o * 3, finishOf(c));
        fin[o * 3 + 2] = this.bendEntry[i];
        l.slots.push(i);
      }
      if (!(code & 4)) {
        const k = l.lineCount++;
        (l.iMatrix.array as Float32Array).set(at.elements, k * 16);
        (l.lBend.array as Float32Array)[k] = this.bendEntry[i];
        write4(l.iMain.array as Float32Array, k * 4, ghost ? ghostOf(c.rgb) : c.rgb, 1 + front);
        write4(l.iEdge.array as Float32Array, k * 4, ghost ? ghostOf(c.edge) : c.edge);
      }
    }

    for (const l of this.levels) {
      if (l.mesh) {
        l.mesh.count = l.slots.length;
        l.mesh.visible = l.slots.length > 0;
        l.mesh.instanceMatrix.needsUpdate = true;
        l.mesh.boundingSphere = null; // recomputed lazily for culling
        l.mesh.boundingBox = null;
        l.icol.needsUpdate = true;
        l.ifin.needsUpdate = true;
      }
      l.iMatrix.needsUpdate = true;
      l.lBend.needsUpdate = true;
      l.iMain.needsUpdate = true;
      l.iEdge.needsUpdate = true;
      if (l.lineGeo) l.lineGeo.instanceCount = l.lineCount;
      if (l.condGeo) l.condGeo.instanceCount = l.lineCount;
    }
    this.applyLineVisibility();
  }

  /** Opaque copies currently at each detail level code (logo, full, Fast-Draw, no studs). */
  lodCounts(out: number[]) {
    for (const i of this.opaqueIdx) out[this.lod[i] & 3]++;
  }

  sortTransparent(toView: Matrix4) {
    this.whole?.sort(toView);
    this.glass?.sort(toView);
  }

  /** Placement index for a raycast hit on one of this batch's meshes. */
  placementForHit(object: unknown, instanceId: number | undefined): number {
    for (const l of this.levels) if (l.mesh && object === l.mesh) return l.slots[instanceId!];
    return this.whole?.placementForHit(object, instanceId) ?? this.glass?.placementForHit(object, instanceId) ?? 0;
  }

  pickTargets(): Mesh[] {
    const out: Mesh[] = [];
    for (const l of this.levels) if (l.mesh && l.mesh.count > 0) out.push(l.mesh);
    this.whole?.pickTargets(out);
    this.glass?.pickTargets(out);
    return out;
  }

  /** Rewrites instance colours, e.g. after the context's colour variation changed. */
  refreshColours() {
    this.writeInstances();
    this.whole?.refreshColours();
    this.glass?.refreshColours();
  }

  /** The realistic material of this part alone (with its own occlusion: see partOcclusion.ts), if it has one. */
  private ownMaterial: Material | null = null;

  /** The opaque copies' material: the part's own in the realistic style, if it has one. */
  private get opaqueMaterial(): Material {
    return this.ctx.realistic && this.ownMaterial ? this.ownMaterial : this.ctx.opaqueMaterial;
  }

  /** Whether the part has a realistic material of its own yet. */
  get hasOwnMaterial(): boolean {
    return this.ownMaterial !== null;
  }

  /** Gives the part a realistic material of its own (null: back to the shared one). */
  setOwnMaterial(m: Material | null) {
    this.ownMaterial = m;
    for (const l of this.levels) if (l.mesh) l.mesh.material = this.opaqueMaterial;
  }

  /** Switches geometry and materials to the context's current renderer. */
  applyStyle() {
    for (const l of this.levels) {
      if (!l.mesh) continue;
      l.mesh.geometry = l.geometry.get(this.ctx.realistic);
      l.mesh.material = this.opaqueMaterial;
    }
    this.whole?.applyStyle();
    this.glass?.applyStyle();
    this.writeInstances(); // the logo level is realistic-only
  }

  setLinesVisible(edges: boolean, conditional: boolean) {
    this.showEdges = edges;
    this.showConditional = conditional;
    this.applyLineVisibility();
  }

  private applyLineVisibility() {
    for (const l of this.levels) {
      if (l.lines) l.lines.visible = this.showEdges && l.lineCount > 0;
      if (l.cond) l.cond.visible = this.showConditional && l.lineCount > 0;
    }
  }

  placementBox(i: number, target = new Box3()) {
    return target.copy(this.geometry.boundingBox!).applyMatrix4(this.placements[i].matrix);
  }

  dispose() {
    bendTable.remove(this.bendEntry);
    this.bendEntry = new Uint32Array(0);
    this.geometry.dispose();
    for (const l of this.levels) {
      l.geometry.dispose();
      l.mesh?.dispose();
      l.lineGeo?.dispose();
      l.condGeo?.dispose();
    }
    this.whole?.dispose();
    this.glass?.dispose();
  }
}
