// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Posed parts in a document: a part whose pieces move (see joints.ts), with
 * them somewhere other than where any of the library's shapes has them, is a
 * pose subfile, referenced by an ordinary type-1 line:
 *
 *   0 FILE 2793c01-pose-1.ldr
 *   0 <the part's description>
 *   0 Name: 2793c01-pose-1.ldr
 *   0 Author: BrickEd
 *   0 !KEYWORDS movable
 *   0 !BRICKED POSE [part=2793c01-f1.dat] [value=34]
 *   0 // (comment lines)
 *   1 16 …   (the part's pieces, posed: made again whenever the pose changes)
 *
 * Other programs draw the pieces; BrickEd reads the POSE line, counts the
 * subfile as its part and poses it again from its value. A pose that is one
 * of the library's shapes is that shape's part (see posedPart), not a subfile.
 */

import { newRefId, type DocLine, type ModelFile, type PartRef } from "../document/Document";
import { normaliseName } from "../ldraw/parse";
import { posed, shapeAt, type Movement, type YExtent } from "./joints";
import { formatPose, parsePose, readPose, tidy } from "./poseLine";

export { isPoseFile, readPose, type Pose } from "./poseLine";

/**
 * The part a reference shows `movement` at `value` as (kept within its
 * range): the library's shape when the value is one of the shapes' (`shape`
 * set), else a pose subfile is needed (`value` the one it would have).
 */
export function posedPart(movement: Movement, value: number): { shape: string | null; value: number } {
  const v = Math.max(movement.min, Math.min(movement.max, value));
  return { shape: shapeAt(movement, v), value: v };
}

/**
 * A new pose subfile named `name` for `movement` at `value` (kept within its
 * range), with `description` (the part's) as its first line.
 */
export function newPoseFile(movement: Movement, name: string, value: number, description: string, extent?: YExtent): ModelFile {
  const raw = (text: string): DocLine => ({ kind: "raw", text });
  const header: ModelFile = {
    name,
    key: normaliseName(name),
    header: `0 FILE ${name}`,
    lines: [
      raw(`0 ${description}`.trimEnd()),
      raw(`0 Name: ${name}`),
      raw("0 Author: BrickEd"),
      raw("0 !KEYWORDS movable"),
      raw(formatPose({ part: movement.shapes[0], value })),
    ],
    noFile: null,
  };
  return { ...header, lines: reposed(header, movement, value, extent) };
}

/**
 * A pose subfile's lines posed again at `value` (kept within the movement's
 * range): its lines up to its POSE line kept (that saying the new value),
 * then a note and the pieces made again (whatever followed the POSE line). Its lines as they are if it isn't a pose subfile.
 */
export function reposed(file: ModelFile, movement: Movement, value: number, extent?: YExtent): DocLine[] {
  const pose = readPose(file);
  if (!pose) return file.lines.slice();
  const v = Math.max(movement.min, Math.min(movement.max, value));
  const out: DocLine[] = [];
  // The header: every line up to the POSE line (it saying the new value); after it, all is generated.
  for (const line of file.lines) {
    if (line.kind === "ref") continue;
    if (!parsePose(line.text)) {
      out.push(line);
      continue;
    }
    out.push({ kind: "raw", text: formatPose({ part: pose.part, value: v }) });
    break;
  }
  const unit = movement.unit === "deg" ? "°" : " LDU";
  out.push(
    { kind: "raw", text: "0 // The pieces below are generated from the POSE line above: made again" },
    { kind: "raw", text: "0 // whenever the pose changes, so any changes made here are lost." },
    { kind: "raw", text: `0 // BrickEd: posed at ${tidy(v)}${unit} (from ${tidy(movement.min)} to ${tidy(movement.max)}).` },
  );
  for (const r of posed(movement, v, extent)) {
    const ref: PartRef = { kind: "ref", id: newRefId(), color: r.color, m: r.m.map(tidy), file: r.file, raw: null };
    out.push(ref);
  }
  return out;
}

/**
 * A name for a new pose subfile: `<base>-pose-<n>.ldr`, the first n whose
 * name isn't in `taken` (normalised names). `base` is a part (a shape's
 * `-f<n>` left off), or the name of a pose subfile to copy.
 */
export function freePoseName(base: string, taken: ReadonlySet<string>): string {
  const stem = base
    .replace(/\.(ldr|dat|mpd)$/i, "")
    .replace(/-pose-\d+$/i, "")
    .replace(/-f\d+$/i, "")
    .toLowerCase();
  for (let n = 1; ; n++) {
    const name = `${stem}-pose-${n}.ldr`;
    if (!taken.has(normaliseName(name))) return name;
  }
}
