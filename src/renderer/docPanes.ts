// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * How the documents' tabs are laid out: in panes side by side, each with its
 * own row of tabs and the one in front of them shown. One pane is active: its
 * tab in front is the window's document (the menus and panels act on it).
 * Plain data and functions, kept by the editor store: each tab is in exactly
 * one pane, and there is always one pane, though it may have no tabs.
 */
export interface DocPane {
  id: string;
  /** Tab ids, left to right. */
  tabs: string[];
  /** The tab in front: one of tabs, or null when there are none. */
  front: string | null;
  /** Its share of the width: the panes' sizes add up to 1. */
  size: number;
}

export interface PaneLayout {
  panes: DocPane[];
  /** The active pane's id. */
  active: string;
}

/** At most this many panes, each at least MIN_SIZE of the width. */
export const MAX_PANES = 4;
export const MIN_SIZE = 0.12;

let nextPane = 1;
const pane = (tabs: string[] = []): DocPane => ({ id: `pane-${nextPane++}`, tabs, front: tabs[0] ?? null, size: 1 });

export function newLayout(): PaneLayout {
  const p = pane();
  return { panes: [p], active: p.id };
}

export const paneOf = (l: PaneLayout, tab: string) => l.panes.find((p) => p.tabs.includes(tab)) ?? null;
export const activePane = (l: PaneLayout) => l.panes.find((p) => p.id === l.active) ?? l.panes[0];
/** The window's document: the active pane's tab in front. */
export const focused = (l: PaneLayout) => activePane(l).front;

/** Shares the width out again, in proportion to what each pane had. */
function normalise(l: PaneLayout) {
  const total = l.panes.reduce((s, p) => s + p.size, 0) || 1;
  for (const p of l.panes) p.size /= total;
}

/** Takes an emptied pane away (unless it is the last), its width to its neighbour. Keeps `active` valid. */
function dropIfEmpty(l: PaneLayout, p: DocPane) {
  if (p.tabs.length || l.panes.length === 1) return;
  const i = l.panes.indexOf(p);
  l.panes.splice(i, 1);
  const n = l.panes[Math.max(0, i - 1)];
  n.size += p.size;
  if (l.active === p.id) l.active = n.id;
}

/**
 * Brings the layout in line with the open tabs and the window's document:
 * tabs no longer open go, new ones join the active pane (`first` ones at the
 * start of its row, the rest at the end), and `focus` comes to the front of
 * its pane, which becomes the active one.
 */
export function sync(l: PaneLayout, open: readonly string[], focus: string | null, first: readonly string[] = []) {
  const openSet = new Set(open);
  for (const p of [...l.panes]) {
    p.tabs = p.tabs.filter((t) => openSet.has(t));
    if (p.front && !openSet.has(p.front)) p.front = p.tabs[0] ?? null;
    dropIfEmpty(l, p);
  }
  const target = activePane(l);
  for (const t of open) {
    if (paneOf(l, t)) continue;
    if (first.includes(t)) target.tabs.unshift(t);
    else target.tabs.push(t);
    target.front ??= t;
  }
  const at = focus === null ? null : paneOf(l, focus);
  if (at) {
    at.front = focus;
    l.active = at.id;
  }
  normalise(l);
}

/**
 * Takes a tab out as it closes: the tab beside it (to the right, or else the
 * left) comes to the front of its pane, or an emptied pane goes. Returns the
 * window's document afterwards.
 */
export function removeTab(l: PaneLayout, tab: string): string | null {
  const p = paneOf(l, tab);
  if (!p) return focused(l);
  const i = p.tabs.indexOf(tab);
  p.tabs.splice(i, 1);
  if (p.front === tab) p.front = p.tabs[i] ?? p.tabs[i - 1] ?? null;
  dropIfEmpty(l, p);
  normalise(l);
  return focused(l);
}

/**
 * Moves a tab to position `index` of pane `to`'s row (its own pane's too, to
 * reorder it), in front there, and that pane active. The pane it leaves goes
 * if it is left empty.
 */
export function moveTab(l: PaneLayout, tab: string, to: string, index: number) {
  const from = paneOf(l, tab);
  const dest = l.panes.find((p) => p.id === to);
  if (!from || !dest) return;
  const i = from.tabs.indexOf(tab);
  from.tabs.splice(i, 1);
  // Its place counted with it still in the row (as a drop sees it).
  if (from === dest && index > i) index--;
  dest.tabs.splice(Math.max(0, Math.min(index, dest.tabs.length)), 0, tab);
  if (from !== dest && from.front === tab) from.front = from.tabs[i] ?? from.tabs[i - 1] ?? null;
  dest.front = tab;
  l.active = dest.id;
  dropIfEmpty(l, from);
  normalise(l);
}

/** Whether `tab` can go in a new pane beside `beside`: not when it would leave its own pane empty only to sit beside it again. */
export function canSplit(l: PaneLayout, tab: string, beside: string, side: "left" | "right") {
  const from = paneOf(l, tab);
  const at = l.panes.findIndex((p) => p.id === beside);
  if (!from || at < 0 || l.panes.length >= MAX_PANES) return false;
  if (from.tabs.length > 1) return true;
  // Alone in its pane: a new pane is only worth it somewhere else.
  const fromAt = l.panes.indexOf(from);
  const newAt = side === "left" ? at : at + 1;
  return newAt !== fromAt && newAt !== fromAt + 1;
}

/**
 * Moves a tab into a new pane to the left or right of pane `beside`, which
 * gives it half its width. The new pane is active, the tab in front.
 */
export function splitWith(l: PaneLayout, tab: string, beside: string, side: "left" | "right") {
  if (!canSplit(l, tab, beside, side)) return;
  const from = paneOf(l, tab)!;
  const at = l.panes.find((p) => p.id === beside)!;
  const i = from.tabs.indexOf(tab);
  from.tabs.splice(i, 1);
  if (from.front === tab) from.front = from.tabs[i] ?? from.tabs[i - 1] ?? null;
  const p = pane([tab]);
  p.size = at.size / 2;
  at.size /= 2;
  l.panes.splice(l.panes.indexOf(at) + (side === "right" ? 1 : 0), 0, p);
  l.active = p.id;
  dropIfEmpty(l, from);
  normalise(l);
}

/**
 * Moves the edge between pane `left` and the next by `delta` of the width,
 * keeping each at least MIN_SIZE.
 */
export function resize(l: PaneLayout, left: string, delta: number) {
  const i = l.panes.findIndex((p) => p.id === left);
  const a = l.panes[i];
  const b = l.panes[i + 1];
  if (!a || !b) return;
  const d = Math.max(MIN_SIZE - a.size, Math.min(b.size - MIN_SIZE, delta));
  a.size += d;
  b.size -= d;
}
