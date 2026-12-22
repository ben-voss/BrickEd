// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * LSynth's blocks: a bendable part another program (LSynth, through LPub3D
 * or MLCad) made, written into the model as
 *
 *   0 SYNTH BEGIN <TYPE> <colour>
 *   1 … LS02.dat                 constraints: where it goes through (LSynth's own parts)
 *   0 SYNTH SYNTHESIZED BEGIN
 *   1 … <parts>                  what it made: plain parts, as any program draws them
 *   0 SYNTH SYNTHESIZED END
 *   0 SYNTH END
 *
 * (with SYNTH SHOW or SYNTH HIDE perhaps among them). BrickEd shows such a
 * part as it was made and keeps every line as it is, but its constraints
 * are not parts of the model: they aren't drawn, counted or listed. It
 * doesn't make the part again: LSynth does.
 */

import type { ModelFile, PartRef } from "./Document";

const BEGIN = /^0\s+SYNTH\s+BEGIN\b/i;
const DEFINE = /^0\s+SYNTH\s+BEGIN\s+DEFINE\b/i;
const MADE = /^0\s+SYNTH\s+SYNTHESIZED\s+BEGIN\b/i;
const END = /^0\s+SYNTH\s+(END|SYNTHESIZED\s+END)\b/i;

/**
 * The references of a file that are LSynth constraints (between SYNTH BEGIN
 * and what it synthesized, or its end). Found afresh each time (one pass
 * over the lines): edits change a file's lines in place.
 */
export function lsynthConstraints(file: ModelFile): ReadonlySet<PartRef> {
  const out = new Set<PartRef>();
  let inside = false;
  for (const line of file.lines) {
    if (line.kind === "ref") {
      if (inside) out.add(line);
      continue;
    }
    const text = line.text.trim();
    // (A type's definition, in LSynth's own lsynth.mpd, holds no constraints of a model.)
    if (BEGIN.test(text) && !DEFINE.test(text)) inside = true;
    else if (MADE.test(text) || END.test(text)) inside = false;
  }
  return out;
}
