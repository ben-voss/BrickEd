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
 *             In a part said to have pin holes, also those drawn by hand
 *             (wheel rims', round bricks'): a pin's bore (radius 6) facing
 *             in and going right round, an opening at each end no disc
 *             closes, out past a shallow counterbore to the face
 *             (pinHolesOf).
 *   axleHole  each opening of a whole axle hole (axlehole, axlehol4/5,
 *             axl2/3/4hole; the perimeters of holes drawn in pieces,
 *             axl2/3/5hol8, and a hole's teeth, axlehol6): along its Y from
 *             0 to its length. (axlehol8 draws an axle's outside: see shaft.
 *             The other pieces are left out.) Openings a little apart (a
 *             hole's teeth each nudged off its middle: 4019) are one, at
 *             their middle (centredHoles). A gear whose hole is drawn by
 *             hand (3648b) has one where the library puts a gear's: along
 *             its thin side through its middle (gearHoles).
 *   nozzle    a pneumatic part's nozzle, which the library draws plainly,
 *             with no primitive of its own: a 4-4con3 cone of about a
 *             nozzle's radius (2.3 to 4.6 LDU: stepped outlets narrow) at its tip, behind which
 *             coaxial cylinders and cones of the same radius run back to
 *             the part; or a cylinder of that radius whose lip is rounded
 *             off by a torus (the distribution block 4692c01's outlets:
 *             t04o3333 quarters, as wide as it, round its end). The port is
 *             where that run starts (a tube pushed on all the way), pointing
 *             out along it. Pneumatic parts only.
 *   axle      the tip of an axle (or an axle pin's…): the axle-end
 *             primitives (axleend, axleend2, axleend2hole), which put their
 *             origin on the tip, +Y into the axle.
 *   bar       a point along a bar (a 3.2 mm one: a cylinder of radius 4
 *             LDU, which the library draws plainly, as 4-4cyli, -cylo or
 *             -cylc, or as parts of one, 1-4cyli and the like, that go
 *             right round), every 2 LDU from end to end, its Y along the bar:
 *             where a clip or a ring goes round it. Facing out (a hole of
 *             that size is the same cylinder turned inside out), drawn in
 *             the part or its subparts (the solid tube under a 1 x N plate,
 *             stud3, is a primitive's), in a certified part (else which
 *             way it faces isn't known); coaxial cylinders end to end are
 *             one bar. Not in pneumatic parts (their nozzles are as wide,
 *             their tubes' bores too).
 *   barEnd    a bar's free tip, capped by a 4-4disc: where a tube pushed
 *             on over it stops (6 LDU back from the tip, as far onto it as
 *             onto a nozzle; less on a short bar), pointing out along it.
 *   clip      a clip that goes round a bar: a clip primitive's (clip1 to
 *             clip16, as ports.json places them), or, in a part said to
 *             have clips, the same cylinders as a bar's facing in, going
 *             from half to most of the way round (open on one side), at
 *             least 2 LDU long: its middle, its Y along it, its X out
 *             through its opening.
 *   barHole   a hole a bar goes through (the same cylinders facing in, as
 *             in a minifig chain's end ring): its middle, its Y along it.
 *   pin       where a Technic pin goes into a hole, every hole's length
 *             (20 LDU) along it: its origin where the hole's face sits,
 *             pointing out along the pin. From the pin primitives
 *             (connect*, confric*: their origin at the pin's base, their -Y
 *             out along it, 20 LDU long or 40), or from a collar at a pin's
 *             tip (connectcollar*: its +Y back along the pin, which is drawn
 *             plainly: 61332), a hole's length back from it. Not a pin
 *             primitive drawn shrunk (the little pivot of a swivel plate,
 *             2430): no Technic pin.
 *   shaft     a point along an axle's body, every 2 LDU from tip to tip,
 *             its Y along the axle, its X along one of its arms: where it
 *             sits in a hole. From the axle primitive that draws an axle's
 *             outside (axlehol8, which axleend20 draws too), facing out,
 *             coaxial stretches a notch apart (32062) as one, out to the
 *             tips (axle ports) just past their ends.
 *   hingeFinger  a click hinge's single finger (clh1, clh2, clh3, clh6,
 *             clh8, clh9, clh12, clh13, clh15 and the like): its origin on
 *             the hinge's pivot, its Y along the axis it turns about (the
 *             primitive's X), its X from the pivot back into the part.
 *   hingeFork a click hinge's dual finger, each half of it (clh4, clh5,
 *             clh7, clh10, clh11, clh14: drawn twice, mirrored across the
 *             finger between them): its origin on the pivot, its Y along
 *             the axis, its X from the pivot out, away from the part; and
 *             the joint's angles at its clicks (`clicks`, degrees, 0
 *             straight: see HINGE_CLICKS). Both halves
 *             give the same one. Either kind's axis points the way that
 *             puts its Z up the part (its -Y), so a finger between a fork's
 *             halves, the two parts in line and the same way up, has the
 *             fork's frame.
 *   swivelPin, swivelHole  a pin a part turns on and the hole it turns
 *             in, drawn by hand (an articulated hinge plate's knuckles; a
 *             swivel plate's pivot): only from ports.json, its Y along the
 *             axis, its X the way that is the same for both when the joint
 *             is at 0.
 */

import { primitivePortSpecs, type PortSpec } from "../parts/config";
import { compose } from "./matrix";

export type PortKind =
  | "pinHole"
  | "axleHole"
  | "nozzle"
  | "axle"
  | "bar"
  | "barEnd"
  | "barHole"
  | "pin"
  | "shaft"
  | "clip"
  | "hingeFinger"
  | "hingeFork"
  | "swivelPin"
  | "swivelHole";

/** As PartGeometryData.ports stores them: a code, then the 12 numbers of the transform. */
export const PORT_CODES: readonly PortKind[] = [
  "pinHole",
  "axleHole",
  "nozzle",
  "axle",
  "bar",
  "barEnd",
  "barHole",
  "pin",
  "shaft",
  "clip",
  "hingeFinger",
  "hingeFork",
  "swivelPin",
  "swivelHole",
];

export interface Port {
  kind: PortKind;
  m: number[];
  /**
   * How far what it is sticks out past the port, along its way out (LDU):
   * a nozzle's length from where a tube stops on it to its tip, a bar's
   * tip's sleeve (a tube over it). 0 (or absent) for the rest.
   */
  reach?: number;
  /** A click hinge's fork's: the joint's angles at its clicks (degrees, 0 straight, about its Y; one of HINGE_CLICKS or that turned round). */
  clicks?: readonly number[];
  /** A swivel's hole's: the joint's angle when a part is put on it (degrees; 0 if absent). */
  rest?: number;
  /** A swivel's hole's: how far the joint goes, from one way to the other (degrees; a quarter turn either way if absent). */
  range?: [number, number];
}

/** A primitive's name as a type-1 line names it, without its folder ("48\", "p/8/"…), lower case. */
const baseName = (name: string) =>
  name
    .toLowerCase()
    .replace(/\\/g, "/")
    .replace(/^(p\/)?(48|8)\//, "");

const PIN_HOLE = /^peghole\d*\.dat$/;
/**
 * Click hinges' fingers, by primitive: where the pivot is (its own space,
 * the axis along its X), which way the part is from it, and, for a fork's
 * half, its clicks (HINGE_CLICKS).
 */
const HINGE_FINGERS: Record<string, { pivot: V3; part: V3 }> = {
  "clh1.dat": { pivot: [0, 0, -10], part: [0, 0, 1] },
  "clh3.dat": { pivot: [0, 0, -10], part: [0, 0, 1] },
  "clh6.dat": { pivot: [0, 0, -10], part: [0, 0, 1] },
  "clh6d.dat": { pivot: [0, 0, -10], part: [0, 0, 1] },
  "clh6u.dat": { pivot: [0, 0, -10], part: [0, 0, 1] },
  "clh15.dat": { pivot: [0, 0, -10], part: [0, 0, 1] },
  "clh8.dat": { pivot: [0, 0, -7], part: [0, 0, 1] },
  "clh2.dat": { pivot: [0, -7, 0], part: [0, 1, 0] },
  "clh9.dat": { pivot: [0, -7, 0], part: [0, 1, 0] },
  "clh12.dat": { pivot: [0, -7, 0], part: [0, 1, 0] },
  "clh13.dat": { pivot: [0, -7, 0], part: [0, 1, 0] },
};
/** Clicks every `every` degrees across a half turn, a quarter turn either way of straight. */
const evenClicks = (every: number) => Array.from({ length: 180 / every + 1 }, (_, k) => k * every - 90);
/**
 * The fork's clicks, as the joint's angles there (degrees, 0 straight), the
 * way a hinge frame turns with its Z along the primitive's Y. The library
 * draws a tooth at each (clh-finger: turned θ about X from -Y, so at angle
 * θ - 90): most every 22.5°, nine across a half turn; the 7-position fork
 * (clh10) without those either side of straight; the one missing clicks 2
 * and 4 (clh11) without two on one side; the 3-position one (clh7) every
 * 90°.
 */
export const HINGE_CLICKS = {
  every: evenClicks(22.5),
  three: evenClicks(90),
  seven: [-90, -67.5, -45, 0, 45, 67.5, 90],
  missing2and4: [-90, -45, 0, 22.5, 45, 67.5, 90],
} as const satisfies Record<string, readonly number[]>;
const CLICK_SETS: readonly (readonly number[])[] = Object.values(HINGE_CLICKS);
const HINGE_FORKS: Record<string, { pivot: V3; part: V3; clicks: readonly number[] }> = {
  "clh4.dat": { pivot: [0, 0, 4], part: [0, 0, -1], clicks: HINGE_CLICKS.every },
  "clh7.dat": { pivot: [0, 0, 4], part: [0, 0, -1], clicks: HINGE_CLICKS.three },
  "clh10.dat": { pivot: [0, 0, 4], part: [0, 0, -1], clicks: HINGE_CLICKS.seven },
  "clh11.dat": { pivot: [0, 0, 4], part: [0, 0, -1], clicks: HINGE_CLICKS.missing2and4 },
  "clh5.dat": { pivot: [0, 0, 10], part: [0, 0, -1], clicks: HINGE_CLICKS.every },
  "clh14.dat": { pivot: [0, 0, 10], part: [0, 0, -1], clicks: HINGE_CLICKS.every },
};

/** Clicks the other way round (a joint's angles, its axis turned round). */
export const turnedClicks = (clicks: readonly number[]): number[] => clicks.map((a) => -a || 0).reverse();

/** A pin's length into a hole (connect.dat, …) and the 2L one (confric3.dat), by primitive; a collar at a pin's tip. */
const PIN = /^(connect|confric)\d*\.dat$/;
const LONG_PIN = /^confric3\.dat$/;
const PIN_COLLAR = /^connectcollar\d+\.dat$/;
/** A pin hole's length (a beam's thickness: LDU). */
const PIN_LENGTH = 20;
/**
 * An axle hole's body, drawn from one opening (local y 0) to the other (y 1):
 * closed, open at the sides, its teeth (axlehol6, the semi-reduced
 * axl3hol6), its perimeters, and the library's hint where a hole is drawn by
 * hand (axlehol0, drawing nothing).
 */
const AXLE_HOLE = /^(axlehole|axlehol0|axlehol4|axlehol5|axlehol6|axl3hol6|axl[234]hole|axl[235]hol8)\.dat$/;
/**
 * The flat ring round an axle hole's opening, between its teeth (rounded,
 * reduced and semi-reduced holes), drawn at the opening with the hole down
 * its +Y: where a hole whose sides are drawn by hand opens. (Flat, so its Y
 * may be sheared off the ring's axis, as on an angle connector's slanted arm:
 * see flatFrame.)
 */
const AXLE_OPENING = /^axl[235]ho10\.dat$/;
/** An axle's tip (not axleend20, a stretch of axle with an axleend2 at its far end; not axl2end and the like, axle holes' faces). */
const AXLE_END = /^axleend(2|2hole)?\.dat$/;
/** What an axle's body is drawn with (its outside: facing out; a hole's are axlehole and kin). */
const AXLE_SHAPE = /^axlehol8\.dat$/;
/**
 * What a bar is drawn with: cylinders (whole, or parts of one: n-d, n
 * d-ths of the way round, that together go right round), and the discs
 * that cap its ends.
 */
const BAR_SHAPE = /^(\d+-\d+(cyli|cylo|cylc)|4-4disc)\.dat$/;
/** How far round a cylinder primitive goes (4-4: all the way), from its name. */
const CYLINDER_SHARE = /^(\d+)-(\d+)cyl/;
/** Round primitives a nozzle is drawn with: cylinders, cones, and the tori that round off a lip. */
const ROUND = /^(4-4(cyli|con\d+)|t\d\d[oiq]\d{4})\.dat$/;
/** A torus primitive's name: its minor radius as a share of its major (tNNoRRRR: RRRR / 10000). */
const TORUS = /^t\d\d[oiq](\d{4})\.dat$/;

/**
 * The ports a type-1 line (as placed in part space: `m`) is, if any: a pin
 * hole's opening, both openings of an axle hole, an axle's tip, or a pin.
 */
export function portsOfPrimitive(name: string, m: readonly number[]): Port[] {
  const n = baseName(name);
  if (PIN_HOLE.test(n)) return [{ kind: "pinHole", m: unitFrame(m, false, 0) }];
  if (AXLE_HOLE.test(n))
    return [
      { kind: "axleHole", m: unitFrame(m, false, 0) },
      { kind: "axleHole", m: unitFrame(m, true, 1) },
    ];
  if (AXLE_OPENING.test(n)) return [{ kind: "axleHole", m: flatFrame(m) }];
  if (AXLE_END.test(n)) return [{ kind: "axle", m: unitFrame(m, false, 0) }];
  // (Its own units along Y: a hole's length in LDU.)
  const step = PIN_LENGTH / (len(col(m, 1)) || 1);
  // (A pin primitive drawn smaller or larger across: no Technic pin.)
  if (PIN.test(n) && Math.abs(len(col(m, 0)) - 1) > 0.05) return [];
  if (PIN.test(n)) return (LONG_PIN.test(n) ? [0, -step] : [0]).map((at) => ({ kind: "pin" as const, m: unitFrame(m, false, at) }));
  if (PIN_COLLAR.test(n)) return [{ kind: "pin", m: unitFrame(m, false, step) }];
  const finger = HINGE_FINGERS[n];
  if (finger) return [{ kind: "hingeFinger", m: hingeFrame(m, finger.pivot, finger.part) }];
  const fork = HINGE_FORKS[n];
  if (fork) {
    const f = hingeFrame(m, fork.pivot, scale(fork.part, -1));
    // (Its Z the primitive's Y, as the clicks are given, or that turned round.)
    const along = dot([f[2], f[5], f[8]], col(m, 1)) >= 0;
    return [{ kind: "hingeFork", m: f, clicks: along ? fork.clicks : turnedClicks(fork.clicks) }];
  }
  // A primitive ports.json knows (a clip): its ports there.
  return specPorts(primitivePortSpecs(n), m);
}

/**
 * Ports as a config file gives them (see core/parts/config.ts), placed by
 * `m`: each at its point, its Y along its way (a clip's X out through its
 * opening); a bar's points every 2 LDU from end to end, Y from one to the
 * other.
 */
export function specPorts(specs: readonly PortSpec[], m: readonly number[] = IDENTITY): Port[] {
  const point = (v: V3): V3 => [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2] + m[9],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2] + m[10],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2] + m[11],
  ];
  const way = (v: V3): V3 =>
    unit([m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]);
  const out: Port[] = [];
  for (const s of specs) {
    if (s.kind === "bar") {
      const [a, b] = [point(s.from), point(s.to)];
      const length = len(sub(b, a));
      if (length < 1e-6) continue;
      const y = scale(sub(b, a), 1 / length);
      const n = Math.max(1, Math.round(length / BAR_STEP));
      for (let i = 0; i <= n; i++) out.push({ kind: "bar", m: portFrame(add(a, scale(y, (length * i) / n)), scale(y, -1)) });
    } else if (s.kind === "clip") out.push({ kind: "clip", m: clipFrame(point(s.at), way(s.along), way(s.opening)) });
    else if (s.kind === "swivelPin" || s.kind === "swivelHole")
      out.push({
        kind: s.kind,
        m: clipFrame(point(s.at), way(s.along), way(s.x)),
        ...(s.rest ? { rest: s.rest } : {}),
        ...(s.kind === "swivelHole" && s.range ? { range: [s.range[0], s.range[1]] as [number, number] } : {}),
      });
    else out.push({ kind: s.kind, m: portFrame(point(s.at), scale(way(s.along), -1)) });
  }
  return out;
}

const IDENTITY: readonly number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

/** Whether a type-1 line names a primitive a bar may be drawn with (see barsOf). */
export const isBarShape = (name: string) => BAR_SHAPE.test(baseName(name));

/** Whether a type-1 line names the primitive an axle's body is drawn with (see axlesOf). */
export const isAxleShape = (name: string) => AXLE_SHAPE.test(baseName(name));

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

/**
 * A flat primitive's frame (drawn at its local y = 0) made a port's, its -Y
 * out of the face it draws: along the face's normal (X cross Z), on the side
 * its -Y is, whatever its Y (which a flat primitive's matrix may shear), X
 * as near its own as that allows.
 */
function flatFrame(m: readonly number[]): number[] {
  let out = unit(cross(col(m, 0), col(m, 2)));
  const minusY = scale(col(m, 1), -1);
  if (dot(out, minusY) < 0) out = scale(out, -1);
  const y = scale(out, -1);
  const x0 = col(m, 0);
  const x = unit(sub(x0, scale(y, dot(x0, y))));
  const z = cross(x, y);
  return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2], m[9], m[10], m[11]];
}

