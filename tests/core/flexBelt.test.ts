// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { PartRef } from "@core/document/Document";
import { flexKindOf } from "@core/flex/families";
import { asCirclePoint, asPlainPoint, circlePoint, keptLength, loopLength, PULLEY_RADIUS, withRadius, withWrap } from "@core/flex/belt";
import { PathCurve, frameMat } from "@core/flex/curve";
import { flexStatus, newPathFile, reshape } from "@core/flex/pathFile";
import { readPath } from "@core/flex/ldcadPath";
import { pathCurve } from "@core/flex/generate";

const ROUND = "Rubber Belt Round 15 /  1.6";
const SQUARE = "Rubber Belt Square 15 /  1.2";
const BELT_LENGTH = Math.PI * 15 * 2.5;

const at = (x: number, y: number, z = 0) => [1, 0, 0, 0, 1, 0, 0, 0, 1, x, y, z];
const refs = (lines: readonly { kind: string }[]) => lines.filter((l): l is PartRef => l.kind === "ref");

describe("rubber belts", () => {
  it("are known by their description: π D mm long, T mm thick, round or square; not the formed ones", () => {
    expect(flexKindOf("85543.dat", ROUND)).toMatchObject({
      family: "belt",
      freeLength: false,
      middle: "4-4cyli.dat",
      loop: { square: false, thickness: 4 },
    });
    expect(flexKindOf("85543.dat", ROUND)!.length).toBeCloseTo(BELT_LENGTH, 6);
    expect(flexKindOf("u151.dat", SQUARE)).toMatchObject({ middle: "box4o4a.dat", loop: { square: true, thickness: 3 } });
    expect(flexKindOf("7336.dat", "Rubber Belt Round 42 /  1.6")!.length).toBeCloseTo(Math.PI * 42 * 2.5, 6);
    expect(flexKindOf("85543-f4.dat", `${ROUND} (Formed for  2 Technic Bushes)`)).toBeNull();
  });

  it("is laid on its own as the library part lies: a loop round one circle point, in its XY plane, its length", () => {
    const f = newPathFile(flexKindOf("85543.dat", ROUND)!, "85543-flex-1.ldr");
    const path = readPath(f)!;
    expect(path.points).toHaveLength(1);
    expect(path.points[0].circle).toMatchObject({ plane: "xy", cw: true });
    expect(path.points[0].circle!.r).toBeCloseTo(18.75, 3);
    expect(pathCurve(path).length).toBeCloseTo(BELT_LENGTH, 1);
    const tubes = refs(f.lines);
    expect(tubes.length).toBeGreaterThan(20);
    expect(tubes.every((r) => r.file === "4-4cyli.dat" && r.color === 16)).toBe(true);
    // Each piece on the circle (radius 18.75 about the origin, z 0), the belt's thickness across (radius 2).
    for (const r of tubes) {
      expect(Math.hypot(r.m[9], r.m[10])).toBeCloseTo(18.75, 1);
      expect(r.m[11]).toBeCloseTo(0, 6);
      expect(Math.hypot(r.m[0], r.m[3], r.m[6])).toBeCloseTo(2, 6);
    }
    expect(flexStatus(f)).toMatchObject({ tooShort: false });
    expect(flexStatus(f)!.target).toBeCloseTo(BELT_LENGTH, 3);
  });

  it("square (u151): open boxes its thickness across, on its circle", () => {
    const f = newPathFile(flexKindOf("u151.dat", SQUARE)!, "u151-flex-1.ldr");
    const boxes = refs(f.lines);
    expect(boxes.every((r) => r.file === "box4o4a.dat")).toBe(true);
    for (const r of boxes) {
      expect(Math.hypot(r.m[9], r.m[10])).toBeCloseTo(18.75, 1);
      expect(Math.hypot(r.m[0], r.m[3], r.m[6])).toBeCloseTo(1.5, 6);
      expect(Math.hypot(r.m[2], r.m[5], r.m[8])).toBeCloseTo(1.5, 6);
    }
  });

  it("put round two pulleys, keeps its length: the one moved slides towards or away from the other", () => {
    const one = circlePoint(at(0, 0), PULLEY_RADIUS);
    const two = circlePoint(at(10, 0), PULLEY_RADIUS);
    const kept = keptLength([one], [one, two], BELT_LENGTH);
    expect(loopLength(kept)).toBeCloseTo(BELT_LENGTH, 2);
    expect(kept[0]).toBe(one);
    // Slid along the line between them: 2 d + 2 π r = L.
    const d = (BELT_LENGTH - 2 * Math.PI * PULLEY_RADIUS) / 2;
    expect(kept[1].m[9]).toBeCloseTo(d, 2);
    expect(kept[1].m[10]).toBeCloseTo(0, 4);
    // Moved off to the side and too far: pulled back in, along the line from the other.
    const far = { ...kept[1], m: at(60, 60) };
    const back = keptLength(kept, [kept[0], far], BELT_LENGTH);
    expect(loopLength(back)).toBeCloseTo(BELT_LENGTH, 2);
    expect(back[1].m[9]).toBeCloseTo(d / Math.SQRT2, 2);
    expect(back[1].m[10]).toBeCloseTo(d / Math.SQRT2, 2);
    // A pulley made bigger: it comes nearer.
    const bigger = keptLength(back, [back[0], withRadius(back[1], 12)], BELT_LENGTH);
    expect(loopLength(bigger)).toBeCloseTo(BELT_LENGTH, 2);
    expect(Math.hypot(bigger[1].m[9], bigger[1].m[10])).toBeLessThan(d);
    // One on its own is made the belt's own size.
    expect(keptLength([one], [one], BELT_LENGTH)[0].circle!.r).toBeCloseTo(18.75, 3);
  });

  it("reshaped round pulleys, is still its length, and too short if they are too big", () => {
    const f = newPathFile(flexKindOf("85543.dat", ROUND)!, "85543-flex-1.ldr");
    const [first] = readPath(f)!.points;
    const g = { ...f, lines: reshape(f, [withRadius(first, PULLEY_RADIUS), circlePoint(at(0, 30), PULLEY_RADIUS)]) };
    expect(readPath(g)!.points).toHaveLength(2);
    expect(flexStatus(g)!.length).toBeCloseTo(BELT_LENGTH, 1);
    expect(flexStatus(g)!.tooShort).toBe(false);
    // Pulleys too big to go round: as near as they go, and too short.
    const h = {
      ...g,
      lines: reshape(
        g,
        readPath(g)!.points.map((p) => withRadius(p, 30)),
      ),
    };
    expect(flexStatus(h)!.tooShort).toBe(true);
  });
});

