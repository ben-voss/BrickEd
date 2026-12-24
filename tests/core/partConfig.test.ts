// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The part knowledge in core/parts (see its README.md), against the
 * library: what each file names is there, and what it says is so.
 */

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseDocument } from "@core/document/io";
import { refsOf } from "@core/document/Document";
import { connectorsOf, jointAngle, placed, type PartInfo } from "@core/connect/connectors";
import { clipPegs, familyOf, MINIFIG_JOINTS, minifigConnectors } from "@core/connect/minifig";
import { gearShape } from "@core/connect/gears";
import { configKey, gearSpec, MINIFIG_FAMILIES } from "@core/parts/config";
import portsJson from "../../src/core/parts/ports.json";
import gearsJson from "../../src/core/parts/gears.json";
import { testLibraryDir } from "../../build/devPaths.ts";
import { portsOf } from "./libraryPorts";

/** Library files' texts by name (null: not in the library). */
async function texts(names: string[]): Promise<Map<string, string | null>> {
  const s = new LibraryService(testLibraryDir);
  const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names }));
  const got = JSON.parse(r!.body).files as Record<string, { text: string } | null>;
  return new Map(names.map((n) => [n, got[n]?.text ?? null]));
}

const named = (o: Record<string, unknown>) => Object.keys(o).filter((k) => !k.startsWith("$"));

describe("the files name what the library has", () => {
  it("ports.json's primitives and parts, and gears.json's parts", async () => {
    const names = [...named(portsJson.primitives), ...named(portsJson.parts), ...named(gearsJson.parts), ...gearsJson.notParts];
    const got = await texts(names);
    for (const n of names) expect(got.get(n), n).toBeTruthy();
  });

  it("minifig.json's joints join families it has", () => {
    const families = new Set(MINIFIG_FAMILIES.map((f) => f.family));
    for (const j of MINIFIG_JOINTS) {
      if (j.parent) expect(families.has(j.parent), j.kind).toBe(true);
      for (const c of j.child) expect(families.has(c), j.kind).toBe(true);
    }
  });
});

describe("clips and handles", async () => {
  const ports = await portsOf([
    "60897.dat",
    "4085c.dat",
    "61252.dat",
    "63868.dat",
    "60470b.dat",
    "2586.dat",
    "38014.dat",
    "3820.dat",
    "3001.dat",
  ]);
  const clips = (n: string) => ports.get(n)!.filter((p) => p.kind === "clip");

  it("a clip primitive's clip, along the bar it holds, out through its opening", () => {
    // Plate 1 x 1 with Clip Vertical (clip5 at the plate's (0, 4, −20)): a bar through it along Y, its opening −Z (X), Z then X.
    const [c] = clips("60897.dat");
    expect(c.m.map((v) => Math.round(v * 100) / 100 + 0)).toEqual([0, 0, 1, 0, 1, 0, -1, 0, 0, 0, 4, -20]);
    expect(clips("4085c.dat")).toHaveLength(1);
    // Horizontal: along X.
    expect(Math.abs(clips("61252.dat")[0].m[0 * 3 + 1])).toBeCloseTo(1);
    expect(clips("63868.dat")).toHaveLength(1);
    expect(clips("60470b.dat")).toHaveLength(2);
  });

  it("not in parts without clips: a brick, a minifig's hand (its grip is its family's)", () => {
    expect(clips("3001.dat")).toEqual([]);
    expect(clips("3820.dat")).toEqual([]);
  });

  it("a clip grips a bar as a hand does", () => {
    const [peg] = clipPegs(ports.get("60897.dat")!);
    expect(peg).toMatchObject({ kind: "grip", role: "peg", motion: { kind: "turnSlide" } });
  });

  it("ports.json's handles: a shield's, a cup's", () => {
    expect(ports.get("2586.dat")!.filter((p) => p.kind === "bar").length).toBeGreaterThan(5);
    expect(ports.get("38014.dat")!.filter((p) => p.kind === "bar").length).toBeGreaterThan(3);
  });
});

