// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { clickHingeConnectors } from "../../src/core/connect/clickHinges";
import { jointAngle, placed } from "../../src/core/connect/connectors";
import { portsOfPrimitive } from "../../src/core/ldraw/ports";
import { portsOf } from "./libraryPorts";

const round = (v: readonly number[]) => v.map((x) => Math.round(x * 1000) / 1000 + 0);

describe("click hinges", async () => {
  // 1 x 2 hinge plates: a single finger on one's end, a dual finger on the other's.
  const ports = await portsOf(["44301a.dat", "44302a.dat", "60471.dat"]);
  const hinge = (n: string) => ports.get(n)!.filter((p) => p.kind === "hingeFinger" || p.kind === "hingeFork");

  it("a finger and a fork: on their pivot, the axis across the plate, X along it (into the part; out of it), Z up", () => {
    expect(hinge("44301a.dat").map((p) => [p.kind, round(p.m)])).toEqual([["hingeFinger", [-1, 0, 0, 0, 0, -1, 0, -1, 0, 30, 2, 0]]]);
    // Both halves of the fork the same: one.
    expect(hinge("44302a.dat").map((p) => [p.kind, round(p.m), p.clicks])).toEqual([
      ["hingeFork", [1, 0, 0, 0, 0, -1, 0, 1, 0, 30, 2, 0], 22.5],
    ]);
  });

  it("in line, the fork's plate turned to face the finger's: joined at 0; folded up, at a quarter turn", () => {
    const [socket] = clickHingeConnectors(hinge("44302a.dat"));
    const [peg] = clickHingeConnectors(hinge("44301a.dat"));
    expect([socket.role, peg.role]).toEqual(["socket", "peg"]);
    expect(socket.motion).toEqual({ kind: "turn", min: -90, max: 90, step: 22.5 });
    const facing = [-1, 0, 0, 0, 1, 0, 0, 0, -1, 60, 0, 0];
    expect(jointAngle(placed(socket, facing), peg)).toBeCloseTo(0, 6);
    // The finger's plate turned up a quarter turn about the pivot (its axis along Z).
    const up = [0, -1, 0, 1, 0, 0, 0, 0, 1, 32, -28, 0];
    expect(Math.abs(jointAngle(placed(socket, facing), placed(peg, up))!)).toBeCloseTo(90, 6);
  });

  it("a fork on a plate's side (60471): one, its clicks the same", () => {
    expect(hinge("60471.dat").length).toBe(1);
    expect(hinge("60471.dat")[0].clicks).toBe(22.5);
  });

  it("a 3-position fork clicks every quarter turn; the fingers' common pieces are no fingers of their own", () => {
    expect(portsOfPrimitive("clh7.dat", [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])[0].clicks).toBe(90);
    for (const n of ["clh2c.dat", "clh6c.dat", "clh3q.dat", "clh-finger.dat", "clh-base.dat", "clh5s.dat"])
      expect(portsOfPrimitive(n, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), n).toEqual([]);
  });
});
