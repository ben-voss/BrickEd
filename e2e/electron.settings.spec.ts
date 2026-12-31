// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { _electron as electron, expect, test } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { testLibraryDir } from "../build/devPaths.ts";

// Changing the library from Settings in the built app (npm run build), with a
// settings file of its own so the real one is never touched.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shared = testLibraryDir;

test("Settings > Library switches the library, saves it, and redraws the open model", async () => {
  test.skip(!fs.existsSync(path.join(root, "out/main/index.js")), "run npm run build first");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-settings-"));
  const settingsFile = path.join(tmp, "settings.json");
  // A second library: the shared one's parts, without its example models.
  const other = path.join(tmp, "other-library");
  fs.mkdirSync(other);
  for (const entry of ["complete.zip", "ldrawunf.zip", "official", "unofficial", "parts", "p", "LDConfig.ldr"]) {
    if (fs.existsSync(path.join(shared, entry))) fs.symlinkSync(path.join(shared, entry), path.join(other, entry));
  }

  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    BRICKED_HIDDEN: "1",
    BRICKED_SETTINGS: settingsFile,
    BRICKED_USER_DATA: path.join(tmp, "data"),
  };
  delete env.LDRAW_LIBRARY;
  const app = await electron.launch({ args: ["."], cwd: root, env });
  try {
    const win = await app.firstWindow();
    const errors: string[] = [];
    win.on("pageerror", (e) => errors.push(e.message));
    await win.getByTestId("start-page").waitFor();

    // Open a model and change it, so we can see it survive the switch.
    const text = fs.readFileSync(path.join(shared, "models/train.ldr"), "utf8");
    await app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].webContents.send("file:opened", f), {
      path: path.join(tmp, "train.ldr"),
      name: "train.ldr",
      text,
    });
    await expect(win.getByRole("tablist", { name: "Documents" })).toContainText("train.ldr", { timeout: 60_000 });
    await win.waitForFunction(() => !document.querySelector(".overlay"), null, { timeout: 60_000 });
    // The Info panel's count (the store handle is only exposed in development builds).
    const placements = async () =>
      Number(
        (await win.locator("dt", { hasText: "Placements" }).locator("xpath=following-sibling::dd[1]").textContent())?.replace(/,/g, ""),
      );
    const before = await placements();
    expect(before).toBeGreaterThan(100);

    // App menu > Settings… (what the menu item sends).
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("menu", "settings"));
    const dialog = win.locator("dialog.settings[open]");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("tab", { name: "Library" }).click();
    // What is in use, with a button to show it in Finder, and how many parts it has.
    const lib = dialog.getByTestId("setup-library");
    await expect(lib.getByTestId("setup-library-path")).toHaveText(shared);
    await expect(lib.getByTestId("setup-library-reveal")).toBeVisible();
    await expect(lib.getByTestId("library-stats")).toContainText(/[\d,]+ parts · \d+ colours/);

    // Change… opens the setup's three ways; Cancel folds them again.
    await lib.getByTestId("settings-library-change").click();
    await lib.getByTestId("setup-library-cancel").click();
    await expect(lib.getByTestId("setup-library-path")).toHaveText(shared);
    await lib.getByTestId("settings-library-change").click();
    await lib.getByTestId("setup-library-folder").check();
    await expect(lib.getByRole("button", { name: "Browse…" })).toBeVisible();
    await lib.getByLabel("Library folder").fill(other);
    await lib.getByRole("button", { name: "Use this" }).click();
    await expect(lib.getByTestId("setup-library-path")).toHaveText(other, { timeout: 120_000 });
    expect(JSON.parse(fs.readFileSync(settingsFile, "utf8"))).toEqual({ libraryPath: other });

    // The model is still open, redrawn from the new library.
    await expect.poll(placements, { timeout: 60_000 }).toBe(before);
    await expect(win.getByRole("tablist", { name: "Documents" })).toContainText("train.ldr");
    // And the parts panel's pictures come back.
    await win.keyboard.press("Escape");
    await expect(win.locator(".results .thumb.done").first()).toBeVisible({ timeout: 30_000 });
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }

  // Next launch starts with the saved library.
  const again = await electron.launch({ args: ["."], cwd: root, env });
  try {
    const win = await again.firstWindow();
    await win.getByTestId("start-page").waitFor();
    const status = await win.evaluate(() => fetch("/api/library").then((r) => r.json()));
    expect(status).toMatchObject({ path: other, saved: other });
  } finally {
    await again.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Settings > Library > Rebrickable's part data: the development copy is read at startup; a fresher file is used and saved", async () => {
  test.skip(!fs.existsSync(path.join(root, "out/main/index.js")), "run npm run build first");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-rb-"));
  const settingsFile = path.join(tmp, "settings.json");
  // A "fresher" download: a folder of the four tables, where Brick 2 x 4 comes only in Red.
  const fresher = path.join(tmp, "downloads");
  fs.mkdirSync(fresher);
  const tables: Record<string, string[]> = {
    color_mappings: [
      "id,ext_system,ext_id,ext_descr,is_export_id,is_import_id",
      '4,LD,4,"[""Red""]",True,True',
      '4,BL,5,"[""Red""]",True,True',
    ],
    part_mappings: ["part_num,ext_system,ext_id,is_export_id,is_import_id"],
    elements: ["element_id,part_num,color_id,design_id", "300121,3001,4,3001"],
    inventory_parts: ["inventory_id,part_num,color_id,quantity,is_spare,img_url"],
  };
  for (const [t, rows] of Object.entries(tables)) fs.writeFileSync(path.join(fresher, `${t}.csv`), rows.join("\n") + "\n");

  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    BRICKED_HIDDEN: "1",
    BRICKED_SETTINGS: settingsFile,
    BRICKED_USER_DATA: path.join(tmp, "data"),
  };
  delete env.LDRAW_LIBRARY;
  const app = await electron.launch({ args: ["."], cwd: root, env });
  try {
    const win = await app.firstWindow();
    await win.getByTestId("start-page").waitFor();
    const data = () => win.evaluate(() => fetch("/api/rebrickable/data").then((r) => r.json()));
    // The development copy (resources/rebrickable/, while the default folder has none): a 2 x 4 brick in many
    // colours, summarised beside the settings.
    expect((await data()).partColours["3001"].length).toBeGreaterThan(20);
    expect(fs.existsSync(path.join(tmp, "rebrickable-summary.json"))).toBe(true);

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("menu", "settings"));
    const dialog = win.locator("dialog.settings[open]");
    await dialog.getByRole("tab", { name: "Library" }).click();
    const rb = dialog.getByTestId("setup-rebrickable");
    await expect(rb.getByTestId("rebrickable-stats")).toContainText("a copy for development");
    // Updated by downloading into the default folder.
    await expect(rb.getByTestId("rebrickable-downloader")).toBeVisible();
    await rb.getByTestId("settings-rebrickable-change").click();
    await rb.getByTestId("setup-rebrickable-folder").check();
    await rb.getByLabel("Rebrickable data").fill(fresher);
    await rb.getByRole("button", { name: "Use this" }).click();
    await expect(rb.getByTestId("setup-rebrickable-path")).toHaveText(fresher);
    await expect(rb.getByTestId("rebrickable-stats")).toContainText("1 parts");
    await expect(rb.getByTestId("rebrickable-stats")).not.toContainText("a copy for development");
    expect((await data()).partColours["3001"]).toEqual([4]);
    expect(JSON.parse(fs.readFileSync(settingsFile, "utf8")).rebrickablePath).toBe(fresher);
    // Its tables unzipped: BrickEd can't update them.
    await expect(rb.getByTestId("rebrickable-downloader")).toBeHidden();
    await expect(rb).toContainText("BrickEd can only update Rebrickable's all_downloads.zip");
  } finally {
    await app.close();
  }
});
