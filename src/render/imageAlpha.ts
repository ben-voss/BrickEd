// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A transparent background from two opaque pictures: the same frame drawn on
 * black and on grey. Where the background shows through (fully, at the
 * model's antialiased edges, through transparent parts, or under the ground
 * shadow), the two differ by how much of it shows; that gives each pixel's
 * alpha, and the picture on black is the colour times alpha.
 *
 * The arithmetic holds in the space the picture was blended in: linear for
 * the screen-space pipeline (it blends in linear HDR targets and encodes to
 * sRGB at the end), sRGB when drawing straight to the canvas (whose
 * antialiasing resolves the encoded colours).
 */

/** The grey drawn behind the second picture, in linear terms. */
export const UNMIX_GREY = 0.5;

export type BlendSpace = "linear" | "srgb";

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** 8-bit sRGB to the blend space, by table. */
function decodeTable(space: BlendSpace): Float32Array {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) t[i] = space === "linear" ? toLinear(i / 255) : i / 255;
  return t;
}

/**
 * Combines the two pictures (RGBA, same size; alpha ignored) into one with
 * alpha. Writes into `out` (may be `onBlack`'s own data).
 */
export function unmix(onBlack: Uint8ClampedArray, onGrey: Uint8ClampedArray, space: BlendSpace, out: Uint8ClampedArray = onBlack) {
  const decode = decodeTable(space);
  // The grey as it appears in the blend space.
  const grey = space === "linear" ? UNMIX_GREY : toSrgb(UNMIX_GREY);
  const encode = space === "linear" ? toSrgb : (c: number) => c;
  for (let i = 0; i < onBlack.length; i += 4) {
    const b0 = decode[onBlack[i]],
      b1 = decode[onBlack[i + 1]],
      b2 = decode[onBlack[i + 2]];
    const g0 = decode[onGrey[i]],
      g1 = decode[onGrey[i + 1]],
      g2 = decode[onGrey[i + 2]];
    // How much background shows, averaged over the channels (they agree up to rounding).
    const shows = (g0 - b0 + (g1 - b1) + (g2 - b2)) / (3 * grey);
    const a = Math.min(1, Math.max(0, 1 - shows));
    if (a < 0.5 / 255) {
      out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0;
      continue;
    }
    out[i] = Math.round(encode(Math.min(1, b0 / a)) * 255);
    out[i + 1] = Math.round(encode(Math.min(1, b1 / a)) * 255);
    out[i + 2] = Math.round(encode(Math.min(1, b2 / a)) * 255);
    out[i + 3] = Math.round(a * 255);
  }
  return out;
}
