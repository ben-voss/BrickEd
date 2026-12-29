// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Replacing parts with fewer: the space a set of bricks, plates, tiles and
 * baseplates fills, and the ways fewer of them fill it exactly (three plates
 * are a brick; six 1 × 2 plates side by side are a 2 × 6 plate; three 1 × 1
 * plates in an L are a 2 × 2 corner plate).
 *
 * The space is a grid of cells a stud across and a layer high (20 × 8 × 20
 * LDU for bricks and plates, a baseplate's thickness for baseplates), in the
 * space of the file being edited, with x and z along its axes and y down, as
 * LDraw's. Each cell knows the part that fills it, and, if nothing selected
 * is on it, whether its top has studs (a tile's has none). Fills are found by
 * an exact cover of the cells with the forms the library has (boxes, and
 * the L of a corner part, each way round), fewest first. Each form is then
 * made a part of a kind and given a colour, from what was there: the notes
 * say what changes.
 */

export type BasicKind = "brick" | "plate" | "tile" | "baseplate" | "technic-brick" | "technic-plate";

/** Technic bricks and plates: a brick or plate with holes through it. */
export const isTechnic = (kind: BasicKind) => kind === "technic-brick" || kind === "technic-plate";

/**
 * A plain part: its kind, its sides in studs (as its description gives
 * them), its height in layers (plates; a baseplate's is one), and whether it
 * is a corner (an L, whose cells come from its geometry).
 */
export interface BasicShape {
  kind: BasicKind;
  a: number;
  b: number;
  plates: number;
  corner?: boolean;
}

export const STUD = 20;
export const PLATE = 8;

const SHAPE = /^(technic\s+)?(brick|plate|tile|baseplate)\s+(\d+)\s*x\s*(\d+)(?:\s*x\s*(\d+))?(?:\s+(.*))?$/i;
/** What follows a Technic brick's or plate's sizes. */
const HOLES = /^with holes?$/i;
/** What may follow a plain part's sizes: a tile's groove, or a print. */
const PLAIN_REST = /^(?:with(?:out)? groove)?$/i;
const PRINTED_REST = /^(?:with(?:out)? groove\s+)?with\b.*\b(?:pattern|sticker)(?:s)?(?:\s+on\s+(?:both|\d+)\s+sides?)?$/i;

/**
 * A full description's plain shape ("Brick 2 x 4", "Brick 1 x 2 x 5 with
 * Groove", "Tile 2 x 2 with Groove", "Plate 2 x 2 Corner", "Baseplate 16 x
 * 16", "Technic Brick 1 x 4 with Holes"), or null for anything else (a
 * round corner, a part with an axle hole).
 * Prints and stickers count (`printed`) when reading what is in a model, not
 * when choosing what to put in.
 */
export function basicShape(description: string, printed = true): BasicShape | null {
  const m = SHAPE.exec(description.trim().replace(/\s+/g, " "));
  if (!m) return null;
  const base = m[2].toLowerCase();
  let rest = (m[6] ?? "").trim();
  if (m[1]) {
    // Technic: a brick or plate with holes, nothing else.
    if ((base !== "brick" && base !== "plate") || m[5] !== undefined || !HOLES.test(rest)) return null;
    const a = Number(m[3]);
    const b = Number(m[4]);
    if (a < 1 || b < 1) return null;
    return base === "brick" ? { kind: "technic-brick", a, b, plates: 3 } : { kind: "technic-plate", a, b, plates: 1 };
  }
  const kind = base as BasicKind;
  if (kind === "baseplate") rest = rest.replace(/^with square corners$/i, "");
  const corner = kind !== "baseplate" && /^corner$/i.test(rest);
  if (!corner && !PLAIN_REST.test(rest) && !(printed && PRINTED_REST.test(rest))) return null;
  if (kind === "baseplate" && rest !== "" && !(printed && PRINTED_REST.test(rest))) return null;
  const a = Number(m[3]);
  const b = Number(m[4]);
  const tall = m[5] === undefined ? 1 : Number(m[5]);
  if (a < 1 || b < 1 || tall < 1) return null;
  if (kind !== "brick" && m[5] !== undefined) return null;
  return { kind, a, b, plates: kind === "brick" ? 3 * tall : 1, ...(corner && { corner }) };
}

/** Whether a kind has studs on top. */
export const studded = (kind: BasicKind) => kind !== "tile";

export type Cell = readonly [number, number, number];

/**
 * A selected part, as the grid reads it: its body (no studs) as a box in the
 * file's space, LDraw's y down, and the cells of that box it fills (x, layer
 * from the top, z), if not all of them (a corner).
 */
export interface Body {
  id: number;
  color: number;
  kind: BasicKind;
  min: readonly [number, number, number];
  max: readonly [number, number, number];
  cells?: readonly Cell[];
}

/** The cells the bodies fill: `nx` × `ny` × `nz` from `origin`, y (layers of `layer` LDU) from the top. */
export interface Space {
  origin: [number, number, number];
  nx: number;
  ny: number;
  nz: number;
  layer: number;
  /** For each cell (see cellIndex), the body (its index) filling it, or -1. */
  owner: Int32Array;
  /** For each cell with nothing selected on it: 1 if its top has studs, 0 if smooth; -1 for the others. */
  top: Int8Array;
  bodies: readonly Body[];
}

export const cellIndex = (s: Pick<Space, "nx" | "nz">, i: number, j: number, k: number) => (j * s.nz + k) * s.nx + i;

/**
 * The cells the bodies fill, in layers of `layer` LDU, or why they can't be
 * read as cells: bodies off the grid from one another, or overlapping.
 */
export function spaceOf(bodies: readonly Body[], layer = PLATE): Space | string {
  if (bodies.length === 0) return "Nothing to replace.";
  const origin: [number, number, number] = [Infinity, Infinity, Infinity];
  const far: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const b of bodies)
    for (let c = 0; c < 3; c++) {
      origin[c] = Math.min(origin[c], b.min[c]);
      far[c] = Math.max(far[c], b.max[c]);
    }
  const size = [STUD, layer, STUD];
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
    layer,
    owner: new Int32Array(nx * ny * nz).fill(-1),
    top: new Int8Array(nx * ny * nz).fill(-1),
    bodies,
  };
  for (let n = 0; n < bodies.length; n++) {
    const b = bodies[n];
    const lo = [0, 1, 2].map((c) => cells(b.min[c], c));
    const hi = [0, 1, 2].map((c) => cells(b.max[c], c));
    if (lo.some((v) => v === null) || hi.some((v) => v === null)) return "These parts aren't on one grid.";
    const own: Cell[] = [];
    if (b.cells) for (const [x, y, z] of b.cells) own.push([lo[0]! + x, lo[1]! + y, lo[2]! + z]);
    else
      for (let j = lo[1]!; j < hi[1]!; j++) for (let k = lo[2]!; k < hi[2]!; k++) for (let i = lo[0]!; i < hi[0]!; i++) own.push([i, j, k]);
    for (const [i, j, k] of own) {
      if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return "These parts aren't on one grid.";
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

/** A part's form: its box (x, layers, z) and the cells of it it fills, in the order the search goes (layer, z, x). */
export interface Form {
  w: number;
  h: number;
  d: number;
  cells: Cell[];
}

const scanOrder = (p: Cell, q: Cell) => p[1] - q[1] || p[2] - q[2] || p[0] - q[0];
/** A form from its box and cells (in any order). */
export const formOf = (w: number, h: number, d: number, cells: readonly Cell[]): Form => ({ w, h, d, cells: [...cells].sort(scanOrder) });
const formText = (f: Form) => `${f.w}x${f.h}x${f.d}:${f.cells.map((c) => c.join(",")).join(";")}`;

/** A box's form. */
export function boxForm(w: number, h: number, d: number): Form {
  const cells: Cell[] = [];
  for (let y = 0; y < h; y++) for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) cells.push([x, y, z]);
  return formOf(w, h, d, cells);
}

/** A form turned a quarter about the vertical: x becomes z, z becomes -x (the turn 0 0 1 / 0 1 0 / -1 0 0). */
export function quarterTurn(f: Form): Form {
  return formOf(
    f.d,
    f.h,
    f.w,
    f.cells.map(([x, y, z]) => [z, y, f.w - 1 - x]),
  );
}

/** A form's four quarter turns that differ. */
export function turnsOf(f: Form): Form[] {
  const out: Form[] = [];
  const seen = new Set<string>();
  let g = f;
  for (let n = 0; n < 4; n++, g = quarterTurn(g)) {
    const t = formText(g);
    if (!seen.has(t)) {
      seen.add(t);
      out.push(g);
    }
  }
  return out;
}

/** The same text for a form turned any way: what parts of one shape share. */
export const formKey = (f: Form) => turnsOf(f).map(formText).sort()[0];

/** A form, one way round, the library has, and the kinds it comes in (`key`: the form whichever way round). */
export interface FormSize extends Form {
  key: string;
  kinds: readonly BasicKind[];
}

/** The forms the library's parts give, each way round, with the kinds each comes in. */
export function formSizes(parts: readonly { kind: BasicKind; form: Form }[]): FormSize[] {
  const sizes = new Map<string, { form: Form; key: string; kinds: Set<BasicKind> }>();
  for (const p of parts) {
    const key = formKey(p.form);
    for (const t of turnsOf(p.form)) {
      const text = formText(t);
      let size = sizes.get(text);
      if (!size) sizes.set(text, (size = { form: t, key, kinds: new Set() }));
      size.kinds.add(p.kind);
    }
  }
  return [...sizes.values()].map((s) => ({ ...s.form, key: s.key, kinds: [...s.kinds] }));
}

/** The box sizes plain (not corner) parts come in, each way round, from their shapes. */
export const boxSizes = (shapes: readonly BasicShape[]): FormSize[] =>
  formSizes(shapes.filter((s) => !s.corner).map((s) => ({ kind: s.kind, form: boxForm(s.a, s.plates, s.b) })));

/** A form placed: its box's corner (cells from the space's origin) and the form. */
export interface Box {
  i: number;
  j: number;
  k: number;
  w: number;
  h: number;
  d: number;
  form: FormSize;
}

/** Fills of a space: forms covering its cells exactly, each fill fewer than `fewer`, fewest first. */
export function fills(space: Space, sizes: readonly FormSize[], fewer: number, opts: { limit?: number; tries?: number } = {}): Box[][] {
  const limit = opts.limit ?? 12;
  let tries = opts.tries ?? 200_000;
  const { nx, ny, nz } = space;
  const used = new Uint8Array(space.owner.length);
  const total = space.owner.reduce((n, o) => n + (o >= 0 ? 1 : 0), 0);
  // Biggest first: the fewest are found soonest.
  const order = [...sizes].sort((p, q) => q.cells.length - p.cells.length || q.w * q.d - p.w * p.d);
  const biggest = order.length ? order[0].cells.length : 1;
  const found: Box[][] = [];
  let best = fewer - 1;
  const chosen: Box[] = [];

  /** Where `s` goes to cover cell (i, j, k) with its first cell: its corner, or null if it doesn't fit there. */
  const fit = (i: number, j: number, k: number, s: FormSize): [number, number, number] | null => {
    const [fx, fy, fz] = s.cells[0];
    const [x0, y0, z0] = [i - fx, j - fy, k - fz];
    if (x0 < 0 || y0 < 0 || z0 < 0 || x0 + s.w > nx || y0 + s.h > ny || z0 + s.d > nz) return null;
    for (const [x, y, z] of s.cells) {
      const at = cellIndex(space, x0 + x, y0 + y, z0 + z);
      if (space.owner[at] < 0 || used[at]) return null;
    }
    return [x0, y0, z0];
  };
  const mark = (b: Box, v: number) => {
    for (const [x, y, z] of b.form.cells) used[cellIndex(space, b.i + x, b.j + y, b.k + z)] = v;
  };

  const search = (from: number, left: number) => {
    if (tries-- <= 0) return;
    if (left === 0) {
      if (chosen.length <= best) {
        found.push(chosen.slice());
        // Keep looking for as few, or one more (a choice besides the fewest).
        if (chosen.length < best) best = Math.min(best, chosen.length + 1);
      }
      return;
    }
    // Not enough parts left to cover the rest.
    if (chosen.length + Math.ceil(left / biggest) > best) return;
    // The first cell still to cover: whatever covers it, covers it with its own first cell (every cell before it is covered).
    let at = from;
    while (at < used.length && (space.owner[at] < 0 || used[at])) at++;
    const i = at % nx;
    const k = Math.floor(at / nx) % nz;
    const j = Math.floor(at / (nx * nz));
    for (const s of order) {
      const corner = fit(i, j, k, s);
      if (!corner) continue;
      const b: Box = { i: corner[0], j: corner[1], k: corner[2], w: s.w, h: s.h, d: s.d, form: s };
      chosen.push(b);
      mark(b, 1);
      search(at + 1, left - s.cells.length);
      mark(b, 0);
      chosen.pop();
      if (found.length >= limit * 4) return;
    }
  };
  search(0, total);
  return found.filter((f) => f.length <= best).sort((p, q) => p.length - q.length);
}

/** A form made a part: which kind, its colour. */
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
 * Makes each form of a fill a part: a tile where its top is all smooth and
 * open, else a plate or brick (or baseplate); a Technic brick or plate where
 * it covers one; coloured as most of what it covers.
 */
export function pieces(space: Space, boxes: readonly Box[]): Fill {
  const notes = new Set<string>();
  const out: Piece[] = [];
  for (const b of boxes) {
    const colours = new Map<number, number>();
    const covered = new Set<number>();
    const cells = new Set(b.form.cells.map((c) => c.join(",")));
    let studs = 0;
    let smooth = 0;
    let open = 0;
    for (const [x, y, z] of b.form.cells) {
      const at = cellIndex(space, b.i + x, b.j + y, b.k + z);
      covered.add(space.owner[at]);
      const c = space.bodies[space.owner[at]].color;
      colours.set(c, (colours.get(c) ?? 0) + 1);
      // Its top: cells with none of its own above.
      if (cells.has(`${x},${y - 1},${z}`)) continue;
      open++;
      if (space.top[at] === 1) studs++;
      else if (space.top[at] === 0) smooth++;
    }
    const can = (k: BasicKind) => b.form.kinds.includes(k);
    const wantSmooth = smooth > 0 && studs === 0 && smooth === open;
    const had = [...covered].map((n) => space.bodies[n]);
    // Holes where it covers a part with holes (a Technic brick or plate of that height).
    const holed = had.some((h) => isTechnic(h.kind));
    const kind: BasicKind =
      wantSmooth && can("tile")
        ? "tile"
        : holed && can("technic-plate")
          ? "technic-plate"
          : holed && can("technic-brick")
            ? "technic-brick"
            : can("plate")
              ? "plate"
              : can("brick")
                ? "brick"
                : b.form.kinds[0];
    if (isTechnic(kind)) {
      if (had.some((h) => !isTechnic(h.kind))) notes.add("Holes where there were none");
      else if (had.length > 1) {
        // A 1 × 1's hole is through its stud; longer ones' are between their studs, where it has them all along.
        const across = (h: Body) => Math.round(Math.max(h.max[0] - h.min[0], h.max[2] - h.min[2]) / STUD);
        notes.add(had.some((h) => across(h) === 1) ? "The holes move" : "Holes where the parts met");
      }
    } else if (holed) notes.add("No holes where there were");
    if (studded(kind) && smooth > 0) notes.add("Studs where the top was smooth");
    if (!studded(kind) && studs > 0) notes.add("Smooth where the top had studs");
    if (!studded(kind) && smooth + studs < open) notes.add("A tile under other parts");
    const [fx, fy, fz] = b.form.cells[0];
    let color = space.bodies[space.owner[cellIndex(space, b.i + fx, b.j + fy, b.k + fz)]].color;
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
export function replacements(space: Space, sizes: readonly FormSize[], limit = 6): Fill[] {
  const out: Fill[] = [];
  const seen = new Set<string>();
  for (const boxes of fills(space, sizes, space.bodies.length)) {
    const fill = pieces(space, boxes);
    const key = fill.pieces
      .map((p) => `${p.kind} ${p.form.key} ${p.color}`)
      .sort()
      .join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(fill);
  }
  out.sort((p, q) => p.pieces.length - q.pieces.length || p.notes.length - q.notes.length);
  return out.slice(0, limit);
}

/** A placed form's box in the file's space (LDU): its body, as Body's min and max. */
export function pieceBounds(space: Space, b: Omit<Box, "form">): { min: [number, number, number]; max: [number, number, number] } {
  const [ox, oy, oz] = space.origin;
  const l = space.layer;
  return {
    min: [ox + b.i * STUD, oy + b.j * l, oz + b.k * STUD],
    max: [ox + (b.i + b.w) * STUD, oy + (b.j + b.h) * l, oz + (b.k + b.d) * STUD],
  };
}

/**
 * The cells of a box a part's solid fills (see render/volume/partGrid.ts):
 * those more than half full. `centres` are the part's fine solid cells (each
 * `fine` LDU) in the same space as the box, whose cells are `layer` high from
 * `min` (its body's top), `w` × `h` × `d` of them.
 */
export function solidCells(
  centres: ArrayLike<number>,
  fine: number,
  min: readonly [number, number, number],
  w: number,
  h: number,
  d: number,
  layer: number,
): Cell[] {
  const counts = new Uint32Array(w * h * d);
  for (let n = 0; n + 2 < centres.length; n += 3) {
    const i = Math.floor((centres[n] - min[0]) / STUD);
    const j = Math.floor((centres[n + 1] - min[1]) / layer);
    const k = Math.floor((centres[n + 2] - min[2]) / STUD);
    if (i >= 0 && j >= 0 && k >= 0 && i < w && j < h && k < d) counts[(j * d + k) * w + i]++;
  }
  const full = (STUD * layer * STUD) / fine ** 3;
  const out: Cell[] = [];
  for (let j = 0; j < h; j++)
    for (let k = 0; k < d; k++) for (let i = 0; i < w; i++) if (counts[(j * d + k) * w + i] > full / 2) out.push([i, j, k]);
  return out;
}
