// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseDocument } from "@core/document/io";
import { refsOf, type Mat } from "@core/document/Document";
import { compose, inverse } from "@core/ldraw/matrix";
import { connectorsOf, jointAngle, placed, type Connector, type PartInfo } from "@core/connect/connectors";
import { barSockets, familyOf, minifigConnectors } from "@core/connect/minifig";
import { turn } from "@core/move/hinges";
import { testLibraryDir } from "../../build/devPaths.ts";

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const at = (x: number, y: number, z: number, r: Mat = I): Mat => [...r.slice(0, 9), x, y, z];

describe("minifig families", () => {
  it("by description, patterns and obsolete parts included", () => {
    expect(familyOf("Minifig Torso with Vertical Striped Red/Blue Pattern")).toBe("torso");
    expect(familyOf("Minifig Arm Right")).toBe("armRight");
    expect(familyOf("~Minifig Leg Left (Obsolete)")).toBe("legLeft");
    expect(familyOf("Minifig Hips and Legs with Spring Prosthetic Legs")).toBe("hips");
    expect(familyOf("Minifig Head with Blocked Hollow Stud")).toBe("head");
    expect(familyOf("Minifig Headdress Nemes")).toBe("headgear");
    expect(familyOf("Minifig Hair Female Long")).toBe("headgear");
    expect(familyOf("Brick  2 x  4")).toBeNull();
    expect(familyOf("Minifig Head  2 x  2 x  1.333 Giant")).toBeNull();
  });
});

describe("connectors", () => {
  const socket: Connector = { kind: "k", role: "socket", m: at(10, 0, 0), motion: { kind: "fixed" } };
  const peg: Connector = { kind: "k", role: "peg", m: I, motion: { kind: "fixed" } };

  it("a peg is in a socket when their frames meet: its angle about their Y", () => {
    expect(jointAngle(socket, placed(peg, at(10, 0, 0)))).toBeCloseTo(0, 9);
    expect(jointAngle(socket, placed(peg, at(10, 0, 0, turn([0, 1, 0], 30, [0, 0, 0]))))).toBeCloseTo(30, 6);
    expect(jointAngle(socket, placed(peg, at(10, 1, 0)))).toBeNull(); // apart
    expect(jointAngle(socket, placed(peg, at(10, 0, 0, turn([1, 0, 0], 30, [0, 0, 0]))))).toBeNull(); // axes not in line
    expect(jointAngle(socket, { ...placed(peg, at(10, 0, 0)), kind: "other" })).toBeNull();
  });

  it("a shortcut has its pieces' connectors, but not those they join to each other", () => {
    const parts = new Map<string, PartInfo>([
      ["base.dat", { description: "Base", refs: [] }],
      ["top.dat", { description: "Top", refs: [] }],
      [
        "both.dat",
        {
          description: "Both",
          refs: [
            { file: "base.dat", m: I },
            { file: "top.dat", m: at(10, 0, 0) },
          ],
        },
      ],
      [
        "loose.dat",
        {
          description: "Loose",
          refs: [
            { file: "base.dat", m: I },
            { file: "top.dat", m: at(0, 50, 0) },
          ],
        },
      ],
    ]);
    const family = (d: string): Connector[] =>
      d === "Base" ? [socket, { ...socket, kind: "other", m: at(0, -5, 0) }] : d === "Top" ? [peg] : [];
    const read = (n: string) => parts.get(n) ?? null;
    expect(connectorsOf("both.dat", read, family).map((c) => c.kind)).toEqual(["other"]);
    expect(connectorsOf("loose.dat", read, family).map((c) => [c.kind, c.role])).toEqual([
      ["k", "socket"],
      ["other", "socket"],
      ["k", "peg"],
    ]);
    expect(connectorsOf("missing.dat", read, family)).toEqual([]);
  });

  it("a minifig built in code is joined at every joint, at angle 0 as the table places it", () => {
    const torso = minifigConnectors("Minifig Torso");
    const arm = minifigConnectors("Minifig Arm Right");
    const shoulder = torso.find((c) => c.kind === "shoulderRight")!;
    expect(shoulder.name).toBe("Right Shoulder");
    // The arm where 76382 has it.
    const armAt = at(-15.552, 9, 0, turn([0, 0, 1], 9.782, [0, 0, 0]));
    const peg = arm.find((c) => c.kind === "shoulderRight")!;
    expect(jointAngle(shoulder, placed(peg, armAt))).toBeCloseTo(0, 6);
    // Raised: turned about the arm's own X.
    expect(jointAngle(shoulder, placed(peg, compose(armAt, turn([1, 0, 0], -90, [0, 0, 0]))))).toBeCloseTo(-90, 6);
  });
});

