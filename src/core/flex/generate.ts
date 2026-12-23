// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The plain LDraw lines of a flexible part, generated from its path (see
 * ldcadPath.ts): what every LDraw program draws, and what BrickEd draws too.
 *
 *   caps   PATH_CAP: a fixed part at an end (a hose's end piece), placed where
 *          its posOri says (the subfile's own space; it moves with its end).
 *   skins  PATH_SKIN: what the path is filled with, in order from its start:
 *          a skin with segsCnt > 0 takes that many segments of segSize; the
 *          others share what length is left. Each segment gets one copy of
 *          the skin's donor part:
 *            fitDon2Seg  stretched along the path to the segment's length (a
 *                        tube: a unit cylinder per segment, laid along the
 *                        chord, so they join end to end);
 *            none        at its own size (a ribbed hose's rings, a chain's
 *                        links), at the segment's start (refsStat) or its
 *                        middle (refsDyn; deform is drawn so too).
 *          donOri turns the donor so its Y runs along the path (BrickEd's
 *          LINK_TURNS, if there is one, turns each rigid link in turn
 *          instead: a chain's links); donYSize is
 *          its length along Y (a percentage of its own size, given by
 *          `donorSize`, or 1 LDU, as for the library's unit segments).
 *
 * This reads LDCad's skins as its documentation describes them; LDCad
 * itself may lay out a skin it wrote a little differently. Centring a donor
 * by its bounds (donCen absCen and kin) needs its size, given by `donorSize`
 * when known; otherwise the donor's origin is used.
 */

import { newRefId, type DocLine, type Mat, type ModelFile, type PartRef } from "../document/Document";
import { compose, inverse } from "../ldraw/matrix";
import { PathCurve, frameMat, positionOf, type V3 } from "./curve";
import {
  formatMm,
  formatPosOri,
  getParam,
  headerLines,
  matrixParam,
  num,
  numberParam,
  readPath,
  setParam,
  twistRadians,
  unitParam,
  type FlexPath,
  type PathMeta,
  type PathPoint,
} from "./ldcadPath";

export interface GenerateOptions {
  /** A donor part's length along its own Y (LDU), for skins sized or centred by it. */
  donorSize?: (part: string) => { minY: number; maxY: number } | undefined;
  /**
   * How far a donor reaches across its own Y (LDU, in its own space: a unit
   * segment's radius), for stretched copies lengthened to close the gap
   * on the outside of a bend (see generate). Defaults to the provider set
   * with setDonorRadius; unknown, they are laid chord to chord.
   */
  donorRadius?: (part: string) => number | undefined;
  /** Written in the GENERATED line. */
  generator?: string;
}

let defaultDonorRadius: (part: string) => number | undefined = () => undefined;

/** Sets where donors' radii come from when a call doesn't say (the renderer's part bounds, once loaded). */
export function setDonorRadius(radius: (part: string) => number | undefined) {
  defaultDonorRadius = radius;
}

/** One generated copy of a part. */
export interface GeneratedRef {
  color: number;
  m: Mat;
  file: string;
}

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

/** diag(1, k, 1): stretches along Y. */
const stretchY = (k: number): Mat => [1, 0, 0, 0, k, 0, 0, 0, 1, 0, 0, 0];
const translateY = (d: number): Mat => [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, d, 0];

/** A path's curve: its points, its twist (if it has one), looped if its CONTENT line says so. */
export function pathCurve(path: FlexPath): PathCurve {
  const looped = (getParam(path.content, "looped") ?? "").toLowerCase() === "true";
  return new PathCurve(path.points, twistRadians(path), looped);
}

/** The parts of a path: its caps, then its skins' segments, in order along it. */
export function generate(path: FlexPath, options: GenerateOptions = {}): { refs: GeneratedRef[]; length: number } {
  const curve = pathCurve(path);
  const total = curve.length;
  const refs: GeneratedRef[] = [];

  let startExtra = 0;
  let endExtra = 0;
  for (const cap of path.caps) {
    const part = getParam(cap, "part");
    const m = matrixParam(cap, "posOri");
    if (part && m) refs.push({ color: numberParam(cap, "color", 16), m, file: part });
    const extra = unitParam(cap, "extraLen", 0);
    if ((getParam(cap, "group") ?? "").toLowerCase() === "end") endExtra += extra;
    else startExtra += extra;
  }

  interface Laid {
    skin: PathMeta;
    count: number;
    size: number;
  }
  const span = Math.max(0, total - startExtra - endExtra);
  const sizeOf = (skin: PathMeta) => {
    const part = getParam(skin, "donPart") ?? "";
    const b = options.donorSize?.(part);
    const own = b ? b.maxY - b.minY : 1;
    const donY = unitParam(skin, "donYSize", own, own);
    return { own, donY, seg: Math.max(unitParam(skin, "segSize", donY, donY), 1e-3) };
  };
  const fixed = path.skins.filter((s) => numberParam(s, "segsCnt", 0) > 0);
  const open = path.skins.filter((s) => numberParam(s, "segsCnt", 0) <= 0);
  const fixedLength = fixed.reduce((sum, s) => sum + numberParam(s, "segsCnt", 0) * sizeOf(s).seg, 0);
  const share = open.length ? Math.max(0, span - fixedLength) / open.length : 0;
  const laid: Laid[] = path.skins.map((skin) => {
    const { seg } = sizeOf(skin);
    const n = numberParam(skin, "segsCnt", 0);
    if (n > 0) return { skin, count: n, size: seg };
    const count = Math.max(1, Math.round(share / seg));
    return { skin, count: share > 1e-6 ? count : 0, size: share > 1e-6 ? share / count : 0 };
  });

  let s = startExtra;
  /** Where the rigid links went (distance along the path), for the filler. */
  const linkAt: number[] = [];
  for (const { skin, count, size } of laid) {
    const part = getParam(skin, "donPart");
    if (!part) {
      s += count * size;
      continue;
    }
    const color = numberParam(skin, "donCol", 16);
    const donOri = matrixParam(skin, "donOri") ?? IDENTITY;
    // Links turned in turn (a chain): each its turn, in place of donOri.
    const turns = !path.turns || (getParam(skin, "donFinScale") ?? "fitDon2Seg").toLowerCase() === "fitdon2seg" ? null : path.turns;
    const { own, donY } = sizeOf(skin);
    const stretch = (getParam(skin, "donFinScale") ?? "fitDon2Seg").toLowerCase() === "fitdon2seg";
    const place = (getParam(skin, "donPlace") ?? "refsDyn").toLowerCase();
    const bounds = options.donorSize?.(part);
    const cen = (getParam(skin, "donCen") ?? "absCen").toLowerCase();
    // Where the donor's origin sits along its Y, before scaling: its middle for the centred kinds, if known.
    const centreY = bounds && (cen === "abscen" || cen === "absycen") ? (bounds.minY + bounds.maxY) / 2 : 0;
    const yOfs = numberParam(skin, "donCenYOfs", 0);
    // Its radius across the path (its own, times donOri's scale across): how much a stretched copy is lengthened at a bend.
    const own0 = stretch ? (options.donorRadius ?? defaultDonorRadius)(part) : undefined;
    const across = own0 ? own0 * Math.max(Math.hypot(donOri[0], donOri[6]), Math.hypot(donOri[2], donOri[8])) : 0;
    const chordAt = (from: number, to: number): V3 | null => {
      if (from < startExtra - 1e-9 || to > total - endExtra + 1e-9) return null;
      const d = sub3(curve.sample(to).p, curve.sample(from).p);
      const l = Math.hypot(...d);
      return l > 1e-9 ? [d[0] / l, d[1] / l, d[2] / l] : null;
    };
    for (let k = 0; k < count; k++) {
      const a = s + k * size;
      const b = a + size;
      let frame: Mat;
      let yScale: number;
      let lengthened: { before: number; after: number; l: number; t: V3; mid: V3 } | null = null;
      if (stretch) {
        // Laid along the chord, from the segment's start to its end, so the copies join.
        const pa = curve.sample(a);
        const pb = curve.sample(b);
        const chord: V3 = [pb.p[0] - pa.p[0], pb.p[1] - pa.p[1], pb.p[2] - pa.p[2]];
        const l = Math.hypot(...chord);
        const t: V3 = l > 1e-9 ? [chord[0] / l, chord[1] / l, chord[2] / l] : pa.t;
        frame = frameMat(place === "refsstat" ? pa.p : mid(pa.p, pb.p), t, pa.x);
        yScale = (l > 1e-9 ? l : size) / own;
        // Lengthened past each end that meets the next copy at an angle θ, by its radius times tan(θ/2):
        // the straight copies then close the wedge they leave on the outside of the bend.
        if (across > 0 && l > 1e-9) {
          const past = (other: V3 | null) => {
            const c = other ? Math.max(-1, Math.min(1, other[0] * t[0] + other[1] * t[1] + other[2] * t[2])) : 1;
            return across * Math.tan(Math.min(Math.acos(c), MAX_CLOSED) / 2);
          };
          lengthened = { before: past(chordAt(a - size, a)), after: past(chordAt(b, b + size)), l, t, mid: mid(pa.p, pb.p) };
        }
      } else {
        linkAt.push(place === "refsstat" ? a : (a + b) / 2);
        frame = curve.frame(place === "refsstat" ? a : (a + b) / 2);
        yScale = donY / own;
      }
      // Donor space -> centred -> turned (donOri) -> stretched -> offset -> the path's frame.
      const ori = turns ? turns[k % turns.length] : donOri;
      let m = compose(ori, translateY(-centreY));
      m = compose(stretchY(yScale), m);
      m = compose(translateY(yOfs), m);
      m = compose(frame, m);
      if (lengthened) m = compose(lengthenedBy(lengthened), m);
      refs.push({ color, m, file: part });
    }
    s += count * size;
  }
  if (path.fill) refs.push(...filled(curve, path.fill, linkAt, startExtra, total - endExtra));
  return { refs, length: total };
}

/** The most of a bend a stretched copy is lengthened for (radians): sharper, it would stick out more than the gap. */
const MAX_CLOSED = Math.PI / 3;

/**
 * Lengthens what lies along a chord (`l` long, along `t`, its middle at
 * `mid`) by `before` past its start and `after` past its end.
 */
function lengthenedBy(g: { before: number; after: number; l: number; t: V3; mid: V3 }): Mat {
  const k = (g.l + g.before + g.after) / g.l - 1;
  const { t } = g;
  // Stretched along t about the middle (I + k t tᵀ), then moved along t by half the difference.
  const r = [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + k * t[i] * t[j]));
  const shift = (g.after - g.before) / 2;
  const o = [0, 1, 2].map((i) => g.mid[i] - (r[3 * i] * g.mid[0] + r[3 * i + 1] * g.mid[1] + r[3 * i + 2] * g.mid[2]) + t[i] * shift);
  return [...r, ...o];
}

/** Longest piece of filler laid along a bend (LDU): short enough to follow it. */
const FILL_STEP = 4;

/**
 * The filler (see FlexPath.fill) over the stretches of the path from
 * `from` to `to` that the links (at `linkAt`, each linkLen long) leave bare:
 * stretched over each one's chord, as one piece where it is straight, else
 * in pieces of at most FILL_STEP.
 */
function filled(curve: PathCurve, fill: PathMeta, linkAt: readonly number[], from: number, to: number): GeneratedRef[] {
  const part = getParam(fill, "part");
  if (!part) return [];
  const color = numberParam(fill, "color", 16);
  const ori = matrixParam(fill, "ori") ?? IDENTITY;
  const half = numberParam(fill, "linkLen", 0) / 2;
  const gaps: [number, number][] = [];
  let at = from;
  for (const m of [...linkAt].sort((a, b) => a - b)) {
    if (m - half > at + 1e-6) gaps.push([at, m - half]);
    at = Math.max(at, m + half);
  }
  if (to > at + 1e-6) gaps.push([at, to]);
  const out: GeneratedRef[] = [];
  for (const [a, b] of gaps) {
    const pa = curve.sample(a).p;
    const pb = curve.sample(b).p;
    const pm = curve.sample((a + b) / 2).p;
    const straight = Math.hypot(...sub3(mid(pa, pb), pm)) < 0.01;
    const n = straight ? 1 : Math.max(1, Math.ceil((b - a) / FILL_STEP));
    for (let k = 0; k < n; k++) {
      const qa = curve.sample(a + ((b - a) * k) / n);
      const qb = curve.sample(a + ((b - a) * (k + 1)) / n);
      const chord = sub3(qb.p, qa.p);
      const l = Math.hypot(...chord);
      if (l < 1e-9) continue;
      const frame = frameMat(qa.p, [chord[0] / l, chord[1] / l, chord[2] / l], qa.x);
      out.push({ color, m: compose(frame, compose(stretchY(l), ori)), file: part });
    }
  }
  return out;
}

const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

const mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

/**
 * The caps moved with their ends: each start cap by how the first point
 * moved (from `before` to `after`), each end cap by how the last one did,
 * as LDCad keeps a cap and its end together.
 */
export function capsMoved(caps: readonly PathMeta[], before: readonly PathPoint[], after: readonly PathPoint[]): PathMeta[] {
  if (before.length === 0 || after.length === 0) return caps.map((c) => ({ ...c, params: c.params.map(([k, v]) => [k, v]) }));
  const moved = (a: PathPoint, b: PathPoint) => compose(b.m, inverse(a.m));
  const start = moved(before[0], after[0]);
  const end = moved(before[before.length - 1], after[after.length - 1]);
  return caps.map((cap) => {
    const out: PathMeta = { cmd: cap.cmd, params: cap.params.map(([k, v]) => [k, v]) };
    const m = matrixParam(cap, "posOri");
    if (!m) return out;
    const delta = (getParam(cap, "group") ?? "").toLowerCase() === "end" ? end : start;
    setParam(out, "posOri", formatPosOri(compose(delta, m)));
    return out;
  });
}

/**
 * A path subfile's lines with its points replaced and its generated lines
 * made again: the header kept as it was otherwise, then GENERATED, a note,
 * and the parts. The caps go with their ends (capsMoved) unless given.
 */
export function regenerate(
  file: ModelFile,
  points: readonly PathPoint[],
  caps?: readonly PathMeta[],
  options: GenerateOptions = {},
): DocLine[] {
  const old = readPath(file);
  const header = headerLines(file, points, caps ?? (old ? capsMoved(old.caps, old.points, points) : undefined));
  const path = readPath({ ...file, lines: header });
  if (!path) return file.lines.slice();
  const { refs, length } = generate(path, options);
  const generator = options.generator ?? "BrickEd";
  const out: DocLine[] = [
    ...header,
    { kind: "raw", text: `0 !LDCAD GENERATED [generator=${generator}]` },
    { kind: "raw", text: "0 // The plain LDraw content generated from the PATH lines above:" },
    { kind: "raw", text: "0 // made again whenever the path changes, so any changes made here are lost." },
    {
      kind: "raw",
      text: `0 // The path is about ${formatMm(length).replace("mm", " mm")} (${num(length)} LDU) long, in ${refs.length} parts.`,
    },
    { kind: "raw", text: "0 UNOFFICIAL PART" },
    { kind: "raw", text: "0 BFC CERTIFY CCW" },
  ];
  for (const r of refs) {
    const ref: PartRef = { kind: "ref", id: newRefId(), color: r.color, m: r.m, file: r.file, raw: null };
    out.push(ref);
  }
  return out;
}

/** The path points of a file, with the frame of point `i` replaced: moving one end, say. */
export function withPoint(points: readonly PathPoint[], i: number, m: Mat): PathPoint[] {
  return points.map((p, k) => (k === i ? { ...p, m: m.slice() } : p));
}

/** Where a point is (position only), for tests and handles. */
export const pointPosition = (p: PathPoint): V3 => positionOf(p.m);
