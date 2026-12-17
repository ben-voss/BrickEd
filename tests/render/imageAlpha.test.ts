// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { UNMIX_GREY, unmix, type BlendSpace } from "../../src/render/imageAlpha";

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/**
 * One pixel of colour `rgb` (sRGB 0-255) covering `alpha` of the pixel, drawn
 * on black and on the grey, blended in `space` and encoded to 8-bit sRGB, as
 * the renderer would.
 */
function drawn(rgb: [number, number, number], alpha: number, space: BlendSpace) {
  const draw = (bgLinear: number) =>
    rgb.map((c) => {
      if (space === "linear") return Math.round(toSrgb(toLinear(c / 255) * alpha + bgLinear * (1 - alpha)) * 255);
      return Math.round(((c / 255) * alpha + toSrgb(bgLinear) * (1 - alpha)) * 255);
    });
  return { black: new Uint8ClampedArray([...draw(0), 255]), grey: new Uint8ClampedArray([...draw(UNMIX_GREY), 255]) };
}

describe("unmix", () => {
  for (const space of ["linear", "srgb"] as const) {
    it(`recovers colour and coverage (${space} blending)`, () => {
      for (const [rgb, alpha] of [
        [[200, 30, 40], 1],
        [[200, 30, 40], 0.5],
        [[20, 120, 240], 0.25],
        [[0, 0, 0], 0.3], // the ground's shadow
        [[255, 255, 255], 0.8],
      ] as [[number, number, number], number][]) {
        const { black, grey } = drawn(rgb, alpha, space);
        const out = unmix(black, grey, space, new Uint8ClampedArray(4));
        expect(Math.abs(out[3] - alpha * 255)).toBeLessThanOrEqual(2);
        // Colour is only meaningful where enough of it shows; rounding grows as alpha shrinks.
        for (let c = 0; c < 3; c++) expect(Math.abs(out[c] - rgb[c])).toBeLessThanOrEqual(alpha >= 0.5 ? 3 : 8);
      }
    });
  }

  it("leaves the bare background fully transparent", () => {
    const { black, grey } = drawn([0, 0, 0], 0, "linear");
    expect([...unmix(black, grey, "linear", new Uint8ClampedArray(4))]).toEqual([0, 0, 0, 0]);
  });
});
