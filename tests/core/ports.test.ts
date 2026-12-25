// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { barsOf, nozzlesOf, type Port } from "../../src/core/ldraw/ports";
import { portsOf } from "./libraryPorts";

/** A port as [kind, where (rounded), which way it points out (its -Y, rounded)]. */
const shown = (p: Port) => [
  p.kind,
  [p.m[9], p.m[10], p.m[11]].map((v) => Math.round(v) + 0),
  [-p.m[1], -p.m[4], -p.m[7]].map((v) => Math.round(v) + 0),
];
const sorted = (ps: Port[]) => ps.map((p) => JSON.stringify(shown(p))).sort();

describe("ports found in library parts", async () => {
  const ports = await portsOf([
    "3700.dat",
    "32524.dat",
    "3713.dat",
    "4694.dat",
    "2793.dat",
    "19475-f1.dat",
    "127c01-f1.dat",
    "3001.dat",
    "32062.dat",
  ]);

  it("a Technic brick's hole: an opening on each face, pointing out", () => {
    expect(sorted(ports.get("3700.dat")!)).toEqual(
      sorted([
        { kind: "pinHole", m: [1, 0, 0, 0, 0, -1, 0, -1, 0, 0, 10, 10] },
        { kind: "pinHole", m: [1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 10, -10] },
      ]),
    );
  });

  it("a beam's 7 holes: 14 openings, each face's", () => {
    const p = ports.get("32524.dat")!;
    expect(p.length).toBe(14);
    expect(p.every((x) => x.kind === "pinHole" && Math.abs(Math.abs(x.m[10]) - 10) < 1e-3)).toBe(true);
  });

  it("a bush's axle hole: both ends", () => {
    expect(ports.get("3713.dat")!.map(shown).sort()).toEqual(
      [
        ["axleHole", [0, 0, -10], [0, 0, -1]],
        ["axleHole", [0, 0, 10], [0, 0, 1]],
      ].sort(),
    );
  });

  it("a pneumatic valve's three nozzles, where a tube pushed on stops, pointing out", () => {
    expect(ports.get("4694.dat")!.map(shown).sort()).toEqual(
      [
        ["nozzle", [10, 15, 0], [1, 0, 0]],
        ["nozzle", [10, 26, 6], [1, 0, 0]],
        ["nozzle", [10, 37, 0], [1, 0, 0]],
      ].sort(),
    );
    // How far it reaches past there, to its tip: what a tube runs straight along before it bends.
    expect(ports.get("4694.dat")!.map((p) => Math.round(p.reach! * 100) / 100)).toEqual([14, 14, 14]);
  });

  it("a cylinder's two ports (and its base's pin hole); stepped outlets too", () => {
    const cylinder = ports.get("2793.dat")!;
    expect(cylinder.filter((p) => p.kind === "pinHole").length).toBe(2);
    expect(
      cylinder
        .filter((p) => p.kind === "nozzle")
        .map(shown)
        .sort(),
    ).toEqual(
      [
        ["nozzle", [0, -110, -20], [0, 0, -1]],
        ["nozzle", [0, -14, -20], [0, 0, -1]],
      ].sort(),
    );
    expect(cylinder.filter((p) => p.kind === "nozzle").map((p) => Math.round(p.reach! * 100) / 100)).toEqual([16, 16]);
    // A small cylinder's side port.
    const small = ports.get("127c01-f1.dat")!.filter((p) => p.kind === "nozzle");
    expect(small.map((p) => [...shown(p), Math.round(p.reach! * 100) / 100])).toEqual([["nozzle", [0, 0, -22], [0, 0, -1], 14]]);
    const stepped = ports.get("19475-f1.dat")!.filter((p) => p.kind === "nozzle");
    expect(stepped.length).toBe(2);
    expect(stepped.every((p) => p.m[7] > 0.999)).toBe(true); // pointing -Z: its -Y is -Z
  });

  it("none on a brick; an axle's tips, pointing out (not its notched middle, drawn with axle hole shapes)", () => {
    expect(ports.get("3001.dat")).toEqual([]);
    expect(
      ports
        .get("32062.dat")!
        .filter((p) => p.kind === "axle")
        .map(shown)
        .sort(),
    ).toEqual(
      [
        ["axle", [-20, 0, 0], [-1, 0, 0]],
        ["axle", [20, 0, 0], [1, 0, 0]],
      ].sort(),
    );
  });
});

