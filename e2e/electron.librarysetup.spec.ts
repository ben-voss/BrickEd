// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { _electron as electron, expect, test } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

// The first time BrickEd is used, with no library and no Rebrickable data: it offers to set them up, and
// downloads LDraw's zips and Rebrickable's zip (from a server of the test's own, with files made here) into
// the default folders. Then Settings downloads an update, keeping the old zip. In the built app (npm run build),
// with settings of its own.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const text = (t: string) => new TextEncoder().encode(t);

/** A zip of stored (uncompressed) files. */
async function writeZip(files: { name: string; data: Uint8Array }[]): Promise<Uint8Array> {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name);
    const crc = zlib.crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(f.data.byteLength, 18);
    local.writeUInt32LE(f.data.byteLength, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(f.data.byteLength, 20);
    central.writeUInt32LE(f.data.byteLength, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, Buffer.from(f.data));
    centrals.push(central, name);
    offset += 30 + name.length + f.data.byteLength;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}
const official = (version: string) =>
  writeZip([
    { name: "ldraw/LDConfig.ldr", data: text("0 Test colours\n0 !COLOUR Red CODE 4 VALUE #C91A09 EDGE #333333\n") },
    { name: "ldraw/parts/1.dat", data: text(`0 Brick Test ${version}\n0 Name: 1.dat\n`) },
  ]);
const unofficial = () => writeZip([{ name: "parts/2.dat", data: text("0 Brick Unofficial Test\n0 Name: 2.dat\n") }]);

/** Rebrickable's tables, as few rows as do: 3001 made in red. */
const TABLES: Record<string, string[]> = {
  color_mappings: [
    "id,ext_system,ext_id,ext_descr,is_export_id,is_import_id",
    '4,LD,4,"[""Red""]",True,True',
    '4,BL,5,"[""Red""]",True,True',
  ],
  part_mappings: ["part_num,ext_system,ext_id,is_export_id,is_import_id", "3001,BL,3001,True,True"],
  elements: ["element_id,part_num,color_id,design_id", "300121,3001,4,3001"],
  inventory_parts: ["inventory_id,part_num,color_id,quantity,is_spare,img_url", "1,3001,4,2,False,"],
  inventories: ["id,version,set_num", "1,1,375-1"],
  sets: ["set_num,name,year,theme_id,num_parts,img_url", "375-1,Castle,1978,1,767,"],
  inventory_minifigs: ["inventory_id,fig_num,quantity"],
};

