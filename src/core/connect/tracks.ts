// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Train track (parts/tracks.json). Each track piece has lanes: the lines a
 * train's wheels follow along it, at its rails' tops, as points close enough
 * together to go along in straight steps (a switch has two, sharing their
 * start). A lane's ends that don't meet another of the piece's are its ends:
 * connectors that meet another track's end (of a system that joins it)
 * facing it, so pieces snap end to end. A piece made of others (four curves,
 * a switch with its lever) has its pieces' lanes and ends.
 *
 * A train motor on track rides along it: its two axles on the lanes, its
 * front (+Z) the way it faces, going from lane to lane where their ends
 * meet, onto the lane a switch is set to (from its far end: the one it came
 * along), and stopping where the track does.
 */

import type { Mat } from "../document/Document";
import { transformPoint } from "../ldraw/matrix";
import { trackSpec, type TrackSpec, type TrainSpec } from "../parts/config";
import { facing, isPart, type Connector, type PartReader } from "./connectors";

export type V3 = [number, number, number];

/** A line along a track piece a train follows (see the notes above): whether one takes it (a switch set the other way: only coming back). */
export interface Lane {
  points: V3[];
  /** The ways out of it at its first point and its last (exact: its points are only as close as a curve needs). */
  outs: [V3, V3];
  ride: boolean;
  /** Which tracks' ends its ends meet (tracks.json "joins"). */
  joins: string;
}

/** A track end's connectors' kind: of its system's joins. */
export const trackKind = (joins: string) => `track:${joins}`;

/** How many degrees of a curve each step along it turns, at most. */
const ARC_STEP = 1;
/** How many steps a switch's branch is drawn in. */
const BRANCH_STEPS = 64;
/** How far apart two lanes' ends may be and still go on into each other (LDU), as a train sees them. */
export const LANE_GAP = 1;

const sub = (a: readonly number[], b: readonly number[]): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: readonly number[], b: readonly number[]): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: readonly number[], k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: readonly number[]) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: readonly number[]): V3 => scale(a, 1 / (length(a) || 1));
const cross = (a: readonly number[], b: readonly number[]): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** A piece's lanes, in its own space, as tracks.json gives its shape. */
export function shapeLanes(spec: TrackSpec): Lane[] {
  const y = spec.system.top;
  const joins = spec.system.joins;
  const at = (x: number, z: number): V3 => [x, y, z];
  const lane = (points: V3[], ride = true, outs?: [V3, V3]): Lane => ({
    points,
    outs: outs ?? [unit(sub(points[0], points[1])), unit(sub(points[points.length - 1], points[points.length - 2]))],
    ride,
    joins,
  });
  const shape = spec.shape;
  if ("straight" in shape) return [lane([at(-shape.straight / 2, 0), at(shape.straight / 2, 0)])];
  if ("crossing" in shape) {
    const h = shape.crossing / 2;
    return [lane([at(-h, 0), at(h, 0)]), lane([at(0, -h), at(0, h)])];
  }
  if ("curve" in shape) {
    const { radius, angle } = shape.curve;
    const n = Math.max(1, Math.ceil(angle / ARC_STEP));
    const points: V3[] = [];
    for (let i = 0; i <= n; i++) {
      const t = ((-angle / 2 + (angle * i) / n) * Math.PI) / 180;
      points.push(at(radius * Math.sin(t), radius * Math.cos(t) - radius));
    }
    const h = (angle * Math.PI) / 360;
    return [
      lane(points, true, [
        [-Math.cos(h), 0, -Math.sin(h)],
        [Math.cos(h), 0, -Math.sin(h)],
      ]),
    ];
  }
  if ("switch" in shape) {
    const { length: len, branch } = shape.switch;
    const side = spec.side === "left" ? -1 : 1;
    const [p0, p1, p2, p3] = branch;
    const points: V3[] = [];
    for (let i = 0; i <= BRANCH_STEPS; i++) {
      const t = i / BRANCH_STEPS;
      const u = 1 - t;
      const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      const x = w[0] * p0[0] + w[1] * p1[0] + w[2] * p2[0] + w[3] * p3[0];
      const z = w[0] * p0[1] + w[1] * p1[1] + w[2] * p2[1] + w[3] * p3[1];
      points.push(at(x, z * side));
    }
    const branchSet = spec.set === "branch";
    const outs: [V3, V3] = [unit([p0[0] - p1[0], 0, (p0[1] - p1[1]) * side]), unit([p3[0] - p2[0], 0, (p3[1] - p2[1]) * side])];
    return [lane([at(-len / 2, 0), at(len / 2, 0)], !branchSet), lane(points, branchSet, outs)];
  }
  const { half, bend } = shape.flexible;
  const deg = spec.bend === "left" ? bend : spec.bend === "right" ? -bend : 0;
  const t = (deg * Math.PI) / 180;
  return [lane([at(-half, 0), at(0, 0)]), lane([at(0, 0), at(half * Math.cos(t), half * Math.sin(t))])];
}

