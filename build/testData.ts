// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebStream } from "node:stream/web";
import { defaultLibraryDir, projectRoot, testLibraryDir, testSettingsFile } from "./devPaths.ts";
import { LIBRARY_ZIPS, REBRICKABLE_ZIP } from "../src/shared/downloads.ts";

/**
 * Data the tests need that isn't in the repository, downloaded the first time they run (Git ignores both):
 * - LDraw's library (complete.zip and ldrawunf.zip) in the project's `library/`, unless
 *   LDRAW_LIBRARY names a library or `library/` has one already;
 * - Rebrickable's data (all_downloads.zip) in `resources/rebrickable/`.
 *
 * Run by the Playwright configs (before their web server starts) and Vitest's global setup, or by
 * hand: `node build/testData.ts`.
 */

/** The Rebrickable download the development builds and tests read. */
export const testRebrickableZip = path.join(projectRoot, "resources", "rebrickable", "all_downloads.zip");

/** Is `dir` a library: LDraw's zips, or its folders unpacked? */
function hasLibrary(dir: string): boolean {
  return ["complete.zip", "parts", "ldraw/parts"].some((f) => fs.existsSync(path.join(dir, f)));
}

/** Downloads `url` to `file`, through a file beside it, so a download cut short leaves nothing behind. */
async function download(url: string, file: string): Promise<void> {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const part = `${file}.download`;
  console.log(`Downloading ${url} for the tests…`);
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`${url}: ${response.status} ${response.statusText}`);
  try {
    await pipeline(Readable.fromWeb(response.body as WebStream), fs.createWriteStream(part));
    const head = Buffer.alloc(2);
    const fd = fs.openSync(part, "r");
    fs.readSync(fd, head, 0, 2, 0);
    fs.closeSync(fd);
    if (head.toString("latin1") !== "PK") throw new Error(`${url} isn't a zip`);
    fs.renameSync(part, file);
  } catch (e) {
    fs.rmSync(part, { force: true });
    throw e;
  }
}

/** LDraw's library in `dir` (the project's `library/`), downloaded if there's none to use. */
export async function ensureLibrary(dir = defaultLibraryDir): Promise<void> {
  if (dir === defaultLibraryDir && (process.env.LDRAW_LIBRARY || hasLibrary(testLibraryDir))) return;
  if (hasLibrary(dir)) return;
  for (const { file, url } of LIBRARY_ZIPS) await download(url, path.join(dir, file));
}

/** Rebrickable's data, downloaded if it isn't there. */
export async function ensureRebrickable(file = testRebrickableZip): Promise<void> {
  if (!fs.existsSync(file)) await download(REBRICKABLE_ZIP[0].url, file);
}

/** Everything the tests need. */
export async function ensureTestData(): Promise<void> {
  await ensureLibrary();
  await ensureRebrickable();
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  // Before the Playwright tests' web server starts: settings of its own, from none (see testSettingsFile).
  if (process.env.BRICKED_SETTINGS === testSettingsFile) fs.rmSync(testSettingsFile, { force: true });
  await ensureTestData();
}
