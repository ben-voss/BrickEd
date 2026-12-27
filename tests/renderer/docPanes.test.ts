// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import {
  canSplit,
  focused,
  moveTab,
  newLayout,
  removeTab,
  resize,
  splitWith,
  sync,
  MIN_SIZE,
  type PaneLayout,
} from "../../src/renderer/docPanes";

/** The layout as rows of tabs, the tab in front of each in brackets and the active pane starred. */
const show = (l: PaneLayout) =>
  l.panes.map((p) => (p.id === l.active ? "*" : "") + p.tabs.map((t) => (t === p.front ? `[${t}]` : t)).join(" "));
const sizes = (l: PaneLayout) => l.panes.map((p) => Math.round(p.size * 100) / 100);

/** A layout with tabs a, b, c open in one pane, c in front. */
function three() {
  const l = newLayout();
  sync(l, ["a"], "a");
  sync(l, ["a", "b"], "b");
  sync(l, ["a", "b", "c"], "c");
  return l;
}

describe("document panes", () => {
  it("opens new tabs at the end of the active pane, in front; the Start page first", () => {
    const l = three();
    expect(show(l)).toEqual(["*a b [c]"]);
    sync(l, ["start", "a", "b", "c"], "start", ["start"]);
    expect(show(l)).toEqual(["*[start] a b c"]);
  });

  it("reorders a tab along its row, counting places as the drop sees them", () => {
    const l = three();
    moveTab(l, "c", l.panes[0].id, 0);
    expect(show(l)).toEqual(["*[c] a b"]);
    // Before b's place (2) with c still in the row: between a and b.
    moveTab(l, "c", l.panes[0].id, 2);
    expect(show(l)).toEqual(["*a [c] b"]);
    moveTab(l, "a", l.panes[0].id, Infinity);
    expect(show(l)).toEqual(["*c b [a]"]);
  });

  it("splits a tab off beside its pane, halving that pane's width, and moves tabs between panes", () => {
    const l = three();
    splitWith(l, "b", l.panes[0].id, "right");
    expect(show(l)).toEqual(["a [c]", "*[b]"]);
    expect(sizes(l)).toEqual([0.5, 0.5]);
    expect(focused(l)).toBe("b");
    // Into the left pane, at its start: the right pane, left empty, goes, its width to its neighbour.
    moveTab(l, "b", l.panes[0].id, 0);
    expect(show(l)).toEqual(["*[b] a c"]);
    expect(sizes(l)).toEqual([1]);
  });

  it("won't split a tab off only to put it back where it was", () => {
    const l = three();
    splitWith(l, "c", l.panes[0].id, "right");
    const [left, right] = l.panes.map((p) => p.id);
    // c alone on the right: beside its own pane, on either side, is where it already is.
    expect(canSplit(l, "c", right, "left")).toBe(false);
    expect(canSplit(l, "c", right, "right")).toBe(false);
    expect(canSplit(l, "c", left, "left")).toBe(true);
    // a shares its pane with b: it can go either side.
    expect(canSplit(l, "a", left, "left")).toBe(true);
  });

  it("brings the next tab in its pane to the front as one closes, and the pane beside once it is empty", () => {
    const l = three();
    splitWith(l, "c", l.panes[0].id, "right");
    focusOn(l, "a");
    expect(removeTab(l, "a")).toBe("b");
    expect(show(l)).toEqual(["*[b]", "[c]"]);
    // b's pane emptied: c's pane takes the width and is active.
    expect(removeTab(l, "b")).toBe("c");
    expect(show(l)).toEqual(["*[c]"]);
    expect(sizes(l)).toEqual([1]);
    // The last tab: one empty pane stays.
    expect(removeTab(l, "c")).toBe(null);
    expect(show(l)).toEqual(["*"]);
  });

  it("closing a tab in a pane behind leaves the window's document as it was", () => {
    const l = three();
    splitWith(l, "c", l.panes[0].id, "right");
    expect(removeTab(l, "b")).toBe("c");
    expect(show(l)).toEqual(["[a]", "*[c]"]);
  });

  it("a tab brought to the front makes its pane the active one", () => {
    const l = three();
    splitWith(l, "c", l.panes[0].id, "right");
    sync(l, ["a", "b", "c"], "a");
    expect(show(l)).toEqual(["*[a] b", "[c]"]);
    // A new tab joins the active pane.
    sync(l, ["a", "b", "c", "d"], "d");
    expect(show(l)).toEqual(["*a b [d]", "[c]"]);
  });

  it("resizes the edge between two panes, each kept at least the smallest width", () => {
    const l = three();
    splitWith(l, "c", l.panes[0].id, "right");
    resize(l, l.panes[0].id, 0.2);
    expect(sizes(l)).toEqual([0.7, 0.3]);
    resize(l, l.panes[0].id, 5);
    expect(sizes(l)).toEqual([1 - MIN_SIZE, MIN_SIZE]);
  });
});

function focusOn(l: PaneLayout, tab: string) {
  sync(
    l,
    l.panes.flatMap((p) => p.tabs),
    tab,
  );
}
