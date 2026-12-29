// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument } from "../../src/core/document/io";
import { buildOrder } from "../../src/core/document/buildOrder";
import { flatten } from "../../src/core/document/flatten";
import { contentArea, instructionSteps, layoutPages, modelInfo, stepTopHeight } from "../../src/core/document/instructions";
import { instructionsHtml, type Book } from "../../src/core/document/instructionsHtml";

const at = (color: number, x: number, file: string) => `1 ${color} ${x} 0 0 1 0 0 0 1 0 0 0 1 ${file}`;

/** A model of two steps, the second placing two copies of a two-step submodel. */
const TEXT = [
  "0 FILE main.ldr",
  "0 A Little House",
  "0 Name: main.ldr",
  "0 Author: Someone",
  at(1, 0, "3001.dat"),
  at(1, 40, "3001.dat"),
  "0 STEP",
  at(16, 0, "wall.ldr"),
  at(4, 80, "wall.ldr"),
  at(15, 0, "3024.dat"),
  "0 STEP",
  "0 NOFILE",
  "0 FILE wall.ldr",
  "0 Wall",
  at(16, 0, "3004.dat"),
  "0 STEP",
  at(14, 0, "3005.dat"),
  at(14, 20, "3005.dat"),
  "0 STEP",
  "0 NOFILE",
  "",
].join("\n");

function steps() {
  const doc = parseDocument(TEXT, "main.ldr");
  return { doc, steps: instructionSteps(doc, buildOrder(doc), flatten(doc).placements) };
}

describe("instructionSteps", () => {
  it("builds a submodel in line, before the step that places it, and counts its copies", () => {
    const { steps: s } = steps();
    expect(s.map((x) => [x.number, x.name, x.first, x.main, x.copies])).toEqual([
      [1, "main.ldr", true, true, 1],
      [2, "wall.ldr", true, false, 2],
      [3, "wall.ldr", false, false, 2],
      [4, "main.ldr", false, true, 1],
    ]);
    // The submodel's steps are drawn in its first copy, alone.
    expect(s[1].model).toMatch(/^\d+$/);
    expect(s[0].model).toBeNull();
  });

  it("lists each step's new parts for one copy, its colour inherited, and not the submodels placed", () => {
    const { steps: s } = steps();
    expect(s.map((x) => x.parts)).toEqual([
      [{ part: "3001.dat", color: 1, count: 2 }],
      // The first copy's colour: 16 inherits its 16, which at the top is grey (7).
      [{ part: "3004.dat", color: 7, count: 1 }],
      [{ part: "3005.dat", color: 14, count: 2 }],
      [{ part: "3024.dat", color: 15, count: 1 }],
    ]);
  });

  it("reads a model's title and author from its header", () => {
    const { doc } = steps();
    expect(modelInfo(doc.files[0])).toEqual({ title: "A Little House", author: "Someone" });
    expect(modelInfo(doc.files[1])).toEqual({ title: "Wall", author: null });
    expect(modelInfo(undefined)).toEqual({ title: null, author: null });
  });
});

