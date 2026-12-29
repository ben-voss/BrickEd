// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import { BOXES } from "./fakeRender";
import { at, ldr, open, type Harness } from "./harness";

// Replacing selected parts with fewer: the options, shown in their place,
// kept as one undo step or put back.

// The library this test has (bounds with studs above, as the library's parts draw them).
const PARTS: Record<string, { description: string; box: [number, number, number, number, number, number] }> = {
  "3020.dat": { description: "Plate  2 x  4", box: [-40, -4, -20, 40, 8, 20] },
  "3001.dat": { description: "Brick  2 x  4", box: [-40, -4, -20, 40, 24, 20] },
  "3710.dat": { description: "Plate  1 x  4", box: [-40, -4, -10, 40, 8, 10] },
  "3010.dat": { description: "Brick  1 x  4", box: [-40, -4, -10, 40, 24, 10] },
  "87079.dat": { description: "Tile  2 x  4", box: [-40, 0, -20, 40, 8, 20] },
  "3022.dat": { description: "Plate  2 x  2", box: [-20, -4, -20, 20, 8, 20] },
  "2654.dat": { description: "Plate  2 x  2 Round", box: [-20, -4, -20, 20, 8, 20] },
  // 45° slopes two deep, as the library's are: their width along x, high side at -z.
  "3040b.dat": { description: "Slope Brick 45  2 x  1", box: [-10, -4, -30, 10, 24, 10] },
  "3039.dat": { description: "Slope Brick 45  2 x  2", box: [-20, -4, -30, 20, 24, 10] },
  "3038.dat": { description: "Slope Brick 45  2 x  3", box: [-30, -4, -30, 30, 24, 10] },
  "3024.dat": { description: "Plate  1 x  1", box: [-10, -4, -10, 10, 8, 10] },
  // A corner plate as the library's: its origin in the corner cell, the cell at +x +z missing.
  "2420.dat": { description: "Plate  2 x  2 Corner", box: [-10, -4, -10, 30, 8, 30] },
  "3867.dat": { description: "Baseplate 16 x 16", box: [-160, -4, -160, 160, 4, 160] },
  "3811.dat": { description: "Baseplate 32 x 32", box: [-320, -4, -320, 320, 4, 320] },
  "3700.dat": { description: "Technic Brick  1 x  2 with Hole", box: [-20, -4, -10, 20, 24, 10] },
  "3701.dat": { description: "Technic Brick  1 x  4 with Holes", box: [-40, -4, -10, 40, 24, 10] },
};
beforeAll(() => {
  for (const [part, p] of Object.entries(PARTS)) BOXES[part] = p.box;
});

async function model(...lines: string[]): Promise<Harness> {
  const h = await open(ldr("0 FILE main.ldr", ...lines, "0 NOFILE"));
  for (const [part, p] of Object.entries(PARTS)) h.viewer.descriptions[part] = p.description;
  // The corner plate's solid: fine 2-LDU cells in three of its four cells.
  const corner: number[] = [];
  for (const [x0, z0] of [
    [-10, -10],
    [10, -10],
    [-10, 10],
  ])
    for (let x = x0 + 1; x < x0 + 20; x += 2) for (let y = 1; y < 8; y += 2) for (let z = z0 + 1; z < z0 + 20; z += 2) corner.push(x, y, z);
  h.viewer.solids["2420.dat"] = corner;
  h.ed.basicParts = () =>
    Object.entries(PARTS)
      .filter(([, p]) => !/round/i.test(p.description))
      .map(([file, p]) => ({ file, description: p.description.replace(/\s+/g, " ") }));
  return h;
}

const options = async (h: Harness) => {
  const got = await h.ed.replacementOptions();
  if (typeof got === "string") throw new Error(got);
  return got;
};

/** Three 2 × 4 plates stacked (each 8 LDU above the last: LDraw's -Y up), and a 2 × 2 plate beside them. */
const STACK = [at(4, 0, 0, 0, "3020.dat"), at(4, 0, -8, 0, "3020.dat"), at(1, 0, -16, 0, "3020.dat"), at(14, 100, 0, 0, "3022.dat")];