describe("circle points made from BrickEd", () => {
  // A plain path bending down through its middle point (in its frame's XY plane), and one bending sideways (in ZY).
  const plain = (m: number[], prev = 30, next = 30) => ({
    meta: { cmd: "PATH_POINT", params: [["type", "bezier"]] as [string, string][] },
    m,
    prev,
    next,
  });
  const bent = (side: "y" | "z") => {
    const off: [number, number, number] = side === "y" ? [50, 30, 0] : [50, 0, 30];
    return [
      plain(frameMat([0, 0, 0], [1, 0, 0], [0, 1, 0])),
      plain(frameMat(off, [1, 0, 0], [0, 1, 0])),
      plain(frameMat([100, 0, 0], [1, 0, 0], [0, 1, 0])),
    ];
  };
  const nearest = (curve: PathCurve, p: number[]) => {
    let best = Infinity;
    for (let k = 0; k <= 400; k++) {
      const q = curve.sample((curve.length * k) / 400).p;
      best = Math.min(best, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]));
    }
    return best;
  };

  for (const side of ["y", "z"] as const)
    it(`a via point made one: its circle on the inside of the bend (${side === "y" ? "XY" : "ZY"}), the path touching it where the point was`, () => {
      const points = bent(side);
      const curve = new PathCurve(points);
      const c = asCirclePoint(points, 1, curve, 20);
      expect(c.circle).toMatchObject({ r: 20, plane: side === "y" ? "xy" : "zy" });
      // The centre 20 in from the point, on the inside of the bend: towards the line through the ends.
      const centre = [c.m[9], c.m[10], c.m[11]];
      expect(Math.hypot(centre[0] - 50, centre[1] - points[1].m[10], centre[2] - points[1].m[11])).toBeCloseTo(20, 6);
      const k = side === "y" ? 10 : 11;
      expect(centre[k - 9]).toBeLessThan(points[1].m[k]);
      const round = new PathCurve([points[0], c, points[2]]);
      expect(nearest(round, [50, points[1].m[10], points[1].m[11]])).toBeLessThan(1);
      // The other way round: the path goes round the far side, well off where the point was.
      const other = new PathCurve([points[0], withWrap(c, !c.circle!.cw), points[2]]);
      expect(nearest(other, [50, points[1].m[10], points[1].m[11]])).toBeGreaterThan(20);
      // And made a plain point again: on the path, nearest the centre (the middle of the way round), a bezier point.
      const back = asPlainPoint([points[0], c, points[2]], 1, round);
      expect(back.circle).toBeNull();
      expect(back.meta.params.find(([key]) => key === "type")![1]).toBe("bezier");
      expect(back.meta.params.some(([key]) => /^cir/i.test(key))).toBe(false);
      expect(Math.hypot(back.m[9] - 50, back.m[10] - points[1].m[10], back.m[11] - points[1].m[11])).toBeLessThan(1);
    });

  it("a belt's pulley turned to go round the other way: the belt keeps its length", () => {
    const one = circlePoint(at(0, 0), PULLEY_RADIUS);
    const two = keptLength([one], [one, circlePoint(at(10, 0), PULLEY_RADIUS)], BELT_LENGTH);
    const flipped = keptLength(two, [two[0], withWrap(two[1], false)], BELT_LENGTH);
    expect(flipped[1].circle!.cw).toBe(false);
    expect(flipped[1].meta.params.find(([k]) => k === "cirDir")![1]).toBe("xyCCW");
    expect(loopLength(flipped)).toBeCloseTo(BELT_LENGTH, 2);
  });
});

describe("a belt's pulleys on axles", () => {
  it("stay where they are: another slides to keep the length; all on axles, as it is", () => {
    const one = circlePoint(at(0, 0), PULLEY_RADIUS);
    const two = circlePoint(at(20, 0), PULLEY_RADIUS);
    // (In order round the loop, the way the belt goes round them: else it crosses itself.)
    const three = circlePoint(at(10, -20), PULLEY_RADIUS);
    const before = [one, two, three];
    // The first moved (its part moved, say) and it is on an axle: the last, free, slides instead.
    const moved = [{ ...one, m: at(-5, 0) }, two, three];
    const kept = keptLength(before, moved, BELT_LENGTH, new Set([0]));
    expect(kept[0].m.slice(9)).toEqual([-5, 0, 0]);
    expect(kept[1]).toBe(two);
    expect(kept[2].m.slice(9)).not.toEqual(three.m.slice(9));
    expect(loopLength(kept)).toBeCloseTo(BELT_LENGTH, 2);
    expect(keptLength(before, moved, BELT_LENGTH, new Set([0, 1, 2]))).toEqual(moved);
  });
});
