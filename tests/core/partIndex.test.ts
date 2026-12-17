// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildPartIndex } from "../../src/main/library/buildPartIndex";
import { testLibraryDir } from "../../build/devPaths.ts";

const LIBRARY = testLibraryDir;
const existing = path.join(LIBRARY, "part-index.json");

// An unpacked library's index (with LDraw's zips, the index is built from them: see libraryService.test.ts).
describe.runIf(fs.existsSync(existing) && !fs.existsSync(path.join(LIBRARY, "complete.zip")))("part index", () => {
  // Indexes written by earlier tools cut the first line with substr(2, pos), pos being a length, so
  // descriptions from LF-only files kept a newline and the start of the next line ("Cone 3x6x6\n0").
  // Fixed here.
  const fixOld = (p: { d: string }) => ({ ...p, d: p.d.split("\n")[0].trim() });

  it("matches the index already in the library", async () => {
    const built = await buildPartIndex(LIBRARY);
    const old = JSON.parse(fs.readFileSync(existing, "utf8")) as Record<string, { d: string; f: string }[]>;
    expect(Object.keys(built).sort()).toEqual(Object.keys(old).sort());
    for (const [cat, list] of Object.entries(old)) {
      const key = (p: object) => JSON.stringify(Object.entries(p).sort());
      expect(new Set(built[cat].map(key))).toEqual(new Set(list.map(fixOld).map(key)));
    }
  }, 60000);
});
