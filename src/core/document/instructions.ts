// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { actsAsPart, refsOf, type LdrDocument, type ModelFile } from "./Document";
import type { BuildOrder } from "./buildOrder";
import { partsList, type PartsListEntry } from "./partsList";
import { normaliseName } from "../ldraw/parse";
import { stepTurns, type StepTurn } from "./rotstep";

/**
 * Building instructions: the document's steps in build order (see
 * buildOrder.ts), each with the parts it adds, laid out on pages. A
 * submodel is built in line, just before the step that places it, in its
 * first copy; its first step says how many of it the model uses.
 */

export interface InstructionStep {
  /** The step's number through the whole model (its build order), from 1. */
  number: number;
  /** The file it is a step of, and that file's name. */
  file: string;
  name: string;
  /** Whether it is a step of the main model. */
  main: boolean;
  /** The copy being built, as a key path ("12/40"), or null for the main model. */
  model: string | null;
  /** Whether it is its model's first step (a submodel's starts with a heading). */
  first: boolean;
  /** How many copies of its model the whole model uses (1 for the main model). */
  copies: number;
  /** The parts it adds, for one copy of its model: a submodel placed in it isn't listed, as it is built in its own steps. */
  parts: PartsListEntry[];
  /** How it is seen (its ROTSTEP): null as the default view sees it. */
  turn: StepTurn | null;
}

/** A drawn copy, as the parts list counts them (see flatten.ts). */
interface Counted {
  key: string;
  part: string;
  color: number;
  counted?: { key: string; part: string; color: number };
}

/** The steps of the instructions, from the build order and the drawn copies (`placements`, flattened). */
export function instructionSteps(doc: LdrDocument, order: BuildOrder, placements: Iterable<Counted>): InstructionStep[] {
  const main = doc.files[0];
  if (!main) return [];
  const files = new Map(doc.files.map((f) => [f.key, f]));
  // Each reference's file, by id.
  const fileOf = new Map<number, string>();
  for (const f of doc.files) for (const r of refsOf(f)) fileOf.set(r.id, f.key);

  // A copy counts in the step that adds it to the deepest built file it is in, when it is in that file's built copy.
  const byStep = new Map<number, Counted[]>();
  for (const p of placements) {
    const ids = (p.counted?.key ?? p.key).split("/").map(Number);
    for (let i = ids.length - 1; i >= 0; i--) {
      const file = fileOf.get(ids[i]);
      const path = file === undefined ? undefined : order.buildPath.get(file);
      if (!path) continue;
      if (path.length === i && path.every((id, j) => id === ids[j])) {
        const k = order.addedAt.get(ids[i]);
        if (k !== undefined) byStep.set(k, [...(byStep.get(k) ?? []), p]);
      }
      break;
    }
  }

  const copies = copiesOf(doc);
  const turns = new Map(doc.files.map((f) => [f.key, stepTurns(f.lines)]));
  const seen = new Set<string>();
  return order.steps.map((s, i) => {
    const f = files.get(s.file);
    const path = order.buildPath.get(s.file) ?? [];
    const first = !seen.has(s.file);
    seen.add(s.file);
    return {
      number: i + 1,
      file: s.file,
      name: f?.name ?? s.file,
      main: f === main,
      model: path.length ? path.join("/") : null,
      first,
      copies: copies.get(s.file) ?? 1,
      parts: partsList(byStep.get(i + 1) ?? []),
      turn: turns.get(s.file)?.[s.step - 1] ?? null,
    };
  });
}

/** A small submodel has at most this many steps: built in a callout, when callouts are wanted. */
export const CALLOUT_STEPS = 3;

/** A submodel built in a box (a callout) on the page of the step that places it, in place of pages of its own. */
export interface Callout {
  /** Its copy, as a key path, and its file's name. */
  model: string;
  name: string;
  /** How many of it the whole model uses. */
  copies: number;
  /** Its steps, numbered from 1 in the callout (`index`). */
  steps: (InstructionStep & { index: number })[];
}

