// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { partitions, runPieces, slopeRuns, slopeShape, type SlopeBody } from "@core/document/replaceSlopes";

const TURN = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const QUARTER = [0, 0, 1, 0, 1, 0, -1, 0, 0];
let nextId = 1;
/** A 45° slope two deep, `width` studs wide, its left side at `x` (or, turned a quarter, along z from `x`). */
function slope(x: number, width: number, color = 4, turn = TURN, y = 0): SlopeBody {
  const along = turn === TURN;
  const min: [number, number, number] = along ? [x, y - 28, -30] : [-10, y - 28, x];
  const max: [number, number, number] = along ? [x + width * 20, y, 10] : [30, y, x + width * 20];
  return { id: nextId++, color, family: "brick 45", depth: 2, width, turn, min, max };
}

describe("slopeShape", () => {
  it("reads slopes' families, depths and widths", () => {
    expect(slopeShape("Slope Brick 45  2 x  4")).toEqual({ family: "brick 45", depth: 2, width: 4 });
    expect(slopeShape("Slope Brick 31  1 x  2 x  0.667")).toEqual({ family: "brick 31 0.667", depth: 1, width: 2 });
    expect(slopeShape("Slope Brick Curved  4 x  1")).toEqual({ family: "brick curved", depth: 4, width: 1 });
    expect(slopeShape("Slope Brick 45  2 x  2 Double")).toEqual({ family: "brick 45 double", depth: 2, width: 2 });
    expect(slopeShape("Slope Brick 45 2x1 Inverted")).toEqual({ family: "brick 45 inverted", depth: 2, width: 1 });
  });
  it("leaves out other slopes", () => {
    expect(slopeShape("Slope Brick 45 2x2 Double Convex")).toBeNull();
    expect(slopeShape("Slope Brick 33 3x6 without Inner Walls")).toBeNull();
    expect(slopeShape("Slope Brick 18 4x4 Corner")).toBeNull();
    expect(slopeShape("Brick 2 x 4")).toBeNull();
  });
  it("counts prints and old centre studs only in the model", () => {
    expect(slopeShape("Slope Brick 45 2x2 with Red Stripes Pattern")).toEqual({ family: "brick 45", depth: 2, width: 2 });
    expect(slopeShape("Slope Brick 45 2x1 without Centre Stud")).toEqual({ family: "brick 45", depth: 2, width: 1 });
    expect(slopeShape("Slope Brick 45 2x1 without Centre Stud", false)).toBeNull();
  });
});

describe("slopeRuns", () => {
  it("puts slopes side by side in a run, in order", () => {
    const [a, b, c] = [slope(40, 1), slope(0, 2), slope(60, 2)];
    const runs = slopeRuns([a, b, c]);
    expect(runs).toHaveLength(1);
    expect(runs[0].bodies.map((x) => x.id)).toEqual([b.id, a.id, c.id]);
    expect(runs[0]).toMatchObject({ width: 5, axis: 0, min: [0, -28, -30], max: [100, 0, 10] });
  });
  it("runs along z for slopes turned a quarter", () => {
    const runs = slopeRuns([slope(0, 1, 4, QUARTER), slope(20, 1, 4, QUARTER)]);
    expect(runs).toHaveLength(1);
    expect(runs[0].axis).toBe(2);
  });
  it("keeps apart slopes with a gap, turned another way, or higher", () => {
    expect(slopeRuns([slope(0, 1), slope(40, 1)])).toEqual([]);
    expect(slopeRuns([slope(0, 1), { ...slope(20, 1), turn: [-1, 0, 0, 0, 1, 0, 0, 0, -1] }])).toEqual([]);
    expect(slopeRuns([slope(0, 1), slope(20, 1, 4, TURN, -24)])).toEqual([]);
    expect(slopeRuns([slope(0, 1), { ...slope(20, 1), family: "brick 33" }])).toEqual([]);
  });
});

describe("partitions", () => {
  it("makes a width of the fewest widths, then one more", () => {
    const widths = [1, 2, 3, 4, 6, 8];
    expect(partitions(4, widths)[0]).toEqual([4]);
    // Five: two pieces two ways, then a way of three.
    const five = partitions(5, widths);
    expect(five.slice(0, 2)).toEqual([
      [4, 1],
      [3, 2],
    ]);
    expect(five[2]).toHaveLength(3);
    expect(partitions(7, widths)[0]).toEqual([6, 1]);
    expect(partitions(3, [2])).toEqual([]);
  });
});

describe("runPieces", () => {
  it("colours each piece as most of what it covers", () => {
    const run = slopeRuns([slope(0, 1, 4), slope(20, 1, 4), slope(40, 1, 1)])[0];
    expect(runPieces(run, [3])).toEqual({ pieces: [{ from: 0, width: 3, color: 4 }], mixed: true });
    expect(runPieces(run, [2, 1])).toEqual({
      pieces: [
        { from: 0, width: 2, color: 4 },
        { from: 2, width: 1, color: 1 },
      ],
      mixed: false,
    });
  });
});
