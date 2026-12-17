// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { isEmbeddedPart, type LdrDocument, type ModelFile, type PartRef } from "./Document";
import { normaliseName } from "../ldraw/parse";
import { stepsOf } from "./steps";

/**
 * The building steps of a whole document, in the order they are built, as
 * in building instructions (LPub, Studio): each file's steps in turn, with a
 * submodel's own steps built just before the step that first places it.
 * Each submodel is built once, in its first copy (depth first from the main
 * model); later copies arrive whole.
 *
 * Steps are numbered from 1 across the whole document ("global" steps);
 * each is one step of one file ("local" steps, see steps.ts).
 */

export interface BuildStep {
  /** The file's key. */
  file: string;
  /** Its step in that file, from 1. */
  step: number;
}

export interface BuildOrder {
  steps: BuildStep[];
  /**
   * Each step's number in dot notation (index k - 1): the main model's steps
   * are 1, 2, 3…; a submodel's are numbered under the step that places it
   * (1.1, 1.2…), and so on down (1.2.1).
   */
  nested: string[];
  /** Per file in the order: the global number of each of its steps (index local - 1). */
  ofFile: Map<string, number[]>;
  /** Per submodel built: the references (ids) from the main model to its first copy ([] for the main model). */
  buildPath: Map<string, number[]>;
  /** Per reference (id): the global step that adds it to its file. */
  addedAt: Map<number, number>;
  /**
   * Per reference (id): the global step from which it is drawn. Its added
   * step, except for a submodel's first copy, drawn from the first step of
   * its build (its own, or of a submodel built inside it), so it can be seen
   * being built in place.
   */
  shownFrom: Map<number, number>;
}

const MAX_DEPTH = 32;

export function buildOrder(doc: LdrDocument): BuildOrder {
  const files = new Map(doc.files.map((f) => [f.key, f]));
  const main = doc.files[0];
  const order: BuildOrder = { steps: [], nested: [], ofFile: new Map(), buildPath: new Map(), addedAt: new Map(), shownFrom: new Map() };
  const builders = new Map<number, string>(); // reference id -> the submodel it builds
  const starts = new Map<string, number>(); // submodel -> the first global step of its build
  const visited = new Set<string>();

  const submodelOf = (r: PartRef): ModelFile | null => {
    const f = files.get(normaliseName(r.file));
    return f && f !== main && !isEmbeddedPart(f) ? f : null;
  };

  const visit = (file: ModelFile, path: number[], prefix: string) => {
    visited.add(file.key);
    order.buildPath.set(file.key, path);
    starts.set(file.key, order.steps.length + 1);
    const { count, stepOf } = stepsOf(file.lines);
    const byStep: PartRef[][] = Array.from({ length: count }, () => []);
    for (const l of file.lines) if (l.kind === "ref") byStep[Math.min(stepOf.get(l.id) ?? 1, count) - 1].push(l);
    const numbers: number[] = [];
    byStep.forEach((refs, i) => {
      for (const r of refs) {
        const sub = submodelOf(r);
        if (!sub || visited.has(sub.key) || path.length >= MAX_DEPTH) continue;
        builders.set(r.id, sub.key);
        visit(sub, [...path, r.id], `${prefix}${i + 1}.`);
      }
      order.steps.push({ file: file.key, step: i + 1 });
      order.nested.push(`${prefix}${i + 1}`);
      numbers.push(order.steps.length);
    });
    order.ofFile.set(file.key, numbers);
    byStep.forEach((refs, i) => {
      for (const r of refs) order.addedAt.set(r.id, numbers[i]);
    });
  };
  visit(main, [], "");

  for (const [id, added] of order.addedAt) {
    const sub = builders.get(id);
    order.shownFrom.set(id, sub ? starts.get(sub)! : added);
  }
  return order;
}

/** A copy (by key path of reference ids, "12/40/41") is drawn at global step `k`: every reference on its path is. */
export function shownAt(order: BuildOrder, key: string, k: number): boolean {
  for (const id of key.split("/")) if ((order.shownFrom.get(Number(id)) ?? 1) > k) return false;
  return true;
}

/** A copy is added at global step `k`: some reference on its path is (a part, or the submodel copy it is in). */
export function addedIn(order: BuildOrder, key: string, k: number): boolean {
  for (const id of key.split("/")) if (order.addedAt.get(Number(id)) === k) return true;
  return false;
}

/** The global number of a file's local step (clamped to its steps), or null if the file isn't built. */
export function globalStep(order: BuildOrder, file: string, step: number): number | null {
  const n = order.ofFile.get(file);
  return n ? n[Math.max(1, Math.min(step, n.length)) - 1] : null;
}
