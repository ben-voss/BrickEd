// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Flexible parts as LDCad writes them: a subfile of the model whose header
 * says how the part runs (its path) and what it is made of, followed by the
 * plain LDraw lines generated from that, which every LDraw program can draw:
 *
 *   0 FILE <name>.ldr
 *   0 !LDCAD CONTENT [type=path] …
 *   0 !LDCAD PATH_POINT [type=bezier] [posOri=x y z a b c d e f g h i] [prevCPDist=25] [nextCPDist=25] …
 *   0 !LDCAD PATH_CAP | PATH_ANCHOR | PATH_SKIN | PATH_LENGTH …
 *   0 !LDCAD GENERATED [generator=…]
 *   0 // …                                  (LDCad's comments on the generated lines)
 *   1 16 …                                  (generated: rebuilt whenever the path changes)
 *
 * The layout is LDCad's (its 1.6 files, and the LDraw wiki's Flexible Part
 * Language Extension, an unratified proposal that would drop the !LDCAD
 * prefix: both spellings are read). Parameters are [key=value] pairs; their
 * order and any keys this module doesn't know are kept, so other programs'
 * settings survive a round trip.
 *
 * posOri is an LDraw transform: position, then the 3x3 orientation. The path
 * runs along each point's local -Y (LDraw's "up"), so a point's handles are at
 * P - Y * nextCPDist (ahead) and P + Y * prevCPDist (behind).
 */

import type { DocLine, Mat, ModelFile } from "../document/Document";
import type { CircleGuide } from "./curve";

/** One `[key=value]` parameter, as written. */
export type Param = [key: string, value: string];

/** A meta line of the path header: its command (PATH_POINT, …) and its parameters. */
export interface PathMeta {
  cmd: string;
  params: Param[];
}

/** LDraw units per millimetre (an LDU is 0.4 mm). */
export const LDU_PER_MM = 2.5;

const META = /^0\s+(?:!LDCAD\s+)?!?(CONTENT|PATH_[A-Z_]+|GENERATED)\b(.*)$/i;
const PARAM = /\[([^=\]]+)=([^\]]*)\]/g;

/** The meta line's command and parameters, or null if the line isn't one of the path header's. */
export function parseMeta(line: string): PathMeta | null {
  const m = META.exec(line.trim());
  if (!m) return null;
  // Only the !LDCAD-prefixed form and the wiki's "0 !PATH_…" form: not a plain "0 CONTENT …" comment.
  if (!/^0\s+!/.test(line.trim())) return null;
  const params: Param[] = [];
  for (const p of m[2].matchAll(PARAM)) params.push([p[1].trim(), p[2].trim()]);
  return { cmd: m[1].toUpperCase(), params };
}

/** A meta line as LDCad writes it. */
export function formatMeta(meta: PathMeta): string {
  const params = meta.params.map(([k, v]) => ` [${k}=${v}]`).join("");
  return `0 !LDCAD ${meta.cmd}${params}`;
}

export function getParam(meta: PathMeta, key: string): string | undefined {
  const k = key.toLowerCase();
  return meta.params.find(([p]) => p.toLowerCase() === k)?.[1];
}

/** Sets a parameter, in place if it is there (keeping the order), else at the end. */
export function setParam(meta: PathMeta, key: string, value: string): void {
  const k = key.toLowerCase();
  const p = meta.params.find(([q]) => q.toLowerCase() === k);
  if (p) p[1] = value;
  else meta.params.push([key, value]);
}

