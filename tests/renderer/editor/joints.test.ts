// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";
import { Vector3 } from "three";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import type { LdrawRay } from "@render/Viewer";
import { ldr, open, type Harness } from "./harness";
import type { Mat } from "@core/document/Document";
import { compose, transformPoint } from "@core/ldraw/matrix";
import { MINIFIG_JOINTS } from "@core/connect/minifig";

/** Made-up library texts: what the table goes by is the description. */
const LIBRARY = new Map<string, string>([
  ["973.dat", ldr("0 Minifig Torso", "0 Name: 973.dat")],
  ["3818.dat", ldr("0 Minifig Arm Right", "0 Name: 3818.dat")],
  ["3820.dat", ldr("0 Minifig Hand", "0 Name: 3820.dat")],
  ["3001.dat", ldr("0 Brick  2 x  4", "0 Name: 3001.dat")],
]);

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const placeOf = (name: string) => MINIFIG_JOINTS.find((j) => j.name === name)!.place;
const SHOULDER = placeOf("Right Shoulder");
const ARM_HAND = compose(SHOULDER, placeOf("Right Wrist"));

/** A reference line placed by `m`. */
const line = (m: Mat, file: string) => `1 4 ${m.slice(9).join(" ")} ${m.slice(0, 9).join(" ")} ${file}`;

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
  drag(ray: LdrawRay, free: boolean): void;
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

  it("an arm dragged out of its shoulder takes its hand; a torso takes the whole figure", async () => {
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
    expect(x(2)).toBeCloseTo(ARM_HAND[9] - 100, 6);

    h.ed.undo();
    await h.settle();
    h.ed.select([h.id(0)]);
    d.start(new Vector3(0, 0, 0), down(0, 0), String(h.id(0)));
    d.drag(down(300, 0), false);
    d.end(true);
    await h.settle();
    expect([0, 1, 2].map((i) => Math.round(x(i)))).toEqual([300, Math.round(SHOULDER[9] + 300), Math.round(ARM_HAND[9] + 300)]);
    expect(x(3)).toBe(0); // the brick isn't joined to it
  });
});
