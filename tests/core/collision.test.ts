// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { collide, Obstacles, type Solid } from "../../src/core/ldraw/collision";

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** A brick w x d studs (body without studs: origin at the middle of its top). */
const brick = (w: number, d: number, x: number, y: number, z: number, r = IDENTITY): Solid => ({
  body: { min: [-w * 10, 0, -d * 10], max: [w * 10, 24, d * 10] },
  m: [...r, x, y, z],
});

describe("collide", () => {
  it("lets parts touch: stacked, side by side", () => {
    expect(collide(brick(2, 4, 0, 0, 0), brick(2, 4, 0, -24, 0))).toBe(false); // on top
    expect(collide(brick(2, 4, 0, 0, 0), brick(2, 4, 40, 0, 0))).toBe(false); // beside it
    expect(collide(brick(2, 4, 0, 0, 0), brick(1, 1, 10.5, -23.5, 0))).toBe(false); // within the slack
  });
  it("finds parts that go into each other", () => {
    expect(collide(brick(2, 4, 0, 0, 0), brick(2, 4, 10, 0, 0))).toBe(true);
    expect(collide(brick(2, 4, 0, 0, 0), brick(2, 4, 0, -16, 0))).toBe(true); // two plates too low
    expect(collide(brick(2, 4, 0, 0, 0), brick(1, 1, 0, 0, 0))).toBe(true); // inside it
  });
  it("turns boxes: a 1 x 4 turned 45° reaches a brick its bounds would miss only when turned", () => {
    const c = Math.SQRT1_2;
    const turned = [c, 0, c, 0, 1, 0, -c, 0, c];
    // Corner to corner: the turned brick's end pokes into the other.
    expect(collide(brick(1, 4, 0, 0, 0, turned), brick(1, 1, 25, 0, 25))).toBe(true);
    // Beside its long side, clear of it, though inside its axis-aligned bounds.
    expect(collide(brick(1, 4, 0, 0, 0, turned), brick(1, 1, 25, 0, -25))).toBe(false);
  });
});

describe("Obstacles", () => {
  it("finds a collision among many parts, and none where there's room", () => {
    const wall: Solid[] = [];
    for (let i = 0; i < 50; i++) for (let j = 0; j < 50; j++) wall.push(brick(1, 1, i * 20, 0, j * 20));
    const obstacles = new Obstacles(wall);
    expect(obstacles.size).toBe(2500);
    expect(obstacles.hit([brick(2, 2, 510, 0, 510)])).toBe(true);
    expect(obstacles.hit([brick(2, 2, 510, -24, 510)])).toBe(false); // on top
    expect(obstacles.hit([brick(1, 1, 2000, 0, 0), brick(1, 1, 30, 0, 30)])).toBe(true); // one of several
  });
});

describe("shape boxes", () => {
  /** An L of two boxes (x 0..40, z 0..20, and x 0..20, z 20..40), as a corner plate's shape, at x, z. */
  const corner = (x = 0, z = 0): Solid => ({
    body: { min: [0, 0, 0], max: [40, 8, 40], boxes: [0, 0, 0, 40, 8, 20, 0, 0, 20, 20, 8, 40] },
    m: [1, 0, 0, 0, 1, 0, 0, 0, 1, x, 0, z],
  });
  const plate = (x: number, z: number): Solid => ({
    body: { min: [0, 0, 0], max: [20, 8, 20], boxes: [0, 0, 0, 20, 8, 20] },
    m: [1, 0, 0, 0, 1, 0, 0, 0, 1, x, 0, z],
  });

  it("leave the space between them free", () => {
    expect(collide(corner(), plate(20, 20))).toBe(false); // in the corner
    expect(collide(corner(), plate(10, 20))).toBe(true);
    expect(new Obstacles([corner()]).hit([plate(20, 20)])).toBe(false);
    expect(new Obstacles([corner()]).hit([plate(18, 18)])).toBe(true); // 2 LDU in: more than the slack
  });

  it("never collide with no boxes (a pin)", () => {
    const pin: Solid = { body: { min: [0, 0, 0], max: [40, 8, 40], boxes: [] }, m: corner().m };
    expect(collide(pin, corner())).toBe(false);
    expect(new Obstacles([pin]).size).toBe(0);
  });
});
