// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { Mat } from "@core/document/Document";
import { compose, transformPoint } from "@core/ldraw/matrix";
import { barSockets, MINIFIG_JOINTS, minifigConnectors } from "@core/connect/minifig";
import { placed } from "@core/connect/connectors";
import { assembly, beyond, connect, turnTo, type Node } from "@core/connect/graph";
import { turn } from "@core/move/hinges";

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const placeOf = (name: string) => MINIFIG_JOINTS.find((j) => j.name === name)!.place;

/** A minifig built in code, as the table puts its parts together, standing at (100, 0, 50) turned 30° about Y. */
function minifig() {
  const torso = compose([...turn([0, 1, 0], 30, [0, 0, 0]).slice(0, 9), 100, 0, 50], I);
  const armR = compose(torso, placeOf("Right Shoulder"));
  const armL = compose(torso, placeOf("Left Shoulder"));
  const hips = compose(torso, placeOf("Waist"));
  const head = compose(torso, placeOf("Neck"));
  const parts: [string, string, Mat][] = [
    ["torso", "Minifig Torso", torso],
    ["armR", "Minifig Arm Right", armR],
    ["armL", "Minifig Arm Left", armL],
    ["handR", "Minifig Hand", compose(armR, placeOf("Right Wrist"))],
    ["handL", "Minifig Hand", compose(armL, placeOf("Left Wrist"))],
    ["hips", "Minifig Hips", hips],
    ["legR", "Minifig Leg Right", compose(hips, placeOf("Right Leg"))],
    ["legL", "Minifig Leg Left", compose(hips, placeOf("Left Leg"))],
    ["head", "Minifig Head", head],
    ["hair", "Minifig Hair Short", compose(head, placeOf("Headgear"))],
  ];
  const names = parts.map((p) => p[0]);
  const nodes: Node[] = parts.map(([, d, m], id) => ({ id, m, connectors: minifigConnectors(d) }));
  const at = (name: string) => names.indexOf(name);
  return { nodes, at, names };
}

