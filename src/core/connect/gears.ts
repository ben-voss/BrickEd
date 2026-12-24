// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Gears that mesh: turning a joint that spins a gear spins the gears it
 * meshes with, by the ratio of their teeth, and what turns with each of
 * those on its own line (its axle, the other gears on it, a beam on a pin
 * through it), and so on down the train.
 *
 * Which parts are gears, their teeth, pitch and kind come from
 * core/parts/gears.json. A Technic gear's pitch radius is 1.25 LDU a tooth
 * (an 8 and a 24 tooth gear mesh 2 studs apart, two 16s 1 apart, a 40 and
 * an 8 3 apart); gears mesh only with gears of their own pitch:
 *
 *   side by side  spur, double bevel and crown gears whose axles are
 *                 parallel, in about the same plane, their middles their
 *                 pitch radii apart; they turn opposite ways
 *   across        bevel and double bevel gears, or a crown gear and a spur
 *                 gear, whose axles meet at right angles, each one's
 *                 middle the other's pitch radius from where they meet
 *   worm          a worm across a spur gear, their axles square to each
 *                 other and the worm's pitch radius plus the gear's apart:
 *                 a turn of the worm turns the gear a tooth (as a right-
 *                 handed screw); the gear can't turn the worm (it jams)
 *
 * Racks and gear rings are not worked out.
 *
 * A train jams (the joint can't turn) if a gear it drives is held to what
 * the joint turns against (not by joints that turn on its own line, as an
 * axle in a beam's hole), a part would be driven two ways, or a gear would
 * turn a worm.
 */

import type { Port } from "../ldraw/ports";
import { gearSpec, type GearKind } from "../parts/config";
import type { Mat } from "../document/Document";
import { mirrors } from "./connectors";
import { apart, sides, socketOf, turningOn, type Graph, type Link } from "./graph";

type V3 = [number, number, number];

/** LDU of pitch radius a Technic gear's tooth; how far off two gears may be and mesh; how far apart along their axles, or across (LDU). */
export const PITCH = 1.25;
const MESH_SLACK = 1.5;
const MESH_PLANE = 6;
const MESH_CROSS = 2;

/** A gear's teeth, from its description ("Technic Gear 24 Tooth…"), or null if it isn't a gear. */
export function gearTeeth(description: string): number | null {
  return gearSpec(description)?.teeth ?? null;
}

/** A gear in its own space: its teeth, pitch, kind, pitch radius, and the axis it spins about (through its origin, where the library centres it). */
export interface GearShape {
  teeth: number;
  pitch: number;
  kind: GearKind;
  radius: number;
  axis: V3;
}

/** A part's gear: by its description (and name: gears.json), spinning about its hole through its middle (an axle or a pin hole's); else null. */
export function gearShape(description: string, ports: readonly Port[], part = ""): GearShape | null {
  const spec = gearSpec(description, part);
  if (!spec) return null;
  let best: V3 | null = null;
  let off = 1;
  for (const p of ports) {
    if (p.kind !== "axleHole" && p.kind !== "pinHole") continue;
    const y: V3 = [p.m[1], p.m[4], p.m[7]];
    const a = p.m[9] * y[0] + p.m[10] * y[1] + p.m[11] * y[2];
    const d = Math.hypot(p.m[9] - a * y[0], p.m[10] - a * y[1], p.m[11] - a * y[2]);
    if (d <= off) [best, off] = [y, d];
  }
  return best && { teeth: spec.teeth, pitch: spec.pitch, kind: spec.kind, radius: spec.radius ?? spec.pitch * spec.teeth, axis: best };
}

/** A gear in the model: its node, teeth, pitch, kind, pitch radius, middle and axis (unit). */
export interface PlacedGear {
  node: number;
  teeth: number;
  pitch: number;
  kind: GearKind;
  radius: number;
  centre: V3;
  axis: V3;
  /** A worm's thread: 1 right-handed (as every worm in the library is drawn), −1 placed mirrored. */
  hand?: 1 | -1;
}

/** `shape` placed by `m` (a part's placement), as node `node`. */
export function placeGear(node: number, shape: GearShape, m: readonly number[]): PlacedGear {
  const [x, y, z] = shape.axis;
  const a: V3 = [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
  const l = Math.hypot(...a) || 1;
  return {
    node,
    teeth: shape.teeth,
    pitch: shape.pitch,
    kind: shape.kind,
    radius: shape.radius,
    centre: [m[9], m[10], m[11]],
    axis: [a[0] / l, a[1] / l, a[2] / l],
    ...(shape.kind === "worm" && mirrors(m as Mat) ? { hand: -1 as const } : {}),
  };
}

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: readonly number[], b: readonly number[]): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: readonly number[], b: readonly number[]): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: readonly number[]) => Math.hypot(a[0], a[1], a[2]);