/**
 * A click hinge's frame, from its primitive's (`m`): at its pivot (its own
 * space), its Y along the primitive's X, its X along `x` (its own space)
 * kept square to that; right-handed whether or not `m` mirrors. Its axis
 * points the way that puts its Z up the part, so two parts the same way up
 * have their frames alike when in line.
 */
function hingeFrame(m: readonly number[], pivot: V3, x: V3): number[] {
  const placedWay = (v: V3): V3 => [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
  let y = unit(col(m, 0));
  const x0 = placedWay(x);
  const xs = unit(sub(x0, scale(y, dot(x0, y))));
  let z = cross(xs, y);
  // Its axis the way that puts its Z up the part (-Y), or (its Z level) its Y: the same for both halves of a fork,
  // so the parts join the same way up. (Y and Z both turned round: still right-handed.)
  if (-z[1] < -1e-6 || (Math.abs(z[1]) <= 1e-6 && -y[1] < 0)) {
    y = scale(y, -1);
    z = scale(z, -1);
  }
  const p = add(placedWay(pivot), [m[9], m[10], m[11]]);
  return [xs[0], y[0], z[0], xs[1], y[1], z[1], xs[2], y[2], z[2], p[0], p[1], p[2]];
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
    // (From where a tube stops to the tip: a tube on it runs straight that far.)
    const tipEnd = rounded ? rounded.e : tip.end;
    out.push({ kind: "nozzle", m: portFrame(base, a), reach: Math.max(0, dot(sub(tipEnd, base), a)) });
  }
  return out;
}

