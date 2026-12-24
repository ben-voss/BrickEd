// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Hinges: library shortcuts whose pieces turn about a pin, but which the
 * library draws in one shape only (no -f1, -f2: see joints.ts). Each one's
 * moving piece, the axis and pivot it turns about (in the shortcut's space,
 * from its pieces' pin and hole primitives) and how far it goes either way
 * come from this table. Their ranges are how far the real part goes before
 * its pieces meet, to the nearest few degrees.
 *
 * As a movement, a hinge is its shortcut at 0 degrees and places between
 * (not library parts: shapes null) at most a quarter turn apart, so each
 * step between them is a plain turn (see joints.ts between).
 */

import type { Mat } from "../document/Document";
import { compose } from "../ldraw/matrix";
import type { Movement } from "./joints";
import type { Mechanism } from "./mechanism";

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
  /** How far it goes either way (degrees, right-handed about the axis). */
  min: number;
  max: number;
}

const X: V3 = [1, 0, 0];
const Y: V3 = [0, 1, 0];
const Z: V3 = [0, 0, 1];
const ORIGIN: V3 = [0, 0, 0];

/** A hinge plate 2 x 5 or 2 x 9: its top folds about the pin along X through the origin. */
const HINGE_PLATE = (piece: string): Hinge => ({ piece, axis: X, pivot: ORIGIN, min: -90, max: 90 });
/** A turntable: its top turns right round about Y through the origin. */
const TURNTABLE = (piece: string): Hinge => ({ piece, axis: Y, pivot: ORIGIN, min: -180, max: 180 });
/** A tipper bucket: tips up (dumping) about its hinge plate's clips, along X. */
const TIPPER: Hinge = { piece: "18926.dat", axis: X, pivot: [0, 0, -4], min: -90, max: 0 };
/** A control stick: tilts in its base about X through the origin. */
const CONTROL_STICK: Hinge = { piece: "4593.dat", axis: X, pivot: ORIGIN, min: -30, max: 30 };

const UP: V3 = [0, -1, 0];

/**
 * A door or window turning about Y through its own origin (where its
 * hinge edge is), placed at `at` in the shortcut, opening out (about −Y: `up`).
 */
const DOOR = (name: string, piece: string, copy: number, at: V3, up: boolean, max = 120): Hinge => ({
  name,
  piece,
  copy,
  axis: up ? UP : Y,
  pivot: at,
  min: 0,
  max,
});
/** A cupboard 2 x 6 x 7: its two doors open out. */
const CUPBOARD: Hinge[] = [
  DOOR("Left Door", "2043.dat", 0, [-52, 135, -16], false),
  DOOR("Right Door", "2043.dat", 1, [52, 135, -16], true),
];
/** A Duplo building 6 x 8 x 6 with front windows: its two doors (front) and two windows (back). */
const DUPLO_FRONT_WINDOWS: Hinge[] = [
  DOOR("Left Door", "2208.dat", 0, [-134.5, 22, 117], true),
  DOOR("Right Door", "2208.dat", 1, [134.5, 22, 117], false),
  DOOR("Left Window", "2206.dat", 0, [-139.5, 85, -117], false),
  DOOR("Right Window", "2206.dat", 1, [139.5, 85, -117], true),
];

