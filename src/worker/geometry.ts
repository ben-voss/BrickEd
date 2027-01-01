// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { LDrawFile, TexmapCmd } from "@core/ldraw/parse";
import { finishOf, resolveColor } from "@core/ldraw/colors";
import type { ColorDef, LineData, LodData, PartGeometryData, PartStuds } from "@core/types";
import { isDuploStud, isOpenStud, isPeg, isSnapStud, isTube } from "@core/ldraw/studSnap";
import { isJoint } from "@core/ldraw/collision";
import { collisionBoxes } from "./collisionShape";
import {
  axlesOf,
  barsOf,
  pinHolesOf,
  centredHoles,
  gearHoles,
  isAxleShape,
  isBarShape,
  isRound,
  nozzlesOf,
  packPorts,
  portsOfPrimitive,
  specPorts,
  uniquePorts,
  type BarShape,
  type Port,
} from "@core/ldraw/ports";
import { partPortSpecs } from "@core/parts/config";
import { projectionOf, triangleTexCoords, type Projection } from "@core/ldraw/texmap";

/** What flatten finds for ports (see core/ldraw/ports.ts): the holes and axles, and the round primitives nozzles and bars are made of. */
interface PortsFound {
  ports: Port[];
  rounds: { name: string; m: number[] }[];
  /** Bars' cylinders and caps, drawn in the part or its subparts themselves (not in a primitive), certified (see barsOf). */
  bars: BarShape[];
  /** Axles' stretches, wherever drawn (axleend20, a primitive, draws one), certified (see axlesOf). */
  axles: BarShape[];
  /** The tubes under it (see isTube), as drawn. */
  tubes: number[][];
  /** Its Duplo studs (see isDuploStud). */
  duplo: number[][];
  /** Its open studs (see isOpenStud) and the pegs under it (see isPeg). */
  open: number[][];
  pegs: number[][];
}

/**
 * Builds GPU-ready geometry for ONE part, in the part's own coordinate space.
 * The result is shared by every placement of that part, whatever its colour.
 *
 * Colour keys used while flattening:
 *   -1          inherit the instance's main colour (LDraw 16)
 *   -2          inherit the instance's edge colour (LDraw 24)
 *   <= -10      the edge colour of fixed colour code (-key - 10)
 *   >= 0        fixed colour code (e.g. a printed or two-colour part)
 */
const INHERIT = -1;
const INHERIT_EDGE = -2;

/** Smooth across an edge only if the faces are within this angle (and the edge isn't drawn). */
const SMOOTH_COS = Math.cos((50 * Math.PI) / 180);
/** Faces meeting at an edge that isn't smoothed get a rounded edge unless nearly opposite (thin fins). */
const BEVEL_MIN_COS = -0.95;
/**
 * Rounded-edge data per triangle (see MeshData.bevel): 7 edges (3 own, 4
 * borrowed) x (code, a distance per corner, an "along" coordinate per corner).
 */
const BEVEL_SLOTS = 7;
const BEVEL_STRIDE = 7;
const BEVEL_FLOATS = BEVEL_SLOTS * BEVEL_STRIDE;
/** Distance for "nowhere near" (unused slots). */
const BEVEL_FAR = 10000;
/** Vertex weld tolerance: 1/100 LDU. */
const QUANT = 100;

// ---------------------------------------------------------------------------
// Growable typed arrays: one allocation per part, not per vertex.

class F32 {
  a: Float32Array;
  n = 0;
  constructor(cap = 4096) {
    this.a = new Float32Array(cap);
  }
  reserve(k: number) {
    if (this.n + k > this.a.length) {
      const b = new Float32Array(Math.max(this.a.length * 2, this.n + k));
      b.set(this.a);
      this.a = b;
    }
  }
  push(v: number) {
    if (this.n === this.a.length) this.reserve(1);
    this.a[this.n++] = v;
  }
  done() {
    return this.a.slice(0, this.n);
  }
}

