// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { compareImages, lab } from "@render/reference/compare";

const BG = [230, 225, 217] as const;
/** A picture of `n` pixels, each `rgb`. */
const fill = (n: number, rgb: readonly number[]) => {
  const p = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) p.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  return p;
};

describe("lab", () => {
  it("puts white at L 100 and black at 0, both neutral", () => {
    const w = lab(255, 255, 255, []);
    expect(w[0]).toBeCloseTo(100, 1);
    expect(Math.abs(w[1]) + Math.abs(w[2])).toBeLessThan(0.5);
    expect(lab(0, 0, 0, [])[0]).toBeCloseTo(0, 5);
  });

  it("gives sRGB red its known values", () => {
    const [L, a, b] = lab(255, 0, 0, []);
    expect(L).toBeCloseTo(53.24, 0);
    expect(a).toBeCloseTo(80.09, 0);
    expect(b).toBeCloseTo(67.2, 0);
  });
});

describe("compareImages", () => {
  it("finds no difference between a picture and itself", () => {
    const p = fill(4, [200, 30, 30]);
    const c = compareImages(p, p, BG);
    expect(c.pixels).toBe(4);
    expect(c.meanDeltaE).toBe(0);
    expect(c.lightnessBias).toBe(0);
  });

  it("leaves out pixels that are background in both", () => {
    const p = fill(3, BG);
    p.set([10, 10, 10, 255], 0);
    const c = compareImages(p, fill(3, BG), BG);
    expect(c.pixels).toBe(1);
  });

  it("says a darker picture is too dark", () => {
    const c = compareImages(fill(2, [100, 100, 100]), fill(2, [150, 150, 150]), BG);
    expect(c.lightnessBias).toBeLessThan(-10);
    expect(c.meanDeltaE).toBeCloseTo(-c.lightnessBias, 5); // grey on grey: only lightness differs
    expect(c.over5).toBe(1);
  });
});
