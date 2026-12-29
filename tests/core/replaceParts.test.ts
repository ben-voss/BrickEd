// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import {
  basicShape,
  boxForm,
  boxSizes,
  formKey,
  formOf,
  formSizes,
  quarterTurn,
  solidCells,
  turnsOf,
  pieceBounds,
  replacements,
  spaceOf,
  type BasicKind,
  type BasicShape,
  type Body,
  type Space,
} from "@core/document/replaceParts";

// The sizes a small library has: enough to show the choices.
const LIBRARY: BasicShape[] = [
  ...[
    [1, 1],
    [1, 2],
    [1, 4],
    [2, 2],
    [2, 4],
    [2, 6],
  ].flatMap(([a, b]) => [
    { kind: "brick" as const, a, b, plates: 3 },
    { kind: "plate" as const, a, b, plates: 1 },
  ]),
  { kind: "tile", a: 1, b: 2, plates: 1 },
  { kind: "tile", a: 2, b: 4, plates: 1 },
];
const SIZES = boxSizes(LIBRARY);

let nextId = 1;
/** A body `w` studs along x, `d` along z and `h` plates high, its corner `i`, `k` studs and `level` plates above the ground. */
function body(
  kind: BasicKind,
  color: number,
  i: number,
  k: number,
  level: number,
  w: number,
  d: number,
  h = kind === "brick" || kind === "technic-brick" ? 3 : 1,
): Body {
  const bottom = -level * 8;
  return { id: nextId++, color, kind, min: [i * 20, bottom - h * 8, k * 20], max: [(i + w) * 20, bottom, (k + d) * 20] };
}

const space = (...bodies: Body[]) => {
  const s = spaceOf(bodies);
  if (typeof s === "string") throw new Error(s);
  return s;
};
/** A fill's pieces, as "kind w×d×h" in order. */
const names = (s: Space, n = 0) => replacements(s, SIZES)[n].pieces.map((p) => `${p.kind} ${p.w}x${p.d}x${p.h}`);

describe("basicShape", () => {
  it("reads plain bricks, plates and tiles", () => {
    expect(basicShape("Brick  2 x  4")).toEqual({ kind: "brick", a: 2, b: 4, plates: 3 });
    expect(basicShape("Brick 1x2x5 with Groove")).toEqual({ kind: "brick", a: 1, b: 2, plates: 15 });
    expect(basicShape("Plate 1x6")).toEqual({ kind: "plate", a: 1, b: 6, plates: 1 });
    expect(basicShape("Tile  2 x  2 with Groove")).toEqual({ kind: "tile", a: 2, b: 2, plates: 1 });
  });
  it("leaves out other shapes", () => {
    expect(basicShape("Plate 1x1x0.667")).toBeNull();
    expect(basicShape("Plate 2x2 without Corner")).toBeNull();
    expect(basicShape("Plate 2x2 Corner Round")).toBeNull();
    expect(basicShape("Baseplate 16x24 with Rounded Corners")).toBeNull();
    expect(basicShape("Brick 1x2 with 2 Pins")).toBeNull();
    expect(basicShape("Plate 2x3x2")).toBeNull();
    expect(basicShape("Slope Brick 45 2x2")).toBeNull();
  });
  it("reads corners and baseplates", () => {
    expect(basicShape("Plate  2 x  2 Corner")).toEqual({ kind: "plate", a: 2, b: 2, plates: 1, corner: true });
    expect(basicShape("Brick 4x4 Corner")).toEqual({ kind: "brick", a: 4, b: 4, plates: 3, corner: true });
    expect(basicShape("Baseplate 16 x 16")).toEqual({ kind: "baseplate", a: 16, b: 16, plates: 1 });
    expect(basicShape("Baseplate 16x32 with Square Corners")).toEqual({ kind: "baseplate", a: 16, b: 32, plates: 1 });
  });
  it("counts prints only when reading the model", () => {
    expect(basicShape("Brick 1x2 with Black Smile Pattern")).toEqual({ kind: "brick", a: 1, b: 2, plates: 3 });
    expect(basicShape("Brick 1x2 with Black Smile Pattern", false)).toBeNull();
  });
});

