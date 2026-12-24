// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseDocument } from "@core/document/io";
import { refsOf, type Mat } from "@core/document/Document";
import { transformPoint } from "@core/ldraw/matrix";
import type { ShapePieces, YExtent } from "@core/move/joints";
import { mechanismOf, posedMechanism, shapeAtValues, valuesOfShape } from "@core/move/mechanism";
import { turn } from "@core/move/hinges";
import { testLibraryDir } from "../../build/devPaths.ts";

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const at = (y: number, r: Mat = I): Mat => [...r.slice(0, 9), 0, y, 0];
const close = (a: readonly number[], b: readonly number[], digits = 6) => a.forEach((v, k) => expect(v).toBeCloseTo(b[k], digits));
/** A quarter turn about Y. */
const QUARTER = turn([0, 1, 0], 90, [0, 0, 0]);

/**
 * A made-up shock absorber in four shapes, every combination of two joints:
 * its rod out 34 or not (the rod and its end), its collar turned a quarter
 * or not; and its spring, drawn differently in each, from y 0 to the rod's end.
 */
function shock(collar: boolean, out: boolean, spring: string): ShapePieces {
  return {
    part: `z-${spring}.dat`,
    refs: [
      { file: "body.dat", color: 16, m: I },
      { file: "collar.dat", color: 16, m: at(0, collar ? QUARTER : I) },
      { file: "rod.dat", color: 16, m: at(out ? -34 : 0) },
      { file: "end.dat", color: 16, m: at(out ? -134 : -100) },
      { file: `spring-${spring}.dat`, color: 16, m: I },
    ],
  };
}
const SHOCK = [shock(false, false, "f1"), shock(true, false, "f2"), shock(false, true, "f3"), shock(true, true, "f4")];
/** The springs reach from 0 down to the end (−Y up): f1, f2 100 long; f3, f4 134. */
const EXTENT: YExtent = (file) =>
  /spring-f[12]/.test(file) ? { minY: -100, maxY: 0 } : /spring-f[34]/.test(file) ? { minY: -134, maxY: 0 } : null;

describe("a part with several joints, from its shapes", () => {
  it("every combination of two joints' places: a joint for each, and each shape's values", () => {
    const m = mechanismOf(SHOCK)!;
    expect(m.joints).toHaveLength(2);
    const [collar, rod] = m.joints.map((j) => j.movement);
    expect([collar.unit, collar.min, collar.max]).toEqual(["deg", 0, 90]);
    expect([rod.unit, rod.min, rod.max]).toEqual(["LDU", 0, 34]);
    expect(collar.moving.map((p) => p.index)).toEqual([1]);
    expect(rod.moving.map((p) => p.index)).toEqual([2, 3]);
    expect(m.springs.map((s) => s.index)).toEqual([4]);
    expect(m.shapes.map((s) => [s.part, s.values])).toEqual([
      ["z-f1.dat", [0, 0]],
      ["z-f2.dat", [90, 0]],
      ["z-f3.dat", [0, 34]],
      ["z-f4.dat", [90, 34]],
    ]);
    expect(shapeAtValues(m, [90, 34])).toBe("z-f4.dat");
    expect(shapeAtValues(m, [45, 34])).toBeNull();
    expect(valuesOfShape(m, "z-f3.dat")).toEqual([0, 34]);
  });

  it("posed: each joint moves its own pieces; the spring stretched to where the rod's end is", () => {
    const m = mechanismOf(SHOCK)!;
    const posed = posedMechanism(m, [45, 17], EXTENT);
    close(posed[1].m, turn([0, 1, 0], 45, [0, 0, 0]));
    expect(posed[2].m).toEqual(at(-17));
    expect(posed[3].m).toEqual(at(-117));
    // The first shape's spring, 117 long now.
    expect(posed[4].file).toBe("spring-f1.dat");
    close(transformPoint(posed[4].m, [0, -100, 0]), [0, -117, 0]);
    close(transformPoint(posed[4].m, [0, 0, 0]), [0, 0, 0]);
  });

  it("at a shape's values: as the shape has them", () => {
    const m = mechanismOf(SHOCK)!;
    const posed = posedMechanism(m, [90, 34], EXTENT);
    SHOCK[3].refs.slice(0, 4).forEach((r, i) => close(posed[i].m, r.m));
  });

  it("not every combination (a shape missing, or two the same): none", () => {
    expect(mechanismOf(SHOCK.slice(0, 3))).toBeNull();
    expect(mechanismOf([SHOCK[0], SHOCK[1], SHOCK[2], SHOCK[1]])).toBeNull();
  });
});

