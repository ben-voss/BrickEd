// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseDocument } from "@core/document/io";
import { refsOf } from "@core/document/Document";
import type { Mat } from "@core/document/Document";
import { between, movementOf, posed, screw, shapeAt, type ShapePieces } from "@core/move/joints";
import { testLibraryDir } from "../../build/devPaths.ts";

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
/** A turn of `deg` about X through (0, y, z). */
function turnX(deg: number, y: number, z: number): Mat {
  const a = (deg * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  // p + R (q - p): R q + (p - R p).
  return [1, 0, 0, 0, c, -s, 0, s, c, 0, y - (c * y - s * z), z - (s * y + c * z)];
}
const close = (a: readonly number[], b: readonly number[], digits = 4) => a.forEach((v, k) => expect(v).toBeCloseTo(b[k], digits));

describe("the motion between two placements", () => {
  it("a slide: no turn, along the way it went, as far", () => {
    const s = screw(I, [...I.slice(0, 9), 0, -68, 0]);
    expect(s.angle).toBe(0);
    close(s.axis, [0, -1, 0]);
    expect(s.along).toBeCloseTo(68, 6);
  });

  it("a turn about a pivot off the origin: its axis, angle and pivot; half way there is half the turn", () => {
    const b = turnX(30, 26, -9);
    const s = screw(I, b);
    close(s.axis, [1, 0, 0]);
    expect((s.angle * 180) / Math.PI).toBeCloseTo(30, 6);
    expect(s.along).toBeCloseTo(0, 6);
    close(s.pivot.slice(1), [26, -9]);
    close(between(I, b, 0.5), turnX(15, 26, -9));
  });
});

/** Shapes of a made-up part: a body, and a rod that slides 68 up (−Y) from the first shape to the second. */
const CYLINDER: ShapePieces[] = [
  {
    part: "x-f1.dat",
    refs: [
      { file: "body.dat", color: 16, m: I },
      { file: "rod.dat", color: 0, m: [...I.slice(0, 9), 0, -120, 0] },
    ],
  },
  {
    part: "x-f2.dat",
    refs: [
      { file: "body.dat", color: 16, m: I },
      { file: "rod.dat", color: 0, m: [...I.slice(0, 9), 0, -188, 0] },
    ],
  },
];

describe("a part's movement, from its shapes", () => {
  it("a slide: in LDU, 0 at the first shape, the second's as far as its piece went", () => {
    const m = movementOf(CYLINDER)!;
    expect(m).toMatchObject({ unit: "LDU", values: [0, 68], min: 0, max: 68 });
    expect(m.moving.map((p) => p.index)).toEqual([1]);
    expect(posed(m, 34)[1].m.slice(9)).toEqual([0, -154, 0]);
    expect(posed(m, 500)[1].m.slice(9)).toEqual([0, -188, 0]); // kept within its range
    expect(posed(m, 0)[0]).toEqual(CYLINDER[0].refs[0]);
    expect(shapeAt(m, 68)).toBe("x-f2.dat");
    expect(shapeAt(m, 34)).toBeNull();
  });

  it("a turn either way: in degrees, each shape's angle signed; between two shapes, the share of the turn between them", () => {
    const lever = (deg: number): ShapePieces => ({
      part: `v-f${deg === 0 ? 1 : deg > 0 ? 2 : 3}.dat`,
      refs: [
        { file: "body.dat", color: 16, m: I },
        { file: "lever.dat", color: 0, m: compose3(turnX(deg, 26, -9), [...I.slice(0, 9), 0, 26, -9]) },
      ],
    });
    const m = movementOf([lever(0), lever(30), lever(-30)])!;
    expect(m.unit).toBe("deg");
    expect(m.values).toEqual([0, 30, -30]);
    expect([m.min, m.max]).toEqual([-30, 30]);
    close(posed(m, -10)[1].m, lever(-10).refs[1].m);
    close(posed(m, 20)[1].m, lever(20).refs[1].m);
  });

  it("isn't one if the shapes aren't the same pieces, or nothing moves", () => {
    expect(
      movementOf([CYLINDER[0], { ...CYLINDER[1], refs: [CYLINDER[1].refs[0], { ...CYLINDER[1].refs[1], file: "other.dat" }] }]),
    ).toBeNull();
    expect(movementOf([CYLINDER[0], { ...CYLINDER[0], part: "x-f2.dat" }])).toBeNull();
    expect(movementOf([CYLINDER[0]])).toBeNull();
    // A third shape where the rod is as the first has it, but the body has moved: two movements, not one.
    const third: ShapePieces = {
      part: "x-f3.dat",
      refs: [{ ...CYLINDER[0].refs[0], m: [...I.slice(0, 9), 5, 0, 0] }, CYLINDER[0].refs[1]],
    };
    expect(movementOf([...CYLINDER, third])).toBeNull();
  });

  it("a piece drawn in each shape (a spring) is the first's drawing, stretched between where the shapes have its ends", () => {
    // A spring from y 40 to 40 + its length: 120 long in the first shape, 80 in the second; the rod slides 40 with it.
    const shape = (k: 1 | 2, rodY: number): ShapePieces => ({
      part: `s-f${k}.dat`,
      refs: [
        { file: "body.dat", color: 16, m: I },
        { file: "rod.dat", color: 16, m: [...I.slice(0, 9), 0, rodY, 0] },
        { file: `spring-f${k}.dat`, color: 494, m: [...I.slice(0, 9), 0, 40, 0] },
      ],
    });
    const m = movementOf([shape(1, 170), shape(2, 130)])!;
    expect(m).toMatchObject({ unit: "LDU", values: [0, 40] });
    const extent = (f: string) => (f === "spring-f1.dat" ? { minY: 0, maxY: 120 } : f === "spring-f2.dat" ? { minY: 0, maxY: 80 } : null);
    const spring = posed(m, 20, extent)[2];
    expect(spring.file).toBe("spring-f1.dat");
    // 100 long: its Y scaled 100/120, still starting at y 40.
    expect(spring.m[4]).toBeCloseTo(100 / 120, 6);
    expect(spring.m[10]).toBeCloseTo(40, 6);
    // Without its extent: the nearer shape's drawing.
    expect(posed(m, 30)[2].file).toBe("spring-f2.dat");
  });
});

function compose3(a: Mat, b: Mat): Mat {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push(a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c]);
  for (let r = 0; r < 3; r++) out.push(a[3 * r] * b[9] + a[3 * r + 1] * b[10] + a[3 * r + 2] * b[11] + a[9 + r]);
  return out;
}

