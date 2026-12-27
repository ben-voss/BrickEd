// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { ViewSettings } from "../settings";

/**
 * Choosing render settings for a computer: a ladder of settings from the best
 * looking to the quickest to draw, the time a frame may take (from the
 * display's refresh rate), and a search for the best rung whose frames fit.
 * Pure: the timings come from a function (the benchmark, or a test's).
 */

/** The settings the calibration chooses: the Speed settings and the resolution, and, only on the last rungs, effects. */
export type Tuning = Partial<
  Pick<
    ViewSettings,
    | "maxPixelRatio"
    | "gbufferSamples"
    | "gbufferPrecision"
    | "gbufferPacked"
    | "fxaa"
    | "motionResolution"
    | "halfReflections"
    | "halfDepthOfField"
    | "studLod"
    | "skyShading"
    | "subsurface"
    | "bloom"
    | "shadows"
    | "reflections"
  >
>;

/** The settings a rung sets: those of the Speed section, which every rung gives a value. */
const SPEED = (
  maxPixelRatio: number,
  gbufferSamples: number,
  gbufferPrecision: ViewSettings["gbufferPrecision"],
  fast: { packed?: boolean; fxaa: boolean; motion: boolean; half: boolean },
): Tuning => ({
  maxPixelRatio,
  gbufferSamples,
  gbufferPrecision,
  gbufferPacked: fast.packed ?? false,
  fxaa: fast.fxaa,
  motionResolution: fast.motion,
  halfReflections: fast.half,
  halfDepthOfField: fast.half,
});

const FAST = { packed: true, fxaa: true, motion: true, half: true };

/**
 * Best first. Each rung draws no slower than the one before. Until the last two,
 * only how the picture is drawn changes (multisampling, precision, resolution),
 * not what is in it: the effects (shadows, reflections, sky shading...) stay as the
 * user has them. The last two turn effects off, for computers that are slow even so.
 */
export const LADDER: readonly Tuning[] = [
  SPEED(2, 4, "half", { fxaa: false, motion: false, half: false }),
  SPEED(2, 4, "albedo8", { fxaa: false, motion: true, half: false }),
  SPEED(2, 2, "albedo8", { fxaa: false, motion: true, half: false }),
  SPEED(2, 0, "all8", { fxaa: true, motion: true, half: false }),
  SPEED(2, 0, "all8", { fxaa: true, motion: true, half: true }), // the defaults
  SPEED(2, 0, "all8", FAST),
  SPEED(1.5, 0, "all8", FAST),
  SPEED(1, 0, "all8", FAST),
  { ...SPEED(1, 0, "all8", FAST), studLod: true, skyShading: false, subsurface: false, bloom: false },
  { ...SPEED(1, 0, "all8", FAST), studLod: true, skyShading: false, subsurface: false, bloom: false, shadows: false, reflections: false },
];

/** What a rung's frames take (ms): one drawn sharp with the view still, and one while it turns. */
export interface FrameCost {
  still: number;
  moving: number;
}

/** What a frame may take (ms). */
export type Budget = FrameCost;

/** Turning is smooth at up to 60 frames a second: past that, the picture is worth more than more frames. */
const MAX_TURNING_RATE = 60;
/** A share of each frame left for everything else (the page, the controls, other views). */
const HEADROOM = 0.8;
/** A view drawn sharp (after an edit, a click, or when it stops turning) shows in two frames at 60 a second. */
const STILL_MS = 1000 / 30;

/** The display's refresh rate (frames a second) as frame budgets: turning keeps up with it, up to 60. */
export function budgetFor(refreshHz: number): Budget {
  const rate = Math.min(Number.isFinite(refreshHz) && refreshHz > 0 ? refreshHz : 60, MAX_TURNING_RATE);
  return { moving: (1000 / rate) * HEADROOM, still: STILL_MS };
}

export const fits = (cost: FrameCost, budget: Budget) => cost.moving <= budget.moving && cost.still <= budget.still;

export interface Choice {
  /** The rung chosen, and its settings. */
  rung: number;
  tuning: Tuning;
  cost: FrameCost;
  /** Whether even it was over the budget (the quickest there is was chosen). */
  over: boolean;
  /** Every rung measured, by rung. */
  measured: Map<number, FrameCost>;
}

