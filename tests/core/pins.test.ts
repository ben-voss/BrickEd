// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { Mat } from "@core/document/Document";
import { compose, transformPoint } from "@core/ldraw/matrix";
import type { Port } from "@core/ldraw/ports";
import { mirrors } from "@core/connect/connectors";
import { pinConnectors } from "@core/connect/pins";
import { beyond, connect, turnTo, type Node } from "@core/connect/graph";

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
    const beam = pinConnectors(beamPorts);
    const pin = pinConnectors(pinPorts);
    expect(beam.map((c) => c.role)).toEqual(["socket", "socket"]);
    expect(pin.map((c) => c.role)).toEqual(["peg", "peg"]);
    expect([...beam, ...pin].some((c) => mirrors(c.m))).toBe(false);
    expect(beam.every((c) => c.child === "socket" && c.motion.kind === "turn" && c.motion.min === -180 && c.motion.max === 180)).toBe(true);
    // Pegs point out along the pin: into the hole it goes in.
    expect(pin.map((c) => [c.m[1], c.m[4], c.m[7]].map(Math.round))).toEqual([
      [-1, 0, 0],
      [1, 0, 0],
    ]);
  });

  it("a pin in one beam's hole and another beam on it: joined to both; the top beam turns about the pin, the rest stays", () => {
    const nodes: Node[] = [
      { id: 1, m: at(I, 0, 0, 0), connectors: pinConnectors(beamPorts) },
      { id: 2, m: at(UPRIGHT, 0, -10, 0), connectors: pinConnectors(pinPorts) },
      { id: 3, m: at(I, 0, -20, 0), connectors: pinConnectors(beamPorts) },
    ];
    const graph = connect(nodes);
    expect(graph.links.length).toBe(2);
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
    const beam = { id: 1, m: I, connectors: pinConnectors(beamPorts) };
    expect(connect([beam, { id: 2, m: at(UPRIGHT, 5, -10, 0), connectors: pinConnectors(pinPorts) }]).links).toEqual([]);
    expect(connect([beam, { id: 2, m: at(I, 0, -10, 0), connectors: pinConnectors(pinPorts) }]).links).toEqual([]);
  });
});