/** A step of the instructions, numbered through the book (`index`, from 1), with the callouts built for it. */
export interface PlannedStep extends InstructionStep {
  index: number;
  callouts: Callout[];
}

/**
 * Which submodels are built in callouts, and the steps left in the book.
 * A submodel is when its first copy is placed between LPub's
 * `0 !LPUB CALLOUT BEGIN` and `0 !LPUB CALLOUT END`, or (with `small`) when
 * it has at most CALLOUT_STEPS steps; and only if it builds no submodel
 * itself. Its steps go in a callout of the step that places it.
 */
export function planCallouts(doc: LdrDocument, order: BuildOrder, steps: readonly InstructionStep[], small: boolean): PlannedStep[] {
  const marked = new Set<number>();
  for (const f of doc.files) for (const id of calloutRefs(f)) marked.add(id);
  const built = [...order.buildPath];
  // The step that places each submodel built in a callout.
  const placedAt = new Map<string, number>();
  for (const [file, path] of built) {
    if (!path.length) continue;
    const nests = built.some(([g, p]) => g !== file && p.length > path.length && path.every((id, j) => p[j] === id));
    if (nests) continue;
    const ref = path[path.length - 1];
    const at = order.addedAt.get(ref);
    if (at === undefined) continue;
    if (marked.has(ref) || (small && (order.ofFile.get(file)?.length ?? 0) <= CALLOUT_STEPS)) placedAt.set(file, at);
  }
  const waiting = new Map<number, Callout[]>();
  const out: PlannedStep[] = [];
  for (const s of steps) {
    const at = placedAt.get(s.file);
    if (at !== undefined && s.model !== null) {
      const list = waiting.get(at) ?? [];
      let c = list.find((x) => x.model === s.model);
      if (!c) list.push((c = { model: s.model, name: s.name, copies: s.copies, steps: [] }));
      c.steps.push({ ...s, index: c.steps.length + 1 });
      waiting.set(at, list);
      continue;
    }
    out.push({ ...s, index: out.length + 1, callouts: waiting.get(s.number) ?? [] });
  }
  return out;
}

/** The references (ids) a file places between LPub's callout markers. */
function calloutRefs(file: ModelFile): number[] {
  const out: number[] = [];
  let inside = false;
  for (const l of file.lines) {
    if (l.kind === "ref") {
      if (inside) out.push(l.id);
      continue;
    }
    const m = /^\s*0\s+!?LPUB\s+CALLOUT\s+(BEGIN|END)\b/i.exec(l.kind === "raw" ? l.text : "");
    if (m) inside = m[1].toUpperCase() === "BEGIN";
  }
  return out;
}

/**
 * A model file's title and author, from its header: the title is its first
 * comment line that isn't a meta command (`0 Lighthouse Point`), the author
 * its `0 Author:` line.
 */
export function modelInfo(file: ModelFile | undefined): { title: string | null; author: string | null } {
  let title: string | null = null;
  let author: string | null = null;
  for (const l of file?.lines ?? []) {
    if (l.kind !== "raw") {
      if (title !== null || author !== null) break;
      continue;
    }
    const m = /^\s*0\s+(.*?)\s*$/.exec(l.text);
    if (!m || !m[1]) continue;
    const a = /^Author:\s*(.*)$/i.exec(m[1]);
    if (a) author ??= a[1] || null;
    else if (title === null && !/^(FILE|NOFILE|Name:|STEP|ROTSTEP|!|\/\/|BFC\b)/i.test(m[1])) title = m[1];
  }
  return { title, author };
}

