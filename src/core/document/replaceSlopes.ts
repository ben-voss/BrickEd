// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Replacing slopes with fewer: slopes of one family (a 45° slope two studs
 * deep, a curved slope four deep, a 1 × n cheese slope) standing side by
 * side, turned the same way, at the same height and depth, are one run,
 * which wider slopes of the family fill: two 2 × 1 slopes are a 2 × 2, a
 * 2 × 1 and a 2 × 2 a 2 × 3. (Slopes don't fill a box of cells, so they
 * aren't read as cells as bricks and plates are: see replaceParts.ts.)
 *
 * A slope's description gives its depth (down the slope) and then its width
 * ("Slope Brick 45 2 x 4" is two deep and four wide). In LDraw's own space
 * its width is along x and its depth along z, which the Editor checks
 * against its bounds before it counts it.
 */

/** A slope's family (what a wider one has to match), its depth and its width in studs. */
export interface SlopeShape {
  family: string;
  depth: number;
  width: number;
}

const SLOPE = /^slope (brick|plate) (curved|\d+(?:\.\d+)?) (\d+) ?x ?(\d+)(?: ?x ?(\d+(?:\.\d+)?))?(?: (.*))?$/i;
/** What may follow a slope's sizes, for the slopes put in. */
const KINDS = new Set(["", "double", "inverted", "triple"]);

/**
 * A description's slope shape ("Slope Brick 45 2 x 4", "Slope Brick 31 1 x
 * 2 x 0.667", "Slope Brick Curved 4 x 1 Double"), or null for other parts
 * (corners, cutouts, ones with holes). Reading a model (`inModel`), prints
 * and stickers count, and so does an old slope without its centre stud.
 */
export function slopeShape(description: string, inModel = true): SlopeShape | null {
  const m = SLOPE.exec(description.trim().replace(/\s+/g, " "));
  if (!m) return null;
  let rest = (m[6] ?? "").trim().toLowerCase();
  if (inModel) {
    rest = rest
      .replace(/(?:^|\s*)with\b.*\b(?:pattern|sticker|patt\.?)s?\b.*$/, "")
      .replace(/^without centre stud$/, "")
      .trim();
  }
  if (!KINDS.has(rest)) return null;
  const depth = Number(m[3]);
  const width = Number(m[4]);
  if (depth < 1 || width < 1) return null;
  return { family: `${m[1]} ${m[2]} ${m[5] ?? ""} ${rest}`.toLowerCase().replace(/\s+/g, " ").trim(), depth, width };
}

/** A selected slope, as the runs read it: its family, its turn (the 3×3 of its placement), and its bounds in the file's space. */
export interface SlopeBody {
  id: number;
  color: number;
  family: string;
  depth: number;
  width: number;
  turn: readonly number[];
  min: readonly [number, number, number];
  max: readonly [number, number, number];
}

/** Slopes side by side: their axis across the file's space (0 for x, 2 for z), in order along it, and the box they fill. */
export interface SlopeRun {
  family: string;
  depth: number;
  turn: readonly number[];
  axis: 0 | 2;
  /** In order along the axis. */
  bodies: SlopeBody[];
  min: [number, number, number];
  max: [number, number, number];
  /** Studs across. */
  width: number;
}

const r1 = (v: number) => Math.round(v);

/** The axis a slope's width lies along in the file's space (its part x, turned), or null if not along x or z. */
function widthAxis(turn: readonly number[]): 0 | 2 | null {
  // The turn's first column: where part x goes.
  if (Math.abs(Math.abs(turn[0]) - 1) < 1e-6 && Math.abs(turn[6]) < 1e-6) return 0;
  if (Math.abs(Math.abs(turn[6]) - 1) < 1e-6 && Math.abs(turn[0]) < 1e-6) return 2;
  return null;
}

/** The selected slopes in runs of two or more side by side. */
export function slopeRuns(bodies: readonly SlopeBody[]): SlopeRun[] {
  const groups = new Map<string, { axis: 0 | 2; list: SlopeBody[] }>();
  for (const b of bodies) {
    const axis = widthAxis(b.turn);
    if (axis === null) continue;
    const other = axis === 0 ? 2 : 0;
    const key = [
      b.family,
      b.depth,
      b.turn.map((v) => r1(v)).join(","),
      r1(b.min[1]),
      r1(b.max[1]),
      r1(b.min[other]),
      r1(b.max[other]),
    ].join("|");
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { axis, list: [] }));
    g.list.push(b);
  }
  const runs: SlopeRun[] = [];
  for (const { axis, list } of groups.values()) {
    list.sort((p, q) => p.min[axis] - q.min[axis]);
    let run: SlopeBody[] = [];
    const flush = () => {
      if (run.length >= 2) {
        const first = run[0];
        const min: [number, number, number] = [first.min[0], first.min[1], first.min[2]];
        const max: [number, number, number] = [first.max[0], first.max[1], first.max[2]];
        max[axis] = run[run.length - 1].max[axis];
        runs.push({
          family: first.family,
          depth: first.depth,
          turn: first.turn,
          axis,
          bodies: run,
          min,
          max,
          width: run.reduce((n, b) => n + b.width, 0),
        });
      }
      run = [];
    };
    for (const b of list) {
      const last = run[run.length - 1];
      if (last && Math.abs(last.max[axis] - b.min[axis]) > 0.5) flush();
      run.push(b);
    }
    flush();
  }
  return runs;
}

