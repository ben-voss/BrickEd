// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Quick shapes for a flexible part: straight, an arc of radius R, a U-turn
 * and an S-bend, each as long as the part. Its start stays as it is; the
 * shape is laid out from there, the way it goes (its −Y), bending towards
 * its X (turn the start about the way it goes to bend another way, or flip
 * it: see flipped). Stored
 * as ordinary points (see ldcadPath.ts): where straight runs and arcs meet,
 * and along each arc at most a quarter turn apart; the automatic curve
 * (autoCurve.ts) joins them.
 *
 * (The library's "-f" parts of the kinds BrickEd shapes are the straight
 * pneumatic tubes it already uses; the one pre-bent hose, the Flex-System
 * "Curved R30" (76289-f1, unofficial), is a U-turn of radius 30, and is laid
 * out as one: see FlexKind.shape.)
 */

import type { Mat } from "../document/Document";
import { frameMat, positionOf, type V3 } from "./curve";
import { formatMm, setParam, type PathPoint } from "./ldcadPath";

export type QuickShape = "straight" | "arc" | "u-turn" | "s-bend";

export const QUICK_SHAPES: readonly { shape: QuickShape; label: string; radius: boolean }[] = [
  { shape: "straight", label: "Straight", radius: false },
  { shape: "arc", label: "Arc", radius: true },
  { shape: "u-turn", label: "U-Turn", radius: true },
  { shape: "s-bend", label: "S-Bend", radius: true },
];

/** A stretch of a shape: straight, or an arc turning `angle` (radians; + towards X) on radius r. */
type Piece = { kind: "line"; length: number } | { kind: "arc"; r: number; angle: number };

/** The pieces of a shape `length` long, or why it can't be. */
function piecesOf(shape: QuickShape, length: number, r: number): Piece[] | string {
  if (shape === "straight") return [{ kind: "line", length }];
  if (!(r > 0)) return "Its radius must be more than 0.";
  if (shape === "arc") {
    const angle = length / r;
    if (angle > 2 * Math.PI + 1e-9) return `Too long for an arc of radius ${r}: it would go round more than once.`;
    return [{ kind: "arc", r, angle }];
  }
  // A half turn (U), or a quarter turn each way (S): straight runs before and after, evenly.
  const turns = Math.PI * r;
  if (turns > length + 1e-9)
    return `Too short for a${shape === "u-turn" ? " U-turn" : "n S-bend"} of radius ${r}: it needs ${round(turns)} LDU.`;
  const leg: Piece = { kind: "line", length: (length - turns) / 2 };
  const bends: Piece[] =
    shape === "u-turn"
      ? [{ kind: "arc", r, angle: Math.PI }]
      : [
          { kind: "arc", r, angle: Math.PI / 2 },
          { kind: "arc", r, angle: -Math.PI / 2 },
        ];
  return [leg, ...bends, leg].filter((p) => p.kind === "arc" || p.length > 1e-6);
}

/**
 * The path's points laid out as `shape`, `length` long: its first point as
 * it is, the rest replaced (its last one put at the other end, facing on).
 * A string saying why if it can't be (too short for the radius, say).
 */
