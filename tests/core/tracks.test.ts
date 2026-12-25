// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { Mat } from "@core/document/Document";
import { connectorsOf, type Connector } from "@core/connect/connectors";
import { connect } from "@core/connect/graph";
import { transformPoint } from "@core/ldraw/matrix";
import {
  along,
  lanesOf,
  locate,
  placeLanes,
  pointAt,
  shapeLanes,
  trackConnectors,
  trackNet,
  trainPlace,
  trainPose,
  travelled,
  zeroNear,
  type PlacedLane,
} from "@core/connect/tracks";
import { bogieSpec, trackSpec, trainSpec } from "@core/parts/config";
import tracks from "@core/parts/tracks.json";
import { libraryTexts, lowestAt, pointsOf, readerOf, trianglesOf } from "./libraryPorts";

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const at = (x: number, y: number, z: number, m: Mat = I): Mat => [...m.slice(0, 9), x, y, z];
/** A turn of `deg` about Y (LDraw: from X towards −Z, seen from above). */
const yaw = (deg: number, x = 0, y = 0, z = 0): Mat => {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [c, 0, s, 0, 1, 0, -s, 0, c, x, y, z];
};
const ends = (cs: readonly Connector[]) =>
  cs
    .filter((c) => c.role === "peg")
    .map((c) => ({ at: c.m.slice(9).map((v) => Math.round(v * 1000) / 1000), out: [c.m[1], c.m[4], c.m[7]] }));
const close = (a: readonly number[], b: readonly number[], digits = 3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], digits));
const netOf = (...parts: [string, Mat][]) => {
  const lanes: PlacedLane[] = [];
  parts.forEach(([p, m], id) => lanes.push(...placeLanes(id, m, shapeLanes(trackSpec(p)!))));
  return trackNet(lanes);
};
const NINE_V = trainSpec("2894c01.dat")!;

describe("track ends", () => {
  it("a straight has an end at each end, facing out, at its rails' tops; a curve's turn towards -Z", () => {
    expect(ends(trackConnectors("74746.dat"))).toEqual([
      { at: [-160, -16, 0], out: [-1, 0, 0] },
      { at: [160, -16, 0], out: [1, 0, 0] },
    ]);
    const curve = ends(trackConnectors("53400.dat"));
    close(curve[0].at, [-156.072, -16, -15.372]);
    close(curve[1].at, [156.072, -16, -15.372]);
    close(curve[1].out, [Math.cos(Math.PI / 16), 0, -Math.sin(Math.PI / 16)]);
    // Each end a peg and a socket of the system's kind; fixed.
    const cs = trackConnectors("53401.dat");
    expect(cs.map((c) => [c.kind, c.role, c.motion.kind])).toEqual([
      ["track:9V", "peg", "fixed"],
      ["track:9V", "socket", "fixed"],
      ["track:9V", "peg", "fixed"],
      ["track:9V", "socket", "fixed"],
    ]);
    expect(trackConnectors("3001.dat")).toEqual([]);
  });

  it("a switch has three ends: its branch's at 22.5 degrees (9V) or beside it (12V), to its side", () => {
    const right = ends(trackConnectors("75541-f1.dat"));
    expect(right).toHaveLength(3);
    close(right[2].at, [333.853, -16, -259.104]);
    close(right[2].out, [Math.cos(Math.PI / 8), 0, -Math.sin(Math.PI / 8)]);
    const left = ends(trackConnectors("75542-f2.dat"));
    close(left[2].at, [333.853, -16, 259.104]);
    const points = ends(trackConnectors("948ac01.dat"));
    close(points[2].at, [320, 0, 160]);
    close(points[2].out, [1, 0, 0]);
  });

  it("pieces end to end are joined, fixed; a 9V track and a 12V one, or two not facing, aren't", () => {
    let ids = 0;
    const node = (part: string, m: Mat) => ({ id: ids++, m, connectors: trackConnectors(part) });
    const g = connect([node("74746.dat", I), node("53401.dat", at(320, 0, 0)), node("3228ac01.dat", at(-320, 16, 0))]);
    expect(g.links.map((l) => [l.socket.node, l.peg.node].sort())).toEqual([
      [0, 1],
      [0, 1],
    ]);
    // Turned round, end to end still: the same.
    expect(connect([node("74746.dat", I), node("74746.dat", yaw(180, 320, 0, 0))]).links).toHaveLength(2);
    // Side by side: no.
    expect(connect([node("74746.dat", I), node("74746.dat", yaw(90, 160, 0, 0))]).links).toHaveLength(0);
  });

  it("a flexible piece bent left turns towards +Z by its bend", () => {
    const e = ends(trackConnectors("64022c01.dat"));
    close(e[1].out, [Math.cos((5.625 * Math.PI) / 180), 0, Math.sin((5.625 * Math.PI) / 180)]);
  });
});

