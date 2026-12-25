// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { ref, watch, nextTick } from "vue";
import { sameData, stableComputed } from "../../src/renderer/stable";

describe("sameData", () => {
  it("compares plain data all the way down", () => {
    expect(
      sameData(
        { a: [1, { b: "x" }], m: new Map([["k", [2]]]), s: new Set([3]) },
        { a: [1, { b: "x" }], m: new Map([["k", [2]]]), s: new Set([3]) },
      ),
    ).toBe(true);
    expect(sameData([1, 2], [1, 2, 3])).toBe(false);
    expect(sameData({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameData(new Map([["k", 1]]), new Map([["k", 2]]))).toBe(false);
    expect(sameData(NaN, NaN)).toBe(true);
  });

  it("compares objects of other kinds by identity", () => {
    class P {
      constructor(readonly x: number) {}
    }
    const p = new P(1);
    expect(sameData([p], [p])).toBe(true);
    expect(sameData([p], [new P(1)])).toBe(false);
  });
});

describe("stableComputed", () => {
  it("keeps its value, and tells no one, while the data is the same", async () => {
    const rev = ref(0);
    const counts = ref<Record<string, number>>({ a: 1 });
    const c = stableComputed(() => {
      void rev.value;
      return new Map(Object.entries(counts.value));
    });
    let seen = 0;
    watch(c, () => seen++);
    const first = c.value;
    rev.value++;
    await nextTick();
    expect(c.value).toBe(first);
    expect(seen).toBe(0);
    counts.value = { a: 2 };
    await nextTick();
    expect(c.value).not.toBe(first);
    expect(c.value.get("a")).toBe(2);
    expect(seen).toBe(1);
  });
});
