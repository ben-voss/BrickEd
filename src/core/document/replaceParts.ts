// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Replacing parts with fewer: the space a set of bricks, plates and tiles
 * fills, and the ways fewer of them fill it exactly (three plates are a
 * brick; six 1 × 2 plates side by side are a 2 × 6 plate).
 *
 * The space is a grid of cells a stud across and a plate high (20 × 8 × 20
 * LDU), in the space of the file being edited, with x and z along its axes
 * and y down, as LDraw's. Each cell knows the part that fills it, and, if
 * nothing selected is on it, whether its top has studs (a tile's has none).
 * Fills are found by an exact cover of the cells with boxes of the sizes the
 * library has, fewest first. Each box is then made a brick, plate or tile
 * and given a colour, from what was there: the notes say what changes.
 */

export type BasicKind = "brick" | "plate" | "tile";

/** A plain brick, plate or tile: its kind, its sides in studs (as its description gives them), its height in plates. */
export interface BasicShape {
  kind: BasicKind;
  a: number;
  b: number;
  plates: number;
}

export const STUD = 20;
export const PLATE = 8;

const SHAPE = /^(brick|plate|tile)\s+(\d+)\s*x\s*(\d+)(?:\s*x\s*(\d+))?(?:\s+(.*))?$/i;
/** What may follow a plain part's sizes: a tile's groove, or a print. */
const PLAIN_REST = /^(?:with(?:out)? groove)?$/i;
const PRINTED_REST = /^(?:with(?:out)? groove\s+)?with\b.*\b(?:pattern|sticker)(?:s)?(?:\s+on\s+(?:both|\d+)\s+sides?)?$/i;

/**
 * A full description's plain shape ("Brick 2 x 4", "Brick 1 x 2 x 5 with
 * Groove", "Tile 2 x 2 with Groove"), or null for anything else (a corner,
 * a part with a hole). Prints and stickers count (`printed`) when reading
 * what is in a model, not when choosing what to put in.
 */
export function basicShape(description: string, printed = true): BasicShape | null {
  const m = SHAPE.exec(description.trim().replace(/\s+/g, " "));
  if (!m) return null;
  const rest = (m[5] ?? "").trim();
  if (!PLAIN_REST.test(rest) && !(printed && PRINTED_REST.test(rest))) return null;
  const kind = m[1].toLowerCase() as BasicKind;
  const a = Number(m[2]);
  const b = Number(m[3]);
  const tall = m[4] === undefined ? 1 : Number(m[4]);
  if (a < 1 || b < 1 || tall < 1) return null;
  if (kind !== "brick" && m[4] !== undefined) return null;
  return { kind, a, b, plates: kind === "brick" ? 3 * tall : 1 };
}

/** Whether a kind has studs on top. */
export const studded = (kind: BasicKind) => kind !== "tile";

/** A selected part, as the grid reads it: its body (no studs) as a box in the file's space, LDraw's y down. */
export interface Body {
  id: number;
  color: number;
  kind: BasicKind;
  min: readonly [number, number, number];
  max: readonly [number, number, number];
}

/** The cells the bodies fill: `nx` × `ny` × `nz` from `origin`, y (plates) from the top. */
export interface Space {
  origin: [number, number, number];
  nx: number;
  ny: number;
  nz: number;
  /** For each cell (see cellIndex), the body (its index) filling it, or -1. */
  owner: Int32Array;
  /** For each cell with nothing selected on it: 1 if its top has studs, 0 if smooth; -1 for the others. */
  top: Int8Array;
  bodies: readonly Body[];
}

export const cellIndex = (s: Pick<Space, "nx" | "nz">, i: number, j: number, k: number) => (j * s.nz + k) * s.nx + i;

/**
 * The cells the bodies fill, or why they can't be read as cells: bodies off
 * the grid from one another, or overlapping.
 */
export function spaceOf(bodies: readonly Body[]): Space | string {
  if (bodies.length === 0) return "Nothing to replace.";
  const origin: [number, number, number] = [Infinity, Infinity, Infinity];
  const far: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const b of bodies)
    for (let c = 0; c < 3; c++) {
      origin[c] = Math.min(origin[c], b.min[c]);
      far[c] = Math.max(far[c], b.max[c]);
    }
  const size = [STUD, PLATE, STUD];
  const cells = (v: number, c: number): number | null => {
    const n = (v - origin[c]) / size[c];
    const r = Math.round(n);
    return Math.abs(n - r) < 0.05 ? r : null;
  };
  const [nx, ny, nz] = [0, 1, 2].map((c) => cells(far[c], c) ?? -1);
  if (nx < 1 || ny < 1 || nz < 1) return "These parts aren't on one grid.";
  const space: Space = {
    origin,
    nx,
    ny,
    nz,
    owner: new Int32Array(nx * ny * nz).fill(-1),
    top: new Int8Array(nx * ny * nz).fill(-1),
    bodies,
  };
  for (let n = 0; n < bodies.length; n++) {
    const b = bodies[n];
    const lo = [0, 1, 2].map((c) => cells(b.min[c], c));
    const hi = [0, 1, 2].map((c) => cells(b.max[c], c));
    if (lo.some((v) => v === null) || hi.some((v) => v === null)) return "These parts aren't on one grid.";
    for (let j = lo[1]!; j < hi[1]!; j++)
      for (let k = lo[2]!; k < hi[2]!; k++)
        for (let i = lo[0]!; i < hi[0]!; i++) {
          const at = cellIndex(space, i, j, k);
          if (space.owner[at] !== -1) return "These parts overlap.";
          space.owner[at] = n;
        }
  }
  for (let j = 0; j < ny; j++)
    for (let k = 0; k < nz; k++)
      for (let i = 0; i < nx; i++) {
        const at = cellIndex(space, i, j, k);
        const n = space.owner[at];
        if (n < 0) continue;
        const above = j > 0 ? space.owner[cellIndex(space, i, j - 1, k)] : -1;
        if (above < 0) space.top[at] = studded(bodies[n].kind) ? 1 : 0;
      }
  return space;
}

