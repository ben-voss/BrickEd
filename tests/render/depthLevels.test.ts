// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { depthLevels, type Bounds } from "@render/depthLevels";

/** A 2 x 4 plate's bounds (no studs) with its corner at x, y, z. */
const plate = (x: number, y: number, z: number): Bounds => [x, y, z, x + 40, y + 8, z + 80];
const levels = (boxes: Record<string, Bounds>, previous: Record<string, number> = {}, n = 4) =>
  Object.fromEntries(depthLevels(new Map(Object.entries(boxes)), new Map(Object.entries(previous)), n));

describe("depthLevels", () => {
  it("leaves copies that don't overlap at level 0", () => {
    expect(levels({ a: plate(0, 0, 0), b: plate(100, 0, 0) })).toEqual({});
  });

  it("leaves copies that only touch at level 0", () => {
    // Side by side, and stacked.
    expect(levels({ a: plate(0, 0, 0), b: plate(40, 0, 0), c: plate(0, -8, 0) })).toEqual({});
  });

  it("gives copies that overlap different levels", () => {
    expect(levels({ a: plate(0, 0, 0), b: plate(20, 0, 10) })).toEqual({ b: 1 });
  });

  it("gives three copies that overlap each other three levels", () => {
    const out = levels({ a: plate(0, 0, 0), b: plate(10, 0, 0), c: plate(20, 0, 0) });
    expect(new Set([out.a ?? 0, out.b ?? 0, out.c ?? 0]).size).toBe(3);
  });

  it("reuses a level for copies that don't overlap each other", () => {
    // b overlaps a and c, which are apart: a and c can share a level.
    const out = levels({ a: plate(0, 0, 0), b: plate(30, 0, 0), c: plate(60, 0, 0) });
    expect(out).toEqual({ b: 1 });
  });

  it("keeps last time's levels where they still work", () => {
    const boxes = { a: plate(0, 0, 0), b: plate(20, 0, 10) };
    expect(levels(boxes, { a: 2 })).toEqual({ a: 2 });
    // A new copy elsewhere doesn't change who wins.
    expect(levels({ n: plate(500, 0, 0), ...boxes }, { b: 1 })).toEqual({ b: 1 });
  });

  it("checks a copy over many cells (a baseplate) against everything", () => {
    const base: Bounds = [-640, 0, -640, 640, 4, 640];
    const out = levels({ a: [0, -4, 0, 40, 2, 80], base, b: plate(300, -8, 300) });
    expect(out.a).not.toBe(out.base ?? 0);
    expect(out.b).toBeUndefined();
  });

  it("shares a level when there are more neighbours than levels", () => {
    const out = levels({ a: plate(0, 0, 0), b: plate(5, 0, 0), c: plate(10, 0, 0) }, {}, 2);
    expect(Object.values(out).every((l) => l < 2)).toBe(true);
  });
});
