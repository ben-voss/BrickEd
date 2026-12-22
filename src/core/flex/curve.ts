// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The curve of a flexible part's path, as LDCad draws it: a cubic Bézier
 * between each point and the next, leaving a point along its local -Y and
 * arriving along the next one's:
 *
 *   B0 = P[i],  B1 = P[i] - Y[i] * next[i],  B2 = P[i+1] + Y[i+1] * prev[i+1],  B3 = P[i+1]
 *
 * Measured by distance along it (arc length), from a dense polyline. The
 * frames along it turn as little as possible about the curve (rotation
 * minimising frames, by double reflection: Wang, Jüttler, Zheng and Liu,
 * "Computation of rotation minimizing frames", 2008), starting from each
 * point's own frame; whatever roll is left on reaching the next point is
 * spread evenly over the segment, so the frames match every point's.
 *
 * Given a twist instead (BrickEd's `0 !BRICKED TWIST`), only the first
 * point's frame counts: the frames are carried along the whole path, turning
 * as little as possible, and rolled by the twist spread evenly along it (by
 * distance), so a part can be twisted by any amount, whole turns too; the
 * other points' rolls follow from it (see twistedPoints).
 *
 * Frames are LDraw transforms (Mat) laid out as a point's: local -Y along the
 * path, X and Z across it.
 */

import type { Mat } from "../document/Document";

export type V3 = [number, number, number];

/** What the curve needs of a point: its transform and its handle lengths behind and ahead. */
export interface CurvePoint {
  m: Mat;
  prev: number;
  next: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3, fallback: V3 = [1, 0, 0]): V3 => {
  const l = len(a);
  return l > 1e-12 ? scale(a, 1 / l) : fallback;
};
/** a with its part along t taken out, made unit length. */
const across = (a: V3, t: V3, fallback?: V3): V3 => unit(sub(a, scale(t, dot(a, t))), fallback);

/** A point's position, and its local X and Y axes (the columns of its orientation). */
export const positionOf = (m: Mat): V3 => [m[9], m[10], m[11]];
export const xAxisOf = (m: Mat): V3 => [m[0], m[3], m[6]];
export const yAxisOf = (m: Mat): V3 => [m[1], m[4], m[7]];

/** Some vector at right angles to unit vector t. */
function perpendicular(t: V3): V3 {
  const a: V3 = Math.abs(t[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return across(a, t);
}

/**
 * A frame (Mat) at position p, going along unit tangent t, with its X axis
 * x made square to t (a segment laid along a chord on a tight bend would
 * otherwise be sheared, and look flattened).
 */
export function frameMat(p: V3, t: V3, xNear: V3): Mat {
  const x = across(xNear, t, perpendicular(t));
  const y = scale(t, -1);
  const z = cross(x, y);
  return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2], p[0], p[1], p[2]];
}

/** Rotates v about unit axis k by angle a (Rodrigues). */
function rotate(v: V3, k: V3, a: number): V3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return add(add(scale(v, c), scale(cross(k, v), s)), scale(k, dot(k, v) * (1 - c)));
}

export interface CurveSample {
  /** Distance along the curve, LDU. */
  s: number;
  p: V3;
  /** Unit direction of travel. */
  t: V3;
  /** Unit X axis of the frame (across the curve). */
  x: V3;
}

/** Polyline steps per Bézier segment. */
const STEPS = 64;

export class PathCurve {
  /** The dense polyline, with its distances, tangents and frames. */
  private readonly samples: CurveSample[] = [];
  /** Where each point is along the curve (LDU). */
  readonly pointAt: number[] = [];
  /**
   * The roll from the first point to the last beyond the frames' own
   * (radians, about the direction of travel): the twist given, or what the
   * points' own frames make (each segment's left-over roll, added up).
   */
  readonly roll: number = 0;