/** A library part's shapes (`-f1`, `-f2`, … as far as the library has them), read at test time. */
async function shapesOf(base: string): Promise<ShapePieces[]> {
  const s = new LibraryService(testLibraryDir);
  const names = Array.from({ length: 6 }, (_, k) => `${base}-f${k + 1}.dat`);
  const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names }));
  const got = JSON.parse(r!.body).files as Record<string, { text: string } | null>;
  return names.flatMap((n) => {
    const text = got[n]?.text;
    return text ? [{ part: n, refs: refsOf(parseDocument(text, n).files[0]).map((x) => ({ file: x.file, color: x.color, m: x.m })) }] : [];
  });
}

describe("movable parts in the library", () => {
  // [part, LDU or degrees, each shape's value].
  const PARTS: [string, "LDU" | "deg", number[]][] = [
    ["2793c01", "LDU", [0, 68]], // pneumatic cylinder
    ["127c01", "LDU", [0, 72]], // pneumatic cylinder, 1 port
    ["19475", "LDU", [0, 38]], // pneumatic cylinder 1 x 1 x 5
    ["74982", "LDU", [0, 40]], // pneumatic pump 1 x 1 x 5.5
    ["61927", "LDU", [0, 100]], // linear actuator
    ["4694c01", "deg", [0, 30, -30]], // pneumatic valve
    ["19474", "deg", [0, 30, -30]], // pneumatic valve with axle hole
    ["41475", "LDU", [0, 40]], // shock absorber with its spring
    ["63144", "LDU", [0, 60]], // shock absorber, no spring
  ];
  for (const [base, unit, values] of PARTS)
    it(`${base}: moves ${unit === "deg" ? "turning" : "sliding"}; at each shape's value, its pieces as that shape has them`, async () => {
      const shapes = await shapesOf(base);
      const m = movementOf(shapes)!;
      expect(m).not.toBeNull();
      expect(m.unit).toBe(unit);
      expect(m.values.map((v) => Math.round(v))).toEqual(values);
      shapes.forEach((shape, k) => {
        const got = posed(m, m.values[k]);
        shape.refs.forEach((r, i) => {
          // (A piece drawn in each shape: without extents, the shape's own drawing.)
          expect(got[i].file.toLowerCase()).toBe(r.file.toLowerCase());
          // (To 2 places: the library's turns are written to 3 or 4, 0.866 for cos 30°.)
          close(got[i].m, r.m, 2);
        });
      });
    });
});