describe("nozzles from round primitives", () => {
  const at = (name: string, y: number, sx: number, sy: number) => ({ name, m: [sx, 0, 0, 0, sy, 0, 0, 0, sx, 0, y, 0] });

  it("run back from the tip through the cylinders of its size", () => {
    // Along +Y: a cylinder from 0 to 10, its tip cone from 10 to 11.
    const n = nozzlesOf([at("4-4cyli.dat", 0, 4, 10), at("4-4con3.dat", 10, 1, 1)]);
    expect(n.map((p) => [p.m[9], p.m[10], p.m[11], p.m[4]])).toEqual([[0, 0, 0, -1]]);
    expect(n[0].reach).toBe(11); // to its tip
  });

  it("a cylinder whose lip a torus rounds off: its tip that end (the distribution block's outlets)", () => {
    // Along +Y: a cylinder of radius 4 from 0 to 13, a torus (major 3, minor 1: as wide as it) at its end.
    const torus = { name: "t04o3333.dat", m: [3, 0, 0, 0, 3, 0, 0, 0, 3, 0, 13, 0] };
    const n = nozzlesOf([at("4-4cyli.dat", 0, 4, 13), torus]);
    expect(n.map((p) => [p.m[9], p.m[10], p.m[11], p.m[4]])).toEqual([[0, 0, 0, -1]]);
    expect(n[0].reach).toBe(13); // to its lip
    // The torus at its other end: pointing the other way, from 13.
    const other = nozzlesOf([at("4-4cyli.dat", 0, 4, 13), { ...torus, m: [3, 0, 0, 0, 3, 0, 0, 0, 3, 0, 0, 0] }]);
    expect(other.map((p) => [p.m[9], p.m[10], p.m[11], p.m[4]])).toEqual([[0, 13, 0, 1]]);
    // A torus narrower than the cylinder (a bead round it, not its lip): none.
    expect(nozzlesOf([at("4-4cyli.dat", 0, 4, 13), { ...torus, m: [2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 13, 0] }])).toEqual([]);
  });

  it("ignore a cone too big for a nozzle, and a bore inside one", () => {
    expect(nozzlesOf([at("4-4con3.dat", 0, 2, 1)])).toEqual([]);
    const n = nozzlesOf([at("4-4cyli.dat", 0, 2, 10), at("4-4con3.dat", 10, 1, 1)]);
    expect(n[0].m[10]).toBe(10); // the bore (radius 2) isn't the nozzle's outside
  });
});

describe("a distribution block's outlets", async () => {
  const ports = await portsOf(["4692c01.dat"]);
  it("4692c01: its three outlets (cylinders with rounded lips), where a tube pushed on stops, pointing out (-Z)", () => {
    const nozzles = ports.get("4692c01.dat")!.filter((p) => p.kind === "nozzle");
    const shown = (p: Port) => [p.m[9], p.m[10], p.m[11]].map((v) => Math.round(v * 100) / 100 + 0);
    expect(nozzles.map(shown).sort((a, b) => a[0] - b[0])).toEqual([
      [-20, 10, -18],
      [0, 10, -18],
      [20, 10, -18],
    ]);
    expect(nozzles.every((p) => p.m[7] > 0.999)).toBe(true); // its -Y is -Z
  });
});

