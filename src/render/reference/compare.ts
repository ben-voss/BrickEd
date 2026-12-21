// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * How far a picture is from a reference, as people see it: per pixel, the
 * colour difference ΔE (CIE76: distance in CIELAB, where about 2.3 is the
 * smallest difference most people notice), and the lightness difference
 * (whether the picture is too dark or too light, not just different).
 * Only pixels where either picture shows something other than the
 * background count.
 */

export interface Comparison {
  /** Pixels compared (not background in either picture). */
  pixels: number;
  /** Mean ΔE over those pixels. */
  meanDeltaE: number;
  /** 95th percentile ΔE: the worst parts, short of outliers. */
  p95DeltaE: number;
  /** Mean lightness difference (L*, 0-100), picture minus reference: < 0 is too dark. */
  lightnessBias: number;
  /** Share of the compared pixels with ΔE over 5 (clearly different). */
  over5: number;
  /** ΔE as a picture: black (same) through red and yellow to white (ΔE 20 or more); background grey. */
  heat: Uint8ClampedArray;
}

/**
 * Compares `picture` with `reference` (8-bit sRGB RGBA, same size).
 * `background` is the picture's background (sRGB, 0-255), and
 * `referenceBackground` the reference's, if it differs.
 */
export function compareImages(
  picture: Uint8ClampedArray,
  reference: Uint8ClampedArray,
  background: readonly [number, number, number],
  referenceBackground = background,
): Comparison {
  if (picture.length !== reference.length) throw new Error("The pictures differ in size.");
  const n = picture.length / 4;
  const heat = new Uint8ClampedArray(picture.length);
  const deltas: number[] = [];
  let sum = 0;
  let bias = 0;
  let over5 = 0;
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (isBackground(picture, o, background) && isBackground(reference, o, referenceBackground)) {
      heat.set([96, 96, 96, 255], o);
      continue;
    }
    lab(picture[o], picture[o + 1], picture[o + 2], a);
    lab(reference[o], reference[o + 1], reference[o + 2], b);
    const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    deltas.push(d);
    sum += d;
    bias += a[0] - b[0];
    if (d > 5) over5++;
    heat.set(heatColour(d), o);
  }
  const count = deltas.length;
  deltas.sort((x, y) => x - y);
  return {
    pixels: count,
    meanDeltaE: count ? sum / count : 0,
    p95DeltaE: count ? deltas[Math.min(count - 1, Math.floor(count * 0.95))] : 0,
    lightnessBias: count ? bias / count : 0,
    over5: count ? over5 / count : 0,
    heat,
  };
}

function isBackground(p: Uint8ClampedArray, o: number, bg: readonly [number, number, number]): boolean {
  return Math.abs(p[o] - bg[0]) <= 2 && Math.abs(p[o + 1] - bg[1]) <= 2 && Math.abs(p[o + 2] - bg[2]) <= 2;
}

/** 8-bit sRGB to CIELAB (D65), into `out`. */
export function lab(r: number, g: number, b: number, out: number[]): number[] {
  const lin = (c: number) => {
    const x = c / 255;
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 / 116) * t + 16 / 116);
  const [fx, fy, fz] = [f(X), f(Y), f(Z)];
  out[0] = 116 * fy - 16;
  out[1] = 500 * (fx - fy);
  out[2] = 200 * (fy - fz);
  return out;
}

/** ΔE 0 black, 7 red, 14 yellow, 20+ white. */
function heatColour(d: number): [number, number, number, number] {
  const t = Math.min(1, d / 20);
  const r = Math.min(1, t * 3);
  const g = Math.min(1, Math.max(0, t * 3 - 1));
  const b = Math.max(0, t * 3 - 2);
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), 255];
}
