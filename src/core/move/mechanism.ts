// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A part's mechanism: its joints, each a movement of its own pieces with a
 * value of its own (see joints.ts), posed together. Most movable parts have
 * one joint. A part with several:
 *
 *   - from its library shapes, when they are every combination of its
 *     joints' places (47373, a shock absorber: extended or compressed,
 *     pre-tensioned or not, in four shapes). Its joints are found from
 *     which shapes each piece moves in; a piece drawn in each shape (its
 *     spring) is stretched between its ends as all the joints put them.
 *   - from the hinge table (hinges.ts): a cupboard's two doors.
 *
 * A part drawn turned over in some of its shapes (every piece placed
 * differently: a laptop drawn closed) is read with its first piece kept
 * where the first shape has it: those shapes aren't library parts to it
 * then (its pose there is a pose subfile).
 */

import type { Mat } from "../document/Document";
import { compose, inverse } from "../ldraw/matrix";
import { between, moved, movementOf, posed, stretched, type Movement, type ShapePieces, type YExtent } from "./joints";

/** One of a part's joints: its movement (of its own pieces), and what Properties calls it. */
export interface Joint {
  name: string;
  movement: Movement;
}

/** A piece drawn in each shape whose ends follow every joint (a spring between pieces that move on their own). */
export interface GridSpring {
  index: number;
  /** Where it is, and what it is drawn as, in each of the grid's shapes. */
  poses: Mat[];
  files: string[];
}

export interface Mechanism {
  /** The part a pose of it counts as (its first shape; a hinge's shortcut). */
  part: string;
  /** The pieces, as the first shape has them. */
  refs: { file: string; color: number; m: Mat }[];
  joints: Joint[];
  /** The library's shapes: each one's part and its joints' values there. */
  shapes: { part: string; values: number[] }[];
  /** Springs that follow several joints, and the joints' values in each of the shapes they are read from. */
  springs: GridSpring[];
  grid: number[][];
  /**
   * Its pieces posed at the joints' values (kept within range), where its
   * joints carry each other (a shortcut assembly's: core/connect/assembly.ts),
   * in place of each joint posing its own pieces.
   */
  pose?: (values: readonly number[]) => { file: string; color: number; m: Mat }[];
}

/** A one-joint mechanism: the movement, its library shapes (those with a part). */
export function singleJoint(movement: Movement, name = "Movement"): Mechanism {
  return {
    part: movement.part,
    refs: movement.refs.map((r) => ({ ...r, m: r.m.slice() })),
    joints: [{ name, movement }],
    shapes: movement.shapes.flatMap((part, k) => (part ? [{ part, values: [movement.values[k]] }] : [])),
    springs: [],
    grid: [],
  };
}

/**
 * A part's mechanism from its library shapes (at least two, in order), or
 * null if they don't make one (see movementOf, and the grid above).
 */
export function mechanismOf(shapes: readonly ShapePieces[]): Mechanism | null {
  if (shapes.length < 2) return null;
  const first = shapes[0].refs;
  if (first.length < 2 || shapes.some((s) => s.refs.length !== first.length)) return null;
  // A shape with every piece placed differently is the part drawn turned over: read with its first piece kept still.
  const over = shapes.some((s) => s.refs.every((r, i) => moved(r.m, first[i].m)));
  const kept = over ? keptFirstPiece(shapes) : null;
  if (kept) return kept;
  const single = movementOf(shapes);
  if (single) return singleJoint(single);
  return gridOf(shapes);
}

/**
 * The shapes with their first piece kept where the first shape has it (each
 * shape's pieces moved with it), if it is placed differently in some: one
 * joint read so, those shapes not library parts. Null if it is placed the
 * same in all, or they don't make one joint even so.
 */
