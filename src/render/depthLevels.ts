// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Tie levels for copies that overlap (see DEPTH_BIAS in materials.ts): two
 * copies whose bounds overlap may have faces in the same plane, which
 * flicker unless one is drawn a little nearer. So copies that overlap get
 * different levels, and the nearer one is the same every frame.
 *
 * Greedy colouring of the overlap graph: each copy takes its level from last
 * time if none of its neighbours (seen so far) has it, so an edit elsewhere
 * doesn't change who wins; otherwise the lowest level free. With more
 * neighbours than levels some must share (rare: a stack only needs two).
 */

/** Bounds of one copy: min x, y, z, max x, y, z (LDU). */
export type Bounds = readonly [number, number, number, number, number, number];

/** Boxes must overlap by more than this (LDU) on every axis: parts that only touch don't count. */
export const OVERLAP_TOLERANCE = 0.5;
/** Spatial hash cell size (LDU): a little over a 2 x 2 brick. */
const CELL = 80;
/** A box over this many cells is checked against every copy instead. */
const MAX_CELLS = 64;

/**
 * Levels (0..levels-1) of the copies with a level above 0, by key. `boxes`
 * are the copies' bounds by key; `previous` is the last result.
 */
export function depthLevels(
  boxes: ReadonlyMap<string, Bounds>,
  previous: ReadonlyMap<string, number>,
  levels: number,
): Map<string, number> {
  const n = boxes.size;
  const keys = [...boxes.keys()];
  const box = new Float64Array(n * 6);
  const lo = new Int32Array(n * 3);
  const hi = new Int32Array(n * 3);
  const big: number[] = [];
  const small: number[] = [];
  for (let i = 0; i < n; i++) {
    const b = boxes.get(keys[i])!;
    let cells = 1;
    for (let a = 0; a < 3; a++) {
      box[i * 6 + a] = b[a];
      box[i * 6 + a + 3] = b[a + 3];
      lo[i * 3 + a] = Math.floor((b[a] + OVERLAP_TOLERANCE) / CELL);
      hi[i * 3 + a] = Math.max(lo[i * 3 + a], Math.floor((b[a + 3] - OVERLAP_TOLERANCE) / CELL));
      cells *= hi[i * 3 + a] - lo[i * 3 + a] + 1;
    }
    (cells > MAX_CELLS ? big : small).push(i);
  }
  const overlaps = (i: number, j: number) => {
    const a = i * 6;
    const b = j * 6;
    for (let k = 0; k < 3; k++)
      if (Math.min(box[a + k + 3], box[b + k + 3]) - Math.max(box[a + k], box[b + k]) <= OVERLAP_TOLERANCE) return false;
    return true;
  };

  // Big copies first (a baseplate): each later copy is checked against all of them.
  const level = new Int8Array(n);
  const result = new Map<string, number>();
  const cells = new Map<number, number[]>();
  const assign = (i: number, used: number) => {
    const prev = previous.get(keys[i]) ?? 0;
    let l = prev;
    if (used & (1 << prev)) {
      l = 0;
      while (l < levels && used & (1 << l)) l++;
      if (l === levels) l = prev;
    }
    level[i] = l;
    if (l > 0) result.set(keys[i], l);
  };
  for (let bi = 0; bi < big.length; bi++) {
    const i = big[bi];
    let used = 0;
    for (let bj = 0; bj < bi; bj++) if (overlaps(i, big[bj])) used |= 1 << level[big[bj]];
    assign(i, used);
  }
  for (const i of small) {
    let used = 0;
    for (const j of big) if (overlaps(i, j)) used |= 1 << level[j];
    for (let x = lo[i * 3]; x <= hi[i * 3]; x++)
      for (let y = lo[i * 3 + 1]; y <= hi[i * 3 + 1]; y++)
        for (let z = lo[i * 3 + 2]; z <= hi[i * 3 + 2]; z++) {
          // A hash, not a unique key: copies in a cell that shares it are only extra candidates.
          const k = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
          const list = cells.get(k);
          if (list) {
            for (const j of list) if (overlaps(i, j)) used |= 1 << level[j];
            list.push(i);
          } else cells.set(k, [i]);
        }
    assign(i, used);
  }
  return result;
}
