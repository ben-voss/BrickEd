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

type V3 = [number, number, number];

/** How a hinge's piece turns. */
export interface Hinge {
  /** The piece that turns (its file, as the shortcut references it). */
  piece: string;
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

/** The hinges, by shortcut (normalised names). */
export const HINGES: ReadonlyMap<string, Hinge> = new Map<string, Hinge>([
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
]);

/** The largest step between a hinge's places (degrees): a quarter turn. */
const STEP = 90;

/**
 * The movement of hinge `part` (its shortcut, normalised), whose pieces are
 * `refs` as the library draws it; null if it isn't a hinge of the table or
 * doesn't have the piece.
 */
export function hingeMovement(part: string, refs: readonly { file: string; color: number; m: Mat }[]): Movement | null {
  const hinge = HINGES.get(part);
  if (!hinge) return null;
  const index = refs.findIndex((r) => r.file.toLowerCase().replace(/\\/g, "/") === hinge.piece);
  if (index < 0) return null;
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
