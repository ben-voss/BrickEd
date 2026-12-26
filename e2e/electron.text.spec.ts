// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { _electron as electron, expect, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Text fields edit as anywhere else: Edit's Cut, Copy, Paste, Undo and Select All act on them, even on the Start
// page (where the document's items are greyed out), and a right-click opens Cut, Copy and Paste.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("text fields cut, copy and paste from the Edit menu and a right-click, on the Start page too", async () => {
  test.skip(!fs.existsSync(path.join(root, "out/main/index.js")), "run npm run build first");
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
    await win.getByTestId("start-page").waitFor();
    const TEXT = ["undo", "redo", "cut", "copy", "paste", "select-all"];
    const enabledOf = (ids: string[]) =>
      app.evaluate(({ Menu }, ids) => ids.map((id) => Menu.getApplicationMenu()!.getMenuItemById(id)?.enabled ?? null), ids);
    const click = (id: string) => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.click(), id);

    // Nothing to act on with no document: greyed out.
    await expect.poll(() => enabledOf(["cut", "copy", "select-all"])).toEqual([false, false, false]);

    // In the Parts panel's search they act on its text: enabled, and so their keys work.
    const search = win.locator(".library input[type=search]");
    await search.fill("brick 2 x 4");
    await search.focus();
    await expect.poll(() => enabledOf(TEXT)).toEqual(TEXT.map(() => true));
    await click("select-all");
    await expect.poll(() => search.evaluate((i: HTMLInputElement) => i.selectionEnd! - i.selectionStart!)).toBe(11);
    // Cut and Paste are Electron's roles, which act on the focused window's page (a hidden test window has no
    // focus, so they're called as the roles call them).
    const edit = (role: "cut" | "paste") =>
      app.evaluate(({ BrowserWindow }, role) => BrowserWindow.getAllWindows()[0].webContents[role](), role);
    await edit("cut");
    await expect(search).toHaveValue("");
    await app.evaluate(({ clipboard }) => clipboard.writeText("plate 1 x 2"));
    await edit("paste");
    await expect(search).toHaveValue("plate 1 x 2");

    // A right-click in it: the text menu, not the panel's. Its items are recorded, not shown (a shown
    // menu holds the main process until it closes).
    await app.evaluate(({ Menu }) => {
      const g = globalThis as unknown as { popped?: string[] };
      Menu.prototype.popup = function (this: Electron.Menu) {
        g.popped = this.items.filter((i) => i.type !== "separator").map((i) => i.role ?? i.label);
      };
    });
    await search.click({ button: "right" });
    await expect
      .poll(() => app.evaluate(() => (globalThis as unknown as { popped?: string[] }).popped ?? null))
      .toEqual(["undo", "redo", "cut", "copy", "paste", "selectall"]);
    await expect(win.locator(".context-menu")).toHaveCount(0);
  } finally {
    await app.close();
    fs.rmSync(data, { recursive: true, force: true });
  }
});
