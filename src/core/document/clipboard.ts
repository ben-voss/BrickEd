// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { normaliseName, texmapOf } from "../ldraw/parse";
import {
  findFile,
  isDataFile,
  isFlexibleFile,
  isOwnSubfile,
  mainFile,
  refsOf,
  type LdrDocument,
  type ModelFile,
  type PartRef,
} from "./Document";
import { copyPathFile, freeFlexName } from "../flex/pathFile";
import { freePoseName } from "../move/poseFile";
import type { NewRef } from "./history";
import { formatRef, parseDocument, writeDocument } from "./io";
import { freeName } from "./submodels";

/**
 * Copy and paste of parts. The clipboard holds LDraw text:
 *
 *   0 // BrickEd: copied from document <id>      (only when files follow)
 *   1 <colour> <x y z> <a..i> <file>             the copied references
 *   ...
 *   0 FILE <submodel>                            each submodel they use, at any depth
 *   ...
 *
 * The reference lines come first and are in the space of the file they were
 * copied from, so other LDraw tools can paste them, and BrickEd pastes
 * reference lines copied from anywhere. The submodel files go with them, so
 * a submodel pasted into another document arrives whole, and so do the
 * images embedded in the document (0 !DATA) that their texmaps use.
 */

/** Submodels and embedded parts of `doc` used by `refs`, at any depth (not the main model). */
export function filesUsedBy(doc: LdrDocument, refs: readonly { file: string }[]): ModelFile[] {
  const main = mainFile(doc);
  const out: ModelFile[] = [];
  const seen = new Set<string>();
  const visit = (name: string) => {
    const f = findFile(doc, name);
    if (!f || f === main || seen.has(f.key)) return;
    seen.add(f.key);
    out.push(f);
    for (const r of refsOf(f)) visit(r.file);
  };
  for (const r of refs) visit(r.file);
  return out;
}

/** The document's embedded images (see isDataFile) that texmaps in these files use. */
export function imagesUsedBy(doc: LdrDocument, files: readonly ModelFile[]): ModelFile[] {
  const data = new Map(doc.files.filter(isDataFile).map((f) => [f.key, f]));
  if (!data.size) return [];
  const out = new Set<ModelFile>();
  for (const f of files)
    for (const l of f.lines) {
      if (l.kind !== "raw" || !/^\s*0\s+!TEXMAP\s+(START|NEXT)\s/.test(l.text)) continue;
      const line = l.text.trim();
      const image = texmapOf(line, line.split(/\s+/))?.image;
      // (As the worker looks: under textures/ first.)
      const im = image && (data.get(`textures/${image}`) ?? data.get(image));
      if (im) out.add(im);
    }
  return [...out];
}

const lineText = (r: PartRef) => (r.raw ?? formatRef(r)).trim();

/** LDraw text for references, with the submodel files and embedded images they use. `source` names the document. */
export function clipboardText(doc: LdrDocument, refs: readonly PartRef[], source: string): string {
  const lines = refs.map(lineText);
  const used = filesUsedBy(doc, refs);
  const files = [...used, ...imagesUsedBy(doc, used)];
  if (files.length === 0) return lines.join("\n") + "\n";
  const mpd = writeDocument({
    files: files.map((f) => ({ ...f, header: f.header ?? `0 FILE ${f.name}` })),
    preamble: [],
    eol: "\n",
    lineEnds: null,
    trailingNewline: true,
  });
  return [`0 // BrickEd: copied from document ${source}`, ...lines].join("\n") + "\n" + mpd;
}

export interface ClipboardContent {
  refs: NewRef[];
  files: ModelFile[];
  /** The document it was copied from (a BrickEd copy with files), else null. */
  source: string | null;
}

/** The references and files in clipboard text (anything else in it is ignored). */
export function readClipboard(text: string): ClipboardContent {
  const at = text.search(/^[ \t]*0[ \t]+FILE[ \t]/m);
  const head = at < 0 ? text : text.slice(0, at);
  const refs = /^\s*1\s/m.test(head)
    ? refsOf(mainFile(parseDocument(head, "clipboard.ldr"))).map((r) => ({ color: r.color, m: r.m.slice(), file: r.file }))
    : [];
  const files = at < 0 ? [] : parseDocument(text.slice(at), "clipboard.ldr").files.filter((f) => f.header !== null);
  const source = /^\s*0\s+\/\/\s*BrickEd: copied from document (\S+)/m.exec(head)?.[1] ?? null;
  return { refs, files, source };
}

