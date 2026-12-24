// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Technic pins and axles as joints, from the ports the worker finds
 * (ports.ts).
 *
 * Pins: a pin's length (each hole's length of it, from its base out) is a
 * peg, and each face of a pin hole a socket, so a pin goes into a hole from
 * either side, and what is on it turns about it, all the way round. The
 * hole's side is the child: turning the joint turns the beam (and what is
 * joined to it beyond) about the pin, the pin staying where it is.
 *
 * Axles: each point along an axle (every 2 LDU, either way along it) is a
 * peg that fits an axle hole's openings, held by it in quarter turns (its
 * cross in the hole's) but free to slide along it; and a pin hole's faces,
 * where it turns and slides. In a pin hole the axle's side is the child:
 * turning it in a beam turns the axle and what is held on it (a gear), the
 * beam staying. In an axle hole the hole's is: a gear hangs on its axle, so
 * dragging the axle takes the gear, and dragging the gear takes it alone
 * (not the axle, and all the axle is in).
 */

import type { Mat } from "../document/Document";
import { compose } from "../ldraw/matrix";
import type { Port } from "../ldraw/ports";
import { mirrors, type Connector, type Motion } from "./connectors";

/** A pin in a hole: round and round, in 15° steps when snapped. */
export const PIN_MOTION: Motion = { kind: "turn", min: -180, max: 180, step: 15 };
/** An axle in an axle hole: its cross in the hole's (quarter turns), sliding along it. */
export const AXLE_HELD: Motion = { kind: "slide", step: 90 };
/** An axle in a round hole: turning and sliding. */
export const AXLE_FREE: Motion = { kind: "turnSlide", step: 15 };

/** Half a turn about X: Y (and Z) the other way. */
const BACK: Mat = [1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0];

/**
 * A port's frame as a joint's: right-handed (the library mirrors some of
 * the primitives a port is found from, which would mirror what is joined
 * to it), its X turned round if need be; its Y kept.
 */
function righted(m: Mat): Mat {
  return mirrors(m) ? [-m[0], m[1], m[2], -m[3], m[4], m[5], -m[6], m[7], m[8], m[9], m[10], m[11]] : m.slice();
}

/**
 * The pin and axle joints a part's ports give it: at each pin hole's face a
 * pin socket and an axle one; a peg along each pin; at each axle hole's
 * opening an axle socket; axle pegs along each axle, either way.
 */
export function technicConnectors(ports: readonly Port[]): Connector[] {
  const out: Connector[] = [];
  for (const p of ports) {
    const m = righted(p.m);
    if (p.kind === "pinHole")
      out.push(
        { kind: "pin", role: "socket", m, motion: PIN_MOTION, name: "Pin", child: "socket" },
        { kind: "axle", role: "socket", m, motion: AXLE_FREE, name: "Axle" },
      );
    else if (p.kind === "pin") out.push({ kind: "pin", role: "peg", m: compose(m, BACK), motion: PIN_MOTION });
    else if (p.kind === "axleHole") out.push({ kind: "axle", role: "socket", m, motion: AXLE_HELD, name: "Axle", child: "socket" });
    else if (p.kind === "shaft")
      out.push({ kind: "axle", role: "peg", m, motion: AXLE_FREE }, { kind: "axle", role: "peg", m: compose(m, BACK), motion: AXLE_FREE });
  }
  return out;
}