class I32 {
  a: Int32Array;
  n = 0;
  constructor(cap = 1024) {
    this.a = new Int32Array(cap);
  }
  push(v: number) {
    if (this.n === this.a.length) {
      const b = new Int32Array(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a[this.n++] = v;
  }
}

// ---------------------------------------------------------------------------
// 3x4 affine matrices as [a b c d e f g h i x y z] (rotation row-major, then translation)

export const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

export function compose(p: number[], c: number[]): number[] {
  return [
    p[0] * c[0] + p[1] * c[3] + p[2] * c[6],
    p[0] * c[1] + p[1] * c[4] + p[2] * c[7],
    p[0] * c[2] + p[1] * c[5] + p[2] * c[8],
    p[3] * c[0] + p[4] * c[3] + p[5] * c[6],
    p[3] * c[1] + p[4] * c[4] + p[5] * c[7],
    p[3] * c[2] + p[4] * c[5] + p[5] * c[8],
    p[6] * c[0] + p[7] * c[3] + p[8] * c[6],
    p[6] * c[1] + p[7] * c[4] + p[8] * c[7],
    p[6] * c[2] + p[7] * c[5] + p[8] * c[8],
    p[0] * c[9] + p[1] * c[10] + p[2] * c[11] + p[9],
    p[3] * c[9] + p[4] * c[10] + p[5] * c[11] + p[10],
    p[6] * c[9] + p[7] * c[10] + p[8] * c[11] + p[11],
  ];
}

function det3(m: number[]) {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

function pushPoint(out: F32, m: number[], p: number[], o: number) {
  const x = p[o],
    y = p[o + 1],
    z = p[o + 2];
  out.reserve(3);
  const a = out.a;
  a[out.n++] = m[0] * x + m[1] * y + m[2] * z + m[9];
  a[out.n++] = m[3] * x + m[4] * y + m[5] * z + m[10];
  a[out.n++] = m[6] * x + m[7] * y + m[8] * z + m[11];
}

function inheritColor(code: number, ctx: number): number {
  if (code === 16) return ctx;
  if (code === 24) {
    if (ctx === INHERIT || ctx === INHERIT_EDGE) return INHERIT_EDGE;
    if (ctx <= -10) return ctx;
    return -(ctx + 10);
  }
  return code;
}

function keyToRGBA(colors: Map<number, ColorDef>, key: number): [number, number, number, number] {
  if (key === INHERIT) return [0, 0, 0, -1];
  if (key === INHERIT_EDGE) return [0, 0, 0, -2];
  if (key <= -10) {
    const e = resolveColor(colors, -key - 10).edge;
    return [e[0], e[1], e[2], 1];
  }
  const c = resolveColor(colors, key);
  return [c.rgb[0], c.rgb[1], c.rgb[2], c.alpha];
}

/** [metalness, roughness] for a colour key; negative = use the instance's finish. */
function keyToFinish(colors: Map<number, ColorDef>, key: number): [number, number] {
  if (key === INHERIT || key === INHERIT_EDGE) return [-1, -1];
  if (key <= -10) return [0, 0.28];
  return finishOf(resolveColor(colors, key));
}

// ---------------------------------------------------------------------------

/** Low-detail substitute for a primitive: LDraw "Fast-Draw" (p/8/) versions. */
export function lowResName(name: string): string | null {
  if (name.startsWith("48/")) return "8/" + name.slice(3);
  return name.includes("/") ? null : "8/" + name;
}

/**
 * The smallest radius (LDU) at which a curve is drawn with 48 segments at
 * full detail: 16 miss a circle by 2% of its radius, which shows on a pin
 * hole (6) or a beam's end (9), not on smaller curves.
 */
const HI_RES_RADIUS = 6;

/** A curved primitive: a fraction of a circle (4-4cyli, 1-4edge, 2-4ndis, 4-4ring3, 3-16cylo, 4-4con2…). */
const CURVE = /^\d+-\d+[a-z]+\d*\.dat$/;

/**
 * High-detail substitute for a curved primitive: LDraw's 48-segment (p/48/)
 * version, the same shape, for full detail. A beam's rounded end and its
 * holes, drawn with 16 segments to the circle, show their corners along
 * their outlines; with 48 they look round. Null if it isn't a curve (the
 * library has no 48-segment version of some: then the 16-segment one stays).
 */
export function hiResName(name: string): string | null {
  return CURVE.test(name) ? "48/" + name : null;
}

/**
 * Studs that have an LDraw logo version. "-logo3" is the 3D logo with a sharp
 * top: far lighter than the rounded "-logo4" (whose letters are built from
 * dozens of 16-segment curves), and the realistic shader rounds its edges anyway.
 */
const LOGO_STUDS = new Set(["stud.dat", "stud2.dat", "stu2.dat", "stu22.dat"]);

/** The logo version of a stud primitive, for the realistic renderer. */
export function logoName(name: string): string | null {
  return LOGO_STUDS.has(name) ? name.replace(/\.dat$/, "-logo3.dat") : null;
}

/**
 * Stud primitives drawn as instances of their own, not flattened into each
 * part: top studs (with logo versions) and the underside tubes. One copy of
 * each stud's geometry serves every stud of every part, so even heavy
 * versions (logo) cost almost no memory, and studs get their own LOD.
 */
export const INSTANCED_STUDS = new Set([...LOGO_STUDS, "stud3.dat", "stud4.dat"]);

/** A stud inside a part: which stud primitive, where (3x4, part space), what colour key. */
export interface StudRef {
  kind: string;
  m: number[];
  color: number;
}

/**
 * Detail level: 0 full, with curves at 48 segments (see hiResName); 1
 * Fast-Draw primitives; 2 full, curves as the library draws them (a stud's
 * own geometry: studs are instanced by the thousand); 3 as 2, with Fast-Draw
 * primitives inside the logo (a logo stud's).
 */
type Mode = 0 | 1 | 2 | 3;

/**
 * Flattens a part's sub-file tree into part-space primitives. With `studs`,
 * instanced stud primitives are left out and recorded there instead.
 */
function flatten(
  part: LDrawFile,
  resolve: (name: string) => LDrawFile | null | undefined,
  missing: Set<string>,
  mode: Mode,
  studs: StudRef[] | null = null,
  /** With a list: the transforms of the studs other parts go on (see isSnapStud), wherever they are. */
  connectors: number[][] | null = null,
  /** With these: the ports found (see PortsFound). */
  ports: PortsFound | null = null,
  /**
   * Whether a texmap's image is there to draw: without it, the texmap's
   * fallback is drawn in its place (see TexmapOnly). Null: as if every one is.
   */
  hasImage: ((name: string) => boolean) | null = null,
) {
  /** With connectors: the triangles drawn by those studs and by joints (see isJoint), as [first, end) ranges (left out of the part's body). */
  const studTris: [number, number][] = [];
  const tri = new F32(9 * 256);
  const triKey = new I32(256);
  /** per triangle: 1 if its winding is known (BFC-certified all the way down), so it faces outwards */
  const triCert = new I32(256);
  const lin = new F32(6 * 256);
  const linKey = new I32(256);
  const cond = new F32(12 * 64);
  const condKey = new I32(64);
  /** per triangle: its texmap (index into projections) + 1, or 0 */
  const triTex = new I32(256);
  /** The texmaps met, taken into part space. */
  const projections: Projection[] = [];
  /** Per triangle with Studio's own coordinates: u, v per corner, in the order its corners were written out (v from the top). */
  const triUV = new Map<number, number[]>();
  let substituted = false;

  // `fast`: use Fast-Draw primitives in this subtree (whole part in mode 1, inside the logo in mode 3).
  // `tex`: the texmap laid on this file by the one drawing it (index into projections), or -1.
  const walk = (
    file: LDrawFile,
    m: number[],
    ctx: number,
    invert: boolean,
    depth: number,
    fast: boolean,
    certParent: boolean,
    tex: number,
    /** Studio's texture for triangles with their own coordinates, from the file drawing this one (see StudioTexCmd), or -1. */
    studio: number,
    /** Studio's textures for some lines of this file only: each its projection, and its path from here. */
    aimed: { k: number; path: number[] }[],
  ) => {
    // A mirrored matrix or BFC INVERTNEXT each flip winding; output is always CCW.
    const mirrored = det3(m) < 0 !== invert;
    // BFC only holds if this file and every file above it are certified.
    const cert = certParent && file.certified ? 1 : 0;
    let ccw = true;
    // Texmaps: the one in force, those it covers (END goes back to them), and one for the next line only (NEXT).
    // `plain`: whether this file's innermost texmap can't be drawn (its image missing), so its fallback is.
    let current = tex;
    let plain = false;
    let studioNow = studio;
    aimed = aimed.slice();
    /** The line's index among this file's type 1, 3 and 4 lines (as PE_TEX_PATH counts them), and Studio's texture for it. */
    let line = -1;
    let studioLine = studio;
    const covered: [number, boolean][] = [];
    let next: number | null = null;
    for (const cmd of file.commands) {
      const texNow = next ?? current;
      if (typeof cmd.t === "number") {
        next = null;
        if (cmd.t === 1 || cmd.t === 3 || cmd.t === 4) {
          line++;
          studioLine = studioNow;
          for (const a of aimed) if (a.path.length === 1 && a.path[0] === line) studioLine = a.k;
        }
        if (cmd.only && (cmd.only === "plain") !== plain) continue;
      }
      switch (cmd.t) {
        case "winding":
          ccw = cmd.ccw;
          break;
        case "texmap": {
          const p = cmd.image && (!hasImage || hasImage(cmd.image)) ? projectionOf(cmd, m) : null;
          const k = p ? projections.push(p) - 1 : -1;
          if (cmd.next) next = k;
          else {
            covered.push([current, plain]);
            current = k;
            plain = !p;
          }
          break;
        }
        case "studiotex": {
          const k = projections.push(studioProjection(cmd.image)) - 1;
          if (cmd.path.length) aimed.push({ k, path: cmd.path });
          else studioNow = k;
          break;
        }
        case "texend":
          // (An END without its START, in this file, does nothing.)
          if (covered.length) [current, plain] = covered.pop()!;
          break;
        case 1: {
          let name = cmd.file;
          if (connectors && isSnapStud(name)) connectors.push(compose(m, cmd.m));
          if (ports) {
            const placed = compose(m, cmd.m);
            ports.ports.push(...portsOfPrimitive(name, placed));
            // (And what ports.json says a piece has, as a shortcut's pieces: a buffer beam's coupling pin hole.)
            ports.ports.push(...specPorts(partPortSpecs(name), placed));
            if (isRound(name)) ports.rounds.push({ name, m: placed });
            if (isTube(name)) ports.tubes.push(placed);
            if (isDuploStud(name)) ports.duplo.push(placed);
            if (isOpenStud(name)) ports.open.push(placed);
            if (isPeg(name)) ports.pegs.push(placed);
            // Which way it faces (a bar out, a hole in): out unless inverted (flatten keeps a mirrored copy's
            // triangles facing as they did, so a mirrored cylinder faces as the cylinder does).
            if (cert && !file.primitive && isBarShape(name)) ports.bars.push({ name, m: placed, outward: invert === cmd.invert });
            if (cert && isAxleShape(name)) ports.axles.push({ name, m: placed, outward: invert === cmd.invert });
          }
          if (studs && INSTANCED_STUDS.has(name) && resolve(name)) {
            studs.push({ kind: name, m: compose(m, cmd.m), color: inheritColor(cmd.color, ctx) });
            break;
          }
          let childFast = fast;
          // The logo's letters (logo3.dat) are tiny curves: 8 segments are plenty.
          if (mode === 3 && /^logo\d*\.dat$/.test(name)) childFast = true;
          if (fast) {
            const low = lowResName(name);
            if (low && resolve(low)) {
              name = low;
              substituted = true;
            }
          } else if (mode === 0) {
            // (Only where a curve is big enough for its corners to show: a pin hole's, a beam's end; not a small detail's.)
            const high = hiResName(name);
            const placed = compose(m, cmd.m);
            const radius = Math.max(Math.hypot(placed[0], placed[3], placed[6]), Math.hypot(placed[2], placed[5], placed[8]));
            if (high && radius >= HI_RES_RADIUS && resolve(high)) name = high;
          }
          const child = resolve(name);
          if (!child) {
            missing.add(name);
            break;
          }
          if (depth > 64) break;
          const first = triKey.n;
          walk(
            child,
            compose(m, cmd.m),
            inheritColor(cmd.color, ctx),
            invert !== cmd.invert,
            depth + 1,
            childFast,
            cert === 1,
            texNow,
            studioLine,
            aimed.filter((a) => a.path.length > 1 && a.path[0] === line).map((a) => ({ k: a.k, path: a.path.slice(1) })),
          );
          if (connectors && (isSnapStud(cmd.file) || isDuploStud(cmd.file) || isJoint(cmd.file))) studTris.push([first, triKey.n]);
          break;
        }
        case 2:
          pushPoint(lin, m, cmd.p, 0);
          pushPoint(lin, m, cmd.p, 3);
          linKey.push(inheritColor(cmd.color, ctx));
          break;
        case 3:
        case 4: {
          const flip = mirrored === ccw; // i.e. mirrored XOR clockwise
          const key = inheritColor(cmd.color, ctx);
          const p = cmd.p;
          pushPoint(tri, m, p, 0);
          pushPoint(tri, m, p, flip ? 6 : 3);
          pushPoint(tri, m, p, flip ? 3 : 6);
          triKey.push(key);
          triCert.push(cert);
          if (cmd.t === 3 && cmd.uv && studioLine >= 0) {
            // (As the corners were written: 0, then 1 and 2 swapped if flipped. v turned to run from the top.)
            const uv = cmd.uv;
            const at = (c: number) => [uv[c * 2], 1 - uv[c * 2 + 1]];
            triUV.set(triKey.n - 1, [...at(0), ...at(flip ? 2 : 1), ...at(flip ? 1 : 2)]);
            triTex.push(studioLine + 1);
          } else triTex.push(texNow + 1);
          if (cmd.t === 4) {
            pushPoint(tri, m, p, 0);
            pushPoint(tri, m, p, flip ? 9 : 6);
            pushPoint(tri, m, p, flip ? 6 : 9);
            triKey.push(key);
            triCert.push(cert);
            triTex.push(texNow + 1);
          }
          break;
        }
        case 5:
          for (let o = 0; o < 12; o += 3) pushPoint(cond, m, cmd.p, o);
          condKey.push(inheritColor(cmd.color, ctx));
          break;
      }
    }
  };
  walk(part, IDENTITY, INHERIT, false, 0, mode === 1, true, -1, -1, []);
  return { tri, triKey, triCert, triTex, triUV, projections, lin, linKey, cond, condKey, substituted, studTris };
}

/**
 * The part's collision shape (see collisionShape.ts): its triangles, without
 * its studs (instanced ones aren't in the triangles; the others are left out
 * by range, as are joints), so the studs going into a part above, or a pin
 * into a hole, don't make the two collide. Empty for a part with nothing else.
 */
function collisionOf(f: Flat): Float32Array {
  const skip = new Uint8Array(f.triKey.n);
  for (const [a, b] of f.studTris) skip.fill(1, a, b);
  return collisionBoxes(f.tri.a, f.triKey.n, skip, f.triCert.a);
}

const EMPTY_LEVEL = (): LodData => ({
  positions: new Float32Array(0),
  normals: new Float32Array(0),
  colors: new Float32Array(0),
  finishes: new Float32Array(0),
  indices: new Uint16Array(0),
  solidIndexCount: 0,
  bevel: new Float32Array(0),
  linePositions: new Float32Array(0),
  lineColors: new Float32Array(0),
  condPositions: new Float32Array(0),
  condOther: new Float32Array(0),
  condControl1: new Float32Array(0),
  condControl2: new Float32Array(0),
  condColors: new Float32Array(0),
});

/**
 * Geometry for one instanced stud primitive (see INSTANCED_STUDS), with the
 * same level slots as a part: full, Fast-Draw (lod1), nothing (lod2: studs
 * vanish in the distance) and the logo version (realistic renderer).
 * Its open base edge sits on a part, so it isn't rounded (boundaryBevel off).
 */
export function buildStudGeometry(
  name: string,
  resolve: (name: string) => LDrawFile | null | undefined,
  colors: Map<number, ColorDef>,
  missing: Set<string>,
  /** index for a texmap's image (by name; MeshData.texcoords), or none: texmaps left out */
  image: ((name: string) => number) | null = null,
): PartGeometryData {
  const file = resolve(name)!;
  const levelOf = (f: Flat): LodData => ({
    ...smoothMesh(f.tri.a, f.triKey.a, f.triKey.n, f.lin.a, f.linKey.n, colors, false, f.triCert.a, image && texturedOf(f, image)),
    ...linesOf(f, colors),
  });
  const f0 = flatten(file, resolve, missing, 2);
  const f1 = flatten(file, resolve, missing, 1);
  const logoName_ = logoName(name);
  const logoFile = logoName_ ? resolve(logoName_) : null;
  return {
    name,
    description: file.description,
    ...levelOf(f0),
    sourceTriangles: f0.triKey.n,
    lod1: f1.substituted ? levelOf(f1) : null,
    lod2: EMPTY_LEVEL(),
    logo: logoFile ? levelOf(flatten(logoFile, resolve, missing, 3)) : null,
    studs: noStuds(),
    connectors: new Float32Array(0),
    tubes: new Float32Array(0),
    duploStuds: new Float32Array(0),
    openStuds: new Float32Array(0),
    pegs: new Float32Array(0),
    ports: new Float32Array(0),
    collision: new Float32Array(0),
  };
}

/** Stud transforms, 12 numbers each, without repeats (a stud primitive drawn with another inside it). */
function connectorsOf(found: number[][]): Float32Array {
  const seen = new Set<string>();
  const out: number[] = [];
  for (const m of found) {
    const key = [m[9], m[10], m[11], m[1], m[4], m[7]].map((v) => Math.round(v * 100)).join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(...m);
  }
  return new Float32Array(out);
}

function noStuds(): PartStuds {
  return { kind: new Uint16Array(0), matrix: new Float32Array(0), color: new Int32Array(0) };
}

export function buildPartGeometry(
  part: LDrawFile,
  resolve: (name: string) => LDrawFile | null | undefined,
  colors: Map<number, ColorDef>,
  missing: Set<string>,
  /** index for a stud primitive's name (PartsResult.studKinds[].kind) */
  studKind: (name: string) => number,
  /**
   * index for a texmap's image (by name; MeshData.texcoords), or -1 if it is
   * missing (the texmap's fallback drawn instead); or none: texmaps left out
   */
  image: ((name: string) => number) | null = null,
): PartGeometryData {
  const studRefs: StudRef[] = [];
  const found: number[][] = [];
  const portsFound: PortsFound = { ports: [], rounds: [], bars: [], axles: [], tubes: [], duplo: [], open: [], pegs: [] };
  const hasImage = image && ((name: string) => image(name) >= 0);
  const f0 = flatten(part, resolve, missing, 0, studRefs, found, portsFound, hasImage);
  // Nozzles are drawn plainly: looked for only in pneumatic parts, where they are (not in tubes: their bulged ends look alike).
  const pneumatic = /pneumatic/i.test(part.description) && !/pneumatic tube/i.test(part.description);
  const nozzles = pneumatic ? nozzlesOf(portsFound.rounds) : [];
  const levelOf = (f: Flat): LodData => ({
    ...smoothMesh(f.tri.a, f.triKey.a, f.triKey.n, f.lin.a, f.linKey.n, colors, true, f.triCert.a, image && texturedOf(f, image)),
    ...linesOf(f, colors),
  });

  // Lower detail levels for distant copies, only where they differ.
  // (Studs have their own levels; see buildStudGeometry.)
  const f1 = flatten(part, resolve, missing, 1, [], null, null, hasImage);
  const lod1 = f1.substituted ? levelOf(f1) : null;

  const n = studRefs.length;
  const studs: PartStuds = { kind: new Uint16Array(n), matrix: new Float32Array(n * 16), color: new Int32Array(n) };
  studRefs.forEach((r, i) => {
    studs.kind[i] = studKind(r.kind);
    const m = r.m;
    // 3x4 row-major -> 4x4 column-major (three.js Matrix4.elements)
    studs.matrix.set([m[0], m[3], m[6], 0, m[1], m[4], m[7], 0, m[2], m[5], m[8], 0, m[9], m[10], m[11], 1], i * 16);
    studs.color[i] = r.color;
  });

  return {
    name: part.name,
    description: part.description,
    ...levelOf(f0),
    sourceTriangles: f0.triKey.n,
    lod1,
    lod2: null,
    logo: null,
    studs,
    connectors: connectorsOf(found),
    tubes: connectorsOf(portsFound.tubes),
    duploStuds: connectorsOf(portsFound.duplo),
    openStuds: connectorsOf(portsFound.open),
    pegs: connectorsOf(portsFound.pegs),
    ports: packPorts(portsOf(part.name, part.description, f0, portsFound, nozzles)),
    collision: collisionOf(f0),
  };
}

/**
 * A part with a model's texmap laid on it, as flatten generates one for a
 * copy under a model's or submodel's texmap (see FlatPlacement.drawn): the
 * texmap, the part drawn once as it is, and END. Null for any other file.
 */
export function texmappedPartOf(file: LDrawFile): { part: string; texmap: TexmapCmd } | null {
  const c = file.commands;
  if (c.length !== 3) return null;
  const [tex, ref, end] = c;
  if (tex.t !== "texmap" || tex.next || ref.t !== 1 || end.t !== "texend") return null;
  if (ref.color !== 16 || ref.invert || ref.only || ref.m.some((v, i) => v !== IDENTITY[i])) return null;
  return { part: ref.file, texmap: tex };
}

/**
 * A part's geometry with a texmap laid on it: as building flatten's
 * generated part (see texmappedPartOf) gives, but from the part's own
 * geometry, so a copy moved under a model's texmap needs only its image
 * coordinates worked out again. Triangles the part prints itself keep their
 * own image (the innermost texmap wins); the rest get `image`'s (its index,
 * as MeshData.texcoords has it), a vertex split where triangles meeting at
 * it need it at different places on the image (across a seam). Everything
 * but the meshes is copied as it is.
 */
export function withTexmap(part: PartGeometryData, projection: Projection, image: number): PartGeometryData {
  const layer = (image + 1) * (projection.wraps ? -1 : 1);
  // (On a copy of the part: its arrays are its own, to be sent away.)
  const level = (l: LodData) => {
    const nv = l.positions.length / 3;
    const own = l.texcoords;
    const positions: number[] = [],
      normals: number[] = [],
      colors: number[] = [],
      finishes: number[] = [];
    const texcoords = new Float32Array(nv * 3);
    if (own) texcoords.set(own);
    const extra: number[] = []; // texcoords of split vertices
    /** Whether a vertex has its image coordinates (its own texmap's, or set here). */
    const claimed = new Uint8Array(nv);
    if (own) for (let v = 0; v < nv; v++) claimed[v] = own[v * 3 + 2] !== 0 ? 1 : 0;
    const splits = new Map<string, number>();
    const indices = Uint32Array.from(l.indices);
    const pts = new Float32Array(9);
    const pos = l.positions;
    for (let t = 0; t < indices.length; t += 3) {
      // (A triangle's corners share their image: one printed by the part itself keeps it.)
      if (own && own[indices[t] * 3 + 2] !== 0) continue;
      for (let k = 0; k < 3; k++) {
        const o = indices[t + k] * 3;
        pts[k * 3] = pos[o];
        pts[k * 3 + 1] = pos[o + 1];
        pts[k * 3 + 2] = pos[o + 2];
      }
      const uv = triangleTexCoords(projection, pts);
      for (let k = 0; k < 3; k++) {
        const v = indices[t + k];
        // (Image coordinates are float32 on the GPU: compared as stored.)
        const u = Math.fround(uv[k * 2]),
          w = Math.fround(uv[k * 2 + 1]);
        if (!claimed[v]) {
          claimed[v] = 1;
          texcoords[v * 3] = u;
          texcoords[v * 3 + 1] = w;
          texcoords[v * 3 + 2] = layer;
          continue;
        }
        if (texcoords[v * 3] === u && texcoords[v * 3 + 1] === w && texcoords[v * 3 + 2] === layer) continue;
        const key = `${v}:${u},${w}`;
        let s = splits.get(key);
        if (s === undefined) {
          s = nv + positions.length / 3;
          splits.set(key, s);
          for (let q = 0; q < 3; q++) positions.push(l.positions[v * 3 + q]);
          for (let q = 0; q < 3; q++) normals.push(l.normals[v * 3 + q]);
          for (let q = 0; q < 4; q++) colors.push(l.colors[v * 4 + q]);
          for (let q = 0; q < 2; q++) finishes.push(l.finishes[v * 2 + q]);
          extra.push(u, w, layer);
        }
        indices[t + k] = s;
      }
    }
    const grow = (a: Float32Array, more: number[]) => {
      const out = new Float32Array(a.length + more.length);
      out.set(a);
      out.set(more, a.length);
      return out;
    };
    const total = nv + positions.length / 3;
    l.positions = grow(l.positions, positions);
    l.normals = grow(l.normals, normals);
    l.colors = grow(l.colors, colors);
    l.finishes = grow(l.finishes, finishes);
    l.indices = total < 65536 ? Uint16Array.from(indices) : indices;
    l.texcoords = grow(texcoords, extra);
  };
  const out = structuredClone(part);
  for (const l of [out, out.lod1, out.lod2, out.logo]) if (l) level(l);
  return out;
}

/** A description that says a part has pin holes. */
const PIN_HOLES = /\b(pin|peg) ?holes?\b|\b(pin|peg)holes?\b/i;

/** A part's ports (see core/ldraw/ports.ts), from what flatten found (`f`: its triangles, for a gear's bounds). */
function portsOf(name: string, description: string, f: Flat, portsFound: PortsFound, nozzles: Port[]): Port[] {
  const found = centredHoles(
    uniquePorts([
      ...portsFound.ports,
      // What ports.json says it has that its geometry doesn't show (a shield's handle).
      ...specPorts(partPortSpecs(name)),
      ...nozzles,
      // (Clips found from their cylinders only in parts said to have them: others' look alike, a pin's ridges.)
      ...(/pneumatic/i.test(description) ? [] : barsOf(portsFound.bars, /\bclips?\b/i.test(description))),
      // (Pin holes drawn by hand looked for only in parts said to have them: a round part's underside is as wide.)
      ...(PIN_HOLES.test(description) ? pinHolesOf(portsFound.bars, portsFound.ports) : []),
      ...axlesOf(
        portsFound.axles,
        portsFound.ports.filter((p) => p.kind === "axle"),
      ),
    ]),
  );
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v + 2 < f.tri.n; v += 3)
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], f.tri.a[v + c]);
      max[c] = Math.max(max[c], f.tri.a[v + c]);
    }
  return min[0] <= max[0] ? [...found, ...gearHoles(description, min, max, found)] : found;
}

