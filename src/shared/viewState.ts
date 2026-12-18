// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * How a document was left: the Model Tree, what was hidden and selected, the
 * submodel being edited, the step shown and each 3D view's camera. Kept for
 * each file (by path, or by name in the browser) with a fingerprint of the
 * file's text, and given back only while the file is unchanged: positions
 * in a changed file may point at other parts.
 *
 * Parts are named by position, not by id (ids are made afresh on each
 * load): a reference path of positions among each file's references, from
 * the main model down ("3/7": the 4th reference of the main model, then the
 * 8th of the submodel it places).
 */
export interface ViewState {
  version: 1;
  /** Copies hidden (each one's position path). */
  hidden: string[];
  /** The submodel copy being edited (position path), [] for the main model. */
  context: number[];
  /** Selected references of the file being edited: their positions in it. */
  selection: number[];
  /** The step shown, as a step of a file (by key), or null for all of them. */
  shownStep: { file: string; step: number } | null;
  tree: TreeState;
  /** By 3D view id. */
  cameras: Record<string, CameraState>;
}

/** The Model Tree's folding, with its row keys in positions (see treeKey in core/document/viewState). */
export interface TreeState {
  /** Steps fold unless opened (else open unless folded); `toggled` lists the step headers that went the other way. */
  foldByDefault: boolean;
  toggled: string[];
  /** Submodel rows opened. */
  expanded: string[];
  scrollTop: number;
}

export interface CameraState {
  /** World space (three.js). */
  position: [number, number, number];
  target: [number, number, number];
  /** Which way is up on screen (world space); +Y when missing (views saved before turning was free). */
  up?: [number, number, number];
  /** The orthographic camera: half the height it shows at zoom 1, and its zoom. */
  orthoHalf: number;
  orthoZoom: number;
}

/** One file's state, as stored. */
export interface ViewStateEntry {
  /** The file's path, or "name:" and its name where there is none (the browser). */
  key: string;
  /** Fingerprint of the file's text (see fingerprint in core/document/viewState). */
  hash: string;
  state: ViewState;
}

/** How many files' states are kept: the oldest go. */
export const VIEW_STATES_KEPT = 100;

/** The stored key for a file. */
export const viewStateKey = (path: string | null, name: string) => path ?? `name:${name}`;

/** The state for a file's text, if one was kept: its own key's first, else (a file moved, or copied unchanged) any with the same text. */
export function findViewState(entries: readonly ViewStateEntry[], key: string, hash: string): ViewState | null {
  const found = entries.find((e) => e.key === key && e.hash === hash) ?? entries.find((e) => e.hash === hash);
  return found?.state.version === 1 ? found.state : null;
}

/** The entries with a file's state put first, in place of any older state of the same file (or the same text). */
export function putViewState(entries: readonly ViewStateEntry[], entry: ViewStateEntry, kept = VIEW_STATES_KEPT): ViewStateEntry[] {
  return [entry, ...entries.filter((e) => e.key !== entry.key && e.hash !== entry.hash)].slice(0, kept);
}
