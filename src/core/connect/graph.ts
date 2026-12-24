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
 * joint can't turn on its own; unless that way is through joints that turn
 * about the same line (an axle through two beams' holes, a pin through
 * three beams): it turns in those too.
 */

import type { Mat } from "../document/Document";
import { compose, inverse } from "../ldraw/matrix";
import { turn } from "../move/hinges";
import { MEET, placed, slides, turns, type Connector } from "./connectors";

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

/** How far a clip (or an axle) may be from a bar's port (an axle's) along it (the ports are 2 LDU apart: anywhere between them). */
const SLIDE = 1 + 1e-6;

/** Spatial hash cells for connectors' origins (LDU). */
const CELL = 4;

/**
 * The peg's angle in the socket if they meet (see jointAngle), both placed;
 * a clip or an axle (turnSlide, slide) may sit anywhere within SLIDE of the
 * socket along its axis. Its distance as a second value (to pick the nearest).
 */
function meeting(socket: Connector, peg: Connector): { angle: number; distance: number } | null {
  if (socket.kind !== peg.kind) return null;
  const r = compose(inverse(socket.m), peg.m);
  if (r[4] < 0.9995) return null;
  const across = Math.hypot(r[9], r[11]);
  const along = Math.abs(r[10]);
  if (across > MEET || along > (slides(socket.motion) ? SLIDE : MEET)) return null;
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

/** The nodes reached from `from` along the links, but those `cut`, and not into `walls`. */
function reach(graph: Graph, from: number, cut: Link | ReadonlySet<Link> | null, walls?: ReadonlySet<number>): Set<number> {
  const isCut = (l: Link) => (cut instanceof Set ? cut.has(l) : l === cut);
  const seen = new Set([from]);
  const todo = [from];
  while (todo.length > 0) {
    const n = todo.pop()!;
    for (const l of graph.links) {
      if (isCut(l)) continue;
      const other = l.socket.node === n ? l.peg.node : l.peg.node === n ? l.socket.node : -1;
      if (other >= 0 && !seen.has(other) && !walls?.has(other)) {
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

/** The nodes joined to `node`, it included, but not through the links `cut`. */
export function apart(graph: Graph, node: number, cut: ReadonlySet<Link>): Set<number> {
  return reach(graph, node, cut);
}

/**
 * What turns when `link`'s joint turns: its child's side (see above), and
 * which side that is. Null if the two sides are joined another way too.
 */
export function beyond(graph: Graph, link: Link): { side: "socket" | "peg"; nodes: Set<number> } | null {
  const both = sides(graph, link);
  return both && { side: both.side, nodes: both.nodes };
}

/** As beyond, and what stays: the other side, as far as it reaches but through joints on the joint's line. */
export function sides(graph: Graph, link: Link): { side: "socket" | "peg"; nodes: Set<number>; stays: Set<number> } | null {
  const side = socketOf(graph, link).child ?? "peg";
  const from = side === "peg" ? link.peg.node : link.socket.node;
  // What stays: the other side, as far as it reaches but through joints turning about this one's line (an
  // axle's other bearings); then what turns: all the rest this side reaches (a head's hair, on the neck's line too).
  const stays = reach(graph, side === "peg" ? link.socket.node : link.peg.node, coaxial(graph, link));
  if (stays.has(from)) return null;
  const nodes = reach(graph, from, link, stays);
  return { side, nodes, stays };
}

/** How far off a line another joint's pivot may be, and still turn about it (LDU). */
const ON_LINE = 0.5;

/**
 * `link` and the other joints on the same line as it that turn (bearings of
 * one axle, or of one pin), or that join the same two parts (an axle held
 * at both faces of a gear's hole: one joint).
 */
export function coaxial(graph: Graph, link: Link): Set<Link> {
  const s = socketOf(graph, link).m;
  const out = new Set([link]);
  for (const l of graph.links) {
    if (l === link) continue;
    const same =
      (l.socket.node === link.socket.node && l.peg.node === link.peg.node) ||
      (l.socket.node === link.peg.node && l.peg.node === link.socket.node);
    if ((same || turns(socketOf(graph, l).motion)) && pivotsOn(graph, l, [s[9], s[10], s[11]], [s[1], s[4], s[7]])) out.add(l);
  }
  return out;
}

/** The joints that turn about the line through `at` along `axis` (unit): an axle's bearings, a gear's. */
export function turningOn(graph: Graph, at: readonly number[], axis: readonly number[]): Set<Link> {
  return new Set(graph.links.filter((l) => turns(socketOf(graph, l).motion) && pivotsOn(graph, l, at, axis)));
}

/** Whether `link`'s joint turns about the line through `at` along `axis` (unit). */
function pivotsOn(graph: Graph, link: Link, at: readonly number[], axis: readonly number[]): boolean {
  const o = socketOf(graph, link).m;
  if (Math.abs(Math.abs(o[1] * axis[0] + o[4] * axis[1] + o[7] * axis[2]) - 1) > 1e-4) return false;
  const d = [o[9] - at[0], o[10] - at[1], o[11] - at[2]];
  const a = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
  return Math.hypot(d[0] - a * axis[0], d[1] - a * axis[1], d[2] - a * axis[2]) <= ON_LINE;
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

/** The joint an axle spins on with what it holds, joined to nothing else (see spinJoint). */
export const SPIN_JOINT = "Spin";

/**
 * For an axle and what it holds (`held`: nodes joined by axle holes) that
 * nothing else holds: `graph` with a stand-in for a bearing on the axle's
 * line (a node, with no part's id, fixed where it is) and the axle turning
 * in it, so it spins with what it holds; null if no axle in `held` holds anything.
 */
export function spinJoint(graph: Graph, held: ReadonlySet<number>): { graph: Graph; link: Link } | null {
  const on = graph.links.find(
    (l) =>
      held.has(l.socket.node) &&
      held.has(l.peg.node) &&
      graph.nodes[l.peg.node].connectors[l.peg.connector].kind === "axle" &&
      socketOf(graph, l).motion.kind === "slide",
  );
  if (!on) return null;
  // On the axle's line, its X square to it from the model's axes (the one most across it): fixed, so its angle is how far round the axle is.
  const s = socketOf(graph, on).m;
  const y = [s[1], s[4], s[7]];
  const k = [0, 1, 2].reduce((best, i) => (Math.abs(y[i]) < Math.abs(y[best]) ? i : best), 0);
  const x = [0, 0, 0].map((_, i) => (i === k ? 1 : 0) - y[i] * y[k]);
  const lx = Math.hypot(x[0], x[1], x[2]);
  const [x0, x1, x2] = x.map((v) => v / lx);
  // (Z = X × Y: right-handed.)
  const z = [x1 * y[2] - x2 * y[1], x2 * y[0] - x0 * y[2], x0 * y[1] - x1 * y[0]];
  const m: Mat = [x0, y[0], z[0], x1, y[1], z[1], x2, y[2], z[2], s[9], s[10], s[11]];
  const socket: Connector = { kind: "axle", role: "socket", m, motion: { kind: "turnSlide", step: 15 }, name: SPIN_JOINT };
  const peg = placed(graph.nodes[on.peg.node].connectors[on.peg.connector], graph.nodes[on.peg.node].m);
  const r = compose(inverse(m), peg.m);
  const stand: Node = { id: -1, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], connectors: [socket] };
  const link: Link = { socket: { node: graph.nodes.length, connector: 0 }, peg: on.peg, angle: (Math.atan2(r[2], r[0]) * 180) / Math.PI };
  return { graph: { nodes: [...graph.nodes, stand], links: [...graph.links, link] }, link };
}
