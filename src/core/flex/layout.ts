// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Flexible parts read from the library part itself: a part drawn as a run
 * of identical links, evenly spaced in a line (ribbed hoses, braided string,
 * the Hose category's segmented hoses, flexible axles), with whatever else
 * it has at its ends (end pieces, studs). The run becomes the path's skin
 * and the rest its caps, kept exactly where the library part has them, so
 * a straight path is the library part, piece for piece.
 *
 * Links are laid two ways:
 * - rigid (a rib, a braid): one at the middle of each step along the path;
 * - tiles (stretched along the run, each one step long, as a flexible axle's
 *   body): stretched over each step's chord, so they join end to end.
 *
 * The path file says it was made this way with `0 !BRICKED FLEX
 * [family=links:<link part>]`, and its length is the run's (fixed): the
 * automatic curve keeps it.
 */

import type { Mat, ModelFile, PartRef } from "../document/Document";
import { normaliseName } from "../ldraw/parse";
import { compose, inverse } from "../ldraw/matrix";
import { PathCurve, frameMat, type V3 } from "./curve";
import { fitCurve } from "./autoCurve";
import { CONTENT, type FlexKind } from "./families";
import { regenerate, type GenerateOptions } from "./generate";
import { formatFill, formatMeta, formatTurns, formatMm, formatOri, formatPosOri, num, type PathMeta, type PathPoint } from "./ldcadPath";

/** How a library part made of links lies, in its own space. */
export interface LinkLayout {
  /** The library part, e.g. "71944.dat", and its description. */
  part: string;
  description: string;
  /** The link: its part and colour as the library part has them. */
  link: string;
  color: number;
  /** The link's turn (and scale) in a path point's frame; a tile's own stretch along the run taken out. */
  ori: Mat;
  /** Stretched over each step (a tile), or placed whole at each step's middle. */
  tile: boolean;
  /** One step along the run, LDU, and how many links there are. */
  spacing: number;
  count: number;
  /** The path's two ends, as point frames (the path runs along their -Y). */
  start: Mat;
  end: Mat;
  /** Everything else, as placed in the library part: the caps, by the end they are nearer. */
  caps: { group: "start" | "end"; part: string; color: number; m: Mat }[];
  /**
   * A filler between the links (a cable between its bars), or none: a piece
   * one LDU long along its Y, stretched over each bare stretch of the path;
   * `linkLen` is each link's own length along the path.
   */
  fill: { part: string; color: number; ori: Mat; linkLen: number } | null;
  /**
   * The run in two halves, or null: after `count` links, a gap, then the
   * second half's links turned another way (the 8.5L hoses' tube 751: two
   * mirrored halves of ribs, a centre piece between them). Its `centre` is
   * the piece in the gap (placed `at` LDU into it), if there is one.
   */
  split: { ori: Mat; count: number; gap: number; centre: { part: string; color: number; ori: Mat; at: number } | null } | null;
  /** How far the path goes on past the links at each end, to an end section on its line (a split run only; else 0). */
  startExtra: number;
  endExtra: number;
  /**
   * The turns the links take in turn, or null (all as `ori`): a minifig
   * chain's links each a quarter turn from the last (two or four turns,
   * repeating), the first `ori`.
   */
  turns: Mat[] | null;
  /**
   * A part drawn curved (drawnLayout): the path's points between its ends,
   * and its length along them (else it runs straight, its length end to end).
   */
  through?: { points: Mat[]; length: number };
}

/**
 * Library parts that may be made of links (by description): only these are
 * read for a layout, so a plate with a row of studs isn't taken for a hose.
 * Besides the hoses, strings, flexible axles and cables: the minifig chains
 * ("Minifig Chain 17L …", their links turning in turn); electric cables
 * with a plug at each end (9V, 12V/4.5V, NXT: "Electric Cable White with
 * Plugs …", "… NXT Cable Black with RJ12 Style Plugs"), the thick fibre
 * optics cables, Circuit Cubes cables and the hose 23221 ("Hose 3 x 32 x
 * 2.333"), and the wavy cable with bars ("Cable 8L Curved Flexible with
 * Bars", 6955: its middle drawn plainly, see drawnLayout). Not the NXT and EV3 cables named by their length ("… NXT Cable 20
 * cm"), nor the old fibre optics cables: they are drawn curved, as plain
 * shapes; nor a plug on its own ("Electric Plug … with Cable End").
 */
export const LINK_PART_NAMES =
  /ribbed hose|string braided|hose flexible|axle flexible|cable flexible|cable \d+l curved flexible|minifig chain\s+\d+l\b|cable \w+ with (rj12 style )?plugs|fiber optics cable thick|circuit cubes cable|\bhose\s+\d+\s+x\s+\d+\s+x/i;

/** The path's length: from end to end (the run's, and for a split run its end sections' too). */
export const layoutLength = (l: LinkLayout) => Math.round((l.through?.length ?? len(sub(pos(l.end), pos(l.start)))) * 1e6) / 1e6;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const pos = (m: Mat): V3 => [m[9], m[10], m[11]];
const column = (m: Mat, i: number): V3 => [m[i], m[3 + i], m[6 + i]];

/** The fewest links a run needs to count as one. */
const MIN_LINKS = 3;

type Ref = Pick<PartRef, "file" | "color" | "m">;

/** Stretched pieces shorter than this along their Y aren't a cable's middle. */
const MIN_STRETCH = 8;
/** A subpart's stretched piece at least this long (LDU) is a middle (withTubeExpanded), not an end piece's bar. */
const MIN_TUBE = 40;
/** A stretched middle is laid in pieces about this long (LDU), to follow a bend. */
const TILE_STEP = 4;

/**
 * How a library part (its references) lies as links, or null if it isn't
 * made of them: a run of at least three identical links evenly spaced in a
 * line (with, between them, a stretched filler if it has one), or else one
 * long stretched piece (a cable) between its ends.
 */
export function analyseLinks(part: string, description: string, refs: readonly Ref[]): LinkLayout | null {
  return turningLayout(part, description, refs) ?? runLayout(part, description, refs) ?? stretchedLayout(part, description, refs);
}

/** A link's turn, to 4 decimals, as a key. */
const turnKey = (m: Mat) =>
  m
    .slice(0, 9)
    .map((v) => Math.round(v * 1e4) || 0)
    .join(" ");
/** The most turns a run's links take in turn. */
const MAX_TURNS = 4;

/**
 * A run whose links turn in turn (a minifig chain: each a quarter turn from
 * the last), or null: a part's links of one part and colour, evenly spaced
 * in a line, their turns repeating every two to four links (at least once
 * round). Read as a run of links all turned as the first (runLayout), then
 * given their turns.
 */
function turningLayout(part: string, description: string, refs: readonly Ref[]): LinkLayout | null {
  const groups = new Map<string, Ref[]>();
  for (const r of refs) {
    const key = `${normaliseName(r.file)} ${r.color}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  let best: { run: Ref[]; period: number } | null = null;
  for (const group of groups.values()) {
    if (group.length <= MIN_LINKS || (best && group.length <= best.run.length)) continue;
    const even = evenRun(group);
    if (!even) continue;
    const run = group.slice().sort((a, b) => dot(pos(a.m), even.u) - dot(pos(b.m), even.u));
    const keys = run.map((r) => turnKey(r.m));
    if (new Set(keys).size < 2) continue;
    let period = 0;
    for (let p = 2; p <= MAX_TURNS && p < keys.length && !period; p++) if (keys.every((k, i) => k === keys[i % p])) period = p;
    if (period) best = { run, period };
  }
  if (!best) return null;
  const { run, period } = best;
  const first = run[0].m;
  const inRun = new Set<Ref>(run);
  const same = refs.map((r) => (inRun.has(r) ? { ...r, m: [...first.slice(0, 9), ...r.m.slice(9)] } : r));
  const l = runLayout(part, description, same);
  if (!l || l.tile || l.split || l.fill || l.count !== run.length) return null;
  const rot = (m: Mat) => [...m.slice(0, 9), 0, 0, 0];
  const from = inverse(rot(l.start));
  const turns = run.slice(0, period).map((r) => compose(from, rot(r.m)).map((v) => Math.round(v * 1e6) / 1e6 || 0));
  return { ...l, turns };
}

/**
 * A part's references with its tube put in place of the reference to it:
 * for a part drawn as ends and a subpart that is the run of links (a hose
 * with separate end pieces, as 30527c01: ends 757 and 760, tube 30527). Of
 * its references whose own (in `subRefs`, by normalised name) make a run,
 * the one with the most links; its pieces placed as it places them (colour
 * 16 taking its colour); if none, one whose own are a long stretched piece
 * between its ends (a cable's middle: the flexible axle 26's u9012). Null if
 * none of them is either.
 */
export function withTubeExpanded(refs: readonly Ref[], subRefs: ReadonlyMap<string, readonly Ref[]>): Ref[] | null {
  let best: { ref: Ref; inner: readonly Ref[]; count: number } | null = null;
  for (const r of refs) {
    const inner = subRefs.get(normaliseName(r.file));
    const run = inner ? runLayout(r.file, "", inner) : null;
    // All its links in the run (both halves of a split one), not some of them.
    const links = run ? run.count + (run.split?.count ?? 0) : 0;
    const all = run && inner ? inner.filter((x) => normaliseName(x.file) === normaliseName(run.link)).length === links : false;
    if (inner && run && all && (!best || run.count > best.count)) best = { ref: r, inner, count: run.count };
  }
  // Else one whose middle is one long stretched piece (the flexible axle 26's u9012: a cylinder 360 long).
  if (!best)
    for (const r of refs) {
      const inner = subRefs.get(normaliseName(r.file));
      const stretched = inner ? stretchedLayout(r.file, "", inner) : null;
      // (A long one: not an end piece's bar, as 6955k01's.)
      if (inner && stretched && layoutLength(stretched) >= MIN_TUBE) {
        best = { ref: r, inner, count: 1 };
        break;
      }
    }
  if (!best) return null;
  const { ref, inner } = best;
  const placed = inner.map((x) => ({ file: x.file, color: x.color === 16 ? ref.color : x.color, m: compose(ref.m, x.m) }));
  return refs.flatMap((r) => (r === ref ? placed : [r]));
}

/** A run of identical links evenly spaced in a line, and a filler between them if there is one. */
function runLayout(part: string, description: string, refs: readonly Ref[]): LinkLayout | null {
  // Group by part, colour and turn (to 4 decimals).
  const groups = new Map<string, Ref[]>();
  for (const r of refs) {
    const key = [normaliseName(r.file), r.color, ...r.m.slice(0, 9).map((v) => Math.round(v * 1e4))].join(" ");
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  let best: { run: Ref[]; u: V3; spacing: number } | null = null;
  for (const group of groups.values()) {
    if (group.length < MIN_LINKS || (best && group.length <= best.run.length)) continue;
    const run = evenRun(group);
    if (run) best = { run: group.slice().sort((a, b) => dot(pos(a.m), run.u) - dot(pos(b.m), run.u)), ...run };
  }
  if (!best) return null;
  const { u, spacing } = best;
  // A tile: stretched along the run, one step long, from where it is placed onwards.
  const y = column(best.run[0].m, 1);
  const stretch = len(y);
  const tile = Math.abs(stretch - spacing) < spacing * 0.01 && stretch > 1.01 && dot(y, u) > 0;
  const other = tile ? null : otherHalf(groups, best.run, u, spacing);
  // A split run: its halves in order along u.
  const [run, second] = other && dot(pos(other[0].m), u) < dot(pos(best.run[0].m), u) ? [other, best.run] : [best.run, other];
  const first = run[0];
  const last = (second ?? run)[(second ?? run).length - 1];
  const r = first.m;
  const startAt: V3 = tile ? pos(first.m) : sub(pos(first.m), scale(u, spacing / 2));
  const endAt: V3 = tile ? add(pos(last.m), scale(u, spacing)) : add(pos(last.m), scale(u, spacing / 2));

  // Between the halves of a split run: the gap, and the piece on the run's line in it.
  const halves = new Set<Ref>([...run, ...(second ?? [])]);
  const onLine = (x: Ref) => len(sub(sub(pos(x.m), pos(first.m)), scale(u, dot(sub(pos(x.m), pos(first.m)), u)))) < 0.01;
  const gapFrom = dot(pos(run[run.length - 1].m), u) + spacing / 2;
  const gapTo = second ? dot(pos(second[0].m), u) - spacing / 2 : gapFrom;
  const inGap = second ? refs.filter((x) => !halves.has(x) && onLine(x) && dot(pos(x.m), u) > gapFrom && dot(pos(x.m), u) < gapTo) : [];
  const centre = inGap.length === 1 ? inGap[0] : null;
  // A split run's ends go on to the end sections on its line just past its links, if there are.
  const beyond = (at: V3, sign: number) => {
    const d = dot(at, u);
    const near = refs
      .filter((x) => second && !halves.has(x) && x !== centre && onLine(x))
      .map((x) => sign * (dot(pos(x.m), u) - d))
      .filter((e) => e > 0.01 && e <= MAX_EXTRA * spacing);
    return near.length ? Math.min(...near) : 0;
  };
  const startExtra = beyond(startAt, -1);
  const endExtra = beyond(endAt, 1);
  const { start, end, inFrame } = frames(sub(startAt, scale(u, startExtra)), add(endAt, scale(u, endExtra)), u, r);
  const ori = inFrame(r, tile ? stretch : 1);
  const split = second
    ? {
        ori: inFrame(second[0].m, 1),
        count: second.length,
        gap: gapTo - gapFrom,
        centre: centre ? { part: centre.file, color: centre.color, ori: inFrame(centre.m, 1), at: dot(pos(centre.m), u) - gapFrom } : null,
      }
    : null;

  // A filler: pieces of one other part stretched along the run, within it (not with rigid links that tile, nor a split run).
  const from = dot(startAt, u) - 0.01;
  const to = dot(endAt, u) + 0.01;
  const stretched =
    tile || second
      ? []
      : refs.filter((x) => {
          const fy = column(x.m, 1);
          const l = len(fy);
          const a = dot(pos(x.m), u);
          return !run.includes(x) && l > 1.01 && dot(fy, u) > l * 0.999 && a >= from && a + l <= to;
        });
  const fillPart = mostCommon(stretched.map((x) => normaliseName(x.file)));
  const fillers = stretched.filter((x) => normaliseName(x.file) === fillPart);
  const gap = Math.max(0, ...fillers.map((x) => len(column(x.m, 1))));
  const fill = fillers.length
    ? { part: fillers[0].file, color: fillers[0].color, ori: inFrame(fillers[0].m, len(column(fillers[0].m, 1))), linkLen: spacing - gap }
    : null;

  const taken = new Set<Ref>([...halves, ...fillers, ...(centre ? [centre] : [])]);
  return {
    part: normaliseName(part),
    description,
    link: first.file,
    color: first.color,
    ori,
    tile,
    spacing,
    count: run.length,
    start,
    end,
    caps: capsOf(refs, taken, startAt, endAt, u),
    fill,
    split,
    startExtra,
    endExtra,
    turns: null,
  };
}

/** A split run's end sections are at most this many steps past its links. */
const MAX_EXTRA = 4;
/** Nor are its halves more than this many steps apart. */
const MAX_GAP = 4;

/**
 * The other half of a run split in two (see LinkLayout.split), or null:
 * another group of the same link and colour, turned another way, evenly
 * spaced as `run` is on the same line, wholly past one end of it with a gap
 * (of under MAX_GAP steps) between.
 */
function otherHalf(groups: ReadonlyMap<string, Ref[]>, run: readonly Ref[], u: V3, spacing: number): Ref[] | null {
  const name = normaliseName(run[0].file);
  const along = (x: Ref) => dot(pos(x.m), u);
  const lo = Math.min(...run.map(along));
  const hi = Math.max(...run.map(along));
  const o = pos(run[0].m);
  const offLine = (x: Ref) => len(sub(sub(pos(x.m), o), scale(u, dot(sub(pos(x.m), o), u)))) > 0.01;
  let best: Ref[] | null = null;
  for (const group of groups.values()) {
    if (group === run || group.length < MIN_LINKS || normaliseName(group[0].file) !== name || group[0].color !== run[0].color) continue;
    const even = evenRun(group);
    if (!even || Math.abs(Math.abs(dot(even.u, u)) - 1) > 1e-6 || Math.abs(even.spacing - spacing) > spacing * 0.005) continue;
    if (group.some(offLine)) continue;
    const gLo = Math.min(...group.map(along));
    const gHi = Math.max(...group.map(along));
    const gap = gLo > hi ? gLo - hi : lo - gHi;
    if (gap <= spacing * 1.005 || gap > MAX_GAP * spacing) continue;
    if (!best || group.length > best.length) best = group.slice().sort((a, b) => along(a) - along(b));
  }
  return best;
}

/** One long piece stretched along its Y (a cable) between the ends: laid in short stretched pieces. */
function stretchedLayout(part: string, description: string, refs: readonly Ref[]): LinkLayout | null {
  const longest = refs.reduce<Ref | null>((b, x) => (!b || len(column(x.m, 1)) > len(column(b.m, 1)) ? x : b), null);
  const l = longest ? len(column(longest.m, 1)) : 0;
  if (!longest || l < MIN_STRETCH) return null;
  const u = scale(column(longest.m, 1), 1 / l);
  const startAt = pos(longest.m);
  const endAt = add(startAt, column(longest.m, 1));
  const { start, end, inFrame } = frames(startAt, endAt, u, longest.m);
  const count = Math.max(1, Math.round(l / TILE_STEP));
  return {
    part: normaliseName(part),
    description,
    link: longest.file,
    color: longest.color,
    ori: inFrame(longest.m, l),
    tile: true,
    spacing: l / count,
    count,
    start,
    end,
    caps: capsOf(refs, new Set([longest]), startAt, endAt, u),
    fill: null,
    split: null,
    startExtra: 0,
    endExtra: 0,
    turns: null,
  };
}

/** How many of the drawn tube's rings apart the path's points between its ends are (drawnLayout). */
const RINGS_PER_POINT = 4;

/**
 * A part whose middle is drawn plainly, as polygons, between end pieces of
 * its own (6955, the wavy cable with bars: its tube as quads, ring after
 * ring, from one end piece to the other), with a section piece in the
 * library to lay along it (`middle`: 6955k02, one LDU along its Y, stretched
 * over each step as a cable's middle is). The path runs along the drawn
 * tube's centreline (its rings' middles), through every RINGS_PER_POINT-th
 * of them, as long as the curve through them; its end pieces are its caps,
 * where the library part has them. Null if the quads aren't one tube.
 */
export function drawnLayout(
  part: string,
  description: string,
  refs: readonly Ref[],
  quads: readonly (readonly V3[])[],
  middle: string,
): LinkLayout | null {
  const line = centreline(quads);
  if (!line || line.length < 3 || refs.length === 0) return null;
  const at = (i: number): V3 => line[Math.max(0, Math.min(line.length - 1, i))];
  const tangent = (i: number) => {
    const d = sub(at(i + 1), at(i - 1));
    return scale(d, 1 / len(d));
  };
  // Its X carried along (square to the way it goes), from one across the start.
  let x: V3 = sub([0, 1, 0], scale(tangent(0), tangent(0)[1]));
  if (len(x) < 1e-6) x = [1, 0, 0];
  const framesAt: Mat[] = [];
  for (let i = 0; i < line.length; i++) {
    const t = tangent(i);
    const m = frameMat(at(i), t, x);
    x = [m[0], m[3], m[6]];
    framesAt.push(m.map((v) => Math.round(v * 1e4) / 1e4 || 0));
  }
  const last = line.length - 1;
  const between: Mat[] = [];
  const n = Math.max(1, Math.round(last / RINGS_PER_POINT));
  for (let k = 1; k < n; k++) between.push(framesAt[Math.round((last * k) / n)]);
  const start = framesAt[0];
  const end = framesAt[last];
  // Its length along the curve through them (handles chosen freely), so it keeps that shape.
  const ends = (m: Mat): PathPoint => ({ meta: { cmd: "PATH_POINT", params: [["type", "bezier"]] }, m, prev: 0, next: 0 });
  const length = new PathCurve(fitCurve([start, ...between, end].map(ends), null).points).length;
  const count = Math.max(1, Math.round(length / TILE_STEP));
  return {
    part: normaliseName(part),
    description,
    link: middle,
    color: 16,
    // Along the way it goes (a frame's Y is against it).
    ori: [1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0],
    tile: true,
    spacing: length / count,
    count,
    start,
    end,
    caps: refs
      .map((c) => ({
        group: len(sub(pos(c.m), line[0])) <= len(sub(pos(c.m), line[last])) ? ("start" as const) : ("end" as const),
        part: c.file,
        color: c.color,
        m: c.m.slice(),
      }))
      .sort((p, q) => (p.group === q.group ? 0 : p.group === "start" ? -1 : 1)),
    fill: null,
    split: null,
    startExtra: 0,
    endExtra: 0,
    turns: null,
    through: { points: between, length },
  };
}

/**
 * The centreline of a tube drawn as quads, ring after ring (each quad
 * joining two neighbouring rings: its two shorter opposite sides on them):
 * the rings' middles, in order from one end to the other. Null if they
 * don't make one unbranched tube.
 */
export function centreline(quads: readonly (readonly V3[])[]): V3[] | null {
  const key = (v: V3) => v.map((c) => Math.round(c * 1000)).join(",");
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(k, r);
    return r;
  };
  const join = (a: string, b: string) => {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    parent.set(find(a), find(b));
  };
  const points = new Map<string, V3>();
  const along: [string, string][] = [];
  for (const q of quads) {
    if (q.length !== 4) continue;
    const [a, b, c, d] = q;
    for (const v of q) points.set(key(v), v);
    // Its sides on the rings: the shorter pair of opposite sides.
    if (len(sub(a, b)) + len(sub(c, d)) > len(sub(a, d)) + len(sub(b, c))) {
      join(key(a), key(d));
      join(key(b), key(c));
      along.push([key(a), key(b)]);
    } else {
      join(key(a), key(b));
      join(key(c), key(d));
      along.push([key(a), key(d)]);
    }
  }
  const rings = new Map<string, V3[]>();
  for (const [k, v] of points) {
    const r = find(k);
    rings.set(r, [...(rings.get(r) ?? []), v]);
  }
  const next = new Map<string, Set<string>>();
  for (const [a, b] of along) {
    const [ra, rb] = [find(a), find(b)];
    if (ra === rb) continue;
    if (!next.has(ra)) next.set(ra, new Set());
    if (!next.has(rb)) next.set(rb, new Set());
    next.get(ra)!.add(rb);
    next.get(rb)!.add(ra);
  }
  if (next.size < 2 || [...next.values()].some((s) => s.size > 2)) return null;
  const ends = [...next].filter(([, s]) => s.size === 1).map(([r]) => r);
  if (ends.length !== 2) return null;
  const order = [ends[0]];
  while (order.length < next.size) {
    const here = order[order.length - 1];
    const on = [...next.get(here)!].find((r) => r !== order[order.length - 2]);
    if (!on) return null;
    order.push(on);
  }
  const middleOf = (vs: V3[]) => scale(vs.reduce(add, [0, 0, 0] as V3), 1 / vs.length);
  return order.map((r) => middleOf(rings.get(r)!));
}

/**
 * The path's end frames, from `startAt` to `endAt` along `u`, their X from
 * `like`'s own X (or Z) square to the run so its pieces keep their roll; and
 * a piece's turn in those frames (its stretch along Y, if any, taken out).
 */
function frames(startAt: V3, endAt: V3, u: V3, like: Mat) {
  const across = [column(like, 0), column(like, 2), [1, 0, 0] as V3, [0, 1, 0] as V3]
    .map((c) => sub(c, scale(u, dot(c, u))))
    .find((c) => len(c) > 1e-6)!;
  const x = scale(across, 1 / len(across));
  const start = frameMat(startAt, u, x);
  const end = frameMat(endAt, u, x);
  const rot = (m: Mat) => [...m.slice(0, 9), 0, 0, 0];
  const inFrame = (m: Mat, stretch: number): Mat => {
    const o = compose(inverse(rot(start)), rot(m));
    for (const i of [1, 4, 7]) o[i] /= stretch;
    return o.map((v) => Math.round(v * 1e6) / 1e6 || 0);
  };
  return { start, end, inFrame };
}

/** The pieces not `taken`, as caps of the end they are nearer. */
function capsOf(refs: readonly Ref[], taken: ReadonlySet<Ref>, startAt: V3, endAt: V3, u: V3): LinkLayout["caps"] {
  const middle = (dot(startAt, u) + dot(endAt, u)) / 2;
  return refs
    .filter((x) => !taken.has(x))
    .map((c) => ({ group: dot(pos(c.m), u) < middle ? "start" : "end", part: c.file, color: c.color, m: c.m.slice() }));
}

function mostCommon(xs: readonly string[]): string | null {
  const n = new Map<string, number>();
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** The direction and step of a group of links if they are evenly spaced in a line, else null. */
function evenRun(group: readonly Pick<PartRef, "m">[]): { u: V3; spacing: number } | null {
  const ps = group.map((g) => pos(g.m));
  // Ends of the run: the two farthest apart.
  let a = ps[0];
  let b = ps[1];
  for (const p of ps) if (len(sub(p, ps[0])) > len(sub(b, a))) b = p;
  for (const p of ps) if (len(sub(p, b)) > len(sub(a, b))) a = p;
  const span = len(sub(b, a));
  if (span < 1e-6) return null;
  const u = scale(sub(b, a), 1 / span);
  const spacing = span / (ps.length - 1);
  const along = ps.map((p) => dot(sub(p, a), u)).sort((p, q) => p - q);
  for (let i = 0; i < ps.length; i++) {
    const off = sub(sub(ps[i], a), scale(u, dot(sub(ps[i], a), u)));
    if (len(off) > 0.01) return null; // not in a line
  }
  for (let i = 1; i < along.length; i++) if (Math.abs(along[i] - along[i - 1] - spacing) > spacing * 0.005 + 1e-3) return null;
  return { u, spacing };
}

/** The family of a part made of links: by its link part. */
export const linksFamily = (link: string) => `links:${normaliseName(link)}`;

/**
 * The library's other shape of a part (its `-f2`, `-f3`, …: the same part
 * formed another way), as its first shape's layout (`first`, its `-f1`'s),
 * if that is a chain (its links turning in turn) and its end pieces are
 * where the first shape's are: a chain drawn sagging (92338-f2, which
 * analyseLinks can't read: its links aren't in a line) is the same chain
 * between the same ends, made again as BrickEd makes chains. Else null.
 */
export function formedLike(part: string, description: string, refs: readonly Ref[], first: LinkLayout): LinkLayout | null {
  if (!first.turns || first.caps.length === 0) return null;
  const at = (m: Mat) => pos(m);
  const ends = refs.filter((r) => normaliseName(r.file) !== normaliseName(first.link));
  if (ends.length !== first.caps.length) return null;
  const left = first.caps.slice();
  for (const r of ends) {
    const i = left.findIndex((c) => normaliseName(c.part) === normaliseName(r.file) && len(sub(at(c.m), at(r.m))) < 0.01);
    if (i < 0) return null;
    left.splice(i, 1);
  }
  return { ...first, part: normaliseName(part), description };
}

/** The flexible kind of a part made of links (fixed length: its run's). */
export function kindOfLayout(l: LinkLayout): FlexKind {
  return {
    family: linksFamily(l.link),
    part: l.part,
    description: l.description,
    length: layoutLength(l),
    freeLength: false,
    end: { part: l.caps[0]?.part ?? "", offset: 0, extra: 0, outward: false },
    middle: l.link,
    segment: l.spacing,
    from: pos(l.start),
    to: pos(l.end),
  };
}

/** The `!BRICKED FLEX` line naming a path file's family. */
export const familyLine = (family: string) => `0 !BRICKED FLEX [family=${family}]`;
/**
 * The skins of a part made of links: one link per step (as many as fit: the
 * length is kept by the curve). A split run: its first half, a segment the
 * gap's length with its centre piece (if any), and the second half, each so
 * many links.
 */
function skinsOf(l: LinkLayout): PathMeta[] {
  if (!l.split) return [skinOf(l.link, l.color, l.ori, l.tile, l.spacing, 0)];
  const { split } = l;
  const c = split.centre;
  return [
    skinOf(l.link, l.color, l.ori, false, l.spacing, l.count),
    // The centre piece at its place in the gap: at the gap's middle, moved along (the frame's Y is against the travel).
    c
      ? skinOf(c.part, c.color, c.ori, false, split.gap, 1, split.gap / 2 - c.at)
      : {
          cmd: "PATH_SKIN",
          params: [
            ["segSize", formatMm(split.gap)],
            ["segsCnt", "1"],
          ],
        },
    skinOf(l.link, l.color, split.ori, false, l.spacing, split.count),
  ];
}

function skinOf(part: string, color: number, ori: Mat, tile: boolean, spacing: number, count: number, yOfs = 0): PathMeta {
  return {
    cmd: "PATH_SKIN",
    params: [
      ["donCol", String(color)],
      ["donOri", formatOri(ori)],
      ["donPart", part],
      ["donYSize", formatMm(1)],
      ["donCen", "partCen"],
      ["donCenYOfs", num(Math.round(yOfs * 1e6) / 1e6 || 0)],
      ["donFinScale", tile ? "fitDon2Seg" : "none"],
      ["donPlace", tile ? "refsStat" : "refsDyn"],
      ["donYAlign", "0"],
      ["donInline", "false"],
      ["segSize", formatMm(spacing)],
      ["segSizeTol", "0%"],
      ["segsCnt", String(count)],
      ["segsGrp", "0"],
      ["segsMaxMerge", "1"],
      ["segsMrgAng", "0"],
      ["segsEdgeDelKind", "keepFirstLeft"],
    ],
  };
}

/** A new path subfile named `name` for a part made of links, straight, as the library part is. */
export function pathFileFromLayout(l: LinkLayout, name: string, options: GenerateOptions = {}): ModelFile {
  const raw = (text: string) => ({ kind: "raw" as const, text });
  const kind = kindOfLayout(l);
  const length = kind.length;
  const header: ModelFile = {
    name,
    key: normaliseName(name),
    header: `0 FILE ${name}`,
    lines: [
      raw(`0 ${l.description}`),
      raw(`0 Name: ${name}`),
      raw("0 Author: BrickEd"),
      raw("0 !KEYWORDS flexible"),
      raw(familyLine(kind.family)),
      raw(formatMeta(CONTENT)),
      ...(l.turns ? [raw(formatTurns(l.turns))] : []),
      ...skinsOf(l).map((s) => raw(formatMeta(s))),
      ...(l.fill
        ? [
            raw(
              formatFill({
                cmd: "FLEX_FILL",
                params: [
                  ["part", l.fill.part],
                  ["color", String(l.fill.color)],
                  ["ori", formatOri(l.fill.ori)],
                  ["linkLen", num(l.fill.linkLen)],
                ],
              }),
            ),
          ]
        : []),
      raw(
        formatMeta({
          cmd: "PATH_LENGTH",
          params: [
            ["lenTarget", formatMm(length)],
            ["lenMargin", "2%"],
            ["partName", l.part],
            ["partDescr", l.description],
          ],
        }),
      ),
    ],
    noFile: null,
  };
  // Handles a third of the length each: a straight run stays evenly paced.
  const point = (m: Mat): PathPoint => ({
    meta: { cmd: "PATH_POINT", params: [["type", "bezier"]] },
    m,
    prev: length / 3,
    next: length / 3,
  });
  // Drawn curved: through its points, the handles fitted to its length.
  const points = l.through ? fitCurve([l.start, ...l.through.points, l.end].map(point), length).points : [point(l.start), point(l.end)];
  // The way on past the links to the end sections (a split run) is the first cap of that end's.
  const firstOf = (g: "start" | "end") => l.caps.find((c) => c.group === g);
  const extra = (c: LinkLayout["caps"][number]) => (c === firstOf("start") ? l.startExtra : c === firstOf("end") ? l.endExtra : 0);
  const caps: PathMeta[] = l.caps.map((c) => ({
    cmd: "PATH_CAP",
    params: [
      ["group", c.group],
      ["color", String(c.color)],
      ["posOri", formatPosOri(c.m)],
      ["part", c.part],
      ["extraLen", extra(c) ? formatMm(extra(c)) : "0"],
    ],
  }));
  return { ...header, lines: regenerate(header, points, caps, options) };
}
