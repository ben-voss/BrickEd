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
import { formatMeta, formatMm, formatOri, formatPosOri, type PathMeta, type PathPoint } from "./ldcadPath";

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
}

/**
 * Library parts that may be made of links (by description): only these are
 * read for a layout, so a plate with a row of studs isn't taken for a hose.
 */
export const LINK_PART_NAMES = /ribbed hose|string braided|hose flexible|axle flexible/i;

/** The path's length: the run's. */
export const layoutLength = (l: LinkLayout) => l.spacing * l.count;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const pos = (m: Mat): V3 => [m[9], m[10], m[11]];
const column = (m: Mat, i: number): V3 => [m[i], m[3 + i], m[6 + i]];

/** The fewest links a run needs to count as one. */
const MIN_LINKS = 3;

/**
 * How a library part (its references) lies as links, or null if it isn't
 * a run of at least three identical links evenly spaced in a line.
 */
export function analyseLinks(part: string, description: string, refs: readonly Pick<PartRef, "file" | "color" | "m">[]): LinkLayout | null {
  // Group by part, colour and turn (to 4 decimals).
  const groups = new Map<string, Pick<PartRef, "file" | "color" | "m">[]>();
  for (const r of refs) {
    const key = [normaliseName(r.file), r.color, ...r.m.slice(0, 9).map((v) => Math.round(v * 1e4))].join(" ");
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  let best: { run: Pick<PartRef, "file" | "color" | "m">[]; u: V3; spacing: number } | null = null;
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
  const endAt: V3 = tile
    ? [last.m[9] + u[0] * spacing, last.m[10] + u[1] * spacing, last.m[11] + u[2] * spacing]
    : [last.m[9] + (u[0] * spacing) / 2, last.m[10] + (u[1] * spacing) / 2, last.m[11] + (u[2] * spacing) / 2];
  // The frames' X: the link's own X (or Z) square to the run, so the links keep their roll.
  const across = [column(r, 0), column(r, 2), [1, 0, 0] as V3, [0, 1, 0] as V3]
    .map((c) => sub(c, scale(u, dot(c, u))))
    .find((c) => len(c) > 1e-6)!;
  const x = scale(across, 1 / len(across));
  const start = frameMat(startAt, u, x);
  const end = frameMat(endAt, u, x);
  // The link in the frame: its turn relative to the frame's (a tile's stretch taken out: the path stretches it).
  const rot = (m: Mat) => [...m.slice(0, 9), 0, 0, 0];
  const ori = compose(inverse(rot(start)), rot(r));
  if (tile) for (const i of [1, 4, 7]) ori[i] /= stretch;
  const inRun = new Set(run);
  const middle = (dot(startAt, u) + dot(endAt, u)) / 2;
  const caps = refs
    .filter((x) => !inRun.has(x))
    .map((c) => ({
      group: (dot(pos(c.m), u) < middle ? "start" : "end") as "start" | "end",
      part: c.file,
      color: c.color,
      m: c.m.slice(),
    }));
  return {
    part: normaliseName(part),
    description,
    link: first.file,
    color: first.color,
    ori: ori.map((v) => Math.round(v * 1e6) / 1e6 || 0),
    tile,
    spacing,
    count: run.length,
    start,
    end,
    caps,
  };
}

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
