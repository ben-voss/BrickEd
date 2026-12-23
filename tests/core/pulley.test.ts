// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseLDraw, type LDrawFile } from "../../src/core/ldraw/parse";
import { parseLDConfig } from "../../src/core/ldraw/colors";
import { buildPartGeometry } from "../../src/worker/geometry";
import { unpackPorts } from "../../src/core/ldraw/ports";
import { pulleyGroove } from "../../src/core/flex/belt";
import type { Mat } from "../../src/core/document/Document";
import { testLibraryDir } from "../../build/devPaths.ts";

/** Vertices of a round part about Z: a ring of 16 at each [z, radius] (and the hole's, radius 3). */
function turned(outline: [number, number][]): number[] {
  const out: number[] = [];
  for (const [z, r] of outline)
    for (const radius of [3, r])
      for (let k = 0; k < 16; k++) {
        const a = (k * Math.PI) / 8;
        out.push(radius * Math.cos(a), radius * Math.sin(a), z);
      }
  return out;
}

/** An axle along Z, at z (its Y along +Z), as an axle hole's frame is. */
const axle = (z: number): Mat => [1, 0, 0, 0, 0, 1, 0, -1, 0, 0, 0, z];

describe("where a belt goes round a part on an axle", () => {
  it("in the groove between its flanges: at the groove's middle, its radius at the bottom", () => {
    const part = turned([
      [-5, 9],
      [-2.5, 9],
      [-1.5, 7.5],
      [0, 6.75],
      [1.5, 7.5],
      [2.5, 9],
      [5, 9],
    ]);
    const g = pulleyGroove(part, axle(-5))!;
    expect(g.r).toBeCloseTo(6.75, 6);
    expect(g.m.slice(9)).toEqual([0, 0, 0]);
    // The axle's frame, only slid along it.
    expect(g.m.slice(0, 9)).toEqual(axle(-5).slice(0, 9));
  });

  it("with no groove, round its middle at its outermost", () => {
    const g = pulleyGroove(
      turned([
        [0, 10],
        [8, 10],
      ]),
      axle(0),
    )!;
    expect(g.r).toBeCloseTo(10, 6);
    expect(g.m.slice(9)).toEqual([0, 0, 4]);
  });

  it("isn't one if the part isn't round about the axle: a beam's hole", () => {
    // A 1 x 3 beam, its hole at its first end.
    const beam: number[] = [];
    for (const x of [-10, 50]) for (const y of [-10, 10]) for (const z of [0, 20]) beam.push(x, y, z);
    expect(pulleyGroove(beam, axle(0))).toBeNull();
  });
});

/** Library parts' geometry (vertices) and axle holes, as the geometry worker makes them. */
async function partsOf(names: string[]) {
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
  return new Map(
    names.map((n) => {
      const g = buildPartGeometry(
        files.get(n)!,
        (x) => files.get(x),
        colors,
        new Set(),
        () => 0,
      );
      return [n, { positions: g.positions, holes: unpackPorts(g.ports).filter((p) => p.kind === "axleHole") }] as const;
    }),
  );
}

describe("pulleys in the library", () => {
  // [part, the groove's middle along its axle (Z), its radius at the bottom].
  const PULLEYS: [string, number, number][] = [
    ["32123a.dat", 0, 6.75], // half bush
    ["3736.dat", 0, 42.5], // pulley wheel
    ["4185.dat", 0, 27.5], // wedge belt wheel
  ];
  for (const [part, z, r] of PULLEYS)
    it(`${part}: its groove from either end of its axle hole`, async () => {
      const { positions, holes } = (await partsOf([part])).get(part)!;
      expect(holes.length).toBeGreaterThan(0);
      for (const hole of holes) {
        const g = pulleyGroove(positions, hole.m)!;
        expect(g).not.toBeNull();
        expect(g.r).toBeCloseTo(r, 1);
        expect(g.m[9]).toBeCloseTo(0, 6);
        expect(g.m[10]).toBeCloseTo(0, 6);
        expect(Math.abs(g.m[11] - z)).toBeLessThanOrEqual(0.5);
      }
    });
});
