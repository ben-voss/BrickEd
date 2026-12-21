// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A part's solid as fine cells (FINE LDU cubes) in the part's own space:
 * the first step of the brick-grid volume (see BrickVolume).
 *
 * Every cell a triangle touches is solid (the surface), then everything the
 * outside can't reach without crossing the surface is solid too (the
 * inside, found by flood-filling the outside from the grid's border).
 *
 * A part's underside is taken as closed: a hollow open only downwards (a
 * brick's, under its tubes) is solid too. In a model nearly every such
 * hollow is shut by what the part stands on, and light can't get in; where
 * it isn't (an overhang), the inside is dark anyway. Left open, a brick's
 * thin walls would fill only part of each brick-grid cell, and a pillar of
 * bricks would let light through. Openings to the side (an arch, a Technic
 * hole) are still reached from the side, and stay empty.
 *
 * Studs are drawn as instances of their own (see Studs.ts), so they are
 * added here from their kinds.
 */

import type { MeshData, PartStuds } from "@core/types";

/** Fine cell size, LDU: divides every brick-grid cell (see BrickVolume). */
export const FINE = 2;

export interface PartGrid {
  /** Part-space centres of the solid fine cells: x, y, z each. */
  centres: Float32Array;
  /** Solid fine cells. */
  count: number;
  /** The grid itself (for tests and debugging): part space corner of cell (0, 0, 0), size, and 1 where solid. */
  origin: [number, number, number];
  dims: [number, number, number];
  solid: Uint8Array;
}

/** The solid of `mesh` plus its studs (`studs`, drawn from `kinds`). */
export function voxelizePart(mesh: MeshData, studs?: PartStuds, kinds?: readonly (MeshData | undefined)[]): PartGrid {
  const tris = triangles(mesh, studs, kinds);
  if (tris.length === 0) return { centres: new Float32Array(0), count: 0, origin: [0, 0, 0], dims: [0, 0, 0], solid: new Uint8Array(0) };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i += 3)
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], tris[i + a]);
      max[a] = Math.max(max[a], tris[i + a]);
    }
  // The work is done on a grid shifted by half a cell, whose centres lie on multiples of FINE: where
  // LDraw parts put most faces, so a face passes through one layer of cells instead of lying between
  // two. Its cells: centres c0 + i FINE, with one empty cell all round so the outside surrounds the part.
  const c0 = min.map((v) => (Math.floor(v / FINE) - 1) * FINE);
  const n = [0, 1, 2].map((a) => Math.ceil((max[a] - c0[a]) / FINE) + 2) as [number, number, number];
  const [nx, ny, nz] = n;
  const grid = new Uint8Array(nx * ny * nz);
  const at = (x: number, y: number, z: number) => x + nx * (y + ny * z);

  // 1. Surface: every shifted cell a triangle touches.
  const half = (FINE / 2) * 1.0001;
  const c = [0, 0, 0];
  for (let t = 0; t < tris.length; t += 9) {
    const lo = [0, 1, 2].map((a) => Math.min(tris[t + a], tris[t + 3 + a], tris[t + 6 + a]));
    const hi = [0, 1, 2].map((a) => Math.max(tris[t + a], tris[t + 3 + a], tris[t + 6 + a]));
    const i0 = lo.map((v, a) => Math.max(0, Math.floor((v - c0[a]) / FINE + 0.5 - 0.001)));
    const i1 = hi.map((v, a) => Math.min(n[a] - 1, Math.floor((v - c0[a]) / FINE + 0.5 + 0.001)));
    for (let z = i0[2]; z <= i1[2]; z++)
      for (let y = i0[1]; y <= i1[1]; y++)
        for (let x = i0[0]; x <= i1[0]; x++) {
          const k = at(x, y, z);
          if (grid[k]) continue;
          c[0] = c0[0] + x * FINE;
          c[1] = c0[1] + y * FINE;
          c[2] = c0[2] + z * FINE;
          if (triangleTouchesBox(tris, t, c, half)) grid[k] = 1;
        }
  }

  // 2. Outside: flood fill the empty shifted cells reachable from the border (cell 0, 0, 0 is empty),
  // the layer below the part (LDraw +y is down) excepted, so the underside counts as closed.
  const OUTSIDE = 2;
  const queue = new Int32Array(nx * ny * nz);
  let head = 0;
  let tail = 0;
  grid[0] = OUTSIDE;
  queue[tail++] = 0;
  while (head < tail) {
    const k = queue[head++];
    const x = k % nx;
    const y = Math.floor(k / nx) % ny;
    const z = Math.floor(k / (nx * ny));
    const visit = (j: number) => {
      if (grid[j] === 0) {
        grid[j] = OUTSIDE;
        queue[tail++] = j;
      }
    };
    if (x > 0) visit(k - 1);
    if (x < nx - 1) visit(k + 1);
    if (y > 0) visit(k - nx);
    if (y < ny - 2) visit(k + nx);
    if (z > 0) visit(k - nx * ny);
    if (z < nz - 1) visit(k + nx * ny);
  }
  // The layer below the part was kept out of the fill only to close the underside: it is outside.
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) grid[at(x, ny - 1, z)] = OUTSIDE;

  // 3. Solid: the real grid's cell j lies between shifted cells j and j + 1 on each axis (it spans
  // c0 + j FINE to c0 + (j + 1) FINE): solid if none of those 8 is outside. So a box from -10 to 10
  // fills exactly the cells from -10 to 10.
  const dims = [nx - 1, ny - 1, nz - 1] as [number, number, number];
  const solid = new Uint8Array(dims[0] * dims[1] * dims[2]);
  let count = 0;
  for (let z = 0; z < dims[2]; z++)
    for (let y = 0; y < dims[1]; y++)
      for (let x = 0; x < dims[0]; x++) {
        let inside = true;
        for (let d = 0; d < 8 && inside; d++) if (grid[at(x + (d & 1), y + ((d >> 1) & 1), z + (d >> 2))] === OUTSIDE) inside = false;
        if (inside) {
          solid[x + dims[0] * (y + dims[1] * z)] = 1;
          count++;
        }
      }
  const centres = new Float32Array(count * 3);
  let o = 0;
  for (let z = 0; z < dims[2]; z++)
    for (let y = 0; y < dims[1]; y++)
      for (let x = 0; x < dims[0]; x++)
        if (solid[x + dims[0] * (y + dims[1] * z)]) {
          centres[o++] = c0[0] + (x + 0.5) * FINE;
          centres[o++] = c0[1] + (y + 0.5) * FINE;
          centres[o++] = c0[2] + (z + 0.5) * FINE;
        }
  return { centres, count, origin: c0 as [number, number, number], dims, solid };
}