describe("riding the track", () => {
  it("goes on from one piece into the next, and stops where the track does", () => {
    const net = netOf(["74746.dat", I], ["74747.dat", at(316.072, 0, -15.372, yaw(11.25))]);
    // From the middle of the straight, facing +X: half of it, then into the curve.
    const start = { lane: 0, s: 160, dir: 1 as const };
    const a = along(net, start, 200);
    expect(a.short).toBe(0);
    expect(a.place.lane).toBe(1);
    const far = along(net, start, 1000);
    expect(far.place.lane).toBe(1);
    expect(far.short).toBeCloseTo(1000 - 160 - (800 * Math.PI) / 8, 1);
    // Back the other way: off the straight's start.
    expect(along(net, start, -200).short).toBeCloseTo(40, 6);
  });

  it("a 9V train motor stands on both axles, upright, its wheels on the rails' tops; turned the way it faced", () => {
    const net = netOf(["74746.dat", at(0, -8, 0)]);
    const pose = trainPose(net, { lane: 0, s: 160, dir: 1 }, NINE_V.wheels)!;
    // Its Z along +X, Y down: at the rails' tops (-24) less its wheels' contact (62).
    close(pose, [0, 0, 1, 0, 1, 0, -1, 0, 0, 0, -86, 0]);
    const back = trainPose(net, { lane: 0, s: 160, dir: -1 }, NINE_V.wheels)!;
    close(back, [0, 0, -1, 0, 1, 0, 1, 0, 0, 0, -86, 0]);
    // Found where it stands, facing the way it does.
    expect(trainPlace(net, pose, NINE_V.wheels, 10)).toEqual({ lane: 0, s: 160, dir: 1 });
    expect(trainPlace(net, back, NINE_V.wheels, 10)!.dir).toBe(-1);
    // An axle off the end: nowhere.
    expect(trainPose(net, { lane: 0, s: 20, dir: 1 }, NINE_V.wheels)).toBeNull();
  });

  it("on a curve, both its axles on it", () => {
    const net = netOf(["53400c04.dat".replace("c04", ""), I]);
    const pose = trainPose(net, { lane: 0, s: (800 * Math.PI) / 16, dir: 1 }, NINE_V.wheels)!;
    for (const z of [-60, 60]) {
      const p = [0, 62, z].map((_, r) => pose[r * 3] * 0 + pose[r * 3 + 1] * 62 + pose[r * 3 + 2] * z + pose[9 + r]);
      // On the arc: 800 from its centre (0, -800), at the rails' tops.
      expect(Math.hypot(p[0], p[2] + 800)).toBeCloseTo(800, 0);
      expect(p[1]).toBeCloseTo(-16, 6);
    }
  });

  it("through a switch: onto the way it is set; coming back from the branch, back along it", () => {
    for (const [part, branch] of [
      ["75541-f1.dat", false],
      ["75541-f2.dat", true],
    ] as const) {
      // A straight before it: from its middle, facing the switch, on into it.
      const net = netOf(["74746.dat", at(-480, 0, 0)], [part, I]);
      const went = along(net, { lane: 0, s: 160, dir: 1 }, 400);
      expect(went.short).toBe(0);
      expect(net.lanes[went.place.lane].points.length > 2, part).toBe(branch);
    }
    const net = netOf(["75541-f1.dat", I]);
    const b = net.lanes.findIndex((l) => l.points.length > 2);
    // Set straight on, from the branch's far end back: along the branch, to its start.
    const back = along(net, { lane: b, s: net.lanes[b].along.at(-1)!, dir: -1 }, 100);
    expect(back.place.lane).toBe(b);
  });

  it("how far along it is goes up by as far as it goes: on a line of pieces, and round a loop", () => {
    const line = netOf(["74746.dat", I], ["74746.dat", at(320, 0, 0)], ["74746.dat", at(640, 0, 0)]);
    const p = { lane: 0, s: 100, dir: 1 as const };
    expect(travelled(line, p)).toBeCloseTo(100, 6);
    expect(travelled(line, along(line, p, 500).place)).toBeCloseTo(600, 6);
    // Facing the other way: from the other end.
    expect(travelled(line, { ...p, dir: -1 })).toBeCloseTo(860, 6);
    // Sixteen curves: a circle.
    const loop = netOf(...Array.from({ length: 16 }, (_, k) => ["74747.dat", curveAt(k)] as [string, Mat]));
    const q = { lane: 3, s: 50, dir: 1 as const };
    // (As far round as its lanes go: a little short of 2π × 800, in 1 degree steps.)
    const round = loop.lanes.reduce((n, l) => n + l.along.at(-1)!, 0);
    expect(round).toBeCloseTo(2 * Math.PI * 800, -1);
    const t0 = travelled(loop, q);
    for (const d of [100, 1000, 4000]) {
      const t = travelled(loop, along(loop, q, d).place);
      expect(((t - t0 - d) % round) + round).toBeCloseTo(round, 3);
    }
    // Round it: no end.
    expect(along(loop, q, 3 * round).short).toBe(0);
    close(pointAt(loop, along(loop, q, round).place), pointAt(loop, q), 3);
  });
});

