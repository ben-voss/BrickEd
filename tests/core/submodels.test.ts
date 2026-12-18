// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument, writeDocument } from "@core/document/io";
import { Compound, History, InsertFiles, InsertRefs, RemoveRefs } from "@core/document/history";
import { findFile, refsOf } from "@core/document/Document";
import {
  cloneFile,
  freeName,
  freeSubmodelName,
  inlinedRefs,
  MoveFile,
  nameProblem,
  newSubmodelFile,
  pathToCopy,
  RemoveFile,
  RenameFile,
  RepointRef,
  submodelFiles,
  usesOf,
  withExtension,
} from "@core/document/submodels";

const TEXT = [
  "0 FILE main.ldr",
  "0 Main",
  "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
  "1 16 100 0 0 0 0 1 0 1 0 -1 0 0 Wing.ldr",
  "1 2 -100 0 0 1 0 0 0 1 0 0 0 1 Wing.ldr",
  "0 NOFILE",
  "0 FILE Wing.ldr",
  "0 Wing",
  "0 Name: Wing.ldr",
  "1 16 10 0 0 1 0 0 0 1 0 0 0 1 3003.dat",
  "1 1 0 -24 0 1 0 0 0 1 0 0 0 1 Flap.ldr",
  "0 NOFILE",
  "0 FILE Flap.ldr",
  "1 14 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat",
  "0 NOFILE",
  "",
].join("\n");

const setup = () => {
  const doc = parseDocument(TEXT, "main.ldr");
  return { doc, history: new History(() => doc) };
};

describe("submodels", () => {
  it("lists submodels, their uses, and the path to a copy", () => {
    const { doc } = setup();
    expect(submodelFiles(doc).map((f) => f.name)).toEqual(["Wing.ldr", "Flap.ldr"]);
    expect(usesOf(doc, "wing.ldr")).toHaveLength(2);
    const main = refsOf(doc.files[0]);
    const wing = refsOf(findFile(doc, "Wing.ldr")!);
    expect(pathToCopy(doc, "wing.ldr")).toEqual([main[1].id]);
    expect(pathToCopy(doc, "flap.ldr")).toEqual([main[1].id, wing[1].id]);
  });

  it("names: free ones, extensions, and clashes", () => {
    const { doc } = setup();
    expect(freeSubmodelName(doc)).toBe("Submodel.ldr");
    expect(freeSubmodelName(doc, "Wing")).toBe("Wing 2.ldr");
    expect(withExtension(" Tail ")).toBe("Tail.ldr");
    expect(withExtension("Tail.LDR")).toBe("Tail.LDR");
    expect(nameProblem(doc, "flap.ldr", "wing")).toMatch(/already a file called Wing\.ldr/);
    expect(nameProblem(doc, "wing.ldr", "WING.ldr")).toBeNull(); // only its case
    expect(nameProblem(doc, "wing.ldr", "  ")).toMatch(/name is needed/);
    expect(nameProblem(doc, "wing.ldr", "Tail")).toBeNull();
  });

  it("renames a file, its header and Name line, and every reference; undo puts the text back", () => {
    const { doc, history } = setup();
    history.apply(new RenameFile("Rename", "wing.ldr", "Left Wing.ldr"));
    const text = writeDocument(doc);
    expect(text).toContain("0 FILE Left Wing.ldr");
    expect(text).toContain("0 Name: Left Wing.ldr");
    expect(text.split("\n").filter((l) => / Wing\.ldr$/.test(l) && !/Left Wing\.ldr$/.test(l))).toEqual([]);
    expect(usesOf(doc, "left wing.ldr")).toHaveLength(2);
    expect(findFile(doc, "Wing.ldr")).toBeUndefined();
    history.undo();
    expect(writeDocument(doc)).toBe(TEXT);
    history.redo();
    expect(writeDocument(doc)).toBe(text);
  });

  it("reorders files, keeping the main model first", () => {
    const { doc, history } = setup();
    history.apply(new MoveFile("Reorder", "flap.ldr", 1));
    expect(doc.files.map((f) => f.name)).toEqual(["main.ldr", "Flap.ldr", "Wing.ldr"]);
    history.undo();
    expect(writeDocument(doc)).toBe(TEXT);
    history.apply(new MoveFile("Reorder", "flap.ldr", 0));
    expect(doc.files[0].name).toBe("main.ldr");
  });

  it("deletes a submodel with its references, as one undo step", () => {
    const { doc, history } = setup();
    const ids = usesOf(doc, "flap.ldr").map((u) => u.ref.id);
    history.apply(new Compound("Delete", [new RemoveRefs("Delete", ids), new RemoveFile("Delete", "flap.ldr")]));
    expect(findFile(doc, "Flap.ldr")).toBeUndefined();
    expect(writeDocument(doc)).not.toContain("Flap.ldr");
    history.undo();
    expect(writeDocument(doc)).toBe(TEXT);
  });

  it("inlines a copy: its parts placed and coloured as the copy is", () => {
    const { doc } = setup();
    const [, turned, red] = refsOf(doc.files[0]);
    const wing = findFile(doc, "Wing.ldr")!;
    const a = inlinedRefs(wing, turned);
    // Colour 16 takes the copy's colour (16 here: it stays 16); others keep theirs.
    expect(a.map((r) => r.color)).toEqual([16, 1]);
    // (10, 0, 0) turned a quarter about Y (x -> -z), then moved by (100, 0, 0).
    expect(a[0].m.slice(9)).toEqual([100, 0, -10]);
    expect(inlinedRefs(wing, red).map((r) => r.color)).toEqual([2, 1]);
  });

  it("makes a submodel of references, with a reference to it, undoably", () => {
    const { doc, history } = setup();
    const main = doc.files[0];
    const brick = refsOf(main)[0];
    const file = newSubmodelFile(freeSubmodelName(doc), [{ color: brick.color, m: brick.m, file: brick.file }]);
    const ref = new InsertRefs("Make", main.key, [{ color: 16, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], file: file.name }], 1);
    history.apply(new Compound("Make", [new InsertFiles("Make", [file]), new RemoveRefs("Make", [brick.id]), ref]));
    const text = writeDocument(doc);
    expect(text).toContain("0 FILE Submodel.ldr\n0 Submodel\n0 Name: Submodel.ldr\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n0 NOFILE");
    // The reference takes the place of the first part moved.
    expect(refsOf(main).map((r) => r.file)).toEqual(["Submodel.ldr", "Wing.ldr", "Wing.ldr"]);
    history.undo();
    expect(writeDocument(doc)).toBe(TEXT);
    history.redo();
    expect(writeDocument(doc)).toBe(text);
  });
});

