// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { testLibraryDir } from "../build/devPaths.ts";

// Launches the built app (npm run build), opens a model, selects a part, closes the window: the
// selection is kept in view-state.json in the app's data folder, and comes back when the app opens
// the file again.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(testLibraryDir, "models/duck.ldr");

async function launch(data: string): Promise<{ app: ElectronApplication; win: Page }> {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    BRICKED_HIDDEN: "1",
    BRICKED_SETTINGS: path.join(data, "settings.json"),
    BRICKED_USER_DATA: data,
  };
  delete env.LDRAW_LIBRARY;
  const app = await electron.launch({ args: ["."], cwd: root, env });
  const win = await app.firstWindow();
  await win.getByTestId("start-page").waitFor();
  return { app, win };
}

async function open(app: ElectronApplication, win: Page, file: string) {
  await app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].webContents.send("file:opened", f), {
    path: file,
    name: path.basename(file),
    text: fs.readFileSync(file, "utf8"),
  });
  await expect(win.getByRole("tablist", { name: "Documents" })).toContainText(path.basename(file), { timeout: 60_000 });
  await win.waitForFunction(() => !document.querySelector(".overlay"), null, { timeout: 60_000 });
}

test("a document reopens with what was selected, after the window closed", async () => {
  test.skip(!fs.existsSync(path.join(root, "out/main/index.js")), "run npm run build first");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bricked-")), "duck.ldr");
  fs.copyFileSync(source, file);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-data-"));
  const kept = path.join(data, "view-state.json");

  const first = await launch(data);
  try {
    await open(first.app, first.win, file);
    const b = (await first.win.locator(".viewport canvas").filter({ visible: true }).first().boundingBox())!;
    for (let i = 0; i < 20 && (await first.win.locator(".tree li.selected").count()) === 0; i++) {
      await first.win.mouse.click(b.x + b.width * (0.4 + i * 0.01), b.y + b.height * (0.4 + i * 0.01));
    }
    await expect(first.win.locator(".tree li.selected")).toHaveCount(1);
    // Nothing unsaved: the window closes without asking, keeping how the document was left.
    await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await expect.poll(() => fs.existsSync(kept)).toBe(true);
  } finally {
    await first.app.close();
  }
  const entries = JSON.parse(fs.readFileSync(kept, "utf8"));
  expect(entries[0].key).toBe(file);
  expect(entries[0].state.selection.length).toBe(1);

  // The Start page lists it: opened from there, it is as it was left.
  const second = await launch(data);
  try {
    await second.win
      .getByRole("list", { name: "Recent" })
      .getByRole("button", { name: /^duck\.ldr/ })
      .click();
    await expect(second.win.getByRole("tablist", { name: "Documents" }).getByRole("tab")).toHaveText(["duck.ldr"], { timeout: 60_000 });
    await second.win.waitForFunction(() => !document.querySelector(".overlay"), null, { timeout: 60_000 });
    await expect(second.win.locator(".tree li.selected")).toHaveCount(1);
  } finally {
    await second.app.close();
  }
});
