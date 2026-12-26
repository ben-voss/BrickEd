// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument, writeDocument } from "@core/document/io";
import { flatten } from "@core/document/flatten";
import { refsOf } from "@core/document/Document";

describe("flatten", () => {
  it("expands submodels with composed transforms and inherited colour", () => {
    const text = [
      "0 FILE main.ldr",
      "1 4 100 0 0 1 0 0 0 1 0 0 0 1 sub.ldr",
      "1 1 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
      "0 FILE sub.ldr",
      "1 16 0 -24 0 0 0 1 0 1 0 -1 0 0 3003.dat",
      "1 2 10 0 0 1 0 0 0 1 0 0 0 1 3003.dat",
    ].join("\n");
    const doc = parseDocument(text, "m.mpd");
    const { placements } = flatten(doc);
    expect(placements.map((p) => [p.part, p.color, p.m[9], p.m[10]])).toEqual([
      ["3003.dat", 4, 100, -24],
      ["3003.dat", 2, 110, 0],
      ["3001.dat", 1, 0, 0],
    ]);
    const top = refsOf(doc.files[0]);
    expect(placements[0].top).toBe(top[0].id);
    expect(placements[0].key).toBe(`${top[0].id}/${refsOf(doc.files[1])[0].id}`);
    expect(new Set(placements.map((p) => p.key)).size).toBe(3);
  });

  it("treats files with geometry as embedded parts", () => {
    const text = ["0 FILE main.ldr", "1 4 0 0 0 1 0 0 0 1 0 0 0 1 custom.dat", "0 FILE custom.dat", "3 16 0 0 0 10 0 0 0 0 10"].join("\n");
    const { placements, embedded } = flatten(parseDocument(text, "m.mpd"));
    expect(placements.map((p) => p.part)).toEqual(["custom.dat"]);
    expect([...embedded.keys()]).toEqual(["custom.dat"]);
  });

  describe("texmaps in a model or submodel", () => {
    const text = [
      "0 FILE main.ldr",
      "1 4 100 0 0 1 0 0 0 1 0 0 0 1 sub.ldr",
      "0 !TEXMAP NEXT PLANAR 0 0 0 10 0 0 0 0 10 next.png",
      "1 1 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
      "1 1 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
      "0 FILE sub.ldr",
      '0 !TEXMAP START PLANAR -10 0 -10 10 0 -10 -10 0 10 "my pic.png"',
      "1 16 0 -24 0 1 0 0 0 1 0 0 0 1 3003.dat",
      "0 !TEXMAP FALLBACK",
      "1 16 0 0 0 1 0 0 0 1 0 0 0 1 3005.dat",
      "0 !TEXMAP END",
      "1 16 0 0 0 1 0 0 0 1 0 0 0 1 3004.dat",
    ].join("\n");
    const { placements, generated } = flatten(parseDocument(text, "m.mpd"));

    it("draws each copy under one from a part that lays it on, in the copy's own space", () => {
      expect(placements.map((p) => [p.part, !!p.drawn])).toEqual([
        ["3003.dat", true],
        ["3004.dat", false],
        ["3001.dat", true],
        ["3001.dat", false],
      ]);
      const sub = generated.get(placements[0].drawn!)!;
      // Its points less the copy's place (100, -24, 0) in the model.
      expect(sub.split("\n")).toEqual([
        '0 !TEXMAP START PLANAR -10 24 -10 10 24 -10 -10 24 10 "my pic.png"',
        "1 16 0 0 0 1 0 0 0 1 0 0 0 1 3003.dat",
        "0 !TEXMAP END",
        "",
      ]);
      expect(generated.get(placements[2].drawn!)).toContain('START PLANAR 0 0 0 10 0 0 0 0 10 "next.png"');
      expect(generated.size).toBe(2);
    });

    it("places the parts after 0 !:, and writes them back so, edited or not", () => {
      const doc = parseDocument(
        [
          "0 FILE main.ldr",
          "0 !TEXMAP START PLANAR 0 0 0 10 0 0 0 0 10 a.png",
          "0 !: 1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
          "0 !TEXMAP END",
          "",
        ].join("\n"),
        "m.mpd",
      );
      const flat = flatten(doc);
      expect(flat.placements.map((p) => [p.part, p.color, !!p.drawn])).toEqual([["3001.dat", 4, true]]);
      const ref = refsOf(doc.files[0])[0];
      expect(ref.texmapOnly).toBe(true);
      expect(writeDocument(doc)).toContain("\n0 !: 1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n");
      ref.m = [...ref.m.slice(0, 9), 20, 0, 0];
      ref.raw = null;
      expect(writeDocument(doc)).toContain("\n0 !: 1 4 20 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n");
    });

    it("ends the texmaps at a STEP", () => {
      const doc = parseDocument(
        [
          "0 FILE main.ldr",
          "0 !TEXMAP START PLANAR 0 0 0 10 0 0 0 0 10 a.png",
          "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
          "0 STEP",
          "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3002.dat",
          "0 !TEXMAP END",
          "",
        ].join("\n"),
        "m.mpd",
      );
      expect(flatten(doc).placements.map((p) => [p.part, !!p.drawn])).toEqual([
        ["3001.dat", true],
        ["3002.dat", false],
      ]);
    });

    it("leaves out the fallback", () => {
      expect(placements.some((p) => p.part === "3005.dat")).toBe(false);
    });

    it("without the image, draws the fallback in place of the 0 !: lines, the rest plain", () => {
      const doc = parseDocument(
        [
          "0 FILE main.ldr",
          "0 !TEXMAP START PLANAR 0 0 0 10 0 0 0 0 10 gone.png",
          "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
          "0 !: 1 4 0 0 0 1 0 0 0 1 0 0 0 1 3002.dat",
          "0 !TEXMAP FALLBACK",
          "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3003.dat",
          "0 !TEXMAP END",
          "",
        ].join("\n"),
        "m.mpd",
      );
      const drawn = (missing: boolean) =>
        flatten(doc, undefined, (n) => missing && n === "gone.png").placements.map((p) => [p.part, !!p.drawn]);
      expect(drawn(false)).toEqual([
        ["3001.dat", true],
        ["3002.dat", true],
      ]);
      expect(drawn(true)).toEqual([
        ["3001.dat", false],
        ["3003.dat", false],
      ]);
    });

    it("gives copies the same way under the same texmap the same part", () => {
      const twice = text.replace(
        "1 16 0 -24 0 1 0 0 0 1 0 0 0 1 3003.dat",
        "1 16 0 -24 0 1 0 0 0 1 0 0 0 1 3003.dat\n1 16 0 -24 0 1 0 0 0 1 0 0 0 1 3003.dat",
      );
      const flat = flatten(parseDocument(twice, "m.mpd"));
      expect(flat.placements[0].drawn).toBe(flat.placements[1].drawn);
    });
  });

  it("shows a part file opened on its own as one copy", () => {
    const { placements } = flatten(parseDocument("0 Brick\n0 !LDRAW_ORG Part\n3 16 0 0 0 1 0 0 0 0 1\n", "x.dat"));
    expect(placements.length).toBe(1);
    expect(placements[0].part).toBe("x.dat");
  });
});