describe("cloning a submodel", () => {
  it("names the clone after the original, with a free number", () => {
    expect(freeName("Wing.ldr", new Set(["wing.ldr"]))).toBe("Wing (2).ldr");
    expect(freeName("Wing.ldr", new Set(["wing.ldr", "wing (2).ldr"]))).toBe("Wing (3).ldr");
  });

  it("copies the lines with new ids and the new name, sharing the submodels it uses", () => {
    const doc = parseDocument(TEXT, "main.ldr");
    const wing = findFile(doc, "Wing.ldr")!;
    const clone = cloneFile(doc, wing);
    expect(clone.name).toBe("Wing (2).ldr");
    expect(clone.key).toBe("wing (2).ldr");
    expect(clone.header).toBe("0 FILE Wing (2).ldr");
    expect(clone.lines.find((l) => l.kind === "raw" && l.text.startsWith("0 Name:"))).toEqual({
      kind: "raw",
      text: "0 Name: Wing (2).ldr",
    });
    const [a, b] = [refsOf(wing), refsOf(clone)];
    expect(b.map((r) => [r.color, r.m, r.file])).toEqual(a.map((r) => [r.color, r.m, r.file]));
    expect(b.some((r, i) => r.id === a[i].id || r.m === a[i].m)).toBe(false);
    // Editing the clone leaves the original as it was.
    b[0].color = 1;
    expect(refsOf(wing)[0].color).toBe(16);
  });

  it("points one copy at the clone, and back on undo", () => {
    const doc = parseDocument(TEXT, "main.ldr");
    const history = new History(() => doc);
    const second = refsOf(doc.files[0])[2];
    const clone = cloneFile(doc, findFile(doc, "Wing.ldr")!);
    history.apply(new Compound("Clone", [new InsertFiles("Clone", [clone]), new RepointRef("Clone", second.id, clone.name)]));
    expect(usesOf(doc, "wing.ldr").map((u) => u.ref.id)).toEqual([refsOf(doc.files[0])[1].id]);
    expect(usesOf(doc, "wing (2).ldr").map((u) => u.ref.id)).toEqual([second.id]);
    expect(writeDocument(doc)).toContain("1 2 -100 0 0 1 0 0 0 1 0 0 0 1 Wing (2).ldr");
    expect(writeDocument(doc)).toContain("0 FILE Wing (2).ldr");
    history.undo();
    expect(writeDocument(doc)).toBe(TEXT);
  });
});
