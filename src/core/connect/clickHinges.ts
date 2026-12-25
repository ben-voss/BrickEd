// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Click hinges as joints, from the ports the worker finds (ports.ts:
 * hingeFinger, hingeFork).
 *
 * A single finger goes between the two halves of a dual finger (a fork),
 * on its pivot, and turns there in the fork's clicks: a peg on the finger,
 * a socket on the fork. Both frames have their X along the parts and their
 * Z up them, so the joint is at 0 with them in line and the same way up,
 * and it turns a quarter turn either way from there, stopping at the
 * fork's clicks (not always evenly apart: ports.ts, HINGE_CLICKS). A finger
 * goes in upside down too: each fork has a second socket, its axis turned
 * round (and so its clicks), and of the two a finger takes the one that
 * keeps it the way up it is (Editor: jointSnap). The finger's side is the
 * child: turning the joint turns the finger's part (and what is joined to
 * it beyond) about the pivot.
 */

import { HINGE_CLICKS, turnedClicks, type Port } from "../ldraw/ports";
import type { Connector, Motion } from "./connectors";

/** How far a click hinge turns either way from straight (degrees). */
export const HINGE_REACH = 90;

/** A click hinge's motion: from a quarter turn one way to a quarter turn the other, stopping at its clicks (degrees). */
export function hingeMotion(clicks: readonly number[]): Motion {
  const gaps = clicks.slice(1).map((a, i) => a - clicks[i]);
  return { kind: "turn", min: -HINGE_REACH, max: HINGE_REACH, step: Math.min(...gaps), stops: clicks };
}

/** A frame turned over about its X: its Y (the axis) and Z the other way. */
const turnedOver = (m: readonly number[]) => m.map((v, i) => (i % 3 !== 0 && i < 9 ? -v || 0 : v));

/** The click hinge joints a part's ports give it: two sockets at each fork (either way up), a peg at each finger. */
export function clickHingeConnectors(ports: readonly Port[]): Connector[] {
  const out: Connector[] = [];
  for (const p of ports) {
    if (p.kind === "hingeFork") {
      const clicks = p.clicks ?? HINGE_CLICKS.every;
      out.push(
        { kind: "clickHinge", role: "socket", m: p.m.slice(), motion: hingeMotion(clicks), name: "Hinge" },
        { kind: "clickHinge", role: "socket", m: turnedOver(p.m), motion: hingeMotion(turnedClicks(clicks)), name: "Hinge" },
      );
    } else if (p.kind === "hingeFinger")
      out.push({ kind: "clickHinge", role: "peg", m: p.m.slice(), motion: hingeMotion(HINGE_CLICKS.every) });
  }
  return out;
}
