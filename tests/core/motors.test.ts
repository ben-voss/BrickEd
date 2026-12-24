// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { Mat } from "@core/document/Document";
import { technicConnectors } from "@core/connect/technic";
import { MOTOR_JOINT, motorConnectors } from "@core/connect/motors";
import { beyond, connect, socketOf, SPIN_JOINT, spinJoint } from "@core/connect/graph";
import { motorSpec } from "@core/parts/config";
import motors from "@core/parts/motors.json";
import { portsOf } from "./libraryPorts";

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

describe("motors", () => {
  it("every motor in motors.json drives axle holes on its output's line; its body's are held as any part's", async () => {
    const names = Object.keys(motors.parts).filter((k) => !k.startsWith("$"));
    const ports = await portsOf(names);
    for (const n of names) {
      const spec = motorSpec(n)!;
      expect(spec.rpm, n).toBeGreaterThan(0);
      const out = motorConnectors(n, technicConnectors(ports.get(n)!));
      const driven = out.filter((c) => c.name === MOTOR_JOINT);
      expect(driven.length, n).toBeGreaterThan(0);
      expect(
        driven.every((c) => c.role === "socket" && c.motion.kind === "turnSlide"),
        n,
      ).toBe(true);
    }
    // The EV3 large motor: its hub's four faces; the holes in its body for fixing it hold an axle still.
    const ev3 = motorConnectors("95658.dat", technicConnectors(ports.get("95658.dat")!));
    expect(ev3.filter((c) => c.name === MOTOR_JOINT)).toHaveLength(4);
    expect(ev3.filter((c) => c.kind === "axle" && c.motion.kind === "slide")).toHaveLength(6);
  }, 120000);

  it("not a motor: its connectors as they were", () => {
    const c = [{ kind: "axle", role: "socket" as const, m: I, motion: { kind: "slide" as const, step: 90 } }];
    expect(motorConnectors("4019.dat", c)).toEqual(c);
    expect(motorSpec("4019.dat")).toBeNull();
  });

  it("an axle in a motor's output turns in it, what it holds with it, the motor staying", async () => {
    const ports = await portsOf(["58120.dat", "3705.dat", "4019.dat"]);
    // The axle (along X) turned to the motor's output (along Z), through it; a gear on it beyond.
    const axle: Mat = [0, 0, -1, 0, 1, 0, 1, 0, 0, 0, 0, 30];
    const gear: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 60];
    const graph = connect([
      { id: 1, m: I, connectors: motorConnectors("58120.dat", technicConnectors(ports.get("58120.dat")!)) },
      { id: 2, m: axle, connectors: technicConnectors(ports.get("3705.dat")!) },
      { id: 3, m: gear, connectors: technicConnectors(ports.get("4019.dat")!) },
    ]);
    const link = graph.links.find((l) => socketOf(graph, l).name === MOTOR_JOINT)!;
    expect(link).toBeDefined();
    expect(beyond(graph, link)).toEqual({ side: "peg", nodes: new Set([1, 2]) });
  });
});

describe("spinJoint", () => {
  it("an axle and the gear on it, held by nothing else, spin together on the axle's line", async () => {
    const ports = await portsOf(["3705.dat", "4019.dat"]);
    const gear: Mat = [0, 0, 1, 0, 1, 0, -1, 0, 0, 20, 0, 0];
    const graph = connect([
      { id: 1, m: I, connectors: technicConnectors(ports.get("3705.dat")!) },
      { id: 2, m: gear, connectors: technicConnectors(ports.get("4019.dat")!) },
    ]);
    expect(graph.links.length).toBeGreaterThan(0);
    const spin = spinJoint(graph, new Set([0, 1]))!;
    expect(socketOf(spin.graph, spin.link).name).toBe(SPIN_JOINT);
    // Along the axle (its X).
    const s = socketOf(spin.graph, spin.link).m;
    expect(Math.abs(s[3 * 0 + 1])).toBeCloseTo(1);
    expect(beyond(spin.graph, spin.link)).toEqual({ side: "peg", nodes: new Set([0, 1]) });
    // An axle on its own holds nothing: no joint.
    const lone = connect([{ id: 1, m: I, connectors: technicConnectors(ports.get("3705.dat")!) }]);
    expect(spinJoint(lone, new Set([0]))).toBeNull();
  });
});