/** A primitive a bar may be drawn with, as placed in part space, and whether it faces out (as its triangles are wound). */
export interface BarShape {
  name: string;
  m: readonly number[];
  outward: boolean;
}

/** A bar's radius (3.2 mm), how far apart the points along it are, and how long one must be (LDU). */
const BAR_RADIUS = 4;
const BAR_STEP = 2;
const BAR_MIN = 4;
/** The widest groove between a bar's stretches that is still one bar (a ridged grip's, LDU). */
const BAR_RIDGE = 1;
/** How far a tube goes on over a bar's tip (LDU). */
const BAR_SLEEVE = 6;

/** A line cylinders of one radius lie along, and the pieces of it each draws (from `t0` to `t1` along it, part of the way round). */
interface RoundLine {
  o: V3;
  axis: V3;
  u: V3;
  w: V3;
  outward: boolean;
  pieces: { t0: number; t1: number; round: Set<number> }[];
}

/**
 * A part's cylinders of `radius` (round, their Y square to their X and Z)
 * as the lines they lie along, coaxial ones (facing the same way) on one;
 * and the discs of that radius across them (caps), where each is and the
 * axis it is square to.
 */
function roundLines(shapes: readonly BarShape[], radius: number): { lines: RoundLine[]; caps: { c: V3; axis: V3 }[] } {
  const cylinders: { start: V3; end: V3; axis: V3; x: V3; z: V3; share: number; outward: boolean }[] = [];
  const caps: { c: V3; axis: V3 }[] = [];
  for (const s of shapes) {
    const x = col(s.m, 0);
    const y = col(s.m, 1);
    const z = col(s.m, 2);
    if (Math.abs(len(x) - radius) > 0.05 || Math.abs(len(z) - radius) > 0.05 || len(y) < 1e-3) continue;
    const axis = unit(y);
    if ([dot(unit(x), unit(z)), dot(axis, unit(x)), dot(axis, unit(z))].some((d) => Math.abs(d) > 1e-3)) continue;
    const start: V3 = [s.m[9], s.m[10], s.m[11]];
    const name = baseName(s.name);
    if (name === "4-4disc.dat") {
      caps.push({ c: start, axis });
      continue;
    }
    const share = CYLINDER_SHARE.exec(name);
    if (!share) continue;
    cylinders.push({
      start,
      end: add(start, y),
      axis,
      x: unit(x),
      z: unit(z),
      share: Number(share[1]) / Number(share[2]),
      outward: s.outward,
    });
  }
  // Coaxial cylinders, as pieces along a line through the first's start, each going some way round it.
  const lines: RoundLine[] = [];
  for (const c of cylinders) {
    const onLine = (l: RoundLine) => {
      if (l.outward !== c.outward || Math.abs(Math.abs(dot(l.axis, c.axis)) - 1) > 1e-3) return false;
      const d = sub(c.start, l.o);
      return len(sub(d, scale(l.axis, dot(d, l.axis)))) < JOIN;
    };
    let line = lines.find(onLine);
    if (!line) lines.push((line = { o: c.start, axis: c.axis, u: c.x, w: cross(c.axis, c.x), outward: c.outward, pieces: [] }));
    const [a, b] = [dot(sub(c.start, line.o), line.axis), dot(sub(c.end, line.o), line.axis)];
    line.pieces.push({ t0: Math.min(a, b), t1: Math.max(a, b), round: arcOf(c.x, c.z, c.share, line.u, line.w) });
  }
  return { lines, caps };
}

