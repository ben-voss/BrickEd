// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { ref, watch, type Ref } from "vue";
import type { RenderStyle } from "@render/Viewer";
import type { IndicatorMode } from "@render/AxisIndicator";
import type { BounceUpdates } from "@render/volume/BounceLight";
import type { GridSettings, PivotMode } from "./editor/Editor";
import type { LayoutPreset } from "./layouts";

/**
 * Every user preference: its default, where it is kept, and what a saved value
 * may be. The defaults are all in `DEFAULTS`, below; change one there.
 *
 * Preferences are kept per user in the window's localStorage, under the keys in
 * `STORAGE`. A saved value that isn't valid (from an older version, or edited by
 * hand) is replaced by the default, field by field for the settings that are
 * objects. Panel layouts are kept apart, in layouts.ts: they are arrangements,
 * not preferences. The library's folder and Rebrickable's data are app settings,
 * kept by the main process (src/main/settings.ts).
 */

/** Render settings: the Render panel, and the style buttons in the toolbar. */
export interface ViewSettings {
  style: RenderStyle;
  edges: boolean;
  conditional: boolean;
  fadeEdges: boolean;
  studLod: boolean;
  shadows: boolean;
  reflections: boolean;
  subsurface: boolean;
  /** How cloudy transparent plastic is (realistic only): 0 = perfectly clear. */
  cloudiness: number;
  /** Sky shading (realistic only): hollows and overhangs darker for the sky they don't see. */
  skyShading: boolean;
  /** Baseplate colour code, or null for no ground (realistic only). */
  ground: number | null;
  /** The sun's brightness (realistic only): 1 = the original soft light; more gives highlights that bloom. */
  sunBrightness: number;
  /** The light turns with the view, as if the model turned under it (else it stays put as the view goes round). */
  lightFollowsView: boolean;
  /** How the light bounced between parts keeps up as the light turns (for comparing: see BounceUpdates). */
  bounceUpdates: BounceUpdates;
  bloom: boolean;
  bloomStrength: number;
  variation: number;
  depthOfField: boolean;
  dofStrength: number;
  dofTilt: number;
  /** The corner brick in each view: labelled with axes, with sides, or hidden. */
  axisIndicator: IndicatorMode;
  /** Faster drawing: a moving view drawn smaller; reflections and depth of field worked out at half size. */
  motionResolution: boolean;
  halfReflections: boolean;
  halfDepthOfField: boolean;
  /** The screen-space pipeline's G-buffer: multisampling (4, 2, 0), precision, three targets in place of four, and FXAA after. */
  gbufferSamples: number;
  gbufferPrecision: "half" | "albedo8" | "all8";
  gbufferPacked: boolean;
  fxaa: boolean;
  /** The most device pixels drawn per CSS pixel (a display's own ratio, if lower, is used): 2, 1.5 or 1. */
  maxPixelRatio: number;
}

/** Choose Settings for This Computer: whether it was offered (on first use), and the graphics it last chose for. */
export interface CalibrationRecord {
  asked: boolean;
  /** The GPU it last ran on ("" if never, or not known), and when (an ISO date, "" if never). */
  gpu: string;
  at: string;
}

export interface Settings {
  view: ViewSettings;
  /** The grid moves and turns snap to, stud snapping, and collision detection. */
  grid: GridSettings;
  /** What selections turn about. */
  pivot: PivotMode;
  /** Fade the steps before the one shown. */
  fadeSteps: boolean;
  /** Number steps in dot notation (1, 1.1, 1.2, 2). */
  nestedSteps: boolean;
  /** The arrangement of 3D views new documents start with. */
  layoutPreset: LayoutPreset;
  /** The Parts panel's category, and how it shows parts. */
  partsCategory: string;
  partsView: "grid" | "list" | "text";
  /** Export Image's Transparent background. */
  imageTransparent: boolean;
  /** Export Instructions' choices (the style is the view's at the time). */
  instructions: {
    format: "html" | "pdf";
    size: "A4" | "Letter";
    landscape: boolean;
    fade: boolean;
    cover: boolean;
    partsList: boolean;
    callouts: boolean;
  };
  /** The version whose release notes the Start page was told not to show ("" for none): a new version's show again. */
  releaseNotesHidden: string;
  /** The newer files the Start page was told not to tell of ("" for none): newer ones still are told of again. */
  updatesPutOff: string;
  calibration: CalibrationRecord;
}

