// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { Group, Mesh, Vector3, type Object3D } from "three";
import { PathHandles } from "@render/PathHandles";
import { TransformGizmo } from "@render/TransformGizmo";

/**
 * Each mesh under `root` as three's renderers sort transparent objects:
 * the render order of its nearest group (groupOrder), then its own.
 */
function drawOrder(root: Object3D): [number, number][] {
  const out: [number, number][] = [];
  const walk = (o: Object3D, group: number) => {
    const g = (o as Group).isGroup ? o.renderOrder : group;
    if ((o as Mesh).isMesh) out.push([g, o.renderOrder]);
    o.children.forEach((c) => walk(c, g));
  };
  walk(root, 0);
  return out;
}

const after = (a: [number, number], b: [number, number]) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

describe("the overlay's draw order", () => {
  it("path and joint handles (their rings and dots) are drawn over every part of the transform gizmo", () => {
    const handles = new PathHandles();
    handles.set([new Vector3(0, 0, 0), new Vector3(10, 0, 0)], null);
    const gizmo = new TransformGizmo();
    const overlay = new Group();
    overlay.add(handles.root, gizmo.root);
    const mine = drawOrder(handles.root);
    const its = drawOrder(gizmo.root);
    expect(mine.length).toBe(4);
    expect(its.length).toBeGreaterThan(0);
    for (const m of mine) for (const g of its) expect(after(m, g)).toBe(true);
  });
});
