// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { compose, IDENTITY, inverse, transformPoint } from "../../src/core/ldraw/matrix";
import {
  DUPLO_STUD,
  isDuploStud,
  isOpenStud,
  isPeg,
  isSnapStud,
  isTube,
  pegsOf,
  snapToStuds,
  snapUnder,
  socketsOf,
  type Vec3,
} from "../../src/core/ldraw/studSnap";
import { geometriesOf } from "./libraryPorts";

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
  it("fills a footprint a whole number of studs across, where the studs are half a stud off it (a jumper)", () => {
    // A 1 x 3 plate with two studs, between the three places studs go in underneath.
    expect(socketsOf([-30, -4, -10], [30, 8, 10], [at(-10, 0, 0), at(10, 0, 0)])).toEqual({ xs: [-20, 0, 20], zs: [0], y: 8 });
    // A 1 x 2 plate with one stud in the middle: on two studs.
    expect(socketsOf([-20, -4, -10], [20, 8, 10], [at(0, 0, 0)]).xs).toEqual([-10, 10]);
  });
  it("puts them at the open ends of the tubes underneath, where something hangs below them", () => {
    // A 2 x 2 plate with a towball 4 below its underside: its tube drawn down from y 4, 4 long.
    const studs = [at(-10, 0, -10), at(10, 0, -10), at(-10, 0, 10), at(10, 0, 10)];
    const tube = at(0, 4, 0, [1, 0, 0, 0, -1, 0, 0, 0, 1]);
    expect(socketsOf([-20, -4, -20], [20, 12, 20], studs, [tube])).toEqual({ xs: [-10, 10], zs: [-10, 10], y: 8 });
    // The lowest of them; a tube on its side (on a bracket's face) doesn't count.
    const lower = at(0, 4, 20, [1, 0, 0, 0, -5, 0, 0, 0, 1]);
    const side = at(0, 40, 0, [0, 1, 0, -1, 0, 0, 0, 0, 1]);
    expect(socketsOf([-20, -4, -20], [20, 50, 20], studs, [tube, lower, side]).y).toBe(24);
    expect(socketsOf([-20, -4, -20], [20, 50, 20], studs, [side]).y).toBe(50);
  });
  it("knows the tubes from the other stud primitives", () => {
    for (const n of ["stud3.dat", "stud4.dat", "stud4a.dat", "stud4f2w.dat", "stud12.dat", "stud16a.dat", "stu24.dat", "STUD23D.DAT"])
      expect(isTube(n), n).toBe(true);
    for (const n of ["stud.dat", "stud2.dat", "stud8.dat", "stud11.dat", "stud7.dat", "stud14.dat", "stud25.dat"])
      expect(isTube(n), n).toBe(false);
  });
});

