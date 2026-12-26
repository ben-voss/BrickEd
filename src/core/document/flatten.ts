// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { countedPart } from "../flex/pathFile";
import { isPathFile } from "../flex/ldcadPath";
import { readPose } from "../move/poseLine";
import { compose, IDENTITY, inverse, transformPoint } from "../ldraw/matrix";
import { imageHash, normaliseName, texmapOf, type TexmapCmd } from "../ldraw/parse";
import { isEmbeddedPart, mainFile, type LdrDocument, type Mat, type ModelFile } from "./Document";
import { lsynthConstraints } from "./lsynth";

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
  /**
   * For a piece of a flexible part (a path subfile, see core/flex) or a
   * posed part (a pose subfile, see core/move): the part it is a piece of, counted once in a parts list instead of its pieces.
   */
  counted?: CountedAs;
  /**
   * For a copy under a texmap of a model or submodel: the generated part
   * drawn for it (see Flattened.generated), which lays the texmap on
   * `part`. `part` stays what the copy is, for everything but drawing it.
   */
  drawn?: string;
}

/** What a flexible or posed part's pieces count as: one `part` in `color`, per copy `key`. */
export interface CountedAs {
  key: string;
  part: string;
  color: number;
}

export interface Flattened {
  placements: FlatPlacement[];
  /** Embedded parts of the document that are used, by normalised name. */
  embedded: Map<string, ModelFile>;
  /**
   * Parts made for copies under a texmap of a model or submodel
   * (FlatPlacement.drawn), by name: LDraw text that lays the texmap, taken
   * into the part's own space, on the part.
   */
  generated: Map<string, string>;
}

const DEFAULT_COLOR = 7; // light grey for colour 16 at the root
const MAX_DEPTH = 32;

/**
 * Expands submodels into a flat list of part copies, on the main thread
 * from the document (not in the geometry worker), so an edit only needs the
 * changed copies re-synced (see render/SceneSync.ts).
 */
export function flatten(
  doc: LdrDocument,
  root: ModelFile = mainFile(doc),
  /** Whether a texmap's image (by normalised name) is missing: such a texmap's fallback is drawn in its place. */
  missingImage: (name: string) => boolean = () => false,
): Flattened {
  const files = new Map<string, ModelFile>();
  for (const f of doc.files) if (!files.has(f.key)) files.set(f.key, f);
  const parts = new Map<string, boolean>(); // file key -> is an embedded part
  const isPart = (f: ModelFile) => {
    let p = parts.get(f.key);
    if (p === undefined) parts.set(f.key, (p = isEmbeddedPart(f)));
    return p;
  };

  // What each path or pose subfile counts as (null: its pieces count as they are).
  const counts = new Map<string, string | null>();
  const countOf = (f: ModelFile) => {
    let c = counts.get(f.key);
    if (c === undefined) counts.set(f.key, (c = isPathFile(f) ? countedPart(f) : posedAs(f)));
    return c;
  };

  const placements: FlatPlacement[] = [];
  const embedded = new Map<string, ModelFile>();
  const generated = new Map<string, string>();
  const texmapped = (part: string, m: readonly number[], tex: TexmapCmd) => {
    const text = texmappedPart(part, m, tex);
    const name = `bricked-texmap/${imageHash(text).slice(5)}.dat`;
    generated.set(name, text);
    return name;
  };

  const walk = (
    file: ModelFile,
    m: readonly number[],
    color: number,
    prefix: string,
    top: number,
    depth: number,
    counted: CountedAs | undefined,
    tex: TexmapCmd | null,
  ) => {
    // LSynth's constraints aren't parts of the model (see lsynth.ts).
    const constraints = lsynthConstraints(file);
    // Texmaps in this file (their points in the root's space): those started, innermost last. `plain`: it
    // can't be drawn (its image is missing, or it can't be read), so its fallback is, and not its `0 !:` lines.
    const texmaps: { tex: TexmapCmd | null; plain: boolean }[] = [{ tex, plain: false }];
    let next: TexmapCmd | null = null;
    /** Between a FALLBACK and its END (and how many texmaps deep inside it, which it ignores). */
    let fallback = 0;
    for (const line of file.lines) {
      const inner = texmaps[texmaps.length - 1];
      if (line.kind !== "ref") {
        const cmd = line.kind === "raw" ? texmapLine(line.text) : null;
        if (line.kind === "raw" && /^\s*0\s+STEP\b/.test(line.text)) {
          // (As the texmap spec has it: a STEP ends the texmaps in force, and a fallback.)
          texmaps.length = 1;
          fallback = 0;
          next = null;
          continue;
        }
        if (!cmd) {
          if (next && line.kind === "raw" && /^\s*(0\s+!:\s+)?[2-5]\s/.test(line.text)) next = null;
          continue;
        }
        if (fallback > 0) {
          if (cmd === "start") fallback++;
          else if (cmd === "end" && --fallback === 0 && texmaps.length > 1) texmaps.pop(); // (the texmap's END too)
        } else if (cmd === "fallback") fallback = 1;
        else if (cmd === "end") {
          if (texmaps.length > 1) texmaps.pop();
        } else {
          const tex = cmd === "start" || missingImage(cmd.image) ? null : inSpace(cmd, m);
          if (cmd !== "start" && cmd.next) next = tex;
          else texmaps.push({ tex, plain: !tex });
        }
        continue;
      }
      if (constraints.has(line)) continue;
      // (A fallback is drawn as the texmaps around its own are; a `0 !:` line only with its texmap.)
      if (fallback > 0 ? !inner.plain || line.texmapOnly : line.texmapOnly && inner.plain) continue;
      const on = next ?? (fallback > 0 ? texmaps[texmaps.length - 2].tex : inner.tex);
      next = null;
      const name = normaliseName(line.file);
      const cm = compose(m, line.m);
      const c = line.color === 16 || line.color === 24 ? color : line.color;
      const key = prefix ? `${prefix}/${line.id}` : String(line.id);
      const t = depth === 0 ? line.id : top;
      const sub = files.get(name);
      if (sub && sub !== root && !isPart(sub)) {
        const part = counted ? null : countOf(sub);
        if (depth < MAX_DEPTH) walk(sub, cm, c, key, t, depth + 1, part ? { key, part, color: c } : counted, on);
        continue;
      }
      if (sub && isPart(sub)) embedded.set(name, sub);
      const p: FlatPlacement = { key, top: t, part: name, color: c, m: cm };
      if (counted) p.counted = counted;
      if (on) p.drawn = texmapped(name, cm, on);
      placements.push(p);
    }
  };
  if (isPart(root)) {
    // A part file opened on its own: one copy of it.
    embedded.set(root.key, root);
    placements.push({ key: "root", top: 0, part: root.key, color: DEFAULT_COLOR, m: IDENTITY.slice() });
  } else walk(root, IDENTITY, DEFAULT_COLOR, "", 0, 0, undefined, null);
  return { placements, embedded, generated };
}

