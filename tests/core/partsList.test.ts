// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { brickLinkNumbers, brickLinkXml, partNumber, partsList, partsListCsv } from "@core/document/partsList";
import { parseDocument } from "@core/document/io";
import { flatten } from "@core/document/flatten";

const p = (part: string, color: number) => ({ part, color });

describe("parts list", () => {
  it("counts copies by part and colour, in part number order", () => {
    const list = partsList([p("30010.dat", 4), p("3001.dat", 4), p("3001.dat", 1), p("3001.dat", 4), p("3003.dat", 4)]);
    expect(list).toEqual([
      { part: "3001.dat", color: 1, count: 1 },
      { part: "3001.dat", color: 4, count: 2 },
      { part: "3003.dat", color: 4, count: 1 },
      { part: "30010.dat", color: 4, count: 1 },
    ]);
  });

  it("counts a submodel's parts once per copy, in the colour each copy gives them", () => {
    const doc = parseDocument(
      [
        "0 FILE main.ldr",
        "1 4 0 0 0 1 0 0 0 1 0 0 0 1 wing.ldr",
        "1 1 0 0 0 1 0 0 0 1 0 0 0 1 wing.ldr",
        "0 FILE wing.ldr",
        "1 16 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat",
        "1 14 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat",
        "",
      ].join("\n"),
      "main.ldr",
    );
    expect(partsList(flatten(doc).placements)).toEqual([
      { part: "3023.dat", color: 1, count: 1 },
      { part: "3023.dat", color: 4, count: 1 },
      { part: "3023.dat", color: 14, count: 2 },
    ]);
  });

  it("part numbers drop folders and the extension", () => {
    expect(partNumber("s\\3001s01.dat")).toBe("3001s01");
    expect(partNumber("3001.DAT")).toBe("3001");
    expect(partNumber("mysticker.ldr")).toBe("mysticker.ldr");
  });

  it("writes CSV, quoting where needed", () => {
    const csv = partsListCsv(
      [{ part: "3001.dat", color: 4, count: 2 }],
      () => 'Brick  2 x  4, "classic"',
      () => "Red",
    );
    expect(csv).toBe('Part,Description,Colour,Colour name,Quantity\r\n3001,"Brick  2 x  4, ""classic""",4,Red,2\r\n');
  });

  // BrickLink's numbers as Rebrickable's data gives them: Red is 5; a printed minifig head has its own number.
  const numbers = brickLinkNumbers({ bricklinkColours: { 4: 5 }, bricklinkParts: { "3626cp01": "3626bpb0001" } });

  it("writes a BrickLink Wanted List, leaving out colours it can't match", () => {
    const { xml, unmapped } = brickLinkXml(
      [
        { part: "3001.dat", color: 4, count: 2 },
        { part: "3001.dat", color: 128, count: 1 },
      ],
      numbers,
    );
    expect(xml).toBe(
      [
        "<INVENTORY>",
        "  <ITEM>",
        "    <ITEMTYPE>P</ITEMTYPE>",
        "    <ITEMID>3001</ITEMID>",
        "    <COLOR>5</COLOR>",
        "    <MINQTY>2</MINQTY>",
        "  </ITEM>",
        "  <ITEM>",
        "    <ITEMTYPE>P</ITEMTYPE>",
        "    <ITEMID>3001</ITEMID>",
        "    <MINQTY>1</MINQTY>",
        "  </ITEM>",
        "</INVENTORY>",
        "",
      ].join("\n"),
    );
    expect(unmapped).toEqual([128]);
  });

  it("uses BrickLink's part numbers where they differ from LDraw's", () => {
    const { xml } = brickLinkXml([{ part: "3626CP01.DAT", color: 4, count: 1 }], numbers);
    expect(xml).toContain("<ITEMID>3626bpb0001</ITEMID>");
  });
});
