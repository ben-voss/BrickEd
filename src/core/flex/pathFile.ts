// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Flexible parts in a document: a path subfile (see ldcadPath.ts) made for a
 * library part, and the part a path subfile counts as.
 */

import { findFile, isFlexibleFile, type DocLine, type LdrDocument, type ModelFile } from "../document/Document";
import { normaliseName } from "../ldraw/parse";
import { PathCurve } from "./curve";
import { fitCurve, kindOfPath, lengthMargin, targetLength } from "./autoCurve";
import { CONTENT, capsFor, flexKindOf, lengthFor, skinFor, straightPoints, type FlexFamilyId, type FlexKind } from "./families";
import { regenerate, type GenerateOptions } from "./generate";
import { formatMeta, getParam, parseMeta, readPath, unitParam, type PathMeta, type PathPoint } from "./ldcadPath";

/** A new path subfile named `name` for `kind`, straight, as the library's part is. */
export function newPathFile(kind: FlexKind, name: string, options: GenerateOptions = {}): ModelFile {
  const raw = (text: string) => ({ kind: "raw" as const, text });
  const header: ModelFile = {
    name,
    key: normaliseName(name),
    header: `0 FILE ${name}`,
    lines: [
      raw(`0 ${kind.description}`),
      raw(`0 Name: ${name}`),
      raw("0 Author: BrickEd"),
      raw("0 !KEYWORDS flexible"),
      raw(formatMeta(CONTENT)),
      raw(formatMeta(skinFor(kind))),
      raw(formatMeta(lengthFor(kind))),
    ],
    noFile: null,
  };
  const points = straightPoints(kind);
  const caps = capsFor(kind, points[0].m, points[points.length - 1].m);
  return { ...header, lines: regenerate(header, points, caps, options) };
}

/**
 * The library part a path subfile counts as in a parts list: its
 * PATH_LENGTH entry closest to the path's length (LDCad's rule), or null if
 * it has none (then its generated parts count as they are).
 */
export function countedPart(file: ModelFile): string | null {
  const path = readPath(file);
  if (!path) return null;
  const named = path.lengths.filter((l) => getParam(l, "partName"));
  if (named.length === 0) return null;
  if (named.length === 1) return normaliseName(getParam(named[0], "partName")!);
  const length = new PathCurve(path.points).length;
  let best: PathMeta = named[0];
  let bestGap = Infinity;
  for (const l of named) {
    const gap = Math.abs(unitParam(l, "lenTarget", 0) - length);
    if (gap < bestGap) {
      bestGap = gap;
      best = l;
    }
  }
  return normaliseName(getParam(best, "partName")!);
}

/**
 * The part a reference to `file` shows as (in the model tree, Properties):
 * for a flexible part, the library part it counts as; otherwise `file` itself.
 */
export function shownPart(doc: LdrDocument, file: string): string {
  const f = findFile(doc, file);
  return (f && isFlexibleFile(f) && countedPart(f)) || file;
}

/**
 * A path subfile's lines with its points replaced and the part made again.
 * A path made for a kind BrickEd knows gets the automatic curve (autoCurve.ts);
 * any other (made in LDCad, say) keeps the handle lengths it has.
 */
export function reshape(file: ModelFile, points: readonly PathPoint[], options: GenerateOptions = {}): DocLine[] {
  const path = readPath(file);
  if (!path || !kindOfPath(path)) return regenerate(file, points, undefined, options);
  const target = targetLength(path);
  const fitted = fitCurve(points, target, target === null ? 0 : lengthMargin(path, target));
  return regenerate(file, fitted.points, undefined, options);
}

/** How a flexible part's path stands against the part it is made for. */
export interface FlexStatus {
  kind: FlexKind;
  /** The path's length now, LDU. */
  length: number;
  /** The length it is to be (fixed-length kinds), else null. */
  target: number | null;
  /** Its points are too far apart for that length: the path is as short as it goes, and longer than the part. */
  tooShort: boolean;
}

/** The status of a path subfile made for a kind BrickEd knows; null for others. */
export function flexStatus(file: ModelFile): FlexStatus | null {
  const path = readPath(file);
  const kind = path ? kindOfPath(path) : null;
  if (!path || !kind) return null;
  const length = new PathCurve(path.points).length;
  const target = targetLength(path);
  return { kind, length, target, tooShort: target !== null && length > target + lengthMargin(path, target) + 1e-6 };
}

/** A library part that could be used instead: its file and full description. */
export interface Candidate {
  part: string;
  description: string;
}

/**
 * The shortest part of `family` (fixed length) among `candidates` that is
 * at least `needed` LDU long, or null if none is.
 */
export function shortestReaching(candidates: readonly Candidate[], family: FlexFamilyId, needed: number): Candidate | null {
  let best: { c: Candidate; length: number } | null = null;
  for (const c of candidates) {
    const kind = flexKindOf(c.part, c.description);
    if (!kind || kind.family !== family || kind.freeLength || kind.length < needed) continue;
    if (!best || kind.length < best.length) best = { c, length: kind.length };
  }
  return best?.c ?? null;
}

/**
 * A path subfile made for another part of its family (a longer hose): its
 * PATH_LENGTH and description line say the new part, and the path is fitted
 * to its length again. Null if `kind` isn't of the file's family.
 */
export function withKind(file: ModelFile, kind: FlexKind, options: GenerateOptions = {}): DocLine[] | null {
  const path = readPath(file);
  const old = path ? kindOfPath(path) : null;
  if (!path || !old || old.family !== kind.family) return null;
  const lines: DocLine[] = [];
  let replaced = false;
  for (const line of file.lines) {
    if (line.kind === "raw" && parseMeta(line.text)?.cmd === "PATH_LENGTH") {
      if (!replaced) lines.push({ kind: "raw", text: formatMeta(lengthFor(kind)) });
      replaced = true;
      continue;
    }
    if (line.kind === "raw" && line.text.trim() === `0 ${old.description}`.trim()) {
      lines.push({ kind: "raw", text: `0 ${kind.description}` });
      continue;
    }
    lines.push(line);
  }
  return reshape({ ...file, lines }, path.points, options);
}
