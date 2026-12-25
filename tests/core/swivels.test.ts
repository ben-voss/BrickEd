// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { swivelConnectors } from "../../src/core/connect/swivels";
import { jointAngle, placed } from "../../src/core/connect/connectors";
import { portsOf } from "./libraryPorts";

describe("swivels", async () => {
  const ports = await portsOf(["3639.dat", "3640.dat", "2429.dat", "2430.dat", "73983.dat"]);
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

  it("the shortcut (73983) has both, one on the other: its own joint, neither free", () => {
    expect(ports.get("73983.dat")!.filter((p) => p.kind === "swivelPin" || p.kind === "swivelHole").length).toBe(2);
    expect(of("73983.dat")).toEqual([]);
  });
});