describe("bars from cylinders of a bar's width", () => {
  /** A cylinder (or disc) along +Y from y, of radius r, h long. */
  const along = (name: string, y: number, r: number, h: number, outward = true) => ({
    name,
    m: [r, 0, 0, 0, h, 0, 0, 0, r, 0, y, 0],
    outward,
  });
  const kinds = (ps: Port[]) => ps.map((p) => p.kind);

  it("points along it every 2 LDU, its Y along it; its capped tips where a tube stops on them, pointing out", () => {
    const ps = barsOf([along("4-4disc.dat", 0, 4, -1), along("4-4cyli.dat", 0, 4, 20), along("4-4disc.dat", 20, 4, 1)]);
    const bar = ps.filter((p) => p.kind === "bar");
    expect(bar.map((p) => p.m[10])).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20]);
    expect(bar.every((p) => Math.abs(p.m[4]) === 1)).toBe(true);
    expect(ps.filter((p) => p.kind === "barEnd").map((p) => [p.m[10], -p.m[4]])).toEqual([
      [6, -1],
      [14, 1],
    ]);
  });

  it("coaxial cylinders end to end as one bar; no tips where it isn't capped", () => {
    const ps = barsOf([along("4-4cylo.dat", 0, 4, 6), along("4-4cyli.dat", 6, 4, 4)]);
    expect(kinds(ps)).toEqual(Array(6).fill("bar"));
    expect(ps.at(-1)!.m[10]).toBe(10);
  });

  it("a hole of a bar's width (the cylinder facing in): its middle", () => {
    expect(barsOf([along("4-4cyli.dat", 0, 4, 4, false)]).map((p) => [p.kind, p.m[10]])).toEqual([["barHole", 2]]);
  });

  it("none of another width, nor too short to clip onto", () => {
    expect(barsOf([along("4-4cyli.dat", 0, 6, 20), along("4-4cyli.dat", 0, 4, 2)])).toEqual([]);
  });
});

describe("axles and bars in library parts", async () => {
  const ports = await portsOf(["3705.dat", "3749.dat", "87994.dat", "30104k01.dat", "2540.dat", "48729b.dat", "3001.dat", "3023.dat"]);
  const of = (n: string, kind: string) =>
    ports
      .get(n)!
      .filter((p) => p.kind === kind)
      .map(shown);

  it("an axle's tips, pointing out; an axle pin's one (not where its axle meets the pin)", () => {
    expect(of("3705.dat", "axle").sort()).toEqual(
      [
        ["axle", [-40, 0, 0], [-1, 0, 0]],
        ["axle", [40, 0, 0], [1, 0, 0]],
      ].sort(),
    );
    expect(of("3749.dat", "axle")).toEqual([["axle", [20, 0, 0], [1, 0, 0]]]);
  });

  it("a 3L bar: points from end to end, and its two tips", () => {
    expect(of("87994.dat", "bar").length).toBe(31);
    expect(of("87994.dat", "barEnd").sort()).toEqual(
      [
        ["barEnd", [0, 6, 0], [0, -1, 0]],
        ["barEnd", [0, 54, 0], [0, 1, 0]],
      ].sort(),
    );
  });

  it("a minifig chain's end ring: the hole a bar goes through", () => {
    expect(ports.get("30104k01.dat")!.map(shown)).toEqual([["barHole", [0, 2, 0], [0, -1, 0]]]);
  });

  it("a plate's handle is a bar, without tips (its ends are in the plate); none in a clip, a brick or a plate", () => {
    expect(of("2540.dat", "bar").length).toBeGreaterThan(0);
    expect(of("2540.dat", "barEnd")).toEqual([]);
    for (const n of ["48729b.dat", "3001.dat", "3023.dat"]) expect(of(n, "bar")).toEqual([]);
  });
});

describe("ports not found", async () => {
  const ports = await portsOf(["14653-f2.dat", "4697b.dat"]);
  it("on a tube's bulged ends (they look like nozzles), but on a T-piece's three", () => {
    expect(ports.get("14653-f2.dat")).toEqual([]);
    expect(ports.get("4697b.dat")!.filter((p) => p.kind === "nozzle").length).toBe(3);
  });
});

