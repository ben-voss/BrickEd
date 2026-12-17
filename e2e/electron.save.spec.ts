// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { _electron as electron, expect, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { testLibraryDir } from "../build/devPaths.ts";

// Launches the built app (npm run build), opens a model the way Finder does, edits it, saves from the
// File menu, and checks that only the edited line changed on disk.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(testLibraryDir, "models/train.ldr");

test("open, edit and save in Electron", async ({}, info) => {
  test.skip(!fs.existsSync(path.join(root, "out/main/index.js")), "run npm run build first");
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bricked-")), "train.ldr");
  const text = fs.readFileSync(source, "utf8");

  // Settings and app data of its own: the default library, and nothing shared with a copy of the app you have open.
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-data-"));
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    BRICKED_HIDDEN: "1",
    BRICKED_SETTINGS: path.join(data, "settings.json"),
    BRICKED_USER_DATA: data,
  };
  delete env.LDRAW_LIBRARY;
  const app = await electron.launch({ args: ["."], cwd: root, env });
  try {
    const win = await app.firstWindow();
    const errors: string[] = [];
    win.on("pageerror", (e) => errors.push(e.message));
    await win.waitForFunction(() => !!document.querySelector(".viewport canvas"));
    // The parts panel draws thumbnails through the app:// protocol too.
    await expect(win.locator(".results .thumb.done").first()).toBeVisible({ timeout: 30_000 });

    await app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].webContents.send("file:opened", f), {
      path: out,
      name: "train.ldr",
      text,
    });
    await expect(win.getByRole("tablist", { name: "Documents" })).toContainText("train.ldr", { timeout: 60_000 });
    await win.waitForFunction(() => !document.querySelector(".overlay"), null, { timeout: 60_000 });

    // Click along the train until a part is selected.
    const b = (await win.locator(".viewport canvas").boundingBox())!;
    for (let i = 0; i < 20 && (await win.locator(".tree li.selected").count()) === 0; i++) {
      await win.mouse.click(b.x + b.width * (0.15 + i * 0.035), b.y + b.height * (0.75 - i * 0.025));
    }
    await expect(win.locator(".tree li.selected")).toHaveCount(1);
    await win.keyboard.press("PageUp");

    const edited = () =>
      app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0];
        return { title: w.getTitle(), edited: w.isDocumentEdited() };
      });
    expect(await edited()).toMatchObject({ edited: true });
    expect((await edited()).title).toContain("Edited");

    // ⌘Y / Ctrl+Y redoes here too, though the menu's Redo is ⇧⌘Z (the renderer takes it).
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("menu", "undo"));
    await expect.poll(async () => (await edited()).edited).toBe(false);
    await win.keyboard.press("ControlOrMeta+y");
    await expect.poll(async () => (await edited()).edited).toBe(true);

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("menu", "save"));
    await expect.poll(async () => (await edited()).edited).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }

  const before = text.split(/\r?\n/);
  const after = fs.readFileSync(out, "utf8").split(/\r?\n/);
  expect(after.length).toBe(before.length);
  const changed = before.filter((line, i) => line !== after[i]);
  info.annotations.push({ type: "changed", description: changed.join(" | ") });
  expect(changed).toHaveLength(1);
});
