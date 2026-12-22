// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { indexRefs, newRefId, type DocLine, type LdrDocument, type Mat, type ModelFile, type PartRef } from "./Document";

/**
 * Undoable edits. Each operation records what it needs to reverse itself,
 * so undo and redo are exact whatever happened in between.
 *
 * These operations cover every edit:
 *   - UpdateRefs: new colour and/or matrix for some references (move, rotate, recolour, snap)
 *   - InsertRefs: add references to a file at given positions
 *   - RemoveRefs: delete references (remembering where they were)
 *   - InsertFiles: add submodel files (pasting a submodel from elsewhere)
 *   - ReplaceFileLines: replace all of a file's lines (a flexible part regenerated)
 *   - ReorderLines: rearrange a file's lines (steps: add, remove, move parts between them)
 *   - Compound: several of these as one step
 */

export interface Operation {
  readonly label: string;
  apply(doc: LdrDocument): void;
  revert(doc: LdrDocument): void;
}

interface RefState {
  color: number;
  m: Mat;
  raw: string | null;
}

const stateOf = (r: PartRef): RefState => ({ color: r.color, m: r.m.slice(), raw: r.raw });

export class UpdateRefs implements Operation {
  private readonly before = new Map<number, RefState>();
  private readonly after = new Map<number, RefState>();

  /** `changes`: ref id -> new colour and matrix (either may be omitted). */
  constructor(
    readonly label: string,
    doc: LdrDocument,
    changes: Map<number, { color?: number; m?: Mat }>,
  ) {
    const where = indexRefs(doc);
    for (const [id, change] of changes) {
      const ref = where.get(id)?.ref;
      if (!ref) continue;
      this.before.set(id, stateOf(ref));
      this.after.set(id, { color: change.color ?? ref.color, m: (change.m ?? ref.m).slice(), raw: null });
    }
  }

  get ids(): number[] {
    return [...this.after.keys()];
  }

  private set(doc: LdrDocument, states: Map<number, RefState>) {
    const where = indexRefs(doc);
    for (const [id, s] of states) {
      const ref = where.get(id)?.ref;
      if (!ref) continue;
      ref.color = s.color;
      ref.m = s.m.slice();
      ref.raw = s.raw;
    }
  }

  apply(doc: LdrDocument) {
    this.set(doc, this.after);
  }

  revert(doc: LdrDocument) {
    this.set(doc, this.before);
  }
}

export interface NewRef {
  color: number;
  m: Mat;
  file: string;
}

export class InsertRefs implements Operation {
  /** The inserted references (their ids are fixed at construction, so redo restores the same ids). */
  readonly refs: PartRef[];

  /** Appends `refs` to `file` (or inserts them at `at`). */
  constructor(
    readonly label: string,
    private readonly fileKey: string,
    refs: NewRef[],
    private readonly at?: number,
  ) {
    this.refs = refs.map((r) => ({ kind: "ref", id: newRefId(), color: r.color, m: r.m.slice(), file: r.file, raw: null }));
  }

  private file(doc: LdrDocument): ModelFile {
    const f = doc.files.find((x) => x.key === this.fileKey);
    if (!f) throw new Error(`No file ${this.fileKey} in the document`);
    return f;
  }

  apply(doc: LdrDocument) {
    const f = this.file(doc);
    f.lines.splice(this.at ?? f.lines.length, 0, ...this.refs.map((r) => ({ ...r, m: r.m.slice() })));
  }

  revert(doc: LdrDocument) {
    const ids = new Set(this.refs.map((r) => r.id));
    const f = this.file(doc);
    f.lines = f.lines.filter((l) => l.kind !== "ref" || !ids.has(l.id));
  }
}

export class RemoveRefs implements Operation {
  private removed: { fileKey: string; index: number; ref: PartRef }[] = [];

  constructor(
    readonly label: string,
    private readonly ids: number[],
  ) {}

  apply(doc: LdrDocument) {
    const where = indexRefs(doc);
    this.removed = this.ids
      .map((id) => where.get(id))
      .filter((w) => w !== undefined)
      .map((w) => ({ fileKey: w.file.key, index: w.index, ref: w.ref }));
    const ids = new Set(this.ids);
    for (const f of doc.files) f.lines = f.lines.filter((l) => l.kind !== "ref" || !ids.has(l.id));
  }

  revert(doc: LdrDocument) {
    // Reinsert in ascending position order so each index is valid when used.
    const sorted = [...this.removed].sort((a, b) => a.index - b.index);
    for (const r of sorted) {
      const f = doc.files.find((x) => x.key === r.fileKey);
      f?.lines.splice(r.index, 0, r.ref);
    }
  }
}

