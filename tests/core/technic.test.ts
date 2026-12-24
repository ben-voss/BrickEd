// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { Mat } from "@core/document/Document";
import { compose, transformPoint } from "@core/ldraw/matrix";
import type { Port } from "@core/ldraw/ports";
import { mirrors } from "@core/connect/connectors";
import { technicConnectors } from "@core/connect/technic";
import { beyond, connect, socketOf, turnTo, type Node } from "@core/connect/graph";

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const at = (m: Mat, x: number, y: number, z: number): Mat => [...m.slice(0, 9), x, y, z];

/** A 1-hole beam (20 LDU thick, its hole along Y): an opening on each face, +Y into the hole (the bottom's frame mirrored, as the library may draw it). */
const beamPorts: Port[] = [
  { kind: "pinHole", m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -10, 0] },
  { kind: "pinHole", m: [1, 0, 0, 0, -1, 0, 0, 0, 1, 0, 10, 0] },
];
/** A pin along X: each half from its middle, its -Y out along it. */
const pinPorts: Port[] = [
  { kind: "pin", m: [0, 1, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0] },
  { kind: "pin", m: [0, -1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0] },
];
/** A pin turned to stand along Y. */
const UPRIGHT: Mat = [0, -1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0];

describe("pin joints", () => {
  it("a socket at each face of a hole, a peg along each half of a pin: all right-handed, the hole's side turning", () => {
    const beam = technicConnectors(beamPorts);
    const pin = technicConnectors(pinPorts);
    expect(beam.map((c) => [c.kind, c.role])).toEqual([
      ["pin", "socket"],
      ["axle", "socket"],
      ["pin", "socket"],
      ["axle", "socket"],
    ]);
    expect(pin.map((c) => c.role)).toEqual(["peg", "peg"]);
    expect([...beam, ...pin].some((c) => mirrors(c.m))).toBe(false);
    expect(
      beam
        .filter((c) => c.kind === "pin")
        .every((c) => c.child === "socket" && c.motion.kind === "turn" && c.motion.min === -180 && c.motion.max === 180),
    ).toBe(true);
    // Pegs point out along the pin: into the hole it goes in.
    expect(pin.map((c) => [c.m[1], c.m[4], c.m[7]].map(Math.round))).toEqual([
      [-1, 0, 0],
      [1, 0, 0],
    ]);
  });

  it("a pin in one beam's hole and another beam on it: joined to both; the top beam turns about the pin, the rest stays", () => {
    const nodes: Node[] = [
      { id: 1, m: at(I, 0, 0, 0), connectors: technicConnectors(beamPorts) },
      { id: 2, m: at(UPRIGHT, 0, -10, 0), connectors: technicConnectors(pinPorts) },
      { id: 3, m: at(I, 0, -20, 0), connectors: technicConnectors(beamPorts) },
    ];
    const graph = connect(nodes);
    expect(graph.links.length).toBe(2);
    expect(graph.links.every((l) => socketOf(graph, l).kind === "pin")).toBe(true);
    const top = graph.links.find((l) => l.socket.node === 2)!;
    const side = beyond(graph, top)!;
    expect(side.side).toBe("socket");
    expect([...side.nodes]).toEqual([2]);
    // A quarter turn: the top beam's end (20 along X) goes round to Z; the pin's axis stays put.
    const t = turnTo(graph, top, top.angle + 90, side.side);
    const end = transformPoint(compose(t, nodes[2].m), [20, 0, 0]).map((v) => Math.round(v) + 0);
    expect([end[0], end[1], Math.abs(end[2])]).toEqual([0, -20, 20]);
    expect(transformPoint(t, [0, -50, 0]).map((v) => Math.round(v) + 0)).toEqual([0, -50, 0]);
  });

  it("not joined: a pin beside a hole, or across it", () => {
    const beam = { id: 1, m: I, connectors: technicConnectors(beamPorts) };
    expect(connect([beam, { id: 2, m: at(UPRIGHT, 5, -10, 0), connectors: technicConnectors(pinPorts) }]).links).toEqual([]);
    expect(connect([beam, { id: 2, m: at(I, 0, -10, 0), connectors: technicConnectors(pinPorts) }]).links).toEqual([]);
  });
});

