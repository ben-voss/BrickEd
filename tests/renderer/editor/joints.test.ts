// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";
import { Vector3 } from "three";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import type { LdrawRay } from "@render/Viewer";
import { ldr, open, type Harness } from "./harness";
import { BOXES } from "./fakeRender";
import type { Mat } from "@core/document/Document";
import { compose, transformPoint } from "@core/ldraw/matrix";
import { MINIFIG_JOINTS, minifigConnectors } from "@core/connect/minifig";
import { readPose } from "@core/move/poseFile";

/** Made-up library texts: what the table goes by is the description. */
const LIBRARY = new Map<string, string>([
  ["973.dat", ldr("0 Minifig Torso", "0 Name: 973.dat")],
  ["3818.dat", ldr("0 Minifig Arm Right", "0 Name: 3818.dat")],
  ["3820.dat", ldr("0 Minifig Hand", "0 Name: 3820.dat")],
  ["3001.dat", ldr("0 Brick  2 x  4", "0 Name: 3001.dat")],
  ["3819.dat", ldr("0 Minifig Arm Left", "0 Name: 3819.dat")],
  ["bar.dat", ldr("0 Bar  4L", "0 Name: bar.dat")],
]);

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const placeOf = (name: string) => MINIFIG_JOINTS.find((j) => j.name === name)!.place;
const SHOULDER = placeOf("Right Shoulder");
const ARM_HAND = compose(SHOULDER, placeOf("Right Wrist"));

/** A reference line placed by `m`. */
const line = (m: Mat, file: string) => `1 4 ${m.slice(9).join(" ")} ${m.slice(0, 9).join(" ")} ${file}`;
// Made-up shortcuts: a torso with its right arm and hand, and two bricks that don't join.
LIBRARY.set(
  "sc.dat",
  ldr("0 Made-up Torso with Arm", "0 Name: sc.dat", line(I, "973.dat"), line(SHOULDER, "3818.dat"), line(ARM_HAND, "3820.dat")),
);
LIBRARY.set("bb.dat", ldr("0 Made-up Bricks", "0 Name: bb.dat", line(I, "3001.dat"), line([...I.slice(0, 9), 0, -24, 0], "3001.dat")));

/** A model (`lines`), its library parts read (as the editor reads them in the background). */
async function model(...lines: string[]): Promise<Harness> {
  const h = await open(ldr(...lines));
  h.ed.partTexts = async (names) => new Map(names.map((n) => [n, LIBRARY.get(n) ?? null]));
  h.ed.select([]); // (an edit's follow-up starts the reading)
  (h.ed as unknown as { readJointParts(): void }).readJointParts();
  await h.settle();
  return h;
}

type DragListener = {
  start(point: Vector3, ray: LdrawRay, key: string): void;
  drag(ray: LdrawRay, free: boolean, stack?: boolean): void;
  end(commit: boolean): void;
};
const dragger = (h: Harness) => (h.viewer as unknown as { partDragListener: DragListener }).partDragListener;
/** A ray straight down onto (x, z). */
const down = (x: number, z: number): LdrawRay => ({ origin: new Vector3(x, -100, z), direction: new Vector3(0, 1, 0) });

const expectAt = (m: Mat, want: Mat) => want.forEach((v, k) => expect(m[k]).toBeCloseTo(v, 4));

