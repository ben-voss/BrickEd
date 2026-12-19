// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";
import { Vector3 } from "three";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import type { GizmoHandle } from "@render/TransformGizmo";
import type { LdrawRay, PickHit } from "@render/Viewer";
import { at, ldr, open, type Harness } from "./harness";

const TWO = ldr(at(4, 0, 0, 0, "3001.dat"), at(1, 80, 0, 0, "3001.dat"));
const pos = (m: number[]) => [m[9], m[10], m[11]];

/** The listeners the Editor gives its viewer (what a real viewer calls on pointer events). */
type Listeners = {
  gizmoListener: { start(h: GizmoHandle): void; drag(h: GizmoHandle, value: number): void; end(commit: boolean): void };
  partDragListener: {
    grabs(key: string): boolean;
    start(point: Vector3, ray: LdrawRay, key: string): void;
    drag(ray: LdrawRay, free: boolean): void;
    end(commit: boolean): void;
  };
  onPick(hit: PickHit | null, e: Partial<MouseEvent>): void;
  onContextPick(hit: PickHit | null, e: Partial<MouseEvent>): void;
};
const listeners = (h: Harness) => h.viewer as unknown as Listeners;

/** Studs on top of a brick w x d studs (LDraw's brick origin: the middle of its top). */
function studs(w: number, d: number) {
  const out: number[][] = [];
  for (let i = 0; i < w; i++)
    for (let j = 0; j < d; j++) out.push([1, 0, 0, 0, 1, 0, 0, 0, 1, (i - (w - 1) / 2) * 20, 0, (j - (d - 1) / 2) * 20]);
  return out;
}

const ray = (origin: [number, number, number], direction: [number, number, number]): LdrawRay => ({
  origin: new Vector3(...origin),
  direction: new Vector3(...direction),
});

describe("Editor gizmo drags", () => {
  it("previews a move in whole grid steps, and records it as one undo step when let go", async () => {
    const h = await open(TWO);
    const g = listeners(h).gizmoListener;
    const handle: GizmoHandle = { kind: "move", axis: 0 };
    h.ed.select([h.id(0)]);
    g.start(handle);
    g.drag(handle, 13);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([20, 0, 0]);
    expect(h.ed.history.canUndo).toBe(false); // only previewed
    g.drag(handle, 47);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([40, 0, 0]);
    g.end(true);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Move");
    h.ed.undo();
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([0, 0, 0]);
  });

  it("puts everything back when cancelled (Esc)", async () => {
    const h = await open(TWO);
    const g = listeners(h).gizmoListener;
    const handle: GizmoHandle = { kind: "rotate", axis: 1 };
    h.ed.select([h.id(1)]);
    g.start(handle);
    g.drag(handle, 50); // nearer 90° than 0°
    await h.settle();
    expect(h.refs()[1].m.slice(0, 9)).toEqual([0, 0, 1, 0, 1, 0, -1, 0, 0]);
    g.end(false);
    await h.settle();
    expect(h.ed.text).toBe(TWO);
    expect(h.ed.history.canUndo).toBe(false);
  });

  it("moves a part that is off the grid onto it first", async () => {
    const h = await open(ldr(at(4, 3, 0, 0, "3001.dat")));
    const g = listeners(h).gizmoListener;
    const handle: GizmoHandle = { kind: "move", axis: 0 };
    h.ed.select([h.id(0)]);
    g.start(handle);
    g.drag(handle, 1);
    g.end(true);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([0, 0, 0]);
  });

  it("moves up and down by the vertical step, and a picked pivot with it", async () => {
    const h = await open(TWO);
    const g = listeners(h).gizmoListener;
    const handle: GizmoHandle = { kind: "move", axis: 1 };
    h.ed.select([h.id(0)]);
    h.ed.pivotPoint = new Vector3(0, 0, 0);
    g.start(handle);
    g.drag(handle, -30);
    g.end(true);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([0, -24, 0]);
    expect(h.ed.pivotPoint.toArray()).toEqual([0, -24, 0]);
  });

  it("with collision detection, stays where it last fitted", async () => {
    const h = await open(TWO);
    h.ed.grid = { ...h.ed.grid, collide: true };
    const g = listeners(h).gizmoListener;
    const handle: GizmoHandle = { kind: "move", axis: 0 };
    h.ed.select([h.id(0)]);
    g.start(handle);
    g.drag(handle, -20);
    g.drag(handle, 20); // into the blue brick
    g.end(true);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([-20, 0, 0]);
  });

  it("does nothing with nothing selected", async () => {
    const h = await open(TWO);
    const g = listeners(h).gizmoListener;
    const handle: GizmoHandle = { kind: "move", axis: 0 };
    g.start(handle);
    g.drag(handle, 40);
    g.end(true);
    expect(h.ed.history.canUndo).toBe(false);
  });
});