/** A box of cells: its corner (cells from the space's origin) and size (x, plates, z). */
export interface Box {
  i: number;
  j: number;
  k: number;
  w: number;
  h: number;
  d: number;
}

/** A size of box the library has (`w` along x, `d` along z), and the kinds it comes in. */
export interface BoxSize {
  w: number;
  h: number;
  d: number;
  kinds: readonly BasicKind[];
}

/** The box sizes plain parts come in, each way round, from their shapes. */
export function boxSizes(shapes: readonly BasicShape[]): BoxSize[] {
  const sizes = new Map<string, { w: number; h: number; d: number; kinds: Set<BasicKind> }>();
  for (const s of shapes)
    for (const [w, d] of s.a === s.b
      ? [[s.a, s.b]]
      : [
          [s.a, s.b],
          [s.b, s.a],
        ]) {
      const key = `${w} ${s.plates} ${d}`;
      let size = sizes.get(key);
      if (!size) sizes.set(key, (size = { w, h: s.plates, d, kinds: new Set() }));
      size.kinds.add(s.kind);
    }
  return [...sizes.values()].map((s) => ({ ...s, kinds: [...s.kinds] }));
}

/** Fills of a space: boxes covering its cells exactly, each fill fewer than `fewer`, fewest first. */
export function fills(space: Space, sizes: readonly BoxSize[], fewer: number, opts: { limit?: number; tries?: number } = {}): Box[][] {
  const limit = opts.limit ?? 12;
  let tries = opts.tries ?? 200_000;
  const { nx, ny, nz } = space;
  const used = new Uint8Array(space.owner.length);
  const total = space.owner.reduce((n, o) => n + (o >= 0 ? 1 : 0), 0);
  // Biggest first: the fewest boxes are found soonest.
  const order = [...sizes].sort((p, q) => q.w * q.h * q.d - p.w * p.h * p.d || q.w * q.d - p.w * p.d);
  const biggest = order.length ? order[0].w * order[0].h * order[0].d : 1;
  const found: Box[][] = [];
  let best = fewer - 1;
  const chosen: Box[] = [];

  const fits = (i: number, j: number, k: number, s: BoxSize) => {
    if (i + s.w > nx || j + s.h > ny || k + s.d > nz) return false;
    for (let y = j; y < j + s.h; y++)
      for (let z = k; z < k + s.d; z++)
        for (let x = i; x < i + s.w; x++) {
          const at = cellIndex(space, x, y, z);
          if (space.owner[at] < 0 || used[at]) return false;
        }
    return true;
  };
  const mark = (b: Box, v: number) => {
    for (let y = b.j; y < b.j + b.h; y++)
      for (let z = b.k; z < b.k + b.d; z++) for (let x = b.i; x < b.i + b.w; x++) used[cellIndex(space, x, y, z)] = v;
  };

  const search = (from: number, left: number) => {
    if (tries-- <= 0) return;
    if (left === 0) {
      if (chosen.length <= best) {
        found.push(chosen.slice());
        // Keep looking for as few, or one more (a choice besides the fewest).
        if (chosen.length < best) best = Math.max(chosen.length, Math.min(best, chosen.length + 1));
      }
      return;
    }
    // Not enough boxes left to cover the rest.
    if (chosen.length + Math.ceil(left / biggest) > best) return;
    // The first cell still to cover: whatever covers it has its corner there (every cell before it is covered).
    let at = from;
    while (at < used.length && (space.owner[at] < 0 || used[at])) at++;
    const i = at % nx;
    const k = Math.floor(at / nx) % nz;
    const j = Math.floor(at / (nx * nz));
    for (const s of order) {
      if (!fits(i, j, k, s)) continue;
      const b = { i, j, k, w: s.w, h: s.h, d: s.d };
      chosen.push(b);
      mark(b, 1);
      search(at + 1, left - s.w * s.h * s.d);
      mark(b, 0);
      chosen.pop();
      if (found.length >= limit * 4) return;
    }
  };
  search(0, total);
  return found.filter((f) => f.length <= best).sort((p, q) => p.length - q.length);
}

