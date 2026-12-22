// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { Matrix4 } from "three";
import type { MeshData } from "@core/types";
import { FINE, voxelizePart } from "@render/volume/partGrid";
import { BrickVolume, GLASS_STEPS } from "@render/volume/BrickVolume";
import { glassOpacity } from "@render/Viewer";

/** A closed box's surface, from `lo` to `hi`. */
function box(lo: number[], hi: number[]): MeshData {
  const corner = (i: number) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
  const positions = new Float32Array([0, 1, 2, 3, 4, 5, 6, 7].flatMap(corner));
  // 6 faces, 2 triangles each (winding doesn't matter here).
  const quads = [
    [0, 1, 3, 2],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 3, 7, 5],
  ];
  const indices = new Uint16Array(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]));
  return {
    positions,
    normals: new Float32Array(24),
    colors: new Float32Array(32),
    finishes: new Float32Array(16),
    indices,
    bevel: new Float32Array(0),
    solidIndexCount: indices.length,
  };
}

/** Several closed boxes as one mesh. */
function boxes(list: [number[], number[]][]): MeshData {
  const parts = list.map(([lo, hi]) => box(lo, hi));
  const positions = new Float32Array(parts.flatMap((m) => [...m.positions]));
  const indices = new Uint16Array(parts.flatMap((m, k) => [...m.indices].map((i) => i + k * 8)));
  return { ...parts[0], positions, indices, solidIndexCount: indices.length };
}

/** A brick's shell: top and 4 walls `wall` thick, open underneath (+y in LDraw). */
function shell(lo: number[], hi: number[], wall: number): MeshData {
  return boxes([
    [lo, [hi[0], lo[1] + wall, hi[2]]],
    [lo, [lo[0] + wall, hi[1], hi[2]]],
    [[hi[0] - wall, lo[1], lo[2]], hi],
    [lo, [hi[0], hi[1], lo[2] + wall]],
    [[lo[0], lo[1], hi[2] - wall], hi],
  ]);
}

describe("voxelizePart", () => {
  it("fills a closed box exactly, faces on the fine grid", () => {
    const g = voxelizePart(box([-10, 0, -10], [10, 8, 10]));
    expect(g.count).toBe((20 / FINE) * (8 / FINE) * (20 / FINE));
    const xs = [...g.centres].filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBe(-9);
    expect(Math.max(...xs)).toBe(9);
  });

  it("takes a brick's underside as closed: its hollow is solid", () => {
    // 20 x 24 x 20 shell, walls 4 thick, open at the bottom (+y).
    const g = voxelizePart(shell([-10, 0, -10], [10, 24, 10], 4));
    expect(g.count).toBe((20 * 24 * 20) / FINE ** 3);
  });

  it("leaves an opening to the side empty, as an arch's", () => {
    // The same shell on its side: open towards +x.
    const tunnel = boxes([
      [
        [-10, 0, -10],
        [10, 4, 10],
      ],
      [
        [-10, 20, -10],
        [10, 24, 10],
      ],
      [
        [-10, 0, -10],
        [10, 24, -6],
      ],
      [
        [-10, 0, 6],
        [10, 24, 10],
      ],
    ]);
    const g = voxelizePart(tunnel);
    expect(g.count).toBe((20 * 24 * 20 - 20 * 16 * 12) / FINE ** 3);
  });
});