/** The bars and bar holes among a part's cylinders (each as placed in part space), and its clips if asked, as ports: see the module comment. */
export function barsOf(shapes: readonly BarShape[], clips = false): Port[] {
  // Round, of a bar's radius.
  const { lines, caps } = roundLines(shapes, BAR_RADIUS);
  const out: Port[] = [];
  for (const l of lines) {
    // Stretches end to end (or overlapping), where its pieces go right round, are one bar (or hole).
    const bars = roundSpans(l.pieces, l.outward ? BAR_RIDGE : JOIN);
    const at = (t: number) => add(l.o, scale(l.axis, t));
    // A clip: facing in, part of the way round, where no hole goes right round.
    if (clips && !l.outward)
      for (const [t0, t1] of roundSpans(l.pieces, JOIN, CLIP_ROUND)) {
        if (t1 - t0 < CLIP_MIN || bars.some(([a, b]) => a < t1 && t0 < b)) continue;
        const opening = openingOf(l.pieces, (t0 + t1) / 2, l.u, l.w);
        if (opening) out.push({ kind: "clip", m: clipFrame(at((t0 + t1) / 2), scale(l.axis, -1), opening) });
      }
    for (const [t0, t1] of bars) {
      if (!l.outward) {
        out.push({ kind: "barHole", m: portFrame(at((t0 + t1) / 2), scale(l.axis, -1)) });
        continue;
      }
      if (t1 - t0 < BAR_MIN) continue;
      const n = Math.max(1, Math.round((t1 - t0) / BAR_STEP));
      for (let i = 0; i <= n; i++) out.push({ kind: "bar", m: portFrame(at(t0 + ((t1 - t0) * i) / n), scale(l.axis, -1)) });
      // Its tips: capped by a disc across it there.
      for (const [t, way] of [
        [t0, -1],
        [t1, 1],
      ]) {
        const p = at(t);
        const back = Math.min(BAR_SLEEVE, (t1 - t0) / 2) * way;
        if (caps.some((c) => len(sub(c.c, p)) < JOIN && Math.abs(Math.abs(dot(c.axis, l.axis)) - 1) < 1e-3))
          out.push({ kind: "barEnd", m: portFrame(at(t - back), scale(l.axis, way)), reach: Math.abs(back) });
      }
    }
  }
  return out;
}

