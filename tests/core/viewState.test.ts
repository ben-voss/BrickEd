// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument } from "@core/document/io";
import { findFile, refsOf } from "@core/document/Document";
import { fingerprint, idsAt, pathFromPositions, pathToPositions, positionsOf, treeKey } from "@core/document/viewState";

// main: a loose brick, a car, a second car
// car:  a plate, a wheel set
// wheels: two wheels
const TEXT = [
  "0 FILE main.ldr",
  "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
  "1 16 100 0 0 1 0 0 0 1 0 0 0 1 car.ldr",
  "1 16 -100 0 0 1 0 0 0 1 0 0 0 1 car.ldr",
  "0 FILE car.ldr",
  "1 1 0 0 0 1 0 0 0 1 0 0 0 1 3020.dat",
  "1 16 0 20 0 1 0 0 0 1 0 0 0 1 wheels.ldr",
  "0 FILE wheels.ldr",
  "1 0 10 0 0 1 0 0 0 1 0 0 0 1 3641.dat",
  "1 0 -10 0 0 1 0 0 0 1 0 0 0 1 3641.dat",
  "",
].join("\n");

/** The same document loaded twice: the ids differ, the positions don't. */
function twice() {
  const ids = (text: string) => {
    const doc = parseDocument(text, "main.ldr");
    const [brick, car1, car2] = refsOf(doc.files[0]);
    const [plate, wheels] = refsOf(findFile(doc, "car.ldr")!);
    const [w1, w2] = refsOf(findFile(doc, "wheels.ldr")!);
    return { doc, brick, car1, car2, plate, wheels, w1, w2 };
  };
  return [ids(TEXT), ids(TEXT)] as const;
}

describe("view state positions", () => {
  it("names a copy by its position in each file, down through submodels", () => {
    const [a] = twice();
    expect(positionsOf(a.doc, [a.brick.id])).toEqual([0]);
    expect(positionsOf(a.doc, [a.car2.id, a.wheels.id, a.w2.id])).toEqual([2, 1, 1]);
    expect(positionsOf(a.doc, [])).toEqual([]);
  });

  it("finds the same copy again in another load of the file", () => {
    const [a, b] = twice();
    expect(a.w2.id).not.toBe(b.w2.id);
    const at = positionsOf(a.doc, [a.car2.id, a.wheels.id, a.w2.id])!;
    expect(idsAt(b.doc, at)).toEqual([b.car2.id, b.wheels.id, b.w2.id]);
    expect(pathFromPositions(b.doc, pathToPositions(a.doc, `${a.car1.id}/${a.plate.id}`)!)).toBe(`${b.car1.id}/${b.plate.id}`);
  });

  it("gives null for paths that lead nowhere", () => {
    const [a] = twice();
    expect(positionsOf(a.doc, [123456])).toBeNull();
    // Only submodels have copies in them.
    expect(positionsOf(a.doc, [a.brick.id, a.plate.id])).toBeNull();
    expect(idsAt(a.doc, [5])).toBeNull();
    expect(idsAt(a.doc, [0, 0])).toBeNull();
    expect(pathFromPositions(a.doc, "x/1")).toBeNull();
    expect(pathToPositions(a.doc, "")).toBeNull();
  });

  it("converts Model Tree row keys: copies, and step headers in the main model or a copy", () => {
    const [a, b] = twice();
    const row = `/${a.car2.id}/${a.wheels.id}`;
    expect(treeKey(a.doc, row, "positions")).toBe("/2/1");
    expect(treeKey(b.doc, "/2/1", "ids")).toBe(`/${b.car2.id}/${b.wheels.id}`);
    expect(treeKey(a.doc, "#3", "positions")).toBe("#3");
    expect(treeKey(a.doc, `/${a.car1.id}#2`, "positions")).toBe("/1#2");
    expect(treeKey(b.doc, "/1#2", "ids")).toBe(`/${b.car1.id}#2`);
    // The unused submodels' rows have no place in the model.
    expect(treeKey(a.doc, "#unused/car.ldr", "positions")).toBeNull();
    expect(treeKey(a.doc, "/999999", "positions")).toBeNull();
  });

  it("fingerprints a file's text", async () => {
    const f = await fingerprint(TEXT);
    expect(f).toMatch(/^[0-9a-f]{64}$/);
    expect(await fingerprint(TEXT)).toBe(f);
    expect(await fingerprint(TEXT.replace("3001", "3002"))).not.toBe(f);
  });
});