/** A part's lanes in its own space: its own (tracks.json), else its pieces' (placed); `memo` keeps them by name across calls. */
export function lanesOf(name: string, read: PartReader, memo: Map<string, readonly Lane[]> = new Map()): readonly Lane[] {
  const k = name.toLowerCase().replace(/\//g, "\\");
  const known = memo.get(k);
  if (known) return known;
  memo.set(k, []); // (a part that draws itself: nothing more)
  const spec = trackSpec(k);
  if (spec) {
    const own = shapeLanes(spec);
    memo.set(k, own);
    return own;
  }
  const info = read(k);
  if (!info) return [];
  const out: Lane[] = [];
  for (const ref of info.refs) if (isPart(ref.file)) for (const l of lanesOf(ref.file, read, memo)) out.push(movedLane(l, ref.m));
  memo.set(k, out);
  return out;
}

/** `l` placed by `m`. */
function movedLane(l: Lane, m: Mat): Lane {
  const turn = (v: V3) => unit([0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2]));
  return { ...l, points: l.points.map((p) => transformPoint(m, p)), outs: [turn(l.outs[0]), turn(l.outs[1])] };
}

/** A lane's end: where, the way out of the lane there (level), and which lane and end (0: its first point; 1: its last). */
interface LaneEnd {
  at: V3;
  out: V3;
  lane: number;
  end: 0 | 1;
}

function endsOf(lanes: readonly Lane[]): LaneEnd[] {
  const out: LaneEnd[] = [];
  lanes.forEach((l, i) => {
    const p = l.points;
    if (p.length < 2) return;
    out.push({ at: p[0], out: l.outs[0], lane: i, end: 0 });
    out.push({ at: p[p.length - 1], out: l.outs[1], lane: i, end: 1 });
  });
  return out;
}

/** Whether two lanes' ends go on into each other: within `gap`, facing each other. */
const meets = (a: LaneEnd, b: LaneEnd, gap: number) => length(sub(a.at, b.at)) <= gap && dot(a.out, b.out) < -0.98;

/** A part's own track ends (tracks.json; a piece made of others has theirs: see connectorsOf), as connectors (see endConnectors). */
export const trackConnectors = (part: string): Connector[] => {
  const spec = trackSpec(part);
  return spec ? endConnectors(shapeLanes(spec)) : [];
};

/**
 * The ends of a piece's lanes, as connectors (its own space): each a peg (its
 * Y out of the track) and a socket (its Y into it), X up, so that any end
 * meets any other facing it, and a piece's ends never each other.
 */
export function endConnectors(lanes: readonly Lane[]): Connector[] {
  const ends = endsOf(lanes);
  const free = ends.filter((e) => !ends.some((o) => o !== e && meets(e, o, 0.01)));
  const out: Connector[] = [];
  const seen: LaneEnd[] = [];
  for (const e of free) {
    // (A switch's two lanes start at the same end.)
    if (seen.some((s) => length(sub(s.at, e.at)) < 0.01 && dot(s.out, e.out) > 0.999)) continue;
    seen.push(e);
    out.push(...facing(trackKind(lanes[e.lane].joins), e.at, e.out));
  }
  return out;
}

/** A lane placed in the model: whose it is (a reference's id), its points, how far along it each is, which way is up. */
export interface PlacedLane extends Lane {
  id: number;
  along: number[];
  up: V3;
}

/** The lanes of the track in a model, and which lanes' ends go on into which (by `${lane}:${end}`). */
export interface TrackNet {
  lanes: PlacedLane[];
  next: Map<string, { lane: number; end: 0 | 1 }[]>;
}

