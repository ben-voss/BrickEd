// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { _electron as electron, expect, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The native menus: File > Open Example lists the library's models and opens them; Edit > Copy and Paste copy parts;
// Help, and About.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("File > Open Example in the native menu", async () => {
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
    await win.waitForFunction(() => !!document.querySelector(".viewport canvas"));

    // The library's own examples: click the first.
    const name = await app.evaluate(({ Menu }) => {
      const file = Menu.getApplicationMenu()!.items.find((i) => i.label === "File")!.submenu!;
      const examples = file.items.find((i) => i.label === "Open Example")!.submenu!;
      // One submenu per folder, or the models themselves when there is only one folder.
      const library = examples.items.find((i) => i.label === "Library")?.submenu ?? examples;
      const first = library.items[0];
      first.click();
      return first.label;
    });
    expect(name).toMatch(/\.(ldr|mpd)$/);
    await expect(win.getByRole("tablist", { name: "Documents" }).getByRole("tab", { selected: true })).toContainText(name, {
      timeout: 60_000,
    });

    // Edit > Copy and Paste (the native roles) copy parts as LDraw lines.
    await win.waitForFunction(() => !document.querySelector(".overlay"), null, { timeout: 60_000 });
    await win.locator(".tree li.part").first().click();
    await expect(win.locator(".tree li.selected")).toHaveCount(1);
    // The list draws only the rows in sight: count by the header's item count.
    const items = win.locator(".tree .header .muted");
    const rows = parseInt(await items.innerText(), 10);
    // What the page puts on the clipboard for the native copy (a hidden test window can't write the
    // system clipboard itself, so the paste below is given the same text through Electron's clipboard).
    await win.evaluate(() => {
      const w = window as unknown as { copied?: string };
      window.addEventListener("copy", (e) => (w.copied = e.clipboardData?.getData("text/plain")));
    });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.copy());
    await expect.poll(() => win.evaluate(() => (window as unknown as { copied?: string }).copied ?? "")).toMatch(/^1 \S+ .*\n$/);
    const copied = await win.evaluate(() => (window as unknown as { copied: string }).copied);
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), copied);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.paste());
    await expect(items).toHaveText(`${rows + 1} items`);
    // Undo it, so the window closes without asking to save.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("menu", "undo"));
    await expect(items).toHaveText(`${rows} items`);

    // Items with nothing to act on are greyed out, following the window's selection.
    const enabledOf = (ids: string[]) =>
      app.evaluate(({ Menu }, ids) => ids.map((id) => Menu.getApplicationMenu()!.getMenuItemById(id)?.enabled ?? null), ids);
    const bySelection = ["delete", "select-none", "hide-selected", "frame-selection", "submodel-from-selection", "cut", "copy"];
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("select-none")!.click());
    await expect.poll(() => enabledOf(bySelection)).toEqual(bySelection.map(() => false));
    // Undo above left a redo; Select All and Frame Model have the model to act on.
    expect(await enabledOf(["redo", "select-all", "paste", "frame"])).toEqual([true, true, true, true]);
    await win.locator(".tree li.part").first().click();
    await expect.poll(() => enabledOf(bySelection)).toEqual(bySelection.map(() => true));
    // Settings are checkboxes that show whether they're on.
    const fade = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("step-fade")!.type);
    expect(fade).toBe("checkbox");
    // One full-screen item: on a Mac the system adds Enter Full Screen to the View menu, so there is none of ours.
    const fullScreen = await app.evaluate(
      ({ Menu }) =>
        Menu.getApplicationMenu()!
          .items.find((i) => i.label === "View")!
          .submenu!.items.filter((i) => i.role === "togglefullscreen").length,
    );
    expect(fullScreen).toBe(process.platform === "darwin" ? 0 : 1);

    // Help: the menu's items, and About from it (on a Mac, from the app menu), with the app icon drawn.
    const help = await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()!
        .items.find((i) => i.role === "help")!
        .submenu!.items.map((i) => i.label)
        .filter(Boolean),
    );
    expect(help).toEqual(expect.arrayContaining(["BrickEd Help", "Keyboard and Mouse", "LDraw.org"]));
    await app.evaluate(({ Menu }) => {
      const all = Menu.getApplicationMenu()!.items.flatMap((m) => m.submenu?.items ?? []);
      all.find((i) => i.label === "About BrickEd")!.click();
    });
    const about = win.getByRole("dialog", { name: "About BrickEd" });
    await expect(about).toBeVisible();
    await expect(about).toContainText(/Electron\s*\d+/);
    await expect.poll(() => about.locator("img.icon").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    await win.keyboard.press("Escape");
  } finally {
    await app.close();
  }
});