/**
 * The best rung whose frames fit the budget: a binary search, the ladder being
 * slower the higher up (so a handful of rungs are measured, not all of them).
 * `measure` times one rung; `progress` is told the share done (0 to 1).
 */
export async function chooseRung(
  measure: (tuning: Tuning, rung: number) => Promise<FrameCost>,
  budget: Budget,
  ladder: readonly Tuning[] = LADDER,
  progress: (done: number) => void = () => {},
): Promise<Choice> {
  const measured = new Map<number, FrameCost>();
  // At most this many steps: the search halves what's left each time.
  const steps = Math.ceil(Math.log2(ladder.length)) + 1;
  const cost = async (i: number) => {
    let c = measured.get(i);
    if (!c) {
      c = await measure(ladder[i], i);
      measured.set(i, c);
      progress(Math.min(measured.size / steps, 1));
    }
    return c;
  };
  // The first rung that fits lies in [lo, hi]; hi fits, or is the last rung.
  let lo = 0;
  let hi = ladder.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (fits(await cost(mid), budget)) hi = mid;
    else lo = mid + 1;
  }
  const c = await cost(lo);
  progress(1);
  return { rung: lo, tuning: ladder[lo], cost: c, over: !fits(c, budget), measured };
}

/** The settings with a rung's put in. */
export function withTuning(settings: ViewSettings, tuning: Tuning): ViewSettings {
  return { ...settings, ...tuning };
}

/** The names the Render panel gives the settings, for saying what changed. */
const NAMES: Record<keyof Tuning, string> = {
  maxPixelRatio: "Resolution",
  gbufferSamples: "Multisampling",
  gbufferPrecision: "Precision",
  gbufferPacked: "Three targets",
  fxaa: "Smooth edges (FXAA)",
  motionResolution: "Lower resolution while moving",
  halfReflections: "Reflections at half resolution",
  halfDepthOfField: "Depth of field at half resolution",
  studLod: "Stud level of detail",
  skyShading: "Sky shading",
  subsurface: "Subsurface scattering",
  bloom: "Bloom",
  shadows: "Shadows",
  reflections: "Reflections",
};

const PRECISION = { half: "16-bit", albedo8: "8-bit colours", all8: "8-bit colours and normals" } as const;

/** A setting's value as the Render panel shows it. */
function shown(key: keyof Tuning, v: unknown): string {
  if (typeof v === "boolean") return v ? "on" : "off";
  if (key === "maxPixelRatio") return `${v}×`;
  if (key === "gbufferSamples") return v === 0 ? "off" : `${v}×`;
  if (key === "gbufferPrecision") return PRECISION[v as ViewSettings["gbufferPrecision"]];
  return String(v);
}

/** What putting `tuning` in changes, as the Render panel names it: "Multisampling: off → 2×". */
export function describeChanges(before: ViewSettings, tuning: Tuning): string[] {
  const out: string[] = [];
  for (const key of Object.keys(NAMES) as (keyof Tuning)[]) {
    if (!(key in tuning) || tuning[key] === before[key]) continue;
    out.push(`${NAMES[key]}: ${shown(key, before[key])} → ${shown(key, tuning[key])}`);
  }
  return out;
}

/**
 * The graphics' name as a person knows it, from the browser's: Chrome's comes
 * through ANGLE ("ANGLE (Apple, ANGLE Metal Renderer: Apple M5 Pro, Unspecified
 * Version)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 (0x00002206) Direct3D11
 * vs_5_0 ps_5_0, D3D11)"): the part that names the GPU.
 */
export function gpuLabel(name: string): string {
  const inner = /^ANGLE \((.*)\)$/.exec(name.trim())?.[1];
  if (!inner) return name.trim();
  const parts = inner.split(", ");
  return (parts[1] ?? parts[0])
    .replace(/^ANGLE [\w ]+ Renderer: /, "")
    .replace(/ \(0x[0-9a-f]+\)/i, "")
    .replace(/ Direct3D.*$/, "")
    .trim();
}
