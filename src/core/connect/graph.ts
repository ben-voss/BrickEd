// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Which parts are joined to which: the links between the parts of a model
 * (the references of the file being edited, each with its connectors: see
 * connectors.ts), found from where they sit. Nothing is stored in the file.
 *
 * Turning a joint turns its child's side of the link about its axis (the
 * part the link leaves when it is cut, and what it is joined to beyond):
 * the peg's (an arm in its shoulder, and its hand), or for a bar gripped
 * the bar's. So turning a shoulder turns the arm and the hand, not the rest
 * of the figure, however much of the figure there is. If the two sides are
 * still joined another way (a figure holding a bar with both hands), the
 * joint can't turn on its own.
 */

import type { Mat } from "../document/Document";
import { compose, inverse } from "../ldraw/matrix";
import { turn } from "../move/hinges";
import { MEET, placed, type Connector } from "./connectors";

/** A part of the model: an id (a reference's), where it is, and its connectors in its own space. */
export interface Node {
  id: number;
  m: Mat;
  connectors: readonly Connector[];
}

/** Two parts joined: a socket of one (`socket`: its node's index, its connector's) and a peg of another. */
export interface Link {
  socket: { node: number; connector: number };
  peg: { node: number; connector: number };
  /** The joint's angle now (degrees, −180 to 180): the peg's turn about the socket's axis. */
  angle: number;
}

export interface Graph {
  nodes: readonly Node[];
  links: Link[];
}

/** How far a clip may be from a bar's port along the bar (the ports are 2 LDU apart: anywhere between them). */
const SLIDE = 1 + 1e-6;

/** Spatial hash cells for connectors' origins (LDU). */
const CELL = 4;

/**
 * The peg's angle in the socket if they meet (see jointAngle), both placed;
 * a clip (turnSlide) may sit anywhere within SLIDE of the socket along its
 * axis. Its distance as a second value (to pick the nearest).
 */
function meeting(socket: Connector, peg: Connector): { angle: number; distance: number } | null {
  if (socket.kind !== peg.kind) return null;
  const r = compose(inverse(socket.m), peg.m);
  if (r[4] < 0.9995) return null;
  const across = Math.hypot(r[9], r[11]);
  const along = Math.abs(r[10]);
  const slides = socket.motion.kind === "turnSlide";
  if (across > MEET || along > (slides ? SLIDE : MEET)) return null;
  return { angle: (Math.atan2(r[2], r[0]) * 180) / Math.PI, distance: Math.hypot(across, along) };
}

/**
 * The links between `nodes`: each socket joined to the peg that meets it
 * (the nearest, if several do), each connector in one link at most, no part
 * joined to itself.
 */
export function connect(nodes: readonly Node[]): Graph {
  const cell = (m: Mat) => [m[9], m[10], m[11]].map((v) => Math.floor(v / CELL));
  const sockets = new Map<string, { node: number; connector: number; c: Connector }[]>();
  const pegs: { node: number; connector: number; c: Connector }[] = [];
  nodes.forEach((n, i) =>
    n.connectors.forEach((c, k) => {
      const at = placed(c, n.m);
      if (c.role === "peg") pegs.push({ node: i, connector: k, c: at });
      else {
        const key = cell(at.m).join(",");
        const list = sockets.get(key);
        if (list) list.push({ node: i, connector: k, c: at });
        else sockets.set(key, [{ node: i, connector: k, c: at }]);
      }
    }),
  );
  // Every pair that meets, nearest first; then each connector taken once.
  const pairs: { link: Link; distance: number }[] = [];
  for (const p of pegs) {
    const [x, y, z] = cell(p.c.m);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const s of sockets.get(`${x + dx},${y + dy},${z + dz}`) ?? []) {
            if (s.node === p.node) continue;
            const met = meeting(s.c, p.c);
            if (met)
              pairs.push({
                link: { socket: { node: s.node, connector: s.connector }, peg: { node: p.node, connector: p.connector }, angle: met.angle },
                distance: met.distance,
              });
          }
  }
  pairs.sort((a, b) => a.distance - b.distance);
  const used = new Set<string>();
  const links: Link[] = [];
  for (const { link } of pairs) {
    const s = `${link.socket.node}:${link.socket.connector}`;
    const p = `${link.peg.node}:${link.peg.connector}`;
    if (used.has(s) || used.has(p)) continue;
    used.add(s).add(p);
    links.push(link);
  }
  return { nodes, links };
}

/** The nodes reached from `from` along the links, but `cut`. */
function reach(graph: Graph, from: number, cut: Link | null): Set<number> {
  const seen = new Set([from]);
  const todo = [from];
  while (todo.length > 0) {
    const n = todo.pop()!;
    for (const l of graph.links) {
      if (l === cut) continue;
      const other = l.socket.node === n ? l.peg.node : l.peg.node === n ? l.socket.node : -1;
      if (other >= 0 && !seen.has(other)) {
        seen.add(other);
        todo.push(other);
      }
    }
  }
  return seen;
}

/** The nodes joined to `node`, it included (a whole figure). */
export function assembly(graph: Graph, node: number): Set<number> {
  return reach(graph, node, null);
}

/** The nodes joined to `node`, it included, but not through `cut`. */
export function apart(graph: Graph, node: number, cut: Link): Set<number> {
  return reach(graph, node, cut);
}

/**
 * What turns when `link`'s joint turns: its child's side (see above), and
 * which side that is. Null if the two sides are joined another way too.
 */
export function beyond(graph: Graph, link: Link): { side: "socket" | "peg"; nodes: Set<number> } | null {
  const side = socketOf(graph, link).child ?? "peg";
  const from = side === "peg" ? link.peg.node : link.socket.node;
  const nodes = reach(graph, from, link);
  if (nodes.has(side === "peg" ? link.socket.node : link.peg.node)) return null;
  return { side, nodes };
}

/** A link's socket, placed (model space). */
export function socketOf(graph: Graph, link: Link): Connector {
  const n = graph.nodes[link.socket.node];
  return placed(n.connectors[link.socket.connector], n.m);
}

/**
 * The transform (applied before a part's placement: `compose(t, m)`) that
 * turns `link`'s joint to `angle` degrees, for the parts on `side` of it:
 * about the socket's axis through its pivot, the socket's side the other
 * way round.
 */
export function turnTo(graph: Graph, link: Link, angle: number, side: "socket" | "peg"): Mat {
  const s = socketOf(graph, link).m;
  const by = (side === "peg" ? 1 : -1) * (angle - link.angle);
  return compose(compose(s, turn([0, 1, 0], by, [0, 0, 0])), inverse(s));
}
