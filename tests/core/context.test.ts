// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument } from "@core/document/io";
import { flatten } from "@core/document/flatten";
import { findFile, refsOf } from "@core/document/Document";
import { childInContext, contextKey, directionInContext, directionInModel, pointInContext, resolveContext } from "@core/document/context";
import { RemoveRefs } from "@core/document/history";

// main: a car (moved 100 along X), a loose brick
// car:  a wheel set (turned 90° about Y, moved 20 down), a plate
// wheels: two wheels
const TEXT = [
  "0 FILE main.ldr",
  "1 16 100 0 0 1 0 0 0 1 0 0 0 1 car.ldr",
  "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
  "0 FILE car.ldr",
  "1 16 0 20 0 0 0 1 0 1 0 -1 0 0 wheels.ldr",
  "1 1 0 0 0 1 0 0 0 1 0 0 0 1 3020.dat",
  "0 FILE wheels.ldr",
  "1 0 10 0 0 1 0 0 0 1 0 0 0 1 3641.dat",
  "1 0 -10 0 0 1 0 0 0 1 0 0 0 1 3641.dat",
  "",
].join("\r\n");

function setup() {
  const doc = parseDocument(TEXT, "main.ldr");
  const [car, brick] = refsOf(doc.files[0]);
  const [wheels, plate] = refsOf(findFile(doc, "car.ldr")!);
  const [w1, w2] = refsOf(findFile(doc, "wheels.ldr")!);
  return { doc, car, brick, wheels, plate, w1, w2 };
}

describe("editing context", () => {
  it("resolves a path to its file and transform, down the tree", () => {
    const { doc, car, wheels } = setup();
    expect(resolveContext(doc, []).file.key).toBe("main.ldr");

    const inCar = resolveContext(doc, [car.id]);
    expect(inCar.file.key).toBe("car.ldr");
    expect(inCar.m.slice(9)).toEqual([100, 0, 0]);

    const inWheels = resolveContext(doc, [car.id, wheels.id]);
    expect(inWheels.file.key).toBe("wheels.ldr");
    expect(inWheels.refs.map((r) => r.id)).toEqual([car.id, wheels.id]);
    expect(inWheels.m.slice(9)).toEqual([100, 20, 0]);
  });

  it("stops at what's still valid: a part, a missing reference, a deleted submodel", () => {
    const { doc, car, brick, wheels } = setup();
    expect(resolveContext(doc, [brick.id]).refs).toHaveLength(0); // a part, not a submodel
    expect(resolveContext(doc, [car.id, 999]).refs).toHaveLength(1);
    new RemoveRefs("Delete", [wheels.id]).apply(doc);
    expect(resolveContext(doc, [car.id, wheels.id]).refs).toHaveLength(1);
  });

  it("maps drawn copies to the reference they belong to in the context", () => {
    const { doc, car, brick, wheels, plate, w1 } = setup();
    const keys = flatten(doc).placements.map((p) => p.key);
    const wheelKey = `${car.id}/${wheels.id}/${w1.id}`;
    expect(keys).toContain(wheelKey);

    expect(childInContext(wheelKey, [])).toBe(car.id); // the main model: the whole car
    expect(childInContext(wheelKey, [car.id])).toBe(wheels.id); // in the car: the wheel set
    expect(childInContext(wheelKey, [car.id, wheels.id])).toBe(w1.id); // in the wheels: the wheel
    expect(childInContext(`${car.id}/${plate.id}`, [car.id, wheels.id])).toBeNull(); // outside
    expect(childInContext(String(brick.id), [car.id])).toBeNull();
    expect(contextKey([])).toBeNull();
    expect(contextKey([car.id, wheels.id])).toBe(`${car.id}/${wheels.id}`);
  });

  it("turns model directions and points into the context's own space", () => {
    const { doc, car, wheels } = setup();
    const { m } = resolveContext(doc, [car.id, wheels.id]);
    // The wheels are turned 90° about Y: the model's +X is their +Z, and its up is their up.
    const x = directionInContext(m, [1, 0, 0]).map((v) => Math.round(v));
    expect(x).toEqual([0, 0, 1]);
    expect(directionInContext(m, [0, -1, 0]).map((v) => Math.round(v))).toEqual([0, -1, 0]);
    // The context's origin is at (100, 20, 0) in the model.
    expect(pointInContext(m, [100, 20, 0]).map((v) => Math.round(v))).toEqual([0, 0, 0]);
    expect(pointInContext(m, [100, 0, 0]).map((v) => Math.round(v))).toEqual([0, -20, 0]);
  });

  it("turns directions and points into a mirrored, scaled or skewed context by its inverse", () => {
    const round = (v: number[]) => v.map((x) => Math.round(x * 1000) / 1000 + 0);
    // Mirrored across X, at (200, 0, 0).
    const mirrored = [-1, 0, 0, 0, 1, 0, 0, 0, 1, 200, 0, 0];
    expect(round(directionInContext(mirrored, [1, 0, 0]))).toEqual([-1, 0, 0]);
    expect(round(pointInContext(mirrored, [220, 0, 0]))).toEqual([-20, 0, 0]);
    // Twice the size: lengths in its own units are half.
    const double = [2, 0, 0, 0, 2, 0, 0, 0, 2, -200, 0, 0];
    expect(round(directionInContext(double, [40, 0, 0]))).toEqual([20, 0, 0]);
    expect(round(pointInContext(double, [-160, -48, 0]))).toEqual([20, -24, 0]);
    // Skewed (X leans into Y): back and forth gives the same point.
    const skewed = [1, 0.5, 0, 0, 1, 0, 0, 0, 3, 10, 20, 30];
    const p: [number, number, number] = [7, -3, 11];
    expect(round(directionInModel(skewed, directionInContext(skewed, p)))).toEqual(p);
    const local = pointInContext(skewed, p);
    expect(round(directionInModel(skewed, local).map((v, i) => v + skewed[9 + i]))).toEqual(p);
  });

  it("won't go into a copy placed flattened", () => {
    const doc = parseDocument(
      ["0 FILE main.ldr", "1 16 0 0 0 1 0 0 0 0 0 0 0 1 car.ldr", "0 FILE car.ldr", "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat", ""].join(
        "\r\n",
      ),
      "main.ldr",
    );
    const [car] = refsOf(doc.files[0]);
    const r = resolveContext(doc, [car.id]);
    expect(r.refs).toEqual([]);
    expect(r.file.key).toBe("main.ldr");
  });
});
