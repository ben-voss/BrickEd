// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { compose, IDENTITY } from "../ldraw/matrix";
import { normaliseName } from "../ldraw/parse";
import { isEmbeddedPart, mainFile, type LdrDocument, type Mat, type ModelFile } from "./Document";

/** One drawn copy of a part. */
export interface FlatPlacement {
  /** Unique and stable: the reference ids from the root down to this copy, joined by "/". */
  key: string;
  /** Id of the reference in the root file that this copy comes from (what selecting it selects). */
  top: number;
  /** Normalised part name, as the geometry worker knows it. */
  part: string;
  color: number;
  m: Mat;
}

export interface Flattened {
  placements: FlatPlacement[];
  /** Embedded parts of the document that are used, by normalised name. */
  embedded: Map<string, ModelFile>;
}

const DEFAULT_COLOR = 7; // light grey for colour 16 at the root
const MAX_DEPTH = 32;

/**
 * Expands submodels into a flat list of part copies, on the main thread
 * from the document (not in the geometry worker), so an edit only needs the
 * changed copies re-synced (see render/SceneSync.ts).
 */
export function flatten(doc: LdrDocument, root: ModelFile = mainFile(doc)): Flattened {
  const files = new Map<string, ModelFile>();
  for (const f of doc.files) if (!files.has(f.key)) files.set(f.key, f);
  const parts = new Map<string, boolean>(); // file key -> is an embedded part
  const isPart = (f: ModelFile) => {
    let p = parts.get(f.key);
    if (p === undefined) parts.set(f.key, (p = isEmbeddedPart(f)));
    return p;
  };

  const placements: FlatPlacement[] = [];
  const embedded = new Map<string, ModelFile>();

  const walk = (file: ModelFile, m: readonly number[], color: number, prefix: string, top: number, depth: number) => {
    for (const line of file.lines) {
      if (line.kind !== "ref") continue;
      const name = normaliseName(line.file);
      const cm = compose(m, line.m);
      const c = line.color === 16 || line.color === 24 ? color : line.color;
      const key = prefix ? `${prefix}/${line.id}` : String(line.id);
      const t = depth === 0 ? line.id : top;
      const sub = files.get(name);
      if (sub && sub !== root && !isPart(sub)) {
        if (depth < MAX_DEPTH) walk(sub, cm, c, key, t, depth + 1);
        continue;
      }
      if (sub && isPart(sub)) embedded.set(name, sub);
      placements.push({ key, top: t, part: name, color: c, m: cm });
    }
  };
  if (isPart(root)) {
    // A part file opened on its own: one copy of it.
    embedded.set(root.key, root);
    placements.push({ key: "root", top: 0, part: root.key, color: DEFAULT_COLOR, m: IDENTITY.slice() });
  } else walk(root, IDENTITY, DEFAULT_COLOR, "", 0, 0);
  return { placements, embedded };
}
