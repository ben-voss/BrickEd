// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDocument, writeDocument, formatRef } from "@core/document/io";
import { refsOf } from "@core/document/Document";
import { modelDirs, testLibraryDir } from "../../build/devPaths.ts";

const MODEL_DIRS = [path.join(testLibraryDir, "models"), ...modelDirs];
const models = MODEL_DIRS.filter((d) => fs.existsSync(d)).flatMap((d) =>
  fs
    .readdirSync(d)
    .filter((f) => /\.(ldr|mpd)$/i.test(f))
    .map((f) => path.join(d, f)),
);

describe("parse and write", () => {
  it("finds example models", () => expect(models.length).toBeGreaterThan(3));

  it.each(models.map((m) => [path.basename(m), m]))("%s round-trips byte for byte", (_name, file) => {
    const text = fs.readFileSync(file, "utf8");
    const doc = parseDocument(text, path.basename(file));
    expect(writeDocument(doc)).toBe(text);
  });

  it.each(models.map((m) => [path.basename(m), m]))("%s keeps its structure when every reference is rewritten", (_name, file) => {
    const text = fs.readFileSync(file, "utf8");
    const doc = parseDocument(text, path.basename(file));
    for (const f of doc.files) for (const r of refsOf(f)) r.raw = null;
    const again = parseDocument(writeDocument(doc), path.basename(file));
    expect(again.files.map((f) => f.key)).toEqual(doc.files.map((f) => f.key));
    for (let i = 0; i < doc.files.length; i++) {
      const a = refsOf(doc.files[i]);
      const b = refsOf(again.files[i]);
      expect(b.length).toBe(a.length);
      a.forEach((r, j) => {
        expect(b[j].file).toBe(r.file);
        expect(b[j].color).toBe(r.color);
        b[j].m.forEach((v, k) => expect(v).toBeCloseTo(r.m[k], 5));
      });
    }
  });

  it("parses MPD files, NOFILE and file names with spaces", () => {
    const text =
      "0 FILE main model.ldr\r\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 sub part.ldr\r\n0 NOFILE\r\n0 FILE sub part.ldr\r\n1 4 10 -24 0 1 0 0 0 1 0 0 0 1 3001.dat\r\n0 NOFILE\r\n";
    const doc = parseDocument(text, "x.mpd");
    expect(doc.files.map((f) => f.name)).toEqual(["main model.ldr", "sub part.ldr"]);
    expect(refsOf(doc.files[0])[0].file).toBe("sub part.ldr");
    expect(writeDocument(doc)).toBe(text);
  });

  it("formats edited references compactly", () => {
    const doc = parseDocument("1 4 10.000 -24 0 1 0 0 0 1 0 0 0 1 3001.dat\n", "a.ldr");
    const r = refsOf(doc.files[0])[0];
    r.m[9] = 30.0000001;
    r.m[1] = -0;
    expect(formatRef(r)).toBe("1 4 30 -24 0 1 0 0 0 1 0 0 0 1 3001.dat");
  });

  it("keeps hex direct colours", () => {
    const doc = parseDocument("1 0x2FF0000 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n", "a.ldr");
    const r = refsOf(doc.files[0])[0];
    expect(r.color).toBe(0x2ff0000);
    r.raw = null;
    expect(formatRef(r)).toBe("1 0x2FF0000 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat");
  });
});
