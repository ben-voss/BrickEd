// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The automatic curve: a path's handle lengths (each point's prevCPDist and
 * nextCPDist) chosen from where its points are and which way they face, so
 * the user only places and turns points.
 *
 * - Each segment gets handles a share of its chord long, the share that
 *   bends it most gently (the least sharpest curvature).
 * - A part of a fixed length (a Flex-System hose) then has every handle
 *   scaled by one factor so the path is that long. If even the tightest
 *   curve through its points is longer, it is too short: the path is made
 *   as short as it goes, and the part shows it (see FlexStatus).
 * - Cut to length (pneumatic tubing): the gentlest curve, whatever its length.
 */

import { PathCurve, positionOf, yAxisOf, type V3 } from "./curve";
import { flexKindOf, type FlexKind } from "./families";
import { getParam, unitParam, type FlexPath, type PathPoint } from "./ldcadPath";

/** Handle shares of a chord tried for the gentlest bend; a straight run takes a third (evenly paced). */
const SHARES = Array.from({ length: 24 }, (_, i) => 0.05 + i * 0.05);
const EVEN = 1 / 3;
/** Curvature samples per segment when judging a share. */
const SAMPLES = 32;
/** The handle factor's range when fitting a fixed length. */
const K_MIN = 0.02;
const K_MAX = 6;

/**
 * The flexible kind a path was made for: from its PATH_LENGTH's part and
 * description (a family BrickEd knows by name, see families.ts), or, for one
 * made from a part's own links (layout.ts), its family line and length.
 * Null if unknown (a path made elsewhere).
 */
export function kindOfPath(path: FlexPath): FlexKind | null {
  for (const l of path.lengths) {
    const part = getParam(l, "partName");
    const description = getParam(l, "partDescr");
    const kind = part && description ? flexKindOf(part, description) : null;
    if (kind) return kind;
  }
  const named = path.lengths.find((l) => getParam(l, "partName") && getParam(l, "lenTarget"));
  if (!path.family || !named) return null;
  const skin = path.skins[0];
  const ends = path.points.length ? [path.points[0].m, path.points[path.points.length - 1].m] : [];
  return {
    family: path.family,
    part: getParam(named, "partName")!,
    description: getParam(named, "partDescr") ?? "",
    length: unitParam(named, "lenTarget", 0),
    freeLength: false,
    end: { part: (path.caps[0] && getParam(path.caps[0], "part")) ?? "", offset: 0, extra: 0, outward: false },
    middle: (skin && getParam(skin, "donPart")) ?? "",
    segment: skin ? unitParam(skin, "segSize", 1) : 1,
    from: ends[0] ? [ends[0][9], ends[0][10], ends[0][11]] : [0, 0, 0],
    to: ends[1] ? [ends[1][9], ends[1][10], ends[1][11]] : [0, 0, 0],
  };
}

/** The length a path is to be: its PATH_LENGTH target (LDU) for a fixed-length kind, else null. */
export function targetLength(path: FlexPath): number | null {
  const kind = kindOfPath(path);
  if (!kind || kind.freeLength) return null;
  const l = path.lengths.find((x) => getParam(x, "lenTarget"));
  return l ? unitParam(l, "lenTarget", kind.length) : kind.length;
}

/** The allowed overshoot of a fixed length before the part counts as too short (PATH_LENGTH's lenMargin, else 2%). */
export function lengthMargin(path: FlexPath, target: number): number {
  const l = path.lengths.find((x) => getParam(x, "lenMargin"));
  return l ? unitParam(l, "lenMargin", target * 0.02, target) : target * 0.02;
}

export interface Fitted {
  points: PathPoint[];
  /** The path's length with these handles. */
  length: number;
  /** The shortest it can be through its points (the tightest curve). */
  shortest: number;
  /** A fixed length the points are too far apart for (beyond its margin). */
  tooShort: boolean;
}

/**
 * The points with their handles chosen (see the module comment): for a
 * path of `target` length (LDU), or of any length (null).
 */
