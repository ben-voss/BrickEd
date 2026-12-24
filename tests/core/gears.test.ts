// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { Mat } from "@core/document/Document";
import type { Port } from "@core/ldraw/ports";
import { technicConnectors } from "@core/connect/technic";
import { connect, socketOf, type Node } from "@core/connect/graph";
import { clashes, gearShape, gearTeeth, gearTrain, meshes, PITCH, placeGear, type PlacedGear } from "@core/connect/gears";
import { gearSpec, type GearKind } from "@core/parts/config";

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

/** A gear of `teeth` placed at `centre` spinning about `axis` (as gears.json makes a Technic gear of `kind`). */
const placed = (
  node: number,
  teeth: number,
  centre: [number, number, number],
  axis: [number, number, number],
  kind: GearKind = "spur",
  radius = PITCH * teeth,
): PlacedGear => ({ node, teeth, pitch: PITCH, kind, radius, centre, axis });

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
    const g = (node: number, teeth: number, x: number, y = 0, axis: [number, number, number] = [0, 1, 0]): PlacedGear =>
      placed(node, teeth, [x, y, 0], axis);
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
    // (About the joint's own axis: the bearing's Y.)
    const y = (k: number) =>
      socketOf(graph, bearing(k))
        .m.filter((_, i) => i % 3 === 1)
        .slice(0, 3);
    expect(gearTrain(graph, gears, bearing(0))).toEqual([{ nodes: new Set([3, 4]), centre: [40, 30, 0], axis: y(0), factor: -1 / 3 }]);
    expect(gearTrain(graph, gears, bearing(1))).toEqual([{ nodes: new Set([1, 2]), centre: [0, 30, 0], axis: y(1), factor: -3 }]);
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

  it("kinds and pitches from gears.json: bevels, crowns and worms by description; the large-tooth gears and worms by part; not a one-way gear's pieces", () => {
    expect(gearSpec("Technic Gear 12 Tooth Bevel")).toEqual({ teeth: 12, pitch: PITCH, kind: "bevel" });
    expect(gearSpec("Technic Gear 20 Tooth Double Bevel")?.kind).toBe("doubleBevel");
    expect(gearSpec("Technic Gear 24 Tooth Crown Type 2")?.kind).toBe("crown");
    expect(gearSpec("Duplo Gear 24 Tooth")).toEqual({ teeth: 24, pitch: 2.5, kind: "spur" });
    expect(gearSpec("Technic Gear 15 Large Tooth", "570.dat")).toEqual({ teeth: 15, pitch: 3.333, kind: "spur" });
    expect(gearSpec("Technic Worm Gear 2L", "4716.dat")).toEqual({ teeth: 1, pitch: PITCH, kind: "worm", radius: 10 });
    expect(gearSpec("Technic Gear 20 Tooth One Way Lid", "7141.dat")).toBeNull();
    expect(gearSpec("Technic Gear 20 Tooth One Way Case", "7139.dat")?.teeth).toBe(20);
  });

  it("mesh only with their own pitch; a single bevel not side by side, but at right angles; a crown across a spur gear", () => {
    const large = { ...placed(1, 15, [80, 0, 0], [0, 1, 0]), pitch: 3.333, radius: 50 };
    expect(meshes({ ...placed(0, 9, [0, 0, 0], [0, 1, 0]), pitch: 3.333, radius: 30 }, large)).toBe(true);
    expect(meshes(placed(0, 24, [0, 0, 0], [0, 1, 0]), { ...large, centre: [80, 0, 0] })).toBe(false);
    // Two 12 tooth bevels: side by side, no; their axles meeting at right angles, each 15 LDU (the other's radius) from where they meet, yes.
    expect(meshes(placed(0, 12, [0, 0, 0], [0, 1, 0], "bevel"), placed(1, 12, [30, 0, 0], [0, 1, 0], "bevel"))).toBe(false);
    expect(meshes(placed(0, 12, [15, 0, 0], [1, 0, 0], "bevel"), placed(1, 12, [0, 15, 0], [0, 1, 0], "bevel"))).toBe(true);
    expect(meshes(placed(0, 12, [15, 0, 0], [1, 0, 0], "spur"), placed(1, 12, [0, 15, 0], [0, 1, 0], "spur"))).toBe(false);
    // A 24 tooth crown (radius 30) flat, an 8 tooth (radius 10) on an axle across it, at its rim: 10 above it, 30 from its axle.
    expect(meshes(placed(0, 24, [0, 0, 0], [0, 1, 0], "crown"), placed(1, 8, [30, -10, 0], [1, 0, 0]))).toBe(true);
  });

  it("at right angles, turns the other gear about its own axle by the ratio", () => {
    const { graph, gears, bearing } = train([12], [0]);
    // A second bevel across the first (on the bearing's axle, Y, at the gear's 30), its axle along X.
    const nodes = [...graph.nodes, { id: 99, m: I, connectors: [] }];
    const first = gears[0];
    const across = placed(nodes.length - 1, 20, [first.centre[0] + 15, first.centre[1] + 25, 0], [1, 0, 0], "doubleBevel");
    const bevels = [{ ...first, kind: "doubleBevel" as const }, across];
    const t = gearTrain({ ...graph, nodes }, bevels, bearing(0))!;
    expect(t).toHaveLength(1);
    expect(t[0].axis).toEqual([1, 0, 0]);
    expect(Math.abs(t[0].factor)).toBeCloseTo(12 / 20);
  });

  it("a worm turns a gear a tooth a turn, the way its thread winds; the gear can't turn the worm", () => {
    // The gear on the bearing's axle as a worm (radius 10, its axle along Y); a 24 tooth gear across it, on its own, its axle along Z, 40 away.
    const { graph, gears, bearing } = train([8, 16], [0, 40]);
    const nodes = [...graph.nodes, { id: 99, m: I, connectors: [] }];
    const worm = { ...gears[0], kind: "worm" as const, teeth: 1, radius: 10 };
    const wheel = placed(nodes.length - 1, 24, [40, worm.centre[1], 0], [0, 0, 1]);
    const t = gearTrain({ ...graph, nodes }, [worm, wheel], bearing(0))!;
    expect(t).toHaveLength(1);
    expect(t[0].nodes).toEqual(new Set([nodes.length - 1]));
    expect(Math.abs(t[0].factor)).toBeCloseTo(1 / 24);
    expect(t[0].axis).toEqual([0, 0, 1]);
    // Which way: a right-handed thread turned about its axis goes back along it where it meets the wheel
    // (here at its −X side, moving along +Z × −X = −Y when the wheel turns forward about +Z).
    const along = socketOf({ ...graph, nodes }, bearing(0)).m[4];
    expect(Math.sign(t[0].factor)).toBe(Math.sign(along));
    // Placed mirrored, a worm's thread is left-handed: the other way.
    const left = gearTrain({ ...graph, nodes }, [{ ...worm, hand: -1 as const }, wheel], bearing(0))!;
    expect(left[0].factor).toBeCloseTo(-t[0].factor);
    // A gear turning a worm: jams. (The 16 tooth gear on the second bearing's axle, radius 20; a worm on its own across it, 30 away.)
    const driver = gears[1];
    const free = placed(nodes.length - 1, 1, [driver.centre[0] + 30, driver.centre[1], 0], [0, 0, 1], "worm", 10);
    expect(meshes(driver, free)).toBe(true);
    expect(gearTrain({ ...graph, nodes }, [driver, free], bearing(1))).toBeNull();
  });

  it("gears in each other clash: side by side in one plane, nearer than meshing; not meshing, nor a gear's thickness apart along the axle", () => {
    const big = placed(0, 16, [0, 0, 0], [0, 1, 0]);
    // (A 12 tooth gear: radius 15; meshing 35 away.)
    expect(clashes(big, placed(1, 12, [20, 0, 0], [0, 1, 0]))).toBe(true);
    expect(clashes(big, placed(1, 12, [0, 0, 0], [0, -1, 0]))).toBe(true);
    expect(clashes(big, placed(1, 12, [35, 0, 0], [0, 1, 0]))).toBe(false);
    expect(clashes(big, placed(1, 12, [50, 0, 0], [0, 1, 0]))).toBe(false);
    expect(clashes(big, placed(1, 12, [0, 8, 0], [0, 1, 0]))).toBe(false);
    expect(clashes(big, placed(1, 12, [20, 0, 0], [1, 0, 0]))).toBe(false);
  });
});
