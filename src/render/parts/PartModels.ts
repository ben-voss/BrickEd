// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { Box3, Matrix3, Matrix4, Vector3 } from "three";
import { normaliseName } from "@core/ldraw/parse";
import type { ColorDef, LodData, PartGeometryData } from "@core/types";
import { GeometryClient } from "../GeometryClient";
import { holdLayers, layersOfPart, releaseLayers } from "../texmaps";

/**
 * Library parts as single self-contained models (mesh, studs, edge and
 * conditional lines merged into flat arrays in part space), for the parts
 * panel's pictures and preview. No WebGL here: PartStage turns a model into
 * something drawable on whichever renderer shows it.
 *
 * Parts come from a geometry worker of their own: the editor's worker hands
 * each stud kind out only once, to the scene.
 */

export interface PartModel {
  name: string;
  positions: Float32Array;
  normals: Float32Array;
  /** rgba per vertex: alpha < 0 = the part's colour */
  colours: Float32Array;
  /** Texmaps' (u, v, layer + 1) per vertex (see MeshData.texcoords), if any piece has them. */
  texcoords?: Float32Array;
  indices: Uint16Array | Uint32Array;
  /**
   * Per triangle (in index order), 1 where its winding isn't known (not
   * BFC-certified all the way down), so it may face either way: drawn from
   * both sides. None if every triangle's is known.
   */
  twoSided?: Uint8Array;
  /** indices [0, solid) are drawn in the part's colour; [solid, end) are fixed-transparent ("glass"). */
  solid: number;
  /** Bounds in part (LDraw) space. */
  box: Box3;
  /** Edge lines (pairs), in part space. */
  linePositions: Float32Array;
  /** rgba per vertex: alpha -1 = part colour, -2 = part edge colour */
  lineColours: Float32Array;
  /** Conditional lines (pairs), each vertex with both control points. */
  cond: { positions: Float32Array; control1: Float32Array; control2: Float32Array; colours: Float32Array };
}

/** Parts kept built (least recently used are dropped first). */
const CACHE = 300;

export class PartModels {
  private readonly worker: GeometryClient;
  private colourMap = new Map<number, ColorDef>();
  /** Built parts, least recently used first; null = could not be built. */
  private readonly built = new Map<string, PartModel | null>();
  /** The texmap layers each built part holds (see texmaps.ts), released when it is dropped. */
  private readonly held = new Map<string, number[]>();
  /** Stud geometry by kind, kept for the life of the worker. */
  private readonly studKinds: PartGeometryData[] = [];
  /** Loads run one at a time, so stud kinds always arrive before parts that use them. */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(libraryBase?: string) {
    this.worker = new GeometryClient(libraryBase);
  }

  setColours(colours: Iterable<ColorDef>) {
    this.colourMap = new Map([...colours].map((c) => [c.code, c]));
  }

  colour(code: number): ColorDef | undefined {
    return this.colourMap.get(code) ?? this.colourMap.get(7);
  }

  /** The model of a part already loaded (null: it couldn't be built; undefined: not loaded). */
  get(file: string): PartModel | null | undefined {
    const name = normaliseName(file);
    const m = this.built.get(name);
    if (m !== undefined) {
      // Most recently used goes last.
      this.built.delete(name);
      this.built.set(name, m);
    }
    return m;
  }

  /** Loads the parts not loaded yet, in one worker request. */
  load(files: string[]): Promise<void> {
    const run = async () => {
      const names = [...new Set(files.map(normaliseName))].filter((n) => !this.built.has(n));
      if (!names.length) return;
      try {
        const result = await this.worker.parts({ names, embedded: [] });
        for (const k of result.studKinds) this.studKinds[k.kind] = k.data;
        const byName = new Map(result.parts.map((p) => [p.name, p]));
        for (const n of names) {
          const p = byName.get(n);
          this.built.set(n, p ? assemblePart(p, this.studKinds, (c) => this.colourMap.get(c)) : null);
          if (p) {
            const layers = layersOfPart(p);
            holdLayers(layers);
            this.held.set(n, layers);
          }
        }
      } catch {
        for (const n of names) this.built.set(n, null);
      }
      for (const n of this.built.keys()) {
        if (this.built.size <= CACHE) break;
        this.drop(n);
      }
    };
    const next = this.chain.then(run);
    this.chain = next.catch(() => {});
    return next;
  }

  private drop(name: string) {
    this.built.delete(name);
    releaseLayers(this.held.get(name) ?? []);
    this.held.delete(name);
  }

  dispose() {
    this.worker.dispose();
    for (const n of [...this.built.keys()]) this.drop(n);
  }
}

/**
 * Merges a part's mesh with its studs (full detail, from the worker's stud
 * kinds) and gathers its lines: one self-contained model in part space.
 * Fixed stud colours are looked up with `colourOf`.
 */
