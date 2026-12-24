// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import { at, ldr, open, type Harness } from "./harness";
import { readPose } from "@core/move/poseFile";
import { turn } from "@core/move/hinges";
import { compose } from "@core/ldraw/matrix";

/**
 * A made-up cylinder: its shapes x-f1 (retracted) and x-f2 (extended: the
 * rod 68 LDU further up), and x.dat a "~Moved to" stub of the first.
 */
const LIBRARY = new Map<string, string>([
  ["x.dat", ldr("0 ~Moved to x-f1", "0 Name: x.dat", "1 16 0 0 0 1 0 0 0 1 0 0 0 1 x-f1.dat")],
  ["x-f1.dat", ldr("0 Made-up Cylinder (Retracted)", "0 Name: x-f1.dat", at(16, 0, 0, 0, "body.dat"), at(0, 0, -120, 0, "rod.dat"))],
  ["x-f2.dat", ldr("0 Made-up Cylinder (Extended)", "0 Name: x-f2.dat", at(16, 0, 0, 0, "body.dat"), at(0, 0, -188, 0, "rod.dat"))],
  // A made-up shock absorber: its rod 40 further out, and its spring drawn twice as long (y 0 to 16, not 8).
  ["y-f1.dat", ldr("0 Made-up Shock (Short)", at(16, 0, 0, 0, "tube.dat"), at(0, 0, -40, 0, "rod.dat"), at(15, 0, 0, 0, "sp-f1.dat"))],
  [
    "y-f2.dat",
    ldr("0 Made-up Shock (Long)", at(16, 0, 0, 0, "tube.dat"), at(0, 0, -80, 0, "rod.dat"), "1 15 0 0 0 1 0 0 0 2 0 0 0 1 sp-f2.dat"),
  ],
  // A hinge of the table (built here: a base, and a top that turns about X at y 10).
  ["3937c01.dat", ldr("0 Hinge 1 x 2", at(16, 0, 0, 0, "3937.dat"), at(16, 0, 0, 0, "3938.dat"))],
  // A cupboard of the table: its body, and two doors of one piece (the right turned over).
  [
    "2042c01.dat",
    ldr(
      "0 Cupboard with Doors",
      at(16, 0, 0, 0, "2042.dat"),
      at(16, -52, 135, -16, "2043.dat"),
      "1 16 52 135 -16 -1 0 0 0 -1 0 0 0 1 2043.dat",
    ),
  ],
]);

/** A model with the cylinder (as `file`) and a brick, the cylinder selected and its movement read. */
async function cylinder(file = "x.dat", ...more: string[]): Promise<Harness> {
  const h = await open(ldr(at(4, 0, 0, 0, file), at(1, 80, 0, 0, "3001.dat"), ...more));
  h.ed.partTexts = async (names) => new Map(names.map((n) => [n, LIBRARY.get(n) ?? null]));
  h.ed.select([h.id(0)]);
  h.ed.selectionProperties(); // starts reading it
  await h.settle();
  h.ed.selectionProperties();
  await h.settle();
  return h;
}

const poseFiles = (h: Harness) => h.ed.doc.files.filter((f) => f.name.includes("-pose-")).map((f) => f.name);
const rodY = (h: Harness) => h.refs(h.refs()[0].file).find((r) => r.file === "rod.dat")!.m[10];

