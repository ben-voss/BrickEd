// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";
import { Vector3 } from "three";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import type { GizmoHandle } from "@render/TransformGizmo";
import { snapSteps } from "@renderer/editor/Editor";
import type { LdrawRay, PickHit } from "@render/Viewer";
import { at, ldr, open, type Harness } from "./harness";
import type { PartRef } from "@core/document/Document";
import { compose } from "@core/ldraw/matrix";

const TWO = ldr(at(4, 0, 0, 0, "3001.dat"), at(1, 80, 0, 0, "3001.dat"));
const pos = (m: number[]) => [m[9], m[10], m[11]];

/** The listeners the Editor gives its viewer (what a real viewer calls on pointer events). */
type Listeners = {
  gizmoListener: { start(h: GizmoHandle): void; drag(h: GizmoHandle, value: number, stack?: boolean): void; end(commit: boolean): void };
  partDragListener: {
    grabs(key: string): boolean;
    start(point: Vector3, ray: LdrawRay, key: string): void;
    drag(ray: LdrawRay, free: boolean, stack?: boolean): void;
    end(commit: boolean): void;
  };
  pathHandleListener: {
    pick(index: number): void;
    start(index: number, ray: LdrawRay): void;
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

describe("Editor part drags with what is stacked on them", () => {
  /** A brick, a brick on its studs, one on that one's (a stud along), and one beside them. */
  const STACK = ldr(at(4, 0, 0, 0, "3001.dat"), at(1, 0, -24, 0, "3001.dat"), at(2, 20, -48, 0, "3001.dat"), at(14, 200, 0, 0, "3001.dat"));

  it("without ⇧, only the selection moves; with it, what stands on it and on that comes too; let go of ⇧, it stays behind", async () => {
    const h = await open(STACK);
    h.viewer.studs["3001.dat"] = studs(4, 2);
    const d = listeners(h).partDragListener;
    h.ed.select([h.id(0)]);
    d.start(new Vector3(0, 0, 0), ray([0, -100, 0], [0, 1, 0]), String(h.id(0)));
    d.drag(ray([0, -100, 40], [0, 1, 0]), false);
    await h.settle();
    expect(h.refs().map((r) => pos(r.m))).toEqual([
      [0, 0, 40],
      [0, -24, 0],
      [20, -48, 0],
      [200, 0, 0],
    ]);
    // ⇧ down (the pointer where it was).
    d.drag(ray([0, -100, 40], [0, 1, 0]), false, true);
    await h.settle();
    expect(h.refs().map((r) => pos(r.m))).toEqual([
      [0, 0, 40],
      [0, -24, 40],
      [20, -48, 40],
      [200, 0, 0],
    ]);
    d.drag(ray([0, -100, 60], [0, 1, 0]), false, false);
    await h.settle();
    expect(h.refs().map((r) => pos(r.m))).toEqual([
      [0, 0, 60],
      [0, -24, 0],
      [20, -48, 0],
      [200, 0, 0],
    ]);
    d.drag(ray([0, -100, 60], [0, 1, 0]), false, true);
    d.end(true);
    await h.settle();
    expect(h.refs().map((r) => pos(r.m))).toEqual([
      [0, 0, 60],
      [0, -24, 60],
      [20, -48, 60],
      [200, 0, 0],
    ]);
    expect(h.ed.history.undoLabel).toBe("Move");
    h.ed.undo();
    await h.settle();
    expect(h.ed.text).toBe(STACK);
  });

  it("the gizmo too: turned with ⇧, what stands on it turns with it about the same pivot; let go of ⇧, it stays", async () => {
    const h = await open(STACK);
    h.viewer.studs["3001.dat"] = studs(4, 2);
    const g = listeners(h).gizmoListener;
    const turn: GizmoHandle = { kind: "rotate", axis: 1 };
    h.ed.select([h.id(0)]);
    g.start(turn);
    g.drag(turn, 90, true);
    await h.settle();
    // A quarter turn about the vertical through the bottom brick's middle (0, 0, 0): x, z → -z... as R_y(90).
    const R = [0, 0, 1, 0, 1, 0, -1, 0, 0];
    expect(h.refs()[0].m.slice(0, 9)).toEqual(R);
    expect(h.refs()[1].m.slice(0, 9)).toEqual(R);
    expect(pos(h.refs()[2].m)).toEqual([0, -48, -20]);
    expect(h.refs()[3].m.slice(0, 9)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    g.drag(turn, 90, false);
    await h.settle();
    expect(h.refs()[1].m.slice(0, 9)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(pos(h.refs()[2].m)).toEqual([20, -48, 0]);
    expect(h.refs()[0].m.slice(0, 9)).toEqual(R);
    g.drag(turn, 90, true);
    g.end(true);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Rotate");
    h.ed.undo();
    await h.settle();
    expect(h.ed.text).toBe(STACK);
  });

  it("keys and the toolbar: a turn or a raise with ⇧ takes the stack; with ⌥, a degree or an LDU", async () => {
    const h = await open(STACK);
    h.viewer.studs["3001.dat"] = studs(4, 2);
    h.ed.select([h.id(0)]);
    h.ed.rotate(0, 1, 0, { stack: true });
    await h.settle();
    expect(pos(h.refs()[2].m)).toEqual([0, -48, -20]);
    expect(h.ed.history.undoLabel).toBe("Rotate");
    h.ed.undo();
    await h.settle();
    h.ed.rotate(0, 1, 0);
    await h.settle();
    expect(pos(h.refs()[2].m)).toEqual([20, -48, 0]);
    h.ed.undo();
    await h.settle();
    h.ed.nudgeVertical(1, { stack: true, fine: true });
    await h.settle();
    expect(h.refs().map((r) => pos(r.m)[1])).toEqual([-1, -25, -49, 0]);
    h.ed.undo();
    await h.settle();
    h.ed.rotate(0, 1, 0, { fine: true });
    await h.settle();
    expect(h.refs()[0].m[2]).toBeCloseTo(Math.sin(Math.PI / 180), 9);
  });

  it("Select Connected adds what is stacked on the selection (not what it stands on)", async () => {
    const h = await open(STACK);
    h.viewer.studs["3001.dat"] = studs(4, 2);
    h.ed.select([h.id(1)]);
    h.ed.selectConnected();
    expect([...h.ed.selection].sort()).toEqual([h.id(1), h.id(2)].sort());
  });

  it("what it stands on stays, with ⇧ too", async () => {
    const h = await open(STACK);
    h.viewer.studs["3001.dat"] = studs(4, 2);
    const d = listeners(h).partDragListener;
    h.ed.select([h.id(1)]);
    d.start(new Vector3(0, -24, 0), ray([0, -100, 0], [0, 1, 0]), String(h.id(1)));
    d.drag(ray([0, -100, 40], [0, 1, 0]), false, true);
    d.end(true);
    await h.settle();
    expect(h.refs().map((r) => pos(r.m))).toEqual([
      [0, 0, 0],
      [0, -24, 40],
      [20, -48, 40],
      [200, 0, 0],
    ]);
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

describe("Editor path handles", () => {
  /** A brick at x 200 and a new pneumatic tube 5L (from -50 to 50 along X), selected. */
  async function withTube() {
    const h = await open(ldr(at(1, 200, 0, 0, "3001.dat")));
    h.viewer.studs["3001.dat"] = studs(4, 2);
    h.viewer.descriptions["14653-f1.dat"] = "Technic Pneumatic Tube  5L";
    h.viewer.pickResult = null;
    h.viewer.planePoint = new Vector3(0, 0, 0);
    await h.ed.addPartAt("14653-f1.dat", 4, 1, 1);
    await h.settle();
    const tube = h.refs().at(-1)!;
    h.ed.select([tube.id]);
    const path = () => {
      const f = h.ed.doc.files.find((x) => x.name === "14653-f1-flex-1.ldr")!;
      return f.lines.flatMap((l) => (l.kind === "raw" && l.text.includes("PATH_POINT") ? [l.text.match(/posOri=([^\]]*)/)![1]] : []));
    };
    const twistLine = () =>
      h.ed.doc.files
        .find((x) => x.name === "14653-f1-flex-1.ldr")!
        .lines.flatMap((l) => (l.kind === "raw" && l.text.includes("TWIST") ? [l.text.trim()] : []))[0];
    return { h, tube, path, twistLine, drag: listeners(h).pathHandleListener };
  }

  it("shows a handle at each end of the selected tube", async () => {
    const { h, tube } = await withTube();
    const shown = h.viewer.pathHandles.points!.map((p) => p.toArray().map((v) => Math.round(v - 0)));
    expect(shown).toEqual([
      [tube.m[9] - 50, tube.m[10], tube.m[11]],
      [tube.m[9] + 50, tube.m[10], tube.m[11]],
    ]);
    h.ed.select([]);
    expect(h.viewer.pathHandles.points).toBeNull();
  });

  it("drags an end onto the stud under the pointer, coming out along it, as one undo step", async () => {
    const { h, tube, path, twistLine, drag } = await withTube();
    const before = path();
    drag.start(1, ray([0, -100, 0], [0, 1, 0]));
    // Over the brick, nearest its stud at (210, 0, 10) (the second row, second from the left... of 4 x 2).
    h.viewer.pickAlongResult = { key: String(h.refs()[0].id), point: new Vector3(212, 0, 8) };
    drag.drag(ray([212, -100, 8], [0, 1, 0]), false);
    drag.end(true);
    await h.settle();
    const [x, y, z] = [210 - tube.m[9], 0 - tube.m[10], 10 - tube.m[11]];
    // At the stud, arriving down into it: its -Y (the way the path goes) is +Y. Its roll (a stud is round) is
    // the twist's: still none.
    const end = path().at(-1)!.split(" ").map(Number);
    expect(end.slice(0, 3)).toEqual([x, y, z].map((v) => v + 0));
    expect([end[4], end[7], end[10]].map((v) => v + 0)).toEqual([0, -1, 0]);
    expect(twistLine()).toBe("0 !BRICKED TWIST [deg=0]");
    expect(path()[0]).toBe(before[0]);
    expect(h.ed.history.undoLabel).toBe("Move Point");
    // Far off (260 across), so it droops to it rather than arching: points between, lower (+Y) than both ends.
    const ys = path().map((p) => Number(p.split(" ")[1]));
    expect(ys.length).toBeGreaterThan(2);
    expect(Math.max(...ys.slice(1, -1))).toBeGreaterThan(Math.max(ys[0], ys.at(-1)!));
    // Tubing: a little longer than the distance between its ends (10%, or 40 LDU); more if it rests on the brick's edge.
    const chord = Math.hypot(x + 50, y, z);
    expect(h.ed.selectionProperties()!.flex!.length).toBeGreaterThan(Math.max(chord * 1.1, chord + 40) - 0.5);
    expect(h.ed.pathPoint?.index).toBe(ys.length - 1); // its far end still picked
    h.ed.undo();
    await h.settle();
    expect(path()).toEqual(before);
  });

  it("puts a tube's end onto a nozzle under the pointer (pointing out of it), not into a pin hole", async () => {
    const { h, tube, path, drag } = await withTube();
    // On the brick: a nozzle at (230, -10, 0) pointing +X, and a pin hole's opening at (190, -10, 0) pointing -X.
    h.viewer.ports["3001.dat"] = [
      { kind: "nozzle", m: [0, -1, 0, 1, 0, 0, 0, 0, 1, 30, -10, 0] },
      { kind: "pinHole", m: [0, 1, 0, -1, 0, 0, 0, 0, 1, -10, -10, 0] },
    ];
    const brick = String(h.refs()[0].id);
    drag.start(1, ray([0, -100, 0], [0, 1, 0]));
    h.viewer.pickAlongResult = { key: brick, point: new Vector3(228, -10, 2) };
    drag.drag(ray([228, -100, 2], [0, 1, 0]), false);
    drag.end(true);
    await h.settle();
    const end = path().at(-1)!.split(" ").map(Number);
    expect(end.slice(0, 3)).toEqual([230 - tube.m[9], -10 - tube.m[10], 0 - tube.m[11]].map((v) => v + 0));
    // Arriving onto it: the way the path goes there (its -Y) is into the nozzle, -X.
    expect([end[4], end[7], end[10]].map((v) => v + 0)).toEqual([1, 0, 0]);

    // By the pin hole: a tube doesn't go in, so the start stays where it slides to.
    drag.start(0, ray([0, -100, 0], [0, 1, 0]));
    h.viewer.pickAlongResult = { key: brick, point: new Vector3(192, -10, 2) };
    drag.drag(ray([192, -100, 2], [0, 1, 0]), false);
    drag.end(true);
    await h.settle();
    const start = path()[0].split(" ").map(Number);
    expect(start.slice(0, 3)).not.toEqual([190 - tube.m[9], -10 - tube.m[10], 0 - tube.m[11]].map((v) => v + 0));
  });

  it("puts a Flex-System hose's end into a pin hole", async () => {
    const h = await open(ldr(at(1, 200, 0, 0, "3001.dat")));
    h.viewer.descriptions["76250.dat"] = "Technic Flex-System Hose  4L (80LDU)";
    h.viewer.ports["3001.dat"] = [{ kind: "pinHole", m: [0, 1, 0, -1, 0, 0, 0, 0, 1, -10, -10, 0] }];
    h.viewer.pickResult = null;
    await h.ed.addPartAt("76250.dat", 0, 1, 1);
    await h.settle();
    h.ed.select([h.refs().at(-1)!.id]);
    const hose = h.refs().at(-1)!;
    const file = () => h.ed.doc.files.find((x) => x.name === "76250-flex-1.ldr")!;
    const drag = listeners(h).pathHandleListener;
    drag.start(1, ray([0, -100, 0], [0, 1, 0]));
    h.viewer.pickAlongResult = { key: String(h.refs()[0].id), point: new Vector3(192, -10, 2) };
    drag.drag(ray([192, -100, 2], [0, 1, 0]), false);
    drag.end(true);
    await h.settle();
    const end = file()
      .lines.flatMap((l) => (l.kind === "raw" && l.text.includes("PATH_POINT") ? [l.text.match(/posOri=([^\]]*)/)![1]] : []))
      .at(-1)!
      .split(" ")
      .map(Number);
    expect(end.slice(0, 3)).toEqual([190 - hose.m[9], -10 - hose.m[10], 0 - hose.m[11]].map((v) => v + 0));
    expect([end[4], end[7], end[10]].map((v) => v + 0)).toEqual([-1, 0, 0]); // into the hole, +X
  });

  /**
   * A cable (as Stage 7's, built here, not the library's): an end piece at
   * each end, the cable between one long stretched piece along Z, `half` LDU
   * either side of the middle; dropped beside a brick with a stud and a pin
   * hole.
   */
  async function withCable(name: string, description: string, end: string, middle: string, upright = false, own?: string) {
    const h = await open(ldr(at(1, 200, 0, 0, "3001.dat")));
    h.viewer.studs["3001.dat"] = studs(4, 2);
    h.viewer.ports["3001.dat"] = [{ kind: "pinHole", m: [0, 1, 0, -1, 0, 0, 0, 0, 1, -10, -10, 0] }];
    h.viewer.descriptions[name] = description;
    const half = 60;
    const text = [
      `0 ${description}`,
      // (`upright`: its end pieces' Y across the cable, as a minifig chain's rings.)
      upright ? `1 16 0 0 ${half} -1 0 0 0 1 0 0 0 -1 ${end}` : `1 16 0 0 ${half} 1 0 0 0 0 1 0 -1 0 ${end}`,
      `1 16 0 0 ${half - 10} 1 0 0 0 0 1 0 ${-(2 * half - 20)} 0 ${middle}`,
      upright ? `1 16 0 0 ${-half} 1 0 0 0 1 0 0 0 1 ${end}` : `1 16 0 0 ${-half} 1 0 0 0 0 -1 0 1 0 ${end}`,
    ].join("\n");
    h.ed.partTexts = async (names) => new Map(names.map((n) => [n, n === name ? (own ?? text) : null]));
    h.viewer.pickResult = null;
    h.viewer.planePoint = new Vector3(0, 0, 0);
    await h.ed.addPartAt(name, 0, 1, 1);
    await h.settle();
    const cable = h.refs().at(-1)!;
    h.ed.select([cable.id]);
    const file = () => h.ed.doc.files.find((x) => x.name === `${name.replace(/\.dat$/, "")}-flex-1.ldr`)!;
    const attached = () => file().lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_ATTACH")).length;
    const last = () =>
      file()
        .lines.flatMap((l) => (l.kind === "raw" && l.text.includes("PATH_POINT") ? [l.text.match(/posOri=([^\]]*)/)![1]] : []))
        .at(-1)!
        .split(" ")
        .map(Number);
    const drag = listeners(h).pathHandleListener;
    // Its far end dragged over the brick, near `point` (the pin hole is at (190, -10, 0); a stud out of its reach at (230, 0, 10)).
    const over = async (point: [number, number, number]) => {
      const index = (file().lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_POINT")).length - 1) as number;
      drag.start(index, ray([0, -100, 0], [0, 1, 0]));
      h.viewer.pickAlongResult = { key: String(h.refs()[0].id), point: new Vector3(...point) };
      drag.drag(ray([point[0], -100, point[2]], [0, 1, 0]), false);
      drag.end(true);
      await h.settle();
    };
    return { h, cable, file, attached, last, over };
  }

  it("puts a thick fibre optics cable's end (a light pipe) into a pin hole, not onto a stud", async () => {
    const { h, cable, attached, last, over } = await withCable(
      "fibre.dat",
      "Electric Technic Fiber Optics Cable Thick 6L",
      "40002k01.dat",
      "40002k02.dat",
    );
    expect(h.ed.selectionProperties()!.flex!.kind.family).toBe("links:40002k02.dat");
    await over([232, 0, 8]);
    expect(attached()).toBe(0);
    await over([192, -10, 2]);
    expect(attached()).toBe(1);
    const end = last();
    expect(end.slice(0, 3)).toEqual([190 - cable.m[9], -10 - cable.m[10], 0 - cable.m[11]].map((v) => v + 0));
    expect([end[4], end[7], end[10]].map((v) => v + 0)).toEqual([-1, 0, 0]); // into the hole, +X
  });

  it("puts a Circuit Cubes cable's end (a clip) onto neither a stud nor a pin hole", async () => {
    const { h, attached, over } = await withCable("cubes.dat", "| Circuit Cubes Cable 6L", "t1059k01.dat", "t1059k02.dat");
    expect(h.ed.selectionProperties()!.flex!.kind.family).toBe("links:t1059k02.dat");
    await over([232, 0, 8]);
    await over([192, -10, 2]);
    expect(attached()).toBe(0);
  });

  it("puts the wavy cable's bar end through a hole a bar fits, centred in it, from its own side; not into a pin hole", async () => {
    const { h, cable, attached, last, over } = await withCable(
      "wavy.dat",
      "Cable 8L Curved Flexible with Bars",
      "6955k01.dat",
      "6955k02.dat",
    );
    expect(h.ed.selectionProperties()!.flex!.kind.family).toBe("links:6955k02.dat");
    await over([192, -10, 2]);
    expect(attached()).toBe(0);
    // A bar's hole along X at (230, -10, 0), its -Y pointing +X: away from the cable, so it comes in from the other side.
    h.viewer.ports["3001.dat"] = [{ kind: "barHole", m: [0, -1, 0, 1, 0, 0, 0, 0, 1, 30, -10, 0] }];
    await over([228, -10, 2]);
    expect(attached()).toBe(1);
    const end = last();
    const at = [end[0] + cable.m[9], end[1] + cable.m[10], end[2] + cable.m[11]].map((v) => Math.round(v * 1000) / 1000 + 0);
    // On the hole's line, on the cable's side of its middle (half its end piece's reach out), going in: +X.
    expect(at.slice(1)).toEqual([-10, 0]);
    expect(at[0]).toBeLessThan(230);
    expect([end[4], end[7], end[10]].map((v) => v + 0)).toEqual([-1, 0, 0]);
  });

  it("puts a ribbed hose's end over an axle's tip", async () => {
    const { h, cable, attached, last, over } = await withCable("ribbed.dat", "Technic Ribbed Hose  4L", "71944k01.dat", "71944k02.dat");
    expect(h.ed.selectionProperties()!.flex!.kind.family).toBe("links:71944k02.dat");
    // An axle's tip at (230, -10, 0), pointing out +X.
    h.viewer.ports["3001.dat"] = [{ kind: "axle", m: [0, -1, 0, 1, 0, 0, 0, 0, 1, 30, -10, 0] }];
    await over([228, -10, 2]);
    expect(attached()).toBe(1);
    const end = last();
    expect(end.slice(0, 3)).toEqual([230 - cable.m[9], -10 - cable.m[10], 0 - cable.m[11]].map((v) => v + 0));
    expect([end[4], end[7], end[10]].map((v) => v + 0)).toEqual([1, 0, 0]); // onto it, -X
  });

  it("puts a tube's end over a bar's tip, not round the bar", async () => {
    const { h, tube, path, drag } = await withTube();
    // A bar along X at y -10, from x 190 to 230: points along it, and its tip (where a tube stops) at 224, pointing out +X.
    h.viewer.ports["3001.dat"] = [
      ...Array.from({ length: 21 }, (_, i) => ({ kind: "bar" as const, m: [0, 1, 0, -1, 0, 0, 0, 0, 1, -10 + 2 * i, -10, 0] })),
      { kind: "barEnd", m: [0, -1, 0, 1, 0, 0, 0, 0, 1, 24, -10, 0] },
    ];
    drag.start(1, ray([0, -100, 0], [0, 1, 0]));
    h.viewer.pickAlongResult = { key: String(h.refs()[0].id), point: new Vector3(226, -10, 2) };
    drag.drag(ray([226, -100, 2], [0, 1, 0]), false);
    drag.end(true);
    await h.settle();
    const end = path().at(-1)!.split(" ").map(Number);
    expect(end.slice(0, 3)).toEqual([224 - tube.m[9], -10 - tube.m[10], 0 - tube.m[11]].map((v) => v + 0));
    expect([end[4], end[7], end[10]].map((v) => v + 0)).toEqual([1, 0, 0]);
  });

  it("puts a minifig chain's end ring over a stud, as a round plate's underside goes: its hole on it", async () => {
    const { h, cable, file, attached, over } = await withCable("chain.dat", "Minifig Chain  6L", "30104k01.dat", "30104k02.dat", true);
    // The ring's hole: at (0, 2, 0) in it, along its Y; its underside at y 8 (the part's box).
    h.viewer.ports["30104k01.dat"] = [{ kind: "barHole", m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0] }];
    // The brick's stud at (230, 0, 10).
    await over([232, 0, 8]);
    expect(attached()).toBe(1);
    expect(file().lines.find((l) => l.kind === "raw" && l.text.includes("PATH_ATTACH"))).toMatchObject({
      text: expect.stringMatching(/^0 !BRICKED PATH_ATTACH \[end=end\] \[part=3001\.dat\]/),
    });
    // The ring at the far end: its hole's axis on the stud's, its underside on the stud's base (y 0), lying flat.
    const rings = file().lines.filter((l): l is PartRef => l.kind === "ref" && l.file === "30104k01.dat");
    const ring = compose(cable.m, rings.at(-1)!.m);
    expect([ring[9], ring[10] + 8 * ring[4], ring[11]].map((v) => Math.round(v * 100) / 100 + 0)).toEqual([230, 0, 10]);
    expect(Math.abs(ring[4])).toBeCloseTo(1, 6);
  });

  it("puts a minifig chain's end ring round a bar (its hole on it, along it), not into a pin hole", async () => {
    const { h, cable, file, attached, over } = await withCable("chain.dat", "Minifig Chain  6L", "30104k01.dat", "30104k02.dat", true);
    expect(h.ed.selectionProperties()!.flex!.kind.family).toBe("links:30104k02.dat");
    // The ring's hole: at (0, 2, 0) in it, along its Y.
    h.viewer.ports["30104k01.dat"] = [{ kind: "barHole", m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0] }];
    // (No studs on the brick, here: the ring would go over one near the pin hole.)
    h.viewer.studs["3001.dat"] = [];
    await over([192, -10, 2]);
    expect(attached()).toBe(0);
    // A bar along X above the brick, at y -30, from x 180 to 220.
    h.viewer.ports["3001.dat"] = Array.from({ length: 21 }, (_, i) => ({
      kind: "bar" as const,
      m: [0, 1, 0, -1, 0, 0, 0, 0, 1, -20 + 2 * i, -30, 0],
    }));
    await over([204.4, -30, 1]);
    expect(attached()).toBe(1);
    // The ring at the far end (its last line): its hole's middle on the bar where the pointer was, its Y along it.
    const rings = file().lines.filter((l): l is PartRef => l.kind === "ref" && l.file === "30104k01.dat");
    const ring = compose(cable.m, rings.at(-1)!.m);
    const hole = [0, 1, 2].map((i) => Math.round((ring[9 + i] + 2 * ring[1 + 3 * i]) * 100) / 100 + 0);
    expect(hole).toEqual([204, -30, 0]);
    expect(Math.abs(ring[1])).toBeCloseTo(1, 6);
  });

  it("keeps a hanging chain's end ring round the bar it was put on when let go (its end's roll kept)", async () => {
    // A 6L chain as the library's are: its links turning in turn, evenly spaced, an end ring at each end, upright.
    const chain = [
      "0 Minifig Chain  6L",
      "1 16 0 0 115.505 -1 0 0 0 1 0 0 0 -1 30104k01.dat",
      ...Array.from(
        { length: 6 },
        (_, k) => `1 16 0 1.5 ${(96.345 - 13.633 * k).toFixed(3)} ${k % 2 ? "-1 0 0 0 0 1 0 1 0" : "0 0 1 1 0 0 0 1 0"} 30104k02.dat`,
      ),
      "1 16 0 0 0 1 0 0 0 1 0 0 0 1 30104k01.dat",
    ].join("\n");
    const { h, cable, file } = await withCable("chain.dat", "Minifig Chain  6L", "30104k01.dat", "30104k02.dat", true, chain);
    expect(file().lines.some((l) => l.kind === "raw" && l.text.startsWith("0 !BRICKED LINK_TURNS"))).toBe(true);
    h.viewer.ports["30104k01.dat"] = [{ kind: "barHole", m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0] }];
    // A bar along X near it, at y -30, z 30 (on the brick, as far as the pointer goes), from x 0 to 40: the chain hangs from it.
    h.viewer.ports["3001.dat"] = Array.from({ length: 21 }, (_, i) => ({
      kind: "bar" as const,
      m: [0, 1, 0, -1, 0, 0, 0, 0, 1, -200 + 2 * i, -30, 30],
    }));
    const ringAt = () => {
      const rings = file().lines.filter((l): l is PartRef => l.kind === "ref" && l.file === "30104k01.dat");
      const g = compose(cable.m, rings.at(-1)!.m);
      return { hole: [0, 1, 2].map((q) => Math.round((g[9 + q] + 2 * g[1 + 3 * q]) * 100) / 100 + 0), along: Math.abs(g[1]) };
    };
    const drag = listeners(h).pathHandleListener;
    drag.start(pointsOf(file()).length - 1, ray([0, -100, 0], [0, 1, 0]));
    h.viewer.pickAlongResult = { key: String(h.refs()[0].id), point: new Vector3(20.4, -30, 31) };
    drag.drag(ray([20.4, -100, 31], [0, 1, 0]), false);
    expect(pointsOf(file()).length).toBeGreaterThan(2); // hanging
    expect(ringAt().hole).toEqual([20, -30, 30]);
    drag.end(true);
    await h.settle();
    expect(ringAt().hole).toEqual([20, -30, 30]);
    expect(ringAt().along).toBeCloseTo(1, 6);
  });

  /** The points' posOri, as numbers, and the attachment lines, of a path file. */
  const pointsOf = (f: { lines: { kind: string; text?: string }[] }) =>
    f.lines.flatMap((l) =>
      l.kind === "raw" && l.text!.includes("PATH_POINT")
        ? [
            l
              .text!.match(/posOri=([^\]]*)/)![1]
              .split(" ")
              .map(Number),
          ]
        : [],
    );
  const attachLinesOf = (f: { lines: { kind: string; text?: string }[] }) =>
    f.lines.flatMap((l) => (l.kind === "raw" && l.text!.includes("PATH_ATTACH") ? [l.text!] : []));

  it("puts a belt's pulley in the groove of a pulley on an axle: at its middle, round its bottom as far out again as the belt is thick", async () => {
    // A half bush at (200, 0, 0), its axle along Z: flanges 9 out, a groove 6.75 out at its middle (z 0); its axle hole at z -5.
    const h = await open(ldr(at(4, 200, 0, 0, "32123a.dat")));
    const outline: [number, number][] = [
      [-5, 9],
      [-2.5, 9],
      [-1.5, 7.5],
      [0, 6.75],
      [1.5, 7.5],
      [2.5, 9],
      [5, 9],
    ];
    h.viewer.positions["32123a.dat"] = outline.flatMap(([z, r]) =>
      Array.from({ length: 16 }, (_, k) => [r * Math.cos((k * Math.PI) / 8), r * Math.sin((k * Math.PI) / 8), z]).flat(),
    );
    // Its axle hole's two ends, facing opposite ways.
    h.viewer.ports["32123a.dat"] = [
      { kind: "axleHole", m: [1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 0, -5] },
      { kind: "axleHole", m: [1, 0, 0, 0, 0, -1, 0, 1, 0, 0, 0, 5] },
    ];
    h.viewer.descriptions["85545.dat"] = "Rubber Belt Round 26 /  1.6";
    h.viewer.pickResult = null;
    h.viewer.planePoint = new Vector3(0, 0, 0);
    await h.ed.addPartAt("85545.dat", 4, 1, 1);
    await h.settle();
    const belt = h.refs().at(-1)!;
    h.ed.select([belt.id]);
    const file = () => h.ed.doc.files.find((x) => x.name === "85545-flex-1.ldr")!;
    // A second pulley, on the belt.
    const first = pointsOf(file())[0];
    expect(h.ed.addPathPoint(new Vector3(belt.m[9] + first[0] + 20, belt.m[10] + first[1], belt.m[11] + first[2]))).toBe(true);
    await h.settle();
    expect(pointsOf(file())).toHaveLength(2);
    const index = h.viewer.pathHandles.selected!;

    // Dragged over the bush, by either end of its axle hole: onto the axle, in the groove.
    const drag = listeners(h).pathHandleListener;
    const other = pointsOf(file())[1 - index];
    for (const z of [-4, 4]) {
      drag.start(index, ray([0, -100, 0], [0, 1, 0]));
      h.viewer.pickAlongResult = { key: String(h.refs()[0].id), point: new Vector3(201, 0, z) };
      drag.drag(ray([201, -100, z], [0, 1, 0]), false);
      drag.end(true);
      await h.settle();
      const p = pointsOf(file())[index];
      expect(p.slice(0, 3)).toEqual([200 - belt.m[9], 0 - belt.m[10], 0 - belt.m[11]].map((v) => v + 0));
      // Round the axle: its circle's normal (its Z, as its XY plane goes round) along the axle (Z), the
      // way the belt's other pulley's is (both going round clockwise): the belt not crossed between them.
      expect(Math.abs(p[11])).toBeCloseTo(1, 6);
      expect(Math.sign(p[11])).toBe(Math.sign(other[11]));
      if (z < 0) {
        h.ed.undo();
        await h.settle();
      }
    }
    // Its radius: the groove's bottom (6.75) and half the belt's thickness (1.6 mm: 4 LDU), 8.75 LDU (3.5 mm).
    const line = file().lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_POINT"))[index];
    expect(line.kind === "raw" && line.text).toMatch(/\[cirR=3\.5mm\]/);
    expect(attachLinesOf(file())).toEqual([
      expect.stringMatching(new RegExp(`^0 !BRICKED PATH_ATTACH \\[point=${index}\\] \\[part=32123a\\.dat\\] \\[at=0 0 0 `)),
    ]);

    // The bush moved: the belt's pulley goes with it, still in its groove.
    h.ed.select([h.refs()[0].id]);
    h.ed.moveSelectionBy(0, 20);
    await h.settle();
    expect(pointsOf(file())[index].slice(0, 3)).toEqual([220 - belt.m[9], 0 - belt.m[10], 0 - belt.m[11]].map((v) => v + 0));
    h.ed.select([belt.id]);

    // Its handle dragged off the bush (over nothing): it comes off it, the bush staying where it is.
    const bush = h.refs()[0].m.slice();
    h.viewer.pickAlongResult = null;
    drag.start(index, ray([220, -100, 0], [0, 1, 0]));
    drag.drag(ray([260, -100, 20], [0, 1, 0]), false);
    drag.end(true);
    await h.settle();
    expect(h.refs()[0].m).toEqual(bush);
    expect(attachLinesOf(file())).toEqual([]);
    expect(pointsOf(file())[index].slice(0, 3)).not.toEqual([220 - belt.m[9], 0 - belt.m[10], 0 - belt.m[11]].map((v) => v + 0));
  });

  it("puts a point between the ends through a pin hole, and keeps it there as the part moves; deleted, its attachment goes", async () => {
    const { h, tube, drag } = await withTube();
    h.viewer.ports["3001.dat"] = [{ kind: "pinHole", m: [0, 1, 0, -1, 0, 0, 0, 0, 1, -10, -10, 0] }];
    const file = () => h.ed.doc.files.find((x) => x.name === "14653-f1-flex-1.ldr")!;
    expect(h.ed.addPathPoint(new Vector3(tube.m[9], tube.m[10], tube.m[11]))).toBe(true);
    await h.settle();
    expect(pointsOf(file())).toHaveLength(3);
    // Dragged over the brick by its hole (at (190, -10, 0)): through it, going in (+X) as the tube went.
    drag.start(1, ray([0, -100, 0], [0, 1, 0]));
    h.viewer.pickAlongResult = { key: String(h.refs()[0].id), point: new Vector3(192, -10, 2) };
    drag.drag(ray([192, -100, 2], [0, 1, 0]), false);
    drag.end(true);
    await h.settle();
    expect(attachLinesOf(file())).toEqual([expect.stringMatching(/^0 !BRICKED PATH_ATTACH \[point=1\] \[part=3001\.dat\] \[at=/)]);
    const via = () => pointsOf(file())[1];
    expect(via().slice(0, 3)).toEqual([190 - tube.m[9], -10 - tube.m[10], 0 - tube.m[11]].map((v) => v + 0));
    expect(Math.abs(via()[4])).toBeCloseTo(1, 6); // along the hole (its Y, X in the model)

    // The brick moved 30 along Z: the point goes with it, the ends stay.
    const ends = [pointsOf(file())[0], pointsOf(file())[2]];
    h.ed.select([h.refs()[0].id]);
    h.ed.moveSelectionBy(2, 30);
    await h.settle();
    expect(via().slice(0, 3)).toEqual([190 - tube.m[9], -10 - tube.m[10], 30 - tube.m[11]].map((v) => v + 0));
    expect([pointsOf(file())[0], pointsOf(file())[2]]).toEqual(ends);

    // A point put in before it: its attachment's index moves up; that point deleted: it moves back; it deleted: gone.
    h.ed.select([tube.id]);
    const firstHalf = pointsOf(file())[0];
    expect(h.ed.addPathPoint(new Vector3(tube.m[9] + firstHalf[0] / 2, tube.m[10], tube.m[11]))).toBe(true);
    await h.settle();
    expect(attachLinesOf(file())[0]).toMatch(/\[point=2\]/);
    expect(h.ed.deletePathPoint()).toBe(true);
    await h.settle();
    expect(attachLinesOf(file())[0]).toMatch(/\[point=1\]/);
    h.ed.pickPathPoint(1);
    expect(h.ed.deletePathPoint()).toBe(true);
    await h.settle();
    expect(attachLinesOf(file())).toEqual([]);
  });

  it("follows a part moved inside a submodel: a point on it outside the submodel goes with it", async () => {
    const h = await open(ldr("0 FILE main.ldr", at(16, 100, 0, 0, "sub.ldr"), "0 FILE sub.ldr", at(4, 100, 0, 0, "3001.dat")));
    h.viewer.studs["3001.dat"] = studs(4, 2);
    h.viewer.ports["3001.dat"] = [{ kind: "pinHole", m: [0, 1, 0, -1, 0, 0, 0, 0, 1, -10, -10, 0] }];
    h.viewer.descriptions["14653-f1.dat"] = "Technic Pneumatic Tube  5L";
    h.viewer.pickResult = null;
    h.viewer.planePoint = new Vector3(0, 0, 0);
    await h.ed.addPartAt("14653-f1.dat", 4, 1, 1);
    await h.settle();
    const sub = h.refs()[0];
    const tube = h.refs().at(-1)!;
    h.ed.select([tube.id]);
    const file = () => h.ed.doc.files.find((x) => x.name === "14653-f1-flex-1.ldr")!;
    expect(h.ed.addPathPoint(new Vector3(tube.m[9], tube.m[10], tube.m[11]))).toBe(true);
    await h.settle();
    // Its point between onto the hole of the brick inside the submodel (the brick at 200 in the model).
    const brick = h.ed.doc.files.find((x) => x.name === "sub.ldr")!.lines.find((l): l is PartRef => l.kind === "ref")!;
    const drag = listeners(h).pathHandleListener;
    drag.start(1, ray([0, -100, 0], [0, 1, 0]));
    h.viewer.pickAlongResult = { key: `${sub.id}/${brick.id}`, point: new Vector3(192, -10, 2) };
    drag.drag(ray([192, -100, 2], [0, 1, 0]), false);
    drag.end(true);
    await h.settle();
    expect(attachLinesOf(file())).toEqual([expect.stringMatching(/\[point=1\] \[part=sub\.ldr\] .*\[inner=3001\.dat\] \[innerAt=/)]);
    const via = () => pointsOf(file())[1].slice(0, 3);
    expect(via()).toEqual([190 - tube.m[9], -10 - tube.m[10], 0 - tube.m[11]].map((v) => v + 0));

    // Into the submodel, the brick moved 20 along Z: the point outside goes with it, one undo step.
    expect(h.ed.enterSubmodel(sub.id)).toBe(true);
    h.ed.select([brick.id]);
    h.ed.moveSelectionBy(2, 20);
    await h.settle();
    expect(via()).toEqual([190 - tube.m[9], -10 - tube.m[10], 20 - tube.m[11]].map((v) => v + 0));
    h.ed.undo();
    await h.settle();
    expect(via()).toEqual([190 - tube.m[9], -10 - tube.m[10], 0 - tube.m[11]].map((v) => v + 0));
  });

  it("keeps an end on the part it was put on: moving that part re-routes the tube, one undo step", async () => {
    const { h, tube, path, drag } = await withTube();
    const brick = h.refs()[0];
    drag.start(1, ray([0, -100, 0], [0, 1, 0]));
    h.viewer.pickAlongResult = { key: String(brick.id), point: new Vector3(212, 0, 8) };
    drag.drag(ray([212, -100, 8], [0, 1, 0]), false);
    drag.end(true);
    await h.settle();
    const file = () => h.ed.doc.files.find((x) => x.name === "14653-f1-flex-1.ldr")!;
    const attachLines = () => file().lines.flatMap((l) => (l.kind === "raw" && l.text.includes("PATH_ATTACH") ? [l.text] : []));
    expect(attachLines()).toEqual(["0 !BRICKED PATH_ATTACH [end=end] [part=3001.dat] [at=10 0 10 1 0 0 0 -1 0 0 0 -1]"]);
    const endAt = () => path().at(-1)!.split(" ").map(Number).slice(0, 3);
    expect(endAt()).toEqual([210 - tube.m[9], 0 - tube.m[10], 10 - tube.m[11]].map((v) => v + 0));
    const start = path()[0];

    // The brick moved 40 along X: the end goes with it; the start stays.
    h.ed.select([brick.id]);
    h.ed.moveSelectionBy(0, 40);
    await h.settle();
    expect(endAt()).toEqual([250 - tube.m[9], 0 - tube.m[10], 10 - tube.m[11]].map((v) => v + 0));
    expect(path()[0]).toBe(start);
    expect(h.ed.history.undoLabel).toBe("Move");
    h.ed.undo();
    await h.settle();
    expect(endAt()).toEqual([210 - tube.m[9], 0 - tube.m[10], 10 - tube.m[11]].map((v) => v + 0));
    expect(h.refs()[0].m[9]).toBe(200);

    // Saved and opened again, it still is (found by where it is).
    const again = await open(h.ed.text);
    again.viewer.studs["3001.dat"] = studs(4, 2);
    again.ed.select([again.refs()[0].id]);
    again.ed.moveSelectionBy(2, -20);
    await again.settle();
    const f = again.ed.doc.files.find((x) => x.name === "14653-f1-flex-1.ldr")!;
    const end = f.lines
      .flatMap((l) => (l.kind === "raw" && l.text.includes("PATH_POINT") ? [l.text.match(/posOri=([^\]]*)/)![1]] : []))
      .at(-1)!;
    expect(end.split(" ").map(Number).slice(0, 3)).toEqual([210 - tube.m[9], 0 - tube.m[10], -10 - tube.m[11]].map((v) => v + 0));
  });

  it("lets an end come off its part when slid away, and a tube moved itself takes its ends with it", async () => {
    const { h, tube, path, drag } = await withTube();
    const brick = h.refs()[0];
    drag.start(1, ray([0, -100, 0], [0, 1, 0]));
    h.viewer.pickAlongResult = { key: String(brick.id), point: new Vector3(212, 0, 8) };
    drag.drag(ray([212, -100, 8], [0, 1, 0]), false);
    drag.end(true);
    await h.settle();
    const before = path();

    // The tube moved: whole, its end leaving the brick.
    h.ed.select([tube.id]);
    h.ed.moveSelectionBy(0, 20);
    await h.settle();
    expect(path()).toEqual(before);
    h.ed.select([brick.id]);
    h.ed.moveSelectionBy(0, 20);
    await h.settle();
    expect(path()).toEqual(before); // (no longer on it: not followed)

    // Slid off (⌥): the attachment goes. (Its far end: the last point, drooped as it is to the brick.)
    h.ed.select([tube.id]);
    drag.start(path().length - 1, ray([0, -100, 0], [0, 1, 0]));
    drag.drag(ray([150, -100, 40], [0, 1, 0]), true);
    drag.end(true);
    await h.settle();
    const f = h.ed.doc.files.find((x) => x.name === "14653-f1-flex-1.ldr")!;
    expect(f.lines.some((l) => l.kind === "raw" && l.text.includes("PATH_ATTACH"))).toBe(false);
  });

  it("hangs a tube between its ends (Properties' Hang), one undo step; not when it is taut", async () => {
    const { h, path, drag } = await withTube();
    const blocked = vi.fn();
    h.ed.onBlocked = blocked;
    // Straight, its ends as far apart as it is long (5L, 100 LDU): taut.
    expect(h.ed.hangFlexPart()).toBe(false);
    expect(blocked).toHaveBeenCalledWith(expect.stringMatching(/^Not hung/));
    // An end slid 40 nearer (⌥, free): now it sags.
    const [x0, y0, z0] = path()[1].split(" ").map(Number);
    const tube = h.refs().at(-1)!;
    drag.start(1, ray([0, -100, 0], [0, 1, 0]));
    drag.drag(ray([tube.m[9] + x0 - 40, -100, tube.m[11] + z0], [0, 1, 0]), true);
    drag.end(true);
    await h.settle();
    const before = path();
    expect(h.ed.hangFlexPart()).toBe(true);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Hang");
    const now = path().map((p) => p.split(" ").map(Number));
    expect(now.length).toBe(5); // three points between its ends (about one per 40 LDU)
    expect(now[0].slice(0, 3)).toEqual(before[0].split(" ").map(Number).slice(0, 3));
    expect(Math.max(...now.map((p) => p[1]))).toBeGreaterThan(y0 + 10); // down (+Y)
    expect(h.ed.selectionProperties()!.flex!.length).toBeCloseTo(100, 0);
    expect(blocked).toHaveBeenCalledTimes(1); // (nothing under it)
    h.ed.undo();
    await h.settle();
    expect(path()).toEqual(before);

    // A brick across where it hangs, wider than its ends are apart: it can't rest on it, so it hangs through, saying so.
    h.ed.select([]);
    h.viewer.pickResult = null;
    h.viewer.planePoint = new Vector3(tube.m[9] + x0 - 20, tube.m[10] - 10, tube.m[11] + z0);
    await h.ed.addPartAt("3001.dat", 4, 1, 1);
    await h.settle();
    h.ed.select([tube.id]);
    expect(h.ed.hangFlexPart()).toBe(true);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Hang");
    expect(blocked).toHaveBeenLastCalledWith("Hung, but through a part under it: it's too short to rest on it.");
  });

  it("pushes a tube out of a brick it runs through (Properties' Push Out), one undo step", async () => {
    const { h, path } = await withTube();
    const blocked = vi.fn();
    h.ed.onBlocked = blocked;
    const tube = h.refs().at(-1)!;
    // Nothing in its way yet.
    expect(h.ed.pushOutFlexPart()).toBe(false);
    expect(blocked).toHaveBeenCalledWith(expect.stringMatching(/runs into nothing/));
    // A 1 x 1 brick across its middle.
    h.ed.select([]);
    h.viewer.pickResult = null;
    h.viewer.planePoint = new Vector3(tube.m[9], tube.m[10] - 12, tube.m[11]);
    await h.ed.addPartAt("3005.dat", 4, 1, 1);
    await h.settle();
    h.ed.select([tube.id]);
    const before = path();
    expect(h.ed.pushOutFlexPart()).toBe(true);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Push Out");
    const now = path().map((p) => p.split(" ").map(Number));
    expect(now.length).toBeGreaterThan(2);
    expect(now[0]).toEqual(before[0].split(" ").map(Number));
    expect(now.at(-1)).toEqual(before.at(-1)!.split(" ").map(Number));
    // Round the brick: its points between the ends clear of it (x within ±10, y within -12…12, z within ±10).
    for (const p of now.slice(1, -1)) {
      const inside = Math.abs(p[0]) < 10 && Math.abs(p[1]) < 12 && Math.abs(p[2]) < 10;
      expect(inside).toBe(false);
    }
    h.ed.undo();
    await h.settle();
    expect(path()).toEqual(before);
  });

  it("lays a tube out as a quick shape (Properties' Shape): from its start, as long as it is; one undo step", async () => {
    const { h, path } = await withTube();
    const blocked = vi.fn();
    h.ed.onBlocked = blocked;
    const before = path();
    // 5L, 100 LDU: too short for a U-turn on 40 (it needs 40π).
    expect(h.ed.shapeFlexPart("u-turn", 40)).toBe(false);
    expect(blocked).toHaveBeenCalledWith(expect.stringMatching(/^Not shaped: Too short for a U-turn of radius 40/));
    expect(h.ed.shapeFlexPart("u-turn", 20)).toBe(true);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Shape");
    const now = path().map((p) => p.split(" ").map(Number));
    expect(now[0]).toEqual(before[0].split(" ").map(Number));
    // Back beside its start, 40 across (its start's X), facing back.
    const s0 = now[0];
    const end = now.at(-1)!;
    const across: number[] = [s0[3], s0[6], s0[9]];
    const back = [0, 1, 2].map((k) => end[k] - s0[k]);
    expect(back.map((v, k) => Math.round(v - 40 * across[k]) + 0)).toEqual([0, 0, 0]);
    expect(h.ed.selectionProperties()!.flex!.length).toBeCloseTo(100, 0);
    h.ed.undo();
    await h.settle();
    expect(path()).toEqual(before);
  });

  it("with a point picked, the arrow keys, R, T and G act on the point, not the part; Properties shows and sets it", async () => {
    const { h, tube: ref, path, twistLine } = await withTube();
    const tube = { m: ref.m.slice() }; // (as it was: moves change the reference's own)
    const at = () => path()[1].split(" ").map(Number);
    const g = h.ed.grid;
    expect(h.ed.selectionProperties()!.point).toBeNull();
    h.ed.pickPathPoint(1);
    const start = path()[0];
    const props = () => h.ed.selectionProperties()!.point!;
    expect(props()).toEqual({
      index: 1,
      count: 2,
      end: "end",
      position: [tube.m[9] + 50, tube.m[10], tube.m[11]],
      radius: null,
      clockwise: null,
      canCircle: false,
    });

    // Right (the camera looks along −Z): one step along X; the part stays where it was.
    h.ed.nudge(1, 0);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Move Point");
    expect(at().slice(0, 3)).toEqual([50 + g.across, 0, 0]);
    expect(path()[0]).toBe(start);
    expect(h.refs().at(-1)!.m).toEqual(tube.m);
    // Raised: up (−Y) by the vertical step.
    h.ed.nudgeVertical(1);
    await h.settle();
    expect(at().slice(0, 3)).toEqual([50 + g.across, -g.vertical, 0]);
    expect(props().position).toEqual([tube.m[9] + 50 + g.across, tube.m[10] - g.vertical, tube.m[11]]);

    // Properties: typed, it goes there (its other values kept).
    h.ed.movePathPointBy(2, 30);
    await h.settle();
    expect(at().slice(0, 3)).toEqual([50 + g.across, -g.vertical, 30]);

    // G: onto the grid.
    h.ed.movePathPointBy(0, 3);
    await h.settle();
    h.ed.snapToGrid();
    await h.settle();
    expect(props().position[0] % snapSteps(g).across).toBe(0);

    // R: turned about the vertical, about itself (not the part's centre): where it is, it stays.
    const before = at();
    h.ed.rotate(0, 1, 0);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Turn Point");
    expect(at().slice(0, 3)).toEqual(before.slice(0, 3));
    expect(at().slice(3)).not.toEqual(before.slice(3));
    h.ed.undo();
    await h.settle();

    // T: about X, the way it goes there: the tube twists, as with the gizmo's ring.
    expect(twistLine()).toBe("0 !BRICKED TWIST [deg=0]");
    h.ed.rotate(1, 0, 0);
    await h.settle();
    expect(twistLine()).not.toBe("0 !BRICKED TWIST [deg=0]");
    expect(at().slice(0, 3)).toEqual(before.slice(0, 3));

    // Back to the part (Esc): the keys move the part again.
    h.ed.pickPathPoint(1);
    h.ed.nudge(1, 0);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Move");
    expect(h.refs().at(-1)!.m[9]).toBe(tube.m[9] + g.across);
  });

  it("an end moved off the part it was on with the arrow keys comes off it", async () => {
    const { h, path, drag } = await withTube();
    const brick = h.refs()[0];
    drag.start(1, ray([0, -100, 0], [0, 1, 0]));
    h.viewer.pickAlongResult = { key: String(brick.id), point: new Vector3(212, 0, 8) };
    drag.drag(ray([212, -100, 8], [0, 1, 0]), false);
    drag.end(true);
    await h.settle();
    const attached = () =>
      h.ed.doc.files.find((x) => x.name === "14653-f1-flex-1.ldr")!.lines.some((l) => l.kind === "raw" && l.text.includes("PATH_ATTACH"));
    expect(attached()).toBe(true);
    expect(h.ed.pathPoint?.index).toBe(path().length - 1); // (dragged: picked, its far end still, drooped as it is)
    // Turned about the way it goes (−Y there: into the stud): still on it.
    h.ed.rotate(0, 1, 0);
    await h.settle();
    expect(attached()).toBe(true);
    h.ed.nudge(1, 0);
    await h.settle();
    expect(attached()).toBe(false);
  });

  it("twists the tube by turning an end about the way it goes (the gizmo's ring round it): one undo step", async () => {
    const { h, path, twistLine } = await withTube();
    const g = listeners(h).gizmoListener;
    h.ed.pickPathPoint(1);
    const before = path();
    const handle: GizmoHandle = { kind: "rotate", axis: 1 };
    g.start(handle);
    // Past a whole turn: 450° (in steps of the grid's angle).
    const step = h.ed.grid.angle;
    for (let a = step; a <= 450; a += step) g.drag(handle, a);
    g.end(true);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Turn Point");
    expect(twistLine()).toBe("0 !BRICKED TWIST [deg=-450]");
    expect(path()[0]).toBe(before[0]); // the start as it was
    const was = before[1].split(" ").map(Number);
    const now = path()[1].split(" ").map(Number);
    // The end turned by a quarter (450° less a whole turn) about its Y, as the gizmo turned it: its Y the same,
    // its X where its -Z was (a right-handed quarter turn about Y).
    expect([now[4], now[7], now[10]]).toEqual([was[4], was[7], was[10]]);
    const x = [now[3], now[6], now[9]];
    const z = [was[5], was[8], was[11]];
    expect(x[0] * z[0] + x[1] * z[1] + x[2] * z[2]).toBeCloseTo(-1, 4);
    expect(h.ed.selectionProperties()!.flex!.twist).toBe(-450);

    // Set in Properties: one undo step; undone, as it was.
    expect(h.ed.setFlexTwist(30)).toBe(true);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Twist");
    expect(twistLine()).toBe("0 !BRICKED TWIST [deg=30]");
    h.ed.undo();
    await h.settle();
    expect(twistLine()).toBe("0 !BRICKED TWIST [deg=-450]");
  });

  it("slides an end on a level plane in grid steps with ⌥ held, and puts it back on Esc", async () => {
    const { h, tube, path, drag } = await withTube();
    const before = path();
    drag.start(0, ray([0, -100, 0], [0, 1, 0]));
    h.viewer.pickAlongResult = { key: String(h.refs()[0].id), point: new Vector3(212, 0, 8) };
    drag.drag(ray([33, tube.m[10] - 100, 27], [0, 1, 0]), true);
    await h.settle();
    const moved = path()[0].split(" ").map(Number);
    // On the grid's lattice (its step across), level with where it was.
    const step = h.ed.grid.across;
    const snap = (v: number) => Math.round(v / step) * step;
    expect(moved.slice(0, 3)).toEqual([snap(33) - tube.m[9], 0, snap(27) - tube.m[11]].map((v) => v + 0));
    expect(moved.slice(3)).toEqual(before[0].split(" ").map(Number).slice(3)); // still heading the same way
    drag.end(false);
    await h.settle();
    expect(path()).toEqual(before);
    expect(h.ed.history.canUndo).toBe(true); // (adding the tube)
    expect(h.ed.history.undoLabel).toBe("Add Part");
  });

  it("a click on a handle puts the gizmo on that point; again, back on the part", async () => {
    const { h, tube, drag } = await withTube();
    drag.pick(0);
    expect(h.ed.pathPoint).toEqual({ ref: tube.id, index: 0 });
    expect(h.viewer.gizmo!.origin.toArray()).toEqual([tube.m[9] - 50, tube.m[10], tube.m[11]]);
    expect(h.viewer.pathHandles.selected).toBe(0);
    drag.pick(0);
    expect(h.ed.pathPoint).toBeNull();
  });
  it("double-click on the selected tube adds a point there, on its curve, facing along it; Delete takes it away", async () => {
    const { h, tube, path } = await withTube();
    const l = listeners(h);
    let blocked = "";
    h.ed.onBlocked = (m) => (blocked = m);
    // Near the middle of the tube (it runs from x -50 to 50 of its own space), a little off its axis.
    l.onPick({ key: String(tube.id), point: new Vector3(tube.m[9] + 10, tube.m[10] + 2, tube.m[11]) } as PickHit, { detail: 2 });
    await h.settle();
    expect(path()).toHaveLength(3);
    const added = path()[1].split(" ").map(Number);
    expect(added.slice(0, 3).map((v) => Math.round(v))).toEqual([10, 0, 0]);
    expect(added.slice(3)).toEqual(path()[0].split(" ").map(Number).slice(3)); // facing as the straight tube does
    expect(h.ed.pathPoint).toEqual({ ref: tube.id, index: 1 });
    expect(h.viewer.pathHandles.points).toHaveLength(3);
    expect(h.ed.history.undoLabel).toBe("Add Point");

    // Delete: that point, not the tube.
    h.ed.deleteSelection();
    await h.settle();
    expect(path()).toHaveLength(2);
    expect(h.ed.history.undoLabel).toBe("Delete Point");
    expect(h.refs().some((r) => r.id === tube.id)).toBe(true);

    // An end can't go; Esc goes back to the part, and then Delete deletes it.
    listeners(h).pathHandleListener.pick(0);
    h.ed.deleteSelection();
    await h.settle();
    expect(path()).toHaveLength(2);
    expect(blocked).toMatch(/end/);
    h.ed.escape();
    expect(h.ed.pathPoint).toBeNull();
    expect(h.ed.selection.size).toBe(1);
    h.ed.deleteSelection();
    await h.settle();
    expect(h.refs().some((r) => r.id === tube.id)).toBe(false);

    h.ed.undo();
    h.ed.undo();
    await h.settle();
    expect(path()).toHaveLength(3);
  });
});
