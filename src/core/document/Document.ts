// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { isPathFile } from "../flex/ldcadPath";
import { isPoseFile } from "../move/poseLine";
import { normaliseName } from "../ldraw/parse";

/**
 * An LDraw document as the editor holds it: the source of truth that the
 * renderer, the model tree and the file on disk are all derived from.
 *
 * Every line of the file is kept. Type-1 lines (part and submodel
 * references) are structured so they can be edited; everything else
 * (comments, meta commands, loose geometry, blank lines) is kept as raw text.
 * A reference keeps its original text until it is edited, so saving a file
 * that wasn't changed reproduces it byte for byte.
 */

/** [a b c d e f g h i x y z]: 3x3 row-major rotation, then translation (as in parse.ts). */
export type Mat = number[];

export interface PartRef {
  kind: "ref";
  /** Stable within the session; never written to the file. */
  id: number;
  color: number;
  m: Mat;
  /** Referenced file as written (case and slashes kept). */
  file: string;
  /** Original line, or null once edited (then it is formatted on save). */
  raw: string | null;
  /**
   * Written after `0 !:` (inside a texmap: geometry only programs that draw
   * texmaps draw, as we do). It stays so when edited.
   */
  texmapOnly?: true;
}

export interface RawLine {
  kind: "raw";
  text: string;
}

export type DocLine = PartRef | RawLine;

export interface ModelFile {
  /** Name as written in `0 FILE` (or the file name for a plain .ldr). */
  name: string;
  /** Normalised name, as references resolve it. */
  key: string;
  /** The raw `0 FILE ...` line, or null for a plain (non-MPD) file. */
  header: string | null;
  lines: DocLine[];
  /** The raw `0 NOFILE` line that closed this file, if any. */
  noFile: string | null;
}

export interface LdrDocument {
  files: ModelFile[];
  /** Lines before the first `0 FILE` of an MPD (usually none). */
  preamble: string[];
  eol: "\r\n" | "\n";
  /**
   * The original ending of every line, only for files that mix CRLF and LF.
   * Used while the line count is unchanged; after lines are added or
   * removed, the file is written with `eol` throughout.
   */
  lineEnds: string[] | null;
  trailingNewline: boolean;
}

let nextId = 1;
export const newRefId = () => nextId++;

export function emptyDocument(name = "untitled.ldr"): LdrDocument {
  return {
    files: [{ name, key: normaliseName(name), header: null, lines: [], noFile: null }],
    preamble: [],
    eol: "\r\n",
    lineEnds: null,
    trailingNewline: true,
  };
}

export const mainFile = (doc: LdrDocument) => doc.files[0];

export function findFile(doc: LdrDocument, name: string): ModelFile | undefined {
  const key = normaliseName(name);
  return doc.files.find((f) => f.key === key);
}

/** Where each reference is: its file and index in that file's lines. */
export interface RefLocation {
  file: ModelFile;
  index: number;
  ref: PartRef;
}

export function indexRefs(doc: LdrDocument): Map<number, RefLocation> {
  const out = new Map<number, RefLocation>();
  for (const file of doc.files) {
    file.lines.forEach((line, index) => {
      if (line.kind === "ref") out.set(line.id, { file, index, ref: line });
    });
  }
  return out;
}

export function refsOf(file: ModelFile): PartRef[] {
  return file.lines.filter((l): l is PartRef => l.kind === "ref");
}

/**
 * Whether a file of the document is an embedded part rather than a submodel:
 * an `!LDRAW_ORG` part type, or (without one) loose geometry lines (types
 * 2-5), as the geometry worker decides.
 */
export function isEmbeddedPart(file: ModelFile): boolean {
  let geometry = false;
  for (const line of file.lines) {
    if (line.kind !== "raw") continue;
    const t = line.text.trim();
    const org = /^0\s+!LDRAW_ORG\s+(\S+)/i.exec(t);
    if (org) return !/^(unofficial_)?(model|submodel)$/i.test(org[1]);
    if (/^[2-5]\s/.test(t)) geometry = true;
  }
  return geometry;
}

/**
 * Whether a file of the document is embedded data, not LDraw: an MPD's
 * `0 !DATA <name>` block, its content base64 on the `0 !:` lines that follow
 * (LDraw's embedded data extension; a texmap's image, say). It is kept as
 * written, and is neither a submodel nor a part. Older files write the same
 * block as `0 FILE <name>` with `0 !DATA START` first and `0 !DATA END` last.
 */
export function isDataFile(file: ModelFile): boolean {
  if (file.header === null) return false;
  if (/^\s*0\s+!DATA\s/i.test(file.header)) return true;
  const first = file.lines.find((l) => l.kind !== "raw" || l.text.trim() !== "");
  return first?.kind === "raw" && /^\s*0\s+!DATA\s+START\s*$/i.test(first.text);
}

/** The document's embedded images (see isDataFile): each by its normalised name, base64. */
export function embeddedImages(doc: LdrDocument): { name: string; data: string }[] {
  return doc.files.filter(isDataFile).map((f) => ({
    name: f.key,
    data: f.lines.map((l) => (l.kind === "raw" ? (/^\s*0\s+!:\s*(\S*)/.exec(l.text)?.[1] ?? "") : "")).join(""),
  }));
}

/** Whether each file is a flexible part's path, by its lines (a file's kind never changes while its lines stay). */
const flexible = new WeakMap<DocLine[], boolean>();

/** Whether a file of the document is a flexible part's path subfile (see core/flex). */
export function isFlexibleFile(file: ModelFile): boolean {
  let f = flexible.get(file.lines);
  if (f === undefined) flexible.set(file.lines, (f = isPathFile(file)));
  return f;
}

/** Whether each file is a posed part, by its lines (as `flexible`). */
const posedFiles = new WeakMap<DocLine[], boolean>();

/** Whether a file of the document is a posed part's pose subfile (see core/move/poseFile). */
export function isPosedFile(file: ModelFile): boolean {
  let p = posedFiles.get(file.lines);
  if (p === undefined) posedFiles.set(file.lines, (p = isPoseFile(file)));
  return p;
}

/**
 * Whether a file of the document is used as one part, not as a submodel to
 * go into: an embedded part, a flexible part's path or a posed part's pose
 * subfile (whose generated pieces are still drawn, see flatten).
 */
export function actsAsPart(file: ModelFile): boolean {
  return isEmbeddedPart(file) || isFlexibleFile(file) || isPosedFile(file);
}

/**
 * Whether a file of the document is one part's own subfile, made for the
 * reference to it (a flexible part's path, a posed part's pose): a copy of
 * the reference gets a copy of the file, so each is shaped on its own.
 */
export function isOwnSubfile(file: ModelFile): boolean {
  return isFlexibleFile(file) || isPosedFile(file);
}
