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
 *   0 !BRICKED POSE [part=2793c01-f1.dat] [value=34]   (a value for each joint: [value=34 90])
 *   0 // (comment lines)
 *   1 16 …   (the part's pieces, posed: made again whenever the pose changes)
 *
 * Other programs draw the pieces; BrickEd reads the POSE line, counts the
 * subfile as its part and poses it again from its values (one for each joint). A pose that is one
 * of the library's shapes is that shape's part (see posedPart), not a subfile.
 */

import { newRefId, type DocLine, type ModelFile, type PartRef } from "../document/Document";
import { normaliseName } from "../ldraw/parse";
import type { YExtent } from "./joints";
import { clampValues, posedMechanism, shapeAtValues, type Mechanism } from "./mechanism";
import { formatPose, parsePose, readPose, tidy } from "./poseLine";

export { isPoseFile, readPose, type Pose } from "./poseLine";

/**
 * The part a reference shows `mechanism` at `values` as (each kept within
 * its joint's range): the library's shape when they are one of the shapes'
 * (`shape` set), else a pose subfile is needed (`values` the ones it would have).
 */
export function posedPart(mechanism: Mechanism, values: readonly number[]): { shape: string | null; values: number[] } {
  const v = clampValues(mechanism, values);
  return { shape: shapeAtValues(mechanism, v), values: v };
}

/**
 * A new pose subfile named `name` for `mechanism` at `values` (each kept
 * within its joint's range), with `description` (the part's) as its first line.
 */
export function newPoseFile(
  mechanism: Mechanism,
  name: string,
  values: readonly number[],
  description: string,
  extent?: YExtent,
): ModelFile {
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
      raw(formatPose({ part: mechanism.part, values: clampValues(mechanism, values) })),
    ],
    noFile: null,
  };
  return { ...header, lines: reposed(header, mechanism, values, extent) };
}

/**
 * A pose subfile's lines posed again at `values` (each kept within its
 * joint's range): its lines up to its POSE line kept (that saying the new
 * values), then a note and the pieces made again (whatever followed the POSE
 * line). Its lines as they are if it isn't a pose subfile.
 */
export function reposed(file: ModelFile, mechanism: Mechanism, values: readonly number[], extent?: YExtent): DocLine[] {
  const pose = readPose(file);
  if (!pose) return file.lines.slice();
  const v = clampValues(mechanism, values);
  const out: DocLine[] = [];
  // The header: every line up to the POSE line (it saying the new value); after it, all is generated.
  for (const line of file.lines) {
    if (line.kind === "ref") continue;
    if (!parsePose(line.text)) {
      out.push(line);
      continue;
    }
    out.push({ kind: "raw", text: formatPose({ part: pose.part, values: v }) });
    break;
  }
  out.push(
    { kind: "raw", text: "0 // The pieces below are generated from the POSE line above: made again" },
    { kind: "raw", text: "0 // whenever the pose changes, so any changes made here are lost." },
  );
  mechanism.joints.forEach(({ name, movement }, j) => {
    const unit = movement.unit === "deg" ? "°" : " LDU";
    const what = mechanism.joints.length > 1 ? `${name} at` : "posed at";
    out.push({ kind: "raw", text: `0 // BrickEd: ${what} ${tidy(v[j])}${unit} (from ${tidy(movement.min)} to ${tidy(movement.max)}).` });
  });
  for (const r of posedMechanism(mechanism, v, extent)) {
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