describe("a part whose first piece is placed differently in a shape", () => {
  // A made-up laptop: its base, and a lid that opens a quarter turn about X at z 10; the closed shape drawn turned over.
  const lid = (deg: number) => turn([1, 0, 0], deg, [0, 0, 10]);
  const over: Mat = [-1, 0, 0, 0, -1, 0, 0, 0, 1, 0, 20, 0];
  const LAPTOP: ShapePieces[] = [
    {
      part: "w-f1.dat",
      refs: [
        { file: "base.dat", color: 16, m: I },
        { file: "lid.dat", color: 16, m: lid(0) },
      ],
    },
    {
      part: "w-f2.dat",
      refs: [
        { file: "base.dat", color: 16, m: I },
        { file: "lid.dat", color: 16, m: lid(-45) },
      ],
    },
    {
      part: "w-f3.dat",
      refs: [
        { file: "base.dat", color: 16, m: over },
        { file: "lid.dat", color: 16, m: [...multiply(over, lid(-90))] },
      ],
    },
  ];

  it("read with its first piece kept still: one joint, the turned-over shape not a library part", () => {
    const m = mechanismOf(LAPTOP)!;
    expect(m.joints).toHaveLength(1);
    const { movement } = m.joints[0];
    expect(movement.unit).toBe("deg");
    expect(movement.values.map(Math.abs)).toEqual([0, 45, 90]);
    expect(m.shapes.map((s) => s.part)).toEqual(["w-f1.dat", "w-f2.dat"]);
    // Closed, with its base where it was.
    const posed = posedMechanism(m, [movement.values[2]]);
    expect(posed[0].m).toEqual(I);
    close(posed[1].m, lid(-90));
  });
});

/** a·b for LDraw matrices. */
function multiply(a: Mat, b: Mat): Mat {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push(a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c]);
  for (let r = 0; r < 3; r++) out.push(a[3 * r] * b[9] + a[3 * r + 1] * b[10] + a[3 * r + 2] * b[11] + a[9 + r]);
  return out;
}

/** A library part's shapes (`-f1`, `-f2`, … as far as the library has them), read at test time. */
async function shapesOf(base: string): Promise<ShapePieces[]> {
  const s = new LibraryService(testLibraryDir);
  const names = Array.from({ length: 6 }, (_, k) => `${base}-f${k + 1}.dat`);
  const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names }));
  const got = JSON.parse(r!.body).files as Record<string, { text: string } | null>;
  const out: ShapePieces[] = [];
  for (const n of names) {
    const text = got[n]?.text;
    if (!text) break;
    out.push({ part: n, refs: refsOf(parseDocument(text, n).files[0]).map((x) => ({ file: x.file, color: x.color, m: x.m })) });
  }
  return out;
}

describe("the library's parts that move in more than one way", () => {
  it("47373 (shock absorber 11L/9L): pre-tensioned or not, and extended or compressed; its spring follows both", async () => {
    const m = mechanismOf(await shapesOf("47373"))!;
    expect(m.joints.map((j) => j.movement.unit)).toEqual(["deg", "LDU"]);
    expect(m.joints.map((j) => j.name)).toEqual(["Turn", "Slide"]);
    expect(m.shapes).toHaveLength(4);
    expect(m.springs).toHaveLength(1);
  });

  it("62698 (laptop): opens and closes, its base kept still", async () => {
    const m = mechanismOf(await shapesOf("62698"))!;
    expect(m.joints).toHaveLength(1);
    expect(m.joints[0].movement.unit).toBe("deg");
    expect(m.shapes.map((s) => s.part)).toEqual(["62698-f1.dat", "62698-f2.dat"]);
  });

  it("2797c01 (pneumatic pump with a large knob): its spring drawn compressed and extended", async () => {
    const m = mechanismOf(await shapesOf("2797c01"))!;
    expect(m.joints).toHaveLength(1);
    const { movement } = m.joints[0];
    expect([movement.unit, movement.min, movement.max]).toEqual(["LDU", 0, 60]);
  });
});
