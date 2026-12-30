// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { _electron as electron, expect, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Launches the built app (npm run build) and exports a model's instructions as a PDF from the File menu:
// the app prints the HTML to a PDF itself, at the page size chosen.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (color: number, x: number, file: string) => `1 ${color} ${x} 0 0 1 0 0 0 1 0 0 0 1 ${file}`;
const MODEL = [
  "0 A Little Wall",
  at(1, 0, "3001.dat"),
  "0 STEP",
  at(4, 0, "3001.dat").replace(" 0 0 1 0 0 0 1", " -24 0 1 0 0 0 1"),
  "",
].join("\n");

test("export instructions as a PDF in Electron", async () => {
  test.skip(!fs.existsSync(path.join(root, "out/main/index.js")), "run npm run build first");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-"));
  const out = path.join(dir, "wall instructions.pdf");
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
    await win.getByTestId("start-page").waitFor();
    // The save dialog answers with `out`.
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: file })) as typeof dialog.showSaveDialog;
    }, out);
    await app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].webContents.send("file:opened", f), {
      path: path.join(dir, "wall.ldr"),
      name: "wall.ldr",
      text: MODEL,
    });
    await expect(win.getByRole("tablist", { name: "Documents" })).toContainText("wall.ldr", { timeout: 60_000 });
    await win.waitForFunction(() => !document.querySelector(".overlay"), null, { timeout: 60_000 });

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("menu", "export-instructions"));
    const dialog = win.getByRole("dialog", { name: "Export Instructions" });
    // The preview: a cover, the two steps (small: they share a page), and the parts list.
    await expect(dialog.getByTestId("instructions-count")).toHaveText("2 steps on 3 pages", { timeout: 60_000 });
    await dialog.getByRole("radio", { name: "PDF" }).click();
    await expect(dialog).not.toContainText("print dialog");
    await dialog.getByRole("button", { name: "Export…" }).click();
    await expect(dialog).toBeHidden({ timeout: 60_000 });

    const pdf = fs.readFileSync(out);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    // A cover, the two steps (small: they share a page), and the parts list.
    expect(pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g)).toHaveLength(3);
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