describe("joint snapping", () => {
  it("an arm dropped by a torso's shoulder goes into it; a hand dropped by the arm's wrist goes onto it", async () => {
    const h = await model(line(I, "973.dat"));
    h.viewer.planePoint = new Vector3(0, 0, 0);
    h.viewer.pickResult = { key: String(h.id(0)), point: new Vector3(-20, 9, 0) };
    await h.ed.addPartAt("3818.dat", 4, 500, 300);
    expectAt(h.refs()[1].m, SHOULDER);
    const arm = h.refs()[1];
    h.viewer.pickResult = { key: String(arm.id), point: new Vector3(...transformPoint(ARM_HAND, [0, 0, 0])) };
    await h.ed.addPartAt("3820.dat", 4, 500, 300);
    expectAt(h.refs()[2].m, ARM_HAND);
  });

  it("dropped anywhere on the part with the joint (past the usual reach), it goes in; on a part beside it, not", async () => {
    const h = await model(line(I, "973.dat"), line([...I.slice(0, 9), 60, 0, 0], "3001.dat"));
    h.viewer.planePoint = new Vector3(200, 0, 0);
    // On the torso's far side, 32 LDU from its right shoulder (the reach is 24): the torso is under the pointer.
    h.viewer.pickResult = { key: String(h.id(0)), point: new Vector3(10, 28, 0) };
    await h.ed.addPartAt("3818.dat", 4, 500, 300);
    expectAt(h.refs()[2].m, SHOULDER);
    h.ed.undo();
    await h.settle();
    // The same distance away, on the brick: not into the torso's shoulder.
    h.viewer.pickResult = { key: String(h.id(1)), point: new Vector3(10, 28, 0) };
    await h.ed.addPartAt("3818.dat", 4, 500, 300);
    expect(h.refs()[2].m.slice(9)).not.toEqual(SHOULDER.slice(9));
  });

  it("dropped away from any joint, or by one it doesn't fit: where it lands", async () => {
    const h = await model(line(I, "973.dat"));
    h.viewer.planePoint = new Vector3(200, 0, 0);
    h.viewer.pickResult = null;
    await h.ed.addPartAt("3818.dat", 4, 500, 300);
    expect(h.refs()[1].m.slice(9)).toEqual([200, 0, 0]);
    // A hand by the torso's shoulder: it doesn't fit one.
    h.viewer.pickResult = { key: String(h.id(0)), point: new Vector3(-20, 9, 0) };
    await h.ed.addPartAt("3820.dat", 4, 500, 300);
    expect(h.refs()[2].m.slice(0, 9)).toEqual(I.slice(0, 9));
  });

  it("an arm dragged near a free shoulder goes into it, but not while ⌥ is held", async () => {
    const h = await model(line(I, "973.dat"), line([...I.slice(0, 9), 100, 9, 0], "3818.dat"));
    const d = dragger(h);
    h.ed.select([h.id(1)]);
    d.start(new Vector3(100, 0, 0), down(100, 0), String(h.id(1)));
    d.drag(down(-20, 0), true);
    await h.settle();
    expect(h.refs()[1].m.slice(9)).toEqual([-20, 9, 0]);
    d.drag(down(-20, 0), false);
    await h.settle();
    expectAt(h.refs()[1].m, SHOULDER);
    d.end(true);
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Move");
  });

  it("a hand ⇧-dragged takes the whole figure it is joined to (torso and arm too), the brick beside it stays; a key move with ⇧ too", async () => {
    const h = await model(
      line(I, "973.dat"),
      line(SHOULDER, "3818.dat"),
      line(ARM_HAND, "3820.dat"),
      line([...I.slice(0, 9), 0, 200, 0], "3001.dat"),
    );
    const was = h.refs().map((r) => r.m.slice(9));
    const d = dragger(h);
    h.ed.select([h.id(2)]);
    d.start(new Vector3(...ARM_HAND.slice(9)), down(ARM_HAND[9], ARM_HAND[11]), String(h.id(2)));
    d.drag(down(ARM_HAND[9] + 100, ARM_HAND[11]), true, true);
    await h.settle();
    const dx = h.refs()[2].m[9] - was[2][0];
    expect(dx).not.toBe(0);
    for (const k of [0, 1, 2])
      expect(h.refs()[k].m.slice(9)).toEqual(was[k].map((v, i) => (i === 0 ? v + dx : v)).map((v) => expect.closeTo(v, 6)));
    expect(h.refs()[3].m.slice(9)).toEqual(was[3]);
    // ⇧ let go: only the hand.
    d.drag(down(ARM_HAND[9] + 100, ARM_HAND[11]), true, false);
    await h.settle();
    expect(h.refs()[0].m.slice(9)).toEqual(was[0]);
    d.end(false);
    await h.settle();
    // An arrow key with ⇧ (selection: the hand): the figure.
    h.ed.nudgeVertical(1, { stack: true });
    await h.settle();
    expect(h.refs()[0].m[10]).not.toBe(was[0][1]);
    expect(h.refs()[3].m.slice(9)).toEqual(was[3]);
    h.ed.undo();
    await h.settle();
    h.ed.selectConnected();
    expect(h.ed.selection.size).toBe(3);
  });

  it("an arm dragged out of its shoulder leaves its hand, and takes it with ⇧; a torso takes the whole figure with ⇧ only", async () => {
    const h = await model(
      line(I, "973.dat"),
      line(SHOULDER, "3818.dat"),
      line(ARM_HAND, "3820.dat"),
      line([...I.slice(0, 9), 0, 200, 0], "3001.dat"),
    );
    const d = dragger(h);
    h.ed.select([h.id(1)]);
    d.start(new Vector3(-20, 0, 0), down(-20, 0), String(h.id(1)));
    d.drag(down(-120, 0), false);
    d.end(true);
    await h.settle();
    const x = (i: number) => h.refs()[i].m[9];
    expect(x(0)).toBe(0); // the torso stays
    expect(x(1)).toBeCloseTo(SHOULDER[9] - 100, 6);
    expect(x(2)).toBeCloseTo(ARM_HAND[9], 6); // and the hand, without ⇧

    h.ed.undo();
    await h.settle();
    d.start(new Vector3(-20, 0, 0), down(-20, 0), String(h.id(1)));
    d.drag(down(-120, 0), false, true);
    d.end(true);
    await h.settle();
    expect(x(1)).toBeCloseTo(SHOULDER[9] - 100, 6);
    expect(x(2)).toBeCloseTo(ARM_HAND[9] - 100, 6);

    h.ed.undo();
    await h.settle();
    h.ed.select([h.id(0)]);
    d.start(new Vector3(0, 0, 0), down(0, 0), String(h.id(0)));
    d.drag(down(300, 0), false);
    d.end(true);
    await h.settle();
    expect([0, 1, 2].map((i) => Math.round(x(i)))).toEqual([300, Math.round(SHOULDER[9]), Math.round(ARM_HAND[9])]);

    h.ed.undo();
    await h.settle();
    d.start(new Vector3(0, 0, 0), down(0, 0), String(h.id(0)));
    d.drag(down(300, 0), false, true);
    d.end(true);
    await h.settle();
    expect([0, 1, 2].map((i) => Math.round(x(i)))).toEqual([300, Math.round(SHOULDER[9] + 300), Math.round(ARM_HAND[9] + 300)]);
    expect(x(3)).toBe(0); // the brick isn't joined to it
  });
});

