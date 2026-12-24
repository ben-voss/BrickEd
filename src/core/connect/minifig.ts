// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A minifig's joints, by part family: every torso (whatever its pattern)
 * has shoulders, a neck and a waist; every right arm a shoulder peg and a
 * wrist; and so on. LDraw draws minifig parts to common origins, so one
 * table serves them all: core/parts/minifig.json, which says which parts
 * are in which family (by description) and where each joint is. The
 * numbers are the library's own: its assemblies (76382 Minifig Torso with
 * Arms and Hands, 87858 with Long Arms, 3815c01 Minifig Hips and Legs,
 * riders such as 15396c02) and the parts' !HELP notes.
 *
 *   shoulder  arm at the torso's (±15.552, 9, 0), tilted 9.782° about Z to
 *             the torso's slope; it turns about its own X (0: upper arm down)
 *   wrist     hand at the arm's (∓5, 18.89, −9.898), turned 45° about X (a
 *             long arm's: (∓6.897, 24.607, −15.896), 33.6°); it turns about
 *             its own Z (its peg)
 *   waist     hips at the torso's (0, 32, 0); fixed
 *   hip       each leg at the hips' (0, 12, 0); it turns about X
 *   neck      head at the torso's (0, −24, 0); it turns about Y, its pivot
 *             where it meets the torso (the head's 0, 24, 0: its origin is
 *             its top)
 *   headgear  hair, a hat or a helmet at the head's origin; it turns about Y
 *   neckwear  what goes over the neck (armour, airtanks, a backpack, a
 *             beard, a vest) at the torso's origin, under the head; fixed
 *   skirt     a moulded skirt at the hips' origin, over them; fixed
 *   grip      a hand's clip, centred at (0, −0.8229, −9.8948), its axis
 *             tilted 14.5° from the hand's Y: it goes round a bar
 */

import type { Mat } from "../document/Document";
import { compose } from "../ldraw/matrix";
import { turn } from "../move/hinges";
import type { Port } from "../ldraw/ports";
import { configKey, MINIFIG_FAMILIES, MINIFIG_JOINT_SPECS, MINIFIG_NEVER, type FrameSpec } from "../parts/config";
import type { Connector, Motion } from "./connectors";

/** A minifig family's name ("torso", "armRight", "headgear", …: minifig.json's). */
export type Family = string;

/** The minifig family a part is in, by its description (and name, for the parts named in minifig.json), or null. */
export function familyOf(description: string, part = ""): Family | null {
  const d = description.replace(/^~/, "").trim();
  const name = configKey(part);
  if (MINIFIG_NEVER.some((re) => re.test(d))) return null;
  for (const f of MINIFIG_FAMILIES) {
    if (name && f.notParts.has(name)) continue;
    if (name && f.parts.has(name)) return f.family;
    if (f.match.some((re) => re.test(d)) && !f.except.some((re) => re.test(d))) return f.family;
  }
  return null;
}

/** Frames whose Y is a part's X, or its Z, or its Y (a connector turns about its Y). */
const ALONG: Record<"x" | "y" | "z", Mat> = {
  x: [0, 1, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0],
  y: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
  z: [1, 0, 0, 0, 0, -1, 0, 1, 0, 0, 0, 0],
};

/** A frame as minifig.json gives it: turned `deg` about `turn`, at `at`, its Y along its `along` axis. */
function frameOf(f: FrameSpec): Mat {
  const r = turn(f.turn ?? [1, 0, 0], f.deg ?? 0, [0, 0, 0]);
  const m: Mat = [...r.slice(0, 9), ...(f.at ?? [0, 0, 0])];
  return f.along && f.along !== "y" ? compose(m, ALONG[f.along]) : m;
}

/**
 * A joint: where the parent family places the child (`place`: the child's
 * transform in the parent at angle 0), and the child's frame (origin the
 * pivot, Y the axis it turns about) in its own space.
 */
export interface Joint {
  kind: string;
  name: string;
  parent: Family | null;
  child: readonly Family[];
  place: Mat;
  axis: Mat;
  motion: Motion;
}

export const MINIFIG_JOINTS: readonly Joint[] = MINIFIG_JOINT_SPECS.map((j) => ({
  kind: j.kind,
  name: j.name,
  parent: j.parent,
  child: j.child,
  place: frameOf({ ...j.place, along: undefined }),
  axis: frameOf(j.pivot),
  motion: j.motion,
}));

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

/**
 * A clip's grip: each clip port (ports.ts: a clip primitive's, or a clip
 * found from its cylinders, its Y along the bar it goes round) is a peg that
 * goes round a bar as a hand's grip does (see barSockets).
 */
export function clipPegs(ports: readonly Port[]): Connector[] {
  const grip = MINIFIG_JOINTS.find((j) => j.kind === "grip")!;
  return ports.filter((p) => p.kind === "clip").map((p) => ({ kind: "grip", role: "peg" as const, m: p.m.slice(), motion: grip.motion }));
}

/** The connectors a minifig part's family gives it (none for other parts). */
export function minifigConnectors(description: string, part = ""): Connector[] {
  const family = familyOf(description, part);
  if (!family) return [];
  const out: Connector[] = [];
  for (const j of MINIFIG_JOINTS) {
    if (j.parent === family) out.push({ kind: j.kind, role: "socket", m: compose(j.place, j.axis), motion: j.motion, name: j.name });
    // (One peg of a kind: a hand's wrist fits either arm.)
    if (j.child.includes(family) && !out.some((c) => c.role === "peg" && c.kind === j.kind))
      out.push({ kind: j.kind, role: "peg", m: j.axis.slice(), motion: j.motion });
  }
  return out;
}
