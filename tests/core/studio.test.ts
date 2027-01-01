// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { crc32, readZip, writeZip } from "@core/studio/zip";
import { readStudio, STUDIO_PASSWORD, writeStudio } from "@core/studio/studio";
import { findFile, isEmbeddedPart, refsOf } from "@core/document/Document";
import { parseDocument } from "@core/document/io";
import { exampleModel } from "../../build/devPaths.ts";

/** A real Studio 2.0 file with textured custom parts (from buildinginstructions.js's models, public domain; see README). */
const SAMPLE = exampleModel("studio_texmaps1.io") ?? "";
const hasUnzip = (() => {
  try {
    execFileSync("unzip", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { ignoreBOM: true });
const fixed = (out: Uint8Array) => out.fill(7);
const noLibrary = async () => new Set<string>();

describe("zip", () => {
  it("computes CRC-32", () => {
    expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it("round-trips stored and deflated entries, plain and encrypted", async () => {
    const entries = [
      { name: "a.txt", data: enc.encode("hello") },
      { name: "folder/b.ldr", data: enc.encode("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\r\n".repeat(200)) },
      { name: "é.bin", data: new Uint8Array([0, 1, 2, 255]) },
    ];
    for (const password of [undefined, "secret"]) {
      const zip = await writeZip(entries, { password, random: fixed });
      const back = await readZip(zip, password);
      expect(back.map((e) => e.name)).toEqual(entries.map((e) => e.name));
      back.forEach((e, i) => expect(e.data).toEqual(entries[i].data));
    }
  });

  it("refuses a wrong password and a missing one", async () => {
    const zip = await writeZip([{ name: "a", data: enc.encode("x") }], { password: "right", random: fixed });
    await expect(readZip(zip, "wrong")).rejects.toThrow(/password/i);
    await expect(readZip(zip)).rejects.toThrow(/encrypted/);
    await expect(readZip(enc.encode("not a zip at all, just some text here"))).rejects.toThrow(/Not a ZIP/);
  });

  it.skipIf(!hasUnzip)("writes archives that unzip reads, with the password", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-zip-"));
    const file = path.join(dir, "t.zip");
    const body = "0 Untitled\r\n".repeat(50);
    fs.writeFileSync(file, await writeZip([{ name: "model.ldr", data: enc.encode(body) }], { password: STUDIO_PASSWORD }));
    expect(execFileSync("unzip", ["-p", "-P", STUDIO_PASSWORD, file, "model.ldr"]).toString()).toBe(body);
    fs.rmSync(dir, { recursive: true });
  });
});

describe("Studio .io", () => {
  it.skipIf(!fs.existsSync(SAMPLE))("reads a Studio 2.0 file with its custom parts", async () => {
    const asked: string[][] = [];
    const has = async (names: string[]) => {
      asked.push(names);
      return new Set(names.filter((n) => n !== "s/3005s01.dat")); // pretend the library lacks this one
    };
    const io = await readStudio(new Uint8Array(fs.readFileSync(SAMPLE)), "studio_texmaps1.ldr", has);
    // (Its custom parts' textures come with them: Studio's PE_TEX_INFO lines, drawn as texmaps.)
    expect(io.text).toMatch(/^0 PE_TEX_INFO /m);
    const doc = parseDocument(io.text, "studio_texmaps1.ldr");
    const main = doc.files[0];
    expect(main.name).toBe("studio_texmaps1.ldr");
    expect(refsOf(main)).toHaveLength(18);
    // LDraw colours (model.ldr), not BrickLink's (model2.ldr): the first part is white, 15.
    expect(refsOf(main)[0].color).toBe(15);
    // The 13 custom parts, and the one subpart the "library" lacks; library parts (3005, 4070) not copied.
    expect(io.customParts).toHaveLength(14);
    expect(io.customParts).toContain("s/3005s01.dat");
    expect(findFile(doc, "studio_test_1_1_checker.dat")).toBeDefined();
    expect(findFile(doc, "3005.dat")).toBeUndefined();
    expect(findFile(doc, "stud.dat")).toBeUndefined();
    expect(doc.files.slice(1).every(isEmbeddedPart)).toBe(true);
    // Only subparts below the custom parts were asked about.
    expect(asked.flat()).toContain("s/3005s01.dat");
    expect(asked.flat()).not.toContain("studio_test_1_1_checker.dat");
  });

  it("writes model.ldr, .info and custom parts, and reads them back", async () => {
    const text = [
      "0 FILE car.ldr",
      "0 Car",
      "1 4 0 0 0 1 0 0 0 1 0 0 0 1 wheel.ldr",
      "1 15 0 -24 0 1 0 0 0 1 0 0 0 1 custom.dat",
      "0 FILE wheel.ldr",
      "1 0 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
      "0 FILE custom.dat",
      "0 !LDRAW_ORG Unofficial_Part",
      "3 16 0 0 0 10 0 0 0 0 10",
      "",
    ].join("\r\n");
    const doc = parseDocument(text, "car.ldr");
    const png = new Uint8Array([137, 80, 78, 71]);
    const io = await writeStudio(doc, { totalParts: 2, thumbnail: png, random: fixed });

    const entries = await readZip(io, STUDIO_PASSWORD);
    const byName = new Map(entries.map((e) => [e.name, e.data]));
    expect([...byName.keys()].sort()).toEqual([".info", "CustomParts/custom.dat", "errorPartList.err", "model.ldr", "thumbnail.png"]);
    expect(JSON.parse(dec.decode(byName.get(".info")))).toEqual({ version: "2.0.12_1", total_parts: 2 });
    const model = dec.decode(byName.get("model.ldr"));
    expect(model.startsWith("﻿0 FILE car.ldr\r\n")).toBe(true);
    expect(model).toContain("0 FILE wheel.ldr");
    expect(model).not.toContain("custom.dat\r\n0 !LDRAW_ORG");
    expect(dec.decode(byName.get("CustomParts/custom.dat"))).toMatch(/^0 FILE custom\.dat\r\n0 !LDRAW_ORG/);
    expect(byName.get("thumbnail.png")).toEqual(png);

    const back = await readStudio(io, "car.ldr", noLibrary);
    const again = parseDocument(back.text, "car.ldr");
    expect(again.files.map((f) => f.name)).toEqual(["car.ldr", "wheel.ldr", "custom.dat"]);
    expect(refsOf(again.files[0]).map((r) => [r.color, r.file])).toEqual([
      [4, "wheel.ldr"],
      [15, "custom.dat"],
    ]);
    expect(back.customParts).toEqual(["custom.dat"]);
  });

  it("writes a single-file model without a FILE line, and leaves it untouched on reading", async () => {
    const text = "0 Plain\r\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\r\n";
    const io = await writeStudio(parseDocument(text, "plain.ldr"), { totalParts: 1, random: fixed });
    const back = await readStudio(io, "plain.ldr", noLibrary);
    expect(back.text).toBe(text);
    expect(back.customParts).toEqual([]);
  });

  it("straightens a submodel placed at an angle with its parts turned back inside it, as Studio writes them", async () => {
    const S = 0.707107;
    const text = [
      "0 FILE main.ldr",
      `1 16 0 0 0 1 0 0 0 ${S} -${S} 0 ${S} ${S} panel.ldr`,
      "0 FILE panel.ldr",
      `1 4 0 0 0 1 0 0 0 ${S} ${S} 0 -${S} ${S} 3001.dat`,
      "",
    ].join("\r\n");
    const io = await writeStudio(parseDocument(text, "main.ldr"), { totalParts: 1, random: fixed });
    const back = await readStudio(io, "main.ldr", noLibrary);
    expect(back.straightened).toEqual(["panel.ldr"]);
    const doc = parseDocument(back.text, "main.ldr");
    for (const file of doc.files) expect(refsOf(file)[0].m.slice(0, 9)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it("explains a file without a model", async () => {
    const empty = await writeZip([{ name: "model.ldr", data: new Uint8Array() }], { password: STUDIO_PASSWORD, random: fixed });
    await expect(readStudio(empty, "x.ldr", noLibrary)).rejects.toThrow(/model\.ldr is empty/);
    await expect(readStudio(enc.encode("junk"), "x.io", noLibrary)).rejects.toThrow(/isn't a Studio file/);
  });
});
