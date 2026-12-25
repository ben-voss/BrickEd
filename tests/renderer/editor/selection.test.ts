// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";
import { Vector3 } from "three";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import { at, ldr, open } from "./harness";

// Red and blue 2 x 4s, a red 2 x 2, a blue 1 x 1.
const MODEL = ldr(at(4, 0, 0, 0, "3001.dat"), at(1, 80, 0, 0, "3001.dat"), at(4, 0, -24, 0, "3003.dat"), at(1, 0, 0, 60, "3005.dat"));

describe("Editor selection", () => {
  it("replaces, adds to, toggles and takes from the selection", async () => {
    const h = await open(MODEL);
    const [a, b, c] = [h.id(0), h.id(1), h.id(2)];
    h.ed.select([a]);
    expect([...h.ed.selection]).toEqual([a]);
    h.ed.select([b], "add");
    expect([...h.ed.selection]).toEqual([a, b]);
    h.ed.select([b, c], "toggle");
    expect([...h.ed.selection]).toEqual([a, c]);
    h.ed.select([a], "remove");
    expect([...h.ed.selection]).toEqual([c]);
    h.ed.select([b]);
    expect([...h.ed.selection]).toEqual([b]);
    h.ed.selectNone();
    expect(h.ed.selection.size).toBe(0);
  });

  it("selects all and inverts, leaving hidden parts out", async () => {
    const h = await open(MODEL);
    h.ed.select([h.id(3)]);
    h.ed.hideSelected();
    expect(h.ed.selectableCount).toBe(3);
    h.ed.selectAll();
    expect([...h.ed.selection]).toEqual([h.id(0), h.id(1), h.id(2)]);
    h.ed.select([h.id(0)]);
    h.ed.invertSelection();
    expect([...h.ed.selection]).toEqual([h.id(1), h.id(2)]);
  });

  it("selects the same colour, part, or both as what is selected", async () => {
    const h = await open(MODEL);
    expect(h.ed.selectSame("colour")).toBe(0); // nothing selected: nothing to match
    h.ed.select([h.id(0)]);
    expect(h.ed.selectSame("colour")).toBe(2);
    expect([...h.ed.selection]).toEqual([h.id(0), h.id(2)]);
    h.ed.select([h.id(0)]);
    expect(h.ed.selectSame("part")).toBe(2);
    expect([...h.ed.selection]).toEqual([h.id(0), h.id(1)]);
    h.ed.select([h.id(0)]);
    expect(h.ed.selectSame("both")).toBe(1);
    // Several selected: any of them matches.
    h.ed.select([h.id(2), h.id(3)]);
    expect(h.ed.selectSame("part")).toBe(2);
  });

  it("selects by colour, and by part and colour", async () => {
    const h = await open(MODEL);
    expect(h.ed.selectColour(1)).toBe(2);
    expect([...h.ed.selection]).toEqual([h.id(1), h.id(3)]);
    expect(h.ed.selectPartAndColour("3001.dat", 4)).toBe(1);
    expect([...h.ed.selection]).toEqual([h.id(0)]);
    expect(h.ed.selectColour(99)).toBe(0);
  });

  it("drops deleted parts from the selection, and keeps them out when undone", async () => {
    const h = await open(MODEL);
    const [a, b] = [h.id(0), h.id(1)];
    h.ed.select([a, b]);
    h.ed.deleteRefs([a]);
    await h.settle();
    expect([...h.ed.selection]).toEqual([b]);
    h.ed.undo();
    await h.settle();
    expect(h.refs().map((r) => r.id)).toContain(a);
    expect([...h.ed.selection]).toEqual([b]);
  });

  it("tells the viewer what is selected, and puts the gizmo on its pivot", async () => {
    const h = await open(MODEL);
    h.ed.select([h.id(1)]);
    expect(h.viewer.selectionKeys).toEqual([String(h.id(1))]);
    // One part: its own origin.
    expect(h.viewer.gizmo!.origin.toArray()).toEqual([80, 0, 0]);
    // Several: the centre of their bounds.
    h.ed.select([h.id(0), h.id(1)]);
    expect(h.viewer.gizmo!.origin.toArray()).toEqual([40, 12, 0]);
    // "origin": the part selected first.
    h.ed.pivotMode = "origin";
    h.ed.select([h.id(1), h.id(0)]);
    expect(h.viewer.gizmo!.origin.toArray()).toEqual([80, 0, 0]);
    // "centre": the centre even for one part.
    h.ed.pivotMode = "centre";
    h.ed.select([h.id(1)]);
    expect(h.viewer.gizmo!.origin.toArray()).toEqual([80, 12, 0]);
    // A picked pivot wins until cleared.
    h.ed.pivotPoint = new Vector3(5, 6, 7);
    h.ed.refreshGizmo();
    expect(h.viewer.gizmo!.origin.toArray()).toEqual([5, 6, 7]);
    h.ed.clearPivot();
    expect(h.viewer.gizmo!.origin.toArray()).toEqual([80, 12, 0]);
    h.ed.selectNone();
    expect(h.viewer.gizmo).toBeNull();
  });

  it("gives the Properties panel what the selection shares", async () => {
    const h = await open(MODEL);
    expect(h.ed.selectionProperties()).toBeNull();
    h.ed.select([h.id(1)]);
    expect(h.ed.selectionProperties()).toEqual({
      count: 1,
      position: [80, 0, 0],
      angles: [0, 0, 0],
      color: 1,
      file: "3001.dat",
      step: 1,
      flex: null,
      point: null,
      movement: null,
      joints: null,
      poses: null,
      motor: null,
      train: null,
    });
    h.ed.select([h.id(0), h.id(2)]);
    expect(h.ed.selectionProperties()).toEqual({
      count: 2,
      position: [0, 0, 0],
      angles: null,
      color: 4,
      file: null,
      step: 1,
      flex: null,
      point: null,
      movement: null,
      joints: null,
      poses: null,
      motor: null,
      train: null,
    });
  });

  it("Esc selects nothing, then leaves the submodel being edited", async () => {
    const h = await open(
      ldr("0 FILE main.ldr", at(16, 100, 0, 0, "wheel.ldr"), "0 NOFILE", "0 FILE wheel.ldr", at(16, 0, 0, 0, "3005.dat"), "0 NOFILE"),
    );
    const copy = h.id(0);
    expect(h.ed.enterSubmodel(copy)).toBe(true);
    h.ed.selectAll();
    h.ed.escape();
    expect(h.ed.selection.size).toBe(0);
    expect(h.ed.context).toEqual([copy]);
    h.ed.escape();
    expect(h.ed.context).toEqual([]);
    expect([...h.ed.selection]).toEqual([copy]); // the submodel just left
  });
});