export function fitCurve(points: readonly PathPoint[], target: number | null, margin = 0): Fitted {
  if (points.length < 2) {
    const length = new PathCurve(points).length;
    return { points: points.slice(), length, shortest: length, tooShort: false };
  }
  // The gentlest share of each segment's chord.
  const chords: number[] = [];
  const shares: number[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const d = dist(positionOf(a.m), positionOf(b.m));
    chords.push(d);
    shares.push(gentlestShare(a, b, d));
  }
  const withFactor = (k: number) =>
    points.map((p, i) => ({
      ...p,
      prev: i > 0 ? round(k * shares[i - 1] * chords[i - 1]) : p.prev,
      next: i + 1 < points.length ? round(k * shares[i] * chords[i]) : p.next,
    }));
  const lengthAt = (k: number) => new PathCurve(withFactor(k)).length;
  const shortest = lengthAt(K_MIN);
  if (target === null) {
    const out = withFactor(1);
    return { points: out, length: new PathCurve(out).length, shortest, tooShort: false };
  }
  if (shortest >= target) {
    // As short as it goes; but the gentlest curve if that is within the margin too (a straight run at its length).
    const gentle = withFactor(1);
    const gentleLength = new PathCurve(gentle).length;
    if (gentleLength <= target + margin) return { points: gentle, length: gentleLength, shortest, tooShort: false };
    const out = withFactor(K_MIN);
    return { points: out, length: shortest, shortest, tooShort: shortest > target + margin };
  }
  // Longer handles make a longer path: find the factor that makes it `target` long.
  let lo = K_MIN;
  let hi = 1;
  while (lengthAt(hi) < target && hi < K_MAX) hi = Math.min(K_MAX, hi * 2);
  for (let n = 0; n < 30 && hi - lo > 1e-4; n++) {
    const mid = (lo + hi) / 2;
    if (lengthAt(mid) < target) lo = mid;
    else hi = mid;
  }
  const out = withFactor(hi);
  return { points: out, length: new PathCurve(out).length, shortest, tooShort: false };
}

/** The share of the chord (both handles alike) that bends a segment most gently; a third for a straight one. */
function gentlestShare(a: PathPoint, b: PathPoint, chord: number): number {
  if (chord < 1e-9) return EVEN;
  const p0 = positionOf(a.m);
  const p3 = positionOf(b.m);
  // Travel is along each point's -Y.
  const ya = yAxisOf(a.m);
  const yb = yAxisOf(b.m);
  let best = EVEN;
  let bestCost = maxCurvature(p0, ya, p3, yb, EVEN * chord) * (1 - 1e-6); // the even third wins ties
  for (const share of SHARES) {
    const cost = maxCurvature(p0, ya, p3, yb, share * chord);
    if (cost < bestCost) {
      bestCost = cost;
      best = share;
    }
  }
  return best;
}

/** The sharpest curvature (1 / radius) of the cubic from p0 (leaving along -ya) to p3 (arriving along -yb), handles h long. */
function maxCurvature(p0: V3, ya: V3, p3: V3, yb: V3, h: number): number {
  const p1: V3 = [p0[0] - ya[0] * h, p0[1] - ya[1] * h, p0[2] - ya[2] * h];
  const p2: V3 = [p3[0] + yb[0] * h, p3[1] + yb[1] * h, p3[2] + yb[2] * h];
  let worst = 0;
  for (let k = 0; k <= SAMPLES; k++) {
    const u = k / SAMPLES;
    const v = 1 - u;
    const d1: V3 = [0, 1, 2].map((i) => 3 * v * v * (p1[i] - p0[i]) + 6 * v * u * (p2[i] - p1[i]) + 3 * u * u * (p3[i] - p2[i])) as V3;
    const d2: V3 = [0, 1, 2].map((i) => 6 * v * (p2[i] - 2 * p1[i] + p0[i]) + 6 * u * (p3[i] - 2 * p2[i] + p1[i])) as V3;
    const speed = Math.hypot(...d1);
    if (speed < 1e-9) return Infinity; // a cusp
    const c = cross(d1, d2);
    worst = Math.max(worst, Math.hypot(...c) / speed ** 3);
  }
  return worst;
}

const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Handle lengths to 4 decimals, as written. */
const round = (v: number) => Math.round(v * 1e4) / 1e4;
