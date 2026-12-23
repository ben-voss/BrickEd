// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseLDraw, type LDrawFile } from "../../src/core/ldraw/parse";
import { parseLDConfig } from "../../src/core/ldraw/colors";
import { buildPartGeometry } from "../../src/worker/geometry";
import { nozzlesOf, unpackPorts, type Port } from "../../src/core/ldraw/ports";
import { testLibraryDir } from "../../build/devPaths.ts";

/** The ports of library parts, found as the geometry worker finds them. */
async function portsOf(names: string[]): Promise<Map<string, Port[]>> {
  const s = new LibraryService(testLibraryDir);
  const files = new Map<string, LDrawFile | null>();
  let pending = new Set(names);
  while (pending.size) {
    const batch = [...pending];
    pending = new Set();
    const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names: batch }));
    const got = JSON.parse(r!.body).files as Record<string, { kind: string; text: string } | null>;
    for (const n of batch) {
      const e = got[n];
      const f = e ? parseLDraw(e.text, n)[0] : undefined;
      if (f) {
        f.name = n;
        if (f.kind === "unknown") f.kind = "part";
      }
      files.set(n, f ?? null);
      f?.refs.forEach((x) => files.has(x) || pending.add(x));
    }
  }
  const colors = parseLDConfig((await s.ldconfig()) ?? "");
  const out = new Map<string, Port[]>();
  for (const n of names)
    out.set(
      n,
      unpackPorts(
        buildPartGeometry(
          files.get(n)!,
          (x) => files.get(x),
          colors,
          new Set(),
          () => 0,
        ).ports,
      ),
    );
  return out;
}

/** A port as [kind, where (rounded), which way it points out (its -Y, rounded)]. */
const shown = (p: Port) => [
  p.kind,
  [p.m[9], p.m[10], p.m[11]].map((v) => Math.round(v) + 0),
  [-p.m[1], -p.m[4], -p.m[7]].map((v) => Math.round(v) + 0),
];
const sorted = (ps: Port[]) => ps.map((p) => JSON.stringify(shown(p))).sort();

describe("ports found in library parts", async () => {
  const ports = await portsOf(["3700.dat", "32524.dat", "3713.dat", "4694.dat", "2793.dat", "19475-f1.dat", "3001.dat", "32062.dat"]);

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
    const stepped = ports.get("19475-f1.dat")!.filter((p) => p.kind === "nozzle");
    expect(stepped.length).toBe(2);
    expect(stepped.every((p) => p.m[7] > 0.999)).toBe(true); // pointing -Z: its -Y is -Z
  });

  it("none on a brick, nor on an axle (drawn with axle hole shapes)", () => {
    expect(ports.get("3001.dat")).toEqual([]);
    expect(ports.get("32062.dat")).toEqual([]);
  });
});

describe("nozzles from round primitives", () => {
  const at = (name: string, y: number, sx: number, sy: number) => ({ name, m: [sx, 0, 0, 0, sy, 0, 0, 0, sx, 0, y, 0] });

  it("run back from the tip through the cylinders of its size", () => {
    // Along +Y: a cylinder from 0 to 10, its tip cone from 10 to 11.
    const n = nozzlesOf([at("4-4cyli.dat", 0, 4, 10), at("4-4con3.dat", 10, 1, 1)]);
    expect(n.map((p) => [p.m[9], p.m[10], p.m[11], p.m[4]])).toEqual([[0, 0, 0, -1]]);
  });

  it("a cylinder whose lip a torus rounds off: its tip that end (the distribution block's outlets)", () => {
    // Along +Y: a cylinder of radius 4 from 0 to 13, a torus (major 3, minor 1: as wide as it) at its end.
    const torus = { name: "t04o3333.dat", m: [3, 0, 0, 0, 3, 0, 0, 0, 3, 0, 13, 0] };
    const n = nozzlesOf([at("4-4cyli.dat", 0, 4, 13), torus]);
    expect(n.map((p) => [p.m[9], p.m[10], p.m[11], p.m[4]])).toEqual([[0, 0, 0, -1]]);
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

describe("ports not found", async () => {
  const ports = await portsOf(["14653-f2.dat", "4697b.dat"]);
  it("on a tube's bulged ends (they look like nozzles), but on a T-piece's three", () => {
    expect(ports.get("14653-f2.dat")).toEqual([]);
    expect(ports.get("4697b.dat")!.filter((p) => p.kind === "nozzle").length).toBe(3);
  });
});