/** The k-th of sixteen 22.5 degree curves making a circle of radius 800 about (0, -800). */
function curveAt(k: number): Mat {
  const t = ((k * 22.5 + 11.25) * Math.PI) / 180;
  return yaw(k * 22.5 + 11.25, 800 * Math.sin(t), 0, 800 * Math.cos(t) - 800);
}

describe("tracks in the library", () => {
  const parts = Object.keys(tracks.parts).filter((k) => !k.startsWith("$"));
  const shortcuts = ["53400c04.dat", "74747c04.dat", "3229ac04.dat", "3229bc04.dat", "3241ac04.dat", "866c04.dat", "85976c02.dat"];

  it("every track piece in tracks.json has rails at each of its ends, at its rails' tops, as far apart as its system's", async () => {
    const texts = await libraryTexts(parts);
    for (const part of parts) {
      expect(texts.get(part), part).toBeTruthy();
      const spec = trackSpec(part)!;
      const pts = pointsOf(texts, part).filter((p) => Math.abs(p[1] - spec.system.top) < 1);
      for (const c of trackConnectors(part).filter((c) => c.role === "peg")) {
        const o = c.m.slice(9);
        const out = [c.m[1], 0, c.m[7]];
        const across = [-out[2], 0, out[0]];
        // A rail head on each side, a little way in from the end.
        for (const side of [-1, 1]) {
          const near = pts.some((p) => {
            const rel = [p[0] - o[0], 0, p[2] - o[2]];
            const a = rel[0] * out[0] + rel[2] * out[2];
            const c = rel[0] * across[0] + rel[2] * across[2];
            return Math.abs(a) < 16 && Math.abs(c - (side * spec.system.gauge) / 2) < 6;
          });
          expect(near, `${part} at ${o.map(Math.round)} side ${side}`).toBe(true);
        }
      }
    }
  });

  it("a piece made of others has their lanes, and only its own two ends", async () => {
    const texts = await libraryTexts([...shortcuts, "75541c01-f1.dat"]);
    const read = readerOf(texts);
    for (const part of shortcuts) {
      const cs = connectorsOf(part, read, (_d, p) => trackConnectors(p));
      expect(ends(cs), part).toHaveLength(2);
      expect(lanesOf(part, read).length, part).toBeGreaterThan(1);
    }
    const e = ends(connectorsOf("53400c04.dat", read, (_d, p) => trackConnectors(p)));
    close(e[0].at, [0, -16, 0]);
    close(e[0].out, [-1, 0, 0]);
    close(e[1].at, [800, -16, -800], 2);
    close(e[1].out, [0, 0, -1]);
    // A switch with its lever: the switch's three ends and its lanes.
    expect(ends(connectorsOf("75541c01-f1.dat", read, (_d, p) => trackConnectors(p)))).toHaveLength(3);
    expect(lanesOf("75541c01-f1.dat", read).map((l) => l.ride)).toEqual([true, false]);
  });

  it("every train motor is in the library; a 9V and a 12V one's wheels touch the rails where tracks.json says", async () => {
    const names = Object.keys(tracks.trains).filter((k) => !k.startsWith("$"));
    const texts = await libraryTexts(names);
    for (const n of names) expect(texts.get(n), n).toBeTruthy();
    for (const n of ["2894c01.dat", "501cc01.dat"]) {
      const w = trainSpec(n)!.wheels;
      const pts = pointsOf(texts, n);
      for (const z of w.axles) {
        // Over a rail (at ±50, its head 47 to 53 across): the lowest point of the wheel there.
        const over = pts.filter((p) => Math.abs(p[0]) >= 47.5 && Math.abs(p[0]) <= 53 && Math.abs(p[2] - z) < 30);
        expect(Math.max(...over.map((p) => p[1])), `${n} at ${z}`).toBeCloseTo(w.contact, 0);
      }
    }
  });
});

