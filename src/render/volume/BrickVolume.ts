// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The brick-grid volume: how full of plastic each cell of the model's space
 * is, kept up to date on the CPU as copies are added, moved and removed.
 *
 * LEGO is built on a grid: a stud is 20 LDU across, a plate 8 high, and
 * parts sit at multiples of half of those. So cells of 10 x 4 x 10 LDU
 * (half a stud by half a plate, or 20 x 8 x 20 for a model too big for
 * those) are filled exactly by ordinary bricks, and the volume is a true
 * picture of the model, not an approximation of its surface. That makes
 * it a world-space source of how light gets about the model (the sky a
 * point sees, the sun's shadow, light bounced between bricks) that is the
 * same from every view and every frame (see the realistic renderer's
 * research notes).
 *
 * Each cell holds how many of its fine cells (FINE LDU cubes, see
 * partGrid.ts) are solid, summed over the copies that cover it: its share
 * of plastic is that over the fine cells it holds. A copy adds its part's
 * fine cells, moved and turned as it is; removing it takes the same away,
 * so edits are exact and touch only the copy's own cells. A part's fine
 * cells are gathered into whole cells once per part, turn and offset
 * within a cell (a "block"), so a model of many copies of a few parts in a
 * few turns (most of them) stamps blocks by adding integers.
 *
 * Transparent plastic is held apart (`glass`): it lets most of the light
 * through, so it counts towards a cell's share only by how much it stops
 * (its opacity, red, green and blue apart: coloured plastic stops some
 * colours more than others), and takes no part in the cell's colour (it
 * bounces little light about).
 *
 * Space is the model's (LDraw: -y up), as the copies' matrices are.
 */

import { FINE, type PartGrid } from "./partGrid";

/** Cell sizes, LDU, finest first: half a stud by half a plate, then a stud by a plate. */
export const CELL_SIZES: readonly (readonly [number, number, number])[] = [
  [10, 4, 10],
  [20, 8, 20],
];
/** Most cells a volume may have (its texture is a byte a cell). */
export const MAX_CELLS = 16e6;
/** Steps of each colour channel in `colour` (a full cell of the largest size, 400 fine cells, still fits 16 bits). */
export const COLOUR_STEPS = 63;
/** Steps of a transparent copy's opacity in `glass`. */
export const GLASS_STEPS = 15;
/** How the eye weighs red, green and blue (linear: Rec. 709 luminance): a cell's share of glass, all colours together. */
export const LUMA = [0.2126, 0.7152, 0.0722] as const;
/** The colour of a copy stamped without one (and not metal). */
const GREY = [0.5, 0.5, 0.5, 0];
/** Empty cells kept round the model, so a copy moved a little beyond it still fits. */
const MARGIN = 2;

/** A part's fine cells gathered into whole cells, relative to the cell its copy is anchored in. */
interface Block {
  /** Per entry: cell offset x, y, z and fine-cell count. */
  entries: Int32Array;
}

export class BrickVolume {
  /** Cell size, LDU. */
  readonly cell: readonly [number, number, number];
  /** Model-space corner of cell (0, 0, 0). */
  readonly origin: readonly [number, number, number];
  readonly dims: readonly [number, number, number];
  /** Solid fine cells per cell, summed over copies. */
  readonly sum: Uint16Array;
  /** Fine cells in one cell: a full cell's sum. */
  readonly full: number;
  /**
   * The plastic's colour per cell, summed as the fine cells are: red, green
   * and blue each COLOUR_STEPS steps (linear), and how metal it is (0..1, as
   * finishOf's metalness), times the fine cells of that colour. Over `sum`,
   * the cell's average colour (what light bounced off it takes on: see
   * BounceLight) and metalness (a mirror sends light on, not about).
   */
  readonly colour: Uint16Array;
  /**
   * Transparent plastic per cell: its fine cells times its opacity
   * (GLASS_STEPS steps) to red, green and blue (3 a cell), summed over copies.
   */
  readonly glass: Uint16Array;
  /** Transparent copies in the volume (stamped in less taken out). */
  glassCopies = 0;
  /** Cells changed since takeDirty(), as an inclusive box of cell indices, or null. */
  private dirty: { min: number[]; max: number[] } | null = null;
  /** A copy reached outside the volume (its cells there are dropped): time to make a bigger one. */
  overflowed = false;
  private readonly blocks = new Map<string, Block>();