/** The kinds that mesh side by side, and pairs that mesh across (at right angles). */
const SIDE: ReadonlySet<GearKind> = new Set(["spur", "doubleBevel", "crown"]);
const BEVELS: ReadonlySet<GearKind> = new Set(["bevel", "doubleBevel"]);
const crosses = (a: GearKind, b: GearKind) =>
  (BEVELS.has(a) && BEVELS.has(b)) ||
  (a === "crown" && (b === "spur" || b === "doubleBevel")) ||
  (b === "crown" && (a === "spur" || a === "doubleBevel"));
/** What a worm turns. */
const WORMED: ReadonlySet<GearKind> = new Set(["spur", "doubleBevel"]);

/** How two gears mesh, if they do: side by side, across, or a worm (`a` or `b`) across a gear. */
type Mesh = { how: "side" } | { how: "across"; o: V3 } | { how: "worm"; worm: "a" | "b" };

/** Where two lines square to each other (through `p` along unit `a`, through `q` along unit `b`) come nearest: the points on each. */
function nearest(p: V3, a: V3, q: V3, b: V3): [V3, V3] {
  const d = sub(q, p);
  const t = dot(d, a);
  const s = -dot(d, b);
  return [
    [p[0] + a[0] * t, p[1] + a[1] * t, p[2] + a[2] * t],
    [q[0] + b[0] * s, q[1] + b[1] * s, q[2] + b[2] * s],
  ];
}

function meshOf(a: PlacedGear, b: PlacedGear): Mesh | null {
  if (a.node === b.node || Math.abs(a.pitch - b.pitch) > 1e-6) return null;
  const parallel = Math.abs(Math.abs(dot(a.axis, b.axis)) - 1) <= 1e-3;
  const square = Math.abs(dot(a.axis, b.axis)) <= 1e-3;
  if (parallel) {
    if (!SIDE.has(a.kind) || !SIDE.has(b.kind)) return null;
    const d = sub(b.centre, a.centre);
    const along = dot(d, a.axis);
    if (Math.abs(along) > MESH_PLANE) return null;
    const across = Math.hypot(d[0] - along * a.axis[0], d[1] - along * a.axis[1], d[2] - along * a.axis[2]);
    return Math.abs(across - (a.radius + b.radius)) <= MESH_SLACK ? { how: "side" } : null;
  }
  if (!square) return null;
  const [qa, qb] = nearest(a.centre, a.axis, b.centre, b.axis);
  const gap = len(sub(qa, qb));
  if ((a.kind === "worm") !== (b.kind === "worm")) {
    const [w, g, qw] = a.kind === "worm" ? [a, b, qa] : [b, a, qb];
    if (!WORMED.has(g.kind) || Math.abs(gap - (w.radius + g.radius)) > MESH_SLACK) return null;
    // The worm goes past the gear's teeth: its line near the gear's plane.
    if (Math.abs(dot(sub(qw, g.centre), g.axis)) > MESH_PLANE) return null;
    return { how: "worm", worm: a.kind === "worm" ? "a" : "b" };
  }
  if (!crosses(a.kind, b.kind) || gap > MESH_CROSS) return null;
  const o: V3 = [(qa[0] + qb[0]) / 2, (qa[1] + qb[1]) / 2, (qa[2] + qb[2]) / 2];
  const da = Math.abs(dot(sub(a.centre, o), a.axis));
  const db = Math.abs(dot(sub(b.centre, o), b.axis));
  return Math.abs(da - b.radius) <= MESH_SLACK && Math.abs(db - a.radius) <= MESH_SLACK ? { how: "across", o } : null;
}

/**
 * Whether two gears are in each other: side by side on parallel axles, in
 * one plane, nearer than their pitch radii add up to, without meshing (one
 * gear's teeth through the other's). Gears on one axle, a gear's thickness
 * apart or more, aren't.
 */
export function clashes(a: PlacedGear, b: PlacedGear): boolean {
  if (Math.abs(Math.abs(dot(a.axis, b.axis)) - 1) > 1e-3 || meshOf(a, b)) return false;
  const d = sub(b.centre, a.centre);
  const along = dot(d, a.axis);
  if (Math.abs(along) > MESH_PLANE) return false;
  const across = Math.hypot(d[0] - along * a.axis[0], d[1] - along * a.axis[1], d[2] - along * a.axis[2]);
  return across < a.radius + b.radius - MESH_SLACK;
}

/** Whether two gears mesh (see above). */
export function meshes(a: PlacedGear, b: PlacedGear): boolean {
  return meshOf(a, b) !== null;
}

/**
 * How `b` turns when `a` (meshing with it) turns `factor` about unit `axis`
 * (along `a`'s): `factor` about the axis given; null if it can't (a gear
 * turning a worm).
 */
