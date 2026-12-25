// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Bending the stretched pieces of a flexible part (see
 * BEND_ATTRIBUTES_GLSL in materials.ts). A flexible part's generated file
 * places one stretched copy of its piece per segment of its path, each
 * along its segment's chord: neighbours meet end to end, at an angle, so
 * the outside of each bend shows a step in the shading. Here each copy that
 * meets its neighbour gets, at that end, a cross-section shared with it,
 * square to the bisector of their two directions: the vertex shader blends from
 * the frame at one end to the frame at the other along the piece, so both
 * neighbours have the same cross-section, and the same normals, at their
 * joint.
 *
 * Nothing about paths is needed: copies of one part, both stretched, whose
 * ends meet.
 */

import { DataTexture, FloatType, Matrix4, NearestFilter, Quaternion, RGBAFormat, Vector3 } from "three";

/** Where a piece's ends are in its own space: its Y range, about its middle across. */
export interface PieceRange {
  lo: number;
  hi: number;
  cx: number;
  cz: number;
}

/** A copy bent: its matrix at its low-Y end and at its high-Y end. */
export interface Bent {
  lo: Matrix4;
  hi: Matrix4;
  /** The first copy (lowest index) of the run of joined copies it is in: one part, for its colour variation. */
  first: number;
}

/** How near two ends must be to count as meeting (LDU). */
const MEET = 0.05;

/** A copy's columns (its part's X, Y and Z placed, with their scale) and whether it is stretched along Y. */
interface Columns {
  x: Vector3;
  y: Vector3;
  z: Vector3;
  stretched: boolean;
  /** +1 or -1: the handedness of its columns (mirrored or not) */
  hand: number;
}

function columnsOf(m: Matrix4): Columns | null {
  const x = new Vector3();
  const y = new Vector3();
  const z = new Vector3();
  m.extractBasis(x, y, z);
  const [lx, ly, lz] = [x.length(), y.length(), z.length()];
  if (lx < 1e-9 || ly < 1e-9 || lz < 1e-9) return null;
  const stretched = Math.abs(ly / lx - 1) > 1e-3 || Math.abs(ly / lz - 1) > 1e-3;
  return { x, y, z, stretched, hand: Math.sign(x.clone().cross(y).dot(z)) };
}

/** The matrix with columns x, y, z that puts part-space point (cx, ey, cz) at `at`. */
function endMatrix(x: Vector3, y: Vector3, z: Vector3, at: Vector3, r: PieceRange, ey: number): Matrix4 {
  const t = at.clone().sub(x.clone().multiplyScalar(r.cx)).sub(y.clone().multiplyScalar(ey)).sub(z.clone().multiplyScalar(r.cz));
  return new Matrix4().makeBasis(x, y, z).setPosition(t);
}

/**
 * For each copy (`matrices`) of a piece whose ends are at `range`: bent, if
 * it meets another end to end (the low end of one at the high end of the
 * other), else null.
 */
export function bendsOf(all: readonly Matrix4[], range: PieceRange): (Bent | null)[] {
  // Only stretched copies bend: find them cheaply first (most parts, and every
  // stud, have none), and work on just those.
  const which: number[] = [];
  for (let i = 0; i < all.length; i++) if (isStretched(all[i])) which.push(i);
  const out: (Bent | null)[] = new Array(all.length).fill(null);
  if (which.length < 2) return out;
  const bent = bendsOfStretched(
    which.map((i) => all[i]),
    range,
  );
  which.forEach((i, j) => {
    const b = bent[j];
    if (b) out[i] = { ...b, first: which[b.first] };
  });
  return out;
}

/** Whether a copy is stretched along Y (as columnsOf decides), without allocating. */
function isStretched(m: Matrix4): boolean {
  const e = m.elements;
  const lx = Math.hypot(e[0], e[1], e[2]);
  const ly = Math.hypot(e[4], e[5], e[6]);
  const lz = Math.hypot(e[8], e[9], e[10]);
  if (lx < 1e-9 || ly < 1e-9 || lz < 1e-9) return false;
  return Math.abs(ly / lx - 1) > 1e-3 || Math.abs(ly / lz - 1) > 1e-3;
}