/** Ways to make `total` studs of widths from `widths`, fewest first, widest first within each: up to `limit`. */
export function partitions(total: number, widths: readonly number[], limit = 3): number[][] {
  const sorted = [...new Set(widths)].filter((w) => w > 0).sort((a, b) => b - a);
  // Fewest pieces for each total (0 for none).
  const fewest = new Array<number>(total + 1).fill(Infinity);
  fewest[0] = 0;
  for (let t = 1; t <= total; t++) for (const w of sorted) if (w <= t) fewest[t] = Math.min(fewest[t], fewest[t - w] + 1);
  if (!Number.isFinite(fewest[total])) return [];
  const out: number[][] = [];
  const seen = new Set<string>();
  // Widest first, never widening again (so each mix comes once), within one piece more than the fewest.
  const walk = (left: number, cap: number, chosen: number[], most: number) => {
    if (out.length >= limit * 4) return;
    if (left === 0) {
      const key = chosen.join(",");
      if (!seen.has(key)) {
        seen.add(key);
        out.push(chosen.slice());
      }
      return;
    }
    if (chosen.length + fewest[left] > most) return;
    for (const w of sorted) {
      if (w > cap || w > left) continue;
      chosen.push(w);
      walk(left - w, w, chosen, most);
      chosen.pop();
    }
  };
  walk(total, Infinity, [], fewest[total] + 1);
  return out.sort((p, q) => p.length - q.length).slice(0, limit);
}

/** A run's pieces for a partition: where each starts (studs along the run), its width, its colour (most of what it covers), and what it changes. */
export function runPieces(
  run: SlopeRun,
  widths: readonly number[],
): { pieces: { from: number; width: number; color: number }[]; mixed: boolean } {
  // Each stud across, its colour.
  const colours: number[] = [];
  for (const b of run.bodies) for (let i = 0; i < b.width; i++) colours.push(b.color);
  let mixed = false;
  let from = 0;
  const pieces = widths.map((width) => {
    const counts = new Map<number, number>();
    for (let i = from; i < from + width; i++) counts.set(colours[i], (counts.get(colours[i]) ?? 0) + 1);
    if (counts.size > 1) mixed = true;
    let color = colours[from];
    let most = 0;
    for (const [c, n] of counts) if (n > most) [color, most] = [c, n];
    const piece = { from, width, color };
    from += width;
    return piece;
  });
  return { pieces, mixed };
}
