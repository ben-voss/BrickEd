// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";
import { flatten } from "@core/document/flatten";
import { compose, inverse } from "@core/ldraw/matrix";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import type { GizmoHandle } from "@render/TransformGizmo";
import { ldr, open, type Harness } from "./harness";

// Editing in submodels placed mirrored, scaled and flattened: moves and turns
// show in the model as they would in the main model, and lengths are the
// submodel's own units.

// A brick in the main model, and copies of a one-brick wing: mirrored (across X), twice the size, and flattened.
const MODEL = ldr(
  "0 FILE main.ldr",
  "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
  "1 1 200 0 0 -1 0 0 0 1 0 0 0 1 wing.ldr",
  "1 2 -200 0 0 2 0 0 0 2 0 0 0 2 wing.ldr",
  "1 14 0 0 200 1 0 0 0 0 0 0 0 1 wing.ldr",
  "0 NOFILE",
  "0 FILE wing.ldr",
  "1 16 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
  "0 NOFILE",
);
const [MAIN_BRICK, MIRRORED, DOUBLE, FLAT] = [0, 1, 2, 3];

/** Where the brick shown in `colour` is in the model. */
const shown = (h: Harness, colour: number) => flatten(h.ed.doc).placements.find((p) => p.color === colour)!.m;
const pos = (m: readonly number[]) => [m[9], m[10], m[11]].map((v) => Math.round(v) + 0);
/** The turn that took `before` to `after`, in the model (the 3x3 parts, rounded). */
const turn = (before: readonly number[], after: readonly number[]) =>
  compose([...after.slice(0, 9), 0, 0, 0], inverse([...before.slice(0, 9), 0, 0, 0]))
    .slice(0, 9)
    .map((v) => Math.round(v) + 0);

type Gizmo = { start(h: GizmoHandle): void; drag(h: GizmoHandle, value: number): void; end(commit: boolean): void };
const gizmo = (h: Harness) => (h.viewer as unknown as { gizmoListener: Gizmo }).gizmoListener;

/** Selects the wing's brick in the copy `copy`. */
async function inWing(copy: number) {
  const h = await open(MODEL);
  expect(h.ed.enterSubmodel(h.id(copy))).toBe(true);
  h.ed.select([h.id(0, "wing.ldr")]);
  return h;
}

/** The turn a key or a gizmo drag gives the main model's own brick: what it should show as in any copy. */
async function mainTurn(act: (h: Harness) => void) {
  const h = await open(MODEL);
  h.ed.select([h.id(MAIN_BRICK)]);
  const before = shown(h, 4).slice();
  act(h);
  await h.settle();
  return turn(before, shown(h, 4));
}

describe("Editor in placed submodels", () => {
  it("nudges the way the view shows in a mirrored copy", async () => {
    const h = await inWing(MIRRORED);
    h.ed.nudge(1, 0);
    await h.settle();
    // Right on screen is +X in the model: the mirrored copy's brick goes that way (its own -X).
    expect(pos(shown(h, 1))).toEqual([220, 0, 0]);
    expect(pos(h.refs("wing.ldr")[0].m)).toEqual([-20, 0, 0]);
  });

  it("nudges by the grid in the copy's own units in a scaled copy", async () => {
    const h = await inWing(DOUBLE);
    h.ed.nudge(1, 0);
    await h.settle();
    expect(pos(h.refs("wing.ldr")[0].m)).toEqual([20, 0, 0]);
    expect(pos(shown(h, 2))).toEqual([-160, 0, 0]); // twice as far in the model
    h.ed.nudgeVertical(1);
    await h.settle();
    expect(pos(h.refs("wing.ldr")[0].m)).toEqual([20, -24, 0]);
  });

  it("turns the way the keys say in a mirrored copy, as in the main model", async () => {
    const expected = await mainTurn((h) => h.ed.rotate(0, 1, 0));
    const h = await inWing(MIRRORED);
    const before = shown(h, 1).slice();
    h.ed.rotate(0, 1, 0);
    await h.settle();
    expect(turn(before, shown(h, 1))).toEqual(expected);
    // (Not the same turn in its own space: that would show the other way round.)
    expect(
      h
        .refs("wing.ldr")[0]
        .m.slice(0, 9)
        .map((v) => Math.round(v) + 0),
    ).not.toEqual(expected);
  });

  it("turns with the gizmo the way it is dragged in a mirrored copy", async () => {
    const handle: GizmoHandle = { kind: "rotate", axis: 1 };
    const drag = (h: Harness) => {
      gizmo(h).start(handle);
      gizmo(h).drag(handle, 90);
      gizmo(h).end(true);
    };
    const expected = await mainTurn(drag);
    const h = await inWing(MIRRORED);
    const before = shown(h, 1).slice();
    drag(h);
    await h.settle();
    expect(turn(before, shown(h, 1))).toEqual(expected);
  });

  it("moves with the gizmo as far as it is dragged, along its arrow", async () => {
    const handle: GizmoHandle = { kind: "move", axis: 0 };
    // Twice the size: 40 in the model is a grid step (20) of its own.
    let h = await inWing(DOUBLE);
    gizmo(h).start(handle);
    gizmo(h).drag(handle, 40);
    gizmo(h).end(true);
    await h.settle();
    expect(pos(h.refs("wing.ldr")[0].m)).toEqual([20, 0, 0]);
    expect(pos(shown(h, 2))).toEqual([-160, 0, 0]);
    // Mirrored: its X arrow points along the model's -X, and the brick goes that way.
    h = await inWing(MIRRORED);
    gizmo(h).start(handle);
    gizmo(h).drag(handle, 20);
    gizmo(h).end(true);
    await h.settle();
    expect(pos(shown(h, 1))).toEqual([180, 0, 0]);
  });

  it("won't enter a flattened copy, and says why", async () => {
    const h = await open(MODEL);
    const said: string[] = [];
    h.ed.onBlocked = (m) => said.push(m);
    expect(h.ed.enterSubmodel(h.id(FLAT))).toBe(false);
    expect(h.ed.context).toEqual([]);
    expect(said).toEqual(["This copy of wing is placed flattened (squashed to no depth): edit it in another copy."]);
    // Nor by a path (as the model tree gives one).
    h.ed.setContext([h.id(FLAT)], []);
    expect(h.ed.context).toEqual([]);
  });
});
