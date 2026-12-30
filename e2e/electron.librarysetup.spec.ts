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

// The first time BrickEd is used, with no library: it offers to set one up, and downloads LDraw's zips (from a
// server of the test's own, with zips made here) into the default folder. Then Settings downloads an update,
// keeping the old zip. In the built app (npm run build), with settings of its own.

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

test("first use: set up the library by downloading it, then update it from Settings", async () => {
  test.skip(!fs.existsSync(path.join(root, "out/main/index.js")), "run npm run build first");
  const zips: Record<string, Uint8Array> = { "/complete.zip": await official("1"), "/ldrawunf.zip": await unofficial() };
  const server = http.createServer((req, res) => {
    const body = zips[req.url ?? ""];
    if (!body) return void res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": body.byteLength }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-setup-"));
  const settingsFile = path.join(tmp, "settings.json");
  const libraryDir = path.join(tmp, "library");
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    BRICKED_HIDDEN: "1",
    BRICKED_SETTINGS: settingsFile,
    BRICKED_USER_DATA: path.join(tmp, "data"),
    BRICKED_DEFAULT_LIBRARY: libraryDir,
    BRICKED_LDRAW_DOWNLOADS: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
  };
  delete env.LDRAW_LIBRARY;
  const app = await electron.launch({ args: ["."], cwd: root, env });
  try {
    const win = await app.firstWindow();
    const errors: string[] = [];
    win.on("pageerror", (e) => errors.push(e.message));

    // No library: the setup opens by itself.
    const setup = win.locator("dialog[open][data-testid=library-setup]");
    await expect(setup).toBeVisible({ timeout: 30_000 });

    // Doing it by hand: links to LDraw's pages, and to the zips.
    await setup.getByTestId("setup-manual").check();
    const links = setup.getByTestId("setup-links");
    await expect(links.getByRole("link", { name: "LDraw Parts Updates" })).toHaveAttribute("href", "https://library.ldraw.org/updates");
    await expect(links.getByRole("link", { name: "LDraw Parts Tracker" })).toHaveAttribute("href", "https://library.ldraw.org/tracker");
    await expect(links.getByRole("link", { name: "complete.zip" })).toHaveAttribute(
      "href",
      "https://library.ldraw.org/library/updates/complete.zip",
    );
    // "Choose that folder" goes to the folder choice.
    await links.getByTestId("setup-choose-folder").click();
    await expect(setup.getByLabel("Library folder")).toBeVisible();
    await setup.getByLabel("Library folder").fill(path.join(tmp, "nowhere"));
    await setup.getByRole("button", { name: "Use this library" }).click();
    await expect(setup.getByRole("alert")).toContainText("doesn't exist");

    // Downloading it: into the default folder, the official parts always.
    await setup.getByTestId("setup-download").check();
    await expect(setup.getByLabel("Download folder")).toHaveValue(libraryDir);
    await expect(setup.getByTestId("download-official")).toBeDisabled();
    await expect(setup.getByTestId("download-official")).toBeChecked();
    await setup.getByTestId("download-start").click();
    // Done: it's used, and saved.
    await expect(setup).toBeHidden({ timeout: 60_000 });
    expect(fs.readdirSync(libraryDir).sort()).toEqual(expect.arrayContaining(["complete.zip", "ldrawunf.zip"]));
    expect(JSON.parse(fs.readFileSync(settingsFile, "utf8")).libraryPath).toBe(libraryDir);

    // Settings > Library: the zips, and an update. The official one has changed; the old one is kept.
    zips["/complete.zip"] = await official("2");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("menu", "settings"));
    const dialog = win.locator("dialog.settings[open]");
    await dialog.getByRole("tab", { name: "Library" }).click();
    await expect(dialog.locator(".current .path")).toHaveText(libraryDir);
    await expect(dialog.getByTestId("library-zips")).toContainText("complete.zip");
    await expect(dialog.getByTestId("library-zips")).toContainText("ldrawunf.zip");
    await dialog.getByTestId("download-start").click();
    await expect(dialog.getByTestId("progress-official")).toContainText("Updated", { timeout: 60_000 });
    await expect(dialog.getByTestId("progress-unofficial")).toContainText("Already the latest");
    const backups = fs.readdirSync(path.join(libraryDir, "backups"));
    expect(backups).toHaveLength(1);
    expect(fs.readdirSync(path.join(libraryDir, "backups", backups[0]))).toEqual(["complete.zip"]);
    expect(Buffer.compare(fs.readFileSync(path.join(libraryDir, "complete.zip")), Buffer.from(zips["/complete.zip"]))).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await app.close();
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
