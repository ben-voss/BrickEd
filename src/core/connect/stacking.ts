// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Studs as joints: what is stacked on some parts. A part stands on another
 * when one of the sockets under it (see core/ldraw/studSnap.ts: a lattice
 * over its underside, a guess from its shape) is on one of the other's
 * studs, the two facing the same way up. What stands on it is stacked on it
 * too, and so on up; a part joined to one of them another way (a minifig's
 * legs on a plate: the whole figure, see graph.ts's assembly) comes with it.
 *
 * Studs are LDraw transforms (origin at the stud's base, -Y along the stud),
 * everything in one space.
 */

import type { Mat } from "../document/Document";
import { STUD } from "../ldraw/studSnap";

export type Vec3 = [number, number, number];

/** A part (or one of the pieces a part is drawn with: several may share an id), placed. */
export interface Stackable {
  id: number;
  /** Its studs, placed. */
  studs: readonly Mat[];
  /** Where studs go in under it, placed; up: its -Y. */
  sockets: readonly Vec3[];
  up: Vec3;
}

/** How near (LDU) a socket must be to a stud to be on it. */
const NEAR = 0.5;
/** How nearly the two must face the same way (cosine). */
const SAME_WAY = 0.99;

/** The sockets of `items` in cells of a stud's size, keyed by cell. */
const cell = (p: readonly number[]) => p.map((v) => Math.round(v / STUD)).join(",");

/**
 * What is stacked on the parts `ids` (by the parts' ids, those not among
 * them): standing on their studs, or on the studs of what stands on them,
 * and what `joined` says comes with any of those.
 */
export function stackedOn(
  items: readonly Stackable[],
  ids: ReadonlySet<number>,
  joined: (id: number) => Iterable<number> = () => [],
): Set<number> {
  const taken = new Set(ids);
  const out = new Set<number>();
  const byId = new Map<number, Stackable[]>();
  for (const it of items) byId.set(it.id, [...(byId.get(it.id) ?? []), it]);
  // Every socket of the rest, by cell.
  const cells = new Map<string, { item: Stackable; at: Vec3 }[]>();
  for (const item of items) {
    if (taken.has(item.id)) continue;
    for (const at of item.sockets) {
      const k = cell(at);
      const list = cells.get(k);
      if (list) list.push({ item, at });
      else cells.set(k, [{ item, at }]);
    }
  }
  const studs: Mat[] = items.filter((it) => taken.has(it.id)).flatMap((it) => it.studs);
  const take = (id: number) => {
    if (taken.has(id)) return;
    taken.add(id);
    out.add(id);
    for (const it of byId.get(id) ?? []) studs.push(...it.studs);
    for (const other of joined(id)) take(other);
  };
  while (studs.length > 0) {
    const s = studs.pop()!;
    const len = Math.hypot(s[1], s[4], s[7]) || 1;
    const up = [-s[1] / len, -s[4] / len, -s[7] / len]; // (-Y: along the stud)
    const at = [s[9], s[10], s[11]];
    const base = at.map((v) => Math.round(v / STUD));
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const c of cells.get(`${base[0] + dx},${base[1] + dy},${base[2] + dz}`) ?? []) {
            if (taken.has(c.item.id)) continue;
            if (Math.hypot(c.at[0] - at[0], c.at[1] - at[1], c.at[2] - at[2]) > NEAR) continue;
            const u = c.item.up;
            const n = Math.hypot(u[0], u[1], u[2]) || 1;
            if ((u[0] * up[0] + u[1] * up[1] + u[2] * up[2]) / n < SAME_WAY) continue;
            take(c.item.id);
          }
  }
  return out;
}

/**
 * Which of `items` hold each other by studs, either way (one standing on
 * the other's studs, the other under it): each part's, by id.
 */
export function studNeighbours(items: readonly Stackable[]): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>();
  const link = (a: number, b: number) => {
    if (a === b) return;
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      const s = out.get(x);
      if (s) s.add(y);
      else out.set(x, new Set([y]));
    }
  };
  const cells = new Map<string, { item: Stackable; at: Vec3 }[]>();
  for (const item of items)
    for (const at of item.sockets) {
      const k = cell(at);
      const list = cells.get(k);
      if (list) list.push({ item, at });
      else cells.set(k, [{ item, at }]);
    }
  for (const item of items)
    for (const s of item.studs) {
      const len = Math.hypot(s[1], s[4], s[7]) || 1;
      const up = [-s[1] / len, -s[4] / len, -s[7] / len];
      const at = [s[9], s[10], s[11]];
      const base = at.map((v) => Math.round(v / STUD));
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++)
            for (const c of cells.get(`${base[0] + dx},${base[1] + dy},${base[2] + dz}`) ?? []) {
              if (c.item.id === item.id) continue;
              if (Math.hypot(c.at[0] - at[0], c.at[1] - at[1], c.at[2] - at[2]) > NEAR) continue;
              const u = c.item.up;
              const n = Math.hypot(u[0], u[1], u[2]) || 1;
              if ((u[0] * up[0] + u[1] * up[1] + u[2] * up[2]) / n < SAME_WAY) continue;
              link(item.id, c.item.id);
            }
    }
  return out;
}