  /** A volume holding the model-space box `min`..`max` (LDU), in the finest cells that fit MAX_CELLS. */
  static around(min: readonly number[], max: readonly number[]): BrickVolume {
    for (const cell of CELL_SIZES) {
      const lo = [0, 1, 2].map((a) => (Math.floor(min[a] / cell[a]) - MARGIN) * cell[a]);
      const dims = [0, 1, 2].map((a) => Math.ceil(max[a] / cell[a]) + MARGIN - lo[a] / cell[a]);
      if (dims[0] * dims[1] * dims[2] <= MAX_CELLS || cell === CELL_SIZES[CELL_SIZES.length - 1])
        return new BrickVolume(cell, lo as [number, number, number], dims as [number, number, number]);
    }
    throw new Error("unreachable");
  }

  constructor(cell: readonly [number, number, number], origin: readonly [number, number, number], dims: readonly [number, number, number]) {
    this.cell = cell;
    this.origin = origin;
    this.dims = dims;
    this.sum = new Uint16Array(dims[0] * dims[1] * dims[2]);
    this.colour = new Uint16Array(dims[0] * dims[1] * dims[2] * 4);
    this.glass = new Uint16Array(dims[0] * dims[1] * dims[2] * 3);
    this.full = (cell[0] / FINE) * (cell[1] / FINE) * (cell[2] / FINE);
  }

  /** Whether the model-space box `min`..`max` lies inside the volume. */
  holds(min: readonly number[], max: readonly number[]): boolean {
    for (let a = 0; a < 3; a++) {
      if (min[a] < this.origin[a] || max[a] > this.origin[a] + this.dims[a] * this.cell[a]) return false;
    }
    return true;
  }

  /**
   * Adds (`sign` 1) or removes (-1) a copy of the part `grid`, placed by `m`
   * (column-major 4x4), of colour `rgb` (linear, 0..1), metalness (a
   * fourth entry, 0 if left out) and opacity to red, green and blue (the
   * fifth to seventh, 1 if left out: any under 1 and the copy is
   * transparent, see `glass`). Removing takes the colour it was added with. `part` names it for the block cache.
   */
  stamp(part: string, grid: PartGrid, m: ArrayLike<number>, sign: 1 | -1, rgb: readonly number[] = GREY) {
    if (grid.count === 0) return;
    // The copy's anchor cell, and where in that cell its origin lies.
    const anchor = [0, 0, 0];
    const offset = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      const t = m[12 + a] - this.origin[a];
      anchor[a] = Math.floor(t / this.cell[a]);
      offset[a] = t - anchor[a] * this.cell[a];
    }
    const key = `${part}|${round(m[0])},${round(m[1])},${round(m[2])},${round(m[4])},${round(m[5])},${round(m[6])},${round(m[8])},${round(m[9])},${round(m[10])}|${round(offset[0])},${round(offset[1])},${round(offset[2])}`;
    let block = this.blocks.get(key);
    if (!block) this.blocks.set(key, (block = this.makeBlock(grid, m, offset)));

