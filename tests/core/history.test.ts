// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument, writeDocument } from "@core/document/io";
import { History, InsertRefs, RemoveRefs, UpdateRefs } from "@core/document/history";
import { refsOf } from "@core/document/Document";
import { translated } from "@core/ldraw/matrix";

const TEXT = [
  "0 Test",
  "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
  "0 STEP",
  "1 1 40 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
  "1 14 0 -24 0 1 0 0 0 1 0 0 0 1 3003.dat",
  "",
].join("\r\n");

function setup() {
  const doc = parseDocument(TEXT, "t.ldr");
  const history = new History(() => doc);
  return { doc, history, refs: refsOf(doc.files[0]) };
}

describe("history", () => {
  it("moves, recolours and undoes back to the original text", () => {
    const { doc, history, refs } = setup();
    history.apply(new UpdateRefs("Move", doc, new Map([[refs[0].id, { m: translated(refs[0].m, 20, 0, 0) }]])));
    history.apply(new UpdateRefs("Colour", doc, new Map([[refs[1].id, { color: 2 }]])));
    expect(writeDocument(doc)).toContain("1 4 20 0 0 1 0 0 0 1 0 0 0 1 3001.dat");
    expect(writeDocument(doc)).toContain("1 2 40 0 0");
    expect(history.dirty).toBe(true);
    history.undo();
    history.undo();
    expect(writeDocument(doc)).toBe(TEXT);
    expect(history.dirty).toBe(false);
    history.redo();
    expect(writeDocument(doc)).toContain("1 4 20 0 0");
  });

  it("records an edit already applied (a previewed drag) as one undoable step", () => {
    const { doc, history, refs } = setup();
    history.apply(new UpdateRefs("Colour", doc, new Map([[refs[1].id, { color: 2 }]])));
    history.undo();
    expect(history.canRedo).toBe(true);
    // A drag previews by applying and reverting directly; only the last preview is kept.
    let op = new UpdateRefs("Move", doc, new Map([[refs[0].id, { m: translated(refs[0].m, 20, 0, 0) }]]));
    op.apply(doc);
    op.revert(doc);
    op = new UpdateRefs("Move", doc, new Map([[refs[0].id, { m: translated(refs[0].m, 40, 0, 0) }]]));
    op.apply(doc);
    history.record(op);
    expect(writeDocument(doc)).toContain("1 4 40 0 0 1 0 0 0 1 0 0 0 1 3001.dat");
    expect(history.undoLabel).toBe("Move");
    expect(history.canRedo).toBe(false);
    history.undo();
    expect(writeDocument(doc)).toBe(TEXT);
    expect(history.dirty).toBe(false);
  });

  it("deletes and restores references in place", () => {
    const { doc, history, refs } = setup();
    history.apply(new RemoveRefs("Delete", [refs[0].id, refs[2].id]));
    expect(refsOf(doc.files[0]).map((r) => r.id)).toEqual([refs[1].id]);
    history.undo();
    expect(writeDocument(doc)).toBe(TEXT);
    history.redo();
    expect(refsOf(doc.files[0]).length).toBe(1);
  });

  it("inserts with stable ids across undo and redo", () => {
    const { doc, history } = setup();
    const op = new InsertRefs("Add", doc.files[0].key, [{ color: 15, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -48, 0], file: "3001.dat" }]);
    history.apply(op);
    const id = op.refs[0].id;
    expect(refsOf(doc.files[0]).at(-1)!.id).toBe(id);
    history.undo();
    expect(writeDocument(doc)).toBe(TEXT);
    history.redo();
    expect(refsOf(doc.files[0]).at(-1)!.id).toBe(id);
    expect(writeDocument(doc)).toContain("1 15 0 -48 0 1 0 0 0 1 0 0 0 1 3001.dat");
  });

  it("is clean after save, dirty after a new edit", () => {
    const { doc, history, refs } = setup();
    history.apply(new UpdateRefs("Colour", doc, new Map([[refs[0].id, { color: 2 }]])));
    history.markSaved();
    expect(history.dirty).toBe(false);
    history.undo();
    expect(history.dirty).toBe(true);
  });
});