/** How many copies of each submodel the main model uses, through every submodel it is in. */
function copiesOf(doc: LdrDocument): Map<string, number> {
  const files = new Map(doc.files.map((f) => [f.key, f]));
  const out = new Map<string, number>();
  const visit = (file: ModelFile, times: number, depth: number) => {
    out.set(file.key, (out.get(file.key) ?? 0) + times);
    if (depth >= 32) return;
    for (const r of refsOf(file)) {
      const sub = files.get(normaliseName(r.file));
      if (sub && sub !== doc.files[0] && !actsAsPart(sub)) visit(sub, times, depth + 1);
    }
  };
  if (doc.files[0]) visit(doc.files[0], 1, 0);
  return out;
}

/** The page sizes offered, in millimetres (portrait). */
export const PAGE_SIZES = { A4: { width: 210, height: 297 }, Letter: { width: 215.9, height: 279.4 } } as const;
export type PageSize = keyof typeof PAGE_SIZES;

/**
 * The sizes a step's page is laid out with, in millimetres (the HTML's CSS
 * uses the same, so what is worked out here is what prints): the page's
 * margin, the gap between steps, and the parts of a step above its picture.
 */
export const LAYOUT = {
  margin: 10,
  gap: 6,
  /** A submodel's "Build the …" heading, and the space under it. */
  heading: 10,
  headingGap: 2,
  /** The step's number: its width and height, and the space after it. */
  number: { width: 12, height: 10, gap: 4 },
  /** Each part in the parts box, the gaps between them, and the box's padding and border (both sides). */
  part: { width: 18, height: 14, columnGap: 3, rowGap: 1 },
  partsPadding: { x: 6, y: 3 },
  partsBorder: 0.8,
  /** The space between the step's top and its picture. */
  pictureGap: 2,
  /** The narrowest a step is, so its parts box has room. */
  minWidth: 70,
  /**
   * A callout, beside its step's picture: its padding and border (both
   * sides), the gap between its steps (and between callouts), the narrowest
   * one is, the most room its pictures take, and the row its "2×" takes.
   */
  callout: { padding: 6, border: 0.8, gap: 4, minWidth: 64, picture: { width: 60, height: 45 }, copies: 9 },
} as const;

/**
 * How the pictures are scaled, in millimetres on the page for each LDraw
 * unit: at least `readable` (a stud is 20 units, so 6 mm) where a model
 * fits a page at that, and up to `largest` where a page has room.
 */
const SCALE = { readable: 0.3, largest: 0.6 };

/** A page's content area (inside its margins), in millimetres. */
export function contentArea(size: PageSize, landscape: boolean): { width: number; height: number } {
  const p = PAGE_SIZES[size];
  const [w, h] = landscape ? [p.height, p.width] : [p.width, p.height];
  return { width: w - 2 * LAYOUT.margin, height: h - 2 * LAYOUT.margin };
}

/** The height of a step's heading, number and parts box, in millimetres, for a step `width` wide. */
export function stepTopHeight(step: { parts: number; heading: boolean }, width: number): number {
  const { number, part, partsPadding, partsBorder } = LAYOUT;
  const heading = step.heading ? LAYOUT.heading + LAYOUT.headingGap : 0;
  if (!step.parts) return heading + number.height;
  const inside = width - number.width - number.gap - partsPadding.x - partsBorder;
  const across = Math.max(1, Math.floor((inside + part.columnGap) / (part.width + part.columnGap)));
  const rows = Math.ceil(step.parts / across);
  const box = rows * part.height + (rows - 1) * part.rowGap + partsPadding.y + partsBorder;
  return heading + Math.max(number.height, box);
}

/** A page of steps: its steps, how many go across it, and the size of each picture on it (millimetres). */
export interface StepPage<T> {
  steps: T[];
  columns: number;
  /** Each step's width (the picture's, or the narrowest a step is; with callouts, theirs beside it too). */
  width: number;
  picture: { width: number; height: number };
  /** For a step with callouts (alone on its page): how many of each callout's steps go across it. */
  calloutColumns?: number[];
}

/** A step to lay out: its number, its model, the number of parts in its box, whether it has a heading, and its callouts. */
export interface LaidOut {
  number: number;
  model: string | null;
  parts: number;
  heading: boolean;
  callouts?: readonly CalloutLaidOut[];
}

