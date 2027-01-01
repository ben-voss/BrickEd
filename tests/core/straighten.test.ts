// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { indexRefs, type LdrDocument } from "@core/document/Document";
import { flatten } from "@core/document/flatten";
import { parseDocument, setRef } from "@core/document/io";
import { straightening } from "@core/document/straighten";

// Turns as Studio writes them (6 decimals).
const S = 0.707107;
const X45 = `1 0 0 0 ${S} -${S} 0 ${S} ${S}`; // 45° about X
const XBACK = `1 0 0 0 ${S} ${S} 0 -${S} ${S}`; // -45° about X
const XBACK_Y90 = `0 0 1 -${S} ${S} 0 -${S} -${S} 0`; // -45° about X after a quarter turn about Y
const X30 = "1 0 0 0 0.866025 -0.5 0 0.5 0.866025";
const SQUARE = "1 0 0 0 1 0 0 0 1";

const line = (colour: number, x: number, y: number, z: number, m: string, file: string) => `1 ${colour} ${x} ${y} ${z} ${m} ${file}`;
const mpd = (...files: [string, string[]][]) =>
  files.flatMap(([name, lines]) => [`0 FILE ${name}`, ...lines, "0 NOFILE"]).join("\n") + "\n";

/** Every part's placement in the model, as the renderer draws them. */
const placements = (doc: LdrDocument) => flatten(doc).placements.map((p) => p.m);

/** The document straightened; with what changed. */
function straightened(text: string) {
  const doc = parseDocument(text, "model.ldr");
  const before = placements(doc);
  const s = straightening(doc);
  const where = indexRefs(doc);
  for (const [id, m] of s.changes) setRef(where.get(id)!.ref, where.get(id)!.ref.color, m);
  return { doc, before, after: placements(doc), ...s };
}

const rotationOf = (doc: LdrDocument, file: string) =>
  doc.files.find((f) => f.name === file)!.lines.flatMap((l) => (l.kind === "ref" ? [l.m.slice(0, 9)] : []));

/** Each entry within `by` of the other's. */
function near(a: number[][], b: number[][], by = 1e-3) {
  expect(a.length).toBe(b.length);
  a.forEach((m, i) => m.forEach((v, k) => expect(Math.abs(v - b[i][k]), `${i}:${k}`).toBeLessThan(by)));
}

describe("straightening", () => {
  it("moves a submodel's turn into its parts, turned back inside it, leaving the model as it was", () => {
    const s = straightened(
      mpd(
        ["main.ldr", [line(16, 100, -8, 20, X45, "panel.ldr")]],
        [
          "panel.ldr",
          [
            line(4, 0, 0, 0, XBACK, "3001.dat"),
            line(1, 10, -20, 30, XBACK_Y90, "3020.dat"),
            // Really tilted in the model: keeps its tilt.
            line(14, 0, -40, 0, SQUARE, "3024.dat"),
          ],
        ],
      ),
    );
    expect(s.files).toEqual(["panel.ldr"]);
    expect(s.doc.files[0].lines.flatMap((l) => (l.kind === "ref" ? [l.m] : []))).toEqual([[1, 0, 0, 0, 1, 0, 0, 0, 1, 100, -8, 20]]);
    const [brick, plate, tilted] = rotationOf(s.doc, "panel.ldr");
    expect(brick).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(plate).toEqual([0, 0, 1, 0, 1, 0, -1, 0, 0]);
    near([tilted], [X45.split(" ").map(Number)]);
    near(s.after, s.before);
  });

  it("puts positions that come out that close on whole LDU", () => {
    // 20 up in the model, turned back into the submodel: (0, -14.142136, 14.142136).
    const s = straightened(
      mpd(["main.ldr", [line(16, 0, 0, 0, X45, "panel.ldr")]], ["panel.ldr", [line(4, 0, -14.142136, 14.142136, XBACK, "3001.dat")]]),
    );
    const ref = s.doc.files[1].lines.find((l) => l.kind === "ref")!;
    expect(ref.kind === "ref" && ref.m.slice(9)).toEqual([0, -20, 0]);
  });

  it("leaves alone a submodel meant to be at an angle, one not at an angle, and one whose copies are turned differently", () => {
    const flap = mpd(["main.ldr", [line(16, 0, 0, 0, X45, "flap.ldr")]], ["flap.ldr", [line(4, 0, 0, 0, SQUARE, "3001.dat")]]);
    const square = mpd(["main.ldr", [line(16, 0, 0, 0, SQUARE, "sub.ldr")]], ["sub.ldr", [line(4, 0, 0, 0, XBACK, "3001.dat")]]);
    const copies = mpd(
      ["main.ldr", [line(16, 0, 0, 0, X45, "panel.ldr"), line(16, 0, 0, 80, X30, "panel.ldr")]],
      ["panel.ldr", [line(4, 0, 0, 0, XBACK, "3001.dat")]],
    );
    for (const text of [flap, square, copies]) expect(straightening(parseDocument(text, "model.ldr")).changes.size).toBe(0);
  });

  it("straightens every copy, where each comes out square", () => {
    // The second copy is turned a quarter turn about Y more.
    const Y90_X45 = `0 ${S} ${S} 0 ${S} -${S} -1 0 0`;
    const s = straightened(
      mpd(
        ["main.ldr", [line(16, 0, 0, 0, X45, "panel.ldr"), line(16, 0, 0, 80, Y90_X45, "panel.ldr")]],
        ["panel.ldr", [line(4, 0, 0, 0, XBACK, "3001.dat")]],
      ),
    );
    expect(rotationOf(s.doc, "main.ldr")).toEqual([
      [1, 0, 0, 0, 1, 0, 0, 0, 1],
      [0, 0, 1, 0, 1, 0, -1, 0, 0],
    ]);
    near(s.after, s.before);
  });

  it("goes down through submodels inside straightened ones", () => {
    // Inner, placed square in Outer, is at 45° in the model, as Outer is: its parts turned back.
    const s = straightened(
      mpd(
        ["main.ldr", [line(16, 0, 0, 0, X45, "outer.ldr")]],
        [
          "outer.ldr",
          [line(4, 0, 0, 0, XBACK, "3001.dat"), line(4, 40, 0, 0, XBACK, "3001.dat"), line(16, 0, -24, 0, SQUARE, "inner.ldr")],
        ],
        ["inner.ldr", [line(1, 0, 0, 0, XBACK, "3020.dat")]],
      ),
    );
    expect(s.files).toEqual(["outer.ldr", "inner.ldr"]);
    for (const m of [...rotationOf(s.doc, "outer.ldr"), ...rotationOf(s.doc, "inner.ldr")]) expect(m).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    near(s.after, s.before);
  });

  it("leaves a submodel alone that has lines placed in it that aren't parts", () => {
    for (const extra of ["3 16 0 0 0 10 0 0 0 0 10", "0 ROTSTEP 0 45 0 ABS", "0 !TEXMAP START PLANAR 0 0 0 10 0 0 0 0 10 a.png"]) {
      const text = mpd(["main.ldr", [line(16, 0, 0, 0, X45, "panel.ldr")]], ["panel.ldr", [line(4, 0, 0, 0, XBACK, "3001.dat"), extra]]);
      expect(straightening(parseDocument(text, "model.ldr")).changes.size, extra).toBe(0);
    }
  });
});
