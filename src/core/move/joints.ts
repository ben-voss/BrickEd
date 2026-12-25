// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Parts with pieces that move (a pneumatic cylinder's piston rod, a valve's
 * lever, a shock absorber's rod and spring), read from how the library draws
 * them in its formed shapes (`-f1`, `-f2`, …): the same pieces, some placed
 * differently. Comparing the shapes gives each piece that moves its path (a
 * slide, a turn about a pivot, or both: a screw), and one value drives them
 * all: how far the first piece that moves has gone from where the first shape
 * has it (LDU along its slide, or degrees about its turn). Between two
 * shapes, each piece goes the same share of its way from one to the other.
 *
 * A piece that is itself drawn differently in each shape (a shock absorber's
 * spring: 41355-f1, 41355-f2) is stretched along its own Y, from the first
 * shape's drawing, between its ends as the shapes have them.
 */

import type { Mat } from "../document/Document";
import { compose, inverse } from "../ldraw/matrix";

type V3 = [number, number, number];

/** A library shape's pieces: its references. */
export interface ShapePieces {
  part: string;
  refs: readonly { file: string; color: number; m: Mat }[];
}

/** How far a piece reaches along its own Y (LDU), as drawn: for stretching (see posed). */
export type YExtent = (file: string) => { minY: number; maxY: number } | null;

/** A piece that moves: where each shape has it, and what it is drawn as in each. */
export interface MovingPiece {
  /** Its place among the parts' references. */
  index: number;
  /** Where it is in each shape (in the shapes' order). */
  poses: Mat[];
  /** What it is in each shape: all the same, but for a piece drawn in each shape (a spring). */
  files: string[];
}

/** A part whose pieces move, from its library shapes. */
export interface Movement {
  /** The part a pose of it counts as (its first shape; a hinge's shortcut). */
  part: string;
  /**
   * Its shapes' part names (`-f1`, `-f2`, …), in order; null for a place
   * between that isn't one of the library's parts (a hinge's: see hinges.ts).
   */
  shapes: (string | null)[];
  /** Whether the value is a distance (LDU, a slide) or an angle (degrees, a turn). */
  unit: "LDU" | "deg";
  /** The value at each shape (the first's is 0, but for a hinge whose table puts 0 elsewhere: see hinges.ts). */
  values: number[];
  min: number;
  max: number;
  /** The pieces, as the first shape has them. */
  refs: { file: string; color: number; m: Mat }[];
  moving: MovingPiece[];
}

/** Below this much movement (LDU, or radians), a piece hasn't moved. */
const STILL = 1e-4;

const sub = (a: readonly number[], b: readonly number[]): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: readonly number[], b: readonly number[]): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: readonly number[], k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: readonly number[]) => Math.hypot(a[0], a[1], a[2]);

/**
 * The rigid motion taking `a` to `b` (both placements in one space) as a
 * screw: a turn of `angle` (radians, right-handed about `axis`) about the
 * line through `pivot` along `axis`, and a slide of `along` on it. With no
 * turn, `axis` is the way it slides.
 */
export function screw(a: Mat, b: Mat): { axis: V3; angle: number; pivot: V3; along: number } {
  const rel = compose(b, inverse(a));
  // The rotation's axis and angle.
  const [r00, r01, r02, r10, r11, r12, r20, r21, r22] = rel;
  const t: V3 = [rel[9], rel[10], rel[11]];
  const cos = Math.max(-1, Math.min(1, (r00 + r11 + r22 - 1) / 2));
  const angle = Math.acos(cos);
  if (angle < STILL) {
    const l = len(t);
    return { axis: l > STILL ? scale(t, 1 / l) : [0, 1, 0], angle: 0, pivot: [0, 0, 0], along: l };
  }
  let axis: V3 = [r21 - r12, r02 - r20, r10 - r01];
  if (len(axis) < 1e-6) {
    // Half a turn: the axis from the symmetric part.
    const d = [r00, r11, r22];
    const i = d.indexOf(Math.max(...d));
    const col: V3 = [rel[i] + (i === 0 ? 1 : 0), rel[3 + i] + (i === 1 ? 1 : 0), rel[6 + i] + (i === 2 ? 1 : 0)];
    axis = col;
  }
  axis = scale(axis, 1 / len(axis));
  const along = dot(t, axis);
  // The pivot: the point on the axis nearest the origin that the turn leaves where it is.
  const tp = sub(t, scale(axis, along));
  const pivot = scale(add(tp, scale(cross(axis, tp), 1 / Math.tan(angle / 2))), 0.5);
  return { axis, angle, pivot, along };
}

