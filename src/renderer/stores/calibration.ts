// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { defineStore } from "pinia";
import { ref, shallowRef } from "vue";
import { useViewStore } from "./view";
import { useSetting, type ViewSettings } from "../settings";
import { calibrate, CalibrationStopped } from "../calibration/benchmark";
import { describeChanges, type Tuning } from "../calibration/choose";

/** Where Choose Settings for This Computer is: offered (on first use), timing, done, or failed. */
export type CalibrationPhase = "idle" | "offer" | "running" | "done" | "failed";

export interface CalibrationOutcome {
  /** What changed, as the Render panel names the settings (empty: they already suited). */
  changes: string[];
  /** Even the quickest settings were slower than smooth. */
  over: boolean;
  onBattery: boolean | null;
  /** The settings changed, as they were before (for Undo). */
  before: Partial<ViewSettings>;
  /** Frames a second while turning, and the time a sharp frame takes (ms), with what was chosen. */
  fps: number;
  stillMs: number;
}

/**
 * Choose Settings for This Computer (the Render panel's button, and offered
 * once, the first time BrickEd is used with a library): times a test scene
 * (see calibration/) and puts in the settings that look best while staying
 * smooth, with Undo.
 */
export const useCalibrationStore = defineStore("calibration", () => {
  const view = useViewStore();
  const record = useSetting("calibration");
  const phase = ref<CalibrationPhase>("idle");
  const progress = ref(0);
  const message = ref("");
  const error = ref("");
  const outcome = shallowRef<CalibrationOutcome | null>(null);
  let stop: AbortController | null = null;

  /** The first time: asks whether to choose settings now (asked once, whatever the answer). */
  function offer() {
    record.value = { ...record.value, asked: true };
    phase.value = "offer";
  }

  /** Starts it (the dialog then gives the view somewhere to go: run). */
  function start() {
    record.value = { ...record.value, asked: true };
    outcome.value = null;
    error.value = "";
    progress.value = 0;
    phase.value = "running";
  }

  /** Times the scene in a view in `host`, and puts in what it chose. */
  async function run(host: HTMLElement) {
    stop = new AbortController();
    try {
      const settings = { ...view.settings };
      const c = await calibrate({
        host,
        settings,
        apply: (e, s) => view.applyTo(e, s),
        progress: (d, m) => {
          progress.value = d;
          message.value = m;
        },
        signal: stop.signal,
      });
      const tuning: Tuning = c.choice.tuning;
      const before: Partial<ViewSettings> = {};
      for (const k of Object.keys(tuning) as (keyof Tuning)[]) (before as Record<string, unknown>)[k] = view.settings[k];
      const changes = describeChanges(view.settings, tuning);
      Object.assign(view.settings, tuning);
      record.value = { asked: true, gpu: c.gpu, at: new Date().toISOString() };
      outcome.value = {
        changes,
        over: c.choice.over,
        onBattery: c.onBattery,
        before,
        fps: Math.min(Math.round(1000 / Math.max(c.choice.cost.moving, 1e-3)), Math.round(c.refreshHz)),
        stillMs: c.choice.cost.still,
      };
      phase.value = "done";
    } catch (e) {
      if (e instanceof CalibrationStopped && stop?.signal.aborted) {
        phase.value = "idle";
      } else {
        error.value = e instanceof Error ? e.message : String(e);
        phase.value = "failed";
      }
    } finally {
      stop = null;
    }
  }

  /** Stops timing: nothing changes. */
  function cancel() {
    if (stop) stop.abort();
    else phase.value = "idle";
  }

  /** Puts back the settings it changed. */
  function undo() {
    if (outcome.value) Object.assign(view.settings, outcome.value.before);
    outcome.value = null;
    phase.value = "idle";
  }

  function close() {
    if (phase.value === "running") return cancel();
    phase.value = "idle";
  }

  return { record, phase, progress, message, error, outcome, offer, start, run, cancel, undo, close };
});
