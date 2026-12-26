// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument, writeDocument } from "@core/document/io";
import { findFile, mainFile, refsOf } from "@core/document/Document";
import { clipboardText, filesUsedBy, parseClipboard, planPaste, readClipboard, wouldContainItself } from "@core/document/clipboard";
import { Compound, History, InsertFiles, InsertRefs } from "@core/document/history";
import { flatten } from "@core/document/flatten";

const TEXT = [
  "0 FILE main.ldr",
  "1 16 100 0 0 1 0 0 0 1 0 0 0 1 car.ldr",
  "1 4 0 -24 20 1 0 0 0 1 0 0 0 1 3001.dat",
  "0 FILE car.ldr",
  "0 Name: car.ldr",
  "1 16 0 20 0 1 0 0 0 1 0 0 0 1 wheels.ldr",
  "1 1 0 0 0 1 0 0 0 1 0 0 0 1 3020.dat",
  "0 FILE wheels.ldr",
  "1 0 10 0 0 1 0 0 0 1 0 0 0 1 3641.dat",
  "",
].join("\n");

const setup = () => {
  const doc = parseDocument(TEXT, "main.ldr");
  const [car, brick] = refsOf(mainFile(doc));
  return { doc, car, brick };
};

describe("clipboard", () => {
  it("copies plain parts as bare LDraw lines, unedited ones as written", () => {
    const { doc, brick } = setup();
    const text = clipboardText(doc, [brick], "doc-a");
    expect(text).toBe("1 4 0 -24 20 1 0 0 0 1 0 0 0 1 3001.dat\n");
    expect(parseClipboard(text)).toEqual([{ color: 4, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -24, 20], file: "3001.dat" }]);
  });

  it("copies a submodel with its files, at every depth", () => {
    const { doc, car } = setup();
    expect(filesUsedBy(doc, [car]).map((f) => f.key)).toEqual(["car.ldr", "wheels.ldr"]);
    const text = clipboardText(doc, [car], "doc-a");
    expect(text.split("\n").slice(0, 3)).toEqual([
      "0 // BrickEd: copied from document doc-a",
      "1 16 100 0 0 1 0 0 0 1 0 0 0 1 car.ldr",
      "0 FILE car.ldr",
    ]);
    const c = readClipboard(text);
    expect(c.source).toBe("doc-a");
    expect(c.refs).toHaveLength(1);
    expect(c.files.map((f) => f.name)).toEqual(["car.ldr", "wheels.ldr"]);
    expect(refsOf(c.files[0]).map((r) => r.file)).toEqual(["wheels.ldr", "3020.dat"]);
  });

  it("takes reference lines from any text, and nothing from text without them", () => {
    expect(parseClipboard("0 a comment\r\n1 1 0 0 0 1 0 0 0 1 0 0 0 1 3003.dat\r\n2 24 0 0 0 1 1 1\r\n")).toHaveLength(1);
    expect(parseClipboard("hello")).toEqual([]);
    expect(parseClipboard("")).toEqual([]);
  });

  it("knows when a submodel would end up inside itself", () => {
    const { doc } = setup();
    expect(wouldContainItself(doc, "car.ldr", "car.ldr")).toBe(true); // directly
    expect(wouldContainItself(doc, "wheels.ldr", "car.ldr")).toBe(true); // car contains wheels
    expect(wouldContainItself(doc, "wheels.ldr", "main.ldr")).toBe(true);
    expect(wouldContainItself(doc, "car.ldr", "wheels.ldr")).toBe(false);
    expect(wouldContainItself(doc, "car.ldr", "3001.dat")).toBe(false);
  });
});