describe("BrickVolume", () => {
  const plate = voxelizePart(box([-10, 0, -10], [10, 8, 10])); // a 1 x 1 plate, no stud
  const at = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z).elements;

  it("picks half-stud cells for a small model", () => {
    const v = BrickVolume.around([-100, -50, -100], [100, 0, 100]);
    expect(v.cell).toEqual([10, 4, 10]);
  });

  it("fills exactly the cells a grid-aligned plate covers", () => {
    const v = BrickVolume.around([-40, -16, -40], [40, 16, 40]);
    v.stamp("plate", plate, at(0, 0, 0), 1);
    let full = 0;
    let partial = 0;
    for (let z = 0; z < v.dims[2]; z++)
      for (let y = 0; y < v.dims[1]; y++)
        for (let x = 0; x < v.dims[0]; x++) {
          const f = v.fraction(x, y, z);
          if (f === 1) full++;
          else if (f > 0) partial++;
        }
    expect(full).toBe(2 * 2 * 2); // 20 x 8 x 20 in 10 x 4 x 10 cells
    expect(partial).toBe(0);
  });

  it("takes away exactly what it added, wherever the copy was", () => {
    const v = BrickVolume.around([-80, -40, -80], [80, 40, 80]);
    const moves = [at(0, 0, 0), at(30, -8, 10), new Matrix4().makeRotationY(Math.PI / 2).setPosition(10, 4, -20).elements];
    for (const m of moves) v.stamp("plate", plate, m, 1);
    for (const m of moves) v.stamp("plate", plate, m, -1);
    expect(v.sum.every((s) => s === 0)).toBe(true);
    expect(v.overflowed).toBe(false);
  });

  it("turns a copy by a quarter turn exactly", () => {
    const long = voxelizePart(box([-20, 0, -10], [20, 8, 10])); // 2 x 1
    const v = BrickVolume.around([-40, -16, -40], [40, 16, 40]);
    v.stamp("long", long, new Matrix4().makeRotationY(Math.PI / 2).elements, 1);
    const total = [...v.sum].reduce((a, b) => a + b, 0);
    expect(total).toBe(long.count);
    // Now 20 across in x, 40 in z: 2 x 2 x 4 full cells.
    expect([...v.sum].filter((s) => s === v.full).length).toBe(2 * 2 * 4);
  });

  it("says when a copy reaches outside it", () => {
    const v = BrickVolume.around([-20, -8, -20], [20, 8, 20]);
    v.stamp("plate", plate, at(500, 0, 0), 1);
    expect(v.overflowed).toBe(true);
  });

  it("reports the cells that changed", () => {
    const v = BrickVolume.around([-40, -16, -40], [40, 16, 40]);
    v.stamp("plate", plate, at(0, 0, 0), 1);
    const d = v.takeDirty()!;
    expect(d.max.map((m, a) => m - d.min[a] + 1)).toEqual([2, 2, 2]);
    expect(v.takeDirty()).toBeNull();
  });

  it("keeps each cell's average colour, and takes a copy's colour away with it", () => {
    const v = BrickVolume.around([-40, -16, -40], [40, 16, 40]);
    const red = [1, 0, 0];
    const blue = [0, 0, 1];
    // Moved half a cell: the plates share cells. Fine cells (2 LDU) the red plate's centres fall in:
    // x = -9..9; the blue's -4..14. The cell from x = -10 to 0 holds 5 red columns and 2 blue (the
    // blue at x = 0 falls in the next cell); the cell from 0 to 10 5 of each; the last cell blue only.
    v.stamp("plate", plate, at(0, 0, 0), 1, red);
    v.stamp("plate", plate, at(5, 0, 0), 1, blue);
    const bytes = v.colourBytes(new Uint8Array(v.sum.length * 4));
    const colours = new Set<string>();
    for (let i = 0; i < v.sum.length; i++) if (v.sum[i] > 0) colours.add([...bytes.subarray(i * 4, i * 4 + 3)].join(","));
    expect(colours).toEqual(new Set(["182,0,73", "128,0,128", "0,0,255"]));
    v.stamp("plate", plate, at(5, 0, 0), -1, blue);
    v.colourBytes(bytes);
    for (let i = 0; i < v.sum.length; i++) if (v.sum[i] > 0) expect([...bytes.subarray(i * 4, i * 4 + 3)]).toEqual([255, 0, 0]);
    expect(v.colour.every((c, i) => v.sum[Math.floor(i / 4)] > 0 || c === 0)).toBe(true);
  });

  it("keeps each cell's average metalness in the colour's alpha", () => {
    const v = BrickVolume.around([-40, -16, -40], [40, 16, 40]);
    v.stamp("plate", plate, at(0, 0, 0), 1, [0.6, 0.6, 0.6, 1]);
    v.stamp("plate", plate, at(5, 0, 0), 1, [1, 0, 0, 0]);
    const bytes = v.colourBytes();
    const metal = new Set<number>();
    for (let i = 0; i < v.sum.length; i++) if (v.sum[i] > 0) metal.add(bytes[i * 4 + 3]);
    // Chrome only, half and half (5 columns of each), and plastic only.
    expect(metal).toEqual(new Set([182, 128, 0]));
    v.stamp("plate", plate, at(5, 0, 0), -1, [1, 0, 0, 0]);
    v.colourBytes(bytes);
    for (let i = 0; i < v.sum.length; i++) if (v.sum[i] > 0) expect(bytes[i * 4 + 3]).toBe(255);
  });

  it("takes a colour without metalness as plastic", () => {
    const v = BrickVolume.around([-40, -16, -40], [40, 16, 40]);
    v.stamp("plate", plate, at(0, 0, 0), 1, [1, 0, 0]);
    const bytes = v.colourBytes();
    for (let i = 0; i < v.sum.length; i++) if (v.sum[i] > 0) expect(bytes[i * 4 + 3]).toBe(0);
  });

  it("counts transparent plastic by its opacity, apart from the colour, and takes it away exactly", () => {
    const v = BrickVolume.around([-40, -16, -40], [40, 16, 40]);
    v.stamp("plate", plate, at(0, 0, 0), 1, [1, 1, 1, 0, 0.2, 0.2, 0.2]);
    expect(v.glassCopies).toBe(1);
    expect(v.sum.every((s) => s === 0)).toBe(true);
    expect(v.colour.every((c) => c === 0)).toBe(true);
    const shares = new Set<number>();
    for (let z = 0; z < v.dims[2]; z++)
      for (let y = 0; y < v.dims[1]; y++) for (let x = 0; x < v.dims[0]; x++) if (v.fraction(x, y, z) > 0) shares.add(v.fraction(x, y, z));
    expect(shares).toEqual(new Set([Math.round(0.2 * GLASS_STEPS) / GLASS_STEPS]));
    // An opaque plate in the same cells: full, whatever the glass.
    v.stamp("plate", plate, at(0, 0, 0), 1, [1, 0, 0]);
    expect(Math.max(...v.bytes())).toBe(255);
    v.stamp("plate", plate, at(0, 0, 0), -1, [1, 1, 1, 0, 0.2, 0.2, 0.2]);
    expect(v.glass.every((g) => g === 0)).toBe(true);
    expect(v.glassCopies).toBe(0);
    // Opacity 1 is opaque plastic.
    v.stamp("plate", plate, at(0, 0, 0), 1, [0, 0, 1, 0, 1, 1, 1]);
    expect(v.glass.every((g) => g === 0)).toBe(true);
  });

  it("keeps glass's opacity to each colour apart, for the glass texture", () => {
    const v = BrickVolume.around([-40, -16, -40], [40, 16, 40]);
    // Red plastic: lets red through, stops green and blue.
    v.stamp("plate", plate, at(0, 0, 0), 1, [1, 0, 0, 0, 0.2, 1, 1]);
    const out = new Uint8Array(v.sum.length * 4);
    const seen = new Set<string>();
    for (let i = 0; i < v.sum.length; i++) {
      v.glassByte(i, out);
      if (out[i * 4 + 3] > 0) seen.add([...out.subarray(i * 4, i * 4 + 4)].join(","));
    }
    const share = Math.round(((0.2126 * 3 + 0.7152 * 15 + 0.0722 * 15) / 15) * 255);
    expect(seen).toEqual(new Set([`51,255,255,${share}`]));
  });
});

describe("glassOpacity", () => {
  it("stops a little of the light through clear plastic, and through red plastic little red and most green and blue", () => {
    for (const a of glassOpacity([0.98, 0.98, 0.98], 0.5)) {
      expect(a).toBeGreaterThan(0.15);
      expect(a).toBeLessThan(0.25);
    }
    const [r, g, b] = glassOpacity([0.8, 0.02, 0.02], 0.5);
    expect(r).toBeLessThan(0.4);
    expect(g).toBeGreaterThan(0.95);
    expect(b).toBeGreaterThan(0.95);
  });
});