/** A torso with its right arm and hand, joined as the table has them (and `more`), the arm selected. */
async function figure(...more: string[]): Promise<Harness> {
  const h = await model(line(I, "973.dat"), line(SHOULDER, "3818.dat"), line(ARM_HAND, "3820.dat"), ...more);
  h.ed.select([h.id(1)]);
  await h.settle();
  return h;
}

/** The hand's place in the arm: the same wherever the arm is turned. */
const handInArm = (h: Harness) => {
  const [arm, hand] = [h.refs()[1].m, h.refs()[2].m];
  return transformPoint(hand, [0, 0, 0]).map((v, k) => v - transformPoint(arm, ARM_HAND_LOCAL)[k]);
};
const ARM_HAND_LOCAL = placeOf("Right Wrist").slice(9);

describe("the gizmo and joints", () => {
  it("a torso turned with the gizmo takes its arm and hand round with it with ⇧ only; the arm turned alone leaves the torso and hand", async () => {
    const h = await model(line(I, "973.dat"), line(SHOULDER, "3818.dat"), line(ARM_HAND, "3820.dat"));
    const g = (
      h.viewer as unknown as {
        gizmoListener: { start(x: unknown): void; drag(x: unknown, v: number, stack?: boolean): void; end(c: boolean): void };
      }
    ).gizmoListener;
    const turn = { kind: "rotate", axis: 1 };
    h.ed.select([h.id(0)]);
    g.start(turn);
    g.drag(turn, 90);
    g.end(true);
    await h.settle();
    const R: Mat = [0, 0, 1, 0, 1, 0, -1, 0, 0, 0, 0, 0];
    expectAt(h.refs()[0].m, R);
    expectAt(h.refs()[1].m, SHOULDER);
    expectAt(h.refs()[2].m, ARM_HAND);
    h.ed.undo();
    await h.settle();
    g.start(turn);
    g.drag(turn, 90, true);
    g.end(true);
    await h.settle();
    expectAt(h.refs()[1].m, compose(R, SHOULDER));
    expectAt(h.refs()[2].m, compose(R, ARM_HAND));
    h.ed.undo();
    await h.settle();
    h.ed.select([h.id(1)]);
    g.start(turn);
    g.drag(turn, 90);
    g.end(true);
    await h.settle();
    expectAt(h.refs()[0].m, I);
    expect(h.refs()[1].m).not.toEqual(SHOULDER);
    expectAt(h.refs()[2].m, ARM_HAND); // the hand stays too, without ⇧
  });
});