describe("spaceOf", () => {
  it("says when parts are off the grid or overlap", () => {
    const a = body("plate", 4, 0, 0, 0, 2, 4);
    expect(spaceOf([a, { ...body("plate", 4, 0, 0, 1, 2, 4), min: [5, -16, 0], max: [45, -8, 80] }])).toMatch(/one grid/);
    expect(spaceOf([a, body("plate", 4, 1, 0, 0, 2, 4)])).toMatch(/overlap/);
  });
  it("knows which tops are smooth", () => {
    const s = space(body("plate", 4, 0, 0, 0, 1, 1), body("tile", 4, 0, 0, 1, 1, 1));
    // The tile's top cell is open and smooth; the plate's is under it.
    expect([...s.top]).toEqual([0, -1]);
  });
});

describe("replacements", () => {
  it("makes three plates a brick", () => {
    const t = space(body("plate", 4, 0, 0, 0, 2, 4), body("plate", 4, 0, 0, 1, 2, 4), body("plate", 4, 0, 0, 2, 2, 4));
    const [best] = replacements(t, SIZES);
    expect(best.pieces).toHaveLength(1);
    expect(best.pieces[0]).toMatchObject({ kind: "brick", w: 2, d: 4, h: 3, color: 4 });
    expect(best.notes).toEqual([]);
    expect(pieceBounds(t, best.pieces[0])).toEqual({ min: [0, -24, 0], max: [40, 0, 80] });
  });

  it("makes plates side by side one plate", () => {
    const s = space(...[0, 1, 2].flatMap((k) => [body("plate", 1, 0, 2 * k, 0, 1, 2), body("plate", 1, 1, 2 * k, 0, 1, 2)]));
    expect(names(s)).toEqual(["plate 2x6x1"]);
  });

  it("makes a smooth top a tile, and says when it can't", () => {
    // Two plates and a tile on top: a brick, with studs where the top was smooth.
    const s = space(body("plate", 4, 0, 0, 0, 2, 4), body("plate", 4, 0, 0, 1, 2, 4), body("tile", 4, 0, 0, 2, 2, 4));
    const [best] = replacements(s, SIZES);
    expect(names(s)).toEqual(["brick 2x4x3"]);
    expect(best.notes).toContain("Studs where the top was smooth");
    // Two 1 × 2 tiles side by side: a 2 × 2 plate (there is no 2 × 2 tile here), with studs.
    const t = space(body("tile", 4, 0, 0, 0, 1, 2), body("tile", 4, 1, 0, 0, 1, 2));
    expect(names(t)).toEqual(["plate 2x2x1"]);
    // Two 2 × 2 tiles: a 2 × 4 tile, still smooth.
    const u = space(body("tile", 4, 0, 0, 0, 2, 2), body("tile", 4, 0, 2, 0, 2, 2));
    const [smooth] = replacements(u, SIZES);
    expect(smooth.pieces.map((p) => p.kind)).toEqual(["tile"]);
    expect(smooth.notes).toEqual([]);
  });

  it("colours a piece as most of what it covers", () => {
    const s = space(body("plate", 1, 0, 0, 0, 2, 4), body("plate", 4, 0, 0, 1, 2, 4), body("plate", 4, 0, 0, 2, 2, 4));
    const [best] = replacements(s, SIZES);
    expect(best.pieces[0].color).toBe(4);
    expect(best.notes).toContain("One colour where there were several");
  });

  it("offers more than the fewest", () => {
    // Six 1 × 4 plates, two wide and three high: a 2 × 4 brick, or two 1 × 4 bricks.
    const s = space(...[0, 1, 2].flatMap((l) => [body("plate", 4, 0, 0, l, 1, 4), body("plate", 4, 1, 0, l, 1, 4)]));
    const all = replacements(s, SIZES).map((f) => f.pieces.map((p) => `${p.kind} ${Math.min(p.w, p.d)}x${Math.max(p.w, p.d)}`).join(" + "));
    expect(all[0]).toBe("brick 2x4");
    expect(all).toContain("brick 1x4 + brick 1x4");
    expect(all.every((a) => a.split(" + ").length < 6)).toBe(true);
  });

  it("finds nothing when fewer won't do", () => {
    // An L of three 1 × 1 plates: no part is that shape, but a 1 × 2 and a 1 × 1 are fewer.
    const s = space(body("plate", 4, 0, 0, 0, 1, 1), body("plate", 4, 1, 0, 0, 1, 1), body("plate", 4, 0, 1, 0, 1, 1));
    expect(replacements(s, SIZES)[0].pieces).toHaveLength(2);
    // A 1 × 2 plate and a 1 × 1 brick side by side: they can't be fewer.
    const t = space(body("plate", 4, 0, 0, 0, 1, 2), body("brick", 4, 1, 0, 0, 1, 1));
    expect(replacements(t, SIZES)).toEqual([]);
  });
});

