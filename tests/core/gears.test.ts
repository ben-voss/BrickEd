// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { Mat } from "@core/document/Document";
import type { Port } from "@core/ldraw/ports";
import { technicConnectors } from "@core/connect/technic";
import { connect, socketOf, type Node } from "@core/connect/graph";
import { gearShape, gearTeeth, gearTrain, meshes, placeGear, type PlacedGear } from "@core/connect/gears";

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const at = (x: number, y: number, z: number): Mat => [...I.slice(0, 9), x, y, z];

/** A beam along X with holes along Y at x = 0, 40, 80 (20 thick, its faces at y ±10). */
const beamPorts: Port[] = [0, 40, 80].flatMap((x) => [
  { kind: "pinHole" as const, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, x, -10, 0] },
  { kind: "pinHole" as const, m: [1, 0, 0, 0, -1, 0, 0, 0, -1, x, 10, 0] },
]);
/** A 4L axle along Y: points every 2 LDU. */
const axlePorts: Port[] = Array.from({ length: 41 }, (_, i) => ({ kind: "shaft" as const, m: [...I.slice(0, 9), 0, -40 + 2 * i, 0] }));
/** A gear's axle hole along Y through its middle, 10 deep. */
const holePorts: Port[] = [
  { kind: "axleHole", m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -5, 0] },
  { kind: "axleHole", m: [1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 5, 0] },
];
const gear = (teeth: number) => gearShape(`Technic Gear ${teeth} Tooth`, holePorts)!;

describe("gears", () => {
  it("teeth from a gear's description; not a rack's or a worm's", () => {
    expect(gearTeeth("Technic Gear 24 Tooth with Single Axle Hole")).toBe(24);
    expect(gearTeeth("=Technic Gear 24 Tooth with Single Axle Hole")).toBe(24);
    expect(gearTeeth("Technic Gear 12 Tooth Double Bevel")).toBe(12);
    expect(gearTeeth("Technic Gear Rack  1 x  4")).toBeNull();
    expect(gearTeeth("Technic Gear Worm Screw")).toBeNull();
    expect(gearTeeth("Brick  2 x  4")).toBeNull();
  });

  it("mesh side by side, their pitch radii apart (1.25 LDU a tooth): an 8 and a 24 two studs apart; not further, nor turned across", () => {
    const g = (node: number, teeth: number, x: number, y = 0, axis: [number, number, number] = [0, 1, 0]): PlacedGear => ({
      node,
      teeth,
      centre: [x, y, 0],
      axis,
    });
    expect(meshes(g(0, 8, 0), g(1, 24, 40))).toBe(true);
    expect(meshes(g(0, 16, 0), g(1, 16, 40))).toBe(true);
    expect(meshes(g(0, 40, 0), g(1, 8, 60))).toBe(true);
    expect(meshes(g(0, 16, 0), g(1, 24, 40))).toBe(false);
    expect(meshes(g(0, 8, 0), g(1, 24, 40, 20))).toBe(false);
    expect(meshes(g(0, 8, 0), g(1, 24, 40, 0, [1, 0, 0]))).toBe(false);
  });

  /** A beam with an axle in each of its first two holes (and the third), a gear on each, below it, of these teeth. */
  function train(teeth: number[], xs: number[]) {
    const nodes: Node[] = [{ id: 1, m: I, connectors: technicConnectors(beamPorts) }];
    xs.forEach((x, k) => {
      nodes.push({ id: 10 + k, m: at(x, 20, 0), connectors: technicConnectors(axlePorts) });
      nodes.push({ id: 20 + k, m: at(x, 30, 0), connectors: technicConnectors(holePorts) });
    });
    const graph = connect(nodes);
    const gears = xs.map((_, k) => placeGear(2 + 2 * k, gear(teeth[k]), nodes[2 + 2 * k].m));
    const bearing = (k: number) =>
      graph.links.find((l) => l.socket.node === 0 && l.peg.node === 1 + 2 * k && socketOf(graph, l).motion.kind === "turnSlide")!;
    return { graph, gears, bearing };
  }

  it("turning one axle turns the gear it meshes with (and its axle) the other way, by the teeth's ratio", () => {
    const { graph, gears, bearing } = train([8, 24], [0, 40]);
    expect(gearTrain(graph, gears, bearing(0))).toEqual([{ nodes: new Set([3, 4]), centre: [40, 30, 0], factor: -1 / 3 }]);
    expect(gearTrain(graph, gears, bearing(1))).toEqual([{ nodes: new Set([1, 2]), centre: [0, 30, 0], factor: -3 }]);
  });

  it("down a train: the third turns the way the first does; none for gears that don't mesh", () => {
    const { graph, gears, bearing } = train([16, 16, 16], [0, 40, 80]);
    const t = gearTrain(graph, gears, bearing(0))!;
    expect(t.map((g) => g.factor)).toEqual([-1, 1]);
    const apart = train([16, 16], [0, 80]);
    expect(gearTrain(apart.graph, apart.gears, apart.bearing(0))).toEqual([]);
  });

  it("jams if the gear it drives is held to what it turns against", () => {
    const { graph, gears, bearing } = train([16, 16], [0, 40]);
    // The second gear fixed to the beam as well.
    const held = { ...graph, links: [...graph.links, { socket: { node: 0, connector: 0 }, peg: { node: 4, connector: 0 }, angle: 0 }] };
    expect(gearTrain(held, gears, bearing(0))).toBeNull();
  });
});