/** `lanes` (a part's, its own space) placed by `m`, as reference `id`'s. */
export function placeLanes(id: number, m: Mat, lanes: readonly Lane[]): PlacedLane[] {
  const up = unit([-m[1], -m[4], -m[7]]);
  return lanes.map((lane) => {
    const l = movedLane(lane, m);
    const points = l.points;
    const along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1] + length(sub(points[i], points[i - 1])));
    return { ...l, points, along, up, id };
  });
}

/** The net of `lanes` (placed): which ends go on into which. */
export function trackNet(lanes: PlacedLane[]): TrackNet {
  const ends = endsOf(lanes);
  const next = new Map<string, { lane: number; end: 0 | 1 }[]>();
  for (const a of ends)
    for (const b of ends)
      if (a !== b && a.lane !== b.lane && lanes[a.lane].joins === lanes[b.lane].joins && meets(a, b, LANE_GAP)) {
        const key = `${a.lane}:${a.end}`;
        const list = next.get(key) ?? [];
        list.push({ lane: b.lane, end: b.end });
        next.set(key, list);
      }
  return { lanes, next };
}

/** Where on the track something is: a lane, how far along it, and which way along it it faces (1: towards its last point). */
export interface TrackPlace {
  lane: number;
  s: number;
  dir: 1 | -1;
}

const laneLength = (l: PlacedLane) => l.along[l.along.length - 1];

/** The point `place` is at. */
export function pointAt(net: TrackNet, place: TrackPlace): V3 {
  const l = net.lanes[place.lane];
  const s = Math.min(laneLength(l), Math.max(0, place.s));
  let i = 1;
  while (i < l.along.length - 1 && l.along[i] < s) i++;
  const a = l.along[i - 1];
  const t = l.along[i] - a > 0 ? (s - a) / (l.along[i] - a) : 0;
  return add(l.points[i - 1], scale(sub(l.points[i], l.points[i - 1]), t));
}

/** Of the lanes an end goes on into, the one a train takes: one it rides (a switch's way set), else any; null at the track's end. */
function onwards(net: TrackNet, lane: number, end: 0 | 1): { lane: number; end: 0 | 1 } | null {
  const list = net.next.get(`${lane}:${end}`) ?? [];
  return list.find((n) => net.lanes[n.lane].ride) ?? list[0] ?? null;
}

/**
 * `place` moved `ds` along the track the way it faces (negative: back),
 * going on from lane to lane; `short`: how much of it it couldn't, at the
 * track's end (where it stops).
 */
export function along(net: TrackNet, place: TrackPlace, ds: number): { place: TrackPlace; short: number } {
  if (ds === 0) return { place, short: 0 };
  const sign = ds > 0 ? 1 : -1;
  let { lane, s } = place;
  let way = (place.dir * sign) as 1 | -1; // along the lane's points
  let left = Math.abs(ds);
  for (let guard = 0; guard < 100000; guard++) {
    const len = laneLength(net.lanes[lane]);
    const room = way > 0 ? len - s : s;
    if (left <= room) {
      s += way * left;
      return { place: { lane, s, dir: (way * sign) as 1 | -1 }, short: 0 };
    }
    left -= room;
    const end: 0 | 1 = way > 0 ? 1 : 0;
    const n = onwards(net, lane, end);
    if (!n) return { place: { lane, s: way > 0 ? len : 0, dir: (way * sign) as 1 | -1 }, short: left };
    lane = n.lane;
    way = n.end === 0 ? 1 : -1;
    s = n.end === 0 ? 0 : laneLength(net.lanes[lane]);
  }
  return { place: { lane, s, dir: (way * sign) as 1 | -1 }, short: left };
}

/**
 * The place on the track nearest `p`, within `reach`, facing the way along
 * it nearest `forward`; null if none is.
 */
export function locate(net: TrackNet, p: readonly number[], forward: readonly number[], reach: number): TrackPlace | null {
  let best: { place: TrackPlace; d: number } | null = null;
  net.lanes.forEach((l, i) => {
    for (let k = 1; k < l.points.length; k++) {
      const a = l.points[k - 1];
      const ab = sub(l.points[k], a);
      const len2 = dot(ab, ab);
      const t = len2 > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), ab) / len2)) : 0;
      const d = length(sub(p, add(a, scale(ab, t))));
      if (d <= reach && (!best || d < best.d)) {
        const dir = dot(ab, forward) >= 0 ? 1 : -1;
        best = { place: { lane: i, s: l.along[k - 1] + t * (l.along[k] - l.along[k - 1]), dir }, d };
      }
    }
  });
  return (best as { place: TrackPlace; d: number } | null)?.place ?? null;
}