export const DEFAULTS: Readonly<Settings> = {
  view: {
    style: "realistic",
    edges: true,
    conditional: true,
    fadeEdges: true,
    studLod: true,
    shadows: true,
    reflections: true,
    subsurface: true,
    cloudiness: 0.2,
    skyShading: true,
    ground: null, // no ground (GROUND_COLOURS in stores/view.ts lists the baseplates)
    sunBrightness: 1.5,
    lightFollowsView: true,
    bounceUpdates: "spread",
    bloom: true,
    bloomStrength: 1,
    variation: 0.5,
    depthOfField: true,
    dofStrength: 0.1,
    dofTilt: 0,
    axisIndicator: "sides",
    motionResolution: true,
    halfReflections: true,
    halfDepthOfField: true,
    // Light by default (see the Speed settings): no multisampling, 8-bit targets, edges smoothed after.
    gbufferSamples: 0,
    gbufferPrecision: "all8",
    gbufferPacked: false,
    fxaa: true,
    maxPixelRatio: 2,
  },
  // The large grid (a stud across, a brick up, quarter turns), as Editor.ts's GRID_PRESETS.large.
  grid: { across: 20, vertical: 24, angle: 90, snap: true, studs: true, collide: false },
  pivot: "auto",
  fadeSteps: true,
  nestedSteps: false,
  layoutPreset: "single",
  partsCategory: "Brick",
  partsView: "grid",
  imageTransparent: false,
  instructions: { format: "pdf", size: "A4", landscape: true, fade: true, cover: true, partsList: true, callouts: true },
  releaseNotesHidden: "",
  updatesPutOff: "",
  calibration: { asked: false, gpu: "", at: "" },
};

type Key = keyof Settings;

/** Where each is kept in localStorage (the keys earlier versions used, so preferences carry over). */
const STORAGE: Record<Key, string> = {
  view: "bricked.view",
  grid: "bricked.grid",
  pivot: "bricked.pivot",
  fadeSteps: "bricked.steps.fade",
  nestedSteps: "bricked.steps.nested",
  layoutPreset: "bricked.layout.preset",
  partsCategory: "bricked.library.category",
  partsView: "bricked.library.view",
  imageTransparent: "bricked.image.transparent",
  instructions: "bricked.instructions",
  releaseNotesHidden: "bricked.start.notesHidden",
  updatesPutOff: "bricked.start.updatesPutOff",
  calibration: "bricked.render.calibration",
};

// ---- What a saved value may be -------------------------------------------------------

type Check = (v: unknown) => boolean;
const oneOf =
  (...values: unknown[]): Check =>
  (v) =>
    values.includes(v);
const isBool: Check = (v) => typeof v === "boolean";
const isNumber: Check = (v) => typeof v === "number" && Number.isFinite(v);
const isPositive: Check = (v) => isNumber(v) && (v as number) > 0;
const isText: Check = (v) => typeof v === "string" && v !== "";

