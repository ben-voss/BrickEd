// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The kinds of flexible part BrickEd can shape, recognised from a library
 * part's description, and how each is built along its path (see
 * generate.ts): the same pieces the library's own straight part is made of.
 *
 *   Pneumatic tube     "Pneumatic Tube 5L" (NNNNN-f1): a unit tube segment
 *                      (71533k03) stretched along the path, plain ends
 *                      (71533k02) pointing in from each end; "… with End
 *                      Bulges" (-f2): bulged ends (71533k01) pointing out,
 *                      the tube stopping 20 LDU short of each end. Tubing is
 *                      cut to length: n L is n x 20 LDU.
 *   Flex-System hose   "Flex-System Hose 4L (80LDU)": a unit hose segment
 *                      (77) stretched along it between two ends (u9053),
 *                      each 1 LDU long. A fixed length, given in LDU.
 *   Rubber belt        "Rubber Belt Round 15 / 1.6" (a loop D mm across its
 *                      middle, T mm thick; "Square": a square section): a
 *                      looped path round circle points (pulleys), a unit
 *                      cylinder (4-4cyli) or open box (box4o4a) the belt's
 *                      thickness stretched along it. A fixed length, π D mm
 *                      (see belt.ts). Not the formed ones ("(Formed for …)"):
 *                      they are shapes, not parts to bend.
 */

import type { Mat } from "../document/Document";
import { compose } from "../ldraw/matrix";
import { frameMat, type V3 } from "./curve";
import { LDU_PER_MM, formatMm, formatOri, formatPosOri, type PathMeta, type PathPoint } from "./ldcadPath";
import type { QuickShape } from "./shapes";

/** "pneumatic", "flexSystem", "belt", or "links:<link part>" for one made from a part's own links (layout.ts). */
export type FlexFamilyId = string;

/** An end piece: placed `offset` LDU in from its end, pointing in (along the part) or out, taking `extra` LDU of the length. */
interface EndPiece {
  part: string;
  offset: number;
  extra: number;
  outward: boolean;
}

export interface FlexKind {
  family: FlexFamilyId;
  /** The library part this is (the straight one), e.g. "14653-f1.dat". */
  part: string;
  description: string;
  /** Its length along the path, LDU. */
  length: number;
  /** Cut to length (pneumatic tubing): the path's length is free, and the part counted follows it. */
  freeLength: boolean;
  end: EndPiece;
  /** The middle: a unit segment stretched along the path. */
  middle: string;
  /** Length of each stretched copy of the middle, LDU (short enough to follow a bend smoothly). */
  segment: number;
  /** The straight part's run, in its own space: from `from` to `to`. */
  from: V3;
  to: V3;
  /**
   * A pre-curved part (the Flex-System hose "Curved R30"): laid out as this
   * quick shape (shapes.ts) of `radius`, from `from`, leaving it along `out`
   * and bending towards `toward`, rather than straight to `to` (its other end).
   */
  shape?: { name: QuickShape; radius: number; out: V3; toward: V3 };
  /** A loop (a rubber belt): its section, square or round, and its thickness (LDU); else none. */
  loop?: { square: boolean; thickness: number };
}

/** A pneumatic tube is n studs long. */
const STUD = 20;

