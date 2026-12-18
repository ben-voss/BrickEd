// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { findViewState, putViewState, viewStateKey, type ViewState, type ViewStateEntry } from "@shared/viewState";

const state = (n: number): ViewState => ({
  version: 1,
  hidden: [],
  context: [],
  selection: [n],
  shownStep: null,
  tree: { foldByDefault: true, toggled: [], expanded: [], scrollTop: 0 },
  cameras: {},
});
const entry = (key: string, hash: string, n: number): ViewStateEntry => ({ key, hash, state: state(n) });

describe("kept view states", () => {
  it("are found by file and fingerprint, or by fingerprint alone (a file moved unchanged)", () => {
    const entries = [entry("/a.ldr", "h1", 1), entry("/b.ldr", "h2", 2)];
    expect(findViewState(entries, "/a.ldr", "h1")?.selection).toEqual([1]);
    expect(findViewState(entries, "/moved/b.ldr", "h2")?.selection).toEqual([2]);
  });

  it("aren't given for a file whose text changed", () => {
    expect(findViewState([entry("/a.ldr", "h1", 1)], "/a.ldr", "h-changed")).toBeNull();
  });

  it("replace a file's older state, newest first, keeping only so many", () => {
    let entries: ViewStateEntry[] = [];
    entries = putViewState(entries, entry("/a.ldr", "h1", 1));
    entries = putViewState(entries, entry("/b.ldr", "h2", 2));
    entries = putViewState(entries, entry("/a.ldr", "h3", 3));
    expect(entries.map((e) => e.key)).toEqual(["/a.ldr", "/b.ldr"]);
    expect(findViewState(entries, "/a.ldr", "h1")).toBeNull();
    expect(putViewState(entries, entry("/c.ldr", "h4", 4), 2).map((e) => e.key)).toEqual(["/c.ldr", "/a.ldr"]);
  });

  it("are kept by path, or by name where there is none", () => {
    expect(viewStateKey("/x/car.ldr", "car.ldr")).toBe("/x/car.ldr");
    expect(viewStateKey(null, "car.ldr")).toBe("name:car.ldr");
  });
});
