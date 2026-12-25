// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Hinges: library shortcuts whose pieces turn about a pin, but which the
 * library draws in one shape only (no -f1, -f2: see joints.ts). Each one's
 * moving piece, the axis and pivot it turns about (in the shortcut's space,
 * from its pieces' pin and hole primitives) and how far it goes either way
 * come from a table: core/parts/hinges.json. Their ranges are how far the
 * real part goes before its pieces meet, to the nearest few degrees.
 *
 * As a movement, a hinge is its shortcut at 0 degrees and places between
 * (not library parts: shapes null) at most a quarter turn apart, so each
 * step between them is a plain turn (see joints.ts between).
 */

import type { Mat } from "../document/Document";
import { compose } from "../ldraw/matrix";
import type { Movement } from "./joints";
import type { Mechanism } from "./mechanism";
import { HINGE_SPECS } from "../parts/config";

type V3 = [number, number, number];

/** How a hinge's piece turns. */
export interface Hinge {
  /** The piece that turns (its file, as the shortcut references it), and which of its copies (from 0) if it has several. */
  piece: string;
  copy?: number;
  /** What Properties calls it, for a part with several. */
  name?: string;
  /** What it turns about: a unit axis and a point on it (LDU, the shortcut's space). */
  axis: V3;
  pivot: V3;
  /** How far it goes either way (degrees, right-handed about the axis), from its 0. */
  min: number;
  max: number;
  /** Where its 0 is: degrees round from the shape the library draws (0 if not given), so the shortcut is at -zero. */
  zero?: number;
}

/** The hinges, by shortcut (normalised names): one joint, or several (core/parts/hinges.json). */
export const HINGES: ReadonlyMap<string, Hinge | Hinge[]> = HINGE_SPECS;

/** The largest step between a hinge's places (degrees): a quarter turn. */
const STEP = 90;

/** The joints of hinge `part` (its shortcut, normalised) in the table, or none. */
export function hingesOf(part: string): Hinge[] {
  const h = HINGES.get(part);
  return h ? (Array.isArray(h) ? h : [h]) : [];
}

/**
 * The mechanism of hinge `part` (its shortcut, normalised), whose pieces are
 * `refs` as the library draws it: a joint for each of its table's hinges,
 * the shortcut itself with each at 0. Null if it isn't a hinge of the table
 * or lacks one's piece.
 */
export function hingeMechanism(part: string, refs: readonly { file: string; color: number; m: Mat }[]): Mechanism | null {
  const hinges = hingesOf(part);
  if (hinges.length === 0) return null;
  const joints = hinges.map((hinge) => ({ name: hinge.name ?? "Movement", movement: hingeMovement(part, refs, hinge) }));
  if (joints.some((j) => !j.movement)) return null;
  return {
    part,
    refs: refs.map((r) => ({ file: r.file, color: r.color, m: r.m.slice() })),
    joints: joints.map((j) => ({ name: j.name, movement: j.movement! })),
    shapes: [{ part, values: hinges.map((h) => drawnAt(h)) }],
    springs: [],
    grid: [],
  };
}

/**
 * The movement of one hinge (the first of `part`'s in the table, unless
 * given), whose pieces are `refs` as the library draws it; null if it isn't
 * a hinge of the table or doesn't have the piece.
 */
export function hingeMovement(
  part: string,
  refs: readonly { file: string; color: number; m: Mat }[],
  hinge: Hinge | undefined = hingesOf(part)[0],
): Movement | null {
  if (!hinge) return null;
  const copies = refs.flatMap((r, i) => (r.file.toLowerCase().replace(/\\/g, "/") === hinge.piece ? [i] : []));
  const index = copies[hinge.copy ?? 0];
  if (index === undefined) return null;
  // The shortcut as drawn (at 0, unless the table puts 0 elsewhere), then either way to the ends in steps no larger than a quarter turn.
  const drawn = drawnAt(hinge);
  const values = [drawn];
  for (const end of [hinge.max, hinge.min]) {
    const n = Math.ceil(Math.abs(end - drawn) / STEP);
    for (let k = 1; k <= n; k++) values.push(Math.round((drawn + ((end - drawn) * k) / n) * 100) / 100);
  }
  const piece = refs[index];
  return {
    part,
    shapes: values.map((_, i) => (i === 0 ? part : null)),
    unit: "deg",
    values,
    min: hinge.min,
    max: hinge.max,
    refs: refs.map((r) => ({ file: r.file, color: r.color, m: r.m.slice() })),
    moving: [
      { index, poses: values.map((v) => compose(turn(hinge.axis, v - drawn, hinge.pivot), piece.m)), files: values.map(() => piece.file) },
    ],
  };
}

/** The value a hinge has as the library draws its shortcut. */
const drawnAt = (hinge: Hinge) => -(hinge.zero ?? 0) || 0;

/** A turn of `deg` degrees (right-handed) about the line through `p` along unit `a`, as an LDraw matrix. */
export function turn(a: V3, deg: number, p: V3): Mat {
  const t = (deg * Math.PI) / 180;
  const [c, s] = [Math.cos(t), Math.sin(t)];
  const k = 1 - c;
  const [x, y, z] = a;
  const r = [
    c + x * x * k,
    x * y * k - z * s,
    x * z * k + y * s,
    y * x * k + z * s,
    c + y * y * k,
    y * z * k - x * s,
    z * x * k - y * s,
    z * y * k + x * s,
    c + z * z * k,
  ].map(tidy);
  // p − R p, so the pivot stays where it is.
  const move = [0, 1, 2].map((i) => tidy(p[i] - (r[3 * i] * p[0] + r[3 * i + 1] * p[1] + r[3 * i + 2] * p[2])));
  return [...r, ...move];
}

/** Rounded off below a billionth, so a quarter turn is exactly one. */
const tidy = (v: number) => {
  const r = Math.round(v * 1e9) / 1e9;
  return Object.is(r, -0) ? 0 : r;
};