describe("a hand's grip on a bar", () => {
  it("goes round it at any of its ports, either way along it, turned any way about it", () => {
    const bar = barSockets([
      { kind: "bar", m: at(0, 0, 0) },
      { kind: "bar", m: at(0, 2, 0) },
      { kind: "pinHole", m: at(9, 9, 9) },
    ]);
    expect(bar).toHaveLength(4);
    const grip = minifigConnectors("Minifig Hand").find((c) => c.kind === "grip")!;
    // The hand placed so its grip's frame is the second port's, then turned about the bar and flipped end for end.
    const onPort = (port: Mat) => compose(port, inverse(grip.m));
    const turned = compose(at(0, 2, 0, turn([0, 1, 0], 40, [0, 0, 0])), inverse(grip.m));
    const flipped = compose(at(0, 2, 0, turn([1, 0, 0], 180, [0, 0, 0])), inverse(grip.m));
    for (const hand of [onPort(at(0, 2, 0)), turned, flipped])
      expect(bar.some((s) => jointAngle(s, placed(grip, hand)) !== null)).toBe(true);
    expect(bar.some((s) => jointAngle(s, placed(grip, onPort(at(0, 1, 0)))) !== null)).toBe(false); // between ports
  });
});

/** The library's parts named, and the parts they're made of, read as connectorsOf wants them. */
async function library(names: string[]): Promise<(n: string) => PartInfo | null> {
  const s = new LibraryService(testLibraryDir);
  const parts = new Map<string, PartInfo | null>();
  let want = names.map((n) => n.toLowerCase());
  while (want.length > 0) {
    const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names: want }));
    const got = JSON.parse(r!.body).files as Record<string, { text: string } | null>;
    const next: string[] = [];
    for (const n of want) {
      const text = got[n]?.text;
      if (!text) {
        parts.set(n, null);
        continue;
      }
      const refs = refsOf(parseDocument(text, n).files[0]).map((x) => ({ file: x.file.toLowerCase(), m: x.m }));
      parts.set(n, {
        description: text
          .split(/\r?\n/)[0]
          .replace(/^\s*0\s+/, "")
          .trim(),
        refs,
      });
      for (const ref of refs) if (!/[\\/]/.test(ref.file) && !parts.has(ref.file) && !next.includes(ref.file)) next.push(ref.file);
    }
    want = next;
  }
  return (n) => parts.get(n.toLowerCase()) ?? null;
}

describe("the library's minifig assemblies, joined by the table", () => {
  /** Each pair of an assembly's pieces the table joins, with its angle: [socket piece, peg piece, kind, angle]. */
  async function joints(name: string) {
    const read = await library([name]);
    const pieces = read(name)!.refs.filter((r) => !/[\\/]/.test(r.file));
    const placedOf = pieces.map((p) => minifigConnectors(read(p.file)?.description ?? "").map((c) => placed(c, p.m)));
    const out: [string, string, string, number][] = [];
    placedOf.forEach((cs, i) =>
      cs.forEach((s) =>
        placedOf.forEach((ps, j) =>
          ps.forEach((p) => {
            const a = jointAngle(s, p);
            if (a !== null) out.push([pieces[i].file, pieces[j].file, s.kind, Math.round(a) || 0]);
          }),
        ),
      ),
    );
    return { out, read };
  }

  it("76382 (torso with arms and hands): shoulders and wrists, the hands as drawn", async () => {
    const { out, read } = await joints("76382.dat");
    expect(out).toEqual([
      ["973.dat", "3818.dat", "shoulderRight", 0],
      ["973.dat", "3819.dat", "shoulderLeft", 0],
      ["3818.dat", "3820.dat", "wrist", 0],
      ["3819.dat", "3820.dat", "wrist", 0],
    ]);
    // As one part: what's left free (its waist, neck and neckwear, and the hands' grips).
    expect(connectorsOf("76382.dat", read, minifigConnectors).map((c) => c.kind)).toEqual(["waist", "neck", "neckwear", "grip", "grip"]);
  });

  it("3815c01 (hips and legs): each leg at its hip", async () => {
    const { out, read } = await joints("3815c01.dat");
    expect(out).toEqual([
      ["3815.dat", "3816.dat", "hipRight", 0],
      ["3815.dat", "3817.dat", "hipLeft", 0],
    ]);
    expect(connectorsOf("3815c01.dat", read, minifigConnectors).map((c) => [c.kind, c.role])).toEqual([
      ["waist", "peg"],
      ["skirt", "socket"],
    ]);
  });

  it("a rider (15396c02): hips at the waist, head on the neck", async () => {
    const { out } = await joints("15396c02.dat");
    const kinds = out.map((j) => j.slice(2));
    expect(kinds).toContainEqual(["waist", 0]);
    expect(kinds).toContainEqual(["neck", 4]); // (the rider's head is turned a little)
  });

  it("a head with its hair (28946)", async () => {
    const { out } = await joints("28946.dat");
    expect(out.map((j) => j.slice(2))).toEqual([["headgear", 0]]);
  });
});