describe("Technic pins in library parts", async () => {
  const ports = await portsOf(["3673.dat", "61332.dat", "6558.dat", "3749.dat", "32523.dat"]);
  const pins = (n: string) =>
    ports
      .get(n)!
      .filter((p) => p.kind === "pin")
      .map(shown)
      .sort();

  it("a pin: each half from its middle, pointing out along it (drawn with pin primitives)", () => {
    expect(pins("3673.dat")).toEqual(
      [
        ["pin", [0, 0, 0], [-1, 0, 0]],
        ["pin", [0, 0, 0], [1, 0, 0]],
      ].sort(),
    );
  });

  it("a pin drawn plainly, with collars at its tips (61332): the same, a hole's length back from each tip", () => {
    expect(pins("61332.dat")).toEqual(pins("3673.dat"));
  });

  it("a 3L pin: its short half, and both holes' lengths of its long one; an axle pin's pin half", () => {
    expect(pins("6558.dat")).toEqual(
      [
        ["pin", [-10, 0, 0], [-1, 0, 0]],
        ["pin", [-10, 0, 0], [1, 0, 0]],
        ["pin", [10, 0, 0], [1, 0, 0]],
      ].sort(),
    );
    expect(pins("3749.dat")).toEqual([["pin", [0, 0, 0], [-1, 0, 0]]]);
  });

  it("none in a beam: its holes", () => {
    expect(pins("32523.dat")).toEqual([]);
    expect(ports.get("32523.dat")!.filter((p) => p.kind === "pinHole").length).toBe(6);
  });
});

describe("Technic axles in library parts", async () => {
  const ports = await portsOf(["3705.dat", "32062.dat", "99008.dat", "43093.dat", "32064b.dat", "6589.dat", "32523.dat"]);
  /** Where an axle's points along it are, along X (they all lie on it), and their axes. */
  const along = (n: string) => {
    const s = ports.get(n)!.filter((p) => p.kind === "shaft");
    return { xs: s.map((p) => Math.round(p.m[9])), axes: new Set(s.map((p) => [p.m[1], p.m[4], p.m[7]].map(Math.round).join())) };
  };
  const span = (xs: number[]) => [Math.min(...xs), Math.max(...xs)];

  it("an axle: points every 2 LDU from tip to tip, along it", () => {
    const { xs, axes } = along("3705.dat");
    expect(xs.length).toBe(41);
    expect(span(xs)).toEqual([-40, 40]);
    expect([...axes].every((a) => a === "1,0,0" || a === "-1,0,0")).toBe(true);
  });

  it("a notched axle runs across its notches; one with a stop is two, either side of it; an axle pin's axle half", () => {
    expect(span(along("32062.dat").xs)).toEqual([-20, 20]);
    const stop = along("99008.dat").xs;
    expect(span(stop)).toEqual([-40, 40]);
    expect(stop.some((x) => x > 1 && x < 19)).toBe(false);
    expect(span(along("43093.dat").xs)).toEqual([0, 20]);
  });

  it("axle holes drawn in pieces (perimeters, teeth): both openings; none along a beam", () => {
    for (const n of ["32064b.dat", "6589.dat"]) expect(ports.get(n)!.filter((p) => p.kind === "axleHole").length).toBe(2);
    expect(along("32523.dat").xs).toEqual([]);
  });
});