/** The flexible kind of a library part, from its file name and description, or null. */
export function flexKindOf(part: string, description: string): FlexKind | null {
  const file = part.toLowerCase().endsWith(".dat") ? part : `${part}.dat`;
  const pneumatic = /pneumatic tube\s+(\d+)l\b/i.exec(description);
  if (pneumatic) {
    const length = Number(pneumatic[1]) * STUD;
    const bulged = /end bulges/i.test(description);
    return {
      family: "pneumatic",
      part: file,
      description,
      length,
      freeLength: true,
      end: bulged
        ? { part: "71533k01.dat", offset: 20, extra: 20, outward: true }
        : { part: "71533k02.dat", offset: 0, extra: 0, outward: false },
      middle: "71533k03.dat",
      segment: 4,
      from: [-length / 2, 0, 0],
      to: [length / 2, 0, 0],
    };
  }
  const flexSystem = /flex-system hose\s+\d+l\s*\((\d+)\s*ldu\)/i.exec(description);
  if (flexSystem) {
    const length = Number(flexSystem[1]);
    // Pre-curved ("Curved R30", 76289-f1): the same hose, bent half round on that radius, its ends side by side, both
    // pointing +Z, 2R apart along X (as the library part: its ends at x = ±R, its legs going -Z, the bend between).
    const curved = /curved r(\d+(?:\.\d+)?)/i.exec(description);
    const r = curved ? Number(curved[1]) : 0;
    if (curved && !(r > 0 && Math.PI * r <= length)) return null;
    return {
      family: "flexSystem",
      part: file,
      description,
      length,
      freeLength: false,
      end: { part: "u9053.dat", offset: 0, extra: 1, outward: false },
      middle: "77.dat",
      segment: 4,
      ...(curved
        ? {
            from: [-r, 0, 0] as V3,
            to: [r, 0, 0] as V3,
            shape: { name: "u-turn" as const, radius: r, out: [0, 0, -1] as V3, toward: [1, 0, 0] as V3 },
          }
        : { from: [0, 0, 0] as V3, to: [0, length, 0] as V3 }),
    };
  }
  const belt = /^rubber belt (round|square)\s+(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*$/i.exec(description.trim());
  if (belt) {
    const square = belt[1].toLowerCase() === "square";
    return {
      family: "belt",
      part: file,
      description,
      length: Math.PI * Number(belt[2]) * LDU_PER_MM,
      freeLength: false,
      end: { part: "", offset: 0, extra: 0, outward: false },
      middle: square ? "box4o4a.dat" : "4-4cyli.dat",
      segment: 4,
      from: [0, 0, 0],
      to: [0, 0, 0],
      loop: { square, thickness: Number(belt[3]) * LDU_PER_MM },
    };
  }
  return null;
}

/** Turns a frame half a turn about its X: its Y (and Z) reversed. */
const FLIP: Mat = [1, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0];

/**
 * An end piece's transform, for the end at `point` (a path point's frame,
 * the path running along its -Y): moved `offset` in along the path, and
 * pointing in or out. Its own +Y runs along it, as in the library's parts.
 */
export function endPieceMat(kind: FlexKind, point: Mat, which: "start" | "end"): Mat {
  // The path's direction of travel is the point's -Y.
  const travel: V3 = [-point[1], -point[4], -point[7]];
  const inward = which === "start" ? 1 : -1;
  const d = kind.end.offset * inward;
  const m = point.slice();
  m[9] += travel[0] * d;
  m[10] += travel[1] * d;
  m[11] += travel[2] * d;
  // Pointing in at the start (or out at the end) is along the travel: the frame's -Y.
  const alongTravel = (which === "start") !== kind.end.outward;
  return alongTravel ? compose(m, FLIP) : m;
}

/** The caps of a part whose ends are the frames `start` and `end`. */
export function capsFor(kind: FlexKind, start: Mat, end: Mat): PathMeta[] {
  const cap = (group: "start" | "end", m: Mat): PathMeta => ({
    cmd: "PATH_CAP",
    params: [
      ["group", group],
      ["color", "16"],
      ["posOri", formatPosOri(m)],
      ["part", kind.end.part],
      ["extraLen", formatMm(kind.end.extra)],
    ],
  });
  return [cap("start", endPieceMat(kind, start, "start")), cap("end", endPieceMat(kind, end, "end"))];
}

/**
 * The skin: the middle stretched along the path, a short copy per segment,
 * laid end to end. A belt's (a unit cylinder or box, 1 or 2 across) made
 * its thickness across.
 */
export function skinFor(kind: FlexKind): PathMeta {
  const half = kind.loop ? kind.loop.thickness / 2 : 1;
  const across: Mat = [half, 0, 0, 0, 1, 0, 0, 0, half, 0, 0, 0];
  return {
    cmd: "PATH_SKIN",
    params: [
      ["donCol", "16"],
      // The unit segment runs along its +Y; the path along the frame's -Y.
      ["donOri", formatOri(compose(FLIP, across))],
      ["donPart", kind.middle],
      ["donYSize", formatMm(1)],
      ["donCen", "partCen"],
      ["donCenYOfs", "0"],
      ["donFinScale", "fitDon2Seg"],
      ["donPlace", "refsStat"],
      ["donYAlign", "0"],
      ["donInline", "false"],
      ["segSize", formatMm(kind.segment)],
      ["segSizeTol", "50%"],
      ["segsCnt", "0"],
      ["segsGrp", "0"],
      ["segsMaxMerge", "1"],
      ["segsMrgAng", "0"],
      ["segsEdgeDelKind", "keepFirstLeft"],
    ],
  };
}

/** The part counted for this path: the library part, at its length. */
export function lengthFor(kind: FlexKind): PathMeta {
  return {
    cmd: "PATH_LENGTH",
    params: [
      ["lenTarget", formatMm(kind.length)],
      ["lenMargin", "2%"],
      ["partName", kind.part],
      ["partDescr", kind.description],
    ],
  };
}

/** The content line, with LDCad's defaults. */
export const CONTENT: PathMeta = {
  cmd: "CONTENT",
  params: [
    ["type", "path"],
    ["addFallBack", "default"],
    ["looped", "false"],
    ["displayKind", "mm"],
    ["curveStep", "0"],
    ["displayLenCor", "0"],
  ],
};

/** A point's meta (fresh: no keys of other programs to keep). */
const point = (m: Mat, prev = 25, next = 25): PathPoint => ({
  meta: { cmd: "PATH_POINT", params: [["type", "bezier"]] },
  m,
  prev,
  next,
});

/** The two ends of the straight part, in its own space: frames running from `from` to `to`. */
export function straightPoints(kind: FlexKind): PathPoint[] {
  const d: V3 = [kind.to[0] - kind.from[0], kind.to[1] - kind.from[1], kind.to[2] - kind.from[2]];
  const l = Math.hypot(...d);
  const t: V3 = [d[0] / l, d[1] / l, d[2] / l];
  // Any X across the run: the one the library's straight part has (+Y for one along X, +X otherwise).
  const x: V3 = Math.abs(t[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
  // Handles a third of the length each: a straight run stays evenly paced.
  const h = l / 3;
  return [point(frameMat(kind.from, t, x), h, h), point(frameMat(kind.to, t, x), h, h)];
}
