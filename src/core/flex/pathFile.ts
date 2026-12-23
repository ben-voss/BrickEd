// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Flexible parts in a document: a path subfile (see ldcadPath.ts) made for a
 * library part, and the part a path subfile counts as.
 */

import { findFile, isFlexibleFile, isPosedFile, newRefId, type DocLine, type LdrDocument, type ModelFile } from "../document/Document";
import { normaliseName } from "../ldraw/parse";
import type { Mat } from "../document/Document";
import { readPose } from "../move/poseLine";
import { PathCurve, frameMat, positionOf, yAxisOf } from "./curve";
import { fitCurve, kindOfPath, lengthMargin, targetLength } from "./autoCurve";
import { CONTENT, capsFor, flexKindOf, lengthFor, skinFor, straightPoints, type FlexFamilyId, type FlexKind } from "./families";
import { pathCurve, regenerate, type GenerateOptions } from "./generate";
import { beltPoints, keptLength } from "./belt";
import { attachedVias } from "./attach";
import { quickShape } from "./shapes";
import { formatMeta, getParam, parseMeta, readPath, unitParam, withTwist, type FlexPath, type PathMeta, type PathPoint } from "./ldcadPath";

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
      raw(formatMeta(kind.loop ? LOOPED : CONTENT)),
      raw(formatMeta(skinFor(kind))),
      raw(formatMeta(lengthFor(kind))),
    ],
    noFile: null,
  };
  // A belt: its loop round one circle point, no end pieces.
  if (kind.loop) return { ...header, lines: regenerate(header, beltPoints(kind.length), [], options) };
  const points = shapedPoints(kind);
  const caps = capsFor(kind, points[0].m, points[points.length - 1].m);
  return { ...header, lines: regenerate(header, points, caps, options) };
}

/**
 * A new path's points: straight, as the library part runs; a pre-curved
 * part's (FlexKind.shape) laid out as its shape from its first end.
 */
function shapedPoints(kind: FlexKind): PathPoint[] {
  const straight = straightPoints(kind);
  if (!kind.shape) return straight;
  const { name, radius, out, toward } = kind.shape;
  const first = { ...straight[0], m: frameMat(kind.from, out, toward) };
  const shaped = quickShape([first, straight[1]], name, kind.length, radius);
  // (Its handles chosen for its length, as a quick shape's are: see Editor.shapeFlexPart.)
  return typeof shaped === "string" ? straight : fitCurve(shaped, kind.length).points;
}

/** A belt's content line: looped (its last point joins its first). */
const LOOPED: PathMeta = { ...CONTENT, params: CONTENT.params.map(([k, v]) => [k, k === "looped" ? "true" : v]) };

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
  const length = pathCurve(path).length;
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
 * for a flexible part, the library part it counts as; for a posed part, the
 * part it is; otherwise `file` itself.
 */
export function shownPart(doc: LdrDocument, file: string): string {
  const f = findFile(doc, file);
  if (f && isPosedFile(f)) return normaliseName(readPose(f)!.part);
  return (f && isFlexibleFile(f) && countedPart(f)) || file;
}

/**
 * A path subfile's lines with its points replaced and the part made again.
 * A path made for a kind BrickEd knows gets the automatic curve (autoCurve.ts)
 * and a twist (its own, else the roll its points make: see twistOf), which
 * sets the roll of every point but the first; any other (made in LDCad, say)
 * keeps the handle lengths and rolls it has. Tubing cut to length
 * (pneumatic) then counts as the shortest of `candidates` (the library's
 * tubes) that is long enough (see countedTube).
 */
export function reshape(
  file: ModelFile,
  points: readonly PathPoint[],
  options: GenerateOptions = {},
  candidates: readonly Candidate[] = [],
  /** Tubing cut to length: fitted to this length (hung, say) rather than the gentlest curve. */
  length?: number,
): DocLine[] {
  const path = readPath(file);
  const kind = path ? kindOfPath(path) : null;
  if (!path || !kind) return regenerate(file, points, undefined, options);
  // A belt: round its pulleys, kept its length by sliding the one moved (belt.ts); no handles, no twist.
  // (Its pulleys attached to parts stay where they are: another slides.)
  if (kind.loop)
    return regenerate(file, keptLength(path.points, points, targetLength(path) ?? kind.length, attachedVias(file)), undefined, options);
  const target = targetLength(path) ?? length ?? null;
  const fitted = fitCurve(points, target, target === null ? 0 : lengthMargin(path, target));
  const counted = kind.freeLength ? countedTube(candidates, kind, fitted.length) : null;
  const counting = counted ? flexKindOf(counted.part, counted.description) : null;
  const relabelled = counting && counting.part.toLowerCase() !== kind.part.toLowerCase() ? relabel(file, kind, counting) : file;
  const twist = twistOf(path);
  return regenerate(withTwist(relabelled, twist), twistedPoints(fitted.points, twist), undefined, options);
}

/**
 * A path's twist in degrees (see FlexPath.twist): its own, else the roll its
 * points' frames make from start to end (each segment's, added up), so a
 * path given a twist for the first time looks as it did.
 */