describe("Replace with Fewer Parts", () => {
  it("offers a brick for three plates, and shows it in their place", async () => {
    const h = await model(...STACK);
    h.ed.select([h.id(0), h.id(1), h.id(2)]);
    const got = await options(h);
    expect(got[0]).toMatchObject({ label: "Brick 2 x 4", replaces: 3, notes: ["One colour where there were several"] });
    expect(got[0].parts).toEqual([{ file: "3001.dat", color: 4, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -16, 0] }]);
    h.ed.previewReplacement(got[0]);
    await h.settle();
    expect(h.parts()).toEqual(["4 3001.dat @ 0 -16 0", "14 3022.dat @ 100 0 0"]);
    expect(h.ed.replacing).toBe(true);
    expect([...h.ed.selection]).toEqual([h.id(0)]);
  });

  it("keeps it as one undo step", async () => {
    const h = await model(...STACK);
    h.ed.select([h.id(0), h.id(1), h.id(2)]);
    const ended = vi.fn();
    h.ed.onReplacementEnded = ended;
    h.ed.previewReplacement((await options(h))[0]);
    h.ed.endReplacement(true);
    await h.settle();
    expect(ended).toHaveBeenCalledOnce();
    expect(h.parts()).toEqual(["4 3001.dat @ 0 -16 0", "14 3022.dat @ 100 0 0"]);
    h.ed.undo();
    await h.settle();
    expect(h.parts()).toEqual(["4 3020.dat @ 0 0 0", "4 3020.dat @ 0 -8 0", "1 3020.dat @ 0 -16 0", "14 3022.dat @ 100 0 0"]);
  });

  it("puts the parts back, selected, when not kept", async () => {
    const h = await model(...STACK);
    const ids = [h.id(0), h.id(1), h.id(2)];
    h.ed.select(ids);
    const got = await options(h);
    h.ed.previewReplacement(got[0]);
    h.ed.previewReplacement(null);
    h.ed.previewReplacement(got[0]);
    h.ed.endReplacement(false);
    await h.settle();
    expect(h.parts()).toHaveLength(4);
    expect([...h.ed.selection].sort()).toEqual(ids.sort());
    expect(h.ed.replacing).toBe(false);
    // Nothing to undo: it never happened.
    expect(h.ed.history.canUndo).toBe(false);
  });

  it("is put back by any other edit", async () => {
    const h = await model(...STACK);
    h.ed.select([h.id(0), h.id(1), h.id(2)]);
    h.ed.previewReplacement((await options(h))[0]);
    h.ed.undo();
    await h.settle();
    expect(h.ed.replacing).toBe(false);
    expect(h.parts()).toHaveLength(4);
  });

  it("turns the new part as the parts it replaces", async () => {
    // Two 1 × 4 bricks side by side along X, each turned a quarter (so 4 studs along Z): a 2 × 4 brick, turned too.
    const turned = (x: number) => `1 4 ${x} 0 0 0 0 1 0 1 0 -1 0 0 3010.dat`;
    const h = await model(turned(0), turned(20));
    h.ed.select([h.id(0), h.id(1)]);
    const [best] = await options(h);
    expect(best.label).toBe("Brick 2 x 4");
    expect(best.parts[0].m).toEqual([0, 0, 1, 0, 1, 0, -1, 0, 0, 10, 0, 0]);
  });

  it("makes slopes side by side a wider slope", async () => {
    const h = await model(at(4, 0, 0, 0, "3040b.dat"), at(4, 20, 0, 0, "3040b.dat"), at(4, 60, 0, 0, "3039.dat"));
    h.ed.select([h.id(0), h.id(1)]);
    const [best] = await options(h);
    expect(best).toMatchObject({ label: "Slope 45 2 x 2", replaces: 2, notes: [] });
    expect(best.parts).toEqual([{ file: "3039.dat", color: 4, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 0, 0] }]);
    // A 2 × 1 and a 2 × 2 beside it: a 2 × 3.
    const g = await model(at(4, 0, 0, 0, "3040b.dat"), at(4, 30, 0, 0, "3039.dat"));
    g.ed.select([g.id(0), g.id(1)]);
    expect((await options(g))[0].parts).toEqual([{ file: "3038.dat", color: 4, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 20, 0, 0] }]);
  });

  it("replaces plates and slopes together, and keeps what it can't make fewer", async () => {
    const h = await model(...STACK.slice(0, 3), at(4, 0, -24, 100, "3040b.dat"), at(4, 20, -24, 100, "3040b.dat"));
    h.ed.select(h.refs().map((r) => r.id));
    const got = await options(h);
    expect(got[0]).toMatchObject({ label: "Brick 2 x 4, Slope 45 2 x 2", replaces: 5 });
    // The slopes alone, the plates kept: still fewer.
    const slopesOnly = got.find((o) => o.replaces === 2)!;
    expect(slopesOnly.notes).toContain("Keeps 3 of the parts as they are");
    h.ed.previewReplacement(slopesOnly);
    await h.settle();
    expect(h.parts()).toEqual(["4 3020.dat @ 0 0 0", "4 3020.dat @ 0 -8 0", "1 3020.dat @ 0 -16 0", "4 3039.dat @ 10 -24 100"]);
    // Selected while it shows: the new slope and the plates kept.
    expect(h.ed.selection.size).toBe(4);
    h.ed.endReplacement(false);
    await h.settle();
    expect(h.parts()).toHaveLength(5);
  });

  it("makes three 1 × 1 plates in an L a corner plate, turned to fit", async () => {
    const h = await model(at(4, 0, 0, 0, "3024.dat"), at(4, 20, 0, 0, "3024.dat"), at(4, 0, 0, 20, "3024.dat"));
    h.ed.select(h.refs().map((r) => r.id));
    const [best] = await options(h);
    expect(best.label).toBe("Plate 2 x 2 Corner");
    expect(best.parts).toEqual([{ file: "2420.dat", color: 4, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] }]);
    // The gap at the other corner: the corner plate turned half round.
    const g = await model(at(4, 20, 0, 0, "3024.dat"), at(4, 0, 0, 20, "3024.dat"), at(4, 20, 0, 20, "3024.dat"));
    g.ed.select(g.refs().map((r) => r.id));
    expect((await options(g))[0].parts).toEqual([{ file: "2420.dat", color: 4, m: [-1, 0, 0, 0, 1, 0, 0, 0, -1, 20, 0, 20] }]);
  });

  it("reads a corner plate's cells: with a plate in its gap, a 2 × 2", async () => {
    const h = await model(at(4, 0, 0, 0, "2420.dat"), at(4, 20, 0, 20, "3024.dat"));
    h.ed.select(h.refs().map((r) => r.id));
    expect((await options(h))[0].parts).toEqual([{ file: "3022.dat", color: 4, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 0, 10] }]);
  });

  it("makes four baseplates one", async () => {
    const h = await model(...[-160, 160].flatMap((x) => [-160, 160].map((z) => at(2, x, 0, z, "3867.dat"))));
    h.ed.select(h.refs().map((r) => r.id));
    expect((await options(h))[0].parts).toEqual([{ file: "3811.dat", color: 2, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] }]);
  });

  it("makes Technic bricks end to end a longer one", async () => {
    const h = await model(at(4, 0, 0, 0, "3700.dat"), at(4, 40, 0, 0, "3700.dat"));
    h.ed.select(h.refs().map((r) => r.id));
    const [best] = await options(h);
    expect(best).toMatchObject({ label: "Technic Brick 1 x 4 with Holes", notes: ["Holes where the parts met"] });
    expect(best.parts).toEqual([{ file: "3701.dat", color: 4, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 20, 0, 0] }]);
  });

  it("says why when it can't", async () => {
    const h = await model(...STACK);
    h.ed.select([h.id(0)]);
    expect(await h.ed.replacementOptions()).toMatch(/two or more/);
    // A round plate isn't one to replace, nor is a plate on its side.
    const g = await model(at(4, 0, 0, 0, "3022.dat"), at(4, 0, 0, 0, "2654.dat"));
    g.ed.select([g.id(0), g.id(1)]);
    expect(await g.ed.replacementOptions()).toMatch(/Plate 2 x 2 Round isn't a plain brick, plate, tile, baseplate or slope/);
    const t = await model(at(4, 0, 0, 0, "3020.dat"), "1 4 0 -8 0 1 0 0 0 0 -1 0 1 0 3020.dat");
    t.ed.select([t.id(0), t.id(1)]);
    expect(await t.ed.replacementOptions()).toMatch(/isn't upright/);
  });
});