/** A callout to lay out: its model's size as its pictures show it (LDraw units), the parts of each of its steps, and how many to build. */
export interface CalloutLaidOut {
  extent: { width: number; height: number };
  steps: readonly { parts: number }[];
  copies: number;
}

/** The size of each step of a callout, and of its pictures (millimetres): the model at the readable scale, or smaller to fit. */
export function calloutSize(extent: { width: number; height: number }): { width: number; picture: { width: number; height: number } } {
  const c = LAYOUT.callout;
  const w = Math.max(extent.width, 1);
  const h = Math.max(extent.height, 1);
  const scale = Math.min(SCALE.readable, c.picture.width / w, c.picture.height / h);
  const picture = { width: w * scale, height: h * scale };
  return { width: Math.max(picture.width, c.minWidth), picture };
}

/** A callout's size with `across` of its steps in a row. */
export function calloutBox(c: CalloutLaidOut, across: number): { width: number; height: number } {
  const k = LAYOUT.callout;
  const size = calloutSize(c.extent);
  const n = Math.max(1, Math.min(across, c.steps.length));
  let height = k.padding + k.border + (c.copies > 1 ? k.copies : 0);
  for (let i = 0; i < c.steps.length; i += n) {
    const top = Math.max(...c.steps.slice(i, i + n).map((s) => stepTopHeight({ parts: s.parts, heading: false }, size.width)));
    height += (i ? k.gap : 0) + top + LAYOUT.pictureGap + size.picture.height;
  }
  return { width: n * size.width + (n - 1) * k.gap + k.padding + k.border, height };
}

/**
 * The steps on pages, each picture as large as it can be. Each model (a
 * submodel, or back to the one it goes into) starts a new page. A page's
 * pictures are framed the same: on its model as built by its last step, as
 * `extent` measures it (its size as seen, in LDraw units). A model takes the
 * fewest pages that keep its pictures readable (or a page a step, where even
 * one can't be), its steps shared out evenly between them; then each page's
 * pictures are scaled up as far as that page has room for.
 */
export function layoutPages<T extends LaidOut>(
  steps: readonly T[],
  extent: (step: T, frame: number) => { width: number; height: number },
  size: PageSize,
  landscape: boolean,
): StepPage<T>[] {
  const area = contentArea(size, landscape);
  // Runs of a model's steps; a step with callouts is a run (and a page) of its own.
  const runs: T[][] = [];
  const alone = (s: T) => !!s.callouts?.length;
  for (const s of steps) {
    const run = runs[runs.length - 1];
    if (run && run[0].model === s.model && !alone(s) && !alone(run[0])) run.push(s);
    else runs.push([s]);
  }
  const pages: StepPage<T>[] = [];
  for (const run of runs) {
    // A page's pictures are as big as the largest its steps need (they may be seen from different sides).
    const ex = (g: readonly T[]) => {
      const frame = g[g.length - 1].number;
      const e = g.map((s) => extent(s, frame));
      return { width: Math.max(1, ...e.map((x) => x.width)), height: Math.max(1, ...e.map((x) => x.height)) };
    };
    const fits = (g: readonly T[], scale: number) => arrange(g, ex(g), area, scale);
    // The scale they are paged at: the readable one, or less where a step alone is too big for it (leaving out
    // any step that fits no page, its parts box taller than the page: that one has a page to itself).
    const one = run.map((s) => largestScale([s], ex([s]), area, SCALE.readable)).filter((a) => a > 0);
    const at = Math.min(SCALE.readable, ...one);
    let count = 0;
    for (let i = 0; i < run.length;) {
      let n = 1;
      while (i + n < run.length && fits(run.slice(i, i + n + 1), at)) n++;
      i += n;
      count++;
    }
    // Shared out evenly, in order, where they still fit (a big parts box can stop that).
    const even: T[][] = [];
    for (let p = 0, i = 0; p < count; p++) {
      const n = Math.round((run.length * (p + 1)) / count) - i;
      even.push(run.slice(i, i + n));
      i += n;
    }
    const split = even.every((g) => fits(g, at)) ? even : greedy(run, fits, at);
    for (const g of split) {
      const scale = largestScale(g, ex(g), area, SCALE.largest);
      const fit = fits(g, scale) ?? fits(g, at) ?? arrangeAnyway(ex(g), area);
      pages.push({ steps: g, ...fit });
    }
  }
  return pages;
}