/** A `0 !TEXMAP` line: START or NEXT's command ("start" if it can't be read), or FALLBACK or END; null if it isn't one. */
function texmapLine(text: string): TexmapCmd | "start" | "fallback" | "end" | null {
  const line = text.trim();
  if (!/^0\s+!TEXMAP\s/.test(line)) return null;
  const t = line.split(/\s+/);
  if (t[2] === "START" || t[2] === "NEXT") return texmapOf(line, t) ?? (t[2] === "START" ? "start" : null);
  if (t[2] === "FALLBACK") return "fallback";
  if (t[2] === "END") return "end";
  return null;
}

/** The texmap with its points through `m`. */
function inSpace(cmd: TexmapCmd, m: readonly number[]): TexmapCmd {
  const p = [0, 3, 6].flatMap((i) => transformPoint(m, cmd.p.slice(i, i + 3)));
  return { ...cmd, next: false, p };
}

/** Shortest text for a number, to 1/10000 LDU. */
function num(n: number): string {
  const r = Math.round(n * 1e4) / 1e4;
  return r === 0 ? "0" : String(r);
}

/**
 * A part that is `part` with the texmap laid on it: the texmap (points in
 * the root's space) taken into the space of the copy at `m`.
 */
function texmappedPart(part: string, m: readonly number[], tex: TexmapCmd): string {
  const p = inSpace(tex, inverse(m)).p;
  const image = `"${tex.image.replace(/["\\]/g, "\\$&")}"`;
  return [
    `0 !TEXMAP START ${tex.method.toUpperCase()} ${[...p, ...tex.a].map(num).join(" ")} ${image}`,
    `1 16 0 0 0 1 0 0 0 1 0 0 0 1 ${part}`,
    "0 !TEXMAP END",
    "",
  ].join("\n");
}

/** The part a pose subfile counts as (its POSE line's), or null if it isn't one. */
function posedAs(file: ModelFile): string | null {
  const pose = readPose(file);
  return pose ? normaliseName(pose.part) : null;
}
