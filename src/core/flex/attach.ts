// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A flexible part's points attached to parts: an end put onto a part's stud,
 * nozzle or hole, or a point between (a via point through a hole, a belt's
 * pulley on an axle), stays on it when that part moves, the path re-routed.
 *
 *   0 !BRICKED PATH_ATTACH [end=start|end] [part=<file>] [at=<posOri>]
 *   0 !BRICKED PATH_ATTACH [point=<n>] [part=<file>] [at=<posOri>]
 *
 * `at` is the point's frame in the space of the part it is on (a reference
 * in the same file as the flexible part's); `point` a via point's index
 * (from 0; kept as points are put in and taken out). Which copy of that
 * part: the one that puts `at` where the point is (its position and the way
 * it goes; its roll is the twist's), so nothing else need be stored, and it
 * survives saving and opening again. An attachment whose part has gone, or
 * moved apart from its point some other way, is simply not followed.
 *
 * On a part inside a submodel (the reference is the submodel's), it also
 * says which: `[inner=<file>] [innerAt=<posOri>]`, the reference of the
 * submodel's own file the connector is on and the point's frame in its
 * space, so moving that part inside the submodel moves the point too (see
 * followedInside). Only that one level down.
 *
 * An end on something it slides over (a tube on a nozzle, a bar end's
 * sleeve on a bar) says how far: `[lead=<LDU>]`, the path running straight
 * that far from it before it bends, so it doesn't bend through what it is
 * on (readPath gives it to the end point: CurvePoint.lead).
 */

import type { DocLine, Mat, ModelFile, PartRef } from "../document/Document";
import { compose, inverse } from "../ldraw/matrix";
import { normaliseName } from "../ldraw/parse";
import { formatPosOri, matrixParam, num, readPath, type PathPoint } from "./ldcadPath";

export type PathEnd = "start" | "end";
/** Which point is attached: an end, or a point between by its index. */
export type AttachedPoint = PathEnd | number;

export interface Attachment {
  /** An end's; null for a via point's (see `point`). */
  end: PathEnd | null;
  /** A via point's index; null for an end's. */
  point: number | null;
  /** The part (file) it is on, normalised. */
  part: string;
  /** The point's frame in that part's space. */
  at: Mat;
  /** On a part inside that submodel: the reference of its file it is on (its part, normalised) and the frame in its space. */
  inner?: { part: string; at: Mat };
  /** An end's: how far it runs straight onto what it is on (a tube on a nozzle: Port.reach), LDU; see CurvePoint.lead. */
  lead?: number;
}

/** Which point an attachment is of. */
export const attachedPoint = (a: Attachment): AttachedPoint => a.end ?? a.point!;

/** The index of an attached point among `count`. */
export const pointIndex = (which: AttachedPoint, count: number) => (which === "start" ? 0 : which === "end" ? count - 1 : which);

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
    const point = Number(params.get("point"));
    const part = params.get("part");
    const mat = (key: string) => matrixParam({ cmd: "PATH_ATTACH", params: [["at", params.get(key) ?? ""]] }, "at");
    const at = mat("at");
    const innerPart = params.get("inner");
    const innerAt = mat("innerat");
    const inner = innerPart && innerAt ? { inner: { part: normaliseName(innerPart), at: innerAt } } : {};
    const lead = Number(params.get("lead"));
    const leading = lead > 0 ? { lead } : {};
    if ((end === "start" || end === "end") && part && at)
      out.push({ end, point: null, part: normaliseName(part), at, ...inner, ...leading });
    else if (params.has("point") && Number.isInteger(point) && point >= 0 && part && at)
      out.push({ end: null, point, part: normaliseName(part), at, ...inner });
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
  const text = (a: Attachment) =>
    `0 !BRICKED PATH_ATTACH ${a.end ? `[end=${a.end}]` : `[point=${a.point}]`} [part=${a.part}] [at=${formatPosOri(a.at)}]` +
    (a.inner ? ` [inner=${a.inner.part}] [innerAt=${formatPosOri(a.inner.at)}]` : "") +
    (a.end && a.lead ? ` [lead=${num(a.lead)}]` : "");
  lines.splice(at, 0, ...list.map((a): DocLine => ({ kind: "raw", text: text(a) })));
  return { ...file, lines };
}

/**
 * The file with point `which` (an end, or a via point's index) attached to
 * `on` (a reference beside the flexible part, which is placed by `flexM`),
 * or detached (null): where the point is now, or at `point` (its frame in
 * the flexible part's space: the connector's, without the roll the path's
 * twist gives it). `inner`: on a part inside `on`'s submodel, that part's
 * reference in its file (see Attachment.inner).
 */
export function attach(
  file: ModelFile,
  which: AttachedPoint,
  flexM: Mat,
  on: PartRef | null,
  point?: Mat,
  inner?: Pick<PartRef, "file" | "m"> | null,
  lead = 0,
): ModelFile {
  const rest = attachmentsOf(file).filter((a) => attachedPoint(a) !== which);
  const path = readPath(file);
  const m = point ?? (path && path.points.length ? path.points[pointIndex(which, path.points.length)]?.m : null);
  if (!on || !m) return withAttachments(file, rest);
  const at = compose(inverse(on.m), compose(flexM, m)).map(tidy);
  const end = typeof which === "number" ? null : which;
  const index = typeof which === "number" ? which : null;
  const inside = inner ? { inner: { part: normaliseName(inner.file), at: compose(inverse(inner.m), at).map(tidy) } } : {};
  const leading = end && lead > 0 ? { lead } : {};
  return withAttachments(file, [...rest, { end, point: index, part: normaliseName(on.file), at, ...inside, ...leading }]);
}

/**
 * The file's via point attachments as points are put in (`delta` 1, at
 * `index`) or taken out (-1, the one at `index`: its attachment goes too).
 */
export function shiftedAttachments(file: ModelFile, index: number, delta: 1 | -1): ModelFile {
  const list = attachmentsOf(file);
  if (!list.some((a) => a.point !== null)) return file;
  const out = list
    .filter((a) => !(delta < 0 && a.point === index))
    .map((a) => (a.point !== null && a.point >= index + (delta < 0 ? 1 : 0) ? { ...a, point: a.point + delta } : a));
  return withAttachments(file, out);
}

/** The file without its via points' attachments (its points between the ends replaced: hung, shaped). */
export function withoutViaAttachments(file: ModelFile): ModelFile {
  const list = attachmentsOf(file);
  return list.some((a) => a.point !== null)
    ? withAttachments(
        file,
        list.filter((a) => a.end !== null),
      )
    : file;
}

/** The via points' indices that are attached (a belt's pulleys on axles: they stay put). */
export const attachedVias = (file: ModelFile): Set<number> =>
  new Set(attachmentsOf(file).flatMap((a) => (a.point === null ? [] : [a.point])));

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
export function attachedRefs(
  file: ModelFile,
  flex: Pick<PartRef, "m"> & Partial<PartRef>,
  refs: readonly PartRef[],
): Map<AttachedPoint, { ref: PartRef; at: Mat; attachment: Attachment }> {
  const out = new Map<AttachedPoint, { ref: PartRef; at: Mat; attachment: Attachment }>();
  const path = readPath(file);
  if (!path || path.points.length < 1) return out;
  for (const a of attachmentsOf(file)) {
    const which = attachedPoint(a);
    const p = path.points[pointIndex(which, path.points.length)];
    if (!p) continue;
    const placed = compose(flex.m, p.m);
    const ref = refs.find((r) => r !== flex && normaliseName(r.file) === a.part && coincide(compose(r.m, a.at), placed));
    if (ref) out.set(which, { ref, at: a.at, attachment: a });
  }
  return out;
}

/**
 * The path's points with its attached points where their parts put them,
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
  for (const [which, { ref, at }] of on) {
    const target = moved.get(ref.id) ?? ref.m;
    const next = compose(inverse(flexM), compose(target, at)).map(tidy);
    const i = pointIndex(which, points.length);
    if (next.every((v, k) => Math.abs(v - points[i].m[k]) < 1e-6)) continue;
    points[i] = { ...points[i], m: next };
    changed = true;
  }
  return changed ? points : null;
}

/**
 * A path file (its flexible part `flex` beside `refs`, in one file) whose
 * points are attached to parts inside a submodel (`sub`, normalised),
 * after references of that submodel's own file move (`moved`: id -> new
 * transform, of `subRefs`, its references): its attachments' frames in the
 * submodel's space and its attached points where the moved parts now put
 * them. Null if none of its points is on one of them.
 */
export function followedInside(
  file: ModelFile,
  flex: PartRef,
  refs: readonly PartRef[],
  sub: string,
  subRefs: readonly PartRef[],
  moved: ReadonlyMap<number, Mat>,
): { file: ModelFile; points: PathPoint[] } | null {
  const path = readPath(file);
  if (!path) return null;
  const on = attachedRefs(file, flex, refs);
  const points = path.points.slice();
  const frames = new Map<AttachedPoint, Mat>();
  for (const [which, { ref, attachment: a }] of on) {
    if (normaliseName(ref.file) !== sub || !a.inner) continue;
    // The part inside it the point is on: the moved one of its part putting the point where it is.
    const inner = subRefs.find(
      (r) => moved.has(r.id) && normaliseName(r.file) === a.inner!.part && coincide(compose(r.m, a.inner!.at), a.at),
    );
    if (!inner) continue;
    const at = compose(moved.get(inner.id)!, a.inner.at).map(tidy);
    const i = pointIndex(which, points.length);
    points[i] = { ...points[i], m: compose(inverse(flex.m), compose(ref.m, at)).map(tidy) };
    frames.set(which, at);
  }
  if (frames.size === 0) return null;
  const list = attachmentsOf(file).map((a) => (frames.has(attachedPoint(a)) ? { ...a, at: frames.get(attachedPoint(a))! } : a));
  return { file: withAttachments(file, list), points };
}

const tidy = (v: number) => {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
};
