// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Gears that mesh: turning a joint that spins a gear spins the gears it
 * meshes with the other way, by the ratio of their teeth, and what turns
 * with each of those on its own line (its axle, the other gears on it, a
 * beam on a pin through it), and so on down the train.
 *
 * A Technic gear's pitch radius is 1.25 LDU a tooth (an 8 and a 24 tooth
 * gear mesh 2 studs apart, two 16s 1 apart, a 40 and an 8 3 apart). Two
 * gears mesh when their axles are parallel, they are in about the same
 * plane, and their middles are their pitch radii apart. Only gears side by
 * side (spur gears) are worked out: bevel gears at right angles, crown
 * gears, worms and racks are not.
 *
 * A train jams (the joint can't turn) if a gear it drives is held to what
 * the joint turns against (not by joints that turn on its own line, as an
 * axle in a beam's hole), or a part would be driven two ways.
 */

import type { Port } from "../ldraw/ports";
import { apart, sides, socketOf, turningOn, type Graph, type Link } from "./graph";

type V3 = [number, number, number];

/** LDU of pitch radius a tooth; how far off that two gears may be and mesh; how far apart along their axles (LDU). */
export const PITCH = 1.25;
const MESH_SLACK = 1.5;
const MESH_PLANE = 6;

/** A gear's teeth, from its description ("Technic Gear 24 Tooth…"), or null if it isn't a gear. */
export function gearTeeth(description: string): number | null {
  const m = /^[=~_]?Technic Gear\b.*?\b(\d+) Tooth\b/i.exec(description);
  return m ? Number(m[1]) : null;
}

/** A gear in its own space: its teeth, and the axis it spins about (through its origin, where the library centres it). */
export interface GearShape {
  teeth: number;
  axis: V3;
}

/** A part's gear: by its description, spinning about its hole through its middle (an axle or a pin hole's); else null. */
export function gearShape(description: string, ports: readonly Port[]): GearShape | null {
  const teeth = gearTeeth(description);
  if (!teeth) return null;
  let best: V3 | null = null;
  let off = 1;
  for (const p of ports) {
    if (p.kind !== "axleHole" && p.kind !== "pinHole") continue;
    const y: V3 = [p.m[1], p.m[4], p.m[7]];
    const a = p.m[9] * y[0] + p.m[10] * y[1] + p.m[11] * y[2];
    const d = Math.hypot(p.m[9] - a * y[0], p.m[10] - a * y[1], p.m[11] - a * y[2]);
    if (d <= off) [best, off] = [y, d];
  }
  return best && { teeth, axis: best };
}

/** A gear in the model: its node, teeth, middle and axis (unit). */
export interface PlacedGear {
  node: number;
  teeth: number;
  centre: V3;
  axis: V3;
}

/** `shape` placed by `m` (a part's placement), as node `node`. */
export function placeGear(node: number, shape: GearShape, m: readonly number[]): PlacedGear {
  const [x, y, z] = shape.axis;
  const a: V3 = [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
  const l = Math.hypot(...a) || 1;
  return { node, teeth: shape.teeth, centre: [m[9], m[10], m[11]], axis: [a[0] / l, a[1] / l, a[2] / l] };
}

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Whether two gears mesh, side by side (see above). */
export function meshes(a: PlacedGear, b: PlacedGear): boolean {
  if (a.node === b.node || Math.abs(Math.abs(dot(a.axis, b.axis)) - 1) > 1e-3) return false;
  const d = [b.centre[0] - a.centre[0], b.centre[1] - a.centre[1], b.centre[2] - a.centre[2]];
  const along = dot(d, a.axis);
  if (Math.abs(along) > MESH_PLANE) return false;
  const across = Math.hypot(d[0] - along * a.axis[0], d[1] - along * a.axis[1], d[2] - along * a.axis[2]);
  return Math.abs(across - PITCH * (a.teeth + b.teeth)) <= MESH_SLACK;
}

/** Whether a gear spins about the line through `at` along `axis` (unit). */
function spinsOn(g: PlacedGear, at: readonly number[], axis: readonly number[]): boolean {
  if (Math.abs(Math.abs(dot(g.axis, axis)) - 1) > 1e-3) return false;
  const d = [g.centre[0] - at[0], g.centre[1] - at[1], g.centre[2] - at[2]];
  const a = dot(d, axis);
  return Math.hypot(d[0] - a * axis[0], d[1] - a * axis[1], d[2] - a * axis[2]) <= 0.5;
}

/**
 * What a gear train driven by `link`'s joint turns besides the joint's own
 * side: groups of nodes, each turning about the line through `centre`
 * along the joint's axis by `factor` times the joint's turn. Empty if the
 * joint spins no gear that meshes; null if the train jams.
 */
export function gearTrain(
  graph: Graph,
  gears: readonly PlacedGear[],
  link: Link,
): { nodes: Set<number>; centre: V3; factor: number }[] | null {
  const both = sides(graph, link);
  if (!both) return null;
  const s = socketOf(graph, link).m;
  const at = [s[9], s[10], s[11]];
  const axis = [s[1], s[4], s[7]];
  /** Each node's group: 0, what the joint turns; then each driven gear's. */
  const groupOf = new Map<number, number>();
  for (const n of both.nodes) groupOf.set(n, 0);
  // What the joint turns against: a gear held to it can't turn.
  const root = both.side === "peg" ? link.socket.node : link.peg.node;
  const factors = [1];
  const out: { nodes: Set<number>; centre: V3; factor: number }[] = [];
  const todo = gears.filter((g) => groupOf.get(g.node) === 0 && spinsOn(g, at, axis)).map((g) => ({ g, factor: 1 }));
  while (todo.length > 0) {
    const { g: a, factor } = todo.pop()!;
    const from = groupOf.get(a.node)!;
    for (const b of gears) {
      if (!meshes(a, b)) continue;
      const want = (-factor * a.teeth) / b.teeth;
      const known = groupOf.get(b.node);
      if (known === from) continue; // (carried round with it: no turn between them)
      if (known !== undefined) {
        if (Math.abs(factors[known] - want) > 1e-9) return null;
        continue;
      }
      // What turns with it: all it reaches but through the joints that turn about its line; not what the joint turns against.
      const nodes = apart(graph, b.node, turningOn(graph, b.centre, b.axis));
      if (nodes.has(root) || [...nodes].some((n) => groupOf.has(n))) return null;
      const k = factors.push(want) - 1;
      for (const n of nodes) groupOf.set(n, k);
      out.push({ nodes, centre: b.centre, factor: want });
      for (const g of gears) if (nodes.has(g.node) && spinsOn(g, b.centre, b.axis)) todo.push({ g, factor: want });
    }
  }
  return out;
}