/** Checks for each setting; for objects, one per field. */
const CHECKS: { [K in Key]: Settings[K] extends object ? Record<keyof Settings[K], Check> : Check } = {
  view: {
    style: oneOf("editor", "realistic"),
    edges: isBool,
    conditional: isBool,
    fadeEdges: isBool,
    studLod: isBool,
    shadows: isBool,
    reflections: isBool,
    subsurface: isBool,
    cloudiness: isNumber,
    skyShading: isBool,
    ground: (v) => v === null || isNumber(v),
    sunBrightness: isPositive,
    lightFollowsView: isBool,
    bounceUpdates: oneOf("full", "spread", "coarse"),
    bloom: isBool,
    bloomStrength: isNumber,
    variation: isNumber,
    depthOfField: isBool,
    dofStrength: isNumber,
    dofTilt: isNumber,
    axisIndicator: oneOf("axes", "sides", "off"),
    motionResolution: isBool,
    halfReflections: isBool,
    halfDepthOfField: isBool,
    gbufferSamples: oneOf(0, 2, 4),
    gbufferPrecision: oneOf("half", "albedo8", "all8"),
    gbufferPacked: isBool,
    fxaa: isBool,
    maxPixelRatio: oneOf(1, 1.5, 2),
  },
  grid: { across: isPositive, vertical: isPositive, angle: isPositive, snap: isBool, studs: isBool, collide: isBool },
  pivot: oneOf("auto", "centre", "origin"),
  fadeSteps: isBool,
  nestedSteps: isBool,
  layoutPreset: oneOf("single", "top-side"),
  partsCategory: isText,
  partsView: oneOf("grid", "list", "text"),
  imageTransparent: isBool,
  instructions: {
    format: oneOf("html", "pdf"),
    size: oneOf("A4", "Letter"),
    landscape: isBool,
    fade: isBool,
    cover: isBool,
    partsList: isBool,
    callouts: isBool,
  },
  releaseNotesHidden: (v) => typeof v === "string",
  updatesPutOff: (v) => typeof v === "string",
  calibration: { asked: isBool, gpu: (v) => typeof v === "string", at: (v) => typeof v === "string" },
};

/** A stored string as a value: JSON, or as earlier versions wrote some (a bare word; on/off or 1/0 for switches). */
function decode(text: string, fallback: unknown): unknown {
  if (typeof fallback === "boolean") {
    if (text === "on" || text === "1") return true;
    if (text === "off" || text === "0") return false;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// ---- Reading and writing -------------------------------------------------------------

/** A copy of the default, so changing what is returned never changes `DEFAULTS`. */
function defaultOf<K extends Key>(key: K): Settings[K] {
  const d = DEFAULTS[key];
  return (typeof d === "object" && d !== null ? { ...d } : d) as Settings[K];
}

/** The saved value, else the default (for objects, field by field). */
export function loadSetting<K extends Key>(key: K): Settings[K] {
  const fallback = defaultOf(key);
  let text: string | null = null;
  try {
    text = localStorage.getItem(STORAGE[key]);
  } catch {
    // Storage blocked: the defaults.
  }
  if (text === null) return fallback;
  const saved = decode(text, fallback);
  const check = CHECKS[key] as Check | Record<string, Check>;
  if (typeof check === "function") return (check(saved) ? saved : fallback) as Settings[K];
  if (typeof saved !== "object" || saved === null) return fallback;
  const out = fallback as unknown as Record<string, unknown>;
  for (const [field, ok] of Object.entries(check)) {
    const v = (saved as Record<string, unknown>)[field];
    if (ok(v)) out[field] = v;
  }
  return out as unknown as Settings[K];
}

export function saveSetting<K extends Key>(key: K, value: Settings[K]): void {
  try {
    localStorage.setItem(STORAGE[key], JSON.stringify(value));
  } catch {
    // Storage full or blocked: the setting lasts until the window closes.
  }
}

/** A setting as a ref, saved whenever it changes (deeply, for objects). */
export function useSetting<K extends Key>(key: K): Ref<Settings[K]> {
  const r = ref(loadSetting(key)) as Ref<Settings[K]>;
  watch(r, (v) => saveSetting(key, v), { deep: true });
  return r;
}

/** Forgets the saved value: the default applies from the next load. */
export function forgetSetting(key: Key): void {
  try {
    localStorage.removeItem(STORAGE[key]);
  } catch {
    // Nothing kept.
  }
}