/** The hinges, by shortcut (normalised names): one joint, or several. */
export const HINGES: ReadonlyMap<string, Hinge | Hinge[]> = new Map<string, Hinge | Hinge[]>([
  // Hinge 1 x 2: the top tilts about the base's pin, along X at y 10.
  ["3937c01.dat", { piece: "3938.dat", axis: X, pivot: [0, 10, 0], min: -90, max: 90 }],
  ["3149dc01.dat", HINGE_PLATE("314d.dat")],
  ["3149ec01.dat", HINGE_PLATE("314e.dat")],
  ["3324dc01.dat", HINGE_PLATE("314d.dat")],
  ["3324ec01.dat", HINGE_PLATE("314e.dat")],
  // Hinge plate 1 x 4 swivel: the top turns flat about the round end's axis (Y).
  ["73983.dat", { piece: "2430.dat", axis: Y, pivot: ORIGIN, min: -90, max: 90 }],
  ["73587a.dat", CONTROL_STICK],
  ["73587p01.dat", CONTROL_STICK],
  ["73587p02.dat", CONTROL_STICK],
  ["73587p03.dat", CONTROL_STICK],
  ["73587p04.dat", CONTROL_STICK],
  ["73587p05.dat", CONTROL_STICK],
  // Hinge brick 1 x 8: the female half turns about the joint along Z, at y −5.
  ["652c01.dat", { piece: "653.dat", axis: Z, pivot: [0, -5, 0], min: -90, max: 90 }],
  // Turntables: the top turns right round on the base.
  ["4508c01.dat", TURNTABLE("3679.dat")],
  ["3680c01.dat", TURNTABLE("3679.dat")],
  ["3680c02.dat", TURNTABLE("3679.dat")],
  ["3403c01.dat", TURNTABLE("3404.dat")],
  ["3404cc01.dat", TURNTABLE("3404bc01.dat")],
  ["3404cc02.dat", TURNTABLE("3404bc02.dat")],
  ["3404ec01.dat", TURNTABLE("3404dc01.dat")],
  ["3404ec02.dat", TURNTABLE("3404dc02.dat")],
  ["30516c01.dat", TURNTABLE("30658.dat")],
  ["30516c02.dat", TURNTABLE("30658.dat")],
  // Hinge plates 2 x 4.5 with a Technic pin: stacked, the top opens up and over about the knuckle (along X) at its end.
  ["98286c01.dat", { piece: "98286.dat", axis: X, pivot: [0, 10, 40], min: -180, max: 0 }],
  ["43056c01.dat", { piece: "43045.dat", axis: X, pivot: [0, -6, 40], min: -180, max: 0 }],
  // Minifig suitcase: the lid opens out about the case's hinge, along X.
  ["37702c01.dat", { piece: "24093.dat", axis: X, pivot: [0, 42, -6], min: 0, max: 180 }],
  // Tipper bucket: tips on its hinge plate's clips, along X.
  ["19001.dat", TIPPER],
  ["19001p01.dat", TIPPER],
  // Several joints, each with a value of its own: doors and windows.
  ["2042c01.dat", CUPBOARD],
  ["2042c02.dat", CUPBOARD],
  ["2042c03.dat", CUPBOARD],
  ["2207c01.dat", DUPLO_FRONT_WINDOWS],
  ["2207p01c01.dat", DUPLO_FRONT_WINDOWS],
  [
    "2210c01.dat",
    [
      DOOR("Door", "2205.dat", 0, [-139.5, 85, -117], false),
      DOOR("Window", "2206.dat", 0, [139.5, 85, -117], true),
      DOOR("Right Back Shutter", "2209.dat", 0, [157, 22, -102.5], false),
      DOOR("Right Front Shutter", "2209.dat", 1, [157, 22, 102.5], true),
      DOOR("Left Back Shutter", "2209.dat", 2, [-157, 22, -102.5], true),
      DOOR("Left Front Shutter", "2209.dat", 3, [-157, 22, 102.5], false),
    ],
  ],
]);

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
    shapes: [{ part, values: hinges.map(() => 0) }],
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
  // 0 (the shortcut as drawn), then either way in steps no larger than a quarter turn.
  const values = [0];
  for (const [end, sign] of [
    [hinge.max, 1],
    [hinge.min, -1],
  ] as const) {
    const n = Math.ceil(Math.abs(end) / STEP);
    for (let k = 1; k <= n; k++) values.push(Math.round(((sign * Math.abs(end) * k) / n) * 100) / 100);
  }
  const piece = refs[index];
  return {
    part,
    shapes: values.map((v) => (v === 0 ? part : null)),
    unit: "deg",
    values,
    min: hinge.min,
    max: hinge.max,
    refs: refs.map((r) => ({ file: r.file, color: r.color, m: r.m.slice() })),
    moving: [{ index, poses: values.map((v) => compose(turn(hinge.axis, v, hinge.pivot), piece.m)), files: values.map(() => piece.file) }],
  };
}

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
