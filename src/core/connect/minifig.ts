// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A minifig's joints, by part family: every torso (whatever its pattern)
 * has shoulders, a neck and a waist; every right arm a shoulder peg and a
 * wrist; and so on. LDraw draws minifig parts to common origins, so one
 * table serves them all. The numbers are the library's own: its assemblies
 * (76382 Minifig Torso with Arms and Hands, 3815c01 Minifig Hips and Legs,
 * riders such as 15396c02) and the parts' !HELP notes.
 *
 *   shoulder  arm at the torso's (±15.552, 9, 0), tilted 9.782° about Z to
 *             the torso's slope; it turns about its own X (0: upper arm down)
 *   wrist     hand at the arm's (∓5, 18.89, −9.898), turned 45° about X; it
 *             turns about its own Z (its peg)
 *   waist     hips at the torso's (0, 32, 0); fixed
 *   hip       each leg at the hips' (0, 12, 0); it turns about X
 *   neck      head at the torso's (0, −24, 0); it turns about Y, its pivot
 *             where it meets the torso (the head's 0, 24, 0: its origin is
 *             its top)
 *   headgear  hair, a hat or a helmet at the head's origin; it turns about Y
 *   grip      a hand's clip, centred at (0, −0.8229, −9.8948), its axis
 *             tilted 14.5° from the hand's Y: it goes round a bar
 */

import type { Mat } from "../document/Document";
import { compose } from "../ldraw/matrix";
import { turn } from "../move/hinges";
import type { Port } from "../ldraw/ports";
import type { Connector, Motion } from "./connectors";

export type Family = "torso" | "armRight" | "armLeft" | "hand" | "hips" | "legRight" | "legLeft" | "head" | "headgear";

/** Families by description ("~" for obsolete parts left off). Checked in order. */
const FAMILIES: [Family, RegExp][] = [
  ["torso", /^Minifig Torso\b/],
  ["armRight", /^Minifig Arm Right\b/],
  ["armLeft", /^Minifig Arm Left\b/],
  ["hand", /^Minifig Hand\b/],
  ["hips", /^Minifig Hips\b/],
  ["legRight", /^Minifig Leg Right\b/],
  ["legLeft", /^Minifig Leg Left\b/],
  ["head", /^Minifig Head(?=\s|$)/],
  ["headgear", /^Minifig (Hair|Hat|Helmet|Headdress|Headgear|Cap|Hood|Crown|Tiara|Turban|Bandana|Beanie|Wig|Headband)\b/],
];

/** The minifig family a part's description puts it in, or null. Giant figures' parts are another size: none. */
export function familyOf(description: string): Family | null {
  const d = description.replace(/^~/, "").trim();
  if (/\bGiant\b/i.test(d)) return null;
  return FAMILIES.find(([, re]) => re.test(d))?.[0] ?? null;
}

/** A turn of `deg` about `axis`, then moved to `at`. */
function frame(at: [number, number, number], axis: [number, number, number] = [1, 0, 0], deg = 0): Mat {
  const r = turn(axis, deg, [0, 0, 0]);
  return [...r.slice(0, 9), ...at];
}

/** Frames whose Y is a part's X, or its Z (a connector turns about its Y). */
const ALONG_X: Mat = [0, 1, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0];
const ALONG_Z: Mat = [1, 0, 0, 0, 0, -1, 0, 1, 0, 0, 0, 0];
const ALONG_Y: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

const TURN: Motion = { kind: "turn", min: -180, max: 180, step: 15 };
const SWING: Motion = { kind: "turn", min: -90, max: 90, step: 15 };

/**
 * A joint: where the parent family places the child (`place`: the child's
 * transform in the parent at angle 0), and the child's frame (origin the
 * pivot, Y the axis it turns about) in its own space.
 */
interface Joint {
  kind: string;
  name: string;
  parent: Family | null;
  child: Family;
  place: Mat;
  axis: Mat;
  motion: Motion;
}

const SHOULDER_TILT = 9.782;
const WRIST: [number, number, number] = [5, 18.89, -9.898];

export const MINIFIG_JOINTS: readonly Joint[] = [
  {
    kind: "shoulderRight",
    name: "Right Shoulder",
    parent: "torso",
    child: "armRight",
    place: frame([-15.552, 9, 0], [0, 0, 1], SHOULDER_TILT),
    axis: ALONG_X,
    motion: TURN,
  },
  {
    kind: "shoulderLeft",
    name: "Left Shoulder",
    parent: "torso",
    child: "armLeft",
    place: frame([15.552, 9, 0], [0, 0, 1], -SHOULDER_TILT),
    axis: ALONG_X,
    motion: TURN,
  },
  {
    kind: "wrist",
    name: "Right Wrist",
    parent: "armRight",
    child: "hand",
    place: frame([-WRIST[0], WRIST[1], WRIST[2]], [1, 0, 0], 45),
    axis: ALONG_Z,
    motion: TURN,
  },
  { kind: "wrist", name: "Left Wrist", parent: "armLeft", child: "hand", place: frame(WRIST, [1, 0, 0], 45), axis: ALONG_Z, motion: TURN },
  { kind: "waist", name: "Waist", parent: "torso", child: "hips", place: frame([0, 32, 0]), axis: ALONG_Y, motion: { kind: "fixed" } },
  { kind: "hipRight", name: "Right Leg", parent: "hips", child: "legRight", place: frame([0, 12, 0]), axis: ALONG_X, motion: SWING },
  { kind: "hipLeft", name: "Left Leg", parent: "hips", child: "legLeft", place: frame([0, 12, 0]), axis: ALONG_X, motion: SWING },
  { kind: "neck", name: "Neck", parent: "torso", child: "head", place: frame([0, -24, 0]), axis: frame([0, 24, 0]), motion: TURN },
  { kind: "headgear", name: "Headgear", parent: "head", child: "headgear", place: frame([0, 0, 0]), axis: ALONG_Y, motion: TURN },
  // A clip round a bar: the bars are found from geometry.
  {
    kind: "grip",
    name: "Grip",
    parent: null,
    child: "hand",
    place: frame([0, 0, 0]),
    axis: frame([0, -0.8229, -9.8948], [1, 0, 0], 14.5),
    motion: { kind: "turnSlide", step: 15 },
  },
];

/**
 * Where a hand's grip can go round a bar: each bar port (ports.ts: every
 * 2 LDU along a bar, its Y along it), either way along it. The bar's side
 * is the child: what turns in the hand.
 */
export function barSockets(ports: readonly Port[]): Connector[] {
  const grip = MINIFIG_JOINTS.find((j) => j.kind === "grip")!;
  const back: Mat = [1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0]; // a half turn about X
  return ports
    .filter((p) => p.kind === "bar")
    .flatMap((p) =>
      [p.m, compose(p.m, back)].map((m) => ({
        kind: "grip",
        role: "socket" as const,
        m,
        motion: grip.motion,
        name: grip.name,
        child: "socket" as const,
      })),
    );
}

/** The connectors a minifig part's family gives it (none for other parts). */
export function minifigConnectors(description: string): Connector[] {
  const family = familyOf(description);
  if (!family) return [];
  const out: Connector[] = [];
  for (const j of MINIFIG_JOINTS) {
    if (j.parent === family) out.push({ kind: j.kind, role: "socket", m: compose(j.place, j.axis), motion: j.motion, name: j.name });
    // (One peg of a kind: a hand's wrist fits either arm.)
    if (j.child === family && !out.some((c) => c.role === "peg" && c.kind === j.kind))
      out.push({ kind: j.kind, role: "peg", m: j.axis.slice(), motion: j.motion });
  }
  return out;
}
