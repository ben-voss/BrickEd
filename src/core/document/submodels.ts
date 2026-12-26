// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { compose } from "../ldraw/matrix";
import { normaliseName } from "../ldraw/parse";
import {
  findFile,
  indexRefs,
  actsAsPart,
  isDataFile,
  mainFile,
  newRefId,
  refsOf,
  type LdrDocument,
  type ModelFile,
  type PartRef,
} from "./Document";
import type { NewRef, Operation } from "./history";

/**
 * Submodels as things of their own: making, cloning, inlining, renaming,
 * reordering and deleting them. The operations here change the document's files; the
 * Editor combines them with InsertRefs and RemoveRefs (history.ts) so each
 * command is one undo step.
 */

/** The document's submodels (not the main model, not embedded parts or data), in file order. */
export function submodelFiles(doc: LdrDocument): ModelFile[] {
  const main = mainFile(doc);
  return doc.files.filter((f) => f !== main && !actsAsPart(f) && !isDataFile(f));
}

/** Every reference to a file, in any file of the document. */
export function usesOf(doc: LdrDocument, key: string): { file: ModelFile; ref: PartRef }[] {
  const out: { file: ModelFile; ref: PartRef }[] = [];
  for (const file of doc.files) for (const ref of refsOf(file)) if (normaliseName(ref.file) === key) out.push({ file, ref });
  return out;
}

/** Adds ".ldr" to a name without an LDraw extension. */
export function withExtension(name: string): string {
  const n = name.trim();
  return /\.(ldr|mpd|dat)$/i.test(n) ? n : `${n}.ldr`;
}

/** A name no file of the document has: "Submodel.ldr", else "Submodel 2.ldr", "Submodel 3.ldr"... */
export function freeSubmodelName(doc: LdrDocument, base = "Submodel"): string {
  const taken = new Set(doc.files.map((f) => f.key));
  for (let n = 1; ; n++) {
    const name = n === 1 ? `${base}.ldr` : `${base} ${n}.ldr`;
    if (!taken.has(normaliseName(name))) return name;
  }
}

const NAME_LINE = /^\s*0\s+Name:/i;

