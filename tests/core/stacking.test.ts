// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { stackedOn, studNeighbours, type Stackable, type Vec3 } from "@core/connect/stacking";

/** A made-up 1 x 2 brick at (x, y, z) (its top; 24 high), upright or upside down. */
function brick(id: number, x: number, y: number, z: number, upsideDown = false): Stackable {
  const s = upsideDown ? -1 : 1;
  return {
    id,
    // Studs on its top, pointing up (-Y), or under it pointing down.
    studs: [-10, 10].map((dx) => [1, 0, 0, 0, s, 0, 0, 0, s, x + dx, upsideDown ? y + 24 : y, z]),
    sockets: [-10, 10].map((dx) => [x + dx, upsideDown ? y : y + 24, z] as Vec3),
    up: [0, -s, 0],
  };
}

describe("what is stacked on a part", () => {
  it("what stands on its studs, and on theirs, up the stack; not what it stands on", () => {
    const items = [brick(1, 0, 0, 0), brick(2, 0, -24, 0), brick(3, 20, -48, 0), brick(0, 0, 24, 0)];
    expect([...stackedOn(items, new Set([1]))].sort()).toEqual([2, 3]);
    expect([...stackedOn(items, new Set([3]))]).toEqual([]);
  });

  it("off its studs (half a stud across, or a gap): not stacked", () => {
    expect([...stackedOn([brick(1, 0, 0, 0), brick(2, 5, -24, 0)], new Set([1]))]).toEqual([]);
    expect([...stackedOn([brick(1, 0, 0, 0), brick(2, 0, -30, 0)], new Set([1]))]).toEqual([]);
  });

  it("facing the other way (an upside-down brick's sockets on top of it): not on its studs", () => {
    expect([...stackedOn([brick(1, 0, 0, 0), brick(2, 0, -24, 0, true)], new Set([1]))]).toEqual([]);
  });

  it("what is joined to a part stacked on it comes too (a figure whose legs stand on a plate), and what stands on that", () => {
    const items = [brick(1, 0, 0, 0), brick(2, 0, -24, 0), brick(5, 100, 0, 0), brick(6, 100, -24, 0)];
    const joined = (id: number) => (id === 2 ? [5] : []);
    expect([...stackedOn(items, new Set([1]), joined)].sort()).toEqual([2, 5, 6]);
  });

  it("a part drawn in pieces (a submodel) counts all its pieces' studs", () => {
    const items = [brick(1, 0, 0, 0), { ...brick(1, 200, 0, 0) }, brick(2, 200, -24, 0)];
    expect([...stackedOn(items, new Set([1]))]).toEqual([2]);
  });
});

describe("what holds a part by studs", () => {
  it("either way: what stands on it and what it stands on; not what is off its studs or the wrong way up", () => {
    const items = [brick(1, 0, 0, 0), brick(2, 0, -24, 0), brick(0, 20, 24, 0), brick(3, 5, -48, 0), brick(4, 40, 24, 0, true)];
    const n = studNeighbours(items);
    expect([...n.get(1)!].sort()).toEqual([0, 2]);
    expect([...n.get(0)!]).toEqual([1]);
    expect([...n.get(2)!]).toEqual([1]);
    expect(n.has(3)).toBe(false);
    expect(n.has(4)).toBe(false);
  });
});
