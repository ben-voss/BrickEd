// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { submodelOf } from "./context";
import { mainFile, refsOf, type LdrDocument } from "./Document";

/*
 * A document's view state names its parts by position (see ViewState in
 * shared/viewState): ids are made afresh on each load, positions stay put
 * while the file does.
 */

/**
 * The positions of a reference path (ids from the main model down): each
 * reference's index among its file's references. Every reference but the
 * last places a submodel. Null if the path doesn't lead anywhere.
 */
export function positionsOf(doc: LdrDocument, ids: readonly number[]): number[] | null {
  let file = mainFile(doc);
  const out: number[] = [];
  for (let i = 0; i < ids.length; i++) {
    const refs = refsOf(file);
    const at = refs.findIndex((r) => r.id === ids[i]);
    if (at < 0) return null;
    out.push(at);
    if (i === ids.length - 1) break;
    const sub = submodelOf(doc, refs[at]);
    if (!sub) return null;
    file = sub;
  }
  return out;
}

/** The reference path (ids) at some positions: the inverse of positionsOf. Null if they don't lead anywhere. */
export function idsAt(doc: LdrDocument, positions: readonly number[]): number[] | null {
  let file = mainFile(doc);
  const out: number[] = [];
  for (let i = 0; i < positions.length; i++) {
    const ref = refsOf(file)[positions[i]];
    if (!ref) return null;
    out.push(ref.id);
    if (i === positions.length - 1) break;
    const sub = submodelOf(doc, ref);
    if (!sub) return null;
    file = sub;
  }
  return out;
}

/** A path ("12/40") as a list of numbers ([] for ""); null if it isn't one. */
function parsePath(path: string): number[] | null {
  if (path === "") return [];
  const parts = path.split("/").map(Number);
  return parts.every((n) => Number.isInteger(n) && n >= 0) ? parts : null;
}

/** A reference path ("12/40", ids) as positions ("3/7"), or null. */
export function pathToPositions(doc: LdrDocument, path: string): string | null {
  const ids = parsePath(path);
  const at = ids && ids.length ? positionsOf(doc, ids) : null;
  return at && at.join("/");
}

/** Positions ("3/7") as a reference path ("12/40", ids), or null. */
export function pathFromPositions(doc: LdrDocument, positions: string): string | null {
  const at = parsePath(positions);
  const ids = at && at.length ? idsAt(doc, at) : null;
  return ids && ids.join("/");
}

/**
 * Converts a Model Tree row key between ids and positions: a copy's row
 * ("/12/40"), or a step header ("#3" in the main model, "/12#3" in a
 * submodel copy). Null for rows that can't be (the unused submodels).
 */
export function treeKey(doc: LdrDocument, key: string, to: "positions" | "ids"): string | null {
  const m = /^((?:\/\d+)*)(#\d+)?$/.exec(key);
  if (!m || (!m[1] && !m[2])) return null;
  const [, path, step = ""] = m;
  if (!path) return step;
  const converted = to === "positions" ? pathToPositions(doc, path.slice(1)) : pathFromPositions(doc, path.slice(1));
  return converted === null ? null : `/${converted}${step}`;
}

/** Fingerprint of a file's text: SHA-256, hex. */
export async function fingerprint(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