describe("posing a movable part", () => {
  it("reads its movement from its shapes: a stub is its first shape", async () => {
    const h = await cylinder();
    expect(h.ed.selectionProperties()!.movement).toEqual({
      joints: [{ name: "Movement", unit: "LDU", min: 0, max: 68, value: 0 }],
      shapes: [
        { part: "x-f1.dat", values: [0] },
        { part: "x-f2.dat", values: [68] },
      ],
    });
    // A handle on it, its way drawn.
    expect(h.viewer.pathHandles.points).toHaveLength(1);
  });

  it("a shape placed as it is: its own value", async () => {
    const h = await cylinder("x-f2.dat");
    expect(h.ed.selectionProperties()!.movement!.joints[0].value).toBe(68);
  });

  it("between its shapes: a pose subfile; at one, the library's shape and the subfile gone; each one undo step", async () => {
    const h = await cylinder();
    h.ed.setPose(30);
    await h.settle();
    expect(h.refs()[0].file).toBe("x-pose-1.ldr");
    expect(readPose(h.ed.doc.files.find((f) => f.name === "x-pose-1.ldr")!)).toEqual({ part: "x-f1.dat", values: [30] });
    expect(rodY(h)).toBe(-150);
    expect(h.ed.history.undoLabel).toBe("Move Pieces");
    expect(h.ed.selectionProperties()!.movement!.joints[0].value).toBe(30);
    expect(h.ed.selectionProperties()!.file).toBe("x-f1.dat");

    h.ed.setPose(50);
    await h.settle();
    expect(poseFiles(h)).toEqual(["x-pose-1.ldr"]);
    expect(rodY(h)).toBe(-170);

    h.ed.setPose(500); // kept within its range: extended
    await h.settle();
    expect(h.refs()[0].file).toBe("x-f2.dat");
    expect(poseFiles(h)).toEqual([]);

    h.ed.undo();
    await h.settle();
    expect(rodY(h)).toBe(-170);
    h.ed.undo();
    await h.settle();
    expect(rodY(h)).toBe(-150);
    h.ed.undo();
    await h.settle();
    expect(h.refs()[0].file).toBe("x.dat");
    expect(poseFiles(h)).toEqual([]);
    expect(h.ed.selection.has(h.id(0))).toBe(true);
  });

  it("dragged: shown as it goes, one undo step at the end; or put back", async () => {
    const h = await cylinder();
    for (const v of [10, 20, 40]) h.ed.previewPose(v);
    await h.settle();
    expect(rodY(h)).toBe(-160);
    expect(poseFiles(h)).toEqual(["x-pose-1.ldr"]);
    h.ed.endPose(true);
    expect(h.ed.history.undoLabel).toBe("Move Pieces");
    h.ed.undo();
    await h.settle();
    expect(h.refs()[0].file).toBe("x.dat");
    expect(poseFiles(h)).toEqual([]);

    h.ed.previewPose(25);
    h.ed.endPose(false);
    await h.settle();
    expect(h.refs()[0].file).toBe("x.dat");
    expect(poseFiles(h)).toEqual([]);
    expect(h.ed.history.canRedo).toBe(true); // (put back without becoming a step)
  });

  it("a hinge from the table: turned about its pin, a pose subfile counted as the hinge", async () => {
    const h = await cylinder("3937c01.dat");
    const movement = h.ed.selectionProperties()!.movement!;
    const joint = movement.joints[0];
    expect([joint.unit, joint.min, joint.max, joint.value]).toEqual(["deg", 0, 90, 0]);
    expect(movement.shapes).toEqual([{ part: "3937c01.dat", values: [0] }]);
    h.ed.setPose(45);
    await h.settle();
    expect(h.refs()[0].file).toBe("3937c01-pose-1.ldr");
    expect(h.ed.selectionProperties()!.file).toBe("3937c01.dat");
    const top = h.refs("3937c01-pose-1.ldr").find((r) => r.file === "3938.dat")!;
    turn([1, 0, 0], 45, [0, 10, 0]).forEach((v, k) => expect(top.m[k]).toBeCloseTo(v, 5));
    // Back to 0: the hinge as the library has it.
    h.ed.setPose(0);
    await h.settle();
    expect(h.refs()[0].file).toBe("3937c01.dat");
    expect(poseFiles(h)).toEqual([]);
  });

  it("a brick on the hinge's top (on its studs) turns with it; one beside it stays; back at 0, back where it was", async () => {
    const h = await cylinder("3937c01.dat", at(1, 0, -24, 0, "3005.dat"));
    h.viewer.studs["3938.dat"] = [[1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]]; // one stud, on the top's top
    h.ed.setPose(90);
    await h.settle();
    const brick = h.refs()[2];
    const want = compose(turn([1, 0, 0], 90, [0, 10, 0]), [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -24, 0]);
    want.forEach((v, k) => expect(brick.m[k]).toBeCloseTo(v, 5));
    expect(h.refs()[1].m.slice(9)).toEqual([80, 0, 0]);
    expect(h.ed.history.undoLabel).toBe("Move Pieces");
    h.ed.setPose(0);
    await h.settle();
    expect(h.refs()[2].m).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -24, 0]);
    h.ed.undo();
    h.ed.undo();
    await h.settle();
    expect(h.refs()[2].m).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -24, 0]);
  });

  it("a part with several joints: each posed on its own, one pose subfile; a shape's button puts them all back", async () => {
    const h = await cylinder("2042c01.dat");
    const movement = h.ed.selectionProperties()!.movement!;
    expect(movement.joints.map((j) => [j.name, j.min, j.max, j.value])).toEqual([
      ["Left Door", 0, 120, 0],
      ["Right Door", 0, 120, 0],
    ]);
    h.ed.setPose(90, 1);
    await h.settle();
    expect(h.refs()[0].file).toBe("2042c01-pose-1.ldr");
    h.ed.setPose(30, 0);
    await h.settle();
    expect(poseFiles(h)).toEqual(["2042c01-pose-1.ldr"]);
    expect(readPose(h.ed.doc.files.find((f) => f.name === "2042c01-pose-1.ldr")!)).toEqual({ part: "2042c01.dat", values: [30, 90] });
    expect(h.ed.selectionProperties()!.movement!.joints.map((j) => j.value)).toEqual([30, 90]);
    h.ed.setPoseShape("2042c01.dat");
    await h.settle();
    expect(h.refs()[0].file).toBe("2042c01.dat");
    expect(poseFiles(h)).toEqual([]);
  });

  it("a spring: the first shape's drawing, stretched between where its ends are", async () => {
    const h = await cylinder("y-f1.dat");
    h.ed.setPose(20);
    await h.settle();
    const spring = h.refs("y-pose-1.ldr").find((r) => r.file.startsWith("sp-"))!;
    // Half way: from y 0 to 12 (the fake viewer draws every piece 8 high), not either shape's drawing as it is.
    expect(spring.file).toBe("sp-f1.dat");
    expect(spring.m[4]).toBeCloseTo(1.5, 6);
    expect(spring.m[10]).toBeCloseTo(0, 6);
  });

  it("with collision detection: its pieces stop where they'd go into another part, however they're posed", async () => {
    // A 1 x 1 brick over the rod (y -170 to -146): the rod (8 high, from y -120 - v) reaches it past v 26 (27 with collision's 1 LDU of slack).
    const h = await cylinder("x.dat", at(1, 0, -170, 0, "3005.dat"));
    h.ed.grid = { ...h.ed.grid, collide: true };
    const blocked = vi.fn();
    h.ed.onBlocked = blocked;
    h.ed.setPose(68);
    await h.settle();
    const value = h.ed.selectionProperties()!.movement!.joints[0].value;
    expect(value).toBeGreaterThan(26);
    expect(value).toBeLessThanOrEqual(27);
    expect(blocked).toHaveBeenCalledOnce();
    // Its extended shape, and a drag: the same, and not through the brick to the far side of it.
    h.ed.undo();
    await h.settle();
    h.ed.setPoseShape("x-f2.dat");
    await h.settle();
    expect(h.ed.selectionProperties()!.movement!.joints[0].value).toBe(value);
    h.ed.undo();
    await h.settle();
    h.ed.previewPose(66);
    h.ed.endPose(true);
    await h.settle();
    expect(h.ed.selectionProperties()!.movement!.joints[0].value).toBe(value);
    expect(blocked).toHaveBeenCalledTimes(2);
    // Off: all the way.
    h.ed.grid = { ...h.ed.grid, collide: false };
    h.ed.setPose(68);
    await h.settle();
    expect(h.refs()[0].file).toBe("x-f2.dat");
  });

  it("a part with no shapes, or several selected: no movement", async () => {
    const h = await cylinder();
    h.ed.select([h.id(1)]);
    h.ed.selectionProperties();
    await h.settle();
    expect(h.ed.selectionProperties()!.movement).toBeNull();
    h.ed.select([h.id(0), h.id(1)]);
    expect(h.ed.selectionProperties()!.movement).toBeNull();
    h.ed.setPose(30);
    await h.settle();
    expect(poseFiles(h)).toEqual([]);
  });
});