export function twistOf(path: FlexPath): number {
  if (path.twist !== null) return path.twist;
  const deg = (new PathCurve(path.points).roll * 180) / Math.PI;
  return Math.round(deg * 1e4) / 1e4;
}

/**
 * The points with the rolls a twist of `deg` degrees gives them (each one's
 * frame as the twisted curve's there), so the file says the same to a
 * program that reads only the points (LDCad: as long as no segment rolls
 * half a turn or more). The first point, and any circle point, is as it was.
 */
export function twistedPoints(points: readonly PathPoint[], deg: number): PathPoint[] {
  if (points.length < 2) return points.slice();
  const curve = new PathCurve(points, (deg * Math.PI) / 180);
  return points.map((p, i) => {
    // A circle point's frame places its circle: not one of the path's.
    if (i === 0 || p.circle) return p;
    const x = curve.sample(curve.pointAt[i]).x;
    const y = yAxisOf(p.m);
    const l = Math.hypot(y[0], y[1], y[2]) || 1;
    // Along the point's own direction (its Y as it is), rolled to the curve's X there.
    const m: Mat = frameMat(positionOf(p.m), [-y[0] / l, -y[1] / l, -y[2] / l], x).map(tidy);
    return { ...p, m };
  });
}

/** Rounded as a file writes it, so a twist doesn't creep from rounding. */
const tidy = (v: number) => {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
};

/** The slack allowed when matching a length to a part's (LDU): the path's length is measured to a fraction. */
const LENGTH_SLACK = 0.5;

/**
 * The part tubing cut to `length` (LDU) counts as: of `candidates`, the
 * shortest of the same family and ends as `kind` at least that long; if
 * none is, the longest. Null if there is none of them at all.
 */
export function countedTube(candidates: readonly Candidate[], kind: FlexKind, length: number): Candidate | null {
  let reaching: { c: Candidate; length: number } | null = null;
  let longest: { c: Candidate; length: number } | null = null;
  for (const c of candidates) {
    const k = flexKindOf(c.part, c.description);
    if (!k || k.family !== kind.family || k.end.part !== kind.end.part) continue;
    if (!longest || k.length > longest.length) longest = { c, length: k.length };
    if (k.length >= length - LENGTH_SLACK && (!reaching || k.length < reaching.length)) reaching = { c, length: k.length };
  }
  return (reaching ?? longest)?.c ?? null;
}

/** A path subfile's file with its PATH_LENGTH and description line saying `to` instead of `from`. */
function relabel(file: ModelFile, from: FlexKind, to: FlexKind): ModelFile {
  const lines: DocLine[] = [];
  let replaced = false;
  for (const line of file.lines) {
    if (line.kind === "raw" && parseMeta(line.text)?.cmd === "PATH_LENGTH") {
      if (!replaced) lines.push({ kind: "raw", text: formatMeta(lengthFor(to)) });
      replaced = true;
      continue;
    }
    if (line.kind === "raw" && line.text.trim() === `0 ${from.description}`.trim()) {
      lines.push({ kind: "raw", text: `0 ${to.description}` });
      continue;
    }
    lines.push(line);
  }
  return { ...file, lines };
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
  /** Its twist, degrees from start to end (see twistOf). */
  twist: number;
}

/** The status of a path subfile made for a kind BrickEd knows; null for others. */
export function flexStatus(file: ModelFile): FlexStatus | null {
  const path = readPath(file);
  const kind = path ? kindOfPath(path) : null;
  if (!path || !kind) return null;
  const length = pathCurve(path).length;
  const target = targetLength(path);
  const tooShort = target !== null && length > target + lengthMargin(path, target) + 1e-6;
  return { kind, length, target, tooShort, twist: twistOf(path) };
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
    // (Not a pre-curved one: the straight hose of its length is the one to offer.)
    if (!kind || kind.family !== family || kind.freeLength || kind.shape || kind.length < needed) continue;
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
  return reshape(relabel(file, old, kind), path.points, options);
}

/**
 * A name for a new path subfile: `<base>-flex-<n>.ldr`, the first n whose
 * name isn't in `taken` (normalised names). `base` is a part number, or the
 * name of a path subfile to copy (its own "-flex-<n>" left off).
 */
export function freeFlexName(base: string, taken: ReadonlySet<string>): string {
  const stem = base
    .replace(/\.(ldr|dat|mpd)$/i, "")
    .replace(/-flex-\d+$/i, "")
    .toLowerCase();
  for (let n = 1; ; n++) {
    const name = `${stem}-flex-${n}.ldr`;
    if (!taken.has(normaliseName(name))) return name;
  }
}

/** A copy of a path subfile named `name`: its own name line, and new ids for its generated parts. */
export function copyPathFile(file: ModelFile, name: string): ModelFile {
  return {
    ...file,
    name,
    key: normaliseName(name),
    header: `0 FILE ${name}`,
    lines: file.lines.map((l): DocLine => {
      if (l.kind === "ref") return { ...l, id: newRefId() };
      return /^\s*0\s+Name:/i.test(l.text) ? { kind: "raw", text: `0 Name: ${name}` } : l;
    }),
  };
}