/** The part's triangles and its studs' (in part space), 9 numbers each. */
function triangles(mesh: MeshData, studs?: PartStuds, kinds?: readonly (MeshData | undefined)[]): Float32Array {
  const parts: { m: MeshData; matrix: Float32Array | null; at: number }[] = [{ m: mesh, matrix: null, at: 0 }];
  if (studs && kinds)
    for (let i = 0; i < studs.kind.length; i++) {
      const k = kinds[studs.kind[i]];
      if (k) parts.push({ m: k, matrix: studs.matrix, at: i * 16 });
    }
  const total = parts.reduce((n, p) => n + p.m.indices.length, 0);
  const out = new Float32Array(total * 3);
  let o = 0;
  for (const { m, matrix, at } of parts) {
    const p = m.positions;
    for (let i = 0; i < m.indices.length; i++) {
      const v = m.indices[i] * 3;
      const [x, y, z] = [p[v], p[v + 1], p[v + 2]];
      if (matrix) {
        const e = matrix;
        out[o++] = e[at] * x + e[at + 4] * y + e[at + 8] * z + e[at + 12];
        out[o++] = e[at + 1] * x + e[at + 5] * y + e[at + 9] * z + e[at + 13];
        out[o++] = e[at + 2] * x + e[at + 6] * y + e[at + 10] * z + e[at + 14];
      } else {
        out[o++] = x;
        out[o++] = y;
        out[o++] = z;
      }
    }
  }
  return out;
}

/**
 * Whether triangle `t` (9 numbers at tris[t]) touches the axis-aligned box
 * centred at `c` with half size `h`: the separating axis test of
 * Akenine-Möller (the box's 3 axes, the triangle's normal, and the 9 cross
 * products of edges and axes).
 */
export function triangleTouchesBox(tris: ArrayLike<number>, t: number, c: readonly number[], h: number): boolean {
  const v0 = [tris[t] - c[0], tris[t + 1] - c[1], tris[t + 2] - c[2]];
  const v1 = [tris[t + 3] - c[0], tris[t + 4] - c[1], tris[t + 5] - c[2]];
  const v2 = [tris[t + 6] - c[0], tris[t + 7] - c[1], tris[t + 8] - c[2]];
  // The box's axes.
  for (let a = 0; a < 3; a++) {
    if (Math.min(v0[a], v1[a], v2[a]) > h || Math.max(v0[a], v1[a], v2[a]) < -h) return false;
  }
  const e0 = [v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]];
  const e1 = [v2[0] - v1[0], v2[1] - v1[1], v2[2] - v1[2]];
  const e2 = [v0[0] - v2[0], v0[1] - v2[1], v0[2] - v2[2]];
  // Edge x axis.
  for (const e of [e0, e1, e2])
    for (let a = 0; a < 3; a++) {
      // axis = e x unit(a)
      const ax = [0, 0, 0];
      ax[(a + 1) % 3] = e[(a + 2) % 3];
      ax[(a + 2) % 3] = -e[(a + 1) % 3];
      const p0 = ax[0] * v0[0] + ax[1] * v0[1] + ax[2] * v0[2];
      const p1 = ax[0] * v1[0] + ax[1] * v1[1] + ax[2] * v1[2];
      const p2 = ax[0] * v2[0] + ax[1] * v2[1] + ax[2] * v2[2];
      const r = h * (Math.abs(ax[0]) + Math.abs(ax[1]) + Math.abs(ax[2]));
      if (Math.min(p0, p1, p2) > r || Math.max(p0, p1, p2) < -r) return false;
    }
  // The triangle's plane.
  const n = [e0[1] * e1[2] - e0[2] * e1[1], e0[2] * e1[0] - e0[0] * e1[2], e0[0] * e1[1] - e0[1] * e1[0]];
  const d = n[0] * v0[0] + n[1] * v0[1] + n[2] * v0[2];
  const r = h * (Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]));
  return Math.abs(d) <= r;
}