type Flat = ReturnType<typeof flatten>;

/** Studio's texture as a projection: its triangles give their own coordinates (see Textured.uv). */
const studioProjection = (image: string): Projection => ({
  method: "uv",
  o: [0, 0, 0],
  u: [0, 0, 0],
  v: [0, 0, 0],
  w: [0, 0, 0],
  h: 0,
  a: 0,
  b: 0,
  wraps: false,
  image,
});

/** A flattened part's texmaps, for smoothMesh, or null if it has none. */
function texturedOf(f: Flat, image: (name: string) => number): Textured | null {
  return f.projections.length ? { tri: f.triTex.a, uv: f.triUV, projections: f.projections, image } : null;
}

// --- 4. Lines: non-indexed pairs, conditional lines with their controls. ---
function linesOf(f: Flat, colors: Map<number, ColorDef>): LineData {
  const { lin, linKey, cond, condKey } = f;
  const nLines = linKey.n;
  const lineColors = new Float32Array(nLines * 8);
  for (let i = 0; i < nLines; i++) {
    const c = keyToRGBA(colors, linKey.a[i]);
    lineColors.set(c, i * 8);
    lineColors.set(c, i * 8 + 4);
  }

  const nCond = condKey.n;
  const condPositions = new Float32Array(nCond * 6);
  const condOther = new Float32Array(nCond * 6);
  const condControl1 = new Float32Array(nCond * 6);
  const condControl2 = new Float32Array(nCond * 6);
  const condColors = new Float32Array(nCond * 8);
  const ca = cond.a;
  for (let i = 0; i < nCond; i++) {
    const s = i * 12;
    const p1 = ca.subarray(s, s + 3),
      p2 = ca.subarray(s + 3, s + 6);
    const c1 = ca.subarray(s + 6, s + 9),
      c2 = ca.subarray(s + 9, s + 12);
    condPositions.set(p1, i * 6);
    condPositions.set(p2, i * 6 + 3);
    condOther.set(p2, i * 6);
    condOther.set(p1, i * 6 + 3);
    condControl1.set(c1, i * 6);
    condControl1.set(c1, i * 6 + 3);
    condControl2.set(c2, i * 6);
    condControl2.set(c2, i * 6 + 3);
    const c = keyToRGBA(colors, condKey.a[i]);
    condColors.set(c, i * 8);
    condColors.set(c, i * 8 + 4);
  }
  return { linePositions: lin.done(), lineColors, condPositions, condOther, condControl1, condControl2, condColors };
}

