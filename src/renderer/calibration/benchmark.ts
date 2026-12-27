// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { renderHub } from "@render/RenderHub";
import { Editor } from "../editor/Editor";
import type { ViewSettings } from "../settings";
import { budgetFor, chooseRung, gpuLabel, LADDER, withTuning, type Budget, type Choice, type FrameCost, type Tuning } from "./choose";
import { benchmarkScene } from "./scene";

/**
 * Times the calibration scene with each rung of the ladder the search asks
 * for, in a view of its own the size the documents are shown at, and chooses
 * the settings (see choose.ts). Nothing is changed: the caller puts the
 * choice in.
 */

export interface Calibration {
  choice: Choice;
  budget: Budget;
  /** The display's refresh rate, as measured (frames a second). */
  refreshHz: number;
  /** The graphics, as the browser names them ("" if it doesn't). */
  gpu: string;
  /** Whether the computer was running on its battery (null if not known): it may draw slower than plugged in. */
  onBattery: boolean | null;
}

export interface BenchmarkOptions {
  /** Where the view goes (in the page, with a size). */
  host: HTMLElement;
  /** The settings now: the rungs are put in over them, so the effects and style chosen are those timed. */
  settings: ViewSettings;
  /** Puts settings into an Editor's viewer (as the view store does). */
  apply: (e: Editor, s: ViewSettings) => void;
  /** Share done (0 to 1), and what is going on. */
  progress: (done: number, message: string) => void;
  signal?: AbortSignal;
}

const VIEW = "calibration";
/** A batch of frames timed takes about this long (ms), and a measurement is the median of this many. */
const BATCH_MS = 60;
const BATCHES = 3;
const MAX_BATCH_FRAMES = 20;

const nextFrame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

export class CalibrationStopped extends Error {
  constructor(message = "Stopped") {
    super(message);
  }
}

/** The display's refresh rate: frames a second, from the time between animation frames. */
async function refreshRate(check: () => void): Promise<number> {
  const gaps: number[] = [];
  let last = await nextFrame();
  for (let i = 0; i < 24; i++) {
    check();
    const t = await nextFrame();
    gaps.push(t - last);
    last = t;
  }
  return 1000 / median(gaps);
}

function gpuName(): string {
  try {
    const gl = renderHub.renderer.getContext();
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    return gpuLabel(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? ""));
  } catch {
    return "";
  }
}

async function battery(): Promise<boolean | null> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<{ charging: boolean }> };
  try {
    return nav.getBattery ? !(await nav.getBattery()).charging : null;
  } catch {
    return null;
  }
}

export async function calibrate(o: BenchmarkOptions): Promise<Calibration> {
  const check = () => {
    if (o.signal?.aborted) throw new CalibrationStopped();
    // A hidden window draws no frames (or few): its timings would mean nothing.
    if (document.hidden) throw new CalibrationStopped("The window was hidden: choosing settings needs it in front.");
  };
  o.progress(0, "Loading the test scene…");
  const e = new Editor();
  const view = e.viewer.addView(VIEW);
  o.host.append(view.host);
  try {
    o.apply(e, o.settings);
    await e.open(benchmarkScene(), "calibration.ldr", null);
    await e.setGround(o.settings.ground);
    check();
    if (e.viewer.stats().placements === 0) throw new Error("The test scene's parts aren't in the library.");
    // Sized (the resize observer), framed on the scene, and drawn once.
    await nextFrame();
    await nextFrame();
    e.viewer.frameModel();
    o.progress(0, "Measuring the display…");
    const refreshHz = await refreshRate(check);
    const budget = budgetFor(refreshHz);

    const measure = async (tuning: Tuning): Promise<FrameCost> => {
      renderHub.setMaxPixelRatio(tuning.maxPixelRatio ?? o.settings.maxPixelRatio);
      o.apply(e, withTuning(o.settings, tuning));
      await nextFrame();
      check();
      // The first frames build the shaders for these settings, and the pictures they draw in: not counted.
      const first = e.viewer.timeDraws(VIEW, 2, false);
      e.viewer.timeDraws(VIEW, 2, true);
      const frames = Math.max(1, Math.min(MAX_BATCH_FRAMES, Math.round(BATCH_MS / Math.max(first, 0.1))));
      const time = async (moving: boolean) => {
        const each: number[] = [];
        for (let b = 0; b < BATCHES; b++) {
          // A frame in between, for the page (and the progress) to keep up.
          await nextFrame();
          check();
          each.push(e.viewer.timeDraws(VIEW, frames, moving));
        }
        return median(each);
      };
      return { still: await time(false), moving: await time(true) };
    };

    o.progress(0.05, "Trying settings…");
    const choice = await chooseRung(measure, budget, LADDER, (d) => o.progress(0.05 + 0.95 * d, "Trying settings…"));
    return { choice, budget, refreshHz, gpu: gpuName(), onBattery: await battery() };
  } finally {
    renderHub.setMaxPixelRatio(o.settings.maxPixelRatio);
    view.host.remove();
    e.dispose();
  }
}