/** A turn of `angle` radians about the line through `pivot` along unit `axis`, then a slide of `along` on it. */
function screwMat(axis: V3, angle: number, pivot: V3, along: number): Mat {
  const [x, y, z] = axis;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const C = 1 - c;
  const r = [
    x * x * C + c,
    x * y * C - z * s,
    x * z * C + y * s,
    y * x * C + z * s,
    y * y * C + c,
    y * z * C - x * s,
    z * x * C - y * s,
    z * y * C + x * s,
    z * z * C + c,
  ];
  // p + R (q - p) + along axis = R q + (p - R p + along axis).
  const rp: V3 = [
    r[0] * pivot[0] + r[1] * pivot[1] + r[2] * pivot[2],
    r[3] * pivot[0] + r[4] * pivot[1] + r[5] * pivot[2],
    r[6] * pivot[0] + r[7] * pivot[1] + r[8] * pivot[2],
  ];
  const t = add(sub(pivot, rp), scale(axis, along));
  return [...r, ...t];
}

/** The placement `share` of the way from `a` to `b` along the screw between them (0: a, 1: b). */
export function between(a: Mat, b: Mat, share: number): Mat {
  const s = screw(a, b);
  return compose(screwMat(s.axis, s.angle * share, s.pivot, s.along * share), a);
}

/**
 * A part's movement from its library shapes (at least two, in order), or
 * null if they aren't the same pieces some placed differently (shapes drawn
 * as a whole, or with pieces swapped), none moves, or two shapes have the
 * same value (pieces moving on their own: no one value drives them).
 */
export function movementOf(shapes: readonly ShapePieces[]): Movement | null {
  if (shapes.length < 2) return null;
  const first = shapes[0].refs;
  if (first.length < 2 || shapes.some((s) => s.refs.length !== first.length)) return null;
  const moving: MovingPiece[] = [];
  for (let i = 0; i < first.length; i++) {
    // (A piece named differently in a shape is drawn in each: a spring, 41355-f1 and 41355-f2, or 70450a and 70450b.)
    const files = shapes.map((s) => s.refs[i].file);
    const poses = shapes.map((s) => s.refs[i].m.slice());
    const still = poses.every((m) => m.every((v, k) => Math.abs(v - poses[0][k]) < STILL));
    if (still && files.every((f) => f.toLowerCase() === files[0].toLowerCase())) continue;
    moving.push({ index: i, poses, files });
  }
  // What drives them: the first piece that moves as a whole (not one drawn in each shape) with a value of its own
  // in each shape. None: its pieces move on their own (several joints: see mechanism.ts), not as one.
  let driven: { values: number[]; turns: boolean } | null = null;
  for (const p of moving) {
    if (!p.files.every((f) => f.toLowerCase() === p.files[0].toLowerCase()) || !p.poses.some((m, k) => k > 0 && moved(p.poses[0], m)))
      continue;
    const read = valuesOf(p.poses);
    if (new Set(read.values).size === read.values.length) {
      driven = read;
      break;
    }
  }
  if (!driven) return null;
  const { values, turns } = driven;
  return {
    part: shapes[0].part,
    shapes: shapes.map((s) => s.part),
    unit: turns ? "deg" : "LDU",
    values,
    min: Math.min(...values),
    max: Math.max(...values),
    refs: first.map((r) => ({ file: r.file, color: r.color, m: r.m.slice() })),
    moving,
  };
}

/**
 * A piece's value in each of its places (`poses`): how far it has gone from
 * the first along the screw to the one it is furthest along in (LDU), or
 * how far it has turned (degrees) if it turns in any.
 */
function valuesOf(poses: readonly Mat[]): { values: number[]; turns: boolean } {
  const screws = poses.map((m) => screw(poses[0], m));
  const turns = screws.some((s) => s.angle > STILL);
  const far = screws.reduce((best, s, k) => (measure(s, turns) > measure(screws[best], turns) ? k : best), 0);
  const way = screws[far].axis;
  const values = screws.map((s) => {
    // Signed: the same way as the furthest shape's, or the other.
    const sign = dot(s.axis, way) < 0 ? -1 : 1;
    // (Degrees to a hundredth: the library's turns are written to 3 or 4 places, 0.866 for cos 30°.)
    return turns ? Math.round((sign * s.angle * 18000) / Math.PI) / 100 || 0 : round(sign * s.along);
  });
  return { values, turns };
}

export const moved = (a: Mat, b: Mat) => a.some((v, k) => Math.abs(v - b[k]) >= STILL);
const measure = (s: { angle: number; along: number }, turns: boolean) => (turns ? s.angle : Math.abs(s.along));
const round = (v: number) => Math.round(v * 1e4) / 1e4 || 0;