// ---------------------------------------------------------------------------
// 2. Weld + 3. smooth normals.
//
// Corners of triangles that share an edge are merged into one "smoothing
// group" unless the edge is a drawn LDraw line (a hard crease) or the faces
// meet at a sharp angle. Each group gets the angle-weighted average normal.

function smoothMesh(
  tri: Float32Array,
  keys: Int32Array,
  nTri: number,
  lines: Float32Array,
  nLines: number,
  colors: Map<number, ColorDef>,
  /** treat drawn edges without a neighbouring face as 90° convex edges (rounded) */
  boundaryBevel = true,
  /** per triangle: 1 if its winding faces outwards (BFC-certified) */
  cert: Int32Array | null = null,
  /** Texmaps: per triangle its projection + 1 (0: none), and each image's index (see MeshData.texcoords). */
  tex: Textured | null = null,
) {
  // Weld positions.
  const posMap = new Map<string, number>();
  const wpos: number[] = [];
  const qkey = (a: Float32Array, o: number) =>
    `${Math.round(a[o] * QUANT)},${Math.round(a[o + 1] * QUANT)},${Math.round(a[o + 2] * QUANT)}`;
  const corner = new Uint32Array(nTri * 3);
  for (let c = 0; c < nTri * 3; c++) {
    const k = qkey(tri, c * 3);
    let id = posMap.get(k);
    if (id === undefined) {
      id = wpos.length / 3;
      posMap.set(k, id);
      wpos.push(tri[c * 3], tri[c * 3 + 1], tri[c * 3 + 2]);
    }
    corner[c] = id;
  }
  const W = wpos.length / 3;

  // Face normals (unnormalised = area weighted); drop degenerates.
  const fn = new Float64Array(nTri * 3);
  const live = new Uint8Array(nTri);
  let liveCount = 0;
  for (let t = 0; t < nTri; t++) {
    const a = corner[t * 3],
      b = corner[t * 3 + 1],
      c = corner[t * 3 + 2];
    if (a === b || b === c || a === c) continue;
    const ux = wpos[b * 3] - wpos[a * 3],
      uy = wpos[b * 3 + 1] - wpos[a * 3 + 1],
      uz = wpos[b * 3 + 2] - wpos[a * 3 + 2];
    const vx = wpos[c * 3] - wpos[a * 3],
      vy = wpos[c * 3 + 1] - wpos[a * 3 + 1],
      vz = wpos[c * 3 + 2] - wpos[a * 3 + 2];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-12) continue;
    fn[t * 3] = nx;
    fn[t * 3 + 1] = ny;
    fn[t * 3 + 2] = nz;
    live[t] = 1;
    liveCount++;
  }

  // Hard edges from LDraw type-2 lines.
  const edgeKey = (a: number, b: number) => (a < b ? a * W + b : b * W + a);
  const hard = new Set<number>();
  for (let i = 0; i < nLines; i++) {
    const a = posMap.get(qkey(lines, i * 6));
    const b = posMap.get(qkey(lines, i * 6 + 3));
    if (a !== undefined && b !== undefined && a !== b) hard.add(edgeKey(a, b));
  }

  // Edge -> triangles.
  const edges = new Map<number, number[]>();
  for (let t = 0; t < nTri; t++) {
    if (!live[t]) continue;
    for (let k = 0; k < 3; k++) {
      const key = edgeKey(corner[t * 3 + k], corner[t * 3 + ((k + 1) % 3)]);
      const list = edges.get(key);
      if (list) list.push(t);
      else edges.set(key, [t]);
    }
  }

  // Union-find over triangle corners.
  const parent = new Int32Array(nTri * 3);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (x: number) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a),
      rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  const cornerOf = (t: number, v: number) => (corner[t * 3] === v ? t * 3 : corner[t * 3 + 1] === v ? t * 3 + 1 : t * 3 + 2);
  const len = (t: number) => Math.hypot(fn[t * 3], fn[t * 3 + 1], fn[t * 3 + 2]);

  for (const [key, list] of edges) {
    if (list.length < 2 || hard.has(key)) continue;
    const a = Math.floor(key / W),
      b = key % W;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const t1 = list[i],
          t2 = list[j];
        const dot = (fn[t1 * 3] * fn[t2 * 3] + fn[t1 * 3 + 1] * fn[t2 * 3 + 1] + fn[t1 * 3 + 2] * fn[t2 * 3 + 2]) / (len(t1) * len(t2));
        if (dot < SMOOTH_COS) continue;
        union(cornerOf(t1, a), cornerOf(t2, a));
        union(cornerOf(t1, b), cornerOf(t2, b));
      }
    }
  }

  // Accumulate normals per smoothing group, each face's weighted by its angle at the corner
  // (not its area: a quad split in two would lean every normal towards its diagonal, and a
  // cylinder's would twist one way at one end and the other way at the other).
  const nsum = new Float64Array(nTri * 9);
  const angleAt = (c: number, a: number, b: number) => {
    const ux = wpos[a * 3] - wpos[c * 3],
      uy = wpos[a * 3 + 1] - wpos[c * 3 + 1],
      uz = wpos[a * 3 + 2] - wpos[c * 3 + 2];
    const vx = wpos[b * 3] - wpos[c * 3],
      vy = wpos[b * 3 + 1] - wpos[c * 3 + 1],
      vz = wpos[b * 3 + 2] - wpos[c * 3 + 2];
    const cx = uy * vz - uz * vy,
      cy = uz * vx - ux * vz,
      cz = ux * vy - uy * vx;
    return Math.atan2(Math.hypot(cx, cy, cz), ux * vx + uy * vy + uz * vz);
  };
  for (let t = 0; t < nTri; t++) {
    if (!live[t]) continue;
    const l = Math.hypot(fn[t * 3], fn[t * 3 + 1], fn[t * 3 + 2]);
    for (let k = 0; k < 3; k++) {
      const r = find(t * 3 + k);
      const w = angleAt(corner[t * 3 + k], corner[t * 3 + ((k + 1) % 3)], corner[t * 3 + ((k + 2) % 3)]) / l;
      nsum[r * 3] += fn[t * 3] * w;
      nsum[r * 3 + 1] += fn[t * 3 + 1] * w;
      nsum[r * 3 + 2] += fn[t * 3 + 2] * w;
    }
  }

  // Emit vertices: one per (smoothing group, colour). Triangles with a FIXED
  // transparent colour (e.g. the glass in a window shortcut) go to a second
  // index range, so they can be blended even when the placement is opaque.
  const colorIdx = new Map<number, number>();
  const outMap = new Map<number, number>();
  /** Textured vertices: also one per texmap (its own image coordinates). */
  const texMap = new Map<string, number>();
  const textured = tex !== null && tex.tri.subarray(0, nTri).some((k) => k > 0 && tex.projections[k - 1] !== undefined);
  const texcoords = textured ? new F32(liveCount * 3) : null;
  const imageOf = tex?.projections.map((p) => tex.image(p.image)) ?? [];
  const positions = new F32(liveCount * 3);
  const normals = new F32(liveCount * 3);
  const vcolors = new F32(liveCount * 4);
  const vfinish = new F32(liveCount * 2);
  const index = new Uint32Array(liveCount * 3);
  const glass = new Uint32Array(liveCount * 3);
  const bevelSolid = new Float32Array(liveCount * BEVEL_FLOATS);
  const bevelGlass = new Float32Array(liveCount * BEVEL_FLOATS);
  const bevelOf = triangleBevel(corner, wpos, fn, edges, hard, edgeKey, find, boundaryBevel, cert);
  let ii = 0;
  let gi = 0;
  for (let t = 0; t < nTri; t++) {
    if (!live[t]) continue;
    const key = keys[t];
    let ci = colorIdx.get(key);
    if (ci === undefined) colorIdx.set(key, (ci = colorIdx.size));
    const rgba = keyToRGBA(colors, key);
    const finish = keyToFinish(colors, key);
    const isGlass = rgba[3] >= 0 && rgba[3] < 1;
    if (isGlass) bevelOf(t, bevelGlass, (gi / 3) * BEVEL_FLOATS);
    else bevelOf(t, bevelSolid, (ii / 3) * BEVEL_FLOATS);
    const proj = texcoords ? tex!.tri[t] - 1 : -1;
    // Its corners on the image: Studio's own, or projected (a triangle at a time: see triangleTexCoords).
    const uv = proj < 0 ? null : (tex!.uv.get(t) ?? triangleTexCoords(tex!.projections[proj], tri, t * 9));
    // (A wrapping image's layer is negative: the shader repeats it across.)
    const layer = proj < 0 ? 0 : (imageOf[proj] + 1) * (tex!.projections[proj].wraps ? -1 : 1);
    for (let k = 0; k < 3; k++) {
      const r = find(t * 3 + k);
      const vkey = r * 4096 + ci;
      const tkey = uv ? `${vkey}:${proj}:${uv[k * 2]},${uv[k * 2 + 1]}` : "";
      let v = uv ? texMap.get(tkey) : outMap.get(vkey);
      if (v === undefined) {
        v = positions.n / 3;
        if (uv) texMap.set(tkey, v);
        else outMap.set(vkey, v);
        const p = corner[t * 3 + k];
        if (texcoords) {
          if (uv) {
            texcoords.push(uv[k * 2]);
            texcoords.push(uv[k * 2 + 1]);
            texcoords.push(layer);
          } else for (let q = 0; q < 3; q++) texcoords.push(0);
        }
        positions.push(wpos[p * 3]);
        positions.push(wpos[p * 3 + 1]);
        positions.push(wpos[p * 3 + 2]);
        const nx = nsum[r * 3],
          ny = nsum[r * 3 + 1],
          nz = nsum[r * 3 + 2];
        const l = Math.hypot(nx, ny, nz) || 1;
        normals.push(nx / l);
        normals.push(ny / l);
        normals.push(nz / l);
        for (let q = 0; q < 4; q++) vcolors.push(rgba[q]);
        vfinish.push(finish[0]);
        vfinish.push(finish[1]);
      }
      if (isGlass) glass[gi++] = v;
      else index[ii++] = v;
    }
  }

  const vertexCount = positions.n / 3;
  const all = new Uint32Array(ii + gi);
  all.set(index.subarray(0, ii));
  all.set(glass.subarray(0, gi), ii);
  const bevel = new Float32Array(((ii + gi) / 3) * BEVEL_FLOATS);
  bevel.set(bevelSolid.subarray(0, (ii / 3) * BEVEL_FLOATS));
  bevel.set(bevelGlass.subarray(0, (gi / 3) * BEVEL_FLOATS), (ii / 3) * BEVEL_FLOATS);
  return {
    positions: positions.done(),
    normals: normals.done(),
    colors: vcolors.done(),
    finishes: vfinish.done(),
    indices: vertexCount < 65536 ? Uint16Array.from(all) : all,
    solidIndexCount: ii,
    bevel,
    ...(texcoords ? { texcoords: texcoords.done() } : {}),
  };
}

