// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Technic pins as joints: a pin's length (ports.ts: each hole's length of
 * it, from its base out) is a peg, and each face of a pin hole a socket,
 * so a pin goes into a hole from either side, and what is on it turns
 * about it, all the way round. The hole's side is the child: turning the
 * joint turns the beam (and what is joined to it beyond) about the pin, the
 * pin staying where it is.
 */

import type { Mat } from "../document/Document";
import { compose } from "../ldraw/matrix";
import type { Port } from "../ldraw/ports";
import { mirrors, type Connector, type Motion } from "./connectors";

/** A pin in a hole: round and round, in 15° steps when snapped. */
export const PIN_MOTION: Motion = { kind: "turn", min: -180, max: 180, step: 15 };

/** Half a turn about X: a pin port's -Y (out along the pin) as the peg's Y (into the hole). */
const BACK: Mat = [1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0];

/**
 * A port's frame as a joint's: right-handed (the library mirrors some of
 * the primitives a port is found from, which would mirror what is joined
 * to it), its X turned round if need be; its Y kept.
 */
function righted(m: Mat): Mat {
  return mirrors(m) ? [-m[0], m[1], m[2], -m[3], m[4], m[5], -m[6], m[7], m[8], m[9], m[10], m[11]] : m.slice();
}

/** The pin joints a part's ports give it: a socket at each pin hole's face, a peg along each pin. */
export function pinConnectors(ports: readonly Port[]): Connector[] {
  const out: Connector[] = [];
  for (const p of ports) {
    if (p.kind === "pinHole") out.push({ kind: "pin", role: "socket", m: righted(p.m), motion: PIN_MOTION, name: "Pin", child: "socket" });
    else if (p.kind === "pin") out.push({ kind: "pin", role: "peg", m: compose(righted(p.m), BACK), motion: PIN_MOTION });
  }
  return out;
}
