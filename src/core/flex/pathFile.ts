// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Flexible parts in a document: a path subfile (see ldcadPath.ts) made for a
 * library part, and the part a path subfile counts as.
 */

import { findFile, isFlexibleFile, type LdrDocument, type ModelFile } from "../document/Document";
import { normaliseName } from "../ldraw/parse";
import { PathCurve } from "./curve";
import { CONTENT, capsFor, lengthFor, skinFor, straightPoints, type FlexKind } from "./families";
import { regenerate, type GenerateOptions } from "./generate";
import { formatMeta, getParam, readPath, unitParam, type PathMeta } from "./ldcadPath";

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
