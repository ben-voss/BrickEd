// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A shortcut assembly as a movable part: a library part made of pieces that
 * the joint tables join (a minifig torso with its arms and hands, hips with
 * their legs) is posed in place, as movable parts are (see core/move): a
 * pose subfile that counts as the shortcut, so the parts list stays right.
 *
 * Its joints are the links between its pieces that turn (connectors.ts,
 * graph.ts), each valued by its angle, as a loose part's joint is (the
 * shortcut as drawn: the angles it has them at). They carry each other: a
 * wrist turns the hand where the shoulder has put it.
 */

import type { Mat } from "../document/Document";
import { compose } from "../ldraw/matrix";
import type { Mechanism } from "../move/mechanism";
import { isPart, mirrors, turns, type Connector } from "./connectors";
import { beyond, connect, socketOf, turnTo, type Graph, type Link } from "./graph";
import { turnLinks } from "./poses";

/** How many steps a joint's way is sampled in, either side of where the shortcut has it (for its handle). */
const SAMPLES = 24;

/**
 * The mechanism of shortcut `part`, whose pieces are `refs` (as the library
 * draws it), given each piece's connectors (its own space): its joints that
 * turn on their own, by name. Null if none do.
 */
export function assemblyMechanism(
  part: string,
  refs: readonly { file: string; color: number; m: Mat }[],
  connectorsOf: (file: string) => readonly Connector[],
): Mechanism | null {
  const graph = holdingFirst(
    connect(refs.map((r, id) => ({ id, m: r.m, connectors: isPart(r.file.toLowerCase()) && !mirrors(r.m) ? connectorsOf(r.file) : [] }))),
  );
  const joints = graph.links
    .map((link) => ({ link, socket: socketOf(graph, link), side: beyond(graph, link) }))
    .filter((j) => turns(j.socket.motion) && j.side)
    .sort((a, b) => (a.socket.name ?? "").localeCompare(b.socket.name ?? ""));
  if (joints.length === 0) return null;
  const drawn = joints.map((j) => Math.round(j.link.angle * 10) / 10 || 0);
  const pieces = refs.map((r) => ({ file: r.file, color: r.color, m: r.m.slice() }));
  const links: Link[] = joints.map((j) => j.link);
  return {
    part,
    refs: pieces,
    joints: joints.map(({ link, socket, side }, k) => {
      const motion = socket.motion;
      const [min, max] = motion.kind === "turn" ? [motion.min, motion.max] : [-180, 180];
      // Where the shortcut has it, then steps either way (for its handle: see Editor's poseTip).
      const values = [drawn[k], ...Array.from({ length: SAMPLES + 1 }, (_, i) => min + ((max - min) * i) / SAMPLES)];
      const index = side!.side === "peg" ? link.peg.node : link.socket.node;
      return {
        name: socket.name ?? socket.kind,
        movement: {
          part,
          shapes: values.map((_, i) => (i === 0 ? part : null)),
          unit: "deg" as const,
          values,
          min,
          max,
          refs: pieces,
          moving: [
            {
              index,
              poses: values.map((v) => compose(turnTo(graph, link, link.angle + v - drawn[k], side!.side), refs[index].m)),
              files: values.map(() => refs[index].file),
            },
          ],
        },
      };
    }),
    shapes: [{ part, values: drawn }],
    springs: [],
    grid: [],
    pose: (values) => {
      // Each from where the shortcut has it (its angle as drawn, not the rounded value shown); a joint at it, left as drawn.
      const targets = links.flatMap((link, k) => {
        const v = values[k] ?? drawn[k];
        return Math.abs(v - drawn[k]) < 1e-9 ? [] : [{ link, angle: link.angle + v - drawn[k] }];
      });
      const { ms } = turnLinks(graph, targets);
      return pieces.map((p, i) => ({ ...p, m: ms[i].slice() }));
    },
  };
}

/**
 * `graph` with its joints turned round where the side that would turn has
 * the shortcut's first piece, its base (a buffer beam, not the coupling on
 * its pin): the other side turns, the base staying where the library has it.
 */
function holdingFirst(graph: Graph): Graph {
  const flip = new Set(graph.links.filter((l) => beyond(graph, l)?.nodes.has(0)));
  if (flip.size === 0) return graph;
  const nodes = graph.nodes.map((n) => ({ ...n, connectors: n.connectors.slice() }));
  for (const l of flip) {
    const c = nodes[l.socket.node].connectors[l.socket.connector];
    nodes[l.socket.node].connectors[l.socket.connector] = { ...c, child: c.child ? undefined : "socket" };
  }
  return { nodes, links: graph.links };
}
