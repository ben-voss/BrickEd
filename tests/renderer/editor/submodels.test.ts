// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";
import { flatten } from "@core/document/flatten";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import { at, ldr, open, type Harness } from "./harness";

// A brick, and two copies of a wheel (a plain one and a red one) made of a 1 x 1 brick and a plate.
const MODEL = ldr(
  "0 FILE main.ldr",
  at(14, 0, 0, 0, "3001.dat"),
  at(16, 100, 0, 0, "wheel.ldr"),
  at(4, -100, 0, 0, "wheel.ldr"),
  "0 NOFILE",
  "0 FILE wheel.ldr",
  at(16, 0, 0, 0, "3005.dat"),
  at(1, 0, -8, 0, "3024.dat"),
  "0 NOFILE",
);

/** Every part as placed in the model: "colour part @ x y z", sorted. */
const placed = (h: Harness) =>
  flatten(h.ed.doc)
    .placements.map((p) => `${p.color} ${p.part} @ ${p.m[9]} ${p.m[10]} ${p.m[11]}`)
    .sort();

describe("Editor submodels", () => {
  it("enters a copy of a submodel to edit it, and leaves it selecting that copy", async () => {
    const h = await open(MODEL);
    const [brick, plain] = [h.id(0), h.id(1)];
    expect(h.ed.enterSubmodel(brick)).toBe(false); // a part, not a submodel
    expect(h.ed.enterSubmodel(plain)).toBe(true);
    expect(h.ed.contextTrail()).toEqual([{ id: plain, name: "wheel" }]);
    expect(h.ed.contextFileKey).toBe("wheel.ldr");
    h.ed.selectAll();
    expect([...h.ed.selection]).toEqual(h.refs("wheel.ldr").map((r) => r.id));
    h.ed.leaveSubmodel();
    expect(h.ed.context).toEqual([]);
    expect([...h.ed.selection]).toEqual([plain]);
  });

  it("keeps only as much of a context path as the model has", async () => {
    const h = await open(MODEL);
    h.ed.setContext([h.id(1), 9999], []);
    expect(h.ed.context).toEqual([h.id(1)]);
  });

  it("edits a submodel's parts in its own space, so every copy changes", async () => {
    const h = await open(MODEL);
    h.ed.enterSubmodel(h.id(2));
    h.ed.select([h.id(0, "wheel.ldr")]);
    h.ed.nudge(1, 0);
    await h.settle();
    expect(placed(h)).toContain("7 3005.dat @ 120 0 0"); // colour 16 at the top: the default, light grey
    expect(placed(h)).toContain("4 3005.dat @ -80 0 0");
  });

  it("makes a new submodel and enters it; undoing it leaves it", async () => {
    const h = await open(MODEL);
    expect(h.ed.newSubmodel()).toBe("Submodel.ldr");
    await h.settle();
    expect(h.ed.contextFileKey).toBe("submodel.ldr");
    await h.ed.addPartAt("3005.dat", 4, 0, 0);
    expect(h.refs("submodel.ldr").length).toBe(1);
    h.ed.undo(); // the part
    h.ed.undo(); // the submodel
    await h.settle();
    expect(h.ed.context).toEqual([]);
    expect(h.ed.doc.files.map((f) => f.key)).toEqual(["main.ldr", "wheel.ldr"]);
  });

  it("moves the selection into a new submodel about its centre, leaving the model as it looks", async () => {
    const h = await open(ldr(at(4, 0, 0, 0, "3001.dat"), at(1, 80, 0, 0, "3001.dat"), at(2, 0, 0, 100, "3005.dat")));
    const before = placed(h);
    h.ed.select([h.id(0), h.id(1)]);
    expect(h.ed.moveSelectionToNewSubmodel()).toBe("Submodel.ldr");
    await h.settle();
    expect(placed(h)).toEqual(before);
    // The new copy is where the first part was, at the centre of the two (on the lattice), and selected.
    const copy = h.refs()[0];
    expect(copy.file).toBe("Submodel.ldr");
    expect([copy.m[9], copy.m[10], copy.m[11]]).toEqual([40, 16, 0]);
    expect([...h.ed.selection]).toEqual([copy.id]);
    expect(h.parts("submodel.ldr")).toEqual(["4 3001.dat @ -40 -16 0", "1 3001.dat @ 40 -16 0"]);
    h.ed.undo();
    await h.settle();
    expect(h.ed.doc.files.length).toBe(1);
  });

  it("inlines a copy: its parts where it put them, selected; the submodel stays", async () => {
    const h = await open(MODEL);
    const before = placed(h);
    h.ed.select([h.id(2)]);
    expect(h.ed.inlineSelection()).toBe(2);
    await h.settle();
    expect(placed(h)).toEqual(before);
    expect(h.parts()).toEqual(["14 3001.dat @ 0 0 0", "16 wheel.ldr @ 100 0 0", "4 3005.dat @ -100 0 0", "1 3024.dat @ -100 -8 0"]);
    expect(h.ed.selection.size).toBe(2);
    expect(h.ed.submodels()).toEqual([{ name: "wheel.ldr", key: "wheel.ldr", uses: 1 }]);
    // Nothing to inline in a plain part.
    h.ed.select([h.id(0)]);
    expect(h.ed.inlineSelection()).toBe(0);
  });

  it("renames a submodel and its references, refusing a name in use", async () => {
    const h = await open(
      ldr("0 FILE main.ldr", at(16, 0, 0, 0, "a.ldr"), "0 NOFILE", "0 FILE a.ldr", "0 NOFILE", "0 FILE b.ldr", "0 NOFILE"),
    );
    expect(h.ed.renameSubmodel("a.ldr", "B")).toBe("There is already a file called b.ldr.");
    expect(h.ed.submodelNameProblem("a.ldr", "")).toBe("A name is needed.");
    expect(h.ed.renameSubmodel("a.ldr", "Arm")).toBeNull();
    await h.settle();
    expect(h.refs()[0].file).toBe("Arm.ldr");
    expect(h.ed.submodels().map((s) => s.name)).toEqual(["Arm.ldr", "b.ldr"]);
  });

  it("reorders, deletes and edits submodels", async () => {
    const h = await open(
      ldr(
        "0 FILE main.ldr",
        at(16, 0, 0, 0, "a.ldr"),
        at(16, 50, 0, 0, "a.ldr"),
        "0 NOFILE",
        "0 FILE a.ldr",
        "0 NOFILE",
        "0 FILE b.ldr",
        "0 NOFILE",
      ),
    );
    h.ed.moveSubmodel("b.ldr", -1);
    await h.settle();
    expect(h.ed.submodels().map((s) => s.key)).toEqual(["b.ldr", "a.ldr"]);
    h.ed.moveSubmodel("b.ldr", -1); // already first
    expect(h.ed.history.undoLabel).toBe("Reorder Submodels");
    expect(h.ed.editSubmodel("b.ldr")).toBe(false); // unused: no copy to edit in
    expect(h.ed.editSubmodel("a.ldr")).toBe(true);
    expect(h.ed.context).toEqual([h.id(0)]);
    h.ed.leaveSubmodel();
    h.ed.deleteSubmodel("a.ldr");
    await h.settle();
    expect(h.refs()).toEqual([]);
    expect(h.ed.submodels().map((s) => s.key)).toEqual(["b.ldr"]);
    h.ed.undo();
    await h.settle();
    expect(h.refs().length).toBe(2);
    expect(h.ed.submodels().map((s) => s.key)).toEqual(["b.ldr", "a.ldr"]);
  });

  it("clones one copy of a submodel so it can be edited apart from the others", async () => {
    const h = await open(MODEL);
    expect(h.ed.cloneSubmodelCopy(h.id(0))).toBeNull(); // a part
    expect(h.ed.cloneSubmodelCopy(h.id(2))).toBe("wheel (2).ldr");
    await h.settle();
    expect(h.refs().map((r) => r.file)).toEqual(["3001.dat", "wheel.ldr", "wheel (2).ldr"]);
    expect(h.parts("wheel (2).ldr")).toEqual(h.parts("wheel.ldr"));
    expect(h.ed.cloneSubmodel("wheel.ldr")).toBe("wheel (3).ldr");
    await h.settle();
    expect(h.ed.submodels().find((s) => s.key === "wheel (3).ldr")?.uses).toBe(0);
  });

  it("moves parts into a submodel copy, keeping where they are and the colour they showed", async () => {
    const h = await open(MODEL);
    const before = placed(h);
    // Out of the red copy into the main model: its colour-16 brick showed red, and stays red.
    h.ed.enterSubmodel(h.id(2));
    const inner = h.id(0, "wheel.ldr");
    expect(h.ed.moveRefsInto([inner], { path: [] })).toBeNull();
    await h.settle();
    expect(h.parts().at(-1)).toBe("4 3005.dat @ -100 0 0");
    expect(h.ed.history.undoLabel).toBe("Move Part to Submodel");
    // It left the submodel's file, so the other copy lost it too.
    expect(placed(h).filter((p) => p.includes("3005.dat"))).toEqual(["4 3005.dat @ -100 0 0"]);
    h.ed.undo();
    await h.settle();
    expect(placed(h)).toEqual(before);
  });

  it("moves parts from the model into a copy, in the copy's space", async () => {
    const h = await open(MODEL);
    h.ed.select([h.id(0)]);
    expect(h.ed.moveRefsInto([h.id(0)], { path: [h.id(1)] })).toBeNull();
    await h.settle();
    expect(h.parts("wheel.ldr").at(-1)).toBe("14 3001.dat @ -100 0 0");
    expect(h.ed.selection.size).toBe(0);
  });

  it("won't move a submodel into itself, or parts into the file they are in", async () => {
    const h = await open(MODEL);
    expect(h.ed.moveRefsInto([h.id(1)], { path: [h.id(2)] })).toBe("wheel can't go into wheel: it would contain itself.");
    expect(h.ed.moveRefsInto([h.id(0)], { path: [] })).toBe("They are in that file already: drag them within it to reorder them.");
    expect(h.ed.history.canUndo).toBe(false);
  });

  it("reorders parts in the list by drag and drop", async () => {
    const h = await open(MODEL);
    const ids = h.refs().map((r) => r.id);
    h.ed.moveRefs([ids[0]], { before: ids[2] });
    await h.settle();
    expect(h.refs().map((r) => r.id)).toEqual([ids[1], ids[0], ids[2]]);
    expect(h.ed.history.undoLabel).toBe("Move Part in List");
  });
});
