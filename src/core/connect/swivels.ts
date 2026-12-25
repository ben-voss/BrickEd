// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Swivels as joints, from the ports ports.json gives parts whose pivot is
 * drawn by hand (ports.ts: swivelPin, swivelHole): an articulated hinge
 * plate's male knuckles turning in the female's, a swivel plate's top
 * turning on its base. A peg at the pin, a socket at the hole, their
 * frames alike at 0 (in line, or at right angles), and a quarter turn
 * either way from there, a part put on one going in at the hole's rest
 * (the swivel plate's top in line with its base, at -90, as its shortcut
 * has them). The pin's side is the child.
 *
 * A part made of both pieces (the swivel plate's shortcut, 73983) has both
 * ports, one on the other: they are its own joint, not free to take
 * another part, so neither is a connector of it.
 */

import type { Port } from "../ldraw/ports";
import { MEET, type Connector, type Motion } from "./connectors";

/** A swivel's motion: a quarter turn either way, in 15° steps when snapped. */
export const SWIVEL_MOTION = { kind: "turn", min: -90, max: 90, step: 15 } as const satisfies Motion;

/** The swivel joints a part's ports give it: a socket at each hole, a peg at each pin, but not a pin in a hole of its own. */
export function swivelConnectors(ports: readonly Port[]): Connector[] {
  const pins = ports.filter((p) => p.kind === "swivelPin");
  const holes = ports.filter((p) => p.kind === "swivelHole");
  const apart = (a: Port, b: Port) => Math.hypot(a.m[9] - b.m[9], a.m[10] - b.m[10], a.m[11] - b.m[11]) > MEET;
  return [
    ...holes
      .filter((h) => pins.every((p) => apart(p, h)))
      .map((h): Connector => ({
        kind: "swivel",
        role: "socket",
        m: h.m.slice(),
        motion: { ...SWIVEL_MOTION, ...(h.rest ? { rest: h.rest } : {}) },
        name: "Swivel",
      })),
    ...pins
      .filter((p) => holes.every((h) => apart(p, h)))
      .map((p): Connector => ({ kind: "swivel", role: "peg", m: p.m.slice(), motion: SWIVEL_MOTION })),
  ];
}