function bendsOfStretched(matrices: readonly Matrix4[], range: PieceRange): (Bent | null)[] {
  const n = matrices.length;
  const cols = matrices.map(columnsOf);
  const lo = matrices.map((m) => new Vector3(range.cx, range.lo, range.cz).applyMatrix4(m));
  const hi = matrices.map((m) => new Vector3(range.cx, range.hi, range.cz).applyMatrix4(m));
  // Each copy's matrix at its low and high end, where it meets another.
  const atLo: (Matrix4 | null)[] = new Array(n).fill(null);
  const atHi: (Matrix4 | null)[] = new Array(n).fill(null);
  // Runs of joined copies (union-find, the lowest index at the root).
  const up = Array.from({ length: n }, (_, i) => i);
  const root = (i: number): number => (up[i] === i ? i : (up[i] = root(up[i])));
  const turn = new Quaternion();
  const join = (a: number, b: number) => {
    const ca = cols[a];
    const cb = cols[b];
    if (!ca || !cb || !ca.stretched || !cb.stretched || ca.hand !== cb.hand) return;
    // a's high end at b's low end (they run the same way).
    if (hi[a].distanceTo(lo[b]) > MEET || atHi[a] || atLo[b]) return;
    const at = hi[a].clone().add(lo[b]).multiplyScalar(0.5);
    const da = ca.y.clone().normalize();
    const db = cb.y.clone().normalize();
    const along = da.clone().add(db);
    if (along.lengthSq() < 1e-6) return; // folded right back
    along.normalize();
    // At the joint both have the same cross-section: each one's X and Z turned from its own
    // direction to the bisector, averaged (the same, for pieces square and rolled alike), and Y
    // along the bisector (as long as each one's).
    const xa = ca.x.clone().applyQuaternion(turn.setFromUnitVectors(da, along));
    const za = ca.z.clone().applyQuaternion(turn);
    const xb = cb.x.clone().applyQuaternion(turn.setFromUnitVectors(db, along));
    const zb = cb.z.clone().applyQuaternion(turn);
    const x = xa.add(xb).multiplyScalar(0.5);
    const z = za.add(zb).multiplyScalar(0.5);
    atHi[a] = endMatrix(x, along.clone().multiplyScalar(ca.y.length()), z, at, range, range.hi);
    atLo[b] = endMatrix(x, along.clone().multiplyScalar(cb.y.length()), z, at, range, range.lo);
    const [p, q] = [root(a), root(b)];
    if (p !== q) up[Math.max(p, q)] = Math.min(p, q);
  };
  // Each copy's low end, by where it is (in cells of 1 LDU), to find what meets each high end.
  const cell = (v: Vector3, dx = 0, dy = 0, dz = 0) => `${Math.round(v.x) + dx},${Math.round(v.y) + dy},${Math.round(v.z) + dz}`;
  const lows = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const k = cell(lo[i]);
    const list = lows.get(k);
    if (list) list.push(i);
    else lows.set(k, [i]);
  }
  for (let a = 0; a < n; a++)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) for (const b of lows.get(cell(hi[a], dx, dy, dz)) ?? []) if (b !== a) join(a, b);
  return matrices.map((m, i) =>
    atLo[i] || atHi[i]
      ? {
          lo: atLo[i] ?? m.clone(),
          hi: atHi[i] ?? m.clone(),
          first: root(i),
        }
      : null,
  );
}

/** Texels per row of the bend table. */
export const BEND_WIDTH = 4096;
/** Texels per entry: the bend's four columns, then its Y range (start, 1 / length). */
const TEXELS = 5;

/**
 * Every bent copy's bend, in a float texture the vertex shaders read by the
 * copy's entry (carried in its ifin.z; 0 is none): its high end's matrix less
 * its low end's, and the part-space Y range to blend over. A texture rather
 * than more instanced attributes: the realistic material already uses 15 of
 * the 16 vertex attributes WebGL guarantees.
 */
export class BendTable {
  private data = new Float32Array(BEND_WIDTH * 4 * 4);
  private rows = 4;
  private next = 1;
  private readonly free: number[] = [];
  /** The texture, for the shaders' uBendTable (replaced when the table grows). */
  readonly uniform = { value: this.texture() };

  private texture() {
    const t = new DataTexture(this.data, BEND_WIDTH, this.rows, RGBAFormat, FloatType);
    t.magFilter = t.minFilter = NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  }

  /** A new entry's number. */
  add(bent: Bent, range: PieceRange): number {
    const e = this.free.pop() ?? this.next++;
    if ((e + 1) * TEXELS > BEND_WIDTH * this.rows) {
      const old = this.data;
      this.rows *= 2;
      this.data = new Float32Array(BEND_WIDTH * this.rows * 4);
      this.data.set(old);
      this.uniform.value.dispose();
      this.uniform.value = this.texture();
    }
    const o = e * TEXELS * 4;
    const lo = bent.lo.elements;
    const hi = bent.hi.elements;
    for (let k = 0; k < 16; k++) this.data[o + k] = hi[k] - lo[k];
    this.data[o + 16] = range.lo;
    this.data[o + 17] = 1 / Math.max(range.hi - range.lo, 1e-9);
    this.uniform.value.needsUpdate = true;
    return e;
  }

  /** Entries no longer used. */
  remove(entries: Iterable<number>) {
    for (const e of entries) if (e > 0) this.free.push(e);
  }
}

/** The table every batch's bends go in (one per page: the views share one renderer). */
export const bendTable = new BendTable();