type Extent = { width: number; height: number };
type Arranged = { columns: number; width: number; picture: Extent; calloutColumns?: number[] };

/** The steps on one page with each picture at `scale`, if they fit. */
function arrange(steps: readonly LaidOut[], extent: Extent, area: Extent, scale: number): Arranged | null {
  const picture = { width: extent.width * scale, height: extent.height * scale };
  if (steps.some((s) => s.callouts?.length)) return steps.length === 1 ? besideCallouts(steps[0], picture, area) : null;
  const width = Math.max(picture.width, LAYOUT.minWidth);
  if (width > area.width) return null;
  const columns = Math.min(steps.length, Math.floor((area.width + LAYOUT.gap) / (width + LAYOUT.gap)));
  let height = 0;
  for (let i = 0; i < steps.length; i += columns) {
    const top = Math.max(...steps.slice(i, i + columns).map((s) => stepTopHeight(s, width)));
    // (Half a millimetre a row to spare, for rounding.)
    height += (i ? LAYOUT.gap : 0) + top + LAYOUT.pictureGap + picture.height + 0.5;
  }
  return height <= area.height ? { columns, width, picture } : null;
}

/**
 * A step with its callouts beside its picture, one above the other, if they
 * fit the page: each callout's steps as few to a row as let them fit its
 * height (so they take the least of its width).
 */
function besideCallouts(step: LaidOut, picture: Extent, area: Extent): Arranged | null {
  const callouts = step.callouts ?? [];
  const most = Math.max(...callouts.map((c) => c.steps.length));
  for (let across = 1; across <= most; across++) {
    const boxes = callouts.map((c) => calloutBox(c, across));
    const side = {
      width: Math.max(...boxes.map((b) => b.width)),
      height: boxes.reduce((h, b, i) => h + (i ? LAYOUT.callout.gap : 0) + b.height, 0),
    };
    const width = Math.max(LAYOUT.minWidth, picture.width + LAYOUT.gap + side.width);
    if (width > area.width) return null;
    const height = stepTopHeight(step, width) + LAYOUT.pictureGap + Math.max(picture.height, side.height) + 0.5;
    if (height <= area.height) return { columns: 1, width, picture, calloutColumns: callouts.map((c) => Math.min(across, c.steps.length)) };
  }
  return null;
}

/** The largest scale, up to `most`, the steps fit one page at (0 if none). */
function largestScale(steps: readonly LaidOut[], extent: Extent, area: Extent, most: number): number {
  if (arrange(steps, extent, area, most)) return most;
  let lo = 0;
  let hi = most;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (arrange(steps, extent, area, mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** As many steps to a page as fit at `scale`, in order. */
function greedy<T>(run: readonly T[], fits: (g: readonly T[], scale: number) => unknown, scale: number): T[][] {
  const out: T[][] = [];
  for (const s of run) {
    const page = out[out.length - 1];
    if (page && fits([...page, s], scale)) page.push(s);
    else out.push([s]);
  }
  return out;
}

/** A step that can't fit a page at any scale (a parts box taller than the page): its picture as large as the width allows. */
function arrangeAnyway(extent: Extent, area: Extent): Arranged {
  const scale = Math.min(area.width / extent.width, (area.height * 0.25) / extent.height);
  const picture = { width: extent.width * scale, height: extent.height * scale };
  return { columns: 1, width: Math.max(picture.width, Math.min(LAYOUT.minWidth, area.width)), picture };
}
