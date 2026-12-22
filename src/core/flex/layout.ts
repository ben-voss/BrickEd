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
import { frameMat, type V3 } from "./curve";
import { CONTENT, type FlexKind } from "./families";
import { regenerate, type GenerateOptions } from "./generate";
import { formatFill, formatMeta, formatMm, formatOri, formatPosOri, num, type PathMeta, type PathPoint } from "./ldcadPath";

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
}

/**
 * Library parts that may be made of links (by description): only these are
 * read for a layout, so a plate with a row of studs isn't taken for a hose.
 */
export const LINK_PART_NAMES = /ribbed hose|string braided|hose flexible|axle flexible|cable flexible/i;

/** The path's length: the run's. */
export const layoutLength = (l: LinkLayout) => Math.round(l.spacing * l.count * 1e6) / 1e6;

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
/** A stretched middle is laid in pieces about this long (LDU), to follow a bend. */
const TILE_STEP = 4;

/**
 * How a library part (its references) lies as links, or null if it isn't
 * made of them: a run of at least three identical links evenly spaced in a
 * line (with, between them, a stretched filler if it has one), or else one
 * long stretched piece (a cable) between its ends.
 */
export function analyseLinks(part: string, description: string, refs: readonly Ref[]): LinkLayout | null {
  return runLayout(part, description, refs) ?? stretchedLayout(part, description, refs);
}

/** A run of identical links evenly spaced in a line, and a filler between them if there is one. */
/**
 * A part's references with its tube put in place of the reference to it:
 * for a part drawn as ends and a subpart that is the run of links (a hose
 * with separate end pieces, as 30527c01: ends 757 and 760, tube 30527). Of
 * its references whose own (in `subRefs`, by normalised name) make a run,
 * the one with the most links; its pieces placed as it places them (colour
 * 16 taking its colour). Null if none of them does (or does with only some
 * of its links: two halves mirrored, as the 8.5L hoses' 751).
 */
export function withTubeExpanded(refs: readonly Ref[], subRefs: ReadonlyMap<string, readonly Ref[]>): Ref[] | null {
  let best: { ref: Ref; inner: readonly Ref[]; count: number } | null = null;
  for (const r of refs) {
    const inner = subRefs.get(normaliseName(r.file));
    const run = inner ? runLayout(r.file, "", inner) : null;
    // All its links in the run: not half of them (751, the 8.5L hoses' tube: two mirrored halves, see the plan's 6.10b).
    const all = run && inner ? inner.filter((x) => normaliseName(x.file) === normaliseName(run.link)).length === run.count : false;
    if (inner && run && all && (!best || run.count > best.count)) best = { ref: r, inner, count: run.count };
  }
  if (!best) return null;
  const { ref, inner } = best;
  const placed = inner.map((x) => ({ file: x.file, color: x.color === 16 ? ref.color : x.color, m: compose(ref.m, x.m) }));
  return refs.flatMap((r) => (r === ref ? placed : [r]));
}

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
  const { run, u, spacing } = best;
  const first = run[0];
  const last = run[run.length - 1];
  const r = first.m;
  // A tile: stretched along the run, one step long, from where it is placed onwards.
  const y = column(r, 1);
  const stretch = len(y);
  const tile = Math.abs(stretch - spacing) < spacing * 0.01 && stretch > 1.01 && dot(y, u) > 0;
  const startAt: V3 = tile ? pos(first.m) : sub(pos(first.m), scale(u, spacing / 2));
  const endAt: V3 = tile ? add(pos(last.m), scale(u, spacing)) : add(pos(last.m), scale(u, spacing / 2));
  const { start, end, inFrame } = frames(startAt, endAt, u, r);
  const ori = inFrame(r, tile ? stretch : 1);

  // A filler: pieces of one other part stretched along the run, within it (not with rigid links that tile).
  const from = dot(startAt, u) - 0.01;
  const to = dot(endAt, u) + 0.01;
  const stretched = tile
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

  const taken = new Set<Ref>([...run, ...fillers]);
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
  };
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
  };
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
/** The skin of a part made of links: one link per step (as many as fit: the length is kept by the curve). */
function skinOf(l: LinkLayout): PathMeta {
  return {
    cmd: "PATH_SKIN",
    params: [
      ["donCol", String(l.color)],
      ["donOri", formatOri(l.ori)],
      ["donPart", l.link],
      ["donYSize", formatMm(1)],
      ["donCen", "partCen"],
      ["donCenYOfs", "0"],
      ["donFinScale", l.tile ? "fitDon2Seg" : "none"],
      ["donPlace", l.tile ? "refsStat" : "refsDyn"],
      ["donYAlign", "0"],
      ["donInline", "false"],
      ["segSize", formatMm(l.spacing)],
      ["segSizeTol", "0%"],
      ["segsCnt", "0"],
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
      raw(formatMeta(skinOf(l))),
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
  const caps: PathMeta[] = l.caps.map((c) => ({
    cmd: "PATH_CAP",
    params: [
      ["group", c.group],
      ["color", String(c.color)],
      ["posOri", formatPosOri(c.m)],
      ["part", c.part],
      ["extraLen", "0"],
    ],
  }));
  return { ...header, lines: regenerate(header, [point(l.start), point(l.end)], caps, options) };
}
