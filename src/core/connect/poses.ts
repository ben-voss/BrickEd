// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Minifig poses: angles for a figure's joints by name (minifig.ts), set all
 * at once. The signs, as the table's joints turn (a figure faces −Z): a
 * shoulder at −45 puts the forearm level, reaching forward; −90 the upper
 * arm level; −135 the forearm straight up (the arm's !HELP notes); + swings
 * it back. A leg at −90 swings it forward (sitting), + back. A pose leaves
 * the joints it doesn't name as they are.
 */

import type { Mat } from "../document/Document";
import { compose, inverse } from "../ldraw/matrix";
import { placed } from "./connectors";
import { beyond, turnTo, type Graph, type Link } from "./graph";

export interface Pose {
  name: string;
  /** What it does, for a tooltip. */
  title: string;
  angles: Readonly<Record<string, number>>;
}

export const MINIFIG_POSES: readonly Pose[] = [
  {
    name: "Stand",
    title: "Arms and legs straight down, hands and head as the library puts them",
    angles: {
      "Right Shoulder": 0,
      "Left Shoulder": 0,
      "Right Wrist": 0,
      "Left Wrist": 0,
      "Right Leg": 0,
      "Left Leg": 0,
      Neck: 0,
    },
  },
  {
    name: "Arms Forward",
    title: "Both arms reaching forward, the forearms level",
    angles: { "Right Shoulder": -45, "Left Shoulder": -45 },
  },
  { name: "Wave", title: "The right arm raised, its forearm straight up", angles: { "Right Shoulder": -135, "Left Shoulder": 0 } },
  {
    name: "Walk",
    title: "Mid-stride: one leg forward, the other back, the arms swinging the other way",
    angles: { "Right Leg": -30, "Left Leg": 30, "Right Shoulder": 30, "Left Shoulder": -30 },
  },
  {
    name: "Sit",
    title: "Legs forward, level, the arms a little forward",
    angles: { "Right Leg": -90, "Left Leg": -90, "Right Shoulder": -45, "Left Shoulder": -45 },
  },
  { name: "Hands Turned", title: "Both hands turned a quarter, their grips level", angles: { "Right Wrist": 90, "Left Wrist": 90 } },
];

/**
 * The placements (by node index) that set the joints of `nodes` (a figure:
 * see assembly) that `angles` names to those angles, each turning what is
 * on its child side; for the nodes that move. A joint that can't turn on
 * its own (a loop) is left as it is. Angles are kept within each joint's
 * range.
 */
export function posed(graph: Graph, nodes: ReadonlySet<number>, angles: Readonly<Record<string, number>>): Map<number, Mat> {
  const targets: { link: Link; angle: number }[] = [];
  for (const link of graph.links) {
    if (!nodes.has(link.socket.node) || !nodes.has(link.peg.node)) continue;
    const name = graph.nodes[link.socket.node].connectors[link.socket.connector].name;
    const angle = name !== undefined ? angles[name] : undefined;
    if (angle !== undefined) targets.push({ link, angle });
  }
  const { ms, moved } = turnLinks(graph, targets);
  return new Map([...moved].map((n) => [n, ms[n]]));
}

/**
 * Every node's placement with each of `targets`' joints turned to its
 * angle (kept within its range), in turn, each turning what is on its
 * child side (so a wrist turns the hand where the shoulder has put it).
 * Fixed joints, and those that can't turn on their own, are left. Which
 * nodes moved.
 */
export function turnLinks(graph: Graph, targets: readonly { link: Link; angle: number }[]): { ms: Mat[]; moved: Set<number> } {
  const ms = graph.nodes.map((n) => n.m);
  const moved = new Set<number>();
  for (const { link, angle: want } of targets) {
    const socket = graph.nodes[link.socket.node].connectors[link.socket.connector];
    if (socket.motion.kind === "fixed") continue;
    const side = beyond(graph, link);
    if (!side) continue;
    const angle = socket.motion.kind === "turn" ? Math.min(socket.motion.max, Math.max(socket.motion.min, want)) : want;
    // Where the two are now (earlier joints may have moved both).
    const now = { nodes: graph.nodes.map((n, i) => ({ ...n, m: ms[i] })), links: graph.links };
    const s = placed(socket, ms[link.socket.node]);
    const p = placed(graph.nodes[link.peg.node].connectors[link.peg.connector], ms[link.peg.node]);
    const r = compose(inverse(s.m), p.m);
    const current = { ...link, angle: (Math.atan2(r[2], r[0]) * 180) / Math.PI };
    const t = turnTo(now, current, angle, side.side);
    for (const n of side.nodes) {
      ms[n] = compose(t, ms[n]);
      moved.add(n);
    }
  }
  return { ms, moved };
}
