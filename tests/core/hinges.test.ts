// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseDocument } from "@core/document/io";
import { refsOf, type Mat } from "@core/document/Document";
import { transformPoint } from "@core/ldraw/matrix";
import { HINGES, hingeMechanism, hingeMovement, turn } from "@core/move/hinges";
import { posedMechanism, shapeAtValues, singleJoint } from "@core/move/mechanism";
import { posed, shapeAt } from "@core/move/joints";
import { posedPart } from "@core/move/poseFile";
import { testLibraryDir } from "../../build/devPaths.ts";

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const close = (a: readonly number[], b: readonly number[]) => a.forEach((v, k) => expect(v).toBeCloseTo(b[k], 6));

describe("a turn about a line", () => {
  it("a quarter turn about X through (0, 10, 0): the pivot stays, a point above it goes round", () => {
    const m = turn([1, 0, 0], 90, [0, 10, 0]);
    close(transformPoint(m, [0, 10, 0]), [0, 10, 0]);
    // Right-handed about X, −Y turns to −Z: (0, 0, 0), 10 above the pivot (−Y), goes to 10 from it along −Z.
    close(transformPoint(m, [0, 0, 0]), [0, 10, -10]);
    close(transformPoint(m, [5, 10, 0]), [5, 10, 0]);
  });

  it("no turn: none", () => {
    expect(turn([0, 1, 0], 0, [3, 4, 5])).toEqual(I);
  });
});

/** A made-up hinge: a base, and a top that turns about X at y 10 (as 3937c01's table entry says). */
const HINGE_REFS = [
  { file: "3937.dat", color: 16, m: I },
  { file: "3938.dat", color: 16, m: I },
];

describe("a hinge's movement, from the table", () => {
  it("the shortcut at 0, then places its way (it opens one way only) at most a quarter turn apart that aren't library parts", () => {
    const m = hingeMovement("3937c01.dat", HINGE_REFS)!;
    expect(m.unit).toBe("deg");
    expect([m.min, m.max]).toEqual([0, 90]);
    expect(m.part).toBe("3937c01.dat");
    expect(m.values).toEqual([0, 90]);
    expect(m.shapes).toEqual(["3937c01.dat", null]);
    expect(m.moving.map((p) => p.index)).toEqual([1]);
    expect(shapeAt(m, 0)).toBe("3937c01.dat");
    expect(shapeAt(m, 90)).toBeNull();
    expect(posedPart(singleJoint(m), [90])).toEqual({ shape: null, values: [90] });
  });

  it("its 0 elsewhere (the swivel plate 73983, at right angles): the shortcut at -90, from in line to folded back", () => {
    const refs = [
      { file: "2429.dat", color: 16, m: I },
      { file: "2430.dat", color: 16, m: I },
    ];
    const m = hingeMovement("73983.dat", refs)!;
    expect([m.min, m.max]).toEqual([-90, 90]);
    expect(m.values).toEqual([-90, 0, 90]);
    expect(m.shapes).toEqual(["73983.dat", null, null]);
    expect(shapeAt(m, -90)).toBe("73983.dat");
    // At 0 the top (along +X as drawn) is turned a quarter turn about Y, to -Z: square to the base, not over it (along -X).
    close(posed(m, 0)[1].m, turn([0, 1, 0], 90, [0, 0, 0]));
    close(transformPoint(posed(m, 0)[1].m, [20, 0, 0]), [0, 0, -20]);
    close(transformPoint(posed(m, 90)[1].m, [20, 0, 0]), [-20, 0, 0]);
    expect(hingeMechanism("73983.dat", refs)!.shapes).toEqual([{ part: "73983.dat", values: [-90] }]);
  });

  it("posed: the top turned about its pin, the base where it was", () => {
    const m = hingeMovement("3937c01.dat", HINGE_REFS)!;
    for (const deg of [30, 45, 60, 90]) {
      const [base, top] = posed(m, deg);
      expect(base.m).toEqual(I);
      close(top.m, turn([1, 0, 0], deg, [0, 10, 0]));
    }
  });

  it("right round (a turntable): in quarter turns, all the way", () => {
    const m = hingeMovement("4508c01.dat", [
      { file: "3679.dat", color: 16, m: I },
      { file: "4508.dat", color: 16, m: I },
    ])!;
    expect([...m.values].sort((a, b) => a - b)).toEqual([-180, -90, 0, 90, 180]);
    close(posed(m, 135)[0].m, turn([0, 1, 0], 135, [0, 0, 0]));
    close(posed(m, -170)[0].m, turn([0, 1, 0], -170, [0, 0, 0]));
  });

  it("one way only (a hinge plate that opens up and over): places that way only", () => {
    const m = hingeMovement("98286c01.dat", [
      { file: "98286.dat", color: 16, m: I },
      { file: "98285.dat", color: 16, m: [...I.slice(0, 9), 0, 16, 0] },
    ])!;
    expect(m.values).toEqual([0, -90, -180]);
    expect([m.min, m.max]).toEqual([-180, 0]);
    close(posed(m, -120)[0].m, turn([1, 0, 0], -120, [0, 10, 40]));
  });

  it("not a hinge of the table, or without its piece: none", () => {
    expect(hingeMovement("3001.dat", HINGE_REFS)).toBeNull();
    expect(hingeMovement("3937c01.dat", [HINGE_REFS[0]])).toBeNull();
  });
});

describe("a part with several hinges", () => {
  // A made-up cupboard: its body, and two doors of the same piece (the right one turned over), as 2042c01's table entry has them.
  const turned: Mat = [-1, 0, 0, 0, -1, 0, 0, 0, 1, 52, 135, -16];
  const CUPBOARD = [
    { file: "2042.dat", color: 16, m: I },
    { file: "2043.dat", color: 16, m: [...I.slice(0, 9), -52, 135, -16] },
    { file: "2043.dat", color: 16, m: turned },
  ];

  it("a joint for each door, each turning its own copy of the piece about its own edge", () => {
    const m = hingeMechanism("2042c01.dat", CUPBOARD)!;
    expect(m.joints.map((j) => j.name)).toEqual(["Left Door", "Right Door"]);
    expect(m.joints.map((j) => j.movement.moving[0].index)).toEqual([1, 2]);
    expect(m.shapes).toEqual([{ part: "2042c01.dat", values: [0, 0] }]);
    expect(shapeAtValues(m, [0, 0])).toBe("2042c01.dat");
    expect(shapeAtValues(m, [0, 30])).toBeNull();
    // Only the right door open: the left as drawn.
    const [body, left, right] = posedMechanism(m, [0, 90]);
    expect(body.m).toEqual(I);
    expect(left.m).toEqual(CUPBOARD[1].m);
    close(transformPoint(right.m, [0, 0, 0]), [52, 135, -16]); // its hinge edge stays
    close(transformPoint(right.m, [45, 0, 0]), [52, 135, -61]); // its far edge comes out (−Z)
  });
});

describe("the table's hinges in the library", () => {
  it("each shortcut has the piece its entry turns", async () => {
    const s = new LibraryService(testLibraryDir);
    const names = [...HINGES.keys()];
    const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names }));
    const got = JSON.parse(r!.body).files as Record<string, { text: string } | null>;
    for (const name of names) {
      const text = got[name]?.text;
      expect(text, name).toBeTruthy();
      const refs = refsOf(parseDocument(text!, name).files[0]).map((x) => ({ file: x.file, color: x.color, m: x.m }));
      expect(hingeMechanism(name, refs), name).not.toBeNull();
    }
  });
});
