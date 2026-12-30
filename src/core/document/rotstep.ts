// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { DocLine } from "./Document";
import { isStepLine, stepsOf } from "./steps";

/**
 * Rotation steps (MLCad's `0 ROTSTEP`, as LPub reads it): a step that ends
 * with `0 ROTSTEP x y z [REL|ABS|ADD]` is shown with the model turned by
 * x, y and z degrees (about X, then Y, then Z: the matrix Rx·Ry·Rz, in
 * LDraw space), and so is every step of the file after it, until another
 * ROTSTEP. `0 ROTSTEP END` (ending its step) goes back to the plain view.
 *
 * - REL (or no word): the model turned, seen as the default view sees it.
 * - ABS: the model turned, seen from the front, in place of the default view.
 * - ADD: turned again, from the turn before (or REL, if there wasn't one).
 */

/** How a step is seen: the model turned by `matrix` (3 × 3, row by row, LDraw space), from the default view or (`absolute`) the front. */
export interface StepTurn {
  matrix: number[];
  absolute: boolean;
}

const ROTSTEP = /^0\s+ROTSTEP\b\s*(.*)$/i;

/** The turn of each of a file's steps (index local - 1): null where it is seen as the default view sees it. */
export function stepTurns(lines: readonly DocLine[]): (StepTurn | null)[] {
  const { count } = stepsOf(lines);
  const out: (StepTurn | null)[] = [];
  let turn: StepTurn | null = null;
  for (const l of lines) {
    if (out.length >= count) break;
    if (l.kind !== "raw" || !isStepLine(l)) continue;
    const m = ROTSTEP.exec(l.text.trim());
    if (m) turn = nextTurn(turn, m[1]);
    out.push(turn);
  }
  // The last step, when no STEP line ends it.
  while (out.length < count) out.push(turn);
  return out;
}

/** The turn after a ROTSTEP with these words, from `turn`. An unreadable one changes nothing. */
function nextTurn(turn: StepTurn | null, words: string): StepTurn | null {
  const w = words.trim().split(/\s+/).filter(Boolean);
  if (w[0]?.toUpperCase() === "END") return null;
  const [x, y, z] = w.slice(0, 3).map(Number);
  if (w.length < 3 || ![x, y, z].every(Number.isFinite)) return turn;
  const mode = (w[3] ?? "REL").toUpperCase();
  const r = rotation(x, y, z);
  if (mode === "ABS") return { matrix: r, absolute: true };
  if (mode === "ADD") return turn ? { matrix: multiply(r, turn.matrix), absolute: turn.absolute } : { matrix: r, absolute: false };
  return { matrix: r, absolute: false };
}

/** Rx·Ry·Rz, by degrees, row by row. */
export function rotation(x: number, y: number, z: number): number[] {
  const rad = Math.PI / 180;
  const [cx, sx, cy, sy, cz, sz] = [
    Math.cos(x * rad),
    Math.sin(x * rad),
    Math.cos(y * rad),
    Math.sin(y * rad),
    Math.cos(z * rad),
    Math.sin(z * rad),
  ];
  const rx = [1, 0, 0, 0, cx, -sx, 0, sx, cx];
  const ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  const rz = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  return multiply(multiply(rx, ry), rz);
}

function multiply(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(9);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) out[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return out;
}

/** Whether two steps are seen alike. */
export function sameTurn(a: StepTurn | null, b: StepTurn | null): boolean {
  if (!a || !b) return a === b;
  return a.absolute === b.absolute && a.matrix.every((v, i) => Math.abs(v - b.matrix[i]) < 1e-9);
}
