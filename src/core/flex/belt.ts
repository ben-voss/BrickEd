// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Rubber belts (families.ts): a looped path round circle points, the
 * pulleys it goes round (see curve.ts), kept at the belt's own length.
 *
 * Laid on its own, a belt is one circle point, the loop round it the
 * belt's own circle (as the library part lies: in its XY plane). Round
 * pulleys, a belt's length is set by where they are and how big: when one
 * is moved (or added, or made bigger or smaller), it is slid straight
 * towards or away from the others (the middle of their centres, in the
 * belt's plane) until the belt is its length again, as a stretched belt
 * pulls a loose pulley in. One circle point on its own is made the size
 * the belt goes round.
 */

import type { Mat } from "../document/Document";
import { PathCurve, frameMat, positionOf, type CircleGuide, type V3 } from "./curve";
import { formatMm, getParam, setParam, type PathPoint } from "./ldcadPath";

/** A pulley's radius when one is added (LDU): a Technic bush's groove, as the formed belt 85543-f4 goes round. */
export const PULLEY_RADIUS = 8.5;

/** A circle point at `m` of radius `r` (LDU), the loop going round it clockwise in its XY plane (LDCad's default). */
export function circlePoint(m: Mat, r: number): PathPoint {
  return {
    meta: {
      cmd: "PATH_POINT",
      params: [
        ["type", "circle"],
        ["cirR", formatMm(r)],
        ["cirDir", "xyCW"],
      ],
    },
    m: m.slice(),
    prev: 0,
    next: 0,
    circle: { r, plane: "xy", cw: true },
  };
}

/** A circle point with radius `r` (LDU) instead; any other point as it is. */
export function withRadius(p: PathPoint, r: number): PathPoint {
  if (!p.circle) return p;
  const meta = { cmd: p.meta.cmd, params: p.meta.params.map(([k, v]) => [k, v] as [string, string]) };
  setParam(meta, "cirR", formatMm(r));
  return { ...p, meta, circle: { ...p.circle, r } };
}

/** LDCad's cirDir for a circle: its plane and way round. */
const cirDir = (c: CircleGuide) => `${c.plane}${c.cw ? "CW" : "CCW"}`;

/** A circle point going round its circle the other way (`cw`); any other point as it is. */
export function withWrap(p: PathPoint, cw: boolean): PathPoint {
  if (!p.circle || p.circle.cw === cw) return p;
  const circle = { ...p.circle, cw };
  const meta = { cmd: p.meta.cmd, params: p.meta.params.map(([k, v]) => [k, v] as [string, string]) };
  setParam(meta, "cirDir", cirDir(circle));
  return { ...p, meta, circle };
}

/** A path point's handles' default when one is made a plain point again. */
const PLAIN_HANDLE = 0;

/**
 * Point `index` of a path (`curve` its curve as it is) made a circle point
 * of radius `r`: its circle in the plane the path bends in there (its
 * frame's XY or ZY, whichever the bend lies more in; XY if it runs
 * straight), its centre `r` in on the inside of the bend, going round the
 * way the path goes, so the path touches the circle where the point was.
 */
export function asCirclePoint(points: readonly PathPoint[], index: number, curve: PathCurve, r: number): PathPoint {
  const p = points[index];
  const s = curve.pointAt[index] ?? 0;
  const h = Math.min(4, curve.length / 8);
  const a = curve.sample(s - h).p;
  const b = curve.sample(s + h).p;
  const here = curve.sample(s);
  // Towards the inside of the bend: the second difference.
  const bend = sub(add(a, b), scale(here.p, 2));
  const x: V3 = [p.m[0], p.m[3], p.m[6]];
  const z: V3 = [p.m[2], p.m[5], p.m[8]];
  const plane = Math.abs(dot(bend, z)) > Math.abs(dot(bend, x)) + 1e-9 ? "zy" : "xy";
  // In the plane: across the path along X (xy) or Z (zy), to the bend's side (else +X or +Z).
  const side = plane === "xy" ? x : z;
  const inward = scale(side, dot(bend, side) < 0 ? -1 : 1);
  const c = add(positionOf(p.m), scale(inward, r));
  // Its circle's normal (as curve.ts places it), and the way round that passes the point going along t.
  const n = plane === "xy" ? z : scale(x, -1);
  const t = here.t;
  const cross: V3 = [t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]];
  // The point is c + sense r (t × n): so sense is along -inward·(t × n); clockwise is sense +1.
  const cw = dot(scale(inward, -1), cross) > 0;
  const meta = { cmd: p.meta.cmd, params: p.meta.params.map(([k, v]) => [k, v] as [string, string]) };
  const circle: CircleGuide = { r, plane, cw };
  setParam(meta, "type", "circle");
  setParam(meta, "cirR", formatMm(r));
  setParam(meta, "cirDir", cirDir(circle));
  return { ...p, meta, m: [...p.m.slice(0, 9), ...c].map(tidy), circle };
}

/**
 * Point `index` (a circle point) made a plain one: at the middle of the way
 * the path, as it is (`curve`), goes round its circle, facing along it there.
 */
