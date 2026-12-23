// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import { at, ldr, open, type Harness } from "./harness";
import { readPose } from "@core/move/poseFile";

/**
 * A made-up cylinder: its shapes x-f1 (retracted) and x-f2 (extended: the
 * rod 68 LDU further up), and x.dat a "~Moved to" stub of the first.
 */
const LIBRARY = new Map<string, string>([
  ["x.dat", ldr("0 ~Moved to x-f1", "0 Name: x.dat", "1 16 0 0 0 1 0 0 0 1 0 0 0 1 x-f1.dat")],
  ["x-f1.dat", ldr("0 Made-up Cylinder (Retracted)", "0 Name: x-f1.dat", at(16, 0, 0, 0, "body.dat"), at(0, 0, -120, 0, "rod.dat"))],
  ["x-f2.dat", ldr("0 Made-up Cylinder (Extended)", "0 Name: x-f2.dat", at(16, 0, 0, 0, "body.dat"), at(0, 0, -188, 0, "rod.dat"))],
]);

/** A model with the cylinder (as `file`) and a brick, the cylinder selected and its movement read. */
async function cylinder(file = "x.dat"): Promise<Harness> {
  const h = await open(ldr(at(4, 0, 0, 0, file), at(1, 80, 0, 0, "3001.dat")));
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
      unit: "LDU",
      min: 0,
      max: 68,
      value: 0,
      shapes: [
        { part: "x-f1.dat", value: 0 },
        { part: "x-f2.dat", value: 68 },
      ],
    });
    // A handle on it, its way drawn.
    expect(h.viewer.pathHandles.points).toHaveLength(1);
  });

  it("a shape placed as it is: its own value", async () => {
    const h = await cylinder("x-f2.dat");
    expect(h.ed.selectionProperties()!.movement!.value).toBe(68);
  });

  it("between its shapes: a pose subfile; at one, the library's shape and the subfile gone; each one undo step", async () => {
    const h = await cylinder();
    h.ed.setPose(30);
    await h.settle();
    expect(h.refs()[0].file).toBe("x-pose-1.ldr");
    expect(readPose(h.ed.doc.files.find((f) => f.name === "x-pose-1.ldr")!)).toEqual({ part: "x-f1.dat", value: 30 });
    expect(rodY(h)).toBe(-150);
    expect(h.ed.history.undoLabel).toBe("Move Pieces");
    expect(h.ed.selectionProperties()!.movement!.value).toBe(30);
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
