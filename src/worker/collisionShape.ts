// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A part's shape for collision detection (core/ldraw/collision.ts): boxes
 * that follow its surface, from the triangles of its body.
 *
 * 1. Cells of CELL LDU, lined up with the part's origin, are marked where a
 *    triangle passes through them. Before that, each triangle is moved a
 *    hair (NUDGE) into the part's material: behind its face, by its BFC
 *    winding, or towards the part's middle where the winding isn't known.
 *    LDraw parts that touch share a face on a multiple of 2 LDU, a cell
 *    boundary; nudged, each marks only the cell on its own side, so parts
 *    that touch never share a cell.
 * 2. The marked cells are merged into boxes, greedily: along X, then Z,
 *    then Y.
 *
 * The result follows the surface, so hollow parts stay hollow (a brick's
 * underside, an arch's opening) and slopes and round parts are stepped.
 */

/** Cell size, LDU: stud (4), plate (8) and stud spacing (10, 20) measures all fall on cell boundaries. */
export const CELL = 2;
/** How far a triangle is moved into the part's material before marking cells, LDU. */
const NUDGE = 0.01;
/** Most cells a part's grid may have; beyond it, the part is one box (its bounds). */
const MAX_CELLS = 16_000_000;

/**
 * Boxes (min x, y, z, max x, y, z; 6 numbers each, part space) for the
 * triangles `tri` (9 numbers each) not marked in `skip`. `certified[t]`: the
 * triangle's winding is known (BFC), and it is counter-clockwise seen from
 * outside. Empty for no triangles.
 */
export function collisionBoxes(tri: ArrayLike<number>, count: number, skip: Uint8Array, certified: ArrayLike<number>): Float32Array {
  // The body's bounds, and its middle (for triangles without a known winding).
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let used = 0;
  for (let t = 0; t < count; t++) {
    if (skip[t]) continue;
    used++;
    for (let v = 0; v < 9; v++) {
      const c = tri[t * 9 + v];
      const k = v % 3;
      if (c < lo[k]) lo[k] = c;
      if (c > hi[k]) hi[k] = c;
    }
  }
  if (used === 0) return new Float32Array(0);
  const mid = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);

  // The grid: whole cells from the origin's lattice, one more each side for nudged faces on the bounds.
  const o = lo.map((v) => (Math.floor(v / CELL) - 1) * CELL);
  const n = [0, 1, 2].map((k) => Math.ceil((hi[k] - o[k]) / CELL) + 1);
  if (n[0] * n[1] * n[2] > MAX_CELLS) return new Float32Array([...lo, ...hi]);
  const marked = new Uint8Array(n[0] * n[1] * n[2]);
  const at = (x: number, y: number, z: number) => (y * n[2] + z) * n[0] + x;

  const v0 = [0, 0, 0],
    v1 = [0, 0, 0],
    v2 = [0, 0, 0];
  const half = CELL / 2 - 1e-4; // a triangle only touching a cell's side doesn't mark it
  for (let t = 0; t < count; t++) {
    if (skip[t]) continue;
    const b = t * 9;
    for (let k = 0; k < 3; k++) {
      v0[k] = tri[b + k];
      v1[k] = tri[b + 3 + k];
      v2[k] = tri[b + 6 + k];
    }
    // Its normal, pointing out of the part.
    const e1 = [v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]];
    const e2 = [v2[0] - v0[0], v2[1] - v0[1], v2[2] - v0[2]];
    const nn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const len = Math.hypot(nn[0], nn[1], nn[2]);
    if (len < 1e-9) continue; // degenerate
    let s = OUTWARD / len;
    if (!certified[t]) {
      const c = [0, 1, 2].map((k) => (v0[k] + v1[k] + v2[k]) / 3 - mid[k]);
      s = (c[0] * nn[0] + c[1] * nn[1] + c[2] * nn[2] >= 0 ? 1 : -1) / len;
    }
    // Into the material: against the outward normal.
    for (let k = 0; k < 3; k++) {
      const d = -nn[k] * s * NUDGE;
      v0[k] += d;
      v1[k] += d;
      v2[k] += d;
    }
    if (!prepare(v0, v1, v2, half)) continue;
    const cmin = [0, 1, 2].map((k) => Math.max(0, Math.floor((Math.min(v0[k], v1[k], v2[k]) - o[k]) / CELL)));
    const cmax = [0, 1, 2].map((k) => Math.min(n[k] - 1, Math.floor((Math.max(v0[k], v1[k], v2[k]) - o[k]) / CELL)));
    for (let y = cmin[1]; y <= cmax[1]; y++) {
      const cy = o[1] + (y + 0.5) * CELL;
      for (let z = cmin[2]; z <= cmax[2]; z++) {
        const cz = o[2] + (z + 0.5) * CELL;
        for (let x = cmin[0]; x <= cmax[0]; x++) {
          const i = at(x, y, z);
          if (!marked[i] && meets(o[0] + (x + 0.5) * CELL, cy, cz)) marked[i] = 1;
        }
      }
    }
  }

  // Greedy merge: a run along X, widened along Z while every row is full, then along Y while every layer is.
  const out: number[] = [];
  const full = (x0: number, x1: number, y: number, z: number) => {
    for (let x = x0; x <= x1; x++) if (marked[at(x, y, z)] !== 1) return false;
    return true;
  };
  for (let y = 0; y < n[1]; y++)
    for (let z = 0; z < n[2]; z++)
      for (let x = 0; x < n[0]; x++) {
        if (marked[at(x, y, z)] !== 1) continue;
        let x1 = x;
        while (x1 + 1 < n[0] && marked[at(x1 + 1, y, z)] === 1) x1++;
        let z1 = z;
        while (z1 + 1 < n[2] && full(x, x1, y, z1 + 1)) z1++;
        let y1 = y;
        const layer = (yy: number) => {
          for (let zz = z; zz <= z1; zz++) if (!full(x, x1, yy, zz)) return false;
          return true;
        };
        while (y1 + 1 < n[1] && layer(y1 + 1)) y1++;
        for (let yy = y; yy <= y1; yy++) for (let zz = z; zz <= z1; zz++) for (let xx = x; xx <= x1; xx++) marked[at(xx, yy, zz)] = 2;
        out.push(o[0] + x * CELL, o[1] + y * CELL, o[2] + z * CELL, o[0] + (x1 + 1) * CELL, o[1] + (y1 + 1) * CELL, o[2] + (z1 + 1) * CELL);
      }
  return new Float32Array(out);
}

