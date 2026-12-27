// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import {
  budgetFor,
  chooseRung,
  describeChanges,
  fits,
  gpuLabel,
  LADDER,
  withTuning,
  type FrameCost,
} from "../../src/renderer/calibration/choose";
import { DEFAULTS } from "../../src/renderer/settings";

/** A computer whose frames take `scale` times as long the higher the rung (rung 0 the slowest). */
function computer(stillTop: number, movingTop: number) {
  const calls: number[] = [];
  const measure = async (_t: unknown, rung: number): Promise<FrameCost> => {
    calls.push(rung);
    const f = 0.8 ** rung; // each rung a fifth quicker
    return { still: stillTop * f, moving: movingTop * f };
  };
  return { measure, calls };
}

describe("budgetFor", () => {
  it("keeps up with a 60 Hz display, with headroom", () => {
    const b = budgetFor(60);
    expect(b.moving).toBeCloseTo((1000 / 60) * 0.8);
    expect(b.still).toBeCloseTo(1000 / 30);
  });
  it("aims at 60 frames a second on faster displays", () => {
    expect(budgetFor(120)).toEqual(budgetFor(60));
  });
  it("gives a slower display longer", () => {
    expect(budgetFor(30).moving).toBeGreaterThan(budgetFor(60).moving);
  });
  it("takes 60 Hz for a rate it couldn't measure", () => {
    expect(budgetFor(NaN)).toEqual(budgetFor(60));
    expect(budgetFor(0)).toEqual(budgetFor(60));
  });
});

describe("chooseRung", () => {
  const budget = budgetFor(60);

  it("chooses the best rung on a fast computer, measuring few", async () => {
    const c = computer(5, 5);
    const choice = await chooseRung(c.measure, budget);
    expect(choice.rung).toBe(0);
    expect(choice.over).toBe(false);
    expect(c.calls.length).toBeLessThanOrEqual(Math.ceil(Math.log2(LADDER.length)) + 1);
  });

  it("chooses the first rung that fits", async () => {
    const c = computer(60, 40);
    const choice = await chooseRung(c.measure, budget);
    expect(fits(choice.cost, budget)).toBe(true);
    expect(choice.rung).toBeGreaterThan(0);
    // The rung above it doesn't fit.
    const above = await c.measure(null, choice.rung - 1);
    expect(fits(above, budget)).toBe(false);
  });

  it("takes the quickest there is when nothing fits, and says so", async () => {
    const c = computer(1000, 1000);
    const choice = await chooseRung(c.measure, budget);
    expect(choice.rung).toBe(LADDER.length - 1);
    expect(choice.over).toBe(true);
  });

  it("goes by whichever of still and moving is slower", async () => {
    // Moving fits everywhere; a still frame only from rung 5.
    const measure = async (_t: unknown, rung: number) => ({ still: rung >= 5 ? 20 : 50, moving: 1 });
    expect((await chooseRung(measure, budget)).rung).toBe(5);
  });

  it("tells the progress, ending at 1", async () => {
    const seen: number[] = [];
    await chooseRung(computer(60, 40).measure, budget, LADDER, (d) => seen.push(d));
    expect(seen.at(-1)).toBe(1);
    expect(seen.every((d, i) => d >= 0 && d <= 1 && (i === 0 || d >= seen[i - 1]))).toBe(true);
  });
});

describe("the ladder", () => {
  it("sets every Speed setting on every rung, and only valid values", () => {
    for (const t of LADDER) {
      expect([1, 1.5, 2]).toContain(t.maxPixelRatio);
      expect([0, 2, 4]).toContain(t.gbufferSamples);
      expect(["half", "albedo8", "all8"]).toContain(t.gbufferPrecision);
      for (const k of ["gbufferPacked", "fxaa", "motionResolution", "halfReflections", "halfDepthOfField"] as const)
        expect(typeof t[k]).toBe("boolean");
    }
  });
  it("leaves the effects alone until the last rungs", () => {
    for (const t of LADDER.slice(0, -2)) {
      for (const k of ["shadows", "reflections", "skyShading", "subsurface", "bloom", "studLod"] as const) expect(k in t).toBe(false);
    }
  });
  it("has the defaults on it", () => {
    const d = DEFAULTS.view;
    expect(LADDER.some((t) => describeChanges(d, t).length === 0)).toBe(true);
  });
});

describe("describeChanges", () => {
  it("names what changes, as the Render panel does", () => {
    const changes = describeChanges(DEFAULTS.view, LADDER[0]);
    expect(changes).toContain("Multisampling: off → 4×");
    expect(changes).toContain("Precision: 8-bit colours and normals → 16-bit");
    expect(changes).toContain("Smooth edges (FXAA): on → off");
  });
  it("says nothing of what stays", () => {
    const after = withTuning(DEFAULTS.view, LADDER[7]);
    expect(describeChanges(after, LADDER[7])).toEqual([]);
    expect(describeChanges(DEFAULTS.view, LADDER[7])).toContain("Resolution: 2× → 1×");
  });
});

describe("gpuLabel", () => {
  it("takes the GPU's name out of ANGLE's", () => {
    expect(gpuLabel("ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified Version)")).toBe("Apple M5 Pro");
    expect(gpuLabel("ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 (0x00002206) Direct3D11 vs_5_0 ps_5_0, D3D11)")).toBe(
      "NVIDIA GeForce RTX 3080",
    );
    expect(gpuLabel("ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)")).toBe(
      "Mesa Intel(R) UHD Graphics 620 (KBL GT2)",
    );
  });
  it("leaves other names as they are", () => {
    expect(gpuLabel("Apple GPU")).toBe("Apple GPU");
    expect(gpuLabel("")).toBe("");
  });
});