  /** `twist`: radians from start to end (see above); if not given, every point's own roll is kept. */
  constructor(points: readonly CurvePoint[], twist?: number) {
    if (points.length === 0) return;
    const first = points[0];
    let x = xAxisOf(first.m);
    let s = 0;
    this.pointAt.push(0);
    if (points.length === 1) {
      const t = unit(scale(yAxisOf(first.m), -1), [0, -1, 0]);
      this.samples.push({ s: 0, p: positionOf(first.m), t, x: across(x, t, perpendicular(t)) });
      return;
    }
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i];
      const b = points[i + 1];
      const b0 = positionOf(a.m);
      const b3 = positionOf(b.m);
      const b1 = sub(b0, scale(yAxisOf(a.m), a.next));
      const b2 = add(b3, scale(yAxisOf(b.m), b.prev));
      const at = (u: number): V3 => {
        const v = 1 - u;
        return add(add(scale(b0, v * v * v), scale(b1, 3 * v * v * u)), add(scale(b2, 3 * v * u * u), scale(b3, u * u * u)));
      };
      const d = (u: number): V3 => {
        const v = 1 - u;
        return add(add(scale(sub(b1, b0), 3 * v * v), scale(sub(b2, b1), 6 * v * u)), scale(sub(b3, b2), 3 * u * u));
      };
      // The direction at u: the derivative, or where it vanishes (a handle of length 0), the chord nearby.
      const tangent = (u: number, p: V3): V3 => {
        const dv = d(u);
        if (len(dv) > 1e-9) return unit(dv);
        const q = at(Math.min(1, Math.max(0, u + (u < 0.5 ? 1e-3 : -1e-3))));
        return unit(u < 0.5 ? sub(q, p) : sub(p, q), unit(sub(b3, b0), [0, -1, 0]));
      };
      const start = this.samples.length;
      // The first point's frame starts the curve; later points continue from the frame reached.
      let p = b0;
      let t = tangent(0, p);
      if (i === 0) x = across(xAxisOf(a.m), t, perpendicular(t));
      if (i === 0) this.samples.push({ s, p, t, x });
      for (let k = 1; k <= STEPS; k++) {
        const pn = at(k / STEPS);
        const tn = tangent(k / STEPS, pn);
        // Double reflection: reflect the frame across the bisecting plane of the step, then so the tangents agree.
        const v1 = sub(pn, p);
        const c1 = dot(v1, v1);
        if (c1 > 1e-18) {
          const xl = sub(x, scale(v1, (2 / c1) * dot(v1, x)));
          const tl = sub(t, scale(v1, (2 / c1) * dot(v1, t)));
          const v2 = sub(tn, tl);
          const c2 = dot(v2, v2);
          x = c2 > 1e-18 ? sub(xl, scale(v2, (2 / c2) * dot(v2, xl))) : xl;
        }
        x = across(x, tn, perpendicular(tn));
        s += len(v1);
        p = pn;
        t = tn;
        this.samples.push({ s, p, t, x });
      }
      this.pointAt.push(s);
      if (twist !== undefined) continue;
      // The roll left over on reaching point i + 1, spread over this segment.
      const want = across(xAxisOf(b.m), t, x);
      const roll = Math.atan2(dot(cross(x, want), t), dot(x, want));
      this.roll += roll;
      const s0 = this.samples[start].s;
      const span = s - s0;
      if (Math.abs(roll) > 1e-9 && span > 1e-9) {
        for (let k = start + 1; k < this.samples.length; k++) {
          const q = this.samples[k];
          q.x = across(rotate(q.x, q.t, (roll * (q.s - s0)) / span), q.t, q.x);
        }
      }
      x = this.samples[this.samples.length - 1].x;
    }
    if (twist === undefined) return;
    this.roll = twist;
    if (Math.abs(twist) > 1e-12 && s > 1e-9) for (const q of this.samples) q.x = across(rotate(q.x, q.t, (twist * q.s) / s), q.t, q.x);
  }

  /** Total length, LDU. */
  get length(): number {
    return this.samples.length ? this.samples[this.samples.length - 1].s : 0;
  }

  /** Position, direction and frame at distance s along the curve (clamped to its ends). */
  sample(s: number): CurveSample {
    const q = this.samples;
    if (q.length === 1 || s <= 0) return { ...q[0], s: Math.max(s, 0) };
    if (s >= this.length) return { ...q[q.length - 1] };
    let lo = 0;
    let hi = q.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (q[mid].s <= s) lo = mid;
      else hi = mid;
    }
    const a = q[lo];
    const b = q[hi];
    const f = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0;
    const t = unit(add(scale(a.t, 1 - f), scale(b.t, f)), a.t);
    const x = across(add(scale(a.x, 1 - f), scale(b.x, f)), t, a.x);
    return { s, p: add(scale(a.p, 1 - f), scale(b.p, f)), t, x };
  }

  /** The frame at distance s, as an LDraw transform laid out as a path point's. */
  frame(s: number): Mat {
    const q = this.sample(s);
    return frameMat(q.p, q.t, q.x);
  }
}