describe("pasting submodels", () => {
  it("into another document: the files arrive, and undo takes them away again", () => {
    const { doc: a, car } = setup();
    const text = clipboardText(a, [car], "doc-a");
    const b = parseDocument("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n", "other.ldr"); // a plain .ldr
    const plan = planPaste(b, readClipboard(text), "doc-b");
    expect(plan.renamed.size).toBe(0);
    expect(plan.files.map((f) => f.key)).toEqual(["car.ldr", "wheels.ldr"]);

    const history = new History(() => b);
    history.apply(new Compound("Paste", [new InsertFiles("Paste", plan.files), new InsertRefs("Paste", "other.ldr", plan.refs)]));
    // Drawn whole: the main brick, plus the car's plate and its wheel.
    expect(
      flatten(b)
        .placements.map((p) => p.part)
        .sort(),
    ).toEqual(["3001.dat", "3020.dat", "3641.dat"]);
    // Saved as an MPD, the main model first.
    const saved = writeDocument(b);
    expect(saved.split("\n")[0]).toBe("0 FILE other.ldr");
    expect(parseDocument(saved, "other.ldr").files.map((f) => f.key)).toEqual(["other.ldr", "car.ldr", "wheels.ldr"]);

    history.undo();
    expect(b.files.map((f) => f.key)).toEqual(["other.ldr"]);
    expect(writeDocument(b)).toBe("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n");
  });

  it("with the images its texmaps use: they arrive too, and an image of that name the document has is kept", () => {
    const a = parseDocument(
      [
        "0 FILE main.ldr",
        "1 16 0 0 0 1 0 0 0 1 0 0 0 1 printed.dat",
        "0 FILE printed.dat",
        "0 !LDRAW_ORG Unofficial_Part",
        "0 !TEXMAP START PLANAR 0 0 0 10 0 0 0 0 10 pic.png",
        "0 !: 4 16 0 0 0 10 0 0 10 0 10 0 0 10",
        "0 !TEXMAP END",
        "0 FILE unused.png",
        "0 !DATA START",
        "0 !:QUFBQQ==",
        "0 !DATA END",
        "0 !DATA pic.png",
        "0 !: QkJCQg==",
        "",
      ].join("\n"),
      "main.ldr",
    );
    const text = clipboardText(a, refsOf(mainFile(a)), "doc-a");
    const content = readClipboard(text);
    expect(content.files.map((f) => f.key)).toEqual(["printed.dat", "pic.png"]);
    const b = parseDocument("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n", "other.ldr");
    expect(planPaste(b, content, "doc-b").files.map((f) => f.key)).toEqual(["printed.dat", "pic.png"]);
    // A document with its own pic.png keeps it (the texmap names it; nothing to rename).
    const c = parseDocument(["0 FILE c.ldr", "0 !DATA pic.png", "0 !: Q0NDQw==", ""].join("\n"), "c.ldr");
    expect(planPaste(c, content, "doc-c").files.map((f) => f.key)).toEqual(["printed.dat"]);
  });

  it("back into the same document: its own files are used, edits since copying included", () => {
    const { doc, car } = setup();
    const text = clipboardText(doc, [car], "doc-a");
    refsOf(findFile(doc, "car.ldr")!)[1].color = 2; // edited after copying
    const plan = planPaste(doc, readClipboard(text), "doc-a");
    expect(plan.files).toEqual([]);
    expect(plan.refs[0].file).toBe("car.ldr");
  });

  it("into another document with a different file of the same name: added renamed, references follow", () => {
    const { doc: a, car } = setup();
    const text = clipboardText(a, [car], "doc-a");
    const b = parseDocument(
      ["0 FILE b.ldr", "1 16 0 0 0 1 0 0 0 1 0 0 0 1 wheels.ldr", "0 FILE wheels.ldr", "1 0 0 0 0 1 0 0 0 1 0 0 0 1 3005.dat", ""].join(
        "\n",
      ),
      "b.ldr",
    );
    const plan = planPaste(b, readClipboard(text), "doc-b");
    expect([...plan.renamed]).toEqual([["wheels.ldr", "wheels (2).ldr"]]);
    expect(plan.files.map((f) => f.name)).toEqual(["car.ldr", "wheels (2).ldr"]);
    expect(plan.files[1].header).toBe("0 FILE wheels (2).ldr");
    expect(refsOf(plan.files[0]).map((r) => r.file)).toEqual(["wheels (2).ldr", "3020.dat"]); // the car uses its own wheels
    expect(findFile(b, "wheels.ldr")!.lines).toHaveLength(1); // b's wheels untouched
  });

  it("into another document with the same file: reused, not duplicated", () => {
    const { doc: a, car } = setup();
    const text = clipboardText(a, [car], "doc-a");
    const b = parseDocument(["0 FILE b.ldr", "0 FILE wheels.ldr", "1 0 10 0 0 1 0 0 0 1 0 0 0 1 3641.dat", ""].join("\n"), "b.ldr");
    const plan = planPaste(b, readClipboard(text), "doc-b");
    expect(plan.files.map((f) => f.key)).toEqual(["car.ldr"]);
    expect(plan.renamed.size).toBe(0);
  });
});
