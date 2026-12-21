// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The reference harness (development only): draws a Viewer's active view
 * three ways and compares them:
 *
 *   reference  path traced (pathTraced.ts): what the light really does
 *   settled    the real-time picture once it has settled (reflections and
 *              ambient occlusion averaged over frames, the sky drawn in full)
 *   first      the real-time picture's first frame, as it is the moment the
 *              view stops changing
 *
 * settled against reference measures accuracy; first against settled
 * measures how much the picture changes after things stop (the goal: none).
 * Pictures come back as PNG data URLs, numbers as Comparison less its heat.
 */

import type { Viewer } from "../Viewer";
import { compareImages, type Comparison } from "./compare";
import { pathTrace } from "./pathTraced";

export interface MeasureOptions {
  width: number;
  height: number;
  /** Path-traced samples per pixel. */
  samples: number;
  bounces?: number;
  /** Called now and then with the path-traced samples per pixel so far. */
  onProgress?: (samples: number) => void;
}

export type Score = Omit<Comparison, "heat">;

export interface Measurement {
  images: { reference: string; settled: string; first: string; heatSettled: string; heatFirst: string };
  /** Accuracy: the settled picture against the path-traced one. */
  settled: Score;
  /** The first frame against the path-traced one. */
  first: Score;
  /** How much the picture changes as it settles. */
  settling: Score;
  /**
   * The reference's own noise, as mean ΔE: a render with a quarter of the
   * samples against the full one, halved (noise falls with the square root
   * of the samples). Accuracy differences below this are noise, not error.
   */
  noiseFloor: number;
  referenceMs: number;
}

export async function measure(viewer: Viewer, opts: MeasureOptions): Promise<Measurement> {
  const { width, height } = opts;
  const pixels = async (settle: boolean) =>
    (await viewer.renderImage(null, width, height, false, settle)).getContext("2d")!.getImageData(0, 0, width, height).data;
  const first = await pixels(false);
  const settled = await pixels(true);
  const snap = viewer.referenceSnapshot(null, width, height);
  const quarter = await pathTrace(snap, width, height, {
    ...opts,
    samples: Math.max(1, Math.round(opts.samples / 4)),
    onProgress: undefined,
  });
  const ref = await pathTrace(snap, width, height, opts);

  const corner = (p: Uint8ClampedArray) => [p[0], p[1], p[2]] as [number, number, number];
  const a = compareImages(settled, ref.rgba, corner(settled), corner(ref.rgba));
  const b = compareImages(first, ref.rgba, corner(first), corner(ref.rgba));
  const c = compareImages(first, settled, corner(first), corner(settled));
  const noise = compareImages(quarter.rgba, ref.rgba, corner(quarter.rgba), corner(ref.rgba));
  const score = ({ heat: _, ...rest }: Comparison): Score => rest;
  return {
    images: {
      reference: png(ref.rgba, width, height),
      settled: png(settled, width, height),
      first: png(first, width, height),
      heatSettled: png(a.heat, width, height),
      heatFirst: png(c.heat, width, height),
    },
    settled: score(a),
    first: score(b),
    settling: score(c),
    noiseFloor: noise.meanDeltaE / 2,
    referenceMs: ref.ms,
  };
}

/**
 * How much the picture changes after an edit settles: `edit` changes the
 * model; the picture drawn the moment it has (the sky occlusion not yet
 * drawn again, reflections not yet averaged) is compared with the same
 * picture once everything has settled.
 */
export async function measureEdit(
  viewer: Viewer,
  opts: Pick<MeasureOptions, "width" | "height">,
  edit: () => Promise<void>,
): Promise<{ score: Score; images: { firstEdit: string; settledEdit: string; heatEdit: string } }> {
  const { width, height } = opts;
  const pixels = async (settle: boolean) =>
    (await viewer.renderImage(null, width, height, false, settle)).getContext("2d")!.getImageData(0, 0, width, height).data;
  await edit();
  const first = await pixels(false);
  await new Promise((resolve) => setTimeout(resolve, 800));
  const settled = await pixels(true);
  const corner = (p: Uint8ClampedArray) => [p[0], p[1], p[2]] as [number, number, number];
  const { heat, ...score } = compareImages(first, settled, corner(first), corner(settled));
  return {
    score,
    images: { firstEdit: png(first, width, height), settledEdit: png(settled, width, height), heatEdit: png(heat, width, height) },
  };
}

function png(rgba: Uint8ClampedArray, width: number, height: number): string {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  return c.toDataURL("image/png");
}
