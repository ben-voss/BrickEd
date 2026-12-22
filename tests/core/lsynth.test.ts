// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument, writeDocument } from "@core/document/io";
import { flatten } from "@core/document/flatten";
import { partsList } from "@core/document/partsList";
import { lsynthConstraints } from "@core/document/lsynth";

const at = (color: number, x: number, part: string) => `1 ${color} ${x} 0 0 1 0 0 0 1 0 0 0 1 ${part}`;

/** A model with an LSynth hose in it, as LPub3D would leave it (made up here: parts stand in for what LSynth makes). */
const MODEL = [
  "0 With a hose",
  at(4, -80, "3001.dat"),
  "0 SYNTH BEGIN TECHNIC_PNEUMATIC_HOSE 16",
  "0 SYNTH SHOW",
  at(0, -40, "LS02.dat"),
  at(0, 40, "LS02.dat"),
  "0 SYNTH SYNTHESIZED BEGIN",
  at(16, -20, "3062b.dat"),
  at(16, 20, "3062b.dat"),
  "0 SYNTH SYNTHESIZED END",
  "0 SYNTH END",
  "0 SYNTH BEGIN ELECTRIC_POWER_FUNCTIONS_CABLE 0",
  at(0, 100, "LS01.dat"),
  "0 SYNTH END",
  at(1, 80, "3001.dat"),
  "",
].join("\n");

describe("LSynth blocks", () => {
  it("are drawn as LSynth made them: its constraints aren't parts of the model", () => {
    const doc = parseDocument(MODEL, "hose.ldr");
    expect(lsynthConstraints(doc.files[0]).size).toBe(3);
    const parts = flatten(doc).placements.map((p) => `${p.part} ${p.m[9]}`);
    expect(parts).toEqual(["3001.dat -80", "3062b.dat -20", "3062b.dat 20", "3001.dat 80"]);
    const list = partsList(flatten(doc).placements);
    expect(list.reduce((n, e) => n + e.count, 0)).toBe(4); // two bricks, and what LSynth made
    expect(partsList(flatten(doc).placements).some((e) => /ls0/i.test(e.part))).toBe(false);
  });

  it("are kept as they are when saved", () => {
    expect(writeDocument(parseDocument(MODEL, "hose.ldr"))).toBe(MODEL);
  });

  it("don't start with a type's definition (LSynth's own file)", () => {
    const doc = parseDocument(
      ["0 SYNTH BEGIN DEFINE TECHNIC_PNEUMATIC_HOSE HOSE STRETCH 12 30 0", at(16, 0, "3001.dat"), "0 SYNTH END", ""].join("\n"),
      "d.ldr",
    );
    expect(lsynthConstraints(doc.files[0]).size).toBe(0);
  });
});