describe("the links between a model's parts", () => {
  it("a minifig: joined at every joint, each at angle 0", () => {
    const { nodes, at, names } = minifig();
    const g = connect(nodes);
    const kinds = g.links.map((l) => `${names[l.socket.node]}>${names[l.peg.node]}:${Math.round(l.angle) || 0}`).sort();
    expect(kinds).toEqual(
      [
        "armL>handL:0",
        "armR>handR:0",
        "head>hair:0",
        "hips>legL:0",
        "hips>legR:0",
        "torso>armL:0",
        "torso>armR:0",
        "torso>head:0",
        "torso>hips:0",
      ].sort(),
    );
    expect(assembly(g, at("hair")).size).toBe(10);
  });

  it("parts apart, or in another part's socket of another kind: not joined", () => {
    const { nodes, at } = minifig();
    nodes[at("handR")] = { ...nodes[at("handR")], m: compose([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0.5, 0], nodes[at("handR")].m) };
    // A left leg where the right one is: the right leg's socket doesn't take it.
    nodes[at("legR")] = { ...nodes[at("legR")], connectors: minifigConnectors("Minifig Leg Left") };
    const g = connect(nodes);
    const linked = (n: number) => g.links.some((l) => l.peg.node === n);
    expect(linked(at("handR"))).toBe(false);
    expect(g.links.filter((l) => l.peg.node === at("legR") || l.peg.node === at("legL"))).toHaveLength(1);
  });

  it("beyond a joint: its child's side (an arm and its hand), however much of the figure there is", () => {
    const { nodes, at } = minifig();
    const g = connect(nodes);
    const shoulder = g.links.find((l) => l.peg.node === at("armR"))!;
    const side = beyond(g, shoulder)!;
    expect(side.side).toBe("peg");
    expect([...side.nodes].sort()).toEqual([at("armR"), at("handR")].sort());
    // Just a torso, an arm and a hand: still the arm's side, though the torso's is smaller.
    const few = connect([at("torso"), at("armR"), at("handR")].map((i) => nodes[i]));
    expect(
      [
        ...beyond(
          few,
          few.links.find((l) => l.peg.node === 1)!,
        )!.nodes,
      ].sort(),
    ).toEqual([1, 2]);
  });

  it("a bar gripped: the bar's side turns, not the figure's", () => {
    const { nodes, at } = minifig();
    const grip = minifigConnectors("Minifig Hand").find((c) => c.kind === "grip")!;
    const bar: Node = { id: 99, m: I, connectors: barSockets([{ kind: "bar", m: placed(grip, nodes[at("handR")].m).m }]) };
    const g = connect([...nodes, bar]);
    const held = g.links.find((l) => l.socket.node === nodes.length)!;
    expect(beyond(g, held)).toEqual({ side: "socket", nodes: new Set([nodes.length]) });
  });

  it("turning a shoulder: the arm turns about it, the hand goes with it and stays on the wrist", () => {
    const { nodes, at } = minifig();
    const g = connect(nodes);
    const shoulder = g.links.find((l) => l.peg.node === at("armR"))!;
    const side = beyond(g, shoulder)!;
    const t = turnTo(g, shoulder, -90, side.side);
    const moved = nodes.map((n, i) => (side.nodes.has(i) ? { ...n, m: compose(t, n.m) } : n));
    const after = connect(moved);
    const angleOf = (peg: number) => after.links.find((l) => l.peg.node === peg)!.angle;
    expect(angleOf(at("armR"))).toBeCloseTo(-90, 6);
    expect(angleOf(at("handR"))).toBeCloseTo(0, 6);
    expect(after.links).toHaveLength(9);
    // The arm's pivot stays where it was.
    const pivot = (n: readonly Node[]) => transformPoint(n[at("armR")].m, [0, 0, 0]);
    pivot(moved).forEach((v, k) => expect(v).toBeCloseTo(pivot(nodes)[k], 6));
  });

  it("turning the side of the socket (the bigger one held still): the same angle", () => {
    const { nodes, at } = minifig();
    const g = connect(nodes);
    const neck = g.links.find((l) => l.peg.node === at("head"))!;
    const everything = new Set(nodes.map((_, i) => i).filter((i) => i !== at("head") && i !== at("hair")));
    const t = turnTo(g, neck, 45, "socket");
    const moved = nodes.map((n, i) => (everything.has(i) ? { ...n, m: compose(t, n.m) } : n));
    expect(connect(moved).links.find((l) => l.peg.node === at("head"))!.angle).toBeCloseTo(45, 6);
  });

  it("a bar held in both hands: a loop, so neither shoulder turns on its own", () => {
    const { nodes, at } = minifig();
    const grip = minifigConnectors("Minifig Hand").find((c) => c.kind === "grip")!;
    const gripAt = (hand: string) => placed(grip, nodes[at(hand)].m).m;
    const bar: Node = {
      id: 99,
      m: I,
      connectors: barSockets([
        { kind: "bar", m: gripAt("handR") },
        { kind: "bar", m: gripAt("handL") },
      ]),
    };
    const g = connect([...nodes, bar]);
    expect(g.links).toHaveLength(11);
    const shoulder = g.links.find((l) => l.peg.node === at("armR"))!;
    expect(beyond(g, shoulder)).toBeNull();
    // The neck still turns: the head and hair.
    expect(
      beyond(
        g,
        g.links.find((l) => l.peg.node === at("head"))!,
      )!.nodes.size,
    ).toBe(2);
  });

  it("a clip anywhere along a bar, between its ports", () => {
    const grip = minifigConnectors("Minifig Hand").find((c) => c.kind === "grip")!;
    const bar: Node = {
      id: 0,
      m: I,
      connectors: barSockets([0, 2, 4].map((y) => ({ kind: "bar" as const, m: [...I.slice(0, 9), 0, y, 0] }))),
    };
    const hand = (y: number): Node => {
      // The hand placed so its grip's frame is at (0, y, 0), along the bar.
      const g = grip.m;
      const r = [g[0], g[3], g[6], g[1], g[4], g[7], g[2], g[5], g[8]]; // its turn undone
      const p = transformPoint([...r, 0, 0, 0], [g[9], g[10], g[11]]);
      return { id: 1, m: [...r, -p[0], y - p[1], -p[2]], connectors: minifigConnectors("Minifig Hand") };
    };
    expect(connect([bar, hand(3)]).links).toHaveLength(1);
    expect(connect([bar, hand(5.5)]).links).toHaveLength(0); // off its end
  });
});