describe("forms", () => {
  // A 2 × 2 corner: the cell at x 1, z 1 missing.
  const L = formOf(2, 1, 2, [
    [0, 0, 0],
    [1, 0, 0],
    [0, 0, 1],
  ]);
  it("turns an L four ways, each the same form", () => {
    const turns = turnsOf(L);
    expect(turns).toHaveLength(4);
    expect(new Set(turns.map(formKey)).size).toBe(1);
    // A quarter turn: x becomes z, z becomes -x, so the missing corner goes to x 1, z 0.
    expect(quarterTurn(L).cells).toEqual([
      [0, 0, 0],
      [0, 0, 1],
      [1, 0, 1],
    ]);
    expect(turnsOf(boxForm(2, 1, 2))).toHaveLength(1);
  });

  it("makes three 1 × 1 plates in an L a corner plate", () => {
    const sizes = formSizes([
      { kind: "plate", form: boxForm(1, 1, 1) },
      { kind: "plate", form: boxForm(1, 1, 2) },
      { kind: "plate", form: L },
      { kind: "tile", form: L },
    ]);
    // The L turned: the missing corner at x 0, z 0.
    const s = space(body("plate", 4, 1, 0, 0, 1, 1), body("plate", 4, 0, 1, 0, 1, 1), body("plate", 4, 1, 1, 0, 1, 1));
    const [best] = replacements(s, sizes);
    expect(best.pieces).toHaveLength(1);
    expect(best.pieces[0]).toMatchObject({ kind: "plate", i: 0, k: 0, w: 2, d: 2 });
    expect(best.pieces[0].form.cells).toHaveLength(3);
    // Smooth on top: the corner tile.
    const t = space(body("tile", 4, 1, 0, 0, 1, 1), body("tile", 4, 0, 1, 0, 1, 1), body("tile", 4, 1, 1, 0, 1, 1));
    expect(replacements(t, sizes)[0].pieces.map((p) => p.kind)).toEqual(["tile"]);
  });

  it("reads a corner's cells into the grid", () => {
    // A corner plate (its own cells) beside a 1 × 1 plate filling its gap: a 2 × 2 plate.
    const corner: Body = { ...body("plate", 4, 0, 0, 0, 2, 2), cells: L.cells };
    const s = space(corner, body("plate", 4, 1, 1, 0, 1, 1));
    expect(names(s)).toEqual(["plate 2x2x1"]);
    expect(spaceOf([corner, body("plate", 4, 0, 0, 0, 1, 1)])).toMatch(/overlap/);
  });

  it("reads which cells a solid fills", () => {
    // Fine 2-LDU cells filling x 0..20 and 20..40 at z 0..20 only: two of a 2 × 2's four cells.
    const centres: number[] = [];
    for (let x = 1; x < 40; x += 2) for (let y = 1; y < 8; y += 2) for (let z = 1; z < 20; z += 2) centres.push(x, y, z);
    expect(solidCells(centres, 2, [0, 0, 0], 2, 1, 2, 8)).toEqual([
      [0, 0, 0],
      [1, 0, 0],
    ]);
  });
});