/** What smoothMesh needs for texmaps: flatten's, and the index of each image (by name). */
interface Textured {
  tri: Int32Array;
  /** Triangles with their own coordinates (Studio's): u, v per corner. */
  uv: Map<number, number[]>;
  projections: Projection[];
  image: (name: string) => number;
}

/**
 * Rounded edges, from the mesh's own adjacency. For each edge of a triangle
 * that is a crease (a drawn LDraw line, or faces not smoothed together):
 *
 *   e = normalize(n_this + n_neighbour)   the normal right on the rounded edge
 *   v = e - n_this * dot(e, n_this)       its part perpendicular to this face
 *
 * |v| = sin(half the bend angle). The shader tilts the normal by v * (1 - d/R)
 * within R of the edge, which is the exact normal of a circular fillet of
 * radius ~R. Convex and concave edges both work: v points towards a convex
 * edge and away from a concave one. An edge with no neighbour (LDraw is full
 * of T-junctions) that carries a drawn line is assumed to be a 90° convex edge.
 *
 * Writes BEVEL_FLOATS per triangle (see MeshData.bevel): BEVEL_SLOTS edges,
 * each its code (|v| and flags) and the distance from each of the
 * triangle's corners to the edge's line. Slots 0-2 are the triangle's own
 * edges (opposite corners 0-2). The rest are "borrowed": where a flat face
 * is split into triangles (a quad along its diagonal, a polygon as a fan), a
 * triangle's corner can touch rounded edges of the face that belong to other
 * triangles; without them, that corner would be neither shaded round nor
 * trimmed at a silhouette. Distances are linear over the triangle, so the
 * GPU interpolates them exactly, and their gradient gives the direction of
 * v in the shader.
 */
