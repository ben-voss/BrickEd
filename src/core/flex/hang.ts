// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * "Hang": a flexible part let sag between its ends as a string or loose
 * tube does, under its own weight: a catenary in the upright plane through
 * its ends, as long as the part. Stored as ordinary points (see
 * ldcadPath.ts): its ends as they are, and a few between them on the
 * catenary, facing along it; the automatic curve (autoCurve.ts) then joins
 * them. It hangs through whatever is under it; the Editor then lets it rest
 * on that (avoid.ts).
 */

import type { Mat } from "../document/Document";
import { frameMat, positionOf, type V3 } from "./curve";
import type { PathPoint } from "./ldcadPath";

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => scale(a, 1 / (len(a) || 1));

/** A catenary from (0, 0) to (d, h) (h up), `length` long, as a function of distance along it: where it is, and which way it goes. */
interface Hanging {
  at(s: number): { x: number; y: number; dx: number; dy: number };
}

/**
 * The catenary y = a cosh((x - x0) / a) + c through (0, 0) and (d, h), d > 0,
 * of the given length (longer than the chord): a from
 * sqrt(L² - h²) = 2 a sinh(d / 2a), by bisection on a.
 */
function catenary(d: number, h: number, length: number): Hanging {
  const want = Math.sqrt(length * length - h * h);
  // 2a sinh(d/2a) falls from infinity (a -> 0) to d (a -> infinity): bisect on log a.
  let lo = Math.log(d * 1e-4);
  let hi = Math.log(d * 1e4);
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const a = Math.exp(mid);
    const v = 2 * a * Math.sinh(d / (2 * a));
    if (!Number.isFinite(v) || v > want) lo = mid;
    else hi = mid;
  }
  const a = Math.exp((lo + hi) / 2);
  // The lowest point's x: from the heights of the ends.
  const x0 = d / 2 - a * Math.atanh(h / length);
  const y = (x: number) => a * Math.cosh((x - x0) / a);
  const arc = (x: number) => a * Math.sinh((x - x0) / a); // signed arc length from the lowest point
  const s0 = arc(0);
  const y0 = y(0);
  return {
    at(s) {
      // Back from arc length to x: sinh's inverse.
      const x = x0 + a * Math.asinh((s + s0) / a);
      const slope = Math.sinh((x - x0) / a);
      const n = Math.hypot(1, slope);
      return { x, y: y(x) - y0, dx: 1 / n, dy: slope / n };
    },
  };
}

/** How many points to hang a path of this length through: about one per 40 LDU, 1 to 7. */
const pointsFor = (length: number) => Math.max(1, Math.min(7, Math.round(length / 40)));

/**
 * The path's points hung: its ends kept, the points between replaced by
 * ones on the catenary of `length` between the ends, sagging along `down`
 * (unit, the path's own space). Null if the ends are as far apart as that
 * or more (it can't sag), or the path has no two ends.
 */
export function hang(points: readonly PathPoint[], length: number, down: V3): PathPoint[] | null {
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const a = positionOf(first.m);
  const b = positionOf(last.m);
  const chord = sub(b, a);
  if (len(chord) >= length - 1e-6) return null;
  const g = unit(down);
  const up = scale(g, -1);
  const h = dot(chord, up);
  let across = sub(chord, scale(up, h));
  let d = len(across);
  if (d < 1e-6) {
    // One end right above the other: it hangs down beside them, in some upright plane.
    across = Math.abs(g[0]) < 0.9 ? cross(g, [1, 0, 0]) : cross(g, [0, 0, 1]);
    d = 1e-3;
  }
  const xDir = unit(across);
  const curve = catenary(d, h, length);
  const n = pointsFor(length);
  // The frames' X across the plane it hangs in.
  const side = unit(cross(xDir, up));
  const between: PathPoint[] = [];
  for (let k = 1; k <= n; k++) {
    const q = curve.at((length * k) / (n + 1));
    const p = add(a, add(scale(xDir, q.x), scale(up, q.y)));
    const t = unit(add(scale(xDir, q.dx), scale(up, q.dy)));
    const m: Mat = frameMat(p, t, side).map(tidy);
    between.push({ meta: { cmd: "PATH_POINT", params: [["type", "bezier"]] }, m, prev: 0, next: 0 });
  }
  return [first, ...between, last];
}

const tidy = (v: number) => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? 0 : r;
};
