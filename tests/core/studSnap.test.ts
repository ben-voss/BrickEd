// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { compose, IDENTITY, inverse, transformPoint } from "../../src/core/ldraw/matrix";
import { isSnapStud, snapToStuds, socketsOf, type Vec3 } from "../../src/core/ldraw/studSnap";

const at = (x: number, y: number, z: number, r: readonly number[] = IDENTITY) => [...r.slice(0, 9), x, y, z];
const close = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6));

/** A brick w x d studs, as LDraw draws them: origin at the middle of its top, studs on top at y 0. */
function brick(w: number, d: number, height = 24) {
  const studs: number[][] = [];
  for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) studs.push(at((i - (w - 1) / 2) * 20, 0, (j - (d - 1) / 2) * 20));
  const min: Vec3 = [-w * 10, -4, -d * 10];
  const max: Vec3 = [w * 10, height, d * 10];
  return { studs, sockets: socketsOf(min, max, studs), handle: [0, height, 0] as Vec3 };
}

describe("inverse and transformPoint", () => {
  it("undo a transform", () => {
    const m = [0, 0, 1, 0, 1, 0, -1, 0, 0, 10, -24, 30];
    close(compose(inverse(m), m), IDENTITY);
    close(transformPoint(inverse(m), transformPoint(m, [1, 2, 3])), [1, 2, 3]);
    const scaled = [2, 0, 0, 0, 3, 0, 0, 0, 4, 1, 2, 3];
    close(compose(scaled, inverse(scaled)), IDENTITY);
  });
});

describe("socketsOf", () => {
  it("puts sockets under a brick's studs", () => {
    expect(brick(2, 4).sockets).toEqual({ xs: [-10, 10], zs: [-30, -10, 10, 30], y: 24 });
    expect(brick(1, 1).sockets).toEqual({ xs: [0], zs: [0], y: 24 });
  });
  it("lines up with the bounds without studs (a tile), and gives a part narrower than a stud one socket", () => {
    expect(socketsOf([-20, 0, -10], [20, 8, 10], [])).toEqual({ xs: [-10, 10], zs: [0], y: 8 });
    expect(socketsOf([-4, -8, -4], [4, 0, 4], [])).toEqual({ xs: [0], zs: [0], y: 0 });
  });
  it("follows the studs where they are off the bounds' middle", () => {
    // A 1 x 2 plate with a clip sticking out at one side: its bounds run 6 LDU further, its studs don't.
    const s = socketsOf([-20, -4, -10], [26, 8, 10], [at(-10, 0, 0), at(10, 0, 0)]);
    expect(s.xs).toEqual([-10, 10]);
  });
});

