// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Ports: where the end of a flexible part can go on a part, beyond its
 * studs (see studSnap.ts). Each is an LDraw transform in part space laid out
 * as a stud's: its origin where the end sits, its -Y pointing out of the
 * part (the way the flexible part leaves it).
 *
 *   pinHole   each opening of a Technic pin hole: the library's peghole
 *             primitives, which every hole (beamhole, connhole, …) puts at
 *             each of its faces, origin on the face, +Y into the hole.
 *   axleHole  each opening of a whole axle hole (axlehole, axlehol4/5,
 *             axl2/3/4hole): along its Y from 0 to its length. (The
 *             partial ones, axlehol8 and so on, draw axles too: left out.)
 *   nozzle    a pneumatic part's nozzle, which the library draws plainly,
 *             with no primitive of its own: a 4-4con3 cone of about a
 *             nozzle's radius (2.3 to 4.6 LDU: stepped outlets narrow) at its tip, behind which
 *             coaxial cylinders and cones of the same radius run back to
 *             the part; or a cylinder of that radius whose lip is rounded
 *             off by a torus (the distribution block 4692c01's outlets:
 *             t04o3333 quarters, as wide as it, round its end). The port is
 *             where that run starts (a tube pushed on all the way), pointing
 *             out along it. Pneumatic parts only.
 */

import { compose } from "./matrix";

export type PortKind = "pinHole" | "axleHole" | "nozzle";

/** As PartGeometryData.ports stores them: a code, then the 12 numbers of the transform. */
export const PORT_CODES: readonly PortKind[] = ["pinHole", "axleHole", "nozzle"];

export interface Port {
  kind: PortKind;
  m: number[];
}

/** A primitive's name as a type-1 line names it, without its folder ("48\", "p/8/"…), lower case. */
const baseName = (name: string) =>
  name
    .toLowerCase()
    .replace(/\\/g, "/")
    .replace(/^(p\/)?(48|8)\//, "");

const PIN_HOLE = /^peghole\d*\.dat$/;
const AXLE_HOLE = /^(axlehole|axlehol4|axlehol5|axl[234]hole)\.dat$/;
/** Round primitives a nozzle is drawn with: cylinders, cones, and the tori that round off a lip. */
const ROUND = /^(4-4(cyli|con\d+)|t\d\d[oiq]\d{4})\.dat$/;
/** A torus primitive's name: its minor radius as a share of its major (tNNoRRRR: RRRR / 10000). */
const TORUS = /^t\d\d[oiq](\d{4})\.dat$/;

/**
 * The ports a type-1 line (as placed in part space: `m`) is, if any: a pin
 * hole's opening, or both openings of an axle hole.
 */
export function portsOfPrimitive(name: string, m: readonly number[]): Port[] {
  const n = baseName(name);
  if (PIN_HOLE.test(n)) return [{ kind: "pinHole", m: unitFrame(m, false, 0) }];
  if (AXLE_HOLE.test(n))
    return [
      { kind: "axleHole", m: unitFrame(m, false, 0) },
      { kind: "axleHole", m: unitFrame(m, true, 1) },
    ];
  return [];
}

/** Whether a type-1 line names a round primitive a nozzle may be made of (see nozzlesOf). */
export const isRound = (name: string) => ROUND.test(baseName(name));

type V3 = [number, number, number];
const col = (m: readonly number[], k: number): V3 => [m[k], m[3 + k], m[6 + k]];
const len = (v: V3) => Math.hypot(v[0], v[1], v[2]);
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: V3): V3 => scale(v, 1 / (len(v) || 1));

/**
 * A primitive's frame made a port's: unscaled, at its local y = `at` (its
 * own units), and, `flip`, turned over (Y and Z negated) so -Y points the
 * other way.
 */
function unitFrame(m: readonly number[], flip: boolean, at: number): number[] {
  const x = unit(col(m, 0));
  const y = scale(unit(col(m, 1)), flip ? -1 : 1);
  const z = scale(unit(col(m, 2)), flip ? -1 : 1);
  const p = add([m[9], m[10], m[11]], scale(col(m, 1), at));
  return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2], p[0], p[1], p[2]];
}

/** A port frame at p with its -Y along `out` (unit). */
function portFrame(p: V3, out: V3): number[] {
  const y = scale(out, -1);
  const x = unit(cross(Math.abs(y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], y));
  const z = cross(x, y);
  return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2], p[0], p[1], p[2]];
}

/** A nozzle's radius: about a pneumatic tube's bore. */
const NOZZLE_MIN = 2.3;
const NOZZLE_MAX = 4.6;
/** How near two ends must be to join (LDU). */
const JOIN = 0.3;

/**
 * The nozzles among a part's round primitives (each as placed in part
 * space), as ports: see the module comment.
 */
