// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Connectors: where parts join, and how they move once joined (a minifig's
 * arm turning in its shoulder, a hand on its wrist, a clip round a bar).
 *
 * A connector is a frame in part space laid out as a port's (see ports.ts):
 * its origin at the joint's pivot, its Y along the axis the joint turns
 * about. A socket takes a peg of the same kind: they are joined when their
 * frames meet, the peg turned about that Y by the joint's angle.
 *
 * Which parts have which connectors comes from tables (minifig.ts: by part
 * family, so every pattern of a part has them) and from geometry the worker
 * finds (later). A part made of others (a shortcut: a torso with its arms
 * and hands) has its pieces' connectors, but not those its pieces join to
 * each other, nor a mirrored piece's (3819, a left arm, draws the right arm
 * 3818 mirrored: its own are its family's).
 */

import type { Mat } from "../document/Document";
import { compose, inverse } from "../ldraw/matrix";

/**
 * How a joint moves: not at all; turning about its axis (degrees, from
 * `min` to `max`, in `step`s when snapped, or at its `stops` if it has
 * them: a click hinge's clicks, not always evenly apart; at `rest` when a
 * part is put on it, else 0); turning about it
 * and sliding along it (a clip on a bar); or only sliding, held at its
 * angle in `step`s (an axle in an axle hole: quarter turns).
 */
export type Motion =
  | { kind: "fixed" }
  | { kind: "turn"; min: number; max: number; step: number; stops?: readonly number[]; rest?: number }
  | { kind: "turnSlide"; step: number }
  | { kind: "slide"; step: number };

/** The angle nearest `angle` (degrees) that a joint snaps to: its nearest stop, else a whole number of its steps; within its range. */
export function snappedAngle(motion: Motion, angle: number): number {
  if (motion.kind === "fixed") return 0;
  if (motion.kind === "turn" && motion.stops && motion.stops.length > 0)
    return motion.stops.reduce((best, a) => (Math.abs(a - angle) < Math.abs(best - angle) ? a : best));
  const snapped = Math.round(angle / motion.step) * motion.step;
  return motion.kind === "turn" ? Math.min(motion.max, Math.max(motion.min, snapped)) : snapped;
}

/** Whether a joint turns (else it holds what is in it at its angle). */
export const turns = (m: Motion) => m.kind === "turn" || m.kind === "turnSlide";

/** Whether a joint lets what is in it sit anywhere along its axis near it (see graph.ts: SLIDE). */
export const slides = (m: Motion) => m.kind === "turnSlide" || m.kind === "slide";

export interface Connector {
  /** What it joins to: a socket of a kind takes a peg of the same kind. */
  kind: string;
  role: "socket" | "peg";
  /** Its frame: origin at the pivot, Y along the axis (part space, or wherever it was placed). */
  m: Mat;
  motion: Motion;
  /** What the joint is called ("Right Shoulder"), on the socket. */
  name?: string;
  /**
   * Which side of the joint is the child, the one that moves when it turns
   * (on the socket): the peg's (an arm in a torso) unless this says the
   * socket's (a bar a hand grips).
   */
  child?: "socket";
}

/** What connectorsOf needs of a part: its description (first line), and the parts it is made of. */
export interface PartInfo {
  description: string;
  refs: readonly { file: string; m: Mat }[];
}

/** A part's description and pieces by name (lower case), or null if it isn't known. */
export type PartReader = (name: string) => PartInfo | null;

/** The connectors a part has of its own kind (its family's, from a table): by its description, or its name (normalised). */
export type FamilyConnectors = (description: string, part: string) => readonly Connector[];

/** How far apart two frames may be and still meet (LDU). */
export const MEET = 0.1;

/** `c` moved by `m` (a placement). */
export function placed(c: Connector, m: Mat): Connector {
  return { ...c, m: compose(m, c.m) };
}

/**
 * The angle (degrees, −180 to 180) a peg is turned by in a socket, if they
 * are joined: the same kind, their frames meeting with their axes in line.
 * Else null. Both in the same space.
 */