/**
 * Where wheels across X (their axle at Z `z`) touch the rails: the lowest
 * point of their faces over either rail's head (47.5 to 53 from the middle,
 * the rails 100 apart), where a tread, cone or cylinder, rests on its edge or
 * top. Null if nothing is over the rails there.
 */
function railContact(triangles: [number, number, number][][], z: number): number | null {
  let best: number | null = null;
  for (const side of [-1, 1])
    for (let x = 47.5; x <= 53; x += 0.25) {
      const y = lowestAt(triangles, side * x, z);
      if (y !== null && (best === null || y > best)) best = y;
    }
  return best;
}

describe("wagons", () => {
  it("a bogie on one axle stands along the track where it is: round a curve, the curve's way there", () => {
    const net = netOf(["53400.dat", I]);
    const wheels = bogieSpec("2878c01.dat")!.wheels;
    const start = locate(net, [-156.072, -16, -15.372], [1, 0, 0], 5)!;
    const lane = net.lanes[start.lane];
    const middle = along(net, start, lane.along[lane.along.length - 1] / 2).place;
    const m = trainPose(net, middle, wheels)!;
    // Halfway round the curve: heading along X, its wheels on the rails' tops (contact below its origin).
    close([m[2], m[5], m[8]], [1, 0, 0]);
    close(transformPoint(m, [0, wheels.contact, 0]), pointAt(net, middle));
    const near = trainPose(net, along(net, start, 40).place, wheels)!;
    expect(Math.abs(near[8])).toBeGreaterThan(0.05);
  });

  it("zeroNear: the zero nearest the guess, either way; null with none in range or off the track", () => {
    expect(zeroNear((d) => d - 7, 0, 20)).toBeCloseTo(7, 6);
    expect(zeroNear((d) => d * d - 25, 4, 20)).toBeCloseTo(5, 6);
    expect(zeroNear((d) => d * d - 25, -4, 20)).toBeCloseTo(-5, 6);
    expect(zeroNear((d) => d - 50, 0, 20)).toBeNull();
    expect(zeroNear(() => null, 0, 20)).toBeNull();
  });

  it("every bogie is in the library, its wheels touching the rails where tracks.json says", async () => {
    const names = Object.keys(tracks.bogies).filter((k) => !k.startsWith("$"));
    const texts = await libraryTexts(names);
    for (const n of names) {
      expect(texts.get(n), n).toBeTruthy();
      const triangles = trianglesOf(texts, n);
      for (const z of bogieSpec(n)!.wheels.axles)
        expect(railContact(triangles, z), `${n} at ${z}`).toBeCloseTo(bogieSpec(n)!.wheels.contact, 0);
    }
  });

  it("every train motor whose wheels the library draws touches the rails where tracks.json says", async () => {
    const names = Object.keys(tracks.trains).filter((k) => !k.startsWith("$"));
    const texts = await libraryTexts(names);
    for (const n of names) {
      const triangles = trianglesOf(texts, n);
      // The RC and Power Functions motors' wheels are separate parts.
      if (railContact(triangles, 0) === null && railContact(triangles, trainSpec(n)!.wheels.axles[0]) === null) continue;
      for (const z of trainSpec(n)!.wheels.axles)
        expect(railContact(triangles, z), `${n} at ${z}`).toBeCloseTo(trainSpec(n)!.wheels.contact, 0);
    }
  });
});
