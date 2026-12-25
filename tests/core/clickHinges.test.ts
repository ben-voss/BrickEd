// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { clickHingeConnectors } from "../../src/core/connect/clickHinges";
import { jointAngle, placed, snappedAngle } from "../../src/core/connect/connectors";
import { HINGE_CLICKS, packPorts, portsOfPrimitive, unpackPorts } from "../../src/core/ldraw/ports";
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
      ["hingeFork", [1, 0, 0, 0, 0, -1, 0, 1, 0, 30, 2, 0], HINGE_CLICKS.every],
    ]);
  });

  it("in line, the fork's plate turned to face the finger's: joined at 0; folded up, at a quarter turn", () => {
    const [socket] = clickHingeConnectors(hinge("44302a.dat"));
    const [peg] = clickHingeConnectors(hinge("44301a.dat"));
    expect([socket.role, peg.role]).toEqual(["socket", "peg"]);
    expect(socket.motion).toEqual({ kind: "turn", min: -90, max: 90, step: 22.5, stops: HINGE_CLICKS.every });
    const facing = [-1, 0, 0, 0, 1, 0, 0, 0, -1, 60, 0, 0];
    expect(jointAngle(placed(socket, facing), peg)).toBeCloseTo(0, 6);
    // The finger's plate turned up a quarter turn about the pivot (its axis along Z).
    const up = [0, -1, 0, 1, 0, 0, 0, 0, 1, 32, -28, 0];
    expect(Math.abs(jointAngle(placed(socket, facing), placed(peg, up))!)).toBeCloseTo(90, 6);
  });

  it("a fork on a plate's side (60471): one, its clicks the same", () => {
    expect(hinge("60471.dat").length).toBe(1);
    expect(hinge("60471.dat")[0].clicks).toEqual(HINGE_CLICKS.every);
  });

  it("upside down: a second socket on the fork, its axis turned round, that the finger turned over joins at 0", () => {
    const sockets = clickHingeConnectors(hinge("44302a.dat"));
    expect(sockets.length).toBe(2);
    expect(round(sockets[1].m)).toEqual([1, 0, 0, 0, 0, 1, 0, -1, 0, 30, 2, 0]);
    const [peg] = clickHingeConnectors(hinge("44301a.dat"));
    const facing = [-1, 0, 0, 0, 1, 0, 0, 0, -1, 60, 0, 0];
    // The finger's plate upside down (turned over about its length, X), its pivot where it was.
    const over = [1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 4, 0];
    expect(jointAngle(placed(sockets[0], facing), placed(peg, over))).toBeNull();
    expect(jointAngle(placed(sockets[1], facing), placed(peg, over))).toBeCloseTo(0, 6);
  });

  it("a 3-position fork clicks every quarter turn; the fingers' common pieces are no fingers of their own", () => {
    expect(portsOfPrimitive("clh7.dat", [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])[0].clicks).toEqual([-90, 0, 90]);
    for (const n of ["clh2c.dat", "clh6c.dat", "clh3q.dat", "clh-finger.dat", "clh-base.dat", "clh5s.dat"])
      expect(portsOfPrimitive(n, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), n).toEqual([]);
  });

  it("7-position forks: their clicks as the library draws their teeth, the one missing clicks 2 and 4 on one side only", () => {
    const I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    expect(portsOfPrimitive("clh10.dat", I)[0].clicks).toEqual([-90, -67.5, -45, 0, 45, 67.5, 90]);
    const clh11 = portsOfPrimitive("clh11.dat", I)[0];
    // (Its frame's Z is the primitive's -Y here, so its clicks turned round.)
    expect(clh11.m[5]).toBeCloseTo(-1, 6);
    expect(clh11.clicks).toEqual([-90, -67.5, -45, -22.5, 0, 45, 90]);
    // Its other half (mirrored across the axis): the same.
    expect(portsOfPrimitive("clh11.dat", [-1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])[0].clicks).toEqual(clh11.clicks);
    // Turned over (half a turn about the way out, Z), its frame's Z along the primitive's Y: the clicks as drawn.
    const over = portsOfPrimitive("clh11.dat", [-1, 0, 0, 0, -1, 0, 0, 0, 1, 0, 0, 0])[0];
    expect(over.m[5]).toBeCloseTo(-1, 6);
    expect(over.clicks).toEqual([-90, -45, 0, 22.5, 45, 67.5, 90]);
    // Packed for the worker and back.
    expect(unpackPorts(packPorts([clh11, over])).map((p) => p.clicks)).toEqual([clh11.clicks, over.clicks]);
  });

  it("snapped to the nearest click, even where they aren't evenly apart", () => {
    const [socket] = clickHingeConnectors(portsOfPrimitive("clh10.dat", [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]));
    expect(socket.motion).toMatchObject({ step: 22.5 });
    expect(snappedAngle(socket.motion, 20)).toBe(0);
    expect(snappedAngle(socket.motion, 30)).toBe(45);
    expect(snappedAngle(socket.motion, -60)).toBe(-67.5);
    expect(snappedAngle(socket.motion, 170)).toBe(90);
  });
});