/** "Engine.ldr" -> "Engine (2).ldr", "Engine (3).ldr"... whichever isn't in `taken` (normalised names). */
export function freeName(name: string, taken: ReadonlySet<string>): string {
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})${ext}`;
    if (!taken.has(normaliseName(candidate))) return candidate;
  }
}

/**
 * A clone of a submodel, under a free name ("Wing (2).ldr"): its lines,
 * with new reference ids, so it can be edited apart from the original.
 * Submodels it uses are shared, not cloned. Its `0 Name:` line takes the
 * new name; its title line stays.
 */
export function cloneFile(doc: LdrDocument, file: ModelFile): ModelFile {
  const name = freeName(file.name, new Set(doc.files.map((f) => f.key)));
  return {
    name,
    key: normaliseName(name),
    header: `0 FILE ${name}`,
    lines: file.lines.map((l) =>
      l.kind === "ref"
        ? { ...l, id: newRefId(), m: l.m.slice() }
        : NAME_LINE.test(l.text)
          ? { kind: "raw", text: `0 Name: ${name}` }
          : { ...l },
    ),
    noFile: file.noFile ?? "0 NOFILE",
  };
}

/** Why `name` can't be a new name for file `key`, or null if it can. */
export function nameProblem(doc: LdrDocument, key: string, name: string): string | null {
  const n = withExtension(name);
  if (!n.replace(/\.(ldr|mpd|dat)$/i, "").trim()) return "A name is needed.";
  if (/[\r\n]/.test(n)) return "A name can't have line breaks.";
  const other = findFile(doc, n);
  if (other && other.key !== key) return `There is already a file called ${other.name}.`;
  return null;
}

/** A new submodel file holding `refs` (in its own space). */
export function newSubmodelFile(name: string, refs: readonly NewRef[]): ModelFile {
  const title = name.replace(/\.(ldr|mpd|dat)$/i, "");
  return {
    name,
    key: normaliseName(name),
    header: `0 FILE ${name}`,
    lines: [
      { kind: "raw", text: `0 ${title}` },
      { kind: "raw", text: `0 Name: ${name}` },
      ...refs.map((r): PartRef => ({ kind: "ref", id: newRefId(), color: r.color, m: r.m.slice(), file: r.file, raw: null })),
    ],
    noFile: "0 NOFILE",
  };
}

/**
 * What a reference to a submodel becomes when it is inlined: the
 * submodel's references, placed and coloured as that copy of it is
 * (colour 16 takes the reference's colour).
 */
export function inlinedRefs(sub: ModelFile, ref: PartRef): NewRef[] {
  return refsOf(sub).map((r) => ({ color: r.color === 16 ? ref.color : r.color, m: compose(ref.m, r.m), file: r.file }));
}

/** Points one reference at another file (a clone of the one it used), keeping its place, colour and id. */
export class RepointRef implements Operation {
  private before: { file: string; raw: string | null } | null = null;

  constructor(
    readonly label: string,
    private readonly id: number,
    private readonly file: string,
  ) {}

  apply(doc: LdrDocument) {
    const ref = indexRefs(doc).get(this.id)?.ref;
    if (!ref) return;
    this.before = { file: ref.file, raw: ref.raw };
    ref.file = this.file;
    ref.raw = null;
  }

  revert(doc: LdrDocument) {
    const ref = indexRefs(doc).get(this.id)?.ref;
    if (!ref || !this.before) return;
    ref.file = this.before.file;
    ref.raw = this.before.raw;
  }
}

/**
 * Renames a file: its name, its `0 FILE` and `0 Name:` lines, and every
 * reference to it, in every file.
 */
export class RenameFile implements Operation {
  private before: {
    name: string;
    key: string;
    header: string | null;
    nameLine: string | null;
    refs: Map<number, { file: string; raw: string | null }>;
  } | null = null;

  constructor(
    readonly label: string,
    private readonly fromKey: string,
    private readonly to: string,
  ) {}

  apply(doc: LdrDocument) {
    const f = doc.files.find((x) => x.key === this.fromKey);
    if (!f) return;
    const nameLine = f.lines.find((l) => l.kind === "raw" && NAME_LINE.test(l.text));
    const refs = new Map<number, { file: string; raw: string | null }>();
    for (const { ref } of usesOf(doc, this.fromKey)) {
      refs.set(ref.id, { file: ref.file, raw: ref.raw });
      ref.file = this.to;
      ref.raw = null;
    }
    this.before = { name: f.name, key: f.key, header: f.header, nameLine: nameLine?.kind === "raw" ? nameLine.text : null, refs };
    f.name = this.to;
    f.key = normaliseName(this.to);
    if (f.header !== null) f.header = `0 FILE ${this.to}`;
    if (nameLine?.kind === "raw") nameLine.text = `0 Name: ${this.to}`;
  }

  revert(doc: LdrDocument) {
    const b = this.before;
    const f = b && doc.files.find((x) => x.key === normaliseName(this.to));
    if (!b || !f) return;
    f.name = b.name;
    f.key = b.key;
    f.header = b.header;
    const nameLine = f.lines.find((l) => l.kind === "raw" && NAME_LINE.test(l.text));
    if (nameLine?.kind === "raw" && b.nameLine !== null) nameLine.text = b.nameLine;
    for (const file of doc.files)
      for (const ref of refsOf(file)) {
        const old = b.refs.get(ref.id);
        if (old) {
          ref.file = old.file;
          ref.raw = old.raw;
        }
      }
  }
}

/** Moves a file to another place in the document's file order (the main model stays first). */
export class MoveFile implements Operation {
  private from = -1;

  constructor(
    readonly label: string,
    private readonly key: string,
    private readonly to: number,
  ) {}

  apply(doc: LdrDocument) {
    this.from = doc.files.findIndex((f) => f.key === this.key);
    if (this.from < 1) return;
    const [f] = doc.files.splice(this.from, 1);
    doc.files.splice(Math.max(1, Math.min(this.to, doc.files.length)), 0, f);
  }

  revert(doc: LdrDocument) {
    const at = doc.files.findIndex((f) => f.key === this.key);
    if (at < 1 || this.from < 1) return;
    const [f] = doc.files.splice(at, 1);
    doc.files.splice(this.from, 0, f);
  }
}

/** Removes a file from the document (references to it are removed separately). */
export class RemoveFile implements Operation {
  private removed: { index: number; file: ModelFile } | null = null;

  constructor(
    readonly label: string,
    private readonly key: string,
  ) {}

  apply(doc: LdrDocument) {
    const index = doc.files.findIndex((f) => f.key === this.key);
    if (index < 1) return;
    this.removed = { index, file: doc.files[index] };
    doc.files.splice(index, 1);
  }

  revert(doc: LdrDocument) {
    if (this.removed) doc.files.splice(this.removed.index, 0, this.removed.file);
  }
}

/** The reference ids from the main model down to the first copy of a file, or null if no copy is used. */
export function pathToCopy(doc: LdrDocument, key: string): number[] | null {
  const seen = new Set<string>();
  const search = (file: ModelFile, path: number[]): number[] | null => {
    if (seen.has(file.key)) return null;
    seen.add(file.key);
    for (const ref of refsOf(file)) {
      const sub = findFile(doc, ref.file);
      if (!sub || actsAsPart(sub) || sub === mainFile(doc)) continue;
      if (sub.key === key) return [...path, ref.id];
      const deeper = search(sub, [...path, ref.id]);
      if (deeper) return deeper;
    }
    return null;
  };
  return search(mainFile(doc), []);
}