describe("sockets of library parts", () => {
  /** Where its sockets are, from its geometry as the worker builds it. */
  const underside = (g: { connectors: Float32Array; tubes: Float32Array; positions: Float32Array }) => {
    const unpack = (c: Float32Array) => Array.from({ length: c.length / 12 }, (_, i) => Array.from(c.subarray(12 * i, 12 * i + 12)));
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < g.positions.length; i += 3)
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], g.positions[i + k]);
        max[k] = Math.max(max[k], g.positions[i + k]);
      }
    return { sockets: socketsOf(min, max, unpack(g.connectors), unpack(g.tubes)), bottom: max[1] };
  };

  it("open studs and pegs: round 1 x 1s with an open stud have one; a 1 x 2 plate and brick a peg under their middle", async () => {
    const parts = ["85861.dat", "3062b.dat", "4073.dat", "3023b.dat", "3004.dat", "3024.dat"];
    const geometry = await geometriesOf(parts);
    const unpack = (c: Float32Array) => Array.from({ length: c.length / 12 }, (_, i) => Array.from(c.subarray(12 * i, 12 * i + 12)));
    const found = parts.map((p) => {
      const g = geometry.get(p)!;
      return [p, unpack(g.openStuds).length, pegsOf(unpack(g.pegs))];
    });
    expect(found).toEqual([
      ["85861.dat", 1, []],
      ["3062b.dat", 1, []],
      ["4073.dat", 0, []],
      ["3023b.dat", 0, [[0, 0]]],
      ["3004.dat", 0, [[0, 0]]],
      ["3024.dat", 0, []],
    ]);
  });

  it("offset plates and jumpers: on the studs their footprints cover, not in line with their own studs", async () => {
    const parts = {
      "34103.dat": [[-20, 0, 20], [0]],
      "3794b.dat": [[-10, 10], [0]],
      "87580.dat": [
        [-10, 10],
        [-10, 10],
      ],
    };
    const geometry = await geometriesOf(Object.keys(parts));
    for (const [part, [xs, zs]] of Object.entries(parts)) {
      const { sockets } = underside(geometry.get(part)!);
      expect([sockets.xs, sockets.zs], part).toEqual([xs, zs]);
    }
  });

  it("Duplo's: a Duplo brick's studs, a Duplo stud apart, and none of them ordinary ones; its underside's lattice the same", async () => {
    const brick = (await geometriesOf(["3437.dat"])).get("3437.dat")!;
    const unpack = (c: Float32Array) => Array.from({ length: c.length / 12 }, (_, i) => Array.from(c.subarray(12 * i, 12 * i + 12)));
    const duplo = unpack(brick.duploStuds);
    expect(duplo.map((s) => [s[9], s[10], s[11]]).sort()).toEqual(
      [
        [-20, 0, -20],
        [-20, 0, 20],
        [20, 0, -20],
        [20, 0, 20],
      ].sort(),
    );
    expect(brick.connectors.length).toBe(0);
    expect(socketsOf([-40, -11, -40], [40, 48, 40], duplo, [], DUPLO_STUD)).toEqual({ xs: [-20, 20], zs: [-20, 20], y: 48 });
  });

  it("a window frame's studs: its end ones too, which have a hole at the edge (each once, its logo's copy inside it)", async () => {
    const frame = (await geometriesOf(["6798.dat"])).get("6798.dat")!;
    const xs = Array.from({ length: frame.connectors.length / 12 }, (_, i) => frame.connectors[12 * i + 9]).sort((a, b) => a - b);
    expect(xs).toEqual([-20, 0, 20]);
  });

  it("are a plate's or a brick's thickness down, whatever hangs below", async () => {
    // Bricks and plates: at their bottom. A towball, a bar, a ladder and a train base's sides reach below their tubes.
    const thickness: Record<string, number> = {
      "3001.dat": 24,
      "3020.dat": 8,
      "3731.dat": 8,
      "3184.dat": 8,
      "3661.dat": 8,
      "4175.dat": 8,
      "6584.dat": 8,
    };
    const geometry = await geometriesOf(Object.keys(thickness));
    for (const [part, y] of Object.entries(thickness)) {
      const { sockets, bottom } = underside(geometry.get(part)!);
      expect(sockets.y, part).toBeCloseTo(y, 3);
      if (!["3001.dat", "3020.dat"].includes(part)) expect(bottom, part).toBeGreaterThan(y);
    }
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

describe("isDuploStud", () => {
  it("takes Duplo's studs, not its tubes, nor ordinary studs", () => {
    for (const n of ["stud7.dat", "stud7a.dat", "stud20.dat", "STUD27.DAT", "stud28a.dat"]) expect(isDuploStud(n), n).toBe(true);
    for (const n of ["stud8.dat", "stud8a.dat", "stud11.dat", "stud.dat", "stud2.dat"]) expect(isDuploStud(n), n).toBe(false);
  });
});

describe("isSnapStud", () => {
  it("takes the studs bricks go on, under old names too, and not tubes or Duplo", () => {
    for (const n of [
      "stud.dat",
      "STUD2.DAT",
      "stud2a.dat",
      "studa.dat",
      "stud10.dat",
      "stu22.dat",
      "stu2a.dat",
      "studh.dat",
      "studhl.dat",
      "studhr.dat",
    ])
      expect(isSnapStud(n)).toBe(true);
    for (const n of ["stud3.dat", "stud4.dat", "stud4a.dat", "stud20.dat", "stud14.dat", "studline.dat", "4-4cyli.dat"])
      expect(isSnapStud(n)).toBe(false);
  });
});

describe("pegs and open studs", () => {
  // A 1 x 2 plate: its peg under its middle, between its sockets, flush with its underside.
  const plate = () => ({ ...brick(2, 1, 8), pegs: pegsOf([at(0, 4, 0, [1, 0, 0, 0, -1, 0, 0, 0, 1])]), m: at(0, 0, 0) });
  // A round 1 x 1 plate's stud, its base 8 up.
  const stud = at(0, -8, 0);

  it("knows pegs and open studs from the other stud primitives", () => {
    for (const n of ["stud2.dat", "stud2a.dat", "stu26.dat", "STUD17A.DAT"]) expect(isOpenStud(n), n).toBe(true);
    for (const n of ["stud.dat", "stud3.dat", "stud4.dat", "stud9.dat", "studa.dat"]) expect(isOpenStud(n), n).toBe(false);
    for (const n of ["stud3.dat", "stud3a.dat", "stu23.dat"]) expect(isPeg(n), n).toBe(true);
    for (const n of ["stud4.dat", "stud3b.dat", "stud.dat"]) expect(isPeg(n), n).toBe(false);
  });

  it("puts a part's peg down into an open stud, the part centred on it, when pointed at its middle", () => {
    const snap = snapToStuds(plate(), [stud], [0, -8, 0], undefined, [true]);
    close(snap!.m, at(0, -16, 0));
  });

  it("puts a socket on it, where the pointer is nearer one, or the stud isn't open", () => {
    // Pointed 8 along: its middle 10 along, its socket at -10 on the stud.
    close(snapToStuds(plate(), [stud], [8, -8, 0], undefined, [true])!.m, at(10, -16, 0));
    expect(Math.abs(snapToStuds(plate(), [stud], [0, -8, 0], undefined, [false])!.m[9])).toBe(10);
    expect(Math.abs(snapToStuds(plate(), [stud], [0, -8, 0])!.m[9])).toBe(10);
  });

  it("puts an open stud up onto the peg of a part above", () => {
    const above = plate();
    const round = { ...brick(1, 1, 8), open: [true], m: at(0, 0, 0) };
    // The pointer under the 1 x 2's middle, at its peg.
    const snap = snapUnder(
      { ...round, handle: [0, 0, 0] },
      round.studs,
      { sockets: above.sockets, m: IDENTITY, pegs: above.pegs },
      [0, 8, 0],
    );
    close(snap!.m, at(0, 8, 0));
  });
});

describe("snapUnder", () => {
  const quarter = [0, 0, 1, 0, 1, 0, -1, 0, 0]; // a quarter turn about Y

  it("puts a part's studs up into the sockets under another, by the socket nearest the pointer", () => {
    const above = brick(2, 4);
    const below = brick(1, 1);
    const target = at(100, -48, 40);
    // The pointer on the 2 x 4's underside, near the socket at (10, 24, -10) of its own space.
    const point = transformPoint(target, [12, 24, -8]);
    const snap = snapUnder({ ...below, handle: [0, 0, 0], m: at(0, 0, 0) }, below.studs, { sockets: above.sockets, m: target }, point);
    // The 1 x 1's stud (its top) is at that socket: the brick hangs under it, upright.
    close(snap!.m, at(110, -24, 30));
  });

  it("keeps the quarter turn nearest the part's own, and lines all its studs up with the sockets", () => {
    const above = brick(4, 4);
    const below = brick(2, 3);
    const point: Vec3 = [5, 24, 5];
    const snap = snapUnder(
      { ...below, handle: [0, 0, 0], m: at(0, 0, 0, quarter) },
      below.studs,
      { sockets: above.sockets, m: IDENTITY },
      point,
    );
    expect(snap).not.toBeNull();
    close(snap!.m.slice(0, 9), quarter);
    const sockets = new Set(above.sockets.xs.flatMap((x) => above.sockets.zs.map((z) => `${x} ${z}`)));
    for (const s of below.studs) {
      const p = transformPoint(snap!.m, s.slice(9, 12));
      expect(p[1]).toBeCloseTo(24, 6);
      expect(sockets.has(`${Math.round(p[0])} ${Math.round(p[2])}`)).toBe(true);
    }
  });

  it("passes over places it is told are taken", () => {
    const above = brick(2, 1);
    const below = brick(1, 1);
    const point: Vec3 = [-10, 24, 0];
    const free = snapUnder(
      { ...below, handle: [0, 0, 0], m: at(0, 0, 0) },
      below.studs,
      { sockets: above.sockets, m: IDENTITY },
      point,
      (m) => m[9] > 0,
    );
    close(free!.m, at(10, 24, 0));
  });
});
