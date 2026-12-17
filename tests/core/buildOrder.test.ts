// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { addedIn, buildOrder, globalStep, shownAt } from "@core/document/buildOrder";
import { refsOf, findFile } from "@core/document/Document";
import { parseDocument } from "@core/document/io";

const part = (name: string) => `1 4 0 0 0 1 0 0 0 1 0 0 0 1 ${name}`;
// main: step 1 places A and a part; step 2 places B and a second A.
// A: step 1 a part; step 2 places C. B and C: one step each.
const text = [
  "0 FILE main.ldr",
  part("a.ldr"),
  part("3001.dat"),
  "0 STEP",
  part("b.ldr"),
  part("a.ldr"),
  "0 STEP",
  "0 FILE a.ldr",
  part("3002.dat"),
  "0 STEP",
  part("c.ldr"),
  "0 FILE b.ldr",
  part("3003.dat"),
  "0 FILE c.ldr",
  part("3004.dat"),
  "0 FILE unused.ldr",
  part("3005.dat"),
].join("\n");

describe("build order", () => {
  const doc = parseDocument(text, "main.ldr");
  const order = buildOrder(doc);
  const ids = (file: string) => refsOf(findFile(doc, file)!).map((r) => r.id);
  const [mA, mPart, mB, mA2] = ids("main.ldr");
  const [aPart, aC] = ids("a.ldr");
  const [cPart] = ids("c.ldr");

  it("builds each submodel, depth first, before the step that first places it", () => {
    expect(order.steps.map((s) => `${s.file}:${s.step}`)).toEqual(["a.ldr:1", "c.ldr:1", "a.ldr:2", "main.ldr:1", "b.ldr:1", "main.ldr:2"]);
    expect(order.ofFile.get("a.ldr")).toEqual([1, 3]);
    // In dot notation: A under main step 1, C under A's step 2, B under main step 2.
    expect(order.nested).toEqual(["1.1", "1.2.1", "1.2", "1", "2.1", "2"]);
    expect(order.ofFile.has("unused.ldr")).toBe(false);
    expect(globalStep(order, "main.ldr", 2)).toBe(6);
    expect(globalStep(order, "main.ldr", 9)).toBe(6);
    expect(globalStep(order, "unused.ldr", 1)).toBeNull();
  });

  it("finds the copy each submodel is built in", () => {
    expect(order.buildPath.get("main.ldr")).toEqual([]);
    expect(order.buildPath.get("a.ldr")).toEqual([mA]);
    expect(order.buildPath.get("c.ldr")).toEqual([mA, aC]);
    expect(order.buildPath.get("b.ldr")).toEqual([mB]);
  });

  it("draws the first copy while it's built, and later copies whole when placed", () => {
    // Step 1 (A's first): only A's first part, in the copy being built.
    expect(shownAt(order, `${mA}/${aPart}`, 1)).toBe(true);
    expect(shownAt(order, `${mA}/${aC}/${cPart}`, 1)).toBe(false);
    expect(shownAt(order, `${mPart}`, 1)).toBe(false);
    expect(shownAt(order, `${mA2}/${aPart}`, 1)).toBe(false);
    // Step 2 (C): C's part appears, inside A's copy.
    expect(shownAt(order, `${mA}/${aC}/${cPart}`, 2)).toBe(true);
    // Step 6: the second copy of A, whole.
    expect(shownAt(order, `${mA2}/${aC}/${cPart}`, 5)).toBe(false);
    expect(shownAt(order, `${mA2}/${aC}/${cPart}`, 6)).toBe(true);
  });

  it("knows what each step adds: its parts, or a submodel copy as a whole", () => {
    expect(addedIn(order, `${mA}/${aPart}`, 1)).toBe(true);
    expect(addedIn(order, `${mA}/${aPart}`, 2)).toBe(false);
    // Main step 1 places A: all of A counts as added there.
    expect(addedIn(order, `${mA}/${aC}/${cPart}`, 4)).toBe(true);
    expect(addedIn(order, `${mPart}`, 4)).toBe(true);
    expect(addedIn(order, `${mA2}/${aPart}`, 6)).toBe(true);
  });

  it("is one step for a file without steps", () => {
    const o = buildOrder(parseDocument(part("3001.dat"), "x.ldr"));
    expect(o.steps).toEqual([{ file: "x.ldr", step: 1 }]);
  });
});