describe("snapToStuds", () => {
  const below = brick(2, 4);

  it("stands a 1 x 1 brick on the stud nearest the pointer", () => {
    const one = brick(1, 1);
    const snap = snapToStuds({ ...one, m: IDENTITY }, below.studs, [12, 0, 28])!;
    expect(snap.m).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, 10, -24, 30]);
    expect(below.studs[snap.stud].slice(9)).toEqual([10, 0, 30]);
  });

  it("centres a bigger part on the pointer, a whole stud at a time", () => {
    const two = brick(2, 2);
    expect(snapToStuds({ ...two, m: IDENTITY }, below.studs, [3, 0, 2])!.m.slice(9)).toEqual([0, -24, 0]);
    expect(snapToStuds({ ...two, m: IDENTITY }, below.studs, [3, 0, 14])!.m.slice(9)).toEqual([0, -24, 20]);
    // Hanging off the end: still on the last studs.
    expect(snapToStuds({ ...two, m: IDENTITY }, below.studs, [0, 0, 39])!.m.slice(9)).toEqual([0, -24, 40]);
  });

  it("takes the studs at the height pointed at: down in a well, not on its rim; not on a side", () => {
    // A train bogie's: studs along its sides at the top, four down a 16 LDU deep well between them,
    // and one sticking out sideways (X out) at an end.
    const side = [0, -1, 0, 1, 0, 0, 0, 0, 1];
    const studs = [
      ...[-20, 0, 20].flatMap((z) => [at(-30, 0, z), at(30, 0, z)]),
      ...[-20, 20].flatMap((z) => [at(-10, 16, z), at(10, 16, z)]),
      at(58, 34, 0, side),
    ];
    // A 1 x 2 brick pointed at a well's stud: down on the well's two, not on the rim with its end over the well.
    const two = brick(2, 1);
    expect(snapToStuds({ ...two, m: IDENTITY }, studs, [10, 16, 20])!.m.slice(9)).toEqual([0, -8, 20]);
    // Pointed at the rim: on it.
    expect(snapToStuds({ ...two, m: IDENTITY }, studs, [30, -4, 20])!.m[10]).toBe(-24);
    // A 2 x 2 by its middle, pointed between the well's studs: in the well, not on the stud on the side.
    expect(snapToStuds({ ...brick(2, 2), m: IDENTITY }, studs, [0, 16, 10])!.m[10]).toBe(-8);
    // A 2 x 6 brick, along the well, pointed at a stud of it: on all four, not one row on them and one in the rim.
    const long = snapToStuds({ ...brick(2, 6), m: IDENTITY }, studs, [10, 16, 20])!.m;
    expect(long.slice(9, 11)).toEqual([0, -8]);
  });

  it("keeps the part's quarter turn, and takes on the studs' own", () => {
    const turned = [0, 0, 1, 0, 1, 0, -1, 0, 0];
    const two = brick(1, 2);
    expect(snapToStuds({ ...two, m: at(0, 0, 0, turned) }, below.studs, [0, 0, 0])!.m.slice(0, 9)).toEqual(turned);
    // On a brick turned 30°: the part turns with it.
    const c = Math.cos(Math.PI / 6),
      s = Math.sin(Math.PI / 6);
    const yaw = [c, 0, s, 0, 1, 0, -s, 0, c];
    const studs = below.studs.map((st) => compose(at(0, 0, 0, yaw), st));
    close(snapToStuds({ ...two, m: IDENTITY }, studs, [0, 0, 0])!.m.slice(0, 9), yaw);
  });

  it("goes on a stud that points sideways (a SNOT brick's), its underside against the side", () => {
    // A stud at x 20 pointing along +X: its -Y is +X.
    const side = [0, -1, 0, 1, 0, 0, 0, 0, 1, 20, -12, 0];
    const one = brick(1, 1);
    const m = snapToStuds({ ...one, m: IDENTITY }, [side], [20, -12, 0])!.m;
    close(transformPoint(m, [0, 24, 0]), [20, -12, 0]); // the socket on the stud
    close([m[1], m[4], m[7]], [-1, 0, 0]); // up (-Y) along the stud (+X)
  });

  it("passes over places that aren't free, for the next nearest within reach", () => {
    const one = brick(1, 1);
    const taken = (m: number[]) => m[9] === 10 && m[11] === 30;
    const snap = snapToStuds({ ...one, m: IDENTITY }, below.studs, [12, 0, 28], (m) => !taken(m))!;
    expect(snap.m.slice(9)).not.toEqual([10, -24, 30]);
    expect(Math.hypot(snap.m[9] - 10, snap.m[11] - 30)).toBe(20); // a neighbouring stud
    expect(snapToStuds({ ...one, m: IDENTITY }, below.studs, [12, 0, 28], () => false)).toBeNull();
  });

  it("gives nothing without studs", () => {
    expect(snapToStuds({ ...brick(1, 1), m: IDENTITY }, [], [0, 0, 0])).toBeNull();
  });
});

describe("isSnapStud", () => {
  it("takes the studs bricks go on, under old names too, and not tubes or Duplo", () => {
    for (const n of ["stud.dat", "STUD2.DAT", "stud2a.dat", "studa.dat", "stud10.dat", "stu22.dat", "stu2a.dat"])
      expect(isSnapStud(n)).toBe(true);
    for (const n of ["stud3.dat", "stud4.dat", "stud4a.dat", "stud20.dat", "stud14.dat", "studline.dat", "4-4cyli.dat"])
      expect(isSnapStud(n)).toBe(false);
  });
});