describe("baseplates", () => {
  it("makes four 16 × 16 baseplates a 32 × 32, on a grid of their own thickness", () => {
    const sizes = boxSizes([
      { kind: "baseplate", a: 16, b: 16, plates: 1 },
      { kind: "baseplate", a: 16, b: 32, plates: 1 },
      { kind: "baseplate", a: 32, b: 32, plates: 1 },
    ]);
    const plate = (i: number, k: number): Body => ({
      id: nextId++,
      color: 2,
      kind: "baseplate",
      min: [i * 320, -4, k * 320],
      max: [(i + 1) * 320, 0, (k + 1) * 320],
    });
    const s = spaceOf([plate(0, 0), plate(1, 0), plate(0, 1), plate(1, 1)], 4);
    if (typeof s === "string") throw new Error(s);
    const ways = replacements(s, sizes);
    expect(ways[0].pieces).toMatchObject([{ kind: "baseplate", w: 32, d: 32, h: 1 }]);
    expect(pieceBounds(s, ways[0].pieces[0])).toEqual({ min: [0, -4, 0], max: [640, 0, 640] });
    // Or two 16 × 32s.
    expect(ways.some((w) => w.pieces.length === 2)).toBe(true);
  });
});

describe("Technic bricks and plates", () => {
  const sizes = boxSizes([
    { kind: "brick", a: 1, b: 2, plates: 3 },
    { kind: "brick", a: 1, b: 4, plates: 3 },
    { kind: "technic-brick", a: 1, b: 1, plates: 3 },
    { kind: "technic-brick", a: 1, b: 2, plates: 3 },
    { kind: "technic-brick", a: 1, b: 4, plates: 3 },
  ]);
  it("reads them", () => {
    expect(basicShape("Technic Brick  1 x  4 with Holes")).toEqual({ kind: "technic-brick", a: 1, b: 4, plates: 3 });
    expect(basicShape("Technic Brick 1x2 with Hole")).toEqual({ kind: "technic-brick", a: 1, b: 2, plates: 3 });
    expect(basicShape("Technic Plate 2x4 with Holes")).toEqual({ kind: "technic-plate", a: 2, b: 4, plates: 1 });
    expect(basicShape("Technic Brick 1x2 with Axlehole")).toBeNull();
    expect(basicShape("Technic Brick 1x4 with Holes and Bumper Holder")).toBeNull();
  });
  it("makes Technic bricks end to end a longer one, with holes where they met", () => {
    const s = space(body("technic-brick", 4, 0, 0, 0, 1, 2), body("technic-brick", 4, 0, 2, 0, 1, 2));
    const [best] = replacements(s, sizes);
    expect(best.pieces.map((p) => p.kind)).toEqual(["technic-brick"]);
    expect(best.notes).toEqual(["Holes where the parts met"]);
    // 1 × 1s: their holes are through their studs, so they move.
    const t = space(...[0, 1, 2, 3].map((k) => body("technic-brick", 4, 0, k, 0, 1, 1)));
    expect(replacements(t, sizes)[0].notes).toContain("The holes move");
  });
  it("gives holes to plain bricks only beside Technic ones, and says so", () => {
    const s = space(body("brick", 4, 0, 0, 0, 1, 2), body("technic-brick", 4, 0, 2, 0, 1, 2));
    const [best] = replacements(s, sizes);
    expect(best.pieces.map((p) => p.kind)).toEqual(["technic-brick"]);
    expect(best.notes).toContain("Holes where there were none");
    // Plain bricks alone stay plain.
    const t = space(body("brick", 4, 0, 0, 0, 1, 2), body("brick", 4, 0, 2, 0, 1, 2));
    expect(replacements(t, sizes)[0].pieces.map((p) => p.kind)).toEqual(["brick"]);
  });
});