/** A pin hole's radius, and its counterbore's at its faces (and how deep that goes at most), and how deep a hole must be (LDU). */
const PIN_BORE = 6;
const PIN_COUNTERBORE = 8;
const COUNTERBORE_DEPTH = 2.5;
const PIN_HOLE_MIN = 6;

/**
 * Pin holes drawn by hand (a wheel rim's, a round brick's), from a part's
 * cylinders (each as placed in part space): a pin's bore facing in, going
 * right round, at least PIN_HOLE_MIN deep, with a pin hole opening at each
 * end a disc doesn't close; out to the face where a counterbore (wider, and
 * shallow) is round it there. None along the line of a pin hole found from
 * its primitives (`found`: the part's ports so far), anywhere along it.
 */
export function pinHolesOf(shapes: readonly BarShape[], found: readonly Port[]): Port[] {
  const bores = roundLines(shapes, PIN_BORE);
  const counterbores = roundLines(shapes, PIN_COUNTERBORE).lines.filter((l) => !l.outward);
  const holes = found.filter((p) => p.kind === "pinHole");
  const out: Port[] = [];
  for (const l of bores.lines) {
    if (l.outward) continue;
    const at = (t: number) => add(l.o, scale(l.axis, t));
    const offLine = (p: V3) => {
      const d = sub(p, l.o);
      return len(sub(d, scale(l.axis, dot(d, l.axis))));
    };
    for (const [t0, t1] of roundSpans(l.pieces, JOIN)) {
      if (t1 - t0 < PIN_HOLE_MIN) continue;
      const ends: [number, number][] = [
        [t0, -1],
        [t1, 1],
      ];
      if (holes.some((h) => offLine([h.m[9], h.m[10], h.m[11]]) < JOIN && Math.abs(Math.abs(dot(col(h.m, 1), l.axis)) - 1) < 1e-3))
        continue;
      for (const [t, way] of ends) {
        const p = at(t);
        if (bores.caps.some((c) => len(sub(c.c, p)) < JOIN && Math.abs(Math.abs(dot(c.axis, l.axis)) - 1) < 1e-3)) continue;
        // Out past a counterbore round its end, to the face.
        let face = p;
        for (const c of counterbores) {
          if (Math.abs(Math.abs(dot(c.axis, l.axis)) - 1) > 1e-3 || offLine(c.o) > JOIN) continue;
          for (const [a, b] of roundSpans(c.pieces, JOIN)) {
            const [c0, c1] = [a, b].map((v) => dot(sub(add(c.o, scale(c.axis, v)), l.o), l.axis)).sort((x, y) => x - y);
            const near = way > 0 ? c0 : c1;
            const far = way > 0 ? c1 : c0;
            if (Math.abs(near - t) < JOIN && Math.abs(far - t) <= COUNTERBORE_DEPTH) face = at(far);
          }
        }
        out.push({ kind: "pinHole", m: portFrame(face, scale(l.axis, way)) });
      }
    }
  }
  return out;
}