describe("Editor part drags", () => {
  it("slides the selection on a level plane when seen from above, in grid steps", async () => {
    const h = await open(TWO);
    const d = listeners(h).partDragListener;
    h.ed.select([h.id(0)]);
    expect(d.grabs(String(h.id(0)))).toBe(true);
    expect(d.grabs(String(h.id(1)))).toBe(false);
    d.start(new Vector3(0, 0, 0), ray([0, -100, 0], [0, 1, 0]), String(h.id(0)));
    d.drag(ray([47, -100, 13], [0, 1, 0]), false);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([40, 0, 20]);
    d.end(true);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Move");
  });

  it("slides on an upright plane facing the view when seen from the front", async () => {
    const h = await open(TWO);
    const d = listeners(h).partDragListener;
    h.ed.select([h.id(0)]);
    d.start(new Vector3(0, 0, 0), ray([0, 0, -100], [0, 0, 1]), String(h.id(0)));
    d.drag(ray([25, -30, -100], [0, 0, 1]), false);
    d.end(true);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([20, -24, 0]);
  });

  it("puts the part grabbed onto the studs of the part under the pointer", async () => {
    const h = await open(ldr(at(4, 0, 0, 0, "3001.dat"), at(1, 200, 0, 0, "3001.dat")));
    h.viewer.studs["3001.dat"] = studs(4, 2);
    const d = listeners(h).partDragListener;
    h.ed.select([h.id(0)]);
    d.start(new Vector3(0, 0, 0), ray([0, -100, 0], [0, 1, 0]), String(h.id(0)));
    h.viewer.pickAlongResult = { key: String(h.id(1)), point: new Vector3(200, 0, 0) };
    d.drag(ray([200, -100, 0], [0, 1, 0]), false);
    d.end(true);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([200, -24, 0]);
  });

  it("slides instead of going onto studs while ⌥ is held", async () => {
    const h = await open(ldr(at(4, 0, 0, 0, "3001.dat"), at(1, 200, 0, 0, "3001.dat")));
    h.viewer.studs["3001.dat"] = studs(4, 2);
    const d = listeners(h).partDragListener;
    h.ed.select([h.id(0)]);
    d.start(new Vector3(0, 0, 0), ray([0, -100, 0], [0, 1, 0]), String(h.id(0)));
    h.viewer.pickAlongResult = { key: String(h.id(1)), point: new Vector3(200, 0, 0) };
    d.drag(ray([200, -100, 0], [0, 1, 0]), true);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([200, 0, 0]); // level with where it was, not up on the studs
    d.end(false);
    await h.settle();
    expect(pos(h.refs()[0].m)).toEqual([0, 0, 0]); // cancelled
    expect(h.ed.history.canUndo).toBe(false);
  });

  it("adds a new part onto the studs under the pointer, nearest it", async () => {
    const h = await open(TWO);
    h.viewer.studs["3001.dat"] = studs(4, 2);
    h.viewer.pickResult = { key: String(h.id(1)), point: new Vector3(92, 0, 8) };
    await h.ed.addPartAt("3005.dat", 2, 1, 1);
    expect(h.parts().at(-1)).toBe("2 3005.dat @ 90 -24 10");
  });
});

describe("Editor clicks", () => {
  const SUB = ldr(
    "0 FILE main.ldr",
    at(4, 0, 0, 0, "3001.dat"),
    at(16, 100, 0, 0, "wheel.ldr"),
    "0 NOFILE",
    "0 FILE wheel.ldr",
    at(16, 0, 0, 0, "3005.dat"),
    "0 NOFILE",
  );
  const hit = (key: string): PickHit => ({ key, point: new Vector3() });

  it("selects what is clicked; ⇧ toggles it; a click on nothing selects nothing", async () => {
    const h = await open(SUB);
    const l = listeners(h);
    const [brick, copy] = [h.id(0), h.id(1)];
    l.onPick(hit(String(brick)), { detail: 1 });
    expect([...h.ed.selection]).toEqual([brick]);
    // A part inside the copy selects the copy (the main model is being edited).
    l.onPick(hit(`${copy}/${h.id(0, "wheel.ldr")}`), { detail: 1, shiftKey: true });
    expect([...h.ed.selection]).toEqual([brick, copy]);
    l.onPick(hit(String(brick)), { detail: 1, shiftKey: true });
    expect([...h.ed.selection]).toEqual([copy]);
    l.onPick(null, { detail: 1, shiftKey: true }); // ⇧ on nothing: the selection stays
    expect([...h.ed.selection]).toEqual([copy]);
    l.onPick(null, { detail: 1 });
    expect(h.ed.selection.size).toBe(0);
  });

  it("double-click a submodel to edit it, and outside it to leave", async () => {
    const h = await open(SUB);
    const l = listeners(h);
    const copy = h.id(1);
    const inner = h.id(0, "wheel.ldr");
    l.onPick(hit(`${copy}/${inner}`), { detail: 2 });
    expect(h.ed.context).toEqual([copy]);
    l.onPick(hit(`${copy}/${inner}`), { detail: 1 });
    expect([...h.ed.selection]).toEqual([inner]);
    l.onPick(hit(String(h.id(0))), { detail: 2 });
    expect(h.ed.context).toEqual([]);
    expect([...h.ed.selection]).toEqual([copy]);
  });

  it("a right-click selects what it is on, unless that is selected, then asks for the menu", async () => {
    const h = await open(SUB);
    const l = listeners(h);
    const menus: unknown[] = [];
    h.ed.onContextMenu = (e) => menus.push(e);
    h.ed.select([h.id(0), h.id(1)]);
    l.onContextPick(hit(String(h.id(1))), {});
    expect(h.ed.selection.size).toBe(2);
    h.ed.select([h.id(0)]);
    l.onContextPick(hit(String(h.id(1))), {});
    expect([...h.ed.selection]).toEqual([h.id(1)]);
    l.onContextPick(null, {});
    expect([...h.ed.selection]).toEqual([h.id(1)]);
    expect(menus.length).toBe(3);
  });
});