describe("keys and joints", () => {
  it("R turns a torso alone, and with ⇧ its arm and hand too; an arrow with ⇧ moves them too", async () => {
    const h = await model(line(I, "973.dat"), line(SHOULDER, "3818.dat"), line(ARM_HAND, "3820.dat"));
    h.ed.select([h.id(0)]);
    h.ed.rotate(0, 1, 0);
    await h.settle();
    const R: Mat = [0, 0, 1, 0, 1, 0, -1, 0, 0, 0, 0, 0];
    expectAt(h.refs()[0].m, R);
    expectAt(h.refs()[1].m, SHOULDER);
    h.ed.undo();
    await h.settle();
    h.ed.rotate(0, 1, 0, { stack: true });
    await h.settle();
    expectAt(h.refs()[1].m, compose(R, SHOULDER));
    expectAt(h.refs()[2].m, compose(R, ARM_HAND));
    h.ed.undo();
    await h.settle();
    h.ed.nudgeVertical(1);
    await h.settle();
    expect(h.refs()[1].m[10]).toBe(SHOULDER[10]);
    h.ed.undo();
    await h.settle();
    h.ed.nudgeVertical(1, { stack: true });
    await h.settle();
    expect(h.refs().map((r) => r.m[10] - h.refs()[0].m[10])).toEqual([0, SHOULDER[10], ARM_HAND[10]].map((v) => expect.closeTo(v, 6)));
    expect(h.refs()[0].m[10]).not.toBe(0);
  });
});

