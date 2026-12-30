// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument } from "../../src/core/document/io";
import {
  absoluteTurn,
  anglesOf,
  readRotstep,
  rotation,
  rotstepLine,
  sameTurn,
  stepTurns,
  stepViewOf,
  withStepView,
} from "../../src/core/document/rotstep";

const brick = (x: number) => `1 4 ${x} 0 0 1 0 0 0 1 0 0 0 1 3001.dat`;
/** Three steps: the first two end with STEP lines, the last with none. */
const lines = () => parseDocument([brick(0), "0 STEP", brick(40), "0 STEP", brick(80), ""].join("\n"), "t.ldr").files[0].lines;
const texts = (ls: ReturnType<typeof lines>) => ls.map((l) => (l.kind === "raw" ? l.text : "ref"));
/** A matrix times a vector, row by row. */
const times = (m: number[], v: number[]) => [0, 1, 2].map((i) => m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2]);
const transpose = (m: number[]) => [0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => m[i]);
const round = (v: number[]) => v.map((c) => Math.round(c * 1e6) / 1e6 + 0);

describe("editing a step's ROTSTEP", () => {
  it("reads and writes the line", () => {
    expect(readRotstep("0 STEP")).toBeNull();
    expect(readRotstep("0 ROTSTEP END")).toBe("end");
    expect(readRotstep("0 ROTSTEP 10 -20 30")).toEqual({ x: 10, y: -20, z: 30, mode: "REL" });
    expect(readRotstep("0 rotstep 1 2 3 abs")).toEqual({ x: 1, y: 2, z: 3, mode: "ABS" });
    expect(readRotstep("0 ROTSTEP 1 2")).toBeNull();
    expect(rotstepLine({ x: 12.345, y: -0.001, z: 90, mode: "ADD" })).toBe("0 ROTSTEP 12.35 0 90 ADD");
    expect(rotstepLine("end")).toBe("0 ROTSTEP END");
    expect(rotstepLine(null)).toBe("0 STEP");
  });

  it("rewrites a step's ending line, keeping the others", () => {
    const before = lines();
    const after = withStepView(before, 2, { x: 0, y: 90, z: 0, mode: "ABS" });
    expect(texts(after)).toEqual(["ref", "0 STEP", "ref", "0 ROTSTEP 0 90 0 ABS", "ref"]);
    after.forEach((l, i) => i !== 3 && expect(l).toBe(before[i]));
    expect(stepViewOf(after, 2)).toEqual({ x: 0, y: 90, z: 0, mode: "ABS" });
    expect(stepViewOf(after, 1)).toBeNull();
    // And back to a plain STEP.
    expect(texts(withStepView(after, 2, null))).toEqual(texts(before));
    // Step 3 keeps step 2's turn.
    expect(sameTurn(stepTurns(after)[2], stepTurns(after)[1])).toBe(true);
  });

  it("ends a last step with no STEP line, and leaves it alone when plain", () => {
    const before = lines();
    const after = withStepView(before, 3, "end");
    expect(texts(after)).toEqual(["ref", "0 STEP", "ref", "0 STEP", "ref", "0 ROTSTEP END"]);
    expect(stepTurns(after)).toHaveLength(3);
    expect(withStepView(before, 3, null)).toEqual(before);
  });

  it("reads angles back from a turn", () => {
    const turns: [number, number, number][] = [
      [0, 0, 0],
      [30, 45, 0],
      [10, -70, -170],
    ];
    for (const a of turns) expect(round(anglesOf(rotation(...a)))).toEqual(a);
    // Y past a quarter turn: other angles, the same turn.
    const past = rotation(-20, 130, 60);
    expect(round(anglesOf(past))).toEqual([160, 50, -120]);
    expect(sameTurn({ matrix: rotation(...anglesOf(past)), absolute: false }, { matrix: past, absolute: false })).toBe(true);
    // A quarter about Y: the turn is the same, if not the angles.
    const lock = rotation(30, 90, 20);
    expect(sameTurn({ matrix: rotation(...anglesOf(lock)), absolute: true }, { matrix: lock, absolute: true })).toBe(true);
  });

  it("turns the front view to look as a camera does", () => {
    // From the front: no turn.
    expect(round(absoluteTurn([0, 0, -1], [0, -1, 0]))).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    // From anywhere: the camera turned back (Rᵀ) takes the front's way back and up to the camera's.
    const back = [0.6, -0.5, -0.62];
    const l = Math.hypot(...back);
    const b = back.map((c) => c / l);
    const r = absoluteTurn(b, [0.1, -1, 0.05]);
    expect(round(times(transpose(r), [0, 0, -1]))).toEqual(round(b));
    const up = times(transpose(r), [0, -1, 0]);
    expect(Math.abs(up.reduce((n, c, i) => n + c * b[i], 0))).toBeLessThan(1e-9);
    expect(up[1]).toBeLessThan(-0.8);
    // Written as angles and read back, it's the same turn.
    expect(sameTurn({ matrix: rotation(...anglesOf(r)), absolute: true }, { matrix: r, absolute: true })).toBe(true);
  });
});
