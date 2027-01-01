// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { mainFile, refsOf, type LdrDocument, type Mat, type ModelFile, type PartRef } from "./Document";
import { normaliseName } from "../ldraw/parse";
import { submodelFiles, usesOf } from "./submodels";

/**
 * Straightening rotations: a submodel placed at an angle whose parts are
 * turned the other way inside it, so that they come out square in the
 * model. Studio writes models like that: a submodel placed turned 45°
 * about X, every part in it turned back 45°. Nothing is tilted, but each
 * part's rotation reads as -45° in its submodel, and a part added there
 * has to be turned -45° too, to sit square.
 *
 * Moving the turn out of every placement of the submodel and into its
 * contents changes nothing in the model, and leaves the placements and most
 * parts square (turned only by quarter turns). A submodel is straightened
 * only where every placement comes out square and more of its parts do than
 * are now: one meant to be at an angle (a flap on a hinge, its parts square
 * in it) stays as it is, and parts that really are tilted in the model keep
 * their tilt, now in their rotation. Submodels are taken from the main model
 * down, so one inside a straightened submodel is placed as straightened
 * when its own turn is looked at.
 */

/** What straightening a document changes: the new matrix of each reference, by id, and the submodels straightened. */
export interface Straightening {
  changes: Map<number, Mat>;
  files: string[];
}

/** How far from 0 or ±1 an entry of a square rotation may be (Studio writes 6 decimals). */
const SQUARE = 1e-3;
/** How far from a whole LDU a position that comes out straightened may be, and be put on it. */
const WHOLE = 0.01;

type Rot = number[]; // 3x3 row-major, the first 9 numbers of a Mat

const rot = (m: Mat): Rot => m.slice(0, 9);
const mul = (a: Rot, b: Rot): Rot =>
  [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j]));
const transpose = (a: Rot): Rot => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
const apply = (a: Rot, p: number[]) => [0, 1, 2].map((i) => a[3 * i] * p[0] + a[3 * i + 1] * p[1] + a[3 * i + 2] * p[2]);

/** Whether a 3x3 is square: every entry 0 or ±1 (within SQUARE). */
const isSquare = (a: Rot) => a.every((v) => Math.abs(v) < SQUARE || Math.abs(Math.abs(v) - 1) < SQUARE);

/** Whether a 3x3 is a rotation: no scaling, no mirror. */
function isRotation(a: Rot): boolean {
  const i = mul(a, transpose(a));
  const det = a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]);
  return Math.abs(det - 1) < SQUARE && i.every((v, k) => Math.abs(v - (k % 4 === 0 ? 1 : 0)) < SQUARE);
}

/** A square 3x3 with its entries made exactly 0 or ±1. */
const exact = (a: Rot) => a.map((v) => (Math.abs(v) < SQUARE ? 0 : Math.sign(v)));
/** A position, on the whole LDU where it is that close to one (straightened, 0.707107s multiplied out leave dust). */
const tidy = (v: number) => (Math.abs(v - Math.round(v)) < WHOLE ? Math.round(v) : Math.round(v * 1e6) / 1e6);

/**
 * Lines that are placed in a submodel's space without being references, and so would have to turn with
 * its parts: geometry (types 2 to 5), texture maps and step rotations. A submodel with any is left alone.
 */
const PLACED = /^\s*([2-5]\s|0\s+!TEXMAP\b|0\s+ROTSTEP\b)/i;
const hasPlacedLines = (file: ModelFile) => file.lines.some((l) => l.kind === "raw" && PLACED.test(l.text));

/** The submodels in order from the main model down: every file that places one comes before it. */
function topDown(doc: LdrDocument, subs: ModelFile[]): ModelFile[] {
  const byKey = new Map(subs.map((f) => [f.key, f]));
  const parents = new Map(subs.map((f) => [f.key, new Set<string>()]));
  for (const file of [mainFile(doc), ...subs])
    for (const ref of refsOf(file)) {
      const key = normaliseName(ref.file);
      if (key !== file.key) parents.get(key)?.add(file.key);
    }
  const out: ModelFile[] = [];
  const done = new Set<string>([mainFile(doc).key]);
  let next = subs.filter((f) => [...parents.get(f.key)!].every((p) => done.has(p) || !byKey.has(p)));
  while (next.length) {
    for (const f of next) {
      out.push(f);
      done.add(f.key);
    }
    next = subs.filter((f) => !done.has(f.key) && [...parents.get(f.key)!].every((p) => done.has(p) || !byKey.has(p)));
  }
  return out; // a submodel inside itself (a loop) is never reached, and left alone
}

/** What straightening `doc` would change (see above); none where nothing can be straightened. */
export function straightening(doc: LdrDocument): Straightening {
  const changes = new Map<number, Mat>();
  const files: string[] = [];
  const current = (ref: PartRef) => changes.get(ref.id) ?? ref.m;

  for (const file of topDown(doc, submodelFiles(doc))) {
    const uses = usesOf(doc, file.key).map((u) => u.ref);
    if (!uses.length || hasPlacedLines(file)) continue;
    const placements = uses.map((u) => rot(current(u)));
    if (placements.every(isSquare)) continue;
    // The turn to move: the first placement's. Every placement less it must be square, and more parts with it than now.
    const turn = placements[0];
    if (!isRotation(turn)) continue;
    const back = transpose(turn);
    if (!placements.every((p) => isSquare(mul(p, back)))) continue;
    const inside = refsOf(file);
    const squareNow = inside.filter((r) => isSquare(rot(current(r)))).length;
    const squareAfter = inside.filter((r) => isSquare(mul(turn, rot(current(r))))).length;
    if (squareAfter <= squareNow) continue;

    uses.forEach((u, i) => changes.set(u.id, [...exact(mul(placements[i], back)), ...current(u).slice(9)]));
    for (const r of inside) {
      const m = current(r);
      const turned = mul(turn, rot(m));
      changes.set(r.id, [...(isSquare(turned) ? exact(turned) : turned), ...apply(turn, m.slice(9)).map(tidy)]);
    }
    files.push(file.name);
  }
  return { changes, files };
}