/**
 * The sign that makes (v1 - v0) x (v2 - v0) point out of the part for a
 * counter-clockwise (BFC) triangle, in LDraw's space (checked in tests on a
 * real brick).
 */
export const OUTWARD = 1;

/**
 * The triangle-box test (the separating axis test, Akenine-Möller, 2001),
 * split in two for testing one triangle against many cells: prepare() works
 * out, for each of the 13 axes (the box's 3, the triangle's normal, and each
 * box axis crossed with each edge), the triangle's extent along it and the
 * cube's radius; meets() then only projects a cell's centre.
 */
const AXES = 13;
/** Per axis: x, y, z, the triangle's min and max along it, the cube's radius. */
const axes = new Float64Array(AXES * 6);
let axisCount = 0;

/** Sets up meets() for the triangle a, b, d and cubes of half size h; false if it's degenerate. */
function prepare(a: number[], b: number[], d: number[], h: number): boolean {
  axisCount = 0;
  const add = (lx: number, ly: number, lz: number) => {
    if (Math.abs(lx) + Math.abs(ly) + Math.abs(lz) < 1e-12) return; // parallel: one of the others
    const q0 = a[0] * lx + a[1] * ly + a[2] * lz;
    const q1 = b[0] * lx + b[1] * ly + b[2] * lz;
    const q2 = d[0] * lx + d[1] * ly + d[2] * lz;
    const j = axisCount++ * 6;
    axes[j] = lx;
    axes[j + 1] = ly;
    axes[j + 2] = lz;
    axes[j + 3] = Math.min(q0, q1, q2);
    axes[j + 4] = Math.max(q0, q1, q2);
    axes[j + 5] = h * (Math.abs(lx) + Math.abs(ly) + Math.abs(lz));
  };
  add(1, 0, 0);
  add(0, 1, 0);
  add(0, 0, 1);
  const e = [
    [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
    [d[0] - b[0], d[1] - b[1], d[2] - b[2]],
    [a[0] - d[0], a[1] - d[1], a[2] - d[2]],
  ];
  const nx = e[0][1] * e[1][2] - e[0][2] * e[1][1];
  const ny = e[0][2] * e[1][0] - e[0][0] * e[1][2];
  const nz = e[0][0] * e[1][1] - e[0][1] * e[1][0];
  if (Math.abs(nx) + Math.abs(ny) + Math.abs(nz) < 1e-12) return false;
  add(nx, ny, nz);
  for (const [x, y, z] of e) {
    add(0, -z, y);
    add(z, 0, -x);
    add(-y, x, 0);
  }
  return true;
}

/** Whether the prepared triangle meets the cube centred on cx, cy, cz. */
function meets(cx: number, cy: number, cz: number): boolean {
  for (let j = 0; j < axisCount * 6; j += 6) {
    const c = cx * axes[j] + cy * axes[j + 1] + cz * axes[j + 2];
    const r = axes[j + 5];
    if (axes[j + 3] > c + r || axes[j + 4] < c - r) return false;
  }
  return true;
}