function driven(a: PlacedGear, axis: V3, factor: number, b: PlacedGear, mesh: Mesh): { axis: V3; factor: number } | null {
  if (mesh.how === "side") return { axis, factor: (-factor * a.radius) / b.radius };
  if (mesh.how === "across") {
    // Where they touch (their middles' offsets from where the axles meet, along the other's): the same speed there.
    const sa = Math.sign(dot(sub(a.centre, mesh.o), axis)) || 1;
    const sb = Math.sign(dot(sub(b.centre, mesh.o), b.axis)) || 1;
    return { axis: b.axis, factor: (-factor * a.radius * sb) / (b.radius * sa) };
  }
  if (mesh.worm === "b") return null;
  // A tooth a turn. A right-handed thread turned about its axis goes back along it where it
  // meets the gear (as a screw turned clockwise, seen from its head, goes in): the tooth with it.
  const [qw, qg] = nearest(a.centre, a.axis, b.centre, b.axis);
  const u = sub(qw, qg);
  const l = len(u) || 1;
  const way = dot(axis, cross(b.axis, [u[0] / l, u[1] / l, u[2] / l]));
  return { axis: b.axis, factor: (-factor * way * (a.hand ?? 1)) / b.teeth };
}

/** Whether a gear spins about the line through `at` along `axis` (unit). */
function spinsOn(g: PlacedGear, at: readonly number[], axis: readonly number[]): boolean {
  if (Math.abs(Math.abs(dot(g.axis, axis)) - 1) > 1e-3) return false;
  const d = [g.centre[0] - at[0], g.centre[1] - at[1], g.centre[2] - at[2]];
  const a = dot(d, axis);
  return Math.hypot(d[0] - a * axis[0], d[1] - a * axis[1], d[2] - a * axis[2]) <= 0.5;
}

/** A driven group: its nodes, turning about the line through `centre` along `axis` (unit) by `factor` times the joint's turn. */
export interface Driven {
  nodes: Set<number>;
  centre: V3;
  axis: V3;
  factor: number;
}

/**
 * What a gear train driven by `link`'s joint turns besides the joint's own
 * side: groups of nodes, each turning about its own line. Empty if the joint
 * spins no gear that meshes; null if the train jams.
 */
export function gearTrain(graph: Graph, gears: readonly PlacedGear[], link: Link): Driven[] | null {
  const both = sides(graph, link);
  if (!both) return null;
  const s = socketOf(graph, link).m;
  const at = [s[9], s[10], s[11]];
  const axis: V3 = [s[1], s[4], s[7]];
  /** Each node's group: 0, what the joint turns; then each driven gear's. */
  const groupOf = new Map<number, number>();
  for (const n of both.nodes) groupOf.set(n, 0);
  // What the joint turns against: a gear held to it can't turn.
  const root = both.side === "peg" ? link.socket.node : link.peg.node;
  /** Each group's turn, as a vector (its axis times its factor), to tell two ways apart. */
  const turns: V3[] = [axis];
  const out: Driven[] = [];
  const todo = gears.filter((g) => groupOf.get(g.node) === 0 && spinsOn(g, at, axis)).map((g) => ({ g, axis, factor: 1 }));
  while (todo.length > 0) {
    const { g: a, axis: ax, factor } = todo.pop()!;
    const from = groupOf.get(a.node)!;
    for (const b of gears) {
      const mesh = meshOf(a, b);
      if (!mesh) continue;
      const known = groupOf.get(b.node);
      if (known === from) continue; // (carried round with it: no turn between them)
      // (A worm that turns already: what turns it may be this gear's own driver; the worm turning it is checked from the worm's side.)
      if (known !== undefined && mesh.how === "worm" && b.kind === "worm") continue;
      const want = driven(a, ax, factor, b, mesh);
      if (!want) return null;
      const turn: V3 = [want.axis[0] * want.factor, want.axis[1] * want.factor, want.axis[2] * want.factor];
      if (known !== undefined) {
        if (len(sub(turns[known], turn)) > 1e-9) return null;
        continue;
      }
      // What turns with it: all it reaches but through the joints that turn about its line; not what the joint turns against.
      const nodes = apart(graph, b.node, turningOn(graph, b.centre, b.axis));
      if (nodes.has(root) || [...nodes].some((n) => groupOf.has(n))) return null;
      const k = turns.push(turn) - 1;
      for (const n of nodes) groupOf.set(n, k);
      out.push({ nodes, centre: b.centre, axis: want.axis, factor: want.factor });
      for (const g of gears) if (nodes.has(g.node) && spinsOn(g, b.centre, b.axis)) todo.push({ g, axis: want.axis, factor: want.factor });
    }
  }
  return out;
}