export function quickShape(points: readonly PathPoint[], shape: QuickShape, length: number, r: number): PathPoint[] | string {
  if (points.length < 2) return "It has no two ends.";
  if (!(length > 0)) return "It has no length.";
  const pieces = piecesOf(shape, length, r);
  if (typeof pieces === "string") return pieces;
  const first = points[0];
  const last = points[points.length - 1];
  const o = positionOf(first.m);
  // The way it goes (−Y) and its X, across.
  const t0: V3 = [-first.m[1], -first.m[4], -first.m[7]];
  const x0: V3 = [first.m[0], first.m[3], first.m[6]];
  // In the plane of t0 and x0: u along t0, v along x0, heading φ from t0 towards x0.
  let u = 0;
  let v = 0;
  let phi = 0;
  const at = (): { p: V3; t: V3; x: V3 } => {
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    return {
      p: [0, 1, 2].map((k) => o[k] + t0[k] * u + x0[k] * v) as V3,
      t: [0, 1, 2].map((k) => t0[k] * c + x0[k] * s) as V3,
      x: [0, 1, 2].map((k) => -t0[k] * s + x0[k] * c) as V3,
    };
  };
  const frames: Mat[] = [];
  for (const piece of pieces) {
    if (piece.kind === "line") {
      u += Math.cos(phi) * piece.length;
      v += Math.sin(phi) * piece.length;
      frames.push(frame(at()));
      continue;
    }
    // At most a quarter turn a point.
    const steps = Math.max(1, Math.ceil(Math.abs(piece.angle) / (Math.PI / 2) - 1e-9));
    const side = Math.sign(piece.angle);
    for (let i = 0; i < steps; i++) {
      const d = piece.angle / steps;
      // About the centre, r to the turning side.
      const cu = u - Math.sin(phi) * piece.r * side;
      const cv = v + Math.cos(phi) * piece.r * side;
      phi += d;
      u = cu + Math.sin(phi) * piece.r * side;
      v = cv - Math.cos(phi) * piece.r * side;
      frames.push(frame(at()));
    }
  }
  const between = frames
    .slice(0, -1)
    .map((m): PathPoint => ({ meta: { cmd: "PATH_POINT", params: [["type", "bezier"]] }, m, prev: 0, next: 0 }));
  return [first, ...between, { ...last, m: frames[frames.length - 1] }];
}

const frame = (q: { p: V3; t: V3; x: V3 }): Mat => frameMat(q.p, q.t, q.x).map(tidy);
const round = (v: number) => Math.round(v * 10) / 10;
const tidy = (v: number) => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? 0 : r;
};

/**
 * The path's points mirrored across its start: across the plane through the
 * first point that holds the way it goes and its Z, so every bend goes the
 * other way (an arc to the left one to the right). The first point is as it
 * was; the others' frames are mirrored (their X kept on the side the
 * first's is, so it rolls on as before), a circle point's circle mirrored
 * too. The twist, if any, should be turned the other way
 * too (see Editor.flipFlexPart).
 */
export function flipped(points: readonly PathPoint[]): PathPoint[] {
  if (points.length < 2) return points.slice();
  const first = points[0];
  const o = positionOf(first.m);
  const n: V3 = [first.m[0], first.m[3], first.m[6]];
  const l = Math.hypot(...n) || 1;
  const x0: V3 = [n[0] / l, n[1] / l, n[2] / l];
  const mirror = (v: V3): V3 => {
    const d = v[0] * x0[0] + v[1] * x0[1] + v[2] * x0[2];
    return [v[0] - 2 * d * x0[0], v[1] - 2 * d * x0[1], v[2] - 2 * d * x0[2]];
  };
  return points.map((p, i): PathPoint => {
    if (i === 0) return p;
    const at = positionOf(p.m);
    const q = mirror([at[0] - o[0], at[1] - o[1], at[2] - o[2]]);
    const t = mirror([-p.m[1], -p.m[4], -p.m[7]]);
    const x = mirror([p.m[0], p.m[3], p.m[6]]).map((v) => -v) as V3;
    const m = frameMat([o[0] + q[0], o[1] + q[1], o[2] + q[2]], t, x).map(tidy);
    if (!p.circle) return { ...p, m };
    // Mirrored, it goes round the other way about the mirrored normal: about its new Z (xy) that is the other
    // way; its new X (zy: the normal is −X) is against the mirrored normal, so there it is the same way.
    const circle = { ...p.circle, cw: p.circle.plane === "xy" ? !p.circle.cw : p.circle.cw };
    const meta = { cmd: p.meta.cmd, params: p.meta.params.map(([k, v]) => [k, v] as [string, string]) };
    setParam(meta, "cirDir", `${circle.plane}${circle.cw ? "CW" : "CCW"}`);
    setParam(meta, "cirR", formatMm(circle.r));
    return { ...p, m, meta, circle };
  });
}