test("first use: set up the library and Rebrickable's data by downloading them, then update from Settings", async () => {
  test.skip(!fs.existsSync(path.join(root, "out/main/index.js")), "run npm run build first");
  const served: Record<string, Uint8Array> = { "/complete.zip": await official("1"), "/ldrawunf.zip": await unofficial() };
  served["/rb/all_downloads.zip"] = await writeZip(
    Object.entries(TABLES).map(([t, rows]) => ({ name: `${t}.csv`, data: text(`${rows.join("\n")}\n`) })),
  );
  const server = http.createServer((req, res) => {
    const body = served[req.url ?? ""];
    if (!body) return void res.writeHead(404).end();
    // As LDraw's and Rebrickable's servers do: an ETag, and 304 when asked for what is already there.
    const etag = `"${zlib.crc32(body).toString(16)}-${body.byteLength}"`;
    if (req.headers["if-none-match"] === etag) return void res.writeHead(304, { ETag: etag }).end();
    const headers = { "Content-Type": "application/octet-stream", "Content-Length": body.byteLength, ETag: etag };
    res.writeHead(200, headers).end(req.method === "HEAD" ? undefined : body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-setup-"));
  const settingsFile = path.join(tmp, "settings.json");
  const libraryDir = path.join(tmp, "library");
  const rebrickableDir = path.join(tmp, "rebrickable");
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    BRICKED_HIDDEN: "1",
    BRICKED_SETTINGS: settingsFile,
    BRICKED_USER_DATA: path.join(tmp, "data"),
    BRICKED_DEFAULT_LIBRARY: libraryDir,
    BRICKED_DEFAULT_REBRICKABLE: rebrickableDir,
    BRICKED_LDRAW_DOWNLOADS: base,
    BRICKED_REBRICKABLE_DOWNLOADS: `${base}rb/`,
  };
  delete env.LDRAW_LIBRARY;
  const app = await electron.launch({ args: ["."], cwd: root, env });
  try {
    const win = await app.firstWindow();
    const errors: string[] = [];
    win.on("pageerror", (e) => errors.push(e.message));

    // No library: the setup opens by itself, for both.
    const setup = win.locator("dialog[open][data-testid=library-setup]");
    await expect(setup).toBeVisible({ timeout: 30_000 });
    const lib = setup.getByTestId("setup-library");
    const rb = setup.getByTestId("setup-rebrickable");

    // Doing it by hand: links to LDraw's pages, and to the zips; and to Rebrickable's, and its zip.
    await lib.getByTestId("setup-library-manual").check();
    const links = lib.getByTestId("setup-library-links");
    await expect(links.getByRole("link", { name: "LDraw Parts Updates" })).toHaveAttribute("href", "https://library.ldraw.org/updates");
    await expect(links.getByRole("link", { name: "LDraw Parts Tracker" })).toHaveAttribute("href", "https://library.ldraw.org/tracker");
    await expect(links.getByRole("link", { name: "complete.zip" })).toHaveAttribute(
      "href",
      "https://library.ldraw.org/library/updates/complete.zip",
    );
    await rb.getByTestId("setup-rebrickable-manual").check();
    const rbLinks = rb.getByTestId("setup-rebrickable-links");
    await expect(rbLinks.getByRole("link", { name: "Rebrickable Downloads" })).toHaveAttribute(
      "href",
      "https://rebrickable.com/downloads/",
    );
    await expect(rbLinks.getByRole("link", { name: "all_downloads.zip" })).toHaveAttribute(
      "href",
      "https://cdn.rebrickable.com/media/downloads/all_downloads.zip",
    );
    // "Choose that folder" goes to the folder choice.
    await links.getByTestId("setup-library-choose").click();
    await lib.getByLabel("Library folder").fill(path.join(tmp, "nowhere"));
    await lib.getByRole("button", { name: "Use this" }).click();
    await expect(lib.getByRole("alert")).toContainText("doesn't exist");

    // Downloading the library: into the default folder, the official parts always.
    await lib.getByTestId("setup-library-download").check();
    await expect(lib.getByLabel("Download library folder")).toHaveValue(libraryDir);
    await expect(lib.getByTestId("download-official")).toBeDisabled();
    await expect(lib.getByTestId("download-official")).toBeChecked();
    await lib.getByTestId("download-start").click();
    // Done: it's used, and saved; the section folds.
    await expect(lib).toContainText(`Using ${libraryDir}`, { timeout: 60_000 });
    expect(fs.readdirSync(libraryDir).sort()).toEqual(expect.arrayContaining(["complete.zip", "ldrawunf.zip"]));
    expect(JSON.parse(fs.readFileSync(settingsFile, "utf8")).libraryPath).toBe(libraryDir);

    // And Rebrickable's zip of its tables.
    await rb.getByTestId("setup-rebrickable-download").check();
    await expect(rb.getByLabel("Download rebrickable folder")).toHaveValue(rebrickableDir);
    await rb.getByTestId("download-start").click();
    await expect(rb).toContainText(`Using ${rebrickableDir}`, { timeout: 60_000 });
    expect(fs.readdirSync(rebrickableDir)).toContain("all_downloads.zip");
    await setup.getByRole("button", { name: "Done" }).click();
    await expect(setup).toBeHidden();

    // Settings > Library: what is in use, checked once downloaded: the latest.
    const openSettings = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("menu", "settings"));
    await openSettings();
    const dialog = win.locator("dialog.settings[open]");
    await dialog.getByRole("tab", { name: "Library" }).click();
    const libSettings = dialog.getByTestId("setup-library");
    await expect(libSettings.getByTestId("setup-library-path")).toHaveText(libraryDir);
    await expect(libSettings.getByTestId("library-stats")).toContainText("the latest");
    await expect(libSettings.getByTestId("download-start")).toBeDisabled();
    await expect(dialog.getByTestId("check-updates")).toBeChecked();

    // The official zip has changed: Check Now says so (asking the server, not downloading).
    served["/complete.zip"] = await official("2");
    await dialog.getByTestId("check-now").click();
    await expect(libSettings.getByTestId("library-update-available")).toBeVisible();
    await expect(libSettings.getByTestId("library-newer")).toContainText("A newer complete.zip");
    await expect(dialog.getByTestId("update-checks")).toContainText("Checked today at");
    // So does the start page, until put off.
    await win.keyboard.press("Escape");
    const notice = win.getByTestId("update-notice");
    await expect(notice).toContainText("Newer LDraw parts are on library.ldraw.org");
    await notice.getByTestId("update-notice-open").click();
    await expect(dialog.getByTestId("setup-library")).toBeVisible();

    // Download the Latest: the official one is updated; the old one is kept.
    const updates = dialog.getByTestId("library-downloader");
    await updates.getByTestId("download-start").click();
    await expect(updates.getByTestId("progress-official")).toContainText("Updated", { timeout: 60_000 });
    await expect(updates.getByTestId("progress-unofficial")).toContainText("Already the latest");
    const backups = fs.readdirSync(path.join(libraryDir, "backups"));
    expect(backups).toHaveLength(1);
    expect(fs.readdirSync(path.join(libraryDir, "backups", backups[0]))).toEqual(["complete.zip"]);
    expect(Buffer.compare(fs.readFileSync(path.join(libraryDir, "complete.zip")), Buffer.from(served["/complete.zip"]))).toBe(0);
    // Checked again: the latest, and the notice is gone.
    await expect(libSettings.getByTestId("library-update-available")).toBeHidden();
    await expect(libSettings.getByTestId("library-stats")).toContainText("the latest");
    await win.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(notice).toBeHidden();

    // Rebrickable's data is in use, read from the zip; it is the latest, and can't be downloaded again today anyway.
    // (Its close event comes a moment after it is hidden: one sent before then is lost, so try again.)
    await expect(async () => {
      await openSettings();
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass();
    const rbSettings = dialog.getByTestId("setup-rebrickable");
    await expect(rbSettings.getByTestId("setup-rebrickable-path")).toHaveText(rebrickableDir);
    await expect(rbSettings.getByTestId("rebrickable-stats")).toContainText("1 parts");
    await expect(rbSettings.getByTestId("rebrickable-stats")).toContainText("the latest");
    await expect(rbSettings.getByTestId("download-start")).toBeDisabled();
    expect(errors).toEqual([]);
  } finally {
    await app.close();
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("first use with a library but no Rebrickable data: offered once, then not again once put off", async () => {
  test.skip(!fs.existsSync(path.join(root, "out/main/index.js")), "run npm run build first");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-setup-"));
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    BRICKED_HIDDEN: "1",
    BRICKED_SETTINGS: path.join(tmp, "settings.json"),
    BRICKED_USER_DATA: path.join(tmp, "data"),
    BRICKED_DEFAULT_REBRICKABLE: path.join(tmp, "rebrickable"),
  };
  const launch = async () => {
    const app = await electron.launch({ args: ["."], cwd: root, env });
    const win = await app.firstWindow();
    await win.getByTestId("start-page").waitFor();
    return { app, win };
  };
  try {
    const first = await launch();
    const setup = first.win.locator("dialog[open][data-testid=library-setup]");
    await expect(setup).toBeVisible({ timeout: 30_000 });
    // The library is there: its part is folded; Rebrickable's is open.
    await expect(setup.getByTestId("setup-library")).toContainText("Using ");
    await expect(setup.getByTestId("setup-rebrickable-download")).toBeVisible();
    await setup.getByRole("button", { name: "Done" }).click();
    await expect(setup).toBeHidden();
    await first.app.close();
    // Next time: not offered again (Settings still has it).
    const second = await launch();
    await second.win.waitForTimeout(1500);
    await expect(second.win.locator("dialog[open][data-testid=library-setup]")).toHaveCount(0);
    await second.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("menu", "settings"));
    const dialog = second.win.locator("dialog.settings[open]");
    await dialog.getByRole("tab", { name: "Library" }).click();
    // Its three ways, open, as the setup has them.
    await expect(dialog.getByTestId("setup-rebrickable-download")).toBeVisible();
    await second.app.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
