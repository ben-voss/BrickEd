// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The scene the calibration times: always the same, so one computer's
 * results compare with another's. A town of brick towers on a baseplate, from
 * common library parts: plenty of studs, a few transparent and chrome parts
 * (reflections and refraction), shadows between the towers. Made here, not
 * read from a file, so it needs only the parts.
 */

/** The same numbers every time (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const IDENTITY = "1 0 0 0 1 0 0 0 1";
/** A quarter turn about the vertical. */
const QUARTER = "0 0 1 0 1 0 -1 0 0";

/** Solid colours the towers are built in, and the transparent and chrome ones on top. */
const WALLS = [4, 1, 14, 15, 71, 72, 2, 19, 0, 25, 70];
const TOPS = [47, 36, 41, 43, 46, 383, 334];

/** Towers a side, and the distance between their centres (LDU: 5 studs). */
const TOWERS = 6;
const PITCH = 100;

const line = (colour: number, x: number, y: number, z: number, matrix: string, part: string) =>
  `1 ${colour} ${x} ${y} ${z} ${matrix} ${part}`;

/** The scene as an LDraw file (some 650 parts). */
export function benchmarkScene(): string {
  const rand = random(20261227);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
  const lines = ["0 BrickEd calibration scene", "0 Name: calibration.ldr", "0 Author: BrickEd", "1 2 0 0 0 1 0 0 0 1 0 0 0 1 3811.dat"];
  for (let i = 0; i < TOWERS; i++) {
    for (let j = 0; j < TOWERS; j++) {
      // Each tower's centre is between studs (a multiple of 20 LDU), its 4 x 4 studs inside the 32 x 32 baseplate.
      const cx = -260 + PITCH * i;
      const cz = -260 + PITCH * j;
      const height = 3 + Math.floor(rand() * 10);
      const colour = pick(WALLS);
      for (let k = 0; k < height; k++) {
        // A brick 2 x 4's top is at its origin: the first course sits on the baseplate's top (y = 0, up is -y).
        const y = -24 * (k + 1);
        // Two 2 x 4 bricks a course, crossed course on course; now and then one in another colour.
        const c = () => (rand() < 0.15 ? pick(WALLS) : colour);
        if (k % 2 === 0) {
          lines.push(line(c(), cx, y, cz - 20, IDENTITY, "3001.dat"), line(c(), cx, y, cz + 20, IDENTITY, "3001.dat"));
        } else {
          lines.push(line(c(), cx - 20, y, cz, QUARTER, "3001.dat"), line(c(), cx + 20, y, cz, QUARTER, "3001.dat"));
        }
      }
      // A 4 x 4 plate on top, and round bricks on its corners: transparent or chrome.
      const roof = -24 * height - 8;
      lines.push(line(pick(WALLS), cx, roof, cz, IDENTITY, "3031.dat"));
      for (const [dx, dz] of [
        [-30, -30],
        [30, -30],
        [-30, 30],
        [30, 30],
      ]) {
        if (rand() < 0.6) lines.push(line(pick(TOPS), cx + dx, roof - 24, cz + dz, IDENTITY, "3062b.dat"));
      }
    }
  }
  return lines.join("\n") + "\n";
}
