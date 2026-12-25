// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { Mat } from "@core/document/Document";
import { magnetConnectors, MAGNET } from "@core/connect/couplings";
import { connectorsOf } from "@core/connect/connectors";
import { connect } from "@core/connect/graph";
import { couplerSpec, magnetSpecs, undersideSpec } from "@core/parts/config";
import couplings from "@core/parts/couplings.json";
import { libraryTexts, pointsOf, portsOf, readerOf } from "./libraryPorts";

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
/** A half turn about Y, at x, y, z. */
const back = (x: number, y: number, z: number): Mat => [-1, 0, 0, 0, 1, 0, 0, 0, -1, x, y, z];
const node = (id: number, part: string, m: Mat) => ({ id, m, connectors: magnetConnectors(part) });
/** A part's magnets' connectors, its pieces' included (a buffer beam's two magnets). */
const magnetsOf = async (part: string) => connectorsOf(part, readerOf(await libraryTexts([part])), (_d, p) => magnetConnectors(p));
const listed = (table: Record<string, unknown>) => Object.keys(table).filter((k) => !k.startsWith("$"));
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe("magnets", () => {
  it("each face is a peg and a socket of its kind, fixed, facing out; a shortcut has its pieces'", async () => {
    const cs = await magnetsOf("4022c01.dat");
    expect(cs.map((c) => [c.kind, c.role, c.motion.kind])).toEqual([
      [MAGNET, "peg", "fixed"],
      [MAGNET, "socket", "fixed"],
      [MAGNET, "peg", "fixed"],
      [MAGNET, "socket", "fixed"],
    ]);
    expect(cs[0].m.slice(9)).toEqual([0, 20, -74]);
    expect([cs[0].m[1], cs[0].m[4], cs[0].m[7]]).toEqual([0, 0, -1]);
    expect(magnetConnectors("3001.dat")).toEqual([]);
  });

  it("two buffer beams join face to face, and not side by side", () => {
    // Faces at z -70 of each: the second turned round, 140 on (each face's peg in the other's socket).
    expect(connect([node(0, "64422.dat", I), node(1, "64422.dat", back(0, 0, -140))]).links).toHaveLength(2);
    expect(connect([node(0, "64422.dat", I), node(1, "64422.dat", [...I.slice(0, 9), 0, 0, -140])]).links).toHaveLength(0);
    // A beam's to a sealed magnet's (its face 40 out).
    expect(connect([node(0, "64422.dat", I), node(1, "64417c01.dat", back(0, 0, -110))]).links).toHaveLength(2);
  });

  it("the faces are where the library draws them: on the magnet, nothing of it beyond", async () => {
    const names = listed(couplings.magnets);
    const texts = await libraryTexts(names);
    for (const part of names) {
      if (!texts.get(part)) continue;
      const pts = pointsOf(texts, part);
      for (const f of magnetSpecs(part)) {
        const near = pts.filter((p) => Math.hypot(...[0, 1, 2].map((k) => (p[k] - f.at[k]) * (1 - Math.abs(f.out[k])))) < 8);
        const reach = Math.max(...near.map((p) => dot(p, f.out)));
        expect(reach, `${part} at ${f.at}`).toBeCloseTo(dot(f.at, f.out), 1);
      }
    }
  });
});

describe("buffer beam undersides", () => {
  it("are their tongues: 2 x 2, 8 below their tops", () => {
    expect(undersideSpec("4022c01.dat")).toEqual({ xs: [-10, 10], zs: [-10, 10], y: 8 });
    expect(undersideSpec("3001.dat")).toBeNull();
  });

  it("are where the library draws them: the tongue's top at 0, its underside at y", async () => {
    const names = listed(couplings.undersides);
    const texts = await libraryTexts(names);
    for (const part of names) {
      if (!texts.get(part)) continue;
      const u = undersideSpec(part)!;
      const tongue = pointsOf(texts, part).filter((p) => Math.abs(p[0]) <= 20 && Math.abs(p[2]) <= 20);
      expect(Math.min(...tongue.map((p) => p[1])), part).toBeCloseTo(0, 1);
      expect(
        tongue.some((p) => Math.abs(p[1] - u.y) < 0.01),
        part,
      ).toBe(true);
    }
  });
});

describe("a buffer beam's coupling", () => {
  it("each coupler's pin is where its coupling's pin is in its beam's pin hole", async () => {
    const names = listed(couplings.couplers);
    const ports = await portsOf(names);
    for (const n of names) {
      const at = (kind: string) =>
        ports
          .get(n)!
          .filter((p) => p.kind === kind)
          .map((p) => p.m.slice(9));
      const pin = couplerSpec(n)!.pin;
      const on = (list: number[][]) => list.some((p) => Math.hypot(p[0] - pin[0], p[2] - pin[2]) < 0.01 && Math.abs(p[1] - pin[1]) < 0.01);
      expect(on(at("pin")), n).toBe(true);
      expect(on(at("pinHole")), n).toBe(true);
    }
  });

  it("has a pin in the beam's pin hole", async () => {
    const ports = (await portsOf(["4022c01.dat"])).get("4022c01.dat")!;
    const at = (kind: string) => ports.filter((p) => p.kind === kind).map((p) => p.m.slice(9).map((v) => Math.round(v * 100) / 100 + 0));
    expect(at("pinHole")).toEqual(expect.arrayContaining([[0, 24, -30]]));
    expect(at("pin")).toEqual(expect.arrayContaining([[0, 24, -30]]));
  });
});