/** A box made a part: which kind, its colour, and what it changes. */
export interface Piece extends Box {
  kind: BasicKind;
  color: number;
}

/** A way to replace the selected parts. */
export interface Fill {
  pieces: Piece[];
  /** What it changes, for the user ("Studs where the top was smooth"). */
  notes: string[];
}

/**
 * Makes each box of a fill a part: a tile where its top is all smooth and
 * open, else a plate or brick; coloured as most of what it covers. Null
 * when a box can't be made a part the library has.
 */
export function pieces(space: Space, boxes: readonly Box[], sizes: readonly BoxSize[]): Fill | null {
  const notes = new Set<string>();
  const out: Piece[] = [];
  for (const b of boxes) {
    const size = sizes.find((s) => s.w === b.w && s.h === b.h && s.d === b.d);
    if (!size) return null;
    const colours = new Map<number, number>();
    let studs = 0;
    let smooth = 0;
    for (let y = b.j; y < b.j + b.h; y++)
      for (let z = b.k; z < b.k + b.d; z++)
        for (let x = b.i; x < b.i + b.w; x++) {
          const at = cellIndex(space, x, y, z);
          const c = space.bodies[space.owner[at]].color;
          colours.set(c, (colours.get(c) ?? 0) + 1);
          if (y === b.j) {
            if (space.top[at] === 1) studs++;
            else if (space.top[at] === 0) smooth++;
          }
        }
    const open = b.w * b.d;
    const wantSmooth = smooth > 0 && studs === 0 && smooth === open;
    const can = (k: BasicKind) => size.kinds.includes(k);
    const kind: BasicKind | undefined =
      wantSmooth && can("tile") ? "tile" : can("plate") ? "plate" : can("brick") ? "brick" : size.kinds[0];
    if (!kind) return null;
    if (studded(kind) && smooth > 0) notes.add("Studs where the top was smooth");
    if (!studded(kind) && studs > 0) notes.add("Smooth where the top had studs");
    if (!studded(kind) && smooth + studs < open) notes.add("A tile under other parts");
    let color = space.bodies[space.owner[cellIndex(space, b.i, b.j, b.k)]].color;
    let most = 0;
    for (const [c, n] of colours) if (n > most) [color, most] = [c, n];
    if (colours.size > 1) notes.add("One colour where there were several");
    out.push({ ...b, kind, color });
  }
  return { pieces: out, notes: [...notes] };
}

/**
 * The ways to replace the bodies with fewer parts, best first: fewest parts,
 * then fewest changes. Fills of the same parts are given once.
 */
export function replacements(space: Space, sizes: readonly BoxSize[], limit = 6): Fill[] {
  const out: Fill[] = [];
  const seen = new Set<string>();
  for (const boxes of fills(space, sizes, space.bodies.length)) {
    const fill = pieces(space, boxes, sizes);
    if (!fill) continue;
    const key = fill.pieces
      .map((p) => `${p.kind} ${Math.min(p.w, p.d)}x${Math.max(p.w, p.d)}x${p.h} ${p.color}`)
      .sort()
      .join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(fill);
  }
  out.sort((p, q) => p.pieces.length - q.pieces.length || p.notes.length - q.notes.length);
  return out.slice(0, limit);
}

/** A piece's box in the file's space (LDU): its body, as Body's min and max. */
export function pieceBounds(space: Space, b: Box): { min: [number, number, number]; max: [number, number, number] } {
  const [ox, oy, oz] = space.origin;
  return {
    min: [ox + b.i * STUD, oy + b.j * PLATE, oz + b.k * STUD],
    max: [ox + (b.i + b.w) * STUD, oy + (b.j + b.h) * PLATE, oz + (b.k + b.d) * STUD],
  };
}