export function nozzlesOf(rounds: readonly { name: string; m: readonly number[] }[]): Port[] {
  // A torus: its centre, axis (its Y) and outer radius (major plus minor), and how far it reaches along its axis (minor).
  const tori = rounds.flatMap((r) => {
    const t = TORUS.exec(baseName(r.name));
    if (!t) return [];
    const major = len(col(r.m, 0));
    const minor = (major * Number(t[1])) / 10000;
    return [{ c: [r.m[9], r.m[10], r.m[11]] as V3, axis: unit(col(r.m, 1)), outer: major + minor, minor }];
  });
  const shapes = rounds
    .filter((r) => !TORUS.test(baseName(r.name)))
    .map((r) => {
      const n = baseName(r.name);
      const sx = len(col(r.m, 0));
      const sz = len(col(r.m, 2));
      const yv = col(r.m, 1);
      const cone = /con(\d+)/.exec(n);
      // A cylinder's radius is its scale; a cone N's runs from N + 1 (at y 0) to N (at y 1), times it.
      const radii = cone ? [(Number(cone[1]) + 1) * sx, Number(cone[1]) * sx] : [sx, sx];
      const start: V3 = [r.m[9], r.m[10], r.m[11]];
      return { tip: cone?.[1] === "3", round: Math.abs(sx - sz) < 0.01, radii, start, end: add(start, yv), axis: unit(yv) };
    });
  const fits = (s: (typeof shapes)[number]) => s.round && s.radii.every((r) => r >= NOZZLE_MIN && r <= NOZZLE_MAX);
  /** Where the tip of a cylinder rounded off by a torus is: the cylinder and its end there, or null. */
  const roundedEnd = (s: (typeof shapes)[number]) => {
    if (s.tip || s.radii[0] !== s.radii[1] || !fits(s)) return null;
    for (const t of tori) {
      if (Math.abs(Math.abs(dot(t.axis, s.axis)) - 1) > 1e-3 || Math.abs(t.outer - s.radii[0]) > JOIN) continue;
      for (const [e, other] of [
        [s.end, s.start],
        [s.start, s.end],
      ]) {
        const d = sub(e, t.c);
        const along = dot(d, s.axis);
        if (Math.abs(along) <= t.minor + JOIN && len(sub(d, scale(s.axis, along))) < JOIN) return { e, other };
      }
    }
    return null;
  };
  const out: Port[] = [];
  for (const tip of shapes) {
    // The tip: a cone narrowing outwards (4 to 3 at a nozzle's size), or a cylinder with a rounded lip.
    const rounded = roundedEnd(tip);
    if (!(tip.tip && fits(tip)) && !rounded) continue;
    // (Pointing out: a cone from its wide end to its narrow; a rounded cylinder towards its lip.)
    const a = rounded ? unit(sub(rounded.e, rounded.other)) : tip.axis;
    let base = rounded ? rounded.other : tip.start;
    const used = new Set([tip]);
    for (let step = 0; step < 8; step++) {
      const next = shapes.find((s) => {
        if (used.has(s) || !fits(s) || Math.abs(dot(s.axis, a)) < 0.999) return false;
        // One end at the base, the other further back along the axis, on it.
        const [near, far] = len(sub(s.start, base)) < JOIN ? [s.start, s.end] : [s.end, s.start];
        if (len(sub(near, base)) >= JOIN) return false;
        const back = dot(sub(far, base), a);
        const off = sub(sub(far, base), scale(a, back));
        return back < -JOIN && len(off) < JOIN;
      });
      if (!next) break;
      used.add(next);
      base = len(sub(next.start, base)) < JOIN ? next.end : next.start;
    }
    out.push({ kind: "nozzle", m: portFrame(base, a) });
  }
  return out;
}

/** Ports without repeats (a hole drawn twice over, say): by where they are and which way they point. */
export function uniquePorts(ports: readonly Port[]): Port[] {
  const seen = new Set<string>();
  return ports.filter((p) => {
    const key = [p.kind, ...[p.m[9], p.m[10], p.m[11], p.m[1], p.m[4], p.m[7]].map((v) => Math.round(v * 100))].join(",");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Ports packed as PartGeometryData.ports: 13 numbers each, the kind's code (PORT_CODES) then the transform. */
export function packPorts(ports: readonly Port[]): Float32Array {
  const out = new Float32Array(ports.length * 13);
  ports.forEach((p, i) => {
    out[i * 13] = PORT_CODES.indexOf(p.kind);
    out.set(p.m, i * 13 + 1);
  });
  return out;
}

/** PartGeometryData.ports unpacked. */
export function unpackPorts(data: ArrayLike<number>): Port[] {
  const out: Port[] = [];
  for (let i = 0; i + 13 <= data.length; i += 13)
    out.push({ kind: PORT_CODES[data[i]], m: Array.from({ length: 12 }, (_, k) => data[i + 1 + k]) });
  return out;
}

/** A transform composed onto ports (placing a part's ports in a model). */
export const placedPorts = (m: readonly number[], ports: readonly Port[]): Port[] => ports.map((p) => ({ ...p, m: compose(m, p.m) }));