/**
 * The part's pieces with its movement at `value` (kept within its range):
 * each moving piece placed between the two shapes the value falls between
 * (in order of their values), the same share of its way from one to the
 * other. A piece drawn in each shape (a spring) is the first shape's drawing,
 * stretched along its own Y so its ends are where the two shapes' ends are,
 * as `extent` says they reach (without it, the nearer shape's drawing).
 */
export function posed(movement: Movement, value: number, extent?: YExtent): { file: string; color: number; m: Mat }[] {
  const v = Math.max(movement.min, Math.min(movement.max, value));
  // The two shapes either side of it, by value.
  const order = movement.values.map((x, k) => [x, k] as const).sort((a, b) => a[0] - b[0]);
  let lo = order[0];
  let hi = order[order.length - 1];
  for (let k = 0; k + 1 < order.length; k++)
    if (v >= order[k][0] && v <= order[k + 1][0]) {
      lo = order[k];
      hi = order[k + 1];
      break;
    }
  const share = hi[0] === lo[0] ? 0 : (v - lo[0]) / (hi[0] - lo[0]);
  const out = movement.refs.map((r) => ({ ...r, m: r.m.slice() }));
  for (const p of movement.moving) {
    const [a, b] = [p.poses[lo[1]], p.poses[hi[1]]];
    const same = p.files[lo[1]].toLowerCase() === p.files[hi[1]].toLowerCase();
    const where = between(a, b, share);
    if (same) {
      out[p.index] = { ...out[p.index], file: p.files[lo[1]], m: where };
      continue;
    }
    // Drawn in each shape: the first shape's drawing, stretched between where the two shapes' ends are.
    const m = stretched(
      p.files[0],
      where,
      [
        { m: a, file: p.files[lo[1]], weight: 1 - share },
        { m: b, file: p.files[hi[1]], weight: share },
      ],
      extent,
    );
    out[p.index] = m ? { ...out[p.index], file: p.files[0], m } : { ...out[p.index], file: p.files[share < 0.5 ? lo[1] : hi[1]], m: where };
  }
  return out;
}

/**
 * A piece drawn in each shape (a spring), placed as `base` (its first
 * shape's drawing) in the frame `where`, stretched along its own Y so its
 * ends are where the shapes' (`at`) ends are, weighted. Null if `extent`
 * doesn't say how far the drawings reach.
 */
export function stretched(
  base: string,
  where: Mat,
  at: readonly { m: Mat; file: string; weight: number }[],
  extent: YExtent | undefined,
): Mat | null {
  const e0 = extent?.(base);
  const ends = at.map((s) => extent?.(s.file));
  if (!e0 || e0.maxY - e0.minY < STILL || ends.some((e) => !e)) return null;
  // Its two ends (along its own Y) where each shape has them, weighted; in the posed piece's own frame.
  const end = (m: Mat, y: number) => [m[1] * y + m[9], m[4] * y + m[10], m[7] * y + m[11]];
  const toWhere = inverse(where);
  const yIn = (q: readonly number[]) => toWhere[3] * q[0] + toWhere[4] * q[1] + toWhere[5] * q[2] + toWhere[10];
  const mix = (y: (e: { minY: number; maxY: number }) => number) =>
    at.reduce<number[]>((sum, s, k) => end(s.m, y(ends[k]!)).map((v, n) => sum[n] + v * s.weight), [0, 0, 0]);
  const lowY = yIn(mix((e) => e.minY));
  const highY = yIn(mix((e) => e.maxY));
  // The first shape's drawing from its own ends to these: scaled along Y, then moved along it.
  const k = (highY - lowY) / (e0.maxY - e0.minY);
  const stretch: Mat = [1, 0, 0, 0, k, 0, 0, 0, 1, 0, lowY - k * e0.minY, 0];
  return compose(where, stretch);
}

/** The value a shape has (by part name), or null if it isn't one of the movement's. */
export function valueOfShape(movement: Movement, part: string): number | null {
  const i = movement.shapes.findIndex((s) => s !== null && s.toLowerCase() === part.toLowerCase());
  return i < 0 ? null : movement.values[i];
}

/** The shape whose value `value` is (within half a hundredth), if any: the part as the library has it. */
export function shapeAt(movement: Movement, value: number): string | null {
  const i = movement.values.findIndex((v, k) => movement.shapes[k] !== null && Math.abs(v - value) < 0.005);
  return i < 0 ? null : movement.shapes[i];
}
