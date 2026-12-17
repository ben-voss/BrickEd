// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Collision detection: whether parts would go into each other.
 *
 * A part's shape is a set of boxes following its surface (from the geometry
 * worker: PartGeometryData.collision, see worker/collisionShape.ts), in its
 * own space, turned and placed with it. Studs and joints (pins, axles, clips;
 * see isJoint) are left out, so a part on another's studs, or on its pin,
 * doesn't collide with it. A part whose shape isn't known is one box, its
 * body's bounds.
 *
 * Two parts collide when a box of one overlaps a box of the other by more
 * than the slack on every side (VOXEL_SLACK for shape boxes, SLACK for
 * bounds): touching is fine, and so are the slivers LDraw parts overlap by.
 * First each part's overall box is tested, then the boxes inside it. The
 * test is the separating axis test for boxes (Gottschalk et al., "OBBTree",
 * 1996).
 *
 * It's a guide, not a proof: shape boxes are 2 LDU steps, so slopes and round
 * parts are a little bigger than they are, and some joints that work in
 * plastic (friction, flex) count as colliding.
 */
import { transformPoint } from "./matrix";

type Vec3 = [number, number, number];

/** How far parts may go into each other, LDU, and not count as colliding: for bounds. */
export const SLACK = 1;
/** The same for shape boxes, which are already on the part's surface (or up to a 2 LDU cell outside it). */
export const VOXEL_SLACK = 0.5;

/** A part's body in its own space: its bounds, and the boxes of its shape if known. */
export interface Body {
  min: Vec3;
  max: Vec3;
  /** Shape boxes, 6 numbers each (min x, y, z, max x, y, z); within min/max. Empty: the part never collides. */
  boxes?: ArrayLike<number>;
}

/** A part as placed: its body and its transform (LDraw, see matrix.ts). */
export interface Solid {
  body: Body;
  m: readonly number[];
}

/**
 * Whether an LDraw file is a joint primitive (pin, axle, hole, clip, hinge,
 * ball joint): parts join there by going into each other, so it's left out of
 * a part's shape. "48\" and "8\" (other resolutions) are ignored.
 */
export function isJoint(name: string): boolean {
  const n = name
    .toLowerCase()
    .replace(/\\/g, "/")
    .replace(/^(p\/)?(48|8)\//, "")
    .replace(/\.dat$/, "");
  return JOINTS.test(n);
}

const JOINTS = new RegExp(
  "^(" +
    [
      // Technic pins and their holes
      "connect.*",
      "confric.*",
      "fric.*",
      "connhol.*",
      "peghole.*",
      "npeghol.*",
      "beamhol.*",
      // axles and axle holes
      "axle.*",
      "axl[23]ho.*",
      // clips, bars' hinges, arms, ball joints
      "clip.*",
      "clh.*",
      "arm[1-3].*",
      "h[12]",
      "joint8.*",
      "wpin.*",
      // Duplo
      "daxle.*",
      "dconnhole.*",
      "dnpeghole.*",
      "duplohol.*",
      "duplopin.*",
      // electric plugs, 12 V rails
      "plug34.*",
      "rail12v.*",
    ].join("|") +
    ")$",
);

/** An oriented box: centre, unit axes and half sizes (slack taken off). */
interface Box {
  c: Vec3;
  u: [Vec3, Vec3, Vec3];
  e: Vec3;
  /** Its axis-aligned bounds. */
  lo: Vec3;
  hi: Vec3;
}

/** The box min..max placed by m, slack taken off each side, or null if it is no thicker than that in some direction. */
function boxAt(min: ArrayLike<number>, max: ArrayLike<number>, m: readonly number[], slack: number): Box | null {
  const c = transformPoint(m, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]);
  const u: Vec3[] = [];
  const e: number[] = [];
  for (let j = 0; j < 3; j++) {
    const col: Vec3 = [m[j], m[3 + j], m[6 + j]];
    const len = Math.hypot(...col);
    if (len < 1e-9) return null;
    u.push([col[0] / len, col[1] / len, col[2] / len]);
    const half = ((max[j] - min[j]) / 2) * len - slack;
    if (!(half > 0)) return null;
    e.push(half);
  }
  const lo: Vec3 = [0, 0, 0];
  const hi: Vec3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const r = Math.abs(u[0][k]) * e[0] + Math.abs(u[1][k]) * e[1] + Math.abs(u[2][k]) * e[2];
    lo[k] = c[k] - r;
    hi[k] = c[k] + r;
  }
  return { c, u: u as Box["u"], e: e as Vec3, lo, hi };
}