/** How finely the way round a line is told apart: in 48ths (the finest the library divides a circle). */
const ROUND_STEPS = 48;

/**
 * The 48ths of the way round a line (from `u` towards `w`, square to it)
 * that a cylinder primitive goes: from its X towards its Z, `share` of the
 * way round. (Each 48th of it falls in one of the line's: pieces that meet
 * leave no gap.)
 */
function arcOf(x: V3, z: V3, share: number, u: V3, w: V3): Set<number> {
  const out = new Set<number>();
  const n = Math.round(share * ROUND_STEPS);
  for (let k = 0; k < n; k++) {
    const t = ((k + 0.5) * 2 * Math.PI) / ROUND_STEPS;
    const p = add(scale(x, Math.cos(t)), scale(z, Math.sin(t)));
    const a = Math.atan2(dot(p, w), dot(p, u));
    out.add(((Math.floor((a / (2 * Math.PI)) * ROUND_STEPS) % ROUND_STEPS) + ROUND_STEPS) % ROUND_STEPS);
  }
  return out;
}

/** How far round a clip goes at least (48ths: half), and how long it is at least (LDU). */
const CLIP_ROUND = 24;
const CLIP_MIN = 2;

/** The way out through a clip's opening at `t` along its line: the middle of the widest gap in its pieces' way round; null if none. */
function openingOf(pieces: readonly { t0: number; t1: number; round: Set<number> }[], t: number, u: V3, w: V3): V3 | null {
  const round = new Set<number>();
  for (const p of pieces) if (p.t0 <= t && t <= p.t1) p.round.forEach((k) => round.add(k));
  if (round.size >= ROUND_STEPS || round.size === 0) return null;
  // The longest run of 48ths it doesn't go round (going on past the end, round to the start).
  let best = { start: 0, n: 0 };
  for (let k = 0; k < ROUND_STEPS; k++) {
    if (round.has(k) || !round.has((k + ROUND_STEPS - 1) % ROUND_STEPS)) continue;
    let n = 0;
    while (n < ROUND_STEPS && !round.has((k + n) % ROUND_STEPS)) n++;
    if (n > best.n) best = { start: k, n };
  }
  const a = ((best.start + best.n / 2) * 2 * Math.PI) / ROUND_STEPS;
  return add(scale(u, Math.cos(a)), scale(w, Math.sin(a)));
}