export function assemblePart(
  part: PartGeometryData,
  studKinds: readonly (PartGeometryData | undefined)[],
  colourOf: (code: number) => ColorDef | undefined,
): PartModel {
  const pieces: { lod: LodData; m: Matrix4 | null; colour: number }[] = [{ lod: part, m: null, colour: -1 }];
  const s = part.studs;
  for (let i = 0; i < s.kind.length; i++) {
    const kind = studKinds[s.kind[i]];
    if (kind) pieces.push({ lod: kind, m: new Matrix4().fromArray(s.matrix, i * 16), colour: s.color[i] });
  }

  let nv = 0,
    ni = 0,
    nl = 0,
    nc = 0;
  for (const { lod } of pieces) {
    nv += lod.positions.length / 3;
    ni += lod.indices.length;
    nl += lod.linePositions.length / 3;
    nc += lod.condPositions.length / 6;
  }
  const positions = new Float32Array(nv * 3),
    normals = new Float32Array(nv * 3),
    colours = new Float32Array(nv * 4);
  const texcoords = pieces.some(({ lod }) => lod.texcoords) ? new Float32Array(nv * 3) : null;
  const indices = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const linePositions = new Float32Array(nl * 3),
    lineColours = new Float32Array(nl * 4);
  const cond = {
    positions: new Float32Array(nc * 6),
    control1: new Float32Array(nc * 6),
    control2: new Float32Array(nc * 6),
    colours: new Float32Array(nc * 8),
  };

  const v = new Vector3();
  const nm = new Matrix3();
  const fixed = (colour: number, edge: boolean): [number, number, number, number] | null => {
    if (colour < 0) return null;
    const c = colourOf(colour);
    return c ? [...(edge ? c.edge : c.rgb), c.alpha] : null;
  };
  const writePoint = (out: Float32Array, o: number, src: Float32Array, i: number, m: Matrix4 | null) => {
    v.fromArray(src, i);
    if (m) v.applyMatrix4(m);
    v.toArray(out, o);
  };
  /** Copies rgba, replacing "the part's colour" (alpha < 0) with a stud's fixed colour. */
  const writeColour = (out: Float32Array, o: number, src: Float32Array, i: number, colour: number) => {
    const a = src[i + 3];
    const f = a < 0 ? fixed(colour, a < -1.5) : null;
    if (f) out.set(f, o);
    else out.set(src.subarray(i, i + 4), o);
  };

  let vo = 0;
  const bases: number[] = [];
  for (const { lod, m, colour } of pieces) {
    bases.push(vo);
    if (m) nm.getNormalMatrix(m);
    for (let i = 0; i < lod.positions.length / 3; i++, vo++) {
      writePoint(positions, vo * 3, lod.positions, i * 3, m);
      v.fromArray(lod.normals, i * 3);
      if (m) v.applyMatrix3(nm).normalize();
      v.toArray(normals, vo * 3);
      writeColour(colours, vo * 4, lod.colors, i * 4, colour);
      if (texcoords && lod.texcoords) texcoords.set(lod.texcoords.subarray(i * 3, i * 3 + 3), vo * 3);
    }
  }
  // Solid triangles of every piece first, then the transparent ones.
  let io = 0;
  const twoSided = new Uint8Array(ni / 3);
  let anyTwoSided = false;
  const copyIndices = (glass: boolean) =>
    pieces.forEach(({ lod }, p) => {
      const from = glass ? lod.solidIndexCount : 0;
      const to = glass ? lod.indices.length : lod.solidIndexCount;
      // A triangle's winding is known where its own edges' bevel codes have the + 4 (see LodData.bevel).
      const stride = lod.bevel.length / (lod.indices.length / 3);
      for (let i = from; i < to; i += 3) {
        if (stride > 0 && Math.abs(lod.bevel[(i / 3) * stride]) < 4) {
          twoSided[io / 3] = 1;
          anyTwoSided = true;
        }
        for (let k = 0; k < 3; k++) indices[io++] = lod.indices[i + k] + bases[p];
      }
    });
  copyIndices(false);
  const solid = io;
  copyIndices(true);

  let lo = 0,
    co = 0;
  for (const { lod, m, colour } of pieces) {
    for (let i = 0; i < lod.linePositions.length / 3; i++, lo++) {
      writePoint(linePositions, lo * 3, lod.linePositions, i * 3, m);
      writeColour(lineColours, lo * 4, lod.lineColors, i * 4, colour);
    }
    for (let i = 0; i < lod.condPositions.length / 6; i++, co++) {
      for (const j of [0, 3]) {
        writePoint(cond.positions, co * 6 + j, lod.condPositions, i * 6 + j, m);
        writePoint(cond.control1, co * 6 + j, lod.condControl1, i * 6 + j, m);
        writePoint(cond.control2, co * 6 + j, lod.condControl2, i * 6 + j, m);
      }
      writeColour(cond.colours, co * 8, lod.condColors, i * 8, colour);
      writeColour(cond.colours, co * 8 + 4, lod.condColors, i * 8 + 4, colour);
    }
  }

  const box = new Box3().setFromArray(positions);
  return {
    name: part.name,
    positions,
    normals,
    colours,
    ...(texcoords ? { texcoords } : {}),
    indices,
    ...(anyTwoSided ? { twoSided } : {}),
    solid,
    box,
    linePositions,
    lineColours,
    cond,
  };
}