/**
 * Where a train motor (`wheels`) stands with the point midway between its
 * axles at `place` (its front the way that faces): both axles on the track,
 * its Z from the back one to the front one, upright on the track. With one
 * axle (a wagon's bogie: given twice), its Z along the track there. Null if
 * either would be off its end.
 */
export function trainPose(net: TrackNet, place: TrackPlace, wheels: { axles: readonly number[]; contact: number }): Mat | null {
  const [back, front] = wheels.axles;
  // (One axle: the track's way there, from a little either side of it.)
  const half = Math.abs(front - back) > 1e-6 ? (front - back) / 2 : ONE_AXLE;
  const f = along(net, place, half);
  const b = along(net, place, -half);
  if (f.short > 1e-6 || b.short > 1e-6) return null;
  const pf = pointAt(net, f.place);
  const pb = pointAt(net, b.place);
  const z = unit(sub(pf, pb));
  const up = net.lanes[place.lane].up;
  const y = unit(scale(sub(up, scale(z, dot(up, z))), -1));
  const x = cross(y, z);
  // (The point the back axle is at: with one axle, the place's own.)
  const at = Math.abs(front - back) > 1e-6 ? pb : pointAt(net, place);
  const o = sub(sub(at, scale(y, wheels.contact)), scale(z, back));
  return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2], o[0], o[1], o[2]];
}

/** How far either side of a one-axle bogie's axle the track's way there is taken from (LDU). */
const ONE_AXLE = 4;

/**
 * The d nearest `guess` (within `range` of it) where `f(d)` is 0 (`f`
 * continuous: a wagon's coupling's length short or over, as far as it is
 * along the track): stepping out from the guess both ways until it changes
 * sign, then halving. Null if none is (or `f` is null there: off the track).
 */
export function zeroNear(f: (d: number) => number | null, guess: number, range: number, step = 2): number | null {
  const at = f(guess);
  if (at === null) return null;
  if (Math.abs(at) < 1e-9) return guess;
  const last: (number | null)[] = [at, at];
  for (let k = 1; k * step <= range; k++)
    for (const [i, sign] of [
      [0, 1],
      [1, -1],
    ] as const) {
      const prev = last[i];
      if (prev === null) continue;
      const d = guess + sign * k * step;
      const here = f(d);
      last[i] = here;
      if (here === null || Math.sign(here) === Math.sign(prev)) continue;
      // Between this step and the last: halved.
      let [a, b, fa] = [d - sign * step, d, prev];
      for (let n = 0; n < 40; n++) {
        const m = (a + b) / 2;
        const fm = f(m);
        if (fm === null) break;
        if (Math.sign(fm) === Math.sign(fa)) [a, fa] = [m, fm];
        else b = m;
      }
      return (a + b) / 2;
    }
  return null;
}

/** Where on the track a train motor placed at `m` stands: the point midway between its axles, within `reach`; null if it isn't on track. */
export function trainPlace(net: TrackNet, m: Mat, wheels: TrainSpec["wheels"], reach: number): TrackPlace | null {
  const mid = (wheels.axles[0] + wheels.axles[1]) / 2;
  const p = transformPoint(m, [0, wheels.contact, mid]);
  return locate(net, p, [m[2], m[5], m[8]], reach);
}

/**
 * How far along the track `place` is (LDU): from its end behind it, or on a
 * loop from a point of it that stays put (the back end, the way it faces,
 * of its first lane); so that going along by d adds d.
 */
export function travelled(net: TrackNet, place: TrackPlace): number {
  let lane = place.lane;
  let way = -place.dir as 1 | -1; // backwards, along the lane's points
  let d = way > 0 ? laneLength(net.lanes[lane]) - place.s : place.s;
  const exits = new Map<number, number>([[lane, d]]);
  for (let guard = 0; guard < net.lanes.length + 1; guard++) {
    const n = onwards(net, lane, way > 0 ? 1 : 0);
    if (!n) return d;
    if (exits.has(n.lane)) return exits.get(Math.min(...exits.keys()))!; // round a loop
    lane = n.lane;
    way = n.end === 0 ? 1 : -1;
    d += laneLength(net.lanes[lane]);
    exits.set(lane, d);
  }
  return d;
}
