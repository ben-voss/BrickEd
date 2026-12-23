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
 * A circle point (LDCad's `[type=circle]`) is a wheel or pulley the path
 * wraps round, as a belt does: the path arrives on a line touching its
 * circle, goes round it the way the point says, and leaves on another;
 * between two circle points it runs straight from one circle to the next
 * (their common tangent), and to or from an ordinary point it is a Bézier
 * curve as usual, the circle point's handle along the tangent. LDCad's
 * documentation doesn't say which way round is clockwise, nor how the path
 * joins a circle. Clockwise is right-handed about the plane's first axis
 * crossed with its second (about +Z for xy, about -X for zy): from the
 * first axis towards the second, clockwise as LDraw's front view shows xy
 * (Y down). Checked against a crossed rubber band made in LDCad (xyCW round
 * one pulley, xyCCW round the other, bezier points where it crosses); zy is
 * taken to follow xy. The path joins as a belt would. A circle point at an end only starts
 * or ends the path where it touches its circle. Its frame's roll is not one
 * of the path's (prevYRoll and nextYRoll are kept, not drawn).
 *
 * Frames are LDraw transforms (Mat) laid out as a point's: local -Y along the
 * path, X and Z across it.
 */

import type { Mat } from "../document/Document";

export type V3 = [number, number, number];

/**
 * A circle point's guide (LDCad's `[type=circle]`): the path wraps round a
 * circle of radius `r` about the point's position, in its local XY plane
 * (normal Z) or ZY plane (normal X), clockwise or not (see circleOf).
 */
export interface CircleGuide {
  r: number;
  plane: "xy" | "zy";
  cw: boolean;
}

/** What the curve needs of a point: its transform and its handle lengths behind and ahead; a circle point, its circle. */
export interface CurvePoint {
  m: Mat;
  prev: number;
  next: number;
  circle?: CircleGuide | null;
  /**
   * An end on something it slides over (a tube on a nozzle): how far the
   * path runs straight from it, along the way it goes there, before it
   * bends (LDU; see withLeads).
   */
  lead?: number;
}

/**
 * The points with each end's lead (CurvePoint.lead) made a straight run: a
 * point that far along from the end, as it is turned, with the handles
 * between the two along that line (so the Bézier between them is straight),
 * the end's other handle moved on to it. Those points are `virtual`: not
 * the path's own. Not on a loop, or a circle point; and no more than
 * LEAD_SHARE of the way to the point next to it (ends close together).
 */
/** The most of the way to the point next to it an end's lead goes (see withLeads). */
const LEAD_SHARE = 0.4;

function withLeads(points: readonly CurvePoint[], looped: boolean): (CurvePoint & { virtual?: boolean })[] {
  const out: (CurvePoint & { virtual?: boolean })[] = points.slice();
  if (looped || points.length < 2) return out;
  const moved = (m: Mat, d: number): Mat => {
    const y = yAxisOf(m);
    return [...m.slice(0, 9), m[9] - y[0] * d, m[10] - y[1] * d, m[11] - y[2] * d];
  };
  const leadOf = (p: CurvePoint, by: CurvePoint) =>
    p.lead && !p.circle ? Math.min(p.lead, LEAD_SHARE * len(sub(positionOf(p.m), positionOf(by.m)))) : 0;
  const lastLead = leadOf(points[points.length - 1], points[points.length - 2]);
  const firstLead = leadOf(points[0], points[1]);
  const last = { ...points[points.length - 1], lead: lastLead };
  if (last.lead > 1e-6) {
    // Arriving along its -Y: the straight run is behind it.
    out.splice(
      out.length - 1,
      1,
      { ...last, m: moved(last.m, -last.lead), next: last.next, virtual: true },
      { ...last, prev: last.lead / 3 },
    );
    out[out.length - 2].prev = last.prev;
    out[out.length - 2].next = last.lead / 3;
  }
  const first = { ...points[0], lead: firstLead };
  if (first.lead > 1e-6) {
    out.splice(
      0,
      1,
      { ...first, next: first.lead / 3 },
      { ...first, m: moved(first.m, first.lead), prev: first.lead / 3, next: first.next, virtual: true },
    );
  }
  return out;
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

  /**
   * `twist`: radians from start to end (see above); if not given, every
   * point's own roll is kept. `looped` (LDCad's CONTENT `[looped=true]`, a
   * rubber band): the path goes on from its last point back to its first.
   */
  constructor(given: readonly CurvePoint[], twist?: number, looped = false) {
    if (given.length === 0) return;
    const points = withLeads(given, looped);
    const first = points[0];
    let x = xAxisOf(first.m);
    let s = 0;
    this.pointAt.push(0);
    const guides = points.map(circleOf);
    // (Looped round a single circle point: the whole circle, a belt as it lies on its own.)
    if (points.length === 1 && !(looped && guides[0])) {
      const t = unit(scale(yAxisOf(first.m), -1), [0, -1, 0]);
      this.samples.push({ s: 0, p: positionOf(first.m), t, x: across(x, t, perpendicular(t)) });
      return;
    }
    const pieces = piecesOf(points, guides, looped);
    // Where the roll was last set by a point (an ordinary one's frame): what is left on reaching the next is spread from there.
    let anchor = 0;
    for (const piece of pieces) {
      const start = this.samples.length;
      let p = piece.at(0);
      let t = tangentOf(piece, 0, p);
      if (start === 0) {
        x = across(x, t, perpendicular(t));
        this.samples.push({ s, p, t, x });
      }
      for (let k = 1; k <= piece.steps; k++) {
        const u = k / piece.steps;
        const pn = piece.at(u);
        const tn = tangentOf(piece, u, pn);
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
      if (piece.reaches !== undefined && !points[piece.reaches].virtual) this.pointAt.push(s);
      const to = piece.reaches === undefined ? null : points[piece.reaches];
      if (twist !== undefined || !to || guides[piece.reaches!]) continue;
      // The roll left over on reaching an ordinary point, spread since the last one.
      const want = across(xAxisOf(to.m), t, x);
      const roll = Math.atan2(dot(cross(x, want), t), dot(x, want));
      this.roll += roll;
      const s0 = this.samples[anchor].s;
      const span = s - s0;
      if (Math.abs(roll) > 1e-9 && span > 1e-9) {
        for (let k = anchor + 1; k < this.samples.length; k++) {
          const q = this.samples[k];
          q.x = across(rotate(q.x, q.t, (roll * (q.s - s0)) / span), q.t, q.x);
        }
      }
      x = this.samples[this.samples.length - 1].x;
      anchor = this.samples.length - 1;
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

/** A circle point's circle, placed: centre, unit normal, radius, the way round (+1 right-handed about the normal), plane axes. */
interface Placed {
  c: V3;
  n: V3;
  r: number;
  sense: 1 | -1;
  e1: V3;
  e2: V3;
}

const columnOf = (m: Mat, k: number): V3 => [m[k], m[3 + k], m[6 + k]];

/** A point's circle placed where it is, or null if it isn't a circle point (or its radius is none). */
function circleOf(p: CurvePoint): Placed | null {
  const g = p.circle;
  if (!g || !(g.r > 1e-9)) return null;
  // Clockwise is right-handed about first axis x second: Z for xy, -X for zy.
  const n = g.plane === "xy" ? unit(columnOf(p.m, 2), [0, 0, 1]) : unit(scale(columnOf(p.m, 0), -1), [-1, 0, 0]);
  const e1 = perpendicular(n);
  return { c: positionOf(p.m), n, r: g.r, sense: g.cw ? 1 : -1, e1, e2: cross(n, e1) };
}

/** Where the path touches a circle, and which way it goes there. */
interface Touch {
  p: V3;
  d: V3;
}

const clampUnit = (v: number) => Math.max(-1, Math.min(1, v));

/**
 * The line touching circle g that a belt takes from q (`into`) or to q
 * (not): in g's plane, q seen as it lies over it. Where q is inside the
 * circle, the nearest the circle comes.
 */
function touching(g: Placed, q: V3, into: boolean): Touch {
  const qx = dot(sub(q, g.c), g.e1);
  const qy = dot(sub(q, g.c), g.e2);
  // Into it: from q to the centre, D; out: from the centre to q. Either way D·m = ∓sense·r, m = d × n.
  const dx = into ? -qx : qx;
  const dy = into ? -qy : qy;
  const l = Math.hypot(dx, dy);
  const phi = Math.atan2(dy, dx);
  const theta = phi + Math.asin(clampUnit(((into ? -1 : 1) * g.sense * g.r) / Math.max(l, 1e-9)));
  return onCircle(g, theta);
}

/** The point of circle g where the path goes along in-plane angle theta (g's way round), and that direction. */
function onCircle(g: Placed, theta: number): Touch {
  const d = add(scale(g.e1, Math.cos(theta)), scale(g.e2, Math.sin(theta)));
  const m = cross(d, g.n);
  return { p: add(g.c, scale(m, g.sense * g.r)), d };
}

/** The line from circle a to circle b a belt takes, each its own way round: where it leaves a and reaches b. */
function between(a: Placed, b: Placed): [Touch, Touch] {
  const along = dot(a.n, b.n);
  if (Math.abs(along) < 0.999) {
    // Not in parallel planes: to b's centre, then onto b from there.
    const out = touching(a, b.c, false);
    return [out, touching(b, out.p, true)];
  }
  // b's way round as seen about a's normal.
  const sb = (along > 0 ? b.sense : -b.sense) as 1 | -1;
  const dx = dot(sub(b.c, a.c), a.e1);
  const dy = dot(sub(b.c, a.c), a.e2);
  const l = Math.hypot(dx, dy);
  const theta = Math.atan2(dy, dx) + Math.asin(clampUnit((a.sense * a.r - sb * b.r) / Math.max(l, 1e-9)));
  const out = onCircle(a, theta);
  const m = cross(out.d, a.n);
  return [out, { p: add(b.c, scale(m, sb * b.r)), d: out.d }];
}

/** A stretch of the curve: a Bézier segment or an arc, by u from 0 to 1. */
interface Piece {
  at(u: number): V3;
  d(u: number): V3;
  steps: number;
  /** The point it reaches (its index), if it ends at one: a segment does, an arc doesn't. */
  reaches?: number;
}

/** A cubic Bézier piece. */
function bezier(b0: V3, b1: V3, b2: V3, b3: V3, reaches: number): Piece {
  return {
    at: (u) => {
      const v = 1 - u;
      return add(add(scale(b0, v * v * v), scale(b1, 3 * v * v * u)), add(scale(b2, 3 * v * u * u), scale(b3, u * u * u)));
    },
    d: (u) => {
      const v = 1 - u;
      return add(add(scale(sub(b1, b0), 3 * v * v), scale(sub(b2, b1), 6 * v * u)), scale(sub(b3, b2), 3 * u * u));
    },
    steps: STEPS,
    reaches,
  };
}

/** The arc of circle g from where the path reaches it to where it leaves, its way round; null if none. */
function arc(g: Placed, from: V3, to: V3): Piece | null {
  const a = unit(sub(from, g.c));
  const b = unit(sub(to, g.c));
  const axis = scale(g.n, g.sense);
  let angle = Math.atan2(dot(cross(a, b), axis), dot(a, b));
  if (angle < 0) angle += 2 * Math.PI;
  if (angle < 1e-6 || angle > 2 * Math.PI - 1e-6) return null;
  return {
    at: (u) => add(g.c, scale(rotate(a, axis, angle * u), g.r)),
    d: (u) => scale(cross(axis, rotate(a, axis, angle * u)), g.r * angle),
    steps: Math.max(8, Math.ceil((angle / (2 * Math.PI)) * 128)),
  };
}

/** Once round circle g, its way round, from where it goes along e1 (a loop of one circle point). */
function wholeCircle(g: Placed): Piece {
  const start = onCircle(g, 0).p;
  const a = unit(sub(start, g.c));
  const axis = scale(g.n, g.sense);
  const angle = 2 * Math.PI;
  return {
    at: (u) => add(g.c, scale(rotate(a, axis, angle * u), g.r)),
    d: (u) => scale(cross(axis, rotate(a, axis, angle * u)), g.r * angle),
    steps: 128,
  };
}

/**
 * The pieces of a path in order: from each point to the next a Bézier
 * segment (from or to where a circle point's circle is touched, along it),
 * and round each circle point between the ends, its arc.
 */
function piecesOf(points: readonly CurvePoint[], guides: readonly (Placed | null)[], looped: boolean): Piece[] {
  const n = points.length;
  if (n === 1 && looped && guides[0]) return [wholeCircle(guides[0])];
  const into: (Touch | null)[] = Array(n).fill(null);
  const out: (Touch | null)[] = Array(n).fill(null);
  /** The segments: from each point to the next, and, looped, from the last back to the first. */
  const links = Array.from({ length: looped ? n : n - 1 }, (_, i) => [i, (i + 1) % n] as const);
  for (const [i, j] of links) {
    const a = guides[i];
    const b = guides[j];
    if (a && b) [out[i], into[j]] = between(a, b);
    else if (a) out[i] = touching(a, positionOf(points[j].m), false);
    else if (b) into[j] = touching(b, positionOf(points[i].m), true);
  }
  const round = (i: number) => {
    const g = guides[i];
    return g && into[i] && out[i] ? arc(g, into[i]!.p, out[i]!.p) : null;
  };
  const pieces: Piece[] = [];
  for (const [i, j] of links) {
    // Looped, the first circle's arc comes last (the path starts where it leaves it).
    const r = i === 0 && looped ? null : round(i);
    if (r) pieces.push(r);
    const a = points[i];
    const b = points[j];
    const b0 = out[i]?.p ?? positionOf(a.m);
    const b3 = into[j]?.p ?? positionOf(b.m);
    const chord = len(sub(b3, b0));
    // Straight from circle to circle; else each end's handle, along its tangent where it touches a circle.
    const ahead = guides[i] && guides[j] ? chord / 3 : a.next;
    const behind = guides[i] && guides[j] ? chord / 3 : b.prev;
    const b1 = out[i] ? add(b0, scale(out[i]!.d, ahead)) : sub(b0, scale(yAxisOf(a.m), ahead));
    const b2 = into[j] ? sub(b3, scale(into[j]!.d, behind)) : add(b3, scale(yAxisOf(b.m), behind));
    pieces.push(bezier(b0, b1, b2, b3, j));
  }
  const last = looped ? round(0) : null;
  if (last) pieces.push(last);
  return pieces;
}

/** The direction at u: the derivative, or where it vanishes (a handle of length 0), the chord nearby. */
function tangentOf(piece: Piece, u: number, p: V3): V3 {
  const dv = piece.d(u);
  if (len(dv) > 1e-9) return unit(dv);
  const q = piece.at(Math.min(1, Math.max(0, u + (u < 0.5 ? 1e-3 : -1e-3))));
  return unit(u < 0.5 ? sub(q, p) : sub(p, q), unit(sub(piece.at(1), piece.at(0)), [0, -1, 0]));
}