export function numberParam(meta: PathMeta, key: string, fallback: number): number {
  const v = getParam(meta, key);
  const n = v === undefined ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function matrixParam(meta: PathMeta, key: string): number[] | null {
  const v = getParam(meta, key)?.split(/\s+/).filter(Boolean).map(Number);
  if (!v || v.some((x) => !Number.isFinite(x))) return null;
  // posOri is position then orientation (12 numbers); donOri the orientation alone (9).
  if (v.length === 12) return [...v.slice(3, 12), ...v.slice(0, 3)];
  if (v.length === 9) return [...v, 0, 0, 0];
  return null;
}

/** A transform (as Mat) as a posOri value: position first. */
export function formatPosOri(m: Mat): string {
  return [m[9], m[10], m[11], ...m.slice(0, 9)].map(num).join(" ");
}

/** The orientation of a transform as a donOri value. */
export function formatOri(m: Mat): string {
  return m.slice(0, 9).map(num).join(" ");
}

/** A number as LDCad's files write them: up to 4 decimals, no trailing zeros, no "-0". */
export function num(n: number): string {
  const r = Math.round(n * 1e4) / 1e4;
  return String(Object.is(r, -0) ? 0 : r);
}

/**
 * A length parameter ("unit": LDU when bare or "ldu", "mm", or a percentage
 * of `whole`), in LDU.
 */
export function unitParam(meta: PathMeta, key: string, fallback: number, whole = 0): number {
  const v = getParam(meta, key)?.trim().toLowerCase();
  if (!v) return fallback;
  const m = /^(-?[\d.]+(?:e-?\d+)?)\s*(mm|ldu|%)?$/.exec(v);
  if (!m) return fallback;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return fallback;
  if (m[2] === "mm") return n * LDU_PER_MM;
  if (m[2] === "%") return (n / 100) * whole;
  return n;
}

/** A length in LDU as a unit value in millimetres (as LDCad's own files write lengths). */
export const formatMm = (ldu: number) => `${num(ldu / LDU_PER_MM)}mm`;

/** One point the path goes through. */
export interface PathPoint {
  meta: PathMeta;
  /** Position and orientation (Mat): the path runs along the local -Y. */
  m: Mat;
  /** Handle lengths behind and ahead (LDU). */
  prev: number;
  next: number;
  /** A circle point's circle (`[type=circle]`: cirR, cirDir), else null. */
  circle?: CircleGuide | null;
  /** An end's straight run onto what it is on (its attachment's `[lead=…]`: see CurvePoint.lead), if any. */
  lead?: number;
}

/**
 * A point's circle, from its `[type=circle] [cirR=…] [cirDir=…]` (LDCad's
 * defaults: radius 25, xyCW), or null if it isn't a circle point.
 */
export function circleParam(meta: PathMeta): CircleGuide | null {
  if ((getParam(meta, "type") ?? "").toLowerCase() !== "circle") return null;
  const dir = (getParam(meta, "cirDir") ?? "xyCW").toLowerCase();
  return {
    r: unitParam(meta, "cirR", 25),
    plane: dir.startsWith("zy") ? "zy" : "xy",
    cw: !dir.endsWith("ccw"),
  };
}

/** A path subfile's header, read. */
export interface FlexPath {
  /** The CONTENT line. */
  content: PathMeta;
  points: PathPoint[];
  caps: PathMeta[];
  anchors: PathMeta[];
  skins: PathMeta[];
  lengths: PathMeta[];
  /** Index in the file's lines of the GENERATED line (where the generated lines start), or -1. */
  generated: number;
  /** The family BrickEd made it for (its `0 !BRICKED FLEX [family=…]` line), or null. */
  family: string | null;
  /**
   * BrickEd's filler (its `0 !BRICKED FLEX_FILL` line), or null: a piece
   * stretched over every stretch of the path its skin's links leave bare
   * (a cable between its bars). Keys: part, color, ori, linkLen (LDU: each
   * link's length along the path).
   */
  fill: PathMeta | null;
  /**
   * BrickEd's twist (its `0 !BRICKED TWIST [deg=…]` line): degrees of roll
   * from the start to the end, spread evenly along the path (see PathCurve);
   * null if there is none (the points' own rolls are kept).
   */
  twist: number | null;
  /**
   * BrickEd's link turns (its `0 !BRICKED LINK_TURNS [ori=…] [ori=…] …`
   * line), or null: the turns a skin's links take in turn, in place of its
   * donOri (a minifig chain's links, each a quarter turn from the last).
   */
  turns: Mat[] | null;
}

const BRICKED_FAMILY = /^0\s+!BRICKED\s+FLEX\b.*\[family=([^\]]*)\]/i;
const BRICKED_FILL = /^0\s+!BRICKED\s+FLEX_FILL\b(.*)$/i;
const BRICKED_TWIST = /^0\s+!BRICKED\s+TWIST\b.*\[deg=([^\]]*)\]/i;
const BRICKED_TURNS = /^0\s+!BRICKED\s+LINK_TURNS\b(.*)$/i;
/** An end's attachment with a lead (attach.ts: read here too, for the points). */
const BRICKED_LEAD = /^0\s+!BRICKED\s+PATH_ATTACH\b.*\[end=(start|end)\].*\[lead=([^\]]*)\]/i;

