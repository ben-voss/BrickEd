// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { OrthographicCamera, Matrix4, Vector3 } from "three";
import { TransformGizmo } from "@render/TransformGizmo";

/** Where the gizmo's own axis `i` points in the model, once placed and sized. */
function arrow(g: TransformGizmo, i: number): Vector3 {
  g.root.updateMatrixWorld(true);
  const local = new Vector3().setComponent(i, 1);
  return local.transformDirection(g.root.matrixWorld);
}

function place(basis: number[]) {
  const g = new TransformGizmo();
  g.set({ origin: new Vector3(10, 20, 30), basis });
  g.fitTo(new OrthographicCamera(-1, 1, 1, -1), 100, new Matrix4());
  return g;
}

const close = (a: Vector3, b: Vector3) => expect(a.distanceTo(b)).toBeLessThan(1e-6);

describe("TransformGizmo", () => {
  it("points its arrows along a rotated frame's axes", () => {
    const g = place([0, 0, 1, 0, 1, 0, -1, 0, 0]);
    for (const i of [0, 1, 2]) close(arrow(g, i), g.axis(i));
  });

  it("points its arrows along a mirrored frame's axes", () => {
    const g = place([-1, 0, 0, 0, 1, 0, 0, 0, 1]);
    close(arrow(g, 0), new Vector3(-1, 0, 0));
    close(arrow(g, 1), new Vector3(0, 1, 0));
    close(arrow(g, 2), new Vector3(0, 0, 1));
  });

  it("keeps its arrows square and the same length in a scaled or skewed frame", () => {
    const g = place([2, 1, 0, 0, 2, 0, 0, 0, 0.5]);
    close(arrow(g, 0), g.axis(0)); // X as the frame's
    expect(arrow(g, 0).dot(arrow(g, 1))).toBeCloseTo(0);
    expect(arrow(g, 1).dot(g.axis(1))).toBeGreaterThan(0.8); // Y near the frame's, square to X
    expect(arrow(g, 2).dot(g.axis(2))).toBeGreaterThan(0.99);
    const s = g.root.scale;
    expect(Math.abs(s.x)).toBeCloseTo(s.y);
    expect(s.y).toBeCloseTo(s.z);
  });
});