describe("minifig families from minifig.json", () => {
  it("hats, helmets and masks as headgear; not plumes, visors or a head with a helmet", () => {
    expect(familyOf("Minifig Captains Hat")).toBe("headgear");
    expect(familyOf("Minifig Construction Helmet with Hair Short")).toBe("headgear");
    expect(familyOf("Minifig Baseball Cap with Button on Top")).toBe("headgear");
    expect(familyOf("Minifig Kendo Mask")).toBe("headgear");
    expect(familyOf("Minifig Plume Dragon")).toBeNull();
    expect(familyOf("Minifig Helmet Visor Pointed with Rounded Nose")).toBeNull();
    expect(familyOf("Minifig Baby Head with Space Helmet and Air Tanks")).toBeNull();
  });

  it("neckwear, skirts, the medium and wooden legs and long arms; not cloth", () => {
    expect(familyOf("Minifig Airtanks")).toBe("neckwear");
    expect(familyOf("Minifig Beard with Rounded End")).toBe("neckwear");
    expect(familyOf("Minifig Backpack Non-Opening")).toBe("neckwear");
    expect(familyOf("Minifig Cape Cloth High Rounded Collar")).toBeNull();
    expect(familyOf("Minifig Skirt Wavy")).toBe("skirt");
    expect(familyOf("Minifig Skirt  1.1L with Straight Bottom")).toBeNull();
    expect(familyOf("Minifig Skirt Round Roman", "75674.dat")).toBeNull();
    expect(familyOf("Minifig Leg Medium Right")).toBe("legRight");
    expect(familyOf("Minifig Leg Wooden")).toBe("legRight");
    expect(familyOf("Minifig Arm Long Left")).toBe("armLongLeft");
  });

  /** The joints between a library assembly's pieces, by the table: [parent, child, kind, angle]. */
  async function joints(name: string) {
    const got = await texts([name]);
    const pieces = refsOf(parseDocument(got.get(name)!, name).files[0]).filter((r) => !/[\\/]/.test(r.file));
    const descs = await texts(pieces.map((p) => configKey(p.file)));
    const description = (f: string) => (descs.get(configKey(f)) ?? "").split(/\r?\n/)[0].replace(/^0\s+/, "");
    const placedOf = pieces.map((p) => minifigConnectors(description(p.file), p.file).map((c) => placed(c, p.m)));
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
    return out;
  }

  it("87858 (torso with long arms): the long arms at the shoulders, the hands at their wrists as drawn", async () => {
    expect(await joints("87858.dat")).toEqual([
      ["973.dat", "87774.dat", "shoulderRight", 0],
      ["973.dat", "87773.dat", "shoulderLeft", 0],
      ["87774.dat", "3820.dat", "wrist", 0],
    ]);
  });

  it("37364 (hips and medium legs), 84637b (a wooden leg): each leg at its hip", async () => {
    expect(await joints("37364.dat")).toEqual([
      ["3815b.dat", "37365.dat", "hipRight", 0],
      ["3815b.dat", "37366.dat", "hipLeft", 0],
    ]);
    expect(await joints("84637b.dat")).toEqual([
      ["3815b.dat", "2532.dat", "hipRight", 0],
      ["3815b.dat", "3817c.dat", "hipLeft", 0],
    ]);
  });

  it("neckwear on a torso (as 979 has airtanks), at its origin", () => {
    const torso = minifigConnectors("Minifig Torso");
    const tanks = minifigConnectors("Minifig Airtanks");
    const socket = torso.find((c) => c.kind === "neckwear" && c.role === "socket")!;
    const peg = tanks.find((c) => c.kind === "neckwear" && c.role === "peg")!;
    expect(jointAngle(socket, peg)).toBe(0);
  });

  it("as one part, the torso with long arms has its neck, waist and neckwear free, and a hand's grip", async () => {
    const got = await texts(["87858.dat", "973.dat", "87773.dat", "87774.dat", "3820.dat"]);
    const read = (n: string): PartInfo | null => {
      const t = got.get(configKey(n));
      if (!t) return null;
      const f = parseDocument(t, n).files[0];
      return { description: t.split(/\r?\n/)[0].replace(/^0\s+/, ""), refs: refsOf(f).map((r) => ({ file: r.file, m: r.m })) };
    };
    const kinds = connectorsOf("87858.dat", read, minifigConnectors).map((c) => c.kind);
    expect(kinds).toEqual(expect.arrayContaining(["waist", "neck", "neckwear", "grip"]));
  });
});

describe("gears from gears.json, in the library", async () => {
  const names = ["4716.dat", "6589.dat", "32270.dat", "3650c.dat", "570.dat"];
  const ports = await portsOf(names);
  const descs = await texts(names);
  const shape = (n: string) => gearShape(descs.get(n)!.split(/\r?\n/)[0].replace(/^0\s+/, ""), ports.get(n)!, n);

  it("each spins about its hole, of its kind and pitch radius", () => {
    expect(shape("4716.dat")).toMatchObject({ kind: "worm", radius: 10 });
    expect(shape("6589.dat")).toMatchObject({ kind: "bevel", teeth: 12, radius: 15 });
    expect(shape("32270.dat")).toMatchObject({ kind: "doubleBevel", teeth: 12 });
    expect(shape("3650c.dat")).toMatchObject({ kind: "crown", teeth: 24 });
    expect(shape("570.dat")).toMatchObject({ teeth: 15, pitch: 3.333 });
  });

  it("the worm along its axle hole (Z)", () => {
    expect(shape("4716.dat")!.axis.map((v) => Math.abs(Math.round(v)))).toEqual([0, 0, 1]);
    expect(gearSpec("Technic Worm Gear 2L")).toBeNull();
  });
});