/** A `0 !BRICKED LINK_TURNS` line for links turned in turn. */
export const formatTurns = (turns: readonly Mat[]) => `0 !BRICKED LINK_TURNS${turns.map((t) => ` [ori=${formatOri(t)}]`).join("")}`;

/** The twist as a path's curve takes it (radians), or undefined if the path has none. */
export const twistRadians = (path: FlexPath): number | undefined => (path.twist === null ? undefined : (path.twist * Math.PI) / 180);

/**
 * A file's lines with its twist line saying `deg` degrees: in place of the
 * one there, else after the family line (or the CONTENT line).
 */
export function withTwist(file: ModelFile, deg: number): ModelFile {
  const text = `0 !BRICKED TWIST [deg=${num(deg)}]`;
  const lines = file.lines.slice();
  const at = lines.findIndex((l) => l.kind === "raw" && /^0\s+!BRICKED\s+TWIST\b/i.test(l.text.trim()));
  if (at >= 0) lines[at] = { kind: "raw", text };
  else {
    const family = lines.findIndex((l) => l.kind === "raw" && BRICKED_FAMILY.test(l.text.trim()));
    const content = lines.findIndex((l) => l.kind === "raw" && parseMeta(l.text)?.cmd === "CONTENT");
    lines.splice((family >= 0 ? family : content) + 1, 0, { kind: "raw", text });
  }
  return { ...file, lines };
}

/** A `0 !BRICKED FLEX_FILL` line for a filler. */
export function formatFill(fill: PathMeta): string {
  return `0 !BRICKED FLEX_FILL${fill.params.map(([k, v]) => ` [${k}=${v}]`).join("")}`;
}

const IDENTITY_MAT = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

/** Whether a file of the document is a flexible part's path: it has a CONTENT line of type path. */
export function isPathFile(file: ModelFile): boolean {
  for (const line of file.lines) {
    if (line.kind !== "raw") continue;
    if (!/CONTENT/i.test(line.text)) continue;
    const meta = parseMeta(line.text);
    if (meta?.cmd === "CONTENT") return (getParam(meta, "type") ?? "").toLowerCase() === "path";
  }
  return false;
}