export function asPlainPoint(points: readonly PathPoint[], index: number, curve: PathCurve): PathPoint {
  const p = points[index];
  if (!p.circle) return p;
  const c = positionOf(p.m);
  // The stretch of the path on its circle (as near its centre as it comes, give or take): its middle.
  const n = Math.max(2, Math.ceil(curve.length * 2));
  const at = Array.from({ length: n + 1 }, (_, k) => (curve.length * k) / n);
  const d = at.map((s) => len(sub(curve.sample(s).p, c)));
  const least = Math.min(...d);
  const on = at.filter((_, k) => d[k] <= least + 0.05);
  const q = curve.sample((on[0] + on[on.length - 1]) / 2);
  const meta = {
    cmd: p.meta.cmd,
    params: p.meta.params.filter(([k]) => !/^cir(R|Dir)$/i.test(k)).map(([k, v]) => [k, v] as [string, string]),
  };
  setParam(meta, "type", "bezier");
  return { meta, m: frameMat(q.p, q.t, q.x).map(tidy), prev: PLAIN_HANDLE, next: PLAIN_HANDLE, circle: null };
}

/** A belt as it lies on its own, `length` long: once round one circle point at the origin, in the XY plane. */
export function beltPoints(length: number): PathPoint[] {
  return [circlePoint([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], length / (2 * Math.PI))];
}

/** The length of a loop through `points`. */
export const loopLength = (points: readonly PathPoint[]) => new PathCurve(points, undefined, true).length;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

/**
 * Which point of `after` was moved from `before`: one put in (the first not
 * where it was), else the one moved farthest or with its radius changed most
 * (or turned to go round the other way);
 * if none was, the last.
 */
function movedIndex(before: readonly PathPoint[], after: readonly PathPoint[]): number {
  // (One put in: the first not where the one before was there.)
  const same = (a: PathPoint | undefined, b: PathPoint) => !!a && len(sub(positionOf(a.m), positionOf(b.m))) < 1e-6;
  if (before.length !== after.length) {
    const k = after.findIndex((p, i) => !same(before[i], p));
    return k >= 0 ? k : after.length - 1;
  }
  let best = after.length - 1;
  let most = 1e-6;
  after.forEach((p, i) => {
    const d =
      len(sub(positionOf(p.m), positionOf(before[i].m))) +
      Math.abs((p.circle?.r ?? 0) - (before[i].circle?.r ?? 0)) +
      (p.circle?.cw !== before[i].circle?.cw ? 1 : 0);
    if (d > most) {
      most = d;
      best = i;
    }
  });
  return best;
}

/** A point moved to `at`, turned as it was. */
const movedTo = (p: PathPoint, at: V3): PathPoint => ({ ...p, m: [...p.m.slice(0, 9), at[0], at[1], at[2]].map(tidy) });

const tidy = (v: number) => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? 0 : r;
};

/**
 * A belt's points (`after`, a change of `before`) made `target` long again:
 * one circle point on its own made that size round; else the point moved
 * (see movedIndex) slid towards or away from the middle of the others, in
 * its circle's plane. As it was if it can't be: even as near as it goes,
 * the loop is longer (too short: the part says so, see FlexStatus).
 * `fixed`: points that stay where they are (pulleys on axles: attached);
 * if the one moved is, the last of the others slides instead; if all are,
 * as it is.
 */
export function keptLength(
  before: readonly PathPoint[],
  after: readonly PathPoint[],
  target: number,
  fixed: ReadonlySet<number> = new Set(),
): PathPoint[] {
  if (after.length === 0) return [];
  if (after.length === 1) return after[0].circle && !fixed.has(0) ? [withRadius(after[0], target / (2 * Math.PI))] : after.slice();
  const moved = movedIndex(before, after);
  const free = after.map((_, k) => k).filter((k) => !fixed.has(k));
  if (free.length === 0) return after.slice();
  const i = fixed.has(moved) ? free[free.length - 1] : moved;
  const p = after[i];
  const others = after.filter((_, k) => k !== i).map((q) => positionOf(q.m));
  const middle = scale(others.reduce(add, [0, 0, 0]), 1 / others.length);
  const base = positionOf(p.m);
  // In the belt's plane (the moved point's circle's: its Z for xy, X for zy).
  const n: V3 = p.circle?.plane === "zy" ? [p.m[0], p.m[3], p.m[6]] : [p.m[2], p.m[5], p.m[8]];
  let dir = sub(base, middle);
  dir = sub(dir, scale(n, dot(dir, n) / (dot(n, n) || 1)));
  const away = len(dir);
  if (away < 1e-6) {
    // Right on the middle: outwards along its X (xy) or Z (zy), whichever lies in the plane.
    dir = p.circle?.plane === "zy" ? [p.m[2], p.m[5], p.m[8]] : [p.m[0], p.m[3], p.m[6]];
  }
  dir = scale(dir, 1 / (len(dir) || 1));
  const at = (t: number) => after.map((q, k) => (k === i ? movedTo(q, add(base, scale(dir, t))) : q));
  const f = (t: number) => loopLength(at(t));
  const now = f(0);
  if (Math.abs(now - target) < 1e-3) return after.slice();
  let lo: number;
  let hi: number;
  if (now < target) {
    lo = 0;
    hi = Math.max(1, target / 4);
    for (let n2 = 0; f(hi) < target && n2 < 20; n2++) hi *= 2;
    if (f(hi) < target) return after.slice();
  } else {
    // Towards the others: as near as the middle of them, no nearer.
    lo = -away;
    hi = 0;
    if (f(lo) > target) return after.slice();
  }
  for (let k = 0; k < 60 && hi - lo > 1e-6; k++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < target) lo = mid;
    else hi = mid;
  }
  return at((lo + hi) / 2);
}

/** Whether a path's CONTENT says it is looped (a band: its last point joins its first). */
export const isLooped = (content: { params: [string, string][] } | null | undefined) =>
  !!content && (getParam({ cmd: "CONTENT", params: content.params }, "looped") ?? "").toLowerCase() === "true";