export function jointAngle(socket: Connector, peg: Connector, within = MEET): number | null {
  if (socket.role !== "socket" || peg.role !== "peg" || socket.kind !== peg.kind) return null;
  const r = compose(inverse(socket.m), peg.m);
  if (Math.hypot(r[9], r[10], r[11]) > within) return null;
  // Its Y along the socket's: turned about it only.
  if (r[4] < 0.9995) return null;
  return (Math.atan2(r[2], r[0]) * 180) / Math.PI;
}

/**
 * A face that meets any other of its kind facing it (a track's end, a
 * magnet's face): a peg, its Y out of the face (`out`), and a socket, its Y
 * into it, both at `at` with their X up (`up`, across `out`), fixed. So any
 * two meet face to face, upright, and a part's own faces never each other.
 */
export function facing(kind: string, at: readonly number[], out: readonly number[], up: readonly number[] = [0, -1, 0]): Connector[] {
  const frame = (y: readonly number[]): Mat => {
    const z = [up[1] * y[2] - up[2] * y[1], up[2] * y[0] - up[0] * y[2], up[0] * y[1] - up[1] * y[0]];
    return [up[0], y[0], z[0], up[1], y[1], z[1], up[2], y[2], z[2], at[0], at[1], at[2]];
  };
  return [
    { kind, role: "peg", m: frame(out), motion: { kind: "fixed" } },
    { kind, role: "socket", m: frame(out.map((v) => -v)), motion: { kind: "fixed" } },
  ];
}

/** A part's name as a lookup key. */
const key = (name: string) => name.toLowerCase().replace(/\//g, "\\");

/**
 * A piece that is a part of its own: not a subpart (s\…), and not a
 * primitive (by the names the library gives them: 4-4cyli.dat, stud.dat,
 * t04o6250.dat, …, wherever they're looked up).
 */
export const isPart = (name: string) => !/[\\/]/.test(name) && !PRIMITIVE.test(name);
const PRIMITIVE =
  /^(\d+-\d+\w*|t\d\d[a-z]\d+|stu[d2]\w*|box\w*|rect\w*|tri\w*|con\d\w*|ring\d\w*|peghole\w*|axle\w*|axl\d\w*|connhole\w*|beamhole\w*)\.dat$/i;

/** Whether a placement turns things inside out (a mirror: its connectors would be the other hand's). */
export const mirrors = (m: Mat) =>
  m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) < 0;

/** Whether two connectors are the same one (a shortcut that draws a piece its family already has). */
function same(a: Connector, b: Connector): boolean {
  if (a.kind !== b.kind || a.role !== b.role) return false;
  const r = compose(inverse(a.m), b.m);
  return Math.hypot(r[9], r[10], r[11]) <= MEET && r[0] > 0.9995 && r[4] > 0.9995 && r[8] > 0.9995;
}

/**
 * A part's connectors, in its own space: its family's (`family`, by its
 * description), and its pieces' (the parts it is made of, placed), but not
 * those its pieces join to each other. `memo` keeps what has been worked
 * out (by name), across calls.
 */
export function connectorsOf(
  name: string,
  read: PartReader,
  family: FamilyConnectors,
  memo: Map<string, readonly Connector[]> = new Map(),
): readonly Connector[] {
  const k = key(name);
  const known = memo.get(k);
  if (known) return known;
  memo.set(k, []); // (a part that draws itself: nothing more)
  const info = read(k);
  if (!info) return [];
  const all: Connector[] = [];
  const add = (c: Connector) => {
    if (!all.some((x) => same(x, c))) all.push(c);
  };
  family(info.description, k).forEach(add);
  for (const ref of info.refs)
    if (isPart(ref.file) && !mirrors(ref.m)) for (const c of connectorsOf(ref.file, read, family, memo)) add(placed(c, ref.m));
  // Joined to each other inside the part: not free to join anything else.
  const used = new Set<number>();
  all.forEach((s, i) => {
    if (s.role !== "socket" || used.has(i)) return;
    const j = all.findIndex((p, k) => !used.has(k) && jointAngle(s, p) !== null);
    if (j >= 0) used.add(i).add(j);
  });
  const out = all.filter((_, i) => !used.has(i));
  memo.set(k, out);
  return out;
}
