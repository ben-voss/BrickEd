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
 * and it turns a quarter turn either way from there. The finger's side is the child: turning the joint turns
 * the finger's part (and what is joined to it beyond) about the pivot.
 */

import type { Port } from "../ldraw/ports";
import type { Connector, Motion } from "./connectors";

/** How far a click hinge turns either way from straight (degrees). */
export const HINGE_REACH = 90;

/** A click hinge's motion: from a quarter turn one way to a quarter turn the other, in its clicks. */
export const hingeMotion = (clicks: number): Motion => ({ kind: "turn", min: -HINGE_REACH, max: HINGE_REACH, step: clicks });

/** The click hinge joints a part's ports give it: a socket at each fork, a peg at each finger. */
export function clickHingeConnectors(ports: readonly Port[]): Connector[] {
  const out: Connector[] = [];
  for (const p of ports) {
    if (p.kind === "hingeFork")
      out.push({ kind: "clickHinge", role: "socket", m: p.m.slice(), motion: hingeMotion(p.clicks ?? 22.5), name: "Hinge" });
    else if (p.kind === "hingeFinger") out.push({ kind: "clickHinge", role: "peg", m: p.m.slice(), motion: hingeMotion(22.5) });
  }
  return out;
}