describe("turning joints", () => {
  it("Properties shows the selected part's joints that turn, at their angles", async () => {
    const h = await figure();
    expect(h.ed.selectionProperties()!.joints).toEqual([
      { name: "Right Shoulder", min: -180, max: 180, value: 0, turns: true },
      { name: "Right Wrist", min: -180, max: 180, value: 0, turns: true },
    ]);
    // A handle for each.
    expect(h.viewer.pathHandles.points).toHaveLength(2);
    h.ed.select([h.id(0)]);
    expect(h.ed.selectionProperties()!.joints!.map((j) => j.name)).toEqual(["Right Shoulder"]);
  });

  it("turning the shoulder turns the arm about it and takes the hand; one undo step", async () => {
    const h = await figure();
    const pivot = h.refs()[1].m.slice(9);
    h.ed.setJoint(-90, 0);
    await h.settle();
    expect(h.ed.selectionProperties()!.joints![0].value).toBe(-90);
    expect(h.ed.history.undoLabel).toBe("Turn Joint");
    h.refs()[1]
      .m.slice(9)
      .forEach((v, k) => expect(v).toBeCloseTo(pivot[k], 6));
    handInArm(h).forEach((v) => expect(v).toBeCloseTo(0, 6));
    expect(h.refs()[0].m).toEqual(I); // the torso stays
    // The wrist turns the hand only.
    const arm = h.refs()[1].m.slice();
    h.ed.setJoint(45, 1);
    await h.settle();
    expect(h.refs()[1].m).toEqual(arm);
    expect(h.ed.selectionProperties()!.joints![1].value).toBe(45);
    h.ed.undo();
    h.ed.undo();
    await h.settle();
    expectAt(h.refs()[1].m, SHOULDER);
    expectAt(h.refs()[2].m, ARM_HAND);
  });

  it("dragging its handle round the ring turns it in 15° steps", async () => {
    const h = await figure();
    const drag = (
      h.viewer as unknown as {
        pathHandleListener: { start(i: number, r: LdrawRay): void; drag(r: LdrawRay, free: boolean): void; end(c: boolean): void };
      }
    ).pathHandleListener;
    const ring = h.viewer.pathHandles.curve!;
    // The ring's point a third of the way round: aimed at straight down.
    const target = ring[Math.round(ring.length / 3)];
    drag.start(0, down(0, 0));
    drag.drag({ origin: new Vector3(target.x, target.y - 100, target.z), direction: new Vector3(0, 1, 0) }, false);
    drag.end(true);
    await h.settle();
    const value = h.ed.selectionProperties()!.joints![0].value;
    expect(Math.abs(value % 15)).toBe(0);
    expect(value).not.toBe(0);
    expect(h.ed.history.undoLabel).toBe("Turn Joint");
  });

  it("with collision detection: it stops where the arm would go into another part", async () => {
    const was = BOXES["3818.dat"];
    BOXES["3818.dat"] = [-4, 0, -4, 4, 30, 4]; // a long thin arm, hanging down
    try {
      const h = await figure(line([...I.slice(0, 9), SHOULDER[9], 0, -25], "3005.dat"));
      h.ed.grid = { ...h.ed.grid, collide: true };
      const blocked = vi.fn();
      h.ed.onBlocked = blocked;
      h.ed.setJoint(-90, 0);
      await h.settle();
      const value = h.ed.selectionProperties()!.joints![0].value;
      // (The hand, out in front, reaches it first.)
      expect(value).toBeGreaterThan(-90);
      expect(value).toBeLessThan(0);
      expect(blocked).toHaveBeenCalledOnce();
      handInArm(h).forEach((v) => expect(v).toBeCloseTo(0, 6));
    } finally {
      if (was) BOXES["3818.dat"] = was;
      else delete BOXES["3818.dat"];
    }
  });

  it("a bar held in both hands: the shoulders can't turn on their own, the bar can turn in a hand", async () => {
    // The left arm and hand too, and a bar whose ports are where the two hands grip.
    const shoulderL = placeOf("Left Shoulder");
    const handL = compose(shoulderL, placeOf("Left Wrist"));
    const grip = minifigConnectors("Minifig Hand").find((c) => c.kind === "grip")!;
    const h = await figure(line(shoulderL, "3819.dat"), line(handL, "3820.dat"), line(I, "bar.dat"));
    h.viewer.ports["bar.dat"] = [ARM_HAND, handL].map((m) => ({ kind: "bar" as const, m: compose(m, grip.m) }));
    h.ed.select([h.id(1)]);
    await h.settle();
    const shoulder = h.ed.selectionProperties()!.joints!.find((j) => j.name === "Right Shoulder")!;
    expect(shoulder.turns).toBe(false);
    h.ed.setJoint(-90, 0);
    await h.settle();
    expectAt(h.refs()[1].m, SHOULDER); // not turned
    h.ed.select([h.id(5)]);
    expect(h.ed.selectionProperties()!.joints!.map((j) => [j.name, j.turns])).toEqual([
      ["Grip", false],
      ["Grip", false],
    ]);
  });
});