describe("pages", () => {
  type S = { number: number; model: string | null; parts: number; heading: boolean };
  const step = (number: number, model: string | null = null, parts = 2): S => ({ number, model, parts, heading: false });
  const numbers = (pages: { steps: S[] }[]) => pages.map((p) => p.steps.map((s) => s.number));
  const area = contentArea("A4", true);

  it("gives a big model a page a step, as large as the page has room for", () => {
    // 1,000 units across: under the readable scale even alone, so each step fills the page's width.
    const pages = layoutPages([step(1), step(2), step(3)], () => ({ width: 1000, height: 500 }), "A4", true);
    expect(numbers(pages)).toEqual([[1], [2], [3]]);
    for (const p of pages) {
      expect(p.columns).toBe(1);
      expect(p.picture.width).toBeCloseTo(area.width, 1);
      expect(p.picture.height).toBeCloseTo(area.width / 2, 1);
    }
  });

  it("shares a small model's pages evenly, its pictures grown to fill them", () => {
    const steps = [1, 2, 3, 4, 5, 6, 7].map((n) => step(n, "7"));
    const pages = layoutPages(steps, () => ({ width: 200, height: 200 }), "A4", true);
    // At the readable scale (60 mm a picture, under its parts box) six fit a page, three across: so two
    // pages, shared out 4 and 3, and then each page's pictures grow.
    expect(numbers(pages)).toEqual([
      [1, 2, 3, 4],
      [5, 6, 7],
    ]);
    for (const p of pages) {
      expect(p.picture.width).toBeGreaterThan(60);
      const rows = Math.ceil(p.steps.length / p.columns);
      const height = rows * (stepTopHeight({ parts: 2, heading: false }, p.width) + 2 + p.picture.height) + (rows - 1) * 6;
      expect(height).toBeLessThanOrEqual(area.height);
    }
  });

  it("starts a new page for a new model, and frames each page on its last step", () => {
    const asked: [string | null, number][] = [];
    const pages = layoutPages(
      [step(1), step(2, "7"), step(3, "7"), step(4)],
      (model, n) => {
        asked.push([model, n]);
        return { width: 100, height: 100 };
      },
      "A4",
      true,
    );
    expect(numbers(pages)).toEqual([[1], [2, 3], [4]]);
    expect(asked).toContainEqual(["7", 3]);
  });

  it("balances a model's steps over the fewest pages that keep them readable", () => {
    // 700 x 200 units: at 0.3 mm a unit, 210 x 60 mm; two fit a landscape page, one above the other, so five take three.
    const steps = [1, 2, 3, 4, 5].map((n) => step(n));
    const pages = layoutPages(steps, () => ({ width: 700, height: 200 }), "A4", true);
    expect(numbers(pages)).toEqual([[1, 2], [3], [4, 5]]);
  });

  it("counts the rows of a parts box", () => {
    const one = stepTopHeight({ parts: 1, heading: false }, 100);
    expect(stepTopHeight({ parts: 30, heading: false }, 100)).toBeGreaterThan(one * 5);
    expect(stepTopHeight({ parts: 1, heading: true }, 100)).toBe(one + 12);
    expect(stepTopHeight({ parts: 0, heading: false }, 100)).toBe(10);
  });
});

describe("instructionsHtml", () => {
  const book = (over: Partial<Book> = {}): Book => ({
    title: "A <Little> House",
    author: "Someone",
    size: "A4",
    landscape: true,
    cover: { picture: "data:image/jpeg;base64,AAAA", parts: 6, steps: 4 },
    pages: [
      {
        steps: [
          { label: "1", heading: null, picture: "data:image/jpeg;base64,BBBB", parts: [{ thumb: "a", count: 2, title: "3001 · Blue" }] },
          { label: "2", heading: { text: "Build the wall", copies: 2 }, picture: "data:image/jpeg;base64,CCCC", parts: [] },
        ],
        columns: 2,
        width: 120.5,
        picture: { width: 120.5, height: 80.25 },
      },
    ],
    inventory: [{ thumb: "a", count: 2, title: "3001 · Blue", number: "3001", colour: "Blue", description: "Brick 2 x 4" }],
    thumbs: new Map([["a", "data:image/png;base64,TTTT"]]),
    generator: "BrickEd test",
    ...over,
  });

  it("writes a page for the cover, each page of steps, and the parts list", () => {
    const html = instructionsHtml(book());
    expect(html).toContain("@page { size: A4 landscape;");
    expect(html.match(/<section class="sheet /g)).toHaveLength(3);
    expect(html).toContain("<h1>A &lt;Little&gt; House</h1>");
    expect(html).toContain("6 parts · 4 steps");
    expect(html).toContain("Build the wall</span><b>2×</b>");
    expect(html).toContain('<span class="number">1</span>');
    expect(html).toContain('style="grid-template-columns:repeat(2,120.5mm)"');
    expect(html.match(/style="width:120.5mm;height:80.25mm"/g)).toHaveLength(2);
  });

  it("has each thumbnail once, however often it is used", () => {
    const html = instructionsHtml(book());
    expect(html.split("TTTT")).toHaveLength(2);
    expect(html.match(/class="t t0"/g)).toHaveLength(2);
  });

  it("leaves out the cover and parts list when not wanted", () => {
    const html = instructionsHtml(book({ cover: null, inventory: null }));
    expect(html.match(/<section class="sheet /g)).toHaveLength(1);
    expect(html).not.toContain("<h2>Parts</h2>");
  });
});