/** Just the references in clipboard text. */
export const parseClipboard = (text: string): NewRef[] => readClipboard(text).refs;

/**
 * Whether a reference to `file` inside the document's file `into` would make
 * a submodel contain itself: `into` is `file`, or is used (at any depth) by it.
 */
export function wouldContainItself(doc: LdrDocument, into: string, file: string): boolean {
  const target = normaliseName(into);
  const seen = new Set<string>();
  const visit = (name: string): boolean => {
    const key = normaliseName(name);
    if (key === target) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    const f = findFile(doc, key);
    return !!f && refsOf(f).some((r) => visit(r.file));
  };
  return visit(file);
}

export interface PastePlan {
  /** The references to insert (pointing at renamed files where needed). */
  refs: NewRef[];
  /** Files to add to the document. */
  files: ModelFile[];
  /** Clipboard files added under a new name, as the document has a different one by that name: old name -> new. */
  renamed: Map<string, string>;
}

const contentOf = (f: ModelFile) =>
  f.lines.map((l) => (l.kind === "raw" ? l.text.trim() : lineText(l))).filter((t) => t !== "" && !/^0\s+NOFILE\b/i.test(t));

/**
 * What pasting clipboard content into `doc` adds. Each submodel file of the
 * clipboard is
 *   - added, when the document has no file by that name;
 *   - the document's own, when it was copied from this document (`docId`:
 *     the same submodel, edits since included), or is the same;
 *   - otherwise added under a new name ("Engine (2).ldr"), and the pasted
 *     references and files point at that.
 */
export function planPaste(doc: LdrDocument, content: ClipboardContent, docId: string): PastePlan {
  const taken = new Set(doc.files.map((f) => f.key));
  const renamed = new Map<string, string>(); // clipboard key -> new name
  const added: ModelFile[] = [];
  // Files a pasted submodel uses (a flexible or posed part in one goes as it is; see below for the rest).
  const nested = new Set(content.files.flatMap((f) => refsOf(f).map((r) => normaliseName(r.file))));
  for (const f of content.files) {
    if (isOwnSubfile(f) && !nested.has(f.key)) continue;
    const own = findFile(doc, f.key);
    if (own && (content.source === docId || contentOf(own).join("\n") === contentOf(f).join("\n"))) continue;
    // (An image the document has by that name already is the one its texmaps get: texmaps name their images.)
    if (own && isDataFile(f)) continue;
    if (own) {
      const name = freeName(f.name, taken);
      renamed.set(f.key, name);
      taken.add(normaliseName(name));
    } else taken.add(f.key);
    added.push(f);
  }

  const rename = (file: string) => renamed.get(normaliseName(file)) ?? file;
  const files = added.map((f): ModelFile => {
    const name = renamed.get(f.key) ?? f.name;
    return {
      ...f,
      name,
      key: normaliseName(name),
      header: renamed.has(f.key) ? `0 FILE ${name}` : f.header,
      lines: f.lines.map((l) => {
        if (l.kind === "ref") return renamed.has(normaliseName(l.file)) ? { ...l, file: rename(l.file), raw: null } : l;
        // Keep the file's own name line in step with its new name.
        return renamed.has(f.key) && /^\s*0\s+Name:/i.test(l.text) ? { kind: "raw", text: `0 Name: ${name}` } : l;
      }),
    };
  });
  // A flexible or posed part is shaped on its own: each one pasted gets a subfile of its own (a copy), not
  // the one it was copied from, which it would share (shaping or posing one would do both). Inside a submodel
  // pasted, it stays as it is: every copy of a submodel is meant to be alike.
  const clipboardFiles = new Map(content.files.map((f) => [f.key, f]));
  const refs = content.refs.map((r) => {
    const f = clipboardFiles.get(normaliseName(r.file));
    if (!f || !isOwnSubfile(f)) return { ...r, file: rename(r.file) };
    const name = isFlexibleFile(f) ? freeFlexName(f.name, taken) : freePoseName(f.name, taken);
    taken.add(normaliseName(name));
    files.push(copyPathFile(f, name));
    return { ...r, file: name };
  });
  return { refs, files, renamed };
}
