// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { DocLine, RawLine } from "./Document";

/**
 * Building steps, read from a file's lines. A `0 STEP` (or `0 ROTSTEP`) line
 * ends a step, so a file's steps are the runs of lines between them. A file
 * that ends with `0 STEP` (as most do) has no empty step after it; one that
 * ends with two has an empty last step. Steps are numbered from 1.
 *
 * The functions that change steps return new line lists: the lines they
 * keep are the same objects, so an operation can rearrange them by identity
 * (see ReorderLines in history.ts).
 */

const STEP = /^0\s+(STEP|ROTSTEP)\b/i;

export const isStepLine = (l: DocLine): boolean => l.kind === "raw" && STEP.test(l.text.trim());

const stepLine = (): RawLine => ({ kind: "raw", text: "0 STEP" });

/** Indices of the lines that end steps. */
function terminators(lines: readonly DocLine[]): number[] {
  const out: number[] = [];
  lines.forEach((l, i) => isStepLine(l) && out.push(i));
  return out;
}

export interface Steps {
  /** How many steps (at least 1). */
  count: number;
  /** The step of each reference, by id. */
  stepOf: Map<number, number>;
}

export function stepsOf(lines: readonly DocLine[]): Steps {
  const stepOf = new Map<number, number>();
  let step = 1;
  let lastHasRefs = false;
  for (const l of lines) {
    if (l.kind === "ref") {
      stepOf.set(l.id, step);
      lastHasRefs = true;
    } else if (isStepLine(l)) {
      step++;
      lastHasRefs = false;
    }
  }
  // The run after the last STEP line is a step only if it has parts.
  const count = step > 1 && !lastHasRefs ? step - 1 : step;
  return { count, stepOf };
}

/** Where a line added to step `n` goes: before the STEP line that ends it, or at the end of the file. */
export function stepEnd(lines: readonly DocLine[], n: number): number {
  const t = terminators(lines);
  return n <= t.length ? t[n - 1] : lines.length;
}

/** Where step `n` starts. Step 1 starts at its first part (or STEP line), after the header's comments. */
function stepStart(lines: readonly DocLine[], n: number): number {
  if (n > 1) return terminators(lines)[n - 2] + 1;
  const first = lines.findIndex((l) => l.kind === "ref" || isStepLine(l));
  return first === -1 ? lines.length : first;
}

const inserted = (lines: readonly DocLine[], at: number, ...add: DocLine[]) => [...lines.slice(0, at), ...add, ...lines.slice(at)];

/** A new, empty step after step `n` (it becomes step n + 1). */
export function withStepAfter(lines: readonly DocLine[], n: number): DocLine[] {
  const t = terminators(lines);
  // Step n already ends with a STEP line: another after it makes an empty step.
  if (n <= t.length) return inserted(lines, t[n - 1] + 1, stepLine());
  // The last step runs to the end of the file: end it, and end an empty one after it.
  return inserted(lines, lines.length, stepLine(), stepLine());
}

/** A new, empty step before step `n` (it becomes step n; step n becomes n + 1). */
export function withStepBefore(lines: readonly DocLine[], n: number): DocLine[] {
  return inserted(lines, stepStart(lines, n), stepLine());
}

/** Removes step `n`, its parts joining the step before it (step 1's join step 2). Unchanged if there is one step. */
export function withoutStep(lines: readonly DocLine[], n: number): DocLine[] {
  if (stepsOf(lines).count < 2) return lines.slice();
  const t = terminators(lines);
  const drop = t[Math.max(n - 2, 0)];
  return lines.filter((_, i) => i !== drop);
}

/** Moves references (by id) to the end of other steps, keeping their order. */
export function withRefsInSteps(lines: readonly DocLine[], moves: ReadonlyMap<number, number>): DocLine[] {
  const moving = lines.filter((l) => l.kind === "ref" && moves.has(l.id));
  let out = lines.filter((l) => l.kind !== "ref" || !moves.has(l.id));
  const byStep = new Map<number, DocLine[]>();
  for (const l of moving) {
    const step = moves.get((l as { id: number }).id)!;
    byStep.set(step, [...(byStep.get(step) ?? []), l]);
  }
  // Later steps first, so the places of earlier ones don't shift.
  for (const step of [...byStep.keys()].sort((a, b) => b - a)) out = inserted(out, stepEnd(out, step), ...byStep.get(step)!);
  return out;
}

/**
 * Moves references (by id), all in one step, to the top or the bottom of
 * that step, keeping their order. Unchanged (a copy) if they aren't all in
 * one step. The STEP lines stay where they are, so the step keeps its place
 * even when every part in it moves.
 */
export function withRefsAtStepEdge(lines: readonly DocLine[], ids: ReadonlySet<number>, edge: "top" | "bottom"): DocLine[] {
  const { stepOf } = stepsOf(lines);
  const steps = new Set([...ids].map((id) => stepOf.get(id)));
  const step = steps.size === 1 ? [...steps][0] : undefined;
  if (step === undefined) return lines.slice();
  const isMoving = (l: DocLine) => l.kind === "ref" && ids.has(l.id);
  const moving = lines.filter(isMoving);
  const out = lines.filter((l) => !isMoving(l));
  return inserted(out, edge === "top" ? stepStart(out, step) : stepEnd(out, step), ...moving);
}

/** Where moved references go: before or after a reference, or at the start of a step. */
export type RefTarget = { before: number } | { after: number } | { stepStart: number };

/**
 * Moves references (by id) together, in their order, to a place in the file.
 * Unchanged (a copy) if the place is one of the moving references, or is
 * gone.
 */
export function withRefsMovedTo(lines: readonly DocLine[], ids: ReadonlySet<number>, target: RefTarget): DocLine[] {
  const isMoving = (l: DocLine) => l.kind === "ref" && ids.has(l.id);
  const moving = lines.filter(isMoving);
  const out = lines.filter((l) => !isMoving(l));
  let at: number;
  if ("stepStart" in target) at = stepStart(out, Math.max(1, Math.min(target.stepStart, stepsOf(out).count)));
  else {
    const id = "before" in target ? target.before : target.after;
    const i = out.findIndex((l) => l.kind === "ref" && l.id === id);
    if (i === -1) return lines.slice();
    at = "before" in target ? i : i + 1;
  }
  return inserted(out, at, ...moving);
}
