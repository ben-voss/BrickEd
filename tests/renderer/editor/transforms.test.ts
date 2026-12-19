// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";
import { Vector3 } from "three";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import { GRID_PRESETS, gridPreset, snapSteps } from "@renderer/editor/Editor";
import { at, ldr, open } from "./harness";

const TWO = ldr(at(4, 0, 0, 0, "3001.dat"), at(1, 80, 0, 0, "3001.dat"));
const pos = (m: number[]) => [m[9], m[10], m[11]];
const rot = (m: number[]) => m.slice(0, 9);

describe("Editor transforms", () => {
  it("nudges one grid step along the axis nearest the screen direction (the camera looks along -Z)", async () => {
    const h = await open(TWO);
    h.ed.select([h.id(0)]);
    h.ed.nudge(1, 0); // right
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([20, 0, 0]);
    expect(h.ed.history.undoLabel).toBe("Move");
    h.ed.nudge(0, -1); // screen up: LDraw -Y, a brick's height
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([20, -24, 0]);
    // Untouched: the part not selected.
    expect(pos(h.refs()[1].m)).toEqual([80, 0, 0]);
  });

  it("steps a part lying on its side by its height across, since that is its own up", async () => {
    // Turned 90° about Z: its own Y runs along the model's X.
    const h = await open(ldr("1 4 0 0 0 0 -1 0 1 0 0 0 0 1 3001.dat"));
    h.ed.select([h.id(0)]);
    h.ed.nudge(1, 0);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([24, 0, 0]);
  });

  it("moves straight up and down by the grid's vertical step", async () => {
    const h = await open(TWO);
    h.ed.select([h.id(0)]);
    h.ed.nudgeVertical(1);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([0, -24, 0]);
    h.ed.grid = { ...h.ed.grid, ...GRID_PRESETS.medium };
    h.ed.nudgeVertical(-1);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([0, -16, 0]);
  });

  it("turns one part about its own origin, and several about their centre", async () => {
    const h = await open(TWO);
    h.ed.select([h.id(1)]);
    h.ed.rotate(0, 1, 0);
    await h.settle();
    expect(pos(h.refs()[1].m)).toEqual([80, 0, 0]);
    expect(rot(h.refs()[1].m)).toEqual([0, 0, 1, 0, 1, 0, -1, 0, 0]);
    expect(h.ed.history.undoLabel).toBe("Rotate");
    h.ed.undo();
    await h.settle();
    // Both: about (40, 12, 0), the centre of their bounds.
    h.ed.select([h.id(0), h.id(1)]);
    h.ed.rotate(0, 1, 0);
    await h.settle();
    expect(h.refs().map((r) => pos(r.m))).toEqual([
      [40, 0, 40],
      [40, 0, -40],
    ]);
  });

  it("moves a picked pivot along with the selection", async () => {
    const h = await open(TWO);
    h.ed.select([h.id(0)]);
    h.ed.pivotPoint = new Vector3(10, 0, 0);
    h.ed.nudge(1, 0);
    await h.settle();
    expect(h.ed.pivotPoint.toArray()).toEqual([30, 0, 0]);
    // A turn goes about it.
    h.ed.rotate(0, 1, 0);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([30, 0, 10]);
  });

  it("sets exact positions and angles from the Properties panel", async () => {
    const h = await open(TWO);
    h.ed.select([h.id(0)]);
    h.ed.moveSelectionBy(0, 15);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([15, 0, 0]);
    const version = h.ed.history.version;
    h.ed.moveSelectionBy(1, 0);
    h.ed.moveSelectionBy(1, NaN);
    expect(h.ed.history.version).toBe(version);

    h.ed.setSelectionAngles([0, 90, 0]);
    await h.settle();
    expect(h.ed.selectionProperties()!.angles).toEqual([0, 90, 0]);
    expect(pos(h.refs()[0].m)).toEqual([15, 0, 0]);
    // The same angles again: no edit.
    h.ed.setSelectionAngles([0, 90, 0]);
    expect(h.ed.history.undoLabel).toBe("Rotate");
    const after = h.ed.history.version;
    h.ed.setSelectionAngles([0, 90, 0]);
    expect(h.ed.history.version).toBe(after);

    h.ed.turnSelection(1, -45);
    await h.settle();
    expect(h.ed.selectionProperties()!.angles).toEqual([0, 45, 0]);
    // Whole turns change nothing.
    h.ed.turnSelection(1, 360);
    expect(h.ed.history.version).toBe(after + 1);
  });

  it("sets angles only for one part", async () => {
    const h = await open(TWO);
    h.ed.select([h.id(0), h.id(1)]);
    h.ed.setSelectionAngles([0, 90, 0]);
    expect(h.ed.history.canUndo).toBe(false);
  });

  it("snaps positions to the grid's lattice", async () => {
    const h = await open(ldr(at(4, 13, 5, -7, "3001.dat")));
    h.ed.select([h.id(0)]);
    h.ed.snapToGrid();
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([10, 8, -10]);
    expect(h.ed.history.undoLabel).toBe("Snap to Grid");
  });

  it("with collision detection, refuses a move into another part and says why", async () => {
    const h = await open(TWO); // touching side by side
    h.ed.grid = { ...h.ed.grid, collide: true };
    const blocked: string[] = [];
    h.ed.onBlocked = (m) => blocked.push(m);
    h.ed.select([h.id(0)]);
    h.ed.nudge(1, 0);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([0, 0, 0]);
    expect(blocked).toEqual(["Not moved: it would go into another part. (Collision detection is on, in the grid settings.)"]);
    // Away from it is fine, and so is going up.
    h.ed.nudge(-1, 0);
    h.ed.nudgeVertical(1);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([-20, -24, 0]);
    // Hidden parts don't count.
    h.ed.select([h.id(0)]);
    h.ed.nudgeVertical(-1);
    h.ed.select([h.id(1)]);
    h.ed.hideSelected();
    h.ed.select([h.id(0)]);
    h.ed.nudge(1, 0);
    h.ed.nudge(1, 0);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([20, 0, 0]);
    expect(blocked.length).toBe(1);
  });

  it("names the grid presets, and snaps to the finer lattice parts sit on", () => {
    expect(gridPreset({ ...GRID_PRESETS.medium, snap: true, studs: true, collide: false })).toBe("medium");
    expect(gridPreset({ across: 7, vertical: 8, angle: 45, snap: true, studs: true, collide: false })).toBeNull();
    expect(snapSteps({ ...GRID_PRESETS.large, snap: true, studs: true, collide: false })).toEqual({ across: 10, vertical: 8 });
    expect(snapSteps({ ...GRID_PRESETS.small, snap: true, studs: true, collide: false })).toEqual({ across: 1, vertical: 1 });
    expect(snapSteps({ across: 15, vertical: 12, angle: 15, snap: true, studs: true, collide: false })).toEqual({
      across: 15,
      vertical: 12,
    });
  });
});
