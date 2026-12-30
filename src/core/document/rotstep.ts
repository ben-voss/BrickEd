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

// ---- Editing a step's ROTSTEP ------------------------------------------------------

/** How a ROTSTEP line turns from: the front (ABS), the default view (REL), or the turn before (ADD). */
export type RotstepMode = "ABS" | "REL" | "ADD";

/** A ROTSTEP's angles (degrees, about X then Y then Z) and how it turns. */
export interface Rotstep {
  x: number;
  y: number;
  z: number;
  mode: RotstepMode;
}

/**
 * What a step's own ending line says about its view: a turn, `"end"` (back
 * to the plain view: `0 ROTSTEP END`), or null (a plain STEP line, or none:
 * seen as the step before it is).
 */
export type StepView = Rotstep | "end" | null;

/** What one line says (see StepView); null for a plain STEP, or a ROTSTEP that can't be read. */
export function readRotstep(text: string): StepView {
  const m = ROTSTEP.exec(text.trim());
  if (!m) return null;
  const w = m[1].trim().split(/\s+/).filter(Boolean);
  if (w[0]?.toUpperCase() === "END") return "end";
  const [x, y, z] = w.slice(0, 3).map(Number);
  if (w.length < 3 || ![x, y, z].every(Number.isFinite)) return null;
  const word = (w[3] ?? "REL").toUpperCase();
  const mode: RotstepMode = word === "ABS" || word === "ADD" ? word : "REL";
  return { x, y, z, mode };
}

/** A number as a ROTSTEP writes it: up to two decimals, no -0. */
const angle = (v: number) => String(Math.round(v * 100) / 100 + 0);

/** The line that ends a step seen so. */
export function rotstepLine(view: StepView): string {
  if (view === null) return "0 STEP";
  if (view === "end") return "0 ROTSTEP END";
  return `0 ROTSTEP ${angle(view.x)} ${angle(view.y)} ${angle(view.z)} ${view.mode}`;
}

/** The view step `n` (from 1) of a file sets with its own ending line. */
export function stepViewOf(lines: readonly DocLine[], n: number): StepView {
  const ends = lines.filter(isStepLine);
  const end = ends[n - 1];
  return end && end.kind === "raw" ? readRotstep(end.text) : null;
}

/**
 * The file's lines with step `n` ending so: its STEP (or ROTSTEP) line
 * rewritten, or, for a last step with none, one added at the end. Other
 * lines are the same objects. Unchanged (a copy) if it already ends so.
 */
export function withStepView(lines: readonly DocLine[], n: number, view: StepView): DocLine[] {
  const ends: number[] = [];
  lines.forEach((l, i) => isStepLine(l) && ends.push(i));
  const text = rotstepLine(view);
  const at = ends[n - 1];
  if (at === undefined) return view === null ? lines.slice() : [...lines, { kind: "raw", text }];
  const old = lines[at];
  if (old.kind === "raw" && old.text.trim() === text) return lines.slice();
  const out = lines.slice();
  out[at] = { kind: "raw", text };
  return out;
}

/** The angles (degrees, as a ROTSTEP gives them: about X, then Y, then Z) of a turn matrix (see rotation). */
export function anglesOf(m: readonly number[]): [number, number, number] {
  const deg = 180 / Math.PI;
  const sy = Math.max(-1, Math.min(1, m[2]));
  const y = Math.asin(sy);
  // Turned a quarter about Y: X and Z turn about the same axis, so Z is taken as 0.
  if (Math.abs(sy) > 0.9999999) return [Math.atan2(m[7], m[4]) * deg + 0, y * deg + 0, 0];
  return [Math.atan2(-m[5], m[8]) * deg + 0, y * deg + 0, Math.atan2(-m[1], m[0]) * deg + 0];
}

/**
 * The turn (an ABS ROTSTEP's matrix) that shows the model as a camera sees
 * it, looking from `back` (the way to the camera) with `up` up, both in
 * LDraw space: the front view, from -Z with -Y up, turned to look so.
 */
export function absoluteTurn(back: readonly number[], up: readonly number[]): number[] {
  const norm = (v: number[]) => {
    const l = Math.hypot(...v) || 1;
    return v.map((c) => c / l);
  };
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const b = norm([...back]);
  // Up across the line of sight.
  const d = dot([...up], b);
  const u = norm(up.map((c, i) => c - d * b[i]));
  const r = [u[1] * b[2] - u[2] * b[1], u[2] * b[0] - u[0] * b[2], u[0] * b[1] - u[1] * b[0]];
  // The camera turned the other way about the model (Rᵀ) takes the front's back (0, 0, -1) to `back` and its up (0, -1, 0) to `up`.
  return [...r, ...u.map((c) => -c), ...b.map((c) => -c)];
}