/** A path subfile's header, or null if the file isn't one. Lines after GENERATED are not read. */
export function readPath(file: ModelFile): FlexPath | null {
  let content: PathMeta | null = null;
  const out: Omit<FlexPath, "content"> = {
    points: [],
    caps: [],
    anchors: [],
    skins: [],
    lengths: [],
    generated: -1,
    family: null,
    fill: null,
    twist: null,
    turns: null,
  };
  const leads: { start?: number; end?: number } = {};
  for (let i = 0; i < file.lines.length; i++) {
    const line = file.lines[i];
    if (line.kind !== "raw") continue;
    const meta = parseMeta(line.text);
    if (!meta) {
      const lead = BRICKED_LEAD.exec(line.text.trim());
      if (lead && Number(lead[2]) > 0) leads[lead[1].toLowerCase() as "start" | "end"] = Number(lead[2]);
      const family = BRICKED_FAMILY.exec(line.text.trim());
      if (family) out.family = family[1].trim();
      const fill = BRICKED_FILL.exec(line.text.trim());
      if (fill) out.fill = { cmd: "FLEX_FILL", params: [...fill[1].matchAll(PARAM)].map((p) => [p[1].trim(), p[2].trim()]) };
      const twist = BRICKED_TWIST.exec(line.text.trim());
      if (twist && Number.isFinite(Number(twist[1]))) out.twist = Number(twist[1]);
      const turns = BRICKED_TURNS.exec(line.text.trim());
      if (turns) {
        const meta: PathMeta = { cmd: "LINK_TURNS", params: [...turns[1].matchAll(PARAM)].map((p) => [p[1].trim(), p[2].trim()]) };
        const oris = meta.params.map((_, k) => matrixParam({ cmd: meta.cmd, params: [meta.params[k]] }, "ori"));
        if (oris.length && oris.every((o) => o)) out.turns = oris as Mat[];
      }
      continue;
    }
    if (meta.cmd === "GENERATED") {
      out.generated = i;
      break;
    }
    if (meta.cmd === "CONTENT") content = meta;
    else if (meta.cmd === "PATH_POINT") {
      out.points.push({
        meta,
        m: matrixParam(meta, "posOri") ?? IDENTITY_MAT.slice(),
        prev: numberParam(meta, "prevCPDist", 25),
        next: numberParam(meta, "nextCPDist", 25),
        circle: circleParam(meta),
      });
    } else if (meta.cmd === "PATH_CAP") out.caps.push(meta);
    else if (meta.cmd === "PATH_ANCHOR") out.anchors.push(meta);
    else if (meta.cmd === "PATH_SKIN") out.skins.push(meta);
    else if (meta.cmd === "PATH_LENGTH") out.lengths.push(meta);
  }
  if (!content || (getParam(content, "type") ?? "").toLowerCase() !== "path") return null;
  const n = out.points.length;
  if (n && leads.start) out.points[0] = { ...out.points[0], lead: leads.start };
  if (n > 1 && leads.end) out.points[n - 1] = { ...out.points[n - 1], lead: leads.end };
  return { content, ...out };
}

/** A point's meta line brought up to date with its matrix and handle lengths. */
export function pointMeta(p: PathPoint): PathMeta {
  const meta: PathMeta = { cmd: "PATH_POINT", params: p.meta.params.map(([k, v]) => [k, v]) };
  if (!getParam(meta, "type")) setParam(meta, "type", "bezier");
  setParam(meta, "posOri", formatPosOri(p.m));
  setParam(meta, "prevCPDist", num(p.prev));
  setParam(meta, "nextCPDist", num(p.next));
  return meta;
}

/**
 * The header lines of a path subfile with its points (and caps) replaced:
 * every line before GENERATED, in order, with the PATH_POINT lines replaced
 * by `points` where the first of them was, and the PATH_CAP lines by `caps`
 * likewise. Other lines (name, author, skins, lengths, other programs'
 * metas) are kept as they are.
 */
export function headerLines(file: ModelFile, points: readonly PathPoint[], caps?: readonly PathMeta[]): DocLine[] {
  const out: DocLine[] = [];
  let pointsAt = -1;
  let capsAt = -1;
  for (const line of file.lines) {
    if (line.kind === "raw") {
      const meta = parseMeta(line.text);
      if (meta?.cmd === "GENERATED") break;
      if (meta?.cmd === "PATH_POINT") {
        if (pointsAt < 0) pointsAt = out.length;
        continue;
      }
      if (caps && meta?.cmd === "PATH_CAP") {
        if (capsAt < 0) capsAt = out.length;
        continue;
      }
    }
    out.push(line);
  }
  const lines = (metas: readonly PathMeta[]): DocLine[] => metas.map((m) => ({ kind: "raw", text: formatMeta(m) }));
  // Where there were none: the points after the CONTENT line, the caps after the points.
  if (pointsAt < 0) pointsAt = out.findIndex((l) => l.kind === "raw" && parseMeta(l.text)?.cmd === "CONTENT") + 1;
  const inserts: [at: number, order: number, lines: DocLine[]][] = [[pointsAt, 0, lines(points.map(pointMeta))]];
  if (caps) inserts.push([capsAt >= 0 ? capsAt : pointsAt, 1, lines(caps)]);
  // From the last position back, so earlier positions stay valid; at the same position the points go first.
  inserts.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  for (const [at, , ls] of inserts) out.splice(at, 0, ...ls);
  return out;
}