    const [nx, ny, nz] = this.dims;
    const e = block.entries;
    const q = [0, 1, 2, 3].map((a) => Math.round(Math.min(1, Math.max(0, rgb[a] ?? 0)) * COLOUR_STEPS));
    const col = this.colour;
    const opacity = [4, 5, 6].map((a) => Math.round(Math.min(1, Math.max(0, rgb[a] ?? 1)) * GLASS_STEPS));
    const clear = opacity.some((o) => o < GLASS_STEPS);
    if (clear) this.glassCopies += sign;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < e.length; i += 4) {
      const x = anchor[0] + e[i];
      const y = anchor[1] + e[i + 1];
      const z = anchor[2] + e[i + 2];
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) {
        if (sign > 0) this.overflowed = true;
        continue;
      }
      const k = x + nx * (y + ny * z);
      if (clear) for (let a = 0; a < 3; a++) this.glass[k * 3 + a] = Math.max(0, this.glass[k * 3 + a] + sign * e[i + 3] * opacity[a]);
      else {
        this.sum[k] = Math.max(0, this.sum[k] + sign * e[i + 3]);
        for (let a = 0; a < 4; a++) col[k * 4 + a] = Math.max(0, col[k * 4 + a] + sign * e[i + 3] * q[a]);
      }
      if (x < lo[0]) lo[0] = x;
      if (y < lo[1]) lo[1] = y;
      if (z < lo[2]) lo[2] = z;
      if (x > hi[0]) hi[0] = x;
      if (y > hi[1]) hi[1] = y;
      if (z > hi[2]) hi[2] = z;
    }
    if (lo[0] === Infinity) return;
    if (!this.dirty) this.dirty = { min: lo, max: hi };
    else
      for (let a = 0; a < 3; a++) {
        this.dirty.min[a] = Math.min(this.dirty.min[a], lo[a]);
        this.dirty.max[a] = Math.max(this.dirty.max[a], hi[a]);
      }
  }

  /** The part's fine cells, turned by `m`'s rotation and moved by `offset`, counted per cell. */
  private makeBlock(grid: PartGrid, m: ArrayLike<number>, offset: readonly number[]): Block {
    const counts = new Map<string, number>();
    const c = grid.centres;
    for (let i = 0; i < c.length; i += 3) {
      const [x, y, z] = [c[i], c[i + 1], c[i + 2]];
      const cx = Math.floor((m[0] * x + m[4] * y + m[8] * z + offset[0]) / this.cell[0]);
      const cy = Math.floor((m[1] * x + m[5] * y + m[9] * z + offset[1]) / this.cell[1]);
      const cz = Math.floor((m[2] * x + m[6] * y + m[10] * z + offset[2]) / this.cell[2]);
      const k = `${cx},${cy},${cz}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const entries = new Int32Array(counts.size * 4);
    let o = 0;
    for (const [k, n] of counts) {
      const [x, y, z] = k.split(",").map(Number);
      entries.set([x, y, z, n], o);
      o += 4;
    }
    return { entries };
  }

  /** A cell's share of plastic, 0..1 (transparent plastic by its opacity). */
  fraction(x: number, y: number, z: number): number {
    const [nx, ny] = this.dims;
    return this.share(x + nx * (y + ny * z));
  }

  /** Cell i's share of plastic, 0..1 (transparent plastic by its opacity). */
  share(i: number): number {
    const g = this.glass;
    const glass = LUMA[0] * g[i * 3] + LUMA[1] * g[i * 3 + 1] + LUMA[2] * g[i * 3 + 2];
    return Math.min(1, (this.sum[i] + glass / GLASS_STEPS) / this.full);
  }

  /**
   * Writes cell i's share of plastic to red, green and blue light (0..255:
   * glass by its opacity to each) and to all of them (as `share`) into
   * `out`, 4 bytes a cell: the GPU's glass texture.
   */
  glassByte(i: number, out: Uint8Array) {
    const k = 255 / this.full;
    for (let a = 0; a < 3; a++) out[i * 4 + a] = Math.min(255, Math.round((this.sum[i] + this.glass[i * 3 + a] / GLASS_STEPS) * k));
    out[i * 4 + 3] = Math.round(this.share(i) * 255);
  }

  /** The volume as bytes (0..255 = share of plastic), a cell each, x fastest: what the GPU texture holds. */
  bytes(out = new Uint8Array(this.sum.length)): Uint8Array {
    for (let i = 0; i < this.sum.length; i++) out[i] = Math.round(this.share(i) * 255);
    return out;
  }

  /** The cells' average colours as bytes (r, g, b linear, a metalness; 0..255), x fastest: the GPU's colour texture. */
  colourBytes(out: Uint8Array = new Uint8Array(this.sum.length * 4)): Uint8Array {
    for (let i = 0; i < this.sum.length; i++) this.colourByte(i, out);
    return out;
  }

  /** Writes cell i's average colour into `out` (4 bytes a cell). */
  colourByte(i: number, out: Uint8Array) {
    const n = this.sum[i];
    const k = n > 0 ? 255 / (n * COLOUR_STEPS) : 0;
    for (let a = 0; a < 4; a++) out[i * 4 + a] = Math.min(255, Math.round(this.colour[i * 4 + a] * k));
  }

  /** The cells changed since the last call (inclusive box of cell indices), or null; and forgets them. */
  takeDirty(): { min: number[]; max: number[] } | null {
    const d = this.dirty;
    this.dirty = null;
    return d;
  }
}

/** A matrix entry or offset, rounded so that copies placed alike share a block. */
function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}
