// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { _electron as electron, expect, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// On a Mac the page draws the window's title bar: BrickEd's mark and name, the open file's name,
// and Settings, beside the traffic lights (which make way in full screen).

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the title bar names the app and the open file, and holds Settings", async () => {
  test.skip(process.platform !== "darwin", "the window draws its own title bar only on a Mac");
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
    const bar = win.getByTestId("titlebar");
    // The app's name alone on the Start page; the toolbar no longer has it, nor Settings.
    await expect(bar).toHaveText(/^\s*BrickEd\s*$/);
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())).toBe("BrickEd");
    await expect(win.locator(".toolbar .brand")).toHaveCount(0);
    await expect(win.locator(".toolbar").getByRole("button", { name: "Settings", exact: true })).toHaveCount(0);
    // The bar drags the window; its button doesn't.
    expect(await bar.evaluate((e) => getComputedStyle(e).getPropertyValue("app-region"))).toBe("drag");
    expect(await bar.getByRole("button").evaluate((e) => getComputedStyle(e).getPropertyValue("app-region"))).toBe("no-drag");

    // Open an example: a dash and its name; an edit adds Edited.
    const name = await app.evaluate(({ Menu }) => {
      const file = Menu.getApplicationMenu()!.items.find((i) => i.label === "File")!.submenu!;
      const examples = file.items.find((i) => i.label === "Open Example")!.submenu!;
      const library = examples.items.find((i) => i.label === "Library")?.submenu ?? examples;
      const first = library.items[0];
      first.click();
      return first.label;
    });
    await expect(bar.getByTestId("titlebar-file")).toHaveText(name, { timeout: 60_000 });
    await expect(bar).toContainText(`BrickEd — ${name}`);
    await expect(bar).not.toContainText("Edited");
    // The native title (full screen's, and the Window menu's) says the same.
    const native = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle());
    await expect.poll(native).toBe(`BrickEd — ${name}`);
    await win.waitForFunction(() => !document.querySelector(".overlay"), null, { timeout: 60_000 });
    await win.locator(".tree li.part").first().click();
    await win.keyboard.press("Delete");
    await expect(bar).toContainText("Edited");
    await expect.poll(native).toBe(`BrickEd — ${name} — Edited`);

    // Settings, from the bar.
    await bar.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(win.locator("dialog.settings[open]")).toBeVisible();
    await win.keyboard.press("Escape");

    // Full screen hides the traffic lights, and the bar gives up their room.
    const padding = () => bar.evaluate((e) => parseFloat(getComputedStyle(e).paddingLeft));
    expect(await padding()).toBeGreaterThan(60);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("window:full-screen", true));
    await expect.poll(padding).toBeLessThan(20);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("window:full-screen", false));
    await expect.poll(padding).toBeGreaterThan(60);
  } finally {
    await app.close();
    fs.rmSync(data, { recursive: true, force: true });
  }
});
