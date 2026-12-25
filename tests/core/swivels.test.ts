// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { swivelConnectors } from "../../src/core/connect/swivels";
import { jointAngle, placed } from "../../src/core/connect/connectors";
import { compose, inverse, transformPoint } from "../../src/core/ldraw/matrix";
import { turn } from "../../src/core/move/hinges";
import { portsOf } from "./libraryPorts";

describe("swivels", async () => {
  const ports = await portsOf([
    "3639.dat",
    "3640.dat",
    "2429.dat",
    "2430.dat",
    "73983.dat",
    "3315.dat",
    "3597.dat",
    "3314.dat",
    "784.dat",
    "2347.dat",
    "3433.dat",
  ]);
  const of = (n: string) => swivelConnectors(ports.get(n)!);

  it("an articulated hinge plate's male knuckles turn in the female's: in line, the female turned to face it, at 0", () => {
    const [peg] = of("3639.dat");
    const [socket] = of("3640.dat");
    expect([peg.role, socket.role]).toEqual(["peg", "socket"]);
    const facing = [-1, 0, 0, 0, 1, 0, 0, 0, -1, 0, 0, -120];
    expect(jointAngle(placed(socket, facing), peg)).toBeCloseTo(0, 6);
    // The male turned a quarter turn about the pivot: a quarter turn at the joint.
    const turned = [0, 0, 1, 0, 1, 0, -1, 0, 0, 60, 0, -60];
    expect(Math.abs(jointAngle(placed(socket, facing), placed(peg, turned))!)).toBeCloseTo(90, 6);
  });

  it("a swivel plate's top on its base, as the shortcut has them: at -90 (its 0 at right angles, as the shortcut's pose has it)", () => {
    const [peg] = of("2430.dat");
    const [socket] = of("2429.dat");
    expect(jointAngle(socket, peg)).toBeCloseTo(-90, 6);
    // (A top put on its base goes in there: in line.)
    expect(socket.motion).toMatchObject({ kind: "turn", min: -90, max: 90, rest: -90 });
    // The top turned about the pivot as the shortcut's pose turns it: the joint the pose's value (folded back, 90).
    expect(jointAngle(socket, placed(peg, [0, 0, 1, 0, 1, 0, -1, 0, 0, 0, 0, 0]))).toBeCloseTo(0, 6);
    expect(jointAngle(socket, placed(peg, [-1, 0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 0]))).toBeCloseTo(90, 6);
    // Its top no Technic pin (its pivot is a pin primitive drawn shrunk).
    expect(ports.get("2430.dat")!.filter((p) => p.kind === "pin")).toEqual([]);
  });

  it("a hinge plate (3315) on the female one (3597), facing it a plate higher: in line at 0, folding up only, to where its studs meet hers", () => {
    const [peg] = of("3315.dat");
    const [socket] = of("3597.dat");
    expect(socket.motion).toMatchObject({ kind: "turn", min: 0, max: 150 });
    // The male turned to face her, its knuckles (axis along X) on hers, 4 above her top.
    const male = [-1, 0, 0, 0, 1, 0, 0, 0, -1, 0, -8, -80];
    expect(jointAngle(socket, placed(peg, male))).toBeCloseTo(0, 6);
    // Folded up a quarter turn about the knuckles: standing up from her, at 90.
    const up = compose(turn([1, 0, 0], -90, [0, -4, -24]), male);
    expect(jointAngle(socket, placed(peg, up))).toBeCloseTo(90, 6);
  });

  it("upside down too: a second socket at each hole, turned over, its range turned round, that the holder turned over joins at 0", () => {
    const [peg] = of("3315.dat");
    const sockets = of("3597.dat");
    expect(sockets.length).toBe(2);
    expect(sockets[1].motion).toMatchObject({ min: -150, max: 0 });
    const male = [-1, 0, 0, 0, 1, 0, 0, 0, -1, 0, -8, -80];
    // Turned over about its length (Z) through its knuckles.
    const over = compose(turn([0, 0, 1], 180, [0, -4, -24]), male);
    expect(jointAngle(sockets[0], placed(peg, over))).toBeNull();
    expect(jointAngle(sockets[1], placed(peg, over))).toBeCloseTo(0, 6);
    // Folded the way it can (up, away from her plate: for it, turned over, down): within the range.
    const up = compose(turn([1, 0, 0], -90, [0, -4, -24]), over);
    expect(jointAngle(sockets[1], placed(peg, up))).toBeCloseTo(-90, 6);
  });

  it("the digger bucket holder's knuckles (3315, and the excavator arm's, 3314) take the buckets with the female's knuckles too, upright and beyond them", () => {
    const [holder] = of("3315.dat");
    const [arm] = of("3314.dat");
    // A point in each one's body (its own space): with the holder in line at 0, past its knuckles (z -56), away from it.
    const bodies: Record<string, number[]> = {
      "3597.dat": [0, 0, 0],
      "784.dat": [40, 0, 0],
      "2347.dat": [0, 0, -60],
      "3433.dat": [30, 0, 0],
    };
    for (const [n, body] of Object.entries(bodies)) {
      const [socket] = of(n);
      expect(socket.kind, n).toBe(holder.kind);
      // Where it goes onto the holder (as it stands) at 0: its frame on the holder's.
      const m = compose(holder.m, inverse(socket.m));
      expect(m[4], n).toBeCloseTo(1, 6);
      expect(transformPoint(m, body)[2], n).toBeLessThan(-60);
      expect(jointAngle(placed(socket, m), holder), n).toBeCloseTo(0, 6);
      // And onto the arm's tip: on its knuckles, in line with the arm (beyond the tip, away from the arm's root at the origin).
      const onArm = compose(arm.m, inverse(socket.m));
      const tip = [79.572, -38.97, 0];
      const out = transformPoint(onArm, body).map((v, i) => v - tip[i]);
      expect(out[0] * 79.572 - out[1] * 38.97, n).toBeGreaterThan(0);
    }
  });

  it("the shortcut (73983) has both, one on the other: its own joint, neither free", () => {
    expect(ports.get("73983.dat")!.filter((p) => p.kind === "swivelPin" || p.kind === "swivelHole").length).toBe(2);
    expect(of("73983.dat")).toEqual([]);
  });
});
