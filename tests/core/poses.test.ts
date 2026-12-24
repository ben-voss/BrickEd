// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { Mat } from "@core/document/Document";
import { compose, transformPoint } from "@core/ldraw/matrix";
import { MINIFIG_JOINTS, minifigConnectors } from "@core/connect/minifig";
import { assembly, connect, type Node } from "@core/connect/graph";
import { MINIFIG_POSES, posed } from "@core/connect/poses";

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const placeOf = (name: string) => MINIFIG_JOINTS.find((j) => j.name === name)!.place;

/** A whole minifig built in code, as the table puts it together; and a brick beside it. */
function figure() {
  const armR = placeOf("Right Shoulder");
  const armL = placeOf("Left Shoulder");
  const hips = placeOf("Waist");
  const head = placeOf("Neck");
  const parts: [string, string, Mat][] = [
    ["torso", "Minifig Torso", I],
    ["armR", "Minifig Arm Right", armR],
    ["armL", "Minifig Arm Left", armL],
    ["handR", "Minifig Hand", compose(armR, placeOf("Right Wrist"))],
    ["handL", "Minifig Hand", compose(armL, placeOf("Left Wrist"))],
    ["hips", "Minifig Hips", hips],
    ["legR", "Minifig Leg Right", compose(hips, placeOf("Right Leg"))],
    ["legL", "Minifig Leg Left", compose(hips, placeOf("Left Leg"))],
    ["head", "Minifig Head", head],
    ["hair", "Minifig Hair", compose(head, placeOf("Headgear"))],
    ["brick", "Brick  2 x  4", [...I.slice(0, 9), 100, 0, 0]],
  ];
  const nodes: Node[] = parts.map(([, d, m], id) => ({ id, m, connectors: minifigConnectors(d) }));
  const at = (name: string) => parts.findIndex((p) => p[0] === name);
  return { nodes, at };
}

/** Every joint's angle after a pose, by its socket's name. */
function anglesAfter(angles: Record<string, number>, start: Record<string, number> = {}) {
  const { nodes, at } = figure();
  let g = connect(nodes);
  const apply = (a: Record<string, number>) => {
    const ms = posed(g, assembly(g, at("torso")), a);
    g = connect(g.nodes.map((n, i) => ({ ...n, m: ms.get(i) ?? n.m })));
    return ms;
  };
  apply(start);
  const ms = apply(angles);
  const out: Record<string, number> = {};
  for (const l of g.links) {
    const s = g.nodes[l.socket.node].connectors[l.socket.connector];
    out[s.name!] = Math.round(l.angle) || 0;
  }
  return { out, moved: ms, at, g };
}

describe("minifig poses", () => {
  it("each sets the joints it names, and leaves the rest", () => {
    for (const pose of MINIFIG_POSES) {
      const { out } = anglesAfter(pose.angles, { Neck: 30, "Right Wrist": 15 });
      for (const [name, angle] of Object.entries(pose.angles)) expect(out[name], `${pose.name}: ${name}`).toBe(angle);
      if (!("Neck" in pose.angles)) expect(out.Neck, pose.name).toBe(30);
      if (!("Right Wrist" in pose.angles)) expect(out["Right Wrist"], pose.name).toBe(15);
      expect(out.Waist).toBe(0);
    }
  });

  it("moves only what the joints turn: not the torso, the hips, or a brick it isn't joined to", () => {
    const { moved, at } = anglesAfter(MINIFIG_POSES.find((p) => p.name === "Walk")!.angles);
    expect([...moved.keys()].sort((a, b) => a - b)).toEqual([at("armR"), at("armL"), at("handR"), at("handL"), at("legR"), at("legL")]);
  });

  it("arms forward: both hands out in front, higher than at rest", () => {
    const { g, at } = anglesAfter(MINIFIG_POSES.find((p) => p.name === "Arms Forward")!.angles);
    for (const hand of ["handR", "handL"]) {
      const [, y, z] = transformPoint(g.nodes[at(hand)].m, [0, 0, 0]);
      expect(z).toBeLessThan(-15); // in front (a figure faces −Z)
      expect(y).toBeLessThan(25); // (at rest: 26.8)
    }
  });

  it("sitting: the feet forward", () => {
    const { g, at } = anglesAfter(MINIFIG_POSES.find((p) => p.name === "Sit")!.angles);
    const toe = transformPoint(g.nodes[at("legL")].m, [0, 28, -10]);
    expect(toe[2]).toBeLessThan(-25);
  });
});
