// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { expect, test } from "@playwright/test";
import { command, openModel } from "./helpers.ts";
import { exampleModel } from "../build/devPaths.ts";

/** A real Studio 2.0 file with textured custom parts (from buildinginstructions.js's models, public domain; see README). */
const SAMPLE = exampleModel("studio_texmaps1.io") ?? "";

const loaded = () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const e = (window as any).brickedStore?.editor;
  return !!e && !e.loading && e.name === "studio_texmaps1.ldr" && !!e.lastSync;
};

/** Studio's published password for .io archives (core/studio/studio.ts). */
const STUDIO_PASSWORD = "soho0909";

/** The files in a .io, read with the system's unzip (an independent check of our ZIP writer). */
function unzipAll(file: string): Map<string, Buffer> {
  const names = execFileSync("unzip", ["-Z1", file]).toString().split(/\r?\n/).filter(Boolean);
  return new Map(names.map((n) => [n, execFileSync("unzip", ["-p", "-P", STUDIO_PASSWORD, file, n])]));
}

test.skip(!fs.existsSync(SAMPLE), "needs buildinginstructions.js's Studio sample");

test("open a Studio .io file, with its custom parts, and export it as .io again", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const chooser = page.waitForEvent("filechooser");
  void command(page, "open");
  await (await chooser).setFiles(SAMPLE);
  await page.waitForFunction(loaded, null, { timeout: 60_000 });

  const opened = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = (window as any).brickedStore;
    const e = s.editor;
    return {
      path: e.path,
      files: e.doc.files.length as number,
      placements: e.sync.placements.length as number,
      missing: e.lastSync.missing as string[],
      drawn: e.exportSource().placements.length as number,
    };
  });
  // An untitled LDraw document: Save asks where, rather than overwriting the .io.
  expect(opened.path).toBeNull();
  // The model and the 13 custom parts (the library has their subparts).
  expect(opened.files).toBe(14);
  expect(opened.placements).toBe(18);
  expect(opened.missing).toEqual([]);
  expect(opened.drawn).toBe(18);
  await expect(page.locator(".notice")).toContainText("13 custom parts are embedded");
  // (Its textures are drawn now: no note that they aren't.)
  await expect(page.locator(".notice")).not.toContainText("textures");

  const download = page.waitForEvent("download");
  await command(page, "export-studio");
  const file = await download;
  expect(file.suggestedFilename()).toBe("studio_texmaps1.io");
  const entries = unzipAll((await file.path())!);
  const names = [...entries.keys()];
  expect(names).toContain("model.ldr");
  expect(names.filter((n) => n.startsWith("CustomParts/"))).toHaveLength(13);
  const info = JSON.parse(entries.get(".info")!.toString("utf8"));
  expect(info.total_parts).toBe(18);
  // The thumbnail is a PNG of the view.
  expect(entries.get("thumbnail.png")!.toString("latin1", 1, 4)).toBe("PNG");
  const model = entries.get("model.ldr")!.toString("utf8");
  expect(model.match(/^1 /gm)).toHaveLength(18);
  expect(model).not.toMatch(/^0 FILE studio_test/m);
  expect(errors).toEqual([]);
});