function triangleBevel(
  corner: Uint32Array,
  wpos: number[],
  fn: Float64Array,
  edges: Map<number, number[]>,
  hard: Set<number>,
  edgeKey: (a: number, b: number) => number,
  find: (x: number) => number,
  boundaryBevel: boolean,
  cert: Int32Array | null,
) {
  const unit = (t: number) => {
    const x = fn[t * 3],
      y = fn[t * 3 + 1],
      z = fn[t * 3 + 2];
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  };
  const P = (v: number) => [wpos[v * 3], wpos[v * 3 + 1], wpos[v * 3 + 2]];
  const trustedOf = (t: number) => cert !== null && cert[t] === 1;

  // Own edges of a triangle, computed once each (neighbours need them too):
  // v per edge, and flags per edge (1 = concave in this winding, 2 = assumed convex).
  const nTri = corner.length / 3;
  const ownAll = new Float64Array(nTri * 9);
  const flagsAll = new Uint8Array(nTri * 3);
  const lenAll = new Float64Array(nTri * 3); // |v|
  // Per edge, the triangle across it in the same flat face (-1: none).
  const flatNb = new Int32Array(nTri * 3).fill(-1);
  // Unit face normals, for the flat-face test (coplanar and wound the same way).
  const un = new Float64Array(nTri * 3);
  for (let t = 0; t < nTri; t++) {
    const l = Math.hypot(fn[t * 3], fn[t * 3 + 1], fn[t * 3 + 2]) || 1;
    for (let j = 0; j < 3; j++) un[t * 3 + j] = fn[t * 3 + j] / l;
  }
  const sameFace = (t: number, t2: number) =>
    un[t * 3] * un[t2 * 3] + un[t * 3 + 1] * un[t2 * 3 + 1] + un[t * 3 + 2] * un[t2 * 3 + 2] > 0.9999;
  const done = new Uint8Array(nTri);
  const own = (t: number) => {
    const v = ownAll.subarray(t * 9, t * 9 + 9);
    const flags = flagsAll.subarray(t * 3, t * 3 + 3);
    if (done[t]) return { v, flags };
    done[t] = 1;
    const n = unit(t);
    for (let k = 0; k < 3; k++) {
      // Edge opposite corner k runs u -> w in this triangle's winding.
      const u = corner[t * 3 + ((k + 1) % 3)],
        w = corner[t * 3 + ((k + 2) % 3)];
      const pu = P(u),
        pw = P(w);
      const edgeLen = Math.hypot(pw[0] - pu[0], pw[1] - pu[1], pw[2] - pu[2]) || 1;
      const key = edgeKey(u, w);
      let best: number[] | null = null;
      let bestDot = -2;
      let smoothed = false;
      for (const t2 of edges.get(key) ?? []) {
        if (t2 === t) continue;
        if (flatNb[t * 3 + k] < 0 && sameFace(t, t2)) flatNb[t * 3 + k] = t2;
        let m = unit(t2);
        // Neighbour wound the same way along this edge -> its normal is flipped.
        const c2 = corner[t2 * 3] === u ? 0 : corner[t2 * 3 + 1] === u ? 1 : 2;
        if (corner[t2 * 3 + ((c2 + 1) % 3)] === w) m = [-m[0], -m[1], -m[2]];
        const d = n[0] * m[0] + n[1] * m[1] + n[2] * m[2];
        // Same smoothing group on both ends -> a smooth curve, not an edge.
        const k2u = t2 * 3 + c2;
        if (find(t * 3 + ((k + 1) % 3)) === find(k2u)) smoothed = true;
        if (d > bestDot) {
          bestDot = d;
          best = m;
        }
      }
      // From the opposite corner straight towards the edge, in this face's plane.
      const pk = P(corner[t * 3 + k]);
      const ex = pw[0] - pu[0],
        ey = pw[1] - pu[1],
        ez = pw[2] - pu[2];
      const sEdge = ((pk[0] - pu[0]) * ex + (pk[1] - pu[1]) * ey + (pk[2] - pu[2]) * ez) / (edgeLen * edgeLen);
      const tx = pu[0] + ex * sEdge - pk[0],
        ty = pu[1] + ey * sEdge - pk[1],
        tz = pu[2] + ez * sEdge - pk[2];
      let vx = 0,
        vy = 0,
        vz = 0;
      if (best && !smoothed && bestDot > BEVEL_MIN_COS) {
        let bx = n[0] + best[0],
          by = n[1] + best[1],
          bz = n[2] + best[2];
        const bl = Math.hypot(bx, by, bz) || 1;
        bx /= bl;
        by /= bl;
        bz /= bl;
        const d = bx * n[0] + by * n[1] + bz * n[2];
        vx = bx - n[0] * d;
        vy = by - n[1] * d;
        vz = bz - n[2] * d;
        if (vx * tx + vy * ty + vz * tz < 0) flags[k] = 1;
      } else if (!best && boundaryBevel && hard.has(key)) {
        // Unknown neighbour: assume a 90° convex edge.
        const tl = Math.hypot(tx, ty, tz) || 1;
        vx = (tx / tl) * Math.SQRT1_2;
        vy = (ty / tl) * Math.SQRT1_2;
        vz = (tz / tl) * Math.SQRT1_2;
        flags[k] = 2;
      }
      v[k * 3] = vx;
      v[k * 3 + 1] = vy;
      v[k * 3 + 2] = vz;
      lenAll[t * 3 + k] = Math.hypot(vx, vy, vz);
    }
    return { v, flags };
  };

  /**
   * An edge's code, constant over the triangle: |v| = sin(half the bend
   * angle), plus flags the shader needs to round silhouettes (only ever
   * convex): + 2 for an edge with an unknown neighbour, assumed convex from
   * whichever side is seen (this face's winding may point either way); + 4 on
   * a triangle whose winding is known to face outwards (BFC), where an
   * assumed edge is simply convex. Negative for a concave edge (in this
   * face's winding).
   */
  const code = (vlen: number, flags: number, trusted: boolean) => {
    const assumed = (flags & 2) !== 0 && !trusted;
    const c = Math.min(vlen, 1) + (assumed ? 2 : 0) + (trusted ? 4 : 0);
    return flags & 1 ? -c : c;
  };
  const clampDist = (d: number) => Math.min(Math.max(d, -BEVEL_FAR), BEVEL_FAR);

  // Scratch for the walks around corners (no allocation per triangle).
  const visitStamp = new Int32Array(nTri);
  let stamp = 0;
  const queue: number[] = [];
  const seen: number[] = [];

  return (t: number, out: Float32Array, o: number) => {
    out.fill(0, o, o + BEVEL_FLOATS);
    own(t);
    const trusted = trustedOf(t);
    const area2 = Math.hypot(fn[t * 3], fn[t * 3 + 1], fn[t * 3 + 2]);
    for (let k = 0; k < 3; k++) {
      const base = o + k * BEVEL_STRIDE;
      out[base] = code(lenAll[t * 3 + k], flagsAll[t * 3 + k], trusted);
      const u = corner[t * 3 + ((k + 1) % 3)] * 3,
        w = corner[t * 3 + ((k + 2) % 3)] * 3;
      const edgeLen = Math.hypot(wpos[w] - wpos[u], wpos[w + 1] - wpos[u + 1], wpos[w + 2] - wpos[u + 2]) || 1;
      // Distance to its own edge: the altitude at corner k, 0 at the other two.
      for (let i = 0; i < 3; i++) out[base + 1 + i] = i === k ? area2 / edgeLen : 0;
      for (let i = 0; i < 3; i++) out[base + 4 + i] = -BEVEL_FAR; // never past an end (see below)
    }

    // Borrow: for each corner, walk around it through the flat face (across
    // unrounded edges into coplanar, same-facing triangles) and collect the
    // face's rounded edges that meet that corner.
    let slot = 3;
    seen.length = 0;
    for (let c = 0; c < 3 && slot < BEVEL_SLOTS; c++) {
      // Both edges at this corner rounded: the face ends here, nothing to walk into.
      if (lenAll[t * 3 + ((c + 1) % 3)] !== 0 && lenAll[t * 3 + ((c + 2) % 3)] !== 0) continue;
      const V = corner[t * 3 + c];
      const pv = V * 3;
      stamp++;
      visitStamp[t] = stamp;
      queue.length = 0;
      queue.push(t);
      while (queue.length > 0 && slot < BEVEL_SLOTS) {
        const cur = queue.pop()!;
        if (cur !== t) own(cur);
        for (let k = 0; k < 3; k++) {
          const a = corner[cur * 3 + ((k + 1) % 3)],
            b = corner[cur * 3 + ((k + 2) % 3)];
          if (a !== V && b !== V) continue; // only edges at this corner
          if (lenAll[cur * 3 + k] === 0) {
            // Unrounded: carry on into the face's next triangle around V.
            const t2 = flatNb[cur * 3 + k];
            if (t2 >= 0 && visitStamp[t2] !== stamp && sameFace(t, t2)) {
              visitStamp[t2] = stamp;
              queue.push(t2);
            }
            continue;
          }
          if (cur === t) continue;
          const key = edgeKey(a, b);
          if (seen.includes(key)) continue; // our own edge, or already borrowed
          seen.push(key);
          const px = (a === V ? b : a) * 3,
            pk = corner[cur * 3 + k] * 3;
          // The edge runs from X to V. Distance to its line, signed, positive
          // towards the owner's inside; and how far past V each corner lies
          // along it. Past V (a corner of the face that bends inwards, where the
          // line would run on through this triangle), the shader measures to V
          // itself instead.
          const dx = wpos[pv] - wpos[px],
            dy = wpos[pv + 1] - wpos[px + 1],
            dz = wpos[pv + 2] - wpos[px + 2];
          const ex = -dx,
            ey = -dy,
            ez = -dz;
          const el2 = ex * ex + ey * ey + ez * ez || 1;
          const kx = wpos[pk] - wpos[pv],
            ky = wpos[pk + 1] - wpos[pv + 1],
            kz = wpos[pk + 2] - wpos[pv + 2];
          const sp = (kx * ex + ky * ey + kz * ez) / el2;
          let ix = kx - ex * sp,
            iy = ky - ey * sp,
            iz = kz - ez * sp;
          const il = Math.hypot(ix, iy, iz) || 1;
          ix /= il;
          iy /= il;
          iz /= il;
          const el = Math.sqrt(el2);
          const ux = dx / el,
            uy = dy / el,
            uz = dz / el;
          const base = o + slot * BEVEL_STRIDE;
          out[base] = code(lenAll[cur * 3 + k], flagsAll[cur * 3 + k], trusted && trustedOf(cur));
          for (let i = 0; i < 3; i++) {
            const q = corner[t * 3 + i] * 3;
            const qx = wpos[q] - wpos[pv],
              qy = wpos[q + 1] - wpos[pv + 1],
              qz = wpos[q + 2] - wpos[pv + 2];
            out[base + 1 + i] = clampDist(qx * ix + qy * iy + qz * iz);
            out[base + 4 + i] = clampDist(qx * ux + qy * uy + qz * uz);
          }
          slot++;
          if (slot >= BEVEL_SLOTS) break;
        }
      }
    }
    // Unused slots: code 0 (not rounded), far away.
    for (; slot < BEVEL_SLOTS; slot++) {
      for (let i = 0; i < 3; i++) {
        out[o + slot * BEVEL_STRIDE + 1 + i] = BEVEL_FAR;
        out[o + slot * BEVEL_STRIDE + 4 + i] = -BEVEL_FAR;
      }
    }
  };
}
