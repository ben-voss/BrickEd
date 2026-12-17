// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument } from "@core/document/io";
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

  it("shows a part file opened on its own as one copy", () => {
    const { placements } = flatten(parseDocument("0 Brick\n0 !LDRAW_ORG Part\n3 16 0 0 0 1 0 0 0 0 1\n", "x.dat"));
    expect(placements.length).toBe(1);
    expect(placements[0].part).toBe("x.dat");
  });
});
