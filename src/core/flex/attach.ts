// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A flexible part's ends attached to parts: an end put onto a part's stud,
 * nozzle or hole stays on it when that part moves, the path re-routed.
 *
 *   0 !BRICKED PATH_ATTACH [end=start|end] [part=<file>] [at=<posOri>]
 *
 * `at` is the end's frame in the space of the part it is on (a reference in
 * the same file as the flexible part's). Which copy of that part: the one
 * that puts `at` where the end is (its position and the way it goes; its
 * roll is the twist's), so nothing else need be stored, and it survives
 * saving and opening again. An attachment whose part has gone, or moved
 * apart from its end some other way, is simply not followed.
 */

import type { DocLine, Mat, ModelFile, PartRef } from "../document/Document";
import { compose, inverse } from "../ldraw/matrix";
import { normaliseName } from "../ldraw/parse";
import { formatPosOri, matrixParam, readPath, type PathPoint } from "./ldcadPath";

export type PathEnd = "start" | "end";

export interface Attachment {
  end: PathEnd;
  /** The part (file) it is on, normalised. */
  part: string;
  /** The end's frame in that part's space. */
  at: Mat;
}

const ATTACH = /^0\s+!BRICKED\s+PATH_ATTACH\b(.*)$/i;
const PARAM = /\[([^=\]]+)=([^\]]*)\]/g;

/** A file's attachments (its PATH_ATTACH lines). */
export function attachmentsOf(file: ModelFile): Attachment[] {
  const out: Attachment[] = [];
  for (const line of file.lines) {
    if (line.kind !== "raw") continue;
    const m = ATTACH.exec(line.text.trim());
    if (!m) continue;
    const params = new Map([...m[1].matchAll(PARAM)].map((p) => [p[1].trim().toLowerCase(), p[2].trim()]));
    const end = params.get("end")?.toLowerCase();
    const part = params.get("part");
    const at = matrixParam({ cmd: "PATH_ATTACH", params: [["at", params.get("at") ?? ""]] }, "at");
    if ((end === "start" || end === "end") && part && at) out.push({ end, part: normaliseName(part), at });
  }
  return out;
}

/** The file with its attachments replaced by `list`: where the first was, else after the header's BrickEd lines (or CONTENT). */
export function withAttachments(file: ModelFile, list: readonly Attachment[]): ModelFile {
  const isAttach = (l: DocLine) => l.kind === "raw" && ATTACH.test(l.text.trim());
  let at = file.lines.findIndex(isAttach);
  const lines = file.lines.filter((l) => !isAttach(l));
  if (at < 0) {
    // After the last of the header's lines BrickEd adds (FLEX, TWIST, FLEX_FILL), else after CONTENT.
    const after = (re: RegExp) => lines.reduce((k, l, i) => (l.kind === "raw" && re.test(l.text.trim()) ? i : k), -1);
    const own = after(/^0\s+!BRICKED\b/i);
    at = (own >= 0 ? own : after(/^0\s+!(LDCAD\s+)?CONTENT\b/i)) + 1;
  } else at = Math.min(at, lines.length);
  const text = (a: Attachment) => `0 !BRICKED PATH_ATTACH [end=${a.end}] [part=${a.part}] [at=${formatPosOri(a.at)}]`;
  lines.splice(at, 0, ...list.map((a): DocLine => ({ kind: "raw", text: text(a) })));
  return { ...file, lines };
}

/**
 * The file with end `end` attached to `on` (a reference beside the flexible
 * part, which is placed by `flexM`), or detached (null): where the end is
 * now, or at `point` (its frame in the flexible part's space: the
 * connector's, without the roll the path's twist gives it).
 */
export function attach(file: ModelFile, end: PathEnd, flexM: Mat, on: PartRef | null, point?: Mat): ModelFile {
  const rest = attachmentsOf(file).filter((a) => a.end !== end);
  const path = readPath(file);
  const m = point ?? (path && path.points.length ? endPoint(path.points, end).m : null);
  if (!on || !m) return withAttachments(file, rest);
  const at = compose(inverse(on.m), compose(flexM, m)).map(tidy);
  return withAttachments(file, [...rest, { end, part: normaliseName(on.file), at }]);
}

const endPoint = (points: readonly PathPoint[], end: PathEnd) => (end === "start" ? points[0] : points[points.length - 1]);

/** How near an end must be to where its attachment puts it to count as on it (LDU; and as a direction). */
const NEAR = 0.05;

/** Whether two frames have the same position and Y (the way a path goes through them). */
function coincide(a: Mat, b: Mat): boolean {
  const d = Math.hypot(a[9] - b[9], a[10] - b[10], a[11] - b[11]);
  const y = Math.hypot(a[1] - b[1], a[4] - b[4], a[7] - b[7]);
  return d < NEAR && y < NEAR;
}

/**
 * Which of `refs` (the flexible part's file's) each attachment of the path
 * file is on: the copy of its part that puts the end where it is. Ends
 * without an attachment, or whose part isn't there, are left out.
 */
export function attachedRefs(file: ModelFile, flex: PartRef, refs: readonly PartRef[]): Map<PathEnd, { ref: PartRef; at: Mat }> {
  const out = new Map<PathEnd, { ref: PartRef; at: Mat }>();
  const path = readPath(file);
  if (!path || path.points.length < 2) return out;
  for (const a of attachmentsOf(file)) {
    const placed = compose(flex.m, endPoint(path.points, a.end).m);
    const ref = refs.find((r) => r !== flex && normaliseName(r.file) === a.part && coincide(compose(r.m, a.at), placed));
    if (ref) out.set(a.end, { ref, at: a.at });
  }
  return out;
}

/**
 * The path's points with its attached ends where their parts put them,
 * after the references in `moved` (id -> new transform; the flexible part
 * itself perhaps among them) move; null if no attached end moves relative
 * to the flexible part.
 */
export function followed(file: ModelFile, flex: PartRef, refs: readonly PartRef[], moved: ReadonlyMap<number, Mat>): PathPoint[] | null {
  const path = readPath(file);
  if (!path) return null;
  const on = attachedRefs(file, flex, refs);
  const flexM = moved.get(flex.id) ?? flex.m;
  const points = path.points.slice();
  let changed = false;
  for (const [end, { ref, at }] of on) {
    const target = moved.get(ref.id) ?? ref.m;
    const next = compose(inverse(flexM), compose(target, at)).map(tidy);
    const i = end === "start" ? 0 : points.length - 1;
    if (next.every((v, k) => Math.abs(v - points[i].m[k]) < 1e-6)) continue;
    points[i] = { ...points[i], m: next };
    changed = true;
  }
  return changed ? points : null;
}

const tidy = (v: number) => {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
};
