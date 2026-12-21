// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { coneDirections, skyIrradianceTable } from "../../src/render/volume/SkyProbes";

describe("coneDirections", () => {
  it("gives unit directions spread evenly over the sphere", () => {
    const dirs = coneDirections(32);
    expect(dirs).toHaveLength(32);
    for (const d of dirs) expect(d.length()).toBeCloseTo(1, 6);
    // Evenly spread: they balance out, and each axis gets a third of the squares.
    const sum = dirs.reduce((a, d) => a.add(d), new Vector3());
    expect(sum.length() / dirs.length).toBeLessThan(0.05);
    for (const axis of ["x", "y", "z"] as const) {
      const share = dirs.reduce((a, d) => a + d[axis] * d[axis], 0) / dirs.length;
      expect(share).toBeCloseTo(1 / 3, 1);
    }
  });

  it("are the same every time", () => {
    expect(coneDirections(16).map((d) => d.toArray())).toEqual(coneDirections(16).map((d) => d.toArray()));
  });
});

describe("skyIrradianceTable", () => {
  it("is dark facing down and brightest facing up", () => {
    const table = skyIrradianceTable(() => 1);
    expect(table[0]).toBe(0);
    for (let i = 1; i < table.length; i++) expect(table[i]).toBeGreaterThanOrEqual(table[i - 1]);
    // A level-facing surface sees half the light of an upward-facing one under an even sky.
    const level = table[(table.length - 1) / 2];
    expect(level / table.at(-1)!).toBeCloseTo(0.5, 1);
  });

  it("weights the sky by its brightness", () => {
    // A sky bright only overhead: an upward-facing surface gets far more of it than a level one.
    const table = skyIrradianceTable((y) => (y > 0.9 ? 1 : 0));
    const level = table[(table.length - 1) / 2];
    expect(level / table.at(-1)!).toBeLessThan(0.3);
  });
});
