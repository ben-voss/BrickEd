// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";
import { Vector3 } from "three";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import { Editor } from "@renderer/editor/Editor";
import { at, ldr, open } from "./harness";

const TWO = ldr(at(4, 0, 0, 0, "3001.dat"), at(1, 80, 0, 0, "3001.dat"));
const WHEELS = ldr(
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

describe("Editor documents", () => {
  it("is pristine until touched, dirty after an edit, and clean once saved", async () => {
    const ed = new Editor();
    await ed.newDocument();
    expect(ed.pristine).toBe(true);
    await ed.addPartAt("3001.dat", 4, 0, 0);
    expect(ed.pristine).toBe(false);
    expect(ed.dirty).toBe(true);
    ed.saved("/models/House.ldr");
    expect(ed.dirty).toBe(false);
    expect(ed.name).toBe("House.ldr");
    expect(ed.path).toBe("/models/House.ldr");
    ed.undo();
    expect(ed.dirty).toBe(true);
  });

  it("opening a file starts afresh: no selection, context, hidden parts, step or history", async () => {
    const h = await open(WHEELS);
    h.ed.enterSubmodel(h.id(1));
    h.ed.selectAll();
    h.ed.hideSelected();
    h.ed.setStep(1);
    h.ed.deleteSelection();
    await h.ed.open(TWO, "two.ldr", "/two.ldr");
    expect(h.ed.context).toEqual([]);
    expect(h.ed.selection.size).toBe(0);
    expect(h.ed.hiddenCount).toBe(0);
    expect(h.ed.currentStep).toBeNull();
    expect(h.ed.history.canUndo).toBe(false);
    expect(h.ed.partCount).toBe(2);
  });

  it("writes the document back as it was read until it is edited", async () => {
    const h = await open(WHEELS);
    expect(h.ed.text).toBe(WHEELS);
  });
});

describe("Editor edits", () => {
  it("deletes the selection as one undo step, named for how many", async () => {
    const h = await open(TWO);
    h.ed.deleteSelection(); // nothing selected
    expect(h.ed.history.canUndo).toBe(false);
    h.ed.select([h.id(0)]);
    h.ed.deleteSelection();
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Delete Part");
    expect(h.parts()).toEqual(["1 3001.dat @ 80 0 0"]);
    h.ed.undo();
    h.ed.selectAll();
    h.ed.deleteSelection();
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Delete Parts");
    expect(h.refs()).toEqual([]);
    h.ed.undo();
    h.ed.redo();
    expect(h.refs()).toEqual([]);
  });

  it("deletes a part inside a submodel from its file, so from every copy", async () => {
    const h = await open(WHEELS);
    expect(h.ed.partCount).toBe(5);
    const plate = h.id(1, "wheel.ldr");
    expect(h.ed.fileOfRef(plate)).toBe("3024.dat");
    h.ed.deleteRefs([plate, 99999]);
    await h.settle();
    expect(h.ed.partCount).toBe(3);
    expect(h.ed.fileOfRef(plate)).toBeNull();
  });

  it("recolours the selection", async () => {
    const h = await open(TWO);
    h.ed.selectAll();
    h.ed.recolourSelection(14);
    await h.settle();
    expect(h.refs().map((r) => r.color)).toEqual([14, 14]);
    expect(h.ed.history.undoLabel).toBe("Change Colour");
  });

  it("adds a part where it is dropped: on the ground under the model, on the grid, selected", async () => {
    const h = await open(TWO);
    h.viewer.planePoint = new Vector3(33, 0, -7);
    await h.ed.addPartAt("3005.dat", 2, 500, 300);
    // The floor is the model's underside (y 24); the 1 x 1 brick (24 high) stands on it.
    expect(h.parts().at(-1)).toBe("2 3005.dat @ 30 0 -10");
    expect([...h.ed.selection]).toEqual([h.refs().at(-1)!.id]);
    expect(h.ed.history.undoLabel).toBe("Add Part");
  });

  it("adds a part on top of the part under the pointer", async () => {
    const h = await open(TWO);
    h.viewer.pickResult = { key: String(h.id(1)), point: new Vector3(70, 0, 0) };
    await h.ed.addPartAt("3024.dat", 2, 500, 300);
    expect(h.parts().at(-1)).toBe("2 3024.dat @ 70 -8 0");
  });

  it("with collision detection, lifts a dropped part until it is clear", async () => {
    const h = await open(TWO);
    h.ed.grid = { ...h.ed.grid, collide: true };
    h.viewer.planePoint = new Vector3(0, 0, 0);
    await h.ed.addPartAt("3005.dat", 2, 500, 300);
    // On the floor it would be inside the red brick: one brick height up, it is on top.
    expect(h.parts().at(-1)).toBe("2 3005.dat @ 0 -24 0");
  });

  it("does nothing when the drop lands nowhere", async () => {
    const h = await open(TWO);
    h.viewer.planePoint = null;
    await h.ed.addPartAt("3005.dat", 2, 500, 300);
    expect(h.refs().length).toBe(2);
  });
});

describe("Editor clipboard", () => {
  it("copies nothing with nothing selected", async () => {
    const h = await open(TWO);
    expect(h.ed.copySelection()).toBeNull();
    expect(h.ed.cutSelection()).toBeNull();
  });

  it("cuts the selection, and pastes it back on top of where it was, selected", async () => {
    const h = await open(TWO);
    h.ed.select([h.id(0)]);
    const text = h.ed.cutSelection()!;
    await h.settle();
    expect(text).toContain("3001.dat");
    expect(h.ed.history.undoLabel).toBe("Cut");
    expect(h.refs().length).toBe(1);
    expect(await h.ed.paste(text, null)).toBe(1);
    // A 2 x 4 is 24 high: it goes a brick up.
    expect(h.parts().at(-1)).toBe("4 3001.dat @ 0 -24 0");
    expect([...h.ed.selection]).toEqual([h.refs().at(-1)!.id]);
    expect(h.ed.history.undoLabel).toBe("Paste Part");
  });

  it("pastes where the pointer is, keeping the parts' layout and the grid", async () => {
    const h = await open(TWO);
    h.ed.selectAll();
    const text = h.ed.copySelection()!;
    h.viewer.planePoint = new Vector3(203, 0, 0);
    expect(await h.ed.paste(text, { clientX: 1, clientY: 1 })).toBe(2);
    // The pair's underside centre (40, 24, 0) goes to the point, in whole steps.
    expect(h.parts().slice(2)).toEqual(["4 3001.dat @ 160 0 0", "1 3001.dat @ 240 0 0"]);
    expect(h.ed.history.undoLabel).toBe("Paste Parts");
  });

  it("pastes a submodel copy into another document, bringing its file", async () => {
    const from = await open(WHEELS);
    from.ed.select([from.id(1)]);
    const text = from.ed.copySelection()!;
    const to = await open(TWO);
    expect(await to.ed.paste(text, null)).toBe(1);
    expect(to.ed.submodels().map((s) => s.name)).toEqual(["wheel.ldr"]);
    expect(to.parts("wheel.ldr")).toEqual(from.parts("wheel.ldr"));
    // Into itself: left out.
    from.ed.enterSubmodel(from.id(1));
    expect(await from.ed.paste(text, null)).toBe(0);
  });

  it("gives each flexible part pasted a path file of its own, in this document and another", async () => {
    const h = await open(ldr(at(1, 200, 0, 0, "3001.dat")));
    h.viewer.descriptions["14653-f1.dat"] = "Technic Pneumatic Tube  5L";
    await h.ed.addPartAt("14653-f1.dat", 4, 1, 1);
    await h.settle();
    const tube = h.refs().at(-1)!;
    expect(tube.file).toBe("14653-f1-flex-1.ldr");
    h.ed.select([tube.id]);
    const text = h.ed.copySelection()!;
    // Pasted twice: two new files, copies of the first, each used once.
    await h.ed.paste(text, null);
    await h.ed.paste(text, null);
    await h.settle();
    const flex = h.refs().filter((r) => r.file.includes("-flex-"));
    expect(flex.map((r) => r.file)).toEqual(["14653-f1-flex-1.ldr", "14653-f1-flex-2.ldr", "14653-f1-flex-3.ldr"]);
    const fileOf = (name: string) => h.ed.doc.files.find((f) => f.name === name)!;
    const body = (name: string) =>
      fileOf(name)
        .lines.filter((l) => l.kind === "raw" && !/^0 Name:/.test(l.text))
        .map((l) => (l.kind === "raw" ? l.text : ""));
    expect(body("14653-f1-flex-2.ldr")).toEqual(body("14653-f1-flex-1.ldr"));
    expect(fileOf("14653-f1-flex-3.ldr").lines).toContainEqual({ kind: "raw", text: "0 Name: 14653-f1-flex-3.ldr" });
    // Its generated parts have ids of their own (each copy is a separate thing).
    const ids = h.ed.doc.files.flatMap((f) => f.lines.flatMap((l) => (l.kind === "ref" ? [l.id] : [])));
    expect(new Set(ids).size).toBe(ids.length);
    // Undo takes the paste's file with it.
    h.ed.undo();
    await h.settle();
    expect(h.ed.doc.files.map((f) => f.name)).not.toContain("14653-f1-flex-3.ldr");
    expect(h.ed.partsList("model").find((p) => p.part === "14653-f1.dat")?.count).toBe(2);

    // Into another document: a file of its own there too, and nothing else.
    const to = await open(TWO);
    expect(await to.ed.paste(text, null)).toBe(1);
    expect(to.ed.doc.files.map((f) => f.name)).toEqual(["model.mpd", "14653-f1-flex-1.ldr"]);
    expect(to.refs().at(-1)!.file).toBe("14653-f1-flex-1.ldr");
  });

  it("adds another copy of a submodel", async () => {
    const h = await open(WHEELS);
    expect(await h.ed.addSubmodelCopy("wheel.ldr")).toBe(true);
    expect(h.ed.submodels()[0].uses).toBe(3);
    expect(await h.ed.addSubmodelCopy("nothing.ldr")).toBe(false);
  });
});

describe("Editor hiding", () => {
  it("hides the selection, others, or one copy; hidden things aren't drawn or selected", async () => {
    const h = await open(WHEELS);
    const [brick, plain, red] = [h.id(0), h.id(1), h.id(2)];
    h.ed.select([plain]);
    h.ed.hideSelected();
    await h.settle();
    expect(h.ed.hiddenCount).toBe(1);
    expect(h.ed.selection.size).toBe(0);
    // Hiding a copy hides what is in it.
    const inner = `${plain}/${h.id(0, "wheel.ldr")}`;
    expect(h.ed.isHidden(inner)).toBe(true);
    expect(h.ed.isHiddenItself(inner)).toBe(false);
    expect(h.viewer.boundsOf([inner]).isEmpty()).toBe(true);
    h.ed.select([brick]);
    h.ed.hideOthers();
    await h.settle();
    expect(h.ed.isHidden(String(red))).toBe(true);
    expect(h.ed.isShown(String(brick))).toBe(true);
    expect([...h.ed.selection]).toEqual([brick]);
    h.ed.showAll();
    await h.settle();
    expect(h.ed.hiddenCount).toBe(0);
    h.ed.setHidden(String(brick), true);
    expect(h.ed.selection.size).toBe(0);
    h.ed.setHidden(String(brick), false);
    expect(h.ed.hiddenCount).toBe(0);
    // Hiding isn't an edit.
    expect(h.ed.history.canUndo).toBe(false);
  });
});

describe("Editor parts lists", () => {
  it("counts the whole model, the submodel being edited, the selection, or the step shown", async () => {
    const h = await open(
      ldr(
        "0 FILE main.ldr",
        at(14, 0, 0, 0, "3001.dat"),
        "0 STEP",
        at(16, 100, 0, 0, "wheel.ldr"),
        at(4, -100, 0, 0, "wheel.ldr"),
        "0 NOFILE",
        "0 FILE wheel.ldr",
        at(16, 0, 0, 0, "3005.dat"),
        at(1, 0, -8, 0, "3024.dat"),
        "0 NOFILE",
      ),
    );
    const sorted = (l: { part: string; color: number; count: number }[]) => l.map((e) => `${e.count} × ${e.color} ${e.part}`).sort();
    expect(sorted(h.ed.partsList("model"))).toEqual(["1 × 14 3001.dat", "1 × 4 3005.dat", "1 × 7 3005.dat", "2 × 1 3024.dat"]);
    expect(h.ed.partsList("step")).toEqual([]); // all steps shown
    h.ed.select([h.id(0)]);
    expect(sorted(h.ed.partsList("selection"))).toEqual(["1 × 14 3001.dat"]);
    h.ed.enterSubmodel(h.id(2));
    expect(sorted(h.ed.partsList("submodel"))).toEqual(["1 × 1 3024.dat", "1 × 4 3005.dat"]);
    h.ed.leaveSubmodel();
    h.ed.setStep(1); // the wheel's own step
    await h.settle();
    h.ed.setStep(3); // the main model's second step: both wheels go on
    await h.settle();
    expect(sorted(h.ed.partsList("step"))).toEqual(["1 × 4 3005.dat", "1 × 7 3005.dat", "2 × 1 3024.dat"]);
  });
});

describe("Editor view state", () => {
  it("puts back what was hidden, the submodel being edited, the selection and the step, by position", async () => {
    const a = await open(WHEELS);
    a.ed.select([a.id(0)]);
    a.ed.hideSelected();
    a.ed.enterSubmodel(a.id(2));
    a.ed.select([a.id(1, "wheel.ldr")]);
    const state = a.ed.viewState();
    expect(state).toEqual({ hidden: ["0"], context: [2], selection: [1], shownStep: null });

    const b = await open(WHEELS); // new ids
    b.ed.applyViewState(state);
    await b.settle();
    expect(b.ed.isHidden(String(b.id(0)))).toBe(true);
    expect(b.ed.context).toEqual([b.id(2)]);
    expect([...b.ed.selection]).toEqual([b.id(1, "wheel.ldr")]);
  });

  it("leaves out what no longer fits the document", async () => {
    const h = await open(TWO);
    h.ed.applyViewState({ hidden: ["7"], context: [5], selection: [0, 9], shownStep: { file: "gone.ldr", step: 2 } });
    await h.settle();
    expect(h.ed.hiddenCount).toBe(0);
    expect(h.ed.context).toEqual([]);
    expect([...h.ed.selection]).toEqual([h.id(0)]);
    expect(h.ed.currentStep).toBeNull();
  });
});

describe("Editor substitutes", () => {
  it("replaces only the substitutes chosen, as one undo step", async () => {
    const h = await open(ldr(at(4, 0, 0, 0, "old.dat"), at(1, 80, 0, 0, "alias.dat"), at(2, 0, 0, 80, "old.dat")));
    const subs = new Map([
      ["old.dat", { kind: "moved" as const, file: "new.dat", color: 16, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] }],
      ["alias.dat", { kind: "alias" as const, file: "3001.dat", color: 16, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -8, 0] }],
    ]);
    expect(h.ed.replaceSubstitutes(subs, new Set(["old.dat"]))).toBe(2);
    await h.settle();
    expect(h.parts()).toEqual(["4 new.dat @ 0 0 0", "1 alias.dat @ 80 0 0", "2 new.dat @ 0 0 80"]);
    expect(h.ed.history.undoLabel).toBe("Replace Substitute Parts");
    expect(h.ed.replaceSubstitutes(subs, new Set(["nothing.dat"]))).toBe(0);
    expect(h.ed.replaceSubstitutes(subs)).toBe(1);
    await h.settle();
    expect(h.parts()[1]).toBe("1 3001.dat @ 80 -8 0");
    expect(h.ed.history.undoLabel).toBe("Replace Substitute Part");
  });
});