/** A clip's frame: at `p`, its Y along `y`, its X out through its opening (made square to Y). */
function clipFrame(p: V3, y: V3, opening: V3): number[] {
  const x = unit(sub(opening, scale(y, dot(opening, y))));
  const z = cross(x, y);
  return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2], p[0], p[1], p[2]];
}

/**
 * The stretches along a line where its pieces, together, go at least
 * `need` 48ths of the way round it (right round, unless given), joined end
 * to end (across `gap` LDU or less).
 */
function roundSpans(
  pieces: readonly { t0: number; t1: number; round: Set<number> }[],
  gap: number,
  need = ROUND_STEPS,
): [number, number][] {
  const cuts = [...new Set(pieces.flatMap((p) => [p.t0, p.t1]))].sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    if (b - a < 1e-6) continue;
    const mid = (a + b) / 2;
    const round = new Set<number>();
    for (const p of pieces) if (p.t0 <= mid && mid <= p.t1) p.round.forEach((k) => round.add(k));
    if (round.size < need) continue;
    const last = out.at(-1);
    if (last && a <= last[1] + gap) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** How far apart the points along an axle are, the widest notch it runs across, and how far past its body a tip may be (LDU). */
const AXLE_STEP = 2;
const AXLE_NOTCH = 4;
const AXLE_TIP = 3;

/**
 * The axles among a part's axle stretches (axlehol8, each as placed in part
 * space, facing out or in), as shaft ports: see the module comment. `tips`:
 * the part's axle ports (its axles' tips).
 */
export function axlesOf(shapes: readonly BarShape[], tips: readonly Port[]): Port[] {
  const lines: { o: V3; axis: V3; arm: V3; spans: [number, number][] }[] = [];
  for (const s of shapes) {
    const y = col(s.m, 1);
    if (!s.outward || len(y) < 1e-3) continue;
    const axis = unit(y);
    const start: V3 = [s.m[9], s.m[10], s.m[11]];
    const onLine = (l: (typeof lines)[number]) => {
      if (Math.abs(Math.abs(dot(l.axis, axis)) - 1) > 1e-3) return false;
      const d = sub(start, l.o);
      return len(sub(d, scale(l.axis, dot(d, l.axis)))) < JOIN;
    };
    let line = lines.find(onLine);
    if (!line) {
      // Its arm: its X, square to the axis.
      const x = col(s.m, 0);
      lines.push((line = { o: start, axis, arm: unit(sub(x, scale(axis, dot(x, axis)))), spans: [] }));
    }
    const [a, b] = [dot(sub(start, line.o), line.axis), dot(sub(add(start, y), line.o), line.axis)];
    line.spans.push([Math.min(a, b), Math.max(a, b)]);
  }
  const out: Port[] = [];
  for (const l of lines) {
    const spans = l.spans.sort((p, q) => p[0] - q[0]);
    const axles: [number, number][] = [];
    for (const s of spans) {
      const last = axles.at(-1);
      if (last && s[0] <= last[1] + AXLE_NOTCH) last[1] = Math.max(last[1], s[1]);
      else axles.push([s[0], s[1]]);
    }
    // Out to the tips just past either end.
    const along = tips.flatMap((t) => {
      const d = sub([t.m[9], t.m[10], t.m[11]], l.o);
      const a = dot(d, l.axis);
      return len(sub(d, scale(l.axis, a))) < JOIN ? [a] : [];
    });
    const z = cross(l.arm, l.axis);
    for (const span of axles) {
      for (const a of along) {
        if (a < span[0] && a >= span[0] - AXLE_TIP) span[0] = a;
        if (a > span[1] && a <= span[1] + AXLE_TIP) span[1] = a;
      }
      const [t0, t1] = span;
      const n = Math.max(1, Math.round((t1 - t0) / AXLE_STEP));
      for (let i = 0; i <= n; i++) {
        const p = add(l.o, scale(l.axis, t0 + ((t1 - t0) * i) / n));
        out.push({ kind: "shaft", m: [l.arm[0], l.axis[0], z[0], l.arm[1], l.axis[1], z[1], l.arm[2], l.axis[2], z[2], p[0], p[1], p[2]] });
      }
    }
  }
  return out;
}

/** How far apart (across) openings of one hole may be found (LDU). */
const SAME_HOLE = 1;

/**
 * Axle hole openings a little apart across the hole (each of its teeth
 * nudged off its middle, as 4019 draws them), at the same depth and facing
 * the same way, as one at their middle. Other ports as they are.
 */
export function centredHoles(ports: readonly Port[]): Port[] {
  const groups: { first: Port; sum: V3; n: number }[] = [];
  const out: Port[] = [];
  for (const p of ports) {
    if (p.kind !== "axleHole") {
      out.push(p);
      continue;
    }
    const at: V3 = [p.m[9], p.m[10], p.m[11]];
    const axis = col(p.m, 1);
    const g = groups.find((q) => {
      if (dot(col(q.first.m, 1), axis) < 0.999) return false;
      const d = sub(at, [q.first.m[9], q.first.m[10], q.first.m[11]]);
      const along = dot(d, axis);
      return Math.abs(along) < JOIN && len(sub(d, scale(axis, along))) <= SAME_HOLE;
    });
    if (g) {
      g.sum = add(g.sum, at);
      g.n++;
    } else groups.push({ first: p, sum: at, n: 1 });
  }
  for (const g of groups) out.push({ ...g.first, m: [...g.first.m.slice(0, 9), ...scale(g.sum, 1 / g.n)] });
  return out;
}

/** How far off a gear's middle its outline may be, and how nearly round, to have a hole through its middle (LDU; share). */
const GEAR_CENTRED = 1;
const GEAR_ROUND = 0.05;

/**
 * A gear's axle hole where none is found on its middle (drawn by hand, as
 * 3648b's is): the library draws a gear round its origin, its axle along
 * its thinnest side; an opening on each face there. `min` and `max`: the
 * part's bounds. None for other parts, or a gear that isn't round about an
 * axis through its origin.
 */
export function gearHoles(description: string, min: V3, max: V3, ports: readonly Port[]): Port[] {
  if (!/^[=~_]?Technic Gear\b/i.test(description)) return [];
  const size = sub(max, min);
  const k = [0, 1, 2].reduce((a, b) => (size[b] < size[a] ? b : a));
  const [i, j] = [0, 1, 2].filter((x) => x !== k);
  if (Math.abs(size[i] - size[j]) > GEAR_ROUND * Math.max(size[i], size[j])) return [];
  if ([i, j].some((x) => Math.abs(min[x] + max[x]) / 2 > GEAR_CENTRED)) return [];
  // A hole already on its middle line: that one.
  if (ports.some((p) => (p.kind === "axleHole" || p.kind === "pinHole") && Math.hypot(p.m[9 + i], p.m[9 + j]) <= SAME_HOLE)) return [];
  const axis: V3 = [0, 0, 0];
  axis[k] = 1;
  const arm: V3 = [0, 0, 0];
  arm[i] = 1;
  const frame = (t: number, way: number): number[] => {
    const y = scale(axis, way);
    const z = cross(arm, y);
    const p: V3 = [0, 0, 0];
    p[k] = t;
    return [arm[0], y[0], z[0], arm[1], y[1], z[1], arm[2], y[2], z[2], ...p];
  };
  return [
    { kind: "axleHole", m: frame(min[k], 1) },
    { kind: "axleHole", m: frame(max[k], -1) },
  ];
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

/** Numbers per port in PartGeometryData.ports. */
const PACKED = 16;

/** A fork's clicks as a number: 1 + twice its set's place in CLICK_SETS, plus 1 if turned round; 0, none. */
function clicksCode(clicks: readonly number[] | undefined): number {
  const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let k = 0; clicks && k < CLICK_SETS.length; k++) {
    if (same(clicks, CLICK_SETS[k])) return 1 + 2 * k;
    if (same(clicks, turnedClicks(CLICK_SETS[k]))) return 2 + 2 * k;
  }
  return 0;
}

/** A fork's clicks from clicksCode's number. */
function clicksOfCode(code: number): readonly number[] {
  const set = CLICK_SETS[Math.floor((code - 1) / 2)];
  return code % 2 === 1 ? set : turnedClicks(set);
}

/**
 * Ports packed as PartGeometryData.ports: PACKED numbers each, the kind's
 * code (PORT_CODES), the transform, then its reach (a hinge fork's: its
 * clicks, clicksCode; a swivel hole's: its rest), then a swivel hole's range
 * (both 0: none given).
 */
export function packPorts(ports: readonly Port[]): Float32Array {
  const out = new Float32Array(ports.length * PACKED);
  ports.forEach((p, i) => {
    out[i * PACKED] = PORT_CODES.indexOf(p.kind);
    out.set(p.m, i * PACKED + 1);
    out[i * PACKED + 13] = p.kind === "hingeFork" ? clicksCode(p.clicks) : p.kind === "swivelHole" ? (p.rest ?? 0) : (p.reach ?? 0);
    if (p.range) out.set(p.range, i * PACKED + 14);
  });
  return out;
}

/** PartGeometryData.ports unpacked. */
export function unpackPorts(data: ArrayLike<number>): Port[] {
  const out: Port[] = [];
  for (let i = 0; i + PACKED <= data.length; i += PACKED) {
    const kind = PORT_CODES[data[i]];
    const last = data[i + 13];
    const range = data[i + 14] !== 0 || data[i + 15] !== 0 ? { range: [data[i + 14], data[i + 15]] as [number, number] } : {};
    const more =
      kind === "swivelHole"
        ? { ...(last !== 0 ? { rest: last } : {}), ...range }
        : last > 0
          ? kind === "hingeFork"
            ? { clicks: clicksOfCode(last) }
            : { reach: last }
          : {};
    out.push({ kind, m: Array.from({ length: 12 }, (_, k) => data[i + 1 + k]), ...more });
  }
  return out;
}

/** A transform composed onto ports (placing a part's ports in a model). */
export const placedPorts = (m: readonly number[], ports: readonly Port[]): Port[] => ports.map((p) => ({ ...p, m: compose(m, p.m) }));
