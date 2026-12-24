// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/** A pose subfile's POSE line (see poseFile.ts), read and written. */

import type { ModelFile } from "../document/Document";

/** What a pose subfile's POSE line says: the part it is (its first shape) and each of its joints' values. */
export interface Pose {
  part: string;
  values: number[];
}

const POSE_LINE = /^\s*0\s+!BRICKED\s+POSE\b(.*)$/i;

/** A POSE line. */
export function formatPose(pose: Pose): string {
  return `0 !BRICKED POSE [part=${pose.part}] [value=${pose.values.map(tidy).join(" ")}]`;
}

/** A POSE line's pose, or null if the text isn't one (or lacks its part or values: one for each joint, space between). */
export function parsePose(text: string): Pose | null {
  const m = POSE_LINE.exec(text);
  if (!m) return null;
  const params = new Map<string, string>();
  for (const p of m[1].matchAll(/\[\s*([^=\]\s]+)\s*=\s*([^\]]*)\]/g)) params.set(p[1].toLowerCase(), p[2].trim());
  const part = params.get("part");
  const values = (params.get("value") ?? "")
    .split(/\s+/)
    .filter((v) => v !== "")
    .map(Number);
  return part && values.length > 0 && values.every(Number.isFinite) ? { part, values } : null;
}

/** A pose subfile's pose (its first POSE line), or null if the file isn't one. */
export function readPose(file: ModelFile): Pose | null {
  for (const line of file.lines) {
    if (line.kind !== "raw" || !/POSE/i.test(line.text)) continue;
    const pose = parsePose(line.text);
    if (pose) return pose;
  }
  return null;
}

/** Whether a file is a pose subfile. */
export function isPoseFile(file: ModelFile): boolean {
  return readPose(file) !== null;
}

/** Rounded as a file writes it (to a millionth), without "-0". */
export function tidy(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}