/** A solid as boxes: its overall box, and (worked out when first needed) the boxes of its shape. */
class Shape {
  /** Null: it never collides. */
  readonly whole: Box | null;
  private parts: Box[] | null = null;

  constructor(private readonly s: Solid) {
    const { min, max, boxes } = s.body;
    this.whole = boxes && boxes.length === 0 ? null : boxAt(min, max, s.m, boxes ? VOXEL_SLACK : SLACK);
  }

  get boxes(): Box[] {
    if (this.parts) return this.parts;
    const b = this.s.body.boxes;
    if (!b || !this.whole) return (this.parts = this.whole ? [this.whole] : []);
    const out: Box[] = [];
    const lo = [0, 0, 0],
      hi = [0, 0, 0];
    for (let i = 0; i + 6 <= b.length; i += 6) {
      for (let k = 0; k < 3; k++) {
        lo[k] = b[i + k];
        hi[k] = b[i + 3 + k];
      }
      const x = boxAt(lo, hi, this.s.m, VOXEL_SLACK);
      if (x) out.push(x);
    }
    return (this.parts = out);
  }
}

/** Whether two shapes overlap: their overall boxes, then a box of each. */
function shapesOverlap(a: Shape, b: Shape): boolean {
  if (!a.whole || !b.whole || !overlap(a.whole, b.whole)) return false;
  const bs = b.boxes.filter((y) => overlap(a.whole!, y));
  if (bs.length === 0) return false;
  for (const x of a.boxes) {
    if (!overlap(x, b.whole)) continue;
    for (const y of bs) if (overlap(x, y)) return true;
  }
  return false;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Whether two boxes overlap: no axis among their 15 separates them. */
function overlap(a: Box, b: Box): boolean {
  for (let k = 0; k < 3; k++) if (a.hi[k] <= b.lo[k] || b.hi[k] <= a.lo[k]) return false;
  const t: Vec3 = [b.c[0] - a.c[0], b.c[1] - a.c[1], b.c[2] - a.c[2]];
  const separates = (l: Vec3) => {
    const ra = a.e[0] * Math.abs(dot(a.u[0], l)) + a.e[1] * Math.abs(dot(a.u[1], l)) + a.e[2] * Math.abs(dot(a.u[2], l));
    const rb = b.e[0] * Math.abs(dot(b.u[0], l)) + b.e[1] * Math.abs(dot(b.u[1], l)) + b.e[2] * Math.abs(dot(b.u[2], l));
    return Math.abs(dot(t, l)) >= ra + rb;
  };
  for (const l of a.u) if (separates(l)) return false;
  for (const l of b.u) if (separates(l)) return false;
  for (const p of a.u)
    for (const q of b.u) {
      const l = cross(p, q);
      // Parallel edges: that axis is one of the above.
      if (dot(l, l) > 1e-12 && separates(l)) return false;
    }
  return true;
}

/** Whether two solids collide. */
export function collide(a: Solid, b: Solid): boolean {
  return shapesOverlap(new Shape(a), new Shape(b));
}

/** Grid cells for the spatial hash, LDU: about a 4 x 4 brick. */
const CELL = 80;

/** The parts that stay put, for asking whether moved ones would run into them. */
export class Obstacles {
  private readonly shapes: Shape[] = [];
  private readonly cells = new Map<string, number[]>();

  constructor(solids: Iterable<Solid>) {
    for (const s of solids) {
      const shape = new Shape(s);
      const b = shape.whole;
      if (!b) continue;
      const i = this.shapes.push(shape) - 1;
      this.eachCell(b, (key) => {
        const list = this.cells.get(key);
        if (list) list.push(i);
        else this.cells.set(key, [i]);
      });
    }
  }

  get size(): number {
    return this.shapes.length;
  }

  private eachCell(b: Box, f: (key: string) => void) {
    const lo = b.lo.map((v) => Math.floor(v / CELL));
    const hi = b.hi.map((v) => Math.floor(v / CELL));
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) f(`${x},${y},${z}`);
  }

  /** Whether any of `solids` runs into an obstacle. */
  hit(solids: Iterable<Solid>): boolean {
    const seen = new Set<number>();
    for (const s of solids) {
      const shape = new Shape(s);
      const b = shape.whole;
      if (!b) continue;
      let found = false;
      this.eachCell(b, (key) => {
        if (found) return;
        for (const i of this.cells.get(key) ?? []) {
          if (seen.has(i)) continue;
          seen.add(i);
          if (shapesOverlap(shape, this.shapes[i])) {
            found = true;
            return;
          }
        }
      });
      if (found) return true;
      seen.clear();
    }
    return false;
  }
}
