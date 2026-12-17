// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

/**
 * Builds the part index (part-index.json): every part file in the library's
 * parts folders (or its zips, see LibraryService), grouped by category. The format is that of the index files
 * earlier versions of BrickEd wrote, so existing ones stay valid.
 *
 *   { "<category>": [{ d: description, f: file without .dat, iO?, iA?, iT?, iP?, iU?: "t" }] }
 *
 * The category is the description's first word. Leading markers in the
 * description flag the part: ~ obsolete, = alias, | third party, _ physical colour.
 */

export interface PartIndexEntry {
  d: string;
  f: string;
  iO?: "t";
  iA?: "t";
  iT?: "t";
  iP?: "t";
  iU?: "t";
}

export type PartIndex = Record<string, PartIndexEntry[]>;

/** A part file, from the first line of its text (its description). */
export interface FoundPart {
  category: string;
  description: string;
  file: string;
  flags: { iO?: "t"; iA?: "t"; iT?: "t"; iP?: "t"; iU?: "t" };
}

/** `file`'s entry, from its first line ("0 ~Brick 2 x 4 ..."). */
export function partFromHead(file: string, firstLine: string, unofficial: boolean): FoundPart {
  let line = firstLine.slice(2).trim();
  const flags: FoundPart["flags"] = {};
  for (;;) {
    const c = line[0];
    if (c === "~") flags.iO = "t";
    else if (c === "=") flags.iA = "t";
    else if (c === "|") flags.iT = "t";
    else if (c === "_") flags.iP = "t";
    else break;
    line = line.slice(1).trim();
  }
  if (unofficial) flags.iU = "t";
  const space = line.indexOf(" ");
  const category = space >= 0 ? line.slice(0, space).trim() : line;
  const description = space >= 0 ? line.slice(space + 1) : line;
  return { category, description, file, flags };
}

/** The first line of some text. */
export function firstLineOf(text: string): string {
  const end = text.search(/\r|\n/);
  return end >= 0 ? text.slice(0, end) : text;
}

/** The first line of a file, without reading all of it. */
async function firstLine(file: string): Promise<string> {
  const handle = await fsp.open(file, "r");
  try {
    const buf = Buffer.alloc(512);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return firstLineOf(buf.subarray(0, bytesRead).toString("utf8"));
  } finally {
    await handle.close();
  }
}

async function scan(dir: string, unofficial: boolean, out: FoundPart[]) {
  if (!fs.existsSync(dir)) return;
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  // Read in parallel, keep directory order (ties in the sort below keep it).
  const results = await Promise.all(
    entries.filter((e) => e.isFile()).map(async (e) => partFromHead(e.name, await firstLine(path.join(dir, e.name)), unofficial)),
  );
  for (const r of results) out.push(r);
}

/** The part index of an unpacked library folder. */
export async function buildPartIndex(libraryDir: string): Promise<PartIndex> {
  const found: FoundPart[] = [];
  for (const [sub, unofficial] of [
    ["official/parts", false],
    ["parts", false],
    ["unofficial/parts", true],
  ] as const) {
    await scan(path.join(libraryDir, sub), unofficial, found);
  }
  return indexOf(found);
}

/** The part index of these parts: official first, then by category and description. */
export function indexOf(found: FoundPart[]): PartIndex {
  // By category and description; the sort is stable, so official parts stay ahead of unofficial ones.
  found.sort((a, b) => a.category.localeCompare(b.category) || a.description.localeCompare(b.description));

  const index: PartIndex = {};
  for (const p of found) {
    // Descriptions pad numbers with spaces for sorting; show them compactly.
    const d = p.description.trim().replace(/ +/g, " ").replace(/ +x +/g, "x");
    (index[p.category] ??= []).push({ d, f: p.file.replace(/\.dat$/, ""), ...p.flags });
  }
  return index;
}