function keptFirstPiece(shapes: readonly ShapePieces[]): Mechanism | null {
  const base = shapes[0].refs[0];
  if (shapes.every((s) => !moved(s.refs[0].m, base.m)) || shapes.some((s) => s.refs[0].file.toLowerCase() !== base.file.toLowerCase()))
    return null;
  const kept = shapes.map((s) => {
    const to = compose(base.m, inverse(s.refs[0].m));
    return { part: s.part, refs: s.refs.map((r) => ({ ...r, m: compose(to, r.m) })) };
  });
  const movement = movementOf(kept);
  if (!movement) return null;
  const placed = shapes.map((s) => moved(s.refs[0].m, base.m));
  return singleJoint({ ...movement, shapes: movement.shapes.map((p, k) => (placed[k] ? null : p)) });
}

/**
 * Several joints from shapes that are every combination of their places:
 * the pieces that move as a whole, grouped by which shapes have them where
 * (each group a joint), and each joint's movement read from the shapes in
 * which the others are as in the first shape.
 */
function gridOf(shapes: readonly ShapePieces[]): Mechanism | null {
  const n = shapes.length;
  const first = shapes[0].refs;
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  // Each piece that moves as a whole: which of the places it is in each shape has (0, 1, …: as it first comes).
  const groups = new Map<string, number[]>(); // the places, as a key -> its pieces
  const springs: GridSpring[] = [];
  for (let i = 0; i < first.length; i++) {
    const files = shapes.map((s) => s.refs[i].file);
    const poses = shapes.map((s) => s.refs[i].m.slice());
    if (!files.every((f) => same(f, files[0]))) {
      springs.push({ index: i, poses, files });
      continue;
    }
    const places: Mat[] = [];
    const at = poses.map((m) => {
      const k = places.findIndex((p) => !moved(p, m));
      if (k >= 0) return k;
      places.push(m);
      return places.length - 1;
    });
    if (places.length < 2) continue;
    const key = at.join(",");
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  if (groups.size < 2) return null;
  // Every combination, once: as many shapes as the joints' places multiplied.
  const keys = [...groups.keys()];
  const placesOf = keys.map((k) => k.split(",").map(Number));
  const counts = placesOf.map((p) => Math.max(...p) + 1);
  if (counts.reduce((a, b) => a * b, 1) !== n) return null;
  if (new Set(shapes.map((_, s) => placesOf.map((p) => p[s]).join(","))).size !== n) return null;
  // Each joint from the shapes where the others are as in the first.
  const joints: Joint[] = [];
  const valueAt: number[][] = []; // joint -> its value at each of its places
  for (let g = 0; g < keys.length; g++) {
    const along = shapes.map((_, s) => s).filter((s) => placesOf.every((p, h) => h === g || p[s] === p[0]));
    const sub = along.map((s) => shapes[s]);
    const movement = movementOf(sub);
    if (!movement) return null;
    const own = new Set(groups.get(keys[g]));
    // Its own pieces only (the springs follow every joint: see posedMechanism); none of its places a library part on its own.
    joints.push({
      name: `Joint ${g + 1}`,
      movement: { ...movement, shapes: movement.shapes.map(() => null), moving: movement.moving.filter((p) => own.has(p.index)) },
    });
    const values: number[] = [];
    along.forEach((s, k) => (values[placesOf[g][s]] = movement.values[k]));
    valueAt.push(values);
  }
  // Named by what each does (a turn, a slide), numbered only when two do the same.
  const kinds = joints.map((j) => (j.movement.unit === "deg" ? "Turn" : "Slide"));
  joints.forEach((j, g) => {
    if (kinds.filter((k) => k === kinds[g]).length === 1) j.name = kinds[g];
    else j.name = `${kinds[g]} ${kinds.slice(0, g + 1).filter((k) => k === kinds[g]).length}`;
  });
  const grid = shapes.map((_, s) => placesOf.map((p, g) => valueAt[g][p[s]]));
  return {
    part: shapes[0].part,
    refs: first.map((r) => ({ file: r.file, color: r.color, m: r.m.slice() })),
    joints,
    shapes: shapes.map((s, k) => ({ part: s.part, values: grid[k] })),
    springs,
    grid,
  };
}

/** Each joint's value kept within its range (a missing one: the first shape's, 0). */
export function clampValues(mechanism: Mechanism, values: readonly number[]): number[] {
  return mechanism.joints.map(({ movement: m }, j) => Math.max(m.min, Math.min(m.max, values[j] ?? 0)));
}

/**
 * The part's pieces with each joint at its value (kept within its range):
 * each joint's pieces posed by it (joints.ts posed), and each grid spring
 * the first shape's drawing stretched between its ends as the shapes nearest
 * the values have them, weighted by how near (without `extent`, the nearest
 * shape's drawing).
 */
export function posedMechanism(
  mechanism: Mechanism,
  values: readonly number[],
  extent?: YExtent,
): { file: string; color: number; m: Mat }[] {
  const v = clampValues(mechanism, values);
  if (mechanism.pose) return mechanism.pose(v);
  const out = mechanism.refs.map((r) => ({ ...r, m: r.m.slice() }));
  mechanism.joints.forEach(({ movement }, j) => {
    const p = posed(movement, v[j], extent);
    for (const piece of movement.moving) out[piece.index] = p[piece.index];
  });
  if (mechanism.springs.length === 0) return out;
  // Each grid shape's weight: for each joint, its share between the two of its values either side.
  const weights = mechanism.grid.map((at) =>
    at.reduce((w, x, j) => {
      const { lo, hi, share } = bracket(mechanism.joints[j].movement.values, v[j]);
      return w * (lo === hi ? (x === lo ? 1 : 0) : x === lo ? 1 - share : x === hi ? share : 0);
    }, 1),
  );
  const order = weights.map((w, s) => [w, s] as const).sort((a, b) => b[0] - a[0]);
  const [best, next] = [order[0], order[1]];
  for (const spring of mechanism.springs) {
    // Its frame between the two nearest shapes'; its ends where all of them have them, weighted.
    const share = next && best[0] + next[0] > 0 ? next[0] / (best[0] + next[0]) : 0;
    const where = next ? between(spring.poses[best[1]], spring.poses[next[1]], share) : spring.poses[best[1]];
    const at = weights.flatMap((w, s) => (w > 0 ? [{ m: spring.poses[s], file: spring.files[s], weight: w }] : []));
    const m = stretched(spring.files[0], where, at, extent);
    out[spring.index] = { ...out[spring.index], file: m ? spring.files[0] : spring.files[best[1]], m: m ?? spring.poses[best[1]] };
  }
  return out;
}

/** The two of `values` either side of `v` (sorted), and how far `v` is from the lower to the higher. */
function bracket(values: readonly number[], v: number): { lo: number; hi: number; share: number } {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  for (let k = 0; k + 1 < sorted.length; k++)
    if (v >= sorted[k] && v <= sorted[k + 1]) {
      const [lo, hi] = [sorted[k], sorted[k + 1]];
      return { lo, hi, share: hi === lo ? 0 : (v - lo) / (hi - lo) };
    }
  const end = v < sorted[0] ? sorted[0] : sorted[sorted.length - 1];
  return { lo: end, hi: end, share: 0 };
}

/** The library shape whose values `values` are (each within half a hundredth), if any: the part as the library has it. */
export function shapeAtValues(mechanism: Mechanism, values: readonly number[]): string | null {
  return mechanism.shapes.find((s) => s.values.every((x, j) => Math.abs(x - (values[j] ?? 0)) < 0.005))?.part ?? null;
}

/** A library shape's values (by part name), or null if it isn't one of the mechanism's. */
export function valuesOfShape(mechanism: Mechanism, part: string): number[] | null {
  return mechanism.shapes.find((s) => s.part.toLowerCase() === part.toLowerCase())?.values.slice() ?? null;
}
