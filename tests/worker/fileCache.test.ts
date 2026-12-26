// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { FileCache, weightOf } from "../../src/worker/fileCache";
import type { LDrawFile } from "../../src/core/ldraw/parse";

/** A parsed file of `n` commands (empty lines: only their number counts). */
const file = (name: string, n: number): LDrawFile => ({
  name,
  description: name,
  kind: "part",
  commands: Array.from({ length: n }, () => ({ t: "winding" as const, ccw: true })),
  refs: [],
  certified: true,
});

describe("the worker's library files (FileCache)", () => {
  it("weighs each file by its commands, and one for the entry", () => {
    const c = new FileCache(1000);
    c.begin();
    c.set("a.dat", file("a.dat", 10));
    c.set("missing.dat", null);
    expect(c.size).toBe(weightOf(file("a.dat", 10)) + weightOf(null));
    expect(c.size).toBe(12);
    c.set("a.dat", file("a.dat", 4)); // (again: weighed as it is now)
    expect(c.size).toBe(6);
    c.end();
  });

  it("past its budget, lets go of the files used longest ago, to three quarters of it, between builds", () => {
    const c = new FileCache(100);
    const gone: string[] = [];
    c.onTrim = (names) => gone.push(...names);
    // Build 1 uses a and b; build 2 uses c and a again; build 3 brings d, and the budget is passed.
    c.begin();
    c.set("a.dat", file("a.dat", 29));
    c.set("b.dat", file("b.dat", 29));
    c.end();
    c.begin();
    c.set("c.dat", file("c.dat", 29));
    c.get("a.dat");
    c.end();
    expect(gone).toEqual([]);
    c.begin();
    c.set("d.dat", file("d.dat", 29));
    expect(c.size).toBe(120);
    // (Not while a build is under way.)
    const other = c.begin();
    expect(other).toBe(4);
    c.end();
    expect(gone).toEqual([]);
    c.end();
    // b went first (build 1), then a or c (build 2), to 60. d stays: build 3 was under way with build 4.
    expect(gone[0]).toBe("b.dat");
    expect(gone).toHaveLength(2);
    expect(c.size).toBe(60);
    expect(c.has("d.dat")).toBe(true);
    expect(c.get(gone[1])).toBeUndefined(); // (to be fetched again)
  });

  it("keeps what the builds just done used, however much it weighs", () => {
    const c = new FileCache(10);
    c.begin();
    c.set("old.dat", file("old.dat", 5));
    c.end();
    c.begin();
    c.begin();
    c.set("a.dat", file("a.dat", 50));
    c.end();
    c.set("b.dat", file("b.dat", 50));
    c.end();
    expect([c.has("old.dat"), c.has("a.dat"), c.has("b.dat")]).toEqual([false, true, true]);
  });

  it("stops letting go at three quarters of its budget", () => {
    const c = new FileCache(100);
    for (const n of ["a", "b", "c", "d", "e"]) {
      c.begin();
      c.set(`${n}.dat`, file(`${n}.dat`, 24));
      c.end();
    }
    // 125 > 100: a, then b go (to 75); c, d and e stay.
    expect(["a", "b", "c", "d", "e"].map((n) => c.has(`${n}.dat`))).toEqual([false, false, true, true, true]);
    expect(c.size).toBe(75);
  });
});