/** A 4L axle along X (as the library has it): its points every 2 LDU, its arms along Y and Z. */
const axlePorts: Port[] = Array.from({ length: 41 }, (_, i) => ({
  kind: "shaft" as const,
  m: [0, 1, 0, -1, 0, 0, 0, 0, 1, -40 + 2 * i, 0, 0],
}));
/** A gear's axle hole along Y, 10 LDU deep: an opening on each face, +Y into it. */
const gearPorts: Port[] = [
  { kind: "axleHole", m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -5, 0] },
  { kind: "axleHole", m: [-1, 0, 0, 0, -1, 0, 0, 0, 1, 0, 5, 0] },
];
/** An axle stood up along Y. */
const UP: Mat = [0, 1, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0];

describe("axle joints", () => {
  it("an axle's points are pegs either way along it; an axle hole holds it in quarter turns, a pin hole lets it turn", () => {
    const axle = technicConnectors(axlePorts);
    expect(axle.length).toBe(82);
    expect(axle.every((c) => c.kind === "axle" && c.role === "peg")).toBe(true);
    expect(technicConnectors(gearPorts).map((c) => c.motion)).toEqual([
      { kind: "slide", step: 90 },
      { kind: "slide", step: 90 },
    ]);
    expect(
      technicConnectors(beamPorts)
        .filter((c) => c.kind === "axle")
        .every((c) => c.motion.kind === "turnSlide" && !c.child),
    ).toBe(true);
  });

  it("an axle through a beam's hole, anywhere along it, and a gear on it below: turning it turns the axle and the gear, not the beam", () => {
    const nodes: Node[] = [
      { id: 1, m: I, connectors: technicConnectors(beamPorts) },
      { id: 2, m: at(UP, 0, 13, 0), connectors: technicConnectors(axlePorts) },
      { id: 3, m: at(I, 0, 30, 0), connectors: technicConnectors(gearPorts) },
    ];
    const graph = connect(nodes);
    const kinds = graph.links.map((l) => `${l.socket.node}-${l.peg.node}:${socketOf(graph, l).motion.kind}`).sort();
    expect(kinds).toEqual(["0-1:turnSlide", "0-1:turnSlide", "2-1:slide", "2-1:slide"]);
    // The gear hangs on the axle (its side the child): the axle and the beam aren't beyond it.
    const held = graph.links.find((l) => l.socket.node === 2)!;
    expect([...beyond(graph, held)!.nodes]).toEqual([2]);
    const bearing = graph.links.find((l) => l.socket.node === 0)!;
    const side = beyond(graph, bearing)!;
    expect(side.side).toBe("peg");
    expect([...side.nodes].sort()).toEqual([1, 2]);
  });

  it("an axle through two beams joined another way still turns in both (they are on its line); not if held off it", () => {
    const fixed = { kind: "fixed" } as const;
    const joint = (kind: string, role: "socket" | "peg", x: number, y: number) => ({ kind, role, m: at(I, x, y, 0), motion: fixed });
    // Two beams 40 apart, each with a hole along Y at x = 0, held 20 off the axle's line by a frame; an axle through both.
    const nodes: Node[] = [
      { id: 1, m: I, connectors: [...technicConnectors(beamPorts), joint("frame", "peg", 20, 0)] },
      { id: 2, m: at(I, 0, 40, 0), connectors: [...technicConnectors(beamPorts), joint("frame", "peg", 20, 0)] },
      { id: 3, m: at(UP, 0, 20, 0), connectors: technicConnectors(axlePorts) },
      { id: 4, m: I, connectors: [joint("frame", "socket", 20, 0), joint("frame", "socket", 20, 40)] },
    ];
    const graph = connect(nodes);
    const bearings = graph.links.filter((l) => socketOf(graph, l).motion.kind === "turnSlide");
    expect(new Set(bearings.map((l) => l.socket.node))).toEqual(new Set([0, 1]));
    expect(graph.links.length).toBe(bearings.length + 2);
    expect([...beyond(graph, bearings[0])!.nodes]).toEqual([2]);
    // Held to a beam off its line too: it can't turn.
    // (The axle's own frame stands it up: the lock at (20, 0, 0) in the model, turned back.)
    const lock = { kind: "lock", role: "peg" as const, m: [0, -1, 0, 1, 0, 0, 0, 0, 1, 20, 20, 0], motion: fixed };
    nodes[2] = { ...nodes[2], connectors: [...nodes[2].connectors, lock] };
    nodes[0] = { ...nodes[0], connectors: [...nodes[0].connectors, joint("lock", "socket", 20, 0)] };
    const locked = connect(nodes);
    expect(
      beyond(
        locked,
        locked.links.find((l) => socketOf(locked, l).motion.kind === "turnSlide")!,
      ),
    ).toBeNull();
  });
});
