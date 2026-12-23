// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A flexible part pushed out of the parts it runs through, using their
 * collision shapes (see core/ldraw/collision.ts): let settle as a chain of
 * its length, pushed out of their boxes as it goes (hung: falling, resting
 * on them), then stored as points along it (the automatic curve joining
 * them). Its ends stay where they are, and so does the stretch next to each
 * (an end goes onto or into a part); but an end let go (`free`: a hanging
 * chain's end on nothing) is moved with the rest, falling, to rest on what
 * is under it (the ground too: groundBox).
 */

import type { DocLine, Mat, ModelFile } from "../document/Document";
import type { Solid } from "../ldraw/collision";
import { compose } from "../ldraw/matrix";
import { frameMat, type PathCurve, type V3 } from "./curve";
import { pathCurve } from "./generate";
import { readPath, type PathPoint } from "./ldcadPath";

/** An oriented box: centre, unit axes, half sizes. */
export interface Obb {
  c: V3;
  u: [V3, V3, V3];
  e: V3;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

/** The boxes of `solids`' shapes, placed in a space `toLocal` takes their space to (the flexible part's own). */
export function boxesOf(solids: Iterable<Solid>, toLocal: Mat): Obb[] {
  const out: Obb[] = [];
  for (const s of solids) {
    const m = compose(toLocal, s.m as Mat);
    const cols: V3[] = [0, 1, 2].map((k) => [m[k], m[3 + k], m[6 + k]] as V3);
    const lens = cols.map(len);
    const u = cols.map((c, k) => scale(c, 1 / (lens[k] || 1))) as [V3, V3, V3];
    const b = s.body.boxes;
    const list: number[][] = [];
    if (b && b.length) for (let i = 0; i + 6 <= b.length; i += 6) list.push(Array.from({ length: 6 }, (_, k) => b[i + k]));
    else if (!b) list.push([...s.body.min, ...s.body.max]);
    for (const x of list) {
      const centre: V3 = [(x[0] + x[3]) / 2, (x[1] + x[4]) / 2, (x[2] + x[5]) / 2];
      const c: V3 = [
        m[0] * centre[0] + m[1] * centre[1] + m[2] * centre[2] + m[9],
        m[3] * centre[0] + m[4] * centre[1] + m[5] * centre[2] + m[10],
        m[6] * centre[0] + m[7] * centre[1] + m[8] * centre[2] + m[11],
      ];
      out.push({ c, u, e: [0, 1, 2].map((k) => ((x[3 + k] - x[k]) / 2) * lens[k]) as V3 });
    }
  }
  return out;
}

/** Which ends move with the rest (see pushedOut): an end on nothing, let go. */
export interface FreeEnds {
  start?: boolean;
  end?: boolean;
}

/**
 * The ground under a model, as a box (its own space, as boxesOf's: `toLocal`
 * takes the model's space there): everything below `floor` (LDraw: +Y is down).
 */
export function groundBox(floor: number, toLocal: Mat): Obb {
  const H = 1e5;
  const c: V3 = [toLocal[1] * (floor + H) + toLocal[9], toLocal[4] * (floor + H) + toLocal[10], toLocal[7] * (floor + H) + toLocal[11]];
  const cols: V3[] = [0, 1, 2].map((k) => unit([toLocal[k], toLocal[3 + k], toLocal[6 + k]]));
  return { c, u: cols as [V3, V3, V3], e: [H, H, H] };
}

/**
 * The shortest move taking point p (with radius r around it) out of the
 * boxes it is in, or null if it is in none: out of one box at a time, its
 * nearest face, a few times over. With `up`, out of each box's top (its face
 * most that way) instead: something hanging rests on what it's pushed out of.
 */
export function pushOut(p: V3, boxes: readonly Obb[], r: number, up?: V3): V3 | null {
  let q = p;
  let moved = false;
  for (let round = 0; round < 4; round++) {
    let best: { depth: number; dir: V3 } | null = null;
    for (const b of boxes) {
      const d = sub(q, b.c);
      // Inside (by more than a hair) on every axis?
      let shallow: { depth: number; dir: V3 } | null = null;
      let inside = true;
      for (let k = 0; k < 3 && inside; k++) {
        const along = dot(d, b.u[k]);
        const depth = b.e[k] + r - Math.abs(along);
        if (depth <= 1e-3) inside = false;
        else if (!shallow || depth < shallow.depth) shallow = { depth, dir: scale(b.u[k], along < 0 ? -1 : 1) };
      }
      if (inside && shallow && up) {
        // Out of its top: the axis most `up`, that way.
        let k = 0;
        for (let j = 1; j < 3; j++) if (Math.abs(dot(b.u[j], up)) > Math.abs(dot(b.u[k], up))) k = j;
        const dir = scale(b.u[k], dot(b.u[k], up) < 0 ? -1 : 1);
        shallow = { depth: b.e[k] + r - dot(d, dir), dir };
      }
      if (inside && shallow && (!best || shallow.depth > best.depth)) best = shallow;
    }
    if (!best) break;
    q = add(q, scale(best.dir, best.depth + 0.5));
    moved = true;
  }
  return moved ? sub(q, p) : null;
}

/** Sampling step along the curve when checking it, LDU. */
const STEP = 2;
/** The stretch next to each end left as it is, LDU. */
const END_SKIP = 10;
/** About how far apart the chain's beads are, LDU. */
const BEAD = 3;
const MAX_BEADS = 400;
const STEPS = 500;
/** Then this many more, not falling: kept their distance apart and out of the boxes, it's pulled to its length. */
const TIGHTEN = 60;
const PASSES = 20;

/**
 * The file's lines with its path pushed out of `boxes` (its own space),
 * `length` long (the part's; else as long as it is now): `shape` makes the
 * lines for a set of points (the automatic curve). The path is let settle
 * as a chain of beads `length` long, its ends held, each bead pushed out of
 * the boxes as it goes; with `down`, it falls that way too (hung), and is
 * pushed out upwards, so it rests on what's under it. The chain is then
 * stored as points along it, as few as keep the curve clear. Also whether it
 * came clear; if not, the lines are as `shape` makes them for `points`.
 */
export function pushedOut(
  file: ModelFile,
  points: readonly PathPoint[],
  boxes: readonly Obb[],
  radius: number,
  /** The lines for these points; `length`: how long the settled chain came out (tubing cut to length may take it). */
  shape: (points: PathPoint[], length?: number) => DocLine[],
  options: {
    down?: V3;
    length?: number;
    /** The curve the chain starts from, if not `points`' (hung: let fall from where it was). */
    from?: PathCurve;
    /** Ends that move with the rest (FreeEnds): their points go where it settles. */
    free?: FreeEnds;
  } = {},
): { lines: DocLine[]; clear: boolean } {
  const free = options.free ?? {};
  const lines = shape(points.slice());
  const path = readPath({ ...file, lines });
  if (!path || path.points.length < 2) return { lines, clear: true };
  let curve = pathCurve(path);
  const up = options.down ? scale(options.down, -1) : undefined;
  // Only the boxes it could reach: within half its length of the middle of its ends (or of itself now).
  const length = options.length ?? curve.length;
  const a = curve.sample(0).p;
  const mid = scale(add(a, curve.sample(curve.length).p), 0.5);
  const reach = Math.max(length / 2, len(sub(a, mid))) + radius + 8;
  boxes = boxes.filter((b) => len(sub(b.c, mid)) <= reach + len(b.e));
  if (clearOf(curve, boxes, radius, undefined, free)) return { lines, clear: true };
  // Let fall from there: from above, it lands on the tops of parts rather than in their hollows.
  if (options.from) curve = options.from;

  // Beads kept further out than the curve needs be: the curve through them cuts the corners they go round.
  const beads = settle(curve, length, boxes, radius + Math.max(1, radius / 2), options.down, free);
  if (!beads) return { lines, clear: false };
  // A free end where it came to rest, going the way the chain goes there (its roll as it had).
  const n = beads.length;
  const given = points[points.length - 1];
  const first = free.start ? { ...points[0], m: frameAtEnd(beads[1].p, beads[0].p, curve.sample(0).x, -1) } : points[0];
  const last = free.end ? { ...given, m: frameAtEnd(beads[n - 2].p, beads[n - 1].p, curve.sample(curve.length).x, 1) } : given;
  // As points along the chain: as few as keep it clear.
  const total = beads.at(-1)!.s;
  for (let n = Math.max(1, Math.round(total / 40)); n <= Math.max(2, total / 6); n = Math.ceil(n * 1.6)) {
    const between: PathPoint[] = [];
    for (let k = 1; k <= n; k++) {
      const s = (total * k) / (n + 1);
      const i = Math.min(
        beads.length - 2,
        beads.findIndex((b) => b.s >= s),
      );
      const a = beads[Math.max(0, i - 1)];
      const b = beads[Math.min(beads.length - 1, i + 1)];
      const t = unit(sub(b.p, a.p));
      // Its roll: as the curve had it about there.
      const x = curve.sample((curve.length * s) / total).x;
      between.push({
        meta: { cmd: "PATH_POINT", params: [["type", "bezier"]] },
        m: frameMat(beads[i].p, t, x).map(tidy),
        prev: 0,
        next: 0,
      });
    }
    const out = shape([first, ...between, last], total);
    const got = readPath({ ...file, lines: out });
    if (got && clearOf(pathCurve(got), boxes, radius, up, free)) return { lines: out, clear: true };
  }
  return { lines, clear: false };
}

/** A free end's frame: at `b`, next to `a`; going from a to b (`k` 1: arriving there) or from b to a (-1: leaving). */
const frameAtEnd = (a: V3, b: V3, x: V3, k: 1 | -1): Mat => frameMat(b, scale(unit(sub(b, a)), k), x).map(tidy);

/** Whether a curve (but its held ends' stretches) is out of the boxes, it being r thick. */
function clearOf(curve: PathCurve, boxes: readonly Obb[], r: number, up?: V3, free: FreeEnds = {}): boolean {
  for (let s = free.start ? 0 : END_SKIP; s <= curve.length - (free.end ? 0 : END_SKIP); s += STEP) {
    const p = curve.sample(s).p;
    if (pushOut(p, near(boxes, p), r, up)) return false;
  }
  return true;
}

/**
 * The curve let settle as a chain `length` long (position-based: beads,
 * each step moved, kept their distance apart, pushed out of the boxes); the
 * beads within END_SKIP of an end held. Null if it ends up in a box still.
 * Each bead with its distance along the chain.
 */
function settle(
  curve: PathCurve,
  length: number,
  boxes: readonly Obb[],
  r: number,
  down?: V3,
  free: FreeEnds = {},
): { p: V3; s: number }[] | null {
  const n = Math.max(3, Math.min(MAX_BEADS, Math.ceil(length / BEAD) + 1));
  const rest = length / (n - 1);
  // Spread along the curve (a longer chain than the curve: bunched up, it straightens out as it goes).
  const p: V3[] = Array.from({ length: n }, (_, i) => curve.sample((curve.length * i) / (n - 1)).p);
  const was = p.map((q) => q.slice() as V3);
  const held = p.map((_, i) => (!free.start && i * rest <= END_SKIP) || (!free.end && (n - 1 - i) * rest <= END_SKIP));
  // Held beads follow the curve at their distance from its ends.
  for (let i = 0; i < n; i++)
    if (held[i]) {
      const s = i * rest <= END_SKIP ? i * rest : curve.length - (n - 1 - i) * rest;
      p[i] = curve.sample(Math.max(0, Math.min(curve.length, s))).p;
    }
  const up = down ? scale(down, -1) : undefined;
  for (let step = 0; step < STEPS + TIGHTEN; step++) {
    const gravity = down && step < STEPS ? scale(down, 0.05) : null;
    for (let i = 0; i < n; i++) {
      if (held[i]) continue;
      if (gravity) {
        // Verlet, damped.
        const v = scale(sub(p[i], was[i]), 0.9);
        was[i] = p[i];
        p[i] = add(add(p[i], v), gravity);
      } else was[i] = p[i];
    }
    if (!down)
      // Unhung: smoothed a little, so it doesn't stay kinked where it was pushed.
      for (let i = 1; i < n - 1; i++) if (!held[i]) p[i] = add(scale(p[i], 0.8), scale(add(p[i - 1], p[i + 1]), 0.1));
    for (let pass = 0; pass < PASSES; pass++)
      for (let i = 0; i + 1 < n; i++) {
        const d = sub(p[i + 1], p[i]);
        const l = len(d) || 1e-9;
        const k = (l - rest) / l;
        if (held[i] && held[i + 1]) continue;
        if (held[i]) p[i + 1] = sub(p[i + 1], scale(d, k));
        else if (held[i + 1]) p[i] = add(p[i], scale(d, k));
        else {
          p[i] = add(p[i], scale(d, k / 2));
          p[i + 1] = sub(p[i + 1], scale(d, k / 2));
        }
      }
    for (let i = 0; i < n; i++) {
      if (held[i]) continue;
      const push = pushOut(p[i], near(boxes, p[i]), r, up);
      if (push) {
        p[i] = add(p[i], push);
        was[i] = p[i]; // (it stops there: no bouncing)
      }
    }
  }
  for (let i = 0; i < n; i++) if (!held[i] && pushOut(p[i], near(boxes, p[i]), r * 0.9, up)) return null;
  let s = 0;
  return p.map((q, i) => {
    if (i > 0) s += len(sub(q, p[i - 1]));
    return { p: q, s };
  });
}

const unit = (a: V3): V3 => scale(a, 1 / (len(a) || 1));
const tidy = (v: number) => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? 0 : r;
};

/** The boxes that could hold p (within reach of their bounding sphere). */
function near(boxes: readonly Obb[], p: V3): Obb[] {
  return boxes.filter((b) => len(sub(p, b.c)) <= len(b.e) + 8);
}
