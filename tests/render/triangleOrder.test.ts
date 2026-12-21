// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { BufferAttribute, BufferGeometry, Matrix4, OrthographicCamera, PerspectiveCamera, Vector3 } from "three";
import { ORDER_DIRECTIONS, TriangleOrder, eyeIn, nearestDirection } from "@render/triangleOrder";

/** Three triangles, one in each plane z = 0, 10 and 20, listed in that order after a leading one left out of the draw range. */
function layers() {
  const z = [99, 0, 10, 20];
  const positions = new Float32Array(z.flatMap((d) => [0, 0, d, 1, 0, d, 0, 1, d]));
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(positions, 3));
  g.setIndex(Array.from({ length: 12 }, (_, i) => i));
  g.setDrawRange(3, 9);
  g.computeBoundingSphere();
  return g;
}

/** The z of each triangle, in the order drawn. */
function drawnZ(g: BufferGeometry) {
  const index = g.index!;
  const position = g.getAttribute("position");
  const out: number[] = [];
  for (let i = g.drawRange.start; i < g.drawRange.start + g.drawRange.count; i += 3) out.push(position.getZ(index.getX(i)));
  return out;
}

describe("TriangleOrder", () => {
  it("draws the part's triangles back to front, from either side", () => {
    const g = layers();
    const order = new TriangleOrder(g);
    // Only the draw range's triangles, now the whole of the geometry's own index.
    expect(g.drawRange).toEqual({ start: 0, count: 9 });
    order.seenFrom(new Vector3(0, 0, 100));
    expect(drawnZ(g)).toEqual([0, 10, 20]);
    order.seenFrom(new Vector3(0, 0, -100));
    expect(drawnZ(g)).toEqual([20, 10, 0]);
  });

  it("rewrites the index only when the nearest direction changes", () => {
    const g = layers();
    const order = new TriangleOrder(g);
    order.seenFrom(new Vector3(0, 0, 100));
    const version = order.index.version;
    order.seenFrom(new Vector3(0.01, 0, 100));
    expect(order.index.version).toBe(version);
    order.seenFrom(new Vector3(0, 0, -100));
    expect(order.index.version).toBeGreaterThan(version);
  });

  it("has directions spread over the whole sphere", () => {
    const seen = new Set<number>();
    for (const v of [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ])
      seen.add(nearestDirection(v[0], v[1], v[2]));
    expect(seen.size).toBe(6);
    expect(Math.max(...seen)).toBeLessThan(ORDER_DIRECTIONS);
  });

  it("finds the camera in a part's own space; an orthographic camera far along its view", () => {
    const world = new Matrix4().makeTranslation(10, 0, 0).multiply(new Matrix4().makeRotationY(Math.PI / 2));
    const p = new PerspectiveCamera();
    p.position.set(10, 0, 50);
    p.updateMatrixWorld();
    const eye = eyeIn(world, p, new Vector3());
    // The part is turned a quarter round y: the camera, in front of it in z, is along -x of the part.
    expect(eye.x).toBeCloseTo(-50);
    expect(eye.z).toBeCloseTo(0);
    const o = new OrthographicCamera();
    o.position.set(10, 0, 50);
    o.updateMatrixWorld();
    expect(eyeIn(world, o, new Vector3()).x).toBeLessThan(-1e4);
  });
});
