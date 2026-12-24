// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseDocument } from "@core/document/io";
import { refsOf, type Mat } from "@core/document/Document";
import { compose, inverse } from "@core/ldraw/matrix";
import { assemblyMechanism } from "@core/connect/assembly";
import { minifigConnectors } from "@core/connect/minifig";
import { posedMechanism, shapeAtValues } from "@core/move/mechanism";
import { posedPart } from "@core/move/poseFile";
import { testLibraryDir } from "../../build/devPaths.ts";

/** A library part's pieces, and each piece's description (for the table). */
async function shortcut(name: string) {
  const s = new LibraryService(testLibraryDir);
  const read = async (names: string[]) => {
    const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names }));
    return JSON.parse(r!.body).files as Record<string, { text: string } | null>;
  };
  const text = (await read([name]))[name]!.text;
  const refs = refsOf(parseDocument(text, name).files[0]).map((r) => ({ file: r.file.toLowerCase(), color: r.color, m: r.m }));
  const pieces = await read([...new Set(refs.map((r) => r.file))]);
  const description = (f: string) => pieces[f]?.text.split(/\r?\n/)[0].replace(/^\s*0\s+/, "") ?? "";
  return { refs, connectorsOf: (f: string) => minifigConnectors(description(f.toLowerCase())) };
}

/** `b`'s placement in `a`'s frame. */
const inFrame = (a: Mat, b: Mat) => compose(inverse(a), b);

describe("a shortcut assembly posed as a movable part", () => {
  it("76382 (torso with arms and hands): its shoulders and wrists, as drawn at 0", async () => {
    const { refs, connectorsOf } = await shortcut("76382.dat");
    const m = assemblyMechanism("76382.dat", refs, connectorsOf)!;
    expect(m.joints.map((j) => j.name)).toEqual(["Left Shoulder", "Left Wrist", "Right Shoulder", "Right Wrist"]);
    expect(m.shapes).toEqual([{ part: "76382.dat", values: [0, 0, 0, 0] }]);
    // As drawn: the library's part, no pose subfile.
    expect(posedPart(m, [0, 0, 0, 0]).shape).toBe("76382.dat");
    expect(shapeAtValues(m, [0, 0, -45, 0])).toBeNull();
  });

  it("the right shoulder turned: the arm and its hand go round together, the torso and the other arm stay", async () => {
    const { refs, connectorsOf } = await shortcut("76382.dat");
    const m = assemblyMechanism("76382.dat", refs, connectorsOf)!;
    const posed = posedMechanism(m, [0, 0, -90, 30]);
    const [torso, armR, armL, handR, handL] = posed;
    expect(torso.m).toEqual(refs[0].m);
    expect(armL.m).toEqual(refs[2].m);
    expect(handL.m).toEqual(refs[4].m);
    expect(armR.m).not.toEqual(refs[1].m);
    // The hand stays on its wrist, turned 30 about it (its peg: its Z).
    const was = inFrame(refs[1].m, refs[3].m);
    const now = inFrame(armR.m, handR.m);
    now.slice(9).forEach((v, k) => expect(v).toBeCloseTo(was[9 + k], 1)); // (within the library's rounding)
    const turned = inFrame(was, now);
    expect((Math.atan2(turned[3], turned[0]) * 180) / Math.PI).toBeCloseTo(30, 1);
  });

  it("3815c01 (hips and legs): each leg, its range ±90", async () => {
    const { refs, connectorsOf } = await shortcut("3815c01.dat");
    const m = assemblyMechanism("3815c01.dat", refs, connectorsOf)!;
    expect(m.joints.map((j) => [j.name, j.movement.min, j.movement.max])).toEqual([
      ["Left Leg", -90, 90],
      ["Right Leg", -90, 90],
    ]);
    const [, legR, legL] = posedMechanism(m, [-90, 0]).map((p) => p.m);
    expect(legL).not.toEqual(refs[2].m);
    expect(legR).toEqual(refs[1].m);
  });

  it("a part whose pieces don't join (a plain torso): none", async () => {
    const { refs, connectorsOf } = await shortcut("973.dat");
    expect(assemblyMechanism("973.dat", refs, connectorsOf)).toBeNull();
  });
});
