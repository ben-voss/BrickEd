// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { TexmapCmd, TexmapMethod } from "./parse";

/**
 * LDraw texmaps (the !TEXMAP extension): where on its image each point of
 * the geometry a texmap covers lies. (u, v) run 0 to 1 across the image, from
 * its left and its top; outside that, the image doesn't cover the point.
 *
 *   PLANAR       P1 is the image's top-left corner, P2 its top-right and P3
 *                its bottom-left: u is how far a point lies from P1 towards
 *                P2 (measured along P1 to P2), v towards P3.
 *   CYLINDRICAL  P1 is the middle of the cylinder's bottom and P2 of its top;
 *                P3, on the bottom's rim, is where the middle of the image's
 *                bottom edge touches. The image goes `a` degrees round,
 *                left to right as seen from outside with P2 up; v runs from
 *                the top (P2's end) down.
 *   SPHERICAL    P1 is the sphere's centre, P2 the point the image's middle
 *                touches; P1, P2 and P3 make the plane that cuts the image
 *                across its middle, and its up is (P2 - P1) x (P3 - P1). The
 *                image covers `a` degrees across and `b` up and down.
 */
export interface Projection {
  /** "uv": Studio's, each triangle giving its corners' own coordinates (not projected; see texCoordOf's callers). */
  method: TexmapMethod | "uv";
  /** P1, in the space the points were taken into. */
  o: [number, number, number];
  /** PLANAR: P1 to P2 and P1 to P3, each over its length squared. Else the frame: right, up, forward (unit). */
  u: [number, number, number];
  v: [number, number, number];
  w: [number, number, number];
  /** CYLINDRICAL: the height; SPHERICAL: unused. */
  h: number;
  /** The angles, in radians: across (and SPHERICAL: up and down). */
  a: number;
  b: number;
  /** CYLINDRICAL and SPHERICAL all the way round (360° or more across): the image repeats across (u), seamlessly. */
  wraps: boolean;
  image: string;
}

type V3 = [number, number, number];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: V3): V3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

/** A point of `p` (at `o`) taken through the 3x4 LDraw matrix `m`. */
function at(m: readonly number[], p: readonly number[], o: number): V3 {
  const x = p[o],
    y = p[o + 1],
    z = p[o + 2];
  return [m[0] * x + m[1] * y + m[2] * z + m[9], m[3] * x + m[4] * y + m[5] * z + m[10], m[6] * x + m[7] * y + m[8] * z + m[11]];
}

const RAD = Math.PI / 180;

/** A texmap's projection, its points taken through `m` (the space the geometry is gathered in). Null if it is degenerate. */
export function projectionOf(cmd: TexmapCmd, m: readonly number[]): Projection | null {
  const p1 = at(m, cmd.p, 0),
    p2 = at(m, cmd.p, 3),
    p3 = at(m, cmd.p, 6);
  const d2 = sub(p2, p1),
    d3 = sub(p3, p1);
  const base = { method: cmd.method, o: p1, image: cmd.image, h: 0, a: 0, b: 0, wraps: Math.abs(cmd.a[0] ?? 0) >= 360 };
  if (cmd.method === "planar") {
    const l2 = dot(d2, d2),
      l3 = dot(d3, d3);
    if (l2 < 1e-12 || l3 < 1e-12) return null;
    return { ...base, u: scale(d2, 1 / l2), v: scale(d3, 1 / l3), w: [0, 0, 0] };
  }
  if (cmd.method === "cylindrical") {
    const h = Math.hypot(...d2);
    const up = unit(d2);
    const out = sub(d3, scale(up, dot(d3, up)));
    const a = (cmd.a[0] ?? 360) * RAD;
    if (h < 1e-6 || dot(out, out) < 1e-12 || a <= 0) return null;
    const fwd = unit(out);
    // Seen from outside (looking back along fwd) with up up, right is up x fwd.
    return { ...base, u: cross(up, fwd), v: up, w: fwd, h, a };
  }
  const fwd = unit(d2);
  const up = unit(cross(d2, d3));
  const a = (cmd.a[0] ?? 360) * RAD,
    b = (cmd.a[1] ?? 180) * RAD;
  if (dot(d2, d2) < 1e-12 || Math.hypot(...cross(d2, d3)) < 1e-9 || a <= 0 || b <= 0) return null;
  return { ...base, u: cross(up, fwd), v: up, w: fwd, a, b };
}

/**
 * A triangle's corners on the projection's image (u, v each, as texCoordOf),
 * from its corners (9 numbers) at `o`. Round a cylinder or a sphere, a
 * triangle across the seam behind (u jumping from near 1 to near 0) has its
 * low corners taken on past 1, so it covers the seam's strip of image, not
 * the whole image backwards (the image repeats there when it wraps, see
 * Projection.wraps); a corner on the axis (or a pole), whose u could be
 * anything, takes the others' average (as LDView does).
 */
export function triangleTexCoords(p: Projection, pts: ArrayLike<number>, o = 0): number[] {
  const out = [0, 0, 0, 0, 0, 0];
  const axis: number[] = [];
  for (let k = 0; k < 3; k++) {
    const x = pts[o + k * 3],
      y = pts[o + k * 3 + 1],
      z = pts[o + k * 3 + 2];
    [out[k * 2], out[k * 2 + 1]] = texCoordOf(p, x, y, z);
    if (p.method === "cylindrical" || p.method === "spherical") {
      const d: V3 = [x - p.o[0], y - p.o[1], z - p.o[2]];
      if (Math.hypot(dot(d, p.u), dot(d, p.w)) < 1e-6) axis.push(k);
    }
  }
  if (p.method !== "cylindrical" && p.method !== "spherical") return out;
  const off = [0, 1, 2].filter((k) => !axis.includes(k));
  const us = off.map((k) => out[k * 2]);
  if (us.length > 1) {
    // Across the seam: as far round as the triangle's span allows (a half of the way round, in u).
    const turn = (2 * Math.PI) / p.a;
    if (Math.max(...us) - Math.min(...us) > turn / 2) for (const k of off) if (out[k * 2] < 0.5) out[k * 2] += turn;
  }
  if (axis.length && off.length) {
    const mean = off.reduce((s, k) => s + out[k * 2], 0) / off.length;
    for (const k of axis) out[k * 2] = mean;
  }
  return out;
}

/** Where (x, y, z) lies on the projection's image: [u, v], each 0 to 1 across it. */
export function texCoordOf(p: Projection, x: number, y: number, z: number): [number, number] {
  const d: V3 = [x - p.o[0], y - p.o[1], z - p.o[2]];
  if (p.method === "planar") return [dot(d, p.u), dot(d, p.v)];
  if (p.method === "uv") return [0, 0];
  const right = dot(d, p.u),
    up = dot(d, p.v),
    fwd = dot(d, p.w);
  if (p.method === "cylindrical") return [0.5 + Math.atan2(right, fwd) / p.a, 1 - up / p.h];
  // Longitude and latitude: the angle across, round the up axis, and the angle up from the middle (as LDView).
  return [0.5 + Math.atan2(right, fwd) / p.a, 0.5 - Math.atan2(up, Math.hypot(right, fwd)) / p.b];
}
