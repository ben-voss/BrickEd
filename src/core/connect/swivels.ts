// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Swivels as joints, from the ports ports.json gives parts whose pivot is
 * drawn by hand (ports.ts: swivelPin, swivelHole): an articulated hinge
 * plate's male knuckles turning in the female's, a swivel plate's top
 * turning on its base. A peg at the pin, a socket at the hole, their
 * frames alike at 0 (in line, or at right angles), and a quarter turn
 * either way from there unless the hole's range says otherwise (a hinge
 * plate that folds up only, 3315 on 3597), a part put on one going in at the hole's rest
 * (the swivel plate's top in line with its base, at -90, as its shortcut
 * has them). The pin's side is the child.
 *
 * Either way up: a part turned over (about the way along it) goes on as
 * well, by a second socket at each hole, turned over, its range turned
 * round with it.
 *
 * A part made of both pieces (the swivel plate's shortcut, 73983) has both
 * ports, one on the other: they are its own joint, not free to take
 * another part, so neither is a connector of it.
 */

import type { Port } from "../ldraw/ports";
import { MEET, type Connector, type Motion } from "./connectors";

/** A swivel's motion: a quarter turn either way, in 15° steps when snapped. */
export const SWIVEL_MOTION = { kind: "turn", min: -90, max: 90, step: 15 } as const satisfies Motion;

/** A frame turned over about its X: its Y (the axis) and Z the other way. */
const turnedOver = (m: readonly number[]) => m.map((v, i) => (i % 3 !== 0 && i < 9 ? -v || 0 : v));

/**
 * The swivel joints a part's ports give it: two sockets at each hole (either
 * way up: the second's axis turned round, and so its range and rest), a peg
 * at each pin, but not a pin in a hole of its own.
 */
export function swivelConnectors(ports: readonly Port[]): Connector[] {
  const pins = ports.filter((p) => p.kind === "swivelPin");
  const holes = ports.filter((p) => p.kind === "swivelHole");
  const apart = (a: Port, b: Port) => Math.hypot(a.m[9] - b.m[9], a.m[10] - b.m[10], a.m[11] - b.m[11]) > MEET;
  return [
    ...holes
      .filter((h) => pins.every((p) => apart(p, h)))
      .flatMap((h): Connector[] => {
        const [min, max] = h.range ?? [SWIVEL_MOTION.min, SWIVEL_MOTION.max];
        const rest = h.rest ?? 0;
        const socket = (m: number[], min: number, max: number, rest: number): Connector => ({
          kind: "swivel",
          role: "socket",
          m,
          motion: { ...SWIVEL_MOTION, min, max, ...(rest ? { rest } : {}) },
          name: "Swivel",
        });
        return [socket(h.m.slice(), min, max, rest), socket(turnedOver(h.m), -max || 0, -min || 0, -rest || 0)];
      }),
    ...pins
      .filter((p) => holes.every((h) => apart(p, h)))
      .map((p): Connector => ({ kind: "swivel", role: "peg", m: p.m.slice(), motion: SWIVEL_MOTION })),
  ];
}
