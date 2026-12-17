// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { categoryTree, groupsOf } from "@renderer/partCategories";

const parts = (...ds: string[]) => ds.map((d) => ({ d }));
const many = (n: number, d: (i: number) => string) => Array.from({ length: n }, (_, i) => ({ d: d(i) }));

describe("groupsOf", () => {
  it("leaves small categories whole", () => {
    expect(groupsOf(parts("1 x 2", "1 x 2 with Pin", "1 x 2 with Pattern"))).toBeNull();
  });

  it("splits size-led descriptions into Plain, Modified and Printed", () => {
    const list = [
      ...many(20, (i) => `1 x ${i + 1}`),
      ...many(15, (i) => `1 x ${i} with Hole`),
      ...many(10, (i) => `1 x ${i} with Red Pattern`),
    ];
    const groups = groupsOf(list)!;
    expect(groups.slice(0, 20).every((g) => g === "Plain")).toBe(true);
    expect(groups.slice(20, 35).every((g) => g === "Modified")).toBe(true);
    expect(groups.slice(35).every((g) => g === "Printed")).toBe(true);
  });

  it("groups by a leading word, puts rare words in Other, and ignores a word most parts start with", () => {
    const list = [
      ...many(30, (i) => `Brick 1 x ${i}`), // most of the category: no kind of its own
      ...many(8, (i) => `Round 2 x ${i}`),
      ...many(2, (i) => `Odd ${i}`),
      ...many(5, (i) => `Brick 2 x ${i} with Pattern`),
    ];
    const groups = groupsOf(list)!;
    expect(new Set(groups.slice(0, 30))).toEqual(new Set(["Plain"]));
    expect(new Set(groups.slice(30, 38))).toEqual(new Set(["Round"]));
    expect(new Set(groups.slice(38, 40))).toEqual(new Set(["Other"]));
    expect(new Set(groups.slice(40))).toEqual(new Set(["Printed"]));
  });

  it("doesn't split a category into one group", () => {
    expect(groupsOf(many(50, (i) => `1 x ${i}`))).toBeNull();
  });
});

describe("categoryTree", () => {
  it("lists categories by name, groups in order, and looks up each part's group", () => {
    const brick = [
      ...many(10, (i) => `Round ${i}`),
      ...many(20, (i) => `1 x ${i} with Pattern`),
      ...many(15, (i) => `1 x ${i}`),
      ...many(3, (i) => `Zed ${i}`),
    ];
    const { tree, groupOf } = categoryTree({ Plate: parts("1 x 1"), Brick: brick });
    expect(tree.map((c) => c.name)).toEqual(["Brick", "Plate"]);
    expect(tree[0].groups.map((g) => [g.name, g.value, g.count])).toEqual([
      ["Plain", "Brick/Plain", 15],
      ["Printed", "Brick/Printed", 20],
      ["Round", "Brick/Round", 10],
      ["Other", "Brick/Other", 3],
    ]);
    expect(tree[1]).toEqual({ name: "Plate", value: "Plate", count: 1, groups: [] });
    expect(groupOf.get(brick[0])).toBe("Round");
    expect(groupOf.has(tree[1] as never)).toBe(false);
  });
});