describe("axle holes drawn with the other hole primitives", async () => {
  const ports = await portsOf([
    "30361d.dat",
    "5256.dat",
    "60672.dat",
    "80295.dat",
    "6611.dat",
    "5057.dat",
    "2975.dat",
    "72631.dat",
    "72631c01.dat",
  ]);
  const holes = (n: string) =>
    ports
      .get(n)!
      .filter((p) => p.kind === "axleHole")
      .map(shown)
      .sort();

  it("semi-reduced teeth (axl3hol6): both openings", () => {
    expect(holes("30361d.dat")).toEqual(
      [
        ["axleHole", [0, 12, 0], [0, -1, 0]],
        ["axleHole", [0, 30, 0], [0, 1, 0]],
      ].sort(),
    );
    expect(holes("5256.dat").length).toBe(2);
  });

  it("sides drawn by hand: where the ring round the opening is (one into a troll's arm, one each end of a reel)", () => {
    expect(holes("60672.dat")).toEqual([["axleHole", [0, 0, 0], [1, 0, 0]]]);
    expect(holes("80295.dat")).toEqual(
      [
        ["axleHole", [-29, 0, 0], [-1, 0, 0]],
        ["axleHole", [29, 0, 0], [1, 0, 0]],
      ].sort(),
    );
  });

  it("a ring on a slanted arm's end opens along the arm, not along its matrix's Y; nothing doubled", () => {
    expect(holes("6611.dat").length).toBe(8);
    // Every opening at the arm's end (15, 0, 26) points out along the arm, 60 degrees round from X.
    const end = ports.get("6611.dat")!.filter((p) => p.kind === "axleHole" && Math.hypot(p.m[9] - 15, p.m[10], p.m[11] - 26) < 1);
    expect(end.length).toBe(1);
    expect(-end[0].m[1] * 0.5 - end[0].m[7] * Math.sqrt(0.75)).toBeGreaterThan(0.999);
  });

  it("the library's hint where a hole is drawn by hand (axlehol0)", () => {
    expect(holes("5057.dat").length).toBeGreaterThan(0);
  });

  it("a touch sensor's button, whose opening is drawn by hand: from ports.json, in the sensors that use it", () => {
    expect(holes("2975.dat")).toEqual([["axleHole", [10, 0, 0], [1, 0, 0]]]);
    expect(holes("72631.dat")).toEqual([["axleHole", [50, 10, 0], [1, 0, 0]]]);
    expect(holes("72631c01.dat")).toEqual([["axleHole", [50, 10, 0], [1, 0, 0]]]);
  });
});

describe("pin holes drawn by hand", async () => {
  const ports = await portsOf(["4266.dat", "30155.dat", "27255.dat", "1994.dat", "3062b.dat"]);
  const holes = (n: string) =>
    ports
      .get(n)!
      .filter((p) => p.kind === "pinHole")
      .map(shown)
      .sort();

  it("a wheel rim's six round its hub: an opening at each end of each, pointing out along it", () => {
    const h = holes("4266.dat");
    expect(h.length).toBe(12);
    expect(
      h.every(
        ([, at, out]) => Math.round(Math.hypot((at as number[])[0], (at as number[])[1])) === 20 && Math.abs((out as number[])[2]) === 1,
      ),
    ).toBe(true);
  });

  it("one through a rim's hub (30155); one through a plate, not where a disc closes it (27255)", () => {
    expect(holes("30155.dat")).toEqual(
      [
        ["pinHole", [0, 0, -8], [0, 0, -1]],
        ["pinHole", [0, 0, 8], [0, 0, 1]],
      ].sort(),
    );
    expect(holes("27255.dat")).toEqual(
      [
        ["pinHole", [0, 6, 0], [0, -1, 0]],
        ["pinHole", [0, 18, 0], [0, 1, 0]],
      ].sort(),
    );
  });

  it("none more along a hole found from its primitives (1994), nor in a part not said to have them (a round brick's hollow)", () => {
    expect(holes("1994.dat").length).toBe(2);
    expect(holes("3062b.dat")).toEqual([]);
  });
});

describe("gears' axle holes", async () => {
  const ports = await portsOf(["4019.dat", "3648b.dat", "3647.dat", "3743.dat"]);
  const holes = (n: string) =>
    ports
      .get(n)!
      .filter((p) => p.kind === "axleHole")
      .map(shown)
      .sort();

  it("a hole drawn as teeth each nudged off its middle (4019): one, on its middle, an opening each face", () => {
    expect(holes("4019.dat")).toEqual(
      [
        ["axleHole", [0, 0, -10], [0, 0, -1]],
        ["axleHole", [0, 0, 10], [0, 0, 1]],
      ].sort(),
    );
  });

  it("a hole drawn by hand (3648b): through its middle, along its thin side; one found isn't doubled; none in a rack", () => {
    expect(holes("3648b.dat").map((h) => [h[0], (h[2] as number[]).join()])).toEqual(
      [
        ["axleHole", "0,0,-1"],
        ["axleHole", "0,0,1"],
      ].sort(),
    );
    expect(holes("3648b.dat").every((h) => (h[1] as number[])[0] === 0 && (h[1] as number[])[1] === 0)).toBe(true);
    expect(holes("3647.dat").length).toBe(2);
    expect(holes("3743.dat")).toEqual([]);
  });
});
