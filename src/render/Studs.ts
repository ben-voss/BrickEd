// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { Box3, Matrix4 } from "three";
import type { PartGeometryData } from "@core/types";
import { PartBatch, type BatchContext, type Placement } from "./PartBatch";

/** Where one part's studs of one kind sit in that kind's placement list. */
interface Segment {
  part: PartBatch;
  /** first stud placement of this part */
  start: number;
  /** studs of this kind on one copy of the part */
  perCopy: number;
  /** their part-space transforms and colour keys */
  local: Matrix4[];
  keys: number[];
}

/**
 * Studs drawn as instances of their own (see INSTANCED_STUDS in the worker).
 *
 * Every stud primitive (stud.dat, stud4.dat, ...) is ONE PartBatch whose
 * "placements" are all studs of that kind on all parts: part placement
 * matrix x the stud's part-space matrix, in the part's colour unless the
 * stud has a fixed one. So the stud geometry, including the heavy logo
 * version, is stored once however many parts and copies use it, and each
 * stud gets its own LOD (logo close up, 8 segments further away, gone in
 * the distance) through the usual PartBatch machinery.
 *
 * Placements are kept grouped by part (segments), so an edit to one part
 * only recomputes that part's studs.
 */
export class Studs {
  readonly batches: PartBatch[] = [];
  private readonly segments: Segment[][] = [];

  /**
   * `spare`: room for this many more studs of each kind, as a fraction of
   * those there are (see sync).
   */
  constructor(kinds: PartGeometryData[], parts: PartBatch[], ctx: BatchContext, spare = 0) {
    kinds.forEach((kind, k) => {
      const placements: Placement[] = [];
      const segments: Segment[] = [];
      for (const part of parts) {
        const s = part.data.studs;
        const local: Matrix4[] = [];
        const keys: number[] = [];
        for (let i = 0; i < s.kind.length; i++) {
          if (s.kind[i] !== k) continue;
          local.push(new Matrix4().fromArray(s.matrix, i * 16));
          keys.push(s.color[i]);
        }
        if (local.length === 0) continue;
        const seg: Segment = { part, start: placements.length, perCopy: local.length, local, keys };
        for (const p of studsOf(seg)) placements.push(p); // (no spread: can be 100k+)
        segments.push(seg);
      }
      this.segments.push(segments);
      const room = spare > 0 ? Math.ceil(placements.length * (1 + spare)) + 64 : 0;
      const batch = new PartBatch(kind, placements, ctx, undefined, room, false);
      batch.group.name = `studs:${kind.name}`;
      this.batches.push(batch);
    });
  }

  /**
   * Recomputes the studs of `part` after its placements changed (moved,
   * deleted, added). False, changing nothing, if a kind's batch can't hold
   * them (copies added): the caller makes new Studs.
   */
  sync(part: PartBatch): boolean {
    const plans: { k: number; at: number; next: Placement[]; delta: number }[] = [];
    for (let k = 0; k < this.batches.length; k++) {
      const batch = this.batches[k];
      const segments = this.segments[k];
      const at = segments.findIndex((s) => s.part === part);
      if (at < 0) continue;
      const seg = segments[at];
      const oldCount = segments[at + 1] ? segments[at + 1].start - seg.start : batch.placements.length - seg.start;
      const fresh = studsOf(seg);
      const list = batch.placements;
      const next = list.slice(0, seg.start);
      for (const p of fresh) next.push(p); // (no spread: can be 100k+)
      for (let i = seg.start + oldCount; i < list.length; i++) next.push(list[i]);
      if (!batch.canHold(next)) return false;
      plans.push({ k, at, next, delta: fresh.length - oldCount });
    }
    for (const { k, at, next, delta } of plans) {
      // Replace the placements in place (PartBatch keeps this array).
      const batch = this.batches[k];
      batch.placements.length = 0;
      for (const p of next) batch.placements.push(p);
      const segments = this.segments[k];
      for (let i = at + 1; i < segments.length; i++) segments[i].start += delta;
      batch.rebuild();
    }
    return true;
  }

  /** The part placement a stud belongs to, for picking. */
  parentOf(batch: PartBatch, studIndex: number): { batch: PartBatch; index: number } | null {
    const k = this.batches.indexOf(batch);
    if (k < 0) return null;
    const segments = this.segments[k];
    for (let i = segments.length - 1; i >= 0; i--) {
      const s = segments[i];
      if (studIndex >= s.start) return { batch: s.part, index: Math.floor((studIndex - s.start) / s.perCopy) };
    }
    return null;
  }

  /** Copies drawn at each detail level code (logo, full, 8-segment, none). */
  lodCounts(out: number[]) {
    for (const b of this.batches) b.lodCounts(out);
  }

  dispose() {
    for (const b of this.batches) b.dispose();
  }
}

function studsOf(seg: Segment): Placement[] {
  const out: Placement[] = [];
  for (const p of seg.part.placements) {
    seg.local.forEach((m, j) => {
      const key = seg.keys[j];
      out.push({
        matrix: new Matrix4().multiplyMatrices(p.matrix, m),
        color: key < 0 ? p.color : key,
        seed: p.seed,
        parent: { matrix: p.matrix, sphere: seg.part.sphere },
        owner: p.key,
      });
    });
  }
  return out;
}

/**
 * Part-space bounds of a part's studs, so a part's box (culling, selection
 * box, LOD distance) still covers its studs.
 */
export function studBounds(part: PartGeometryData, kindBoxes: Box3[]): Box3 {
  const box = new Box3();
  const m = new Matrix4();
  const b = new Box3();
  const s = part.studs;
  for (let i = 0; i < s.kind.length; i++) {
    m.fromArray(s.matrix, i * 16);
    box.union(b.copy(kindBoxes[s.kind[i]]).applyMatrix4(m));
  }
  return box;
}
