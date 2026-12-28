// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { compose, flattens, IDENTITY, inverse } from "../ldraw/matrix";
import { actsAsPart, findFile, mainFile, type LdrDocument, type Mat, type ModelFile, type PartRef } from "./Document";

/**
 * The editing context: which submodel copy edits apply to, as the reference
 * ids from the main model down to it ([] is the main model itself). Entering
 * a submodel edits its file, so every copy of that submodel changes; the path
 * says which copy is being looked at (for directions and placing parts).
 */
export type ContextPath = readonly number[];

export interface ResolvedContext {
  /** The file whose references are edited. */
  file: ModelFile;
  /** That file's space to the main model's (LDraw): compose of the path's matrices. */
  m: Mat;
  /** The references along the path. */
  refs: PartRef[];
}

/** The submodel a reference points at, if it is one (not a part, not missing). */
export function submodelOf(doc: LdrDocument, ref: PartRef): ModelFile | null {
  const f = findFile(doc, ref.file);
  return f && f !== mainFile(doc) && !actsAsPart(f) ? f : null;
}

/**
 * Follows a path as far as it still leads (references can be deleted, or
 * undone away, and a copy placed flattened can't be edited in: see
 * flattens). `refs.length` is how much of it is still valid.
 */
export function resolveContext(doc: LdrDocument, path: ContextPath): ResolvedContext {
  let file = mainFile(doc);
  let m: Mat = IDENTITY.slice();
  const refs: PartRef[] = [];
  for (const id of path) {
    const ref = file.lines.find((l): l is PartRef => l.kind === "ref" && l.id === id);
    const sub = ref && submodelOf(doc, ref);
    if (!ref || !sub || refs.length > 32) break;
    const next = compose(m, ref.m);
    if (flattens(next)) break;
    refs.push(ref);
    m = next;
    file = sub;
  }
  return { file, m, refs };
}

/**
 * For a drawn copy (its key: reference ids from the root, joined by "/"), the
 * reference of the context's file it belongs to, or null when the copy is
 * outside the context.
 */
export function childInContext(key: string, path: ContextPath): number | null {
  const ids = key.split("/");
  if (ids.length <= path.length) return null;
  for (let i = 0; i < path.length; i++) if (Number(ids[i]) !== path[i]) return null;
  const id = Number(ids[path.length]);
  return Number.isFinite(id) ? id : null;
}

/** The key prefix of copies inside the context ("12/40"), or null for the main model. */
export const contextKey = (path: ContextPath): string | null => (path.length ? path.join("/") : null);

/**
 * A main-model (LDraw) direction in the context's own space: by the inverse
 * of the context's placement, so a submodel placed mirrored, scaled or
 * skewed is right too. Lengths are the context's own units (in a submodel
 * placed at twice the size, a stud's width in the model is 10 of its own).
 */
export function directionInContext(m: Mat, v: readonly [number, number, number]): [number, number, number] {
  const r = inverse([...m.slice(0, 9), 0, 0, 0]);
  return [r[0] * v[0] + r[1] * v[1] + r[2] * v[2], r[3] * v[0] + r[4] * v[1] + r[5] * v[2], r[6] * v[0] + r[7] * v[1] + r[8] * v[2]];
}

/** A context's direction in the main model's (LDraw) space: the placement's 3x3 part applied. */
export function directionInModel(m: Mat, v: readonly [number, number, number]): [number, number, number] {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}

/** A main-model (LDraw) point in the context's own space (by the inverse of its placement). */
export function pointInContext(m: Mat, p: readonly [number, number, number]): [number, number, number] {
  return directionInContext(m, [p[0] - m[9], p[1] - m[10], p[2] - m[11]]);
}

/** The name a context shows in the breadcrumb: the submodel's file name. */
export const contextName = (ref: PartRef) => ref.file.replace(/\.(ldr|mpd|dat)$/i, "");