/**
 * Rearranges one file's lines: from `before` to `after`, which hold the same
 * references (and may add or drop other lines, such as STEP lines).
 * References are found again by id when applied: redoing an earlier edit
 * makes new objects for them (see InsertRefs), so holding on to the
 * objects would bring back stale copies. Other lines are kept as objects.
 */
export class ReorderLines implements Operation {
  private readonly before: (DocLine | number)[];
  private readonly after: (DocLine | number)[];

  constructor(
    readonly label: string,
    private readonly fileKey: string,
    before: readonly DocLine[],
    after: readonly DocLine[],
  ) {
    const spec = (lines: readonly DocLine[]) => lines.map((l) => (l.kind === "ref" ? l.id : l));
    this.before = spec(before);
    this.after = spec(after);
  }

  private set(doc: LdrDocument, spec: (DocLine | number)[]) {
    const f = doc.files.find((x) => x.key === this.fileKey);
    if (!f) return;
    const refs = new Map(f.lines.filter((l): l is PartRef => l.kind === "ref").map((r) => [r.id, r]));
    f.lines = spec.map((x) => (typeof x === "number" ? refs.get(x) : x)).filter((l): l is DocLine => l !== undefined);
  }

  apply(doc: LdrDocument) {
    this.set(doc, this.after);
  }

  revert(doc: LdrDocument) {
    this.set(doc, this.before);
  }
}

/**
 * Replaces all of one file's lines (a flexible part's path subfile,
 * regenerated: its points, and every generated part, change together).
 * The lines are held as given, references and all: nothing outside the file
 * refers to the references inside it.
 */
export class ReplaceFileLines implements Operation {
  private before: DocLine[] | null = null;

  constructor(
    readonly label: string,
    private readonly fileKey: string,
    private readonly after: readonly DocLine[],
  ) {}

  apply(doc: LdrDocument) {
    const f = doc.files.find((x) => x.key === this.fileKey);
    if (!f) return;
    this.before ??= f.lines;
    f.lines = this.after.slice();
  }

  revert(doc: LdrDocument) {
    const f = doc.files.find((x) => x.key === this.fileKey);
    if (f && this.before) f.lines = this.before.slice();
  }
}

/** Adds files (submodels, embedded parts) to the end of the document. */
export class InsertFiles implements Operation {
  constructor(
    readonly label: string,
    private readonly files: ModelFile[],
  ) {}

  apply(doc: LdrDocument) {
    doc.files.push(...this.files);
  }

  revert(doc: LdrDocument) {
    const added = new Set(this.files);
    doc.files = doc.files.filter((f) => !added.has(f));
  }
}

/** Several operations as one undo step (applied in order, reverted in reverse). */
export class Compound implements Operation {
  constructor(
    readonly label: string,
    readonly ops: Operation[],
  ) {}

  apply(doc: LdrDocument) {
    for (const op of this.ops) op.apply(doc);
  }

  revert(doc: LdrDocument) {
    for (const op of [...this.ops].reverse()) op.revert(doc);
  }
}

/** The undo/redo stacks of one document. */
export class History {
  private done: Operation[] = [];
  private undone: Operation[] = [];
  /** Bumped on every change, so views can tell the document changed. */
  version = 0;
  /** Top of the undo stack when the document was last saved (or loaded). */
  private savedTop: Operation | null = null;

  constructor(private readonly doc: () => LdrDocument) {}

  get canUndo() {
    return this.done.length > 0;
  }
  get canRedo() {
    return this.undone.length > 0;
  }
  get undoLabel() {
    return this.done.at(-1)?.label ?? null;
  }
  get redoLabel() {
    return this.undone.at(-1)?.label ?? null;
  }
  get dirty() {
    // Undoing back to the saved state makes the document clean again.
    return (this.done.at(-1) ?? null) !== this.savedTop;
  }

  apply(op: Operation): void {
    op.apply(this.doc());
    this.done.push(op);
    this.undone = [];
    this.version++;
  }

  /**
   * Records an operation that is already applied to the document, as if
   * apply() had been called (an edit previewed while dragging, then kept).
   */
  record(op: Operation): void {
    this.done.push(op);
    this.undone = [];
    this.version++;
  }

  undo(): Operation | null {
    const op = this.done.pop();
    if (!op) return null;
    op.revert(this.doc());
    this.undone.push(op);
    this.version++;
    return op;
  }

  redo(): Operation | null {
    const op = this.undone.pop();
    if (!op) return null;
    op.apply(this.doc());
    this.done.push(op);
    this.version++;
    return op;
  }

  markSaved() {
    this.savedTop = this.done.at(-1) ?? null;
    this.version++;
  }

  clear() {
    this.done = [];
    this.undone = [];
    this.savedTop = null;
    this.version++;
  }
}

export { newRefId };