describe("minifig poses", () => {
  it("any part of a figure selected: the poses; Arms Forward raises its arm, one undo step", async () => {
    const h = await figure(line([...I.slice(0, 9), 200, 0, 0], "3001.dat"));
    h.ed.select([h.id(2)]); // the hand
    expect(h.ed.selectionProperties()!.poses!.map((p) => p.name)).toEqual(["Stand", "Arms Forward", "Wave", "Walk", "Sit", "Hands Turned"]);
    h.ed.poseMinifig("Arms Forward");
    await h.settle();
    expect(h.ed.history.undoLabel).toBe("Pose Minifig");
    h.ed.select([h.id(1)]);
    expect(h.ed.selectionProperties()!.joints![0].value).toBe(-45);
    handInArm(h).forEach((v) => expect(v).toBeCloseTo(0, 6));
    expect(h.refs()[0].m).toEqual(I);
    // Stand puts it back.
    h.ed.poseMinifig("Stand");
    await h.settle();
    expectAt(h.refs()[1].m, SHOULDER);
    expectAt(h.refs()[2].m, ARM_HAND);
    // A brick that isn't part of a figure: none.
    h.ed.select([h.id(3)]);
    expect(h.ed.selectionProperties()!.poses).toBeNull();
  });
});

describe("a shortcut assembly posed in place", () => {
  /** The model with shortcut `file`, selected and its movement read. */
  async function shortcut(file: string): Promise<Harness> {
    const h = await model(line(I, file));
    h.ed.select([h.id(0)]);
    for (let k = 0; k < 3; k++) {
      h.ed.selectionProperties(); // starts reading it
      await h.settle();
    }
    return h;
  }

  it("its joints are its pieces' that turn; posed, it is a pose subfile counted as the shortcut, its hand going round with its arm", async () => {
    const h = await shortcut("sc.dat");
    const movement = h.ed.selectionProperties()!.movement!;
    expect(movement.joints.map((j) => [j.name, j.value])).toEqual([
      ["Right Shoulder", 0],
      ["Right Wrist", 0],
    ]);
    expect(movement.shapes).toEqual([{ part: "sc.dat", values: [0, 0] }]);
    h.ed.setPose(-90, 0);
    await h.settle();
    expect(h.refs()[0].file).toBe("sc-pose-1.ldr");
    expect(h.ed.selectionProperties()!.file).toBe("sc.dat");
    expect(readPose(h.ed.doc.files.find((f) => f.name === "sc-pose-1.ldr")!)).toEqual({ part: "sc.dat", values: [-90, 0] });
    const [torso, arm, hand] = h.refs("sc-pose-1.ldr");
    expectAt(torso.m, I);
    expect(arm.m).not.toEqual(SHOULDER);
    expect(arm.m.slice(9)).toEqual(SHOULDER.slice(9).map((v) => expect.closeTo(v, 4)));
    expectAt(hand.m, compose(arm.m, placeOf("Right Wrist")));
    expect(h.ed.selectionProperties()!.movement!.joints.map((j) => j.value)).toEqual([-90, 0]);
    // Back: the shortcut as the library has it.
    h.ed.setPose(0, 0);
    await h.settle();
    expect(h.refs()[0].file).toBe("sc.dat");
    expect(h.ed.doc.files.map((f) => f.name)).not.toContain("sc-pose-1.ldr");
  });

  it("pieces that don't join: not movable", async () => {
    const h = await shortcut("bb.dat");
    expect(h.ed.selectionProperties()!.movement).toBeNull();
  });
});
