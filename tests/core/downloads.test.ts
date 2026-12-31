// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Downloads, fromBase } from "../../src/main/downloads";
import { checkZip } from "../../src/main/library/LibraryHost";
import { checkRebrickableZip } from "../../src/main/rebrickable/RebrickableHost";
import { DOWNLOADS, LIBRARY_ZIPS, REBRICKABLE_ZIP } from "../../src/shared/downloads";
import { LibraryService } from "../../src/main/library/LibraryService";
import { writeZip } from "@core/studio/zip";

// Downloading LDraw's zips and Rebrickable's tables from a server of the test's own, with files made here
// (no LDraw library text, nor Rebrickable's).

const text = (t: string) => new TextEncoder().encode(t);
const official = (version: string) =>
  writeZip([
    { name: "ldraw/LDConfig.ldr", data: text(`0 Colours ${version}\n`) },
    { name: "ldraw/parts/1.dat", data: text(`0 A test part ${version}\n`) },
  ]);
const unofficial = (version: string) => writeZip([{ name: "parts/2.dat", data: text(`0 Another test part ${version}\n`) }]);

/** What the server serves, by path: bytes (with an ETag), or a status. */
const served = new Map<string, { body: Uint8Array; etag: string } | number>();
/** The requests it had: path, and the If-None-Match sent. */
const requests: { path: string; ifNoneMatch?: string }[] = [];
/** Whether it answers If-None-Match (a server that doesn't sends the zip again). */
let conditional = true;
let server: http.Server;
let base = "";

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const ifNoneMatch = req.headers["if-none-match"];
    requests.push({ path: req.url ?? "", ifNoneMatch: typeof ifNoneMatch === "string" ? ifNoneMatch : undefined });
    const s = served.get(req.url ?? "");
    if (s === undefined || typeof s === "number") return void res.writeHead(s ?? 404).end();
    if (conditional && ifNoneMatch === s.etag) return void res.writeHead(304).end();
    res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": s.body.byteLength, ETag: s.etag });
    // In two halves, as a real download comes.
    const half = Math.floor(s.body.byteLength / 2);
    res.write(s.body.subarray(0, half));
    setTimeout(() => res.end(s.body.subarray(half)), 10);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => server.close());

let dir = "";
beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-downloads-"));
  served.clear();
  requests.length = 0;
  conditional = true;
  served.set("/complete.zip", { body: await official("1"), etag: '"o1"' });
  served.set("/ldrawunf.zip", { body: await unofficial("1"), etag: '"u1"' });
});

const run = async (ids: ("official" | "unofficial")[] = ["official", "unofficial"], done?: (changed: boolean) => string | null) => {
  const d = libraryDownloads();
  expect(d.start(dir, ids, done)).toBeNull();
  return d.settled();
};
const libraryDownloads = (from = base) => new Downloads(fromBase(LIBRARY_ZIPS, from), { check: checkZip, name: "LDraw" });
const backups = () => (fs.existsSync(path.join(dir, "backups")) ? fs.readdirSync(path.join(dir, "backups"), { recursive: true }) : []);

describe("downloading the library", () => {
  it("downloads the zips into a new folder, which is then a library", async () => {
    dir = path.join(dir, "new", "ldraw");
    let changed: boolean | null = null;
    const d = await run(undefined, (c) => ((changed = c), null));
    expect(d.state).toBe("done");
    expect(d.files.map((f) => [f.file, f.state, f.result])).toEqual([
      ["complete.zip", "done", "new"],
      ["ldrawunf.zip", "done", "new"],
    ]);
    expect(d.files[0].received).toBe(d.files[0].total);
    expect(changed).toBe(true);
    expect(LibraryService.isLibrary(dir)).toBe(true);
    expect(fs.readdirSync(dir).sort()).toEqual(["complete.zip", "downloads.json", "ldrawunf.zip"]);
  });

  it("asks again only for what has changed, and leaves the rest as it is", async () => {
    await run();
    const before = fs.statSync(path.join(dir, "complete.zip")).mtimeMs;
    requests.length = 0;
    const d = await run();
    expect(requests.map((r) => r.ifNoneMatch)).toEqual(['"o1"', '"u1"']);
    expect(d.files.map((f) => f.result)).toEqual(["unchanged", "unchanged"]);
    expect(fs.statSync(path.join(dir, "complete.zip")).mtimeMs).toBe(before);
    expect(backups()).toEqual([]);
  });

  it("drops a download that is the same as the zip there", async () => {
    await run();
    conditional = false;
    const d = await run(["official"]);
    expect(d.files.map((f) => f.result)).toEqual(["unchanged"]);
    expect(backups()).toEqual([]);
    expect(fs.readdirSync(dir).some((f) => f.endsWith(".download"))).toBe(false);
  });

  it("keeps the old zip in backups when a new one comes", async () => {
    await run();
    const old = fs.readFileSync(path.join(dir, "complete.zip"));
    const newer = await official("2");
    served.set("/complete.zip", { body: newer, etag: '"o2"' });
    const d = await run();
    expect(d.files.map((f) => f.result)).toEqual(["updated", "unchanged"]);
    expect(Buffer.compare(fs.readFileSync(path.join(dir, "complete.zip")), Buffer.from(newer))).toBe(0);
    const backup = d.files[0].backup!;
    expect(path.dirname(path.dirname(backup))).toBe(path.join(dir, "backups"));
    expect(Buffer.compare(fs.readFileSync(backup), old)).toBe(0);
    // A later update keeps that one too.
    served.set("/complete.zip", { body: await official("3"), etag: '"o3"' });
    await new Promise((r) => setTimeout(r, 1100)); // (backups are named to the second)
    await run(["official"]);
    expect(backups().filter((f) => String(f).endsWith("complete.zip"))).toHaveLength(2);
  });

  it("refuses what isn't LDraw's zip, keeping the one there", async () => {
    await run();
    const old = fs.readFileSync(path.join(dir, "complete.zip"));
    served.set("/complete.zip", { body: text("<html>Not here</html>"), etag: '"x"' });
    const d = await run(["official"]);
    expect(d.state).toBe("error");
    expect(d.files[0].state).toBe("error");
    expect(d.error).toMatch(/isn't a zip/);
    served.set("/complete.zip", { body: await unofficial("2"), etag: '"y"' });
    expect((await run(["official"])).error).toMatch(/no parts in it/);
    expect(Buffer.compare(fs.readFileSync(path.join(dir, "complete.zip")), old)).toBe(0);
    expect(fs.readdirSync(dir).some((f) => f.endsWith(".download"))).toBe(false);
  });

  it("says what the server said when it can't download", async () => {
    served.set("/ldrawunf.zip", 503);
    const d = await run();
    expect(d.state).toBe("error");
    expect(d.files.map((f) => f.state)).toEqual(["done", "error"]);
    expect(d.error).toMatch(/503/);
  });

  it("says why when it can't reach the server", async () => {
    const d = libraryDownloads("http://127.0.0.1:1/");
    d.start(dir, ["official"]);
    const s = await d.settled();
    expect(s.state).toBe("error");
    expect(s.error).toMatch(/^Couldn't download complete\.zip from 127\.0\.0\.1:1: /);
  });

  it("stops when asked, leaving no part-downloaded file", async () => {
    const d = libraryDownloads();
    d.start(dir, ["official", "unofficial"]);
    expect(d.busy).toBe(true);
    expect(d.start(dir, ["official"])).toMatch(/already/);
    d.stop();
    const s = await d.settled();
    expect(s.state).toBe("stopped");
    expect(s.files.every((f) => f.state === "stopped" || f.state === "done")).toBe(true);
    expect(fs.readdirSync(dir).some((f) => f.endsWith(".download"))).toBe(false);
  });

  it("downloads from LDraw, unless told otherwise", () => {
    expect(fromBase(LIBRARY_ZIPS, "").map((z) => z.url)).toEqual([
      "https://library.ldraw.org/library/updates/complete.zip",
      "https://library.ldraw.org/library/unofficial/ldrawunf.zip",
    ]);
    expect(fromBase(LIBRARY_ZIPS, "http://localhost:1/x").map((z) => z.url)).toEqual([
      "http://localhost:1/x/complete.zip",
      "http://localhost:1/x/ldrawunf.zip",
    ]);
  });
});

describe("downloading Rebrickable's zip", () => {
  /** A zip of tables: their column names, then rows. */
  const tables = (names: readonly string[]) =>
    writeZip(names.map((t) => ({ name: `${t}.csv`, data: text(`id,name\n${"1,2\n".repeat(3)}`) })));
  const all = ["color_mappings", "part_mappings", "elements", "inventory_parts", "inventories", "sets", "themes"];
  const rebrickable = () =>
    new Downloads(fromBase(REBRICKABLE_ZIP, base), {
      check: checkRebrickableZip,
      interval: DOWNLOADS.rebrickable.interval,
      name: "Rebrickable",
    });
  beforeEach(async () => {
    served.set("/all_downloads.zip", { body: await tables(all), etag: '"1"' });
  });

  it("downloads it, then not again for a day", async () => {
    const d = rebrickable();
    expect(d.start(dir, ["all"])).toBeNull();
    const s = await d.settled();
    expect(s.state).toBe("done");
    expect(fs.readdirSync(dir)).toContain("all_downloads.zip");
    expect(s.nextAllowed).toBeGreaterThan(Date.now() + 23 * 3600_000);
    // Rebrickable asks for at most once a day.
    const again = rebrickable();
    expect(again.start(dir, ["all"])).toMatch(/^Rebrickable asks that its downloads be fetched at most once a day: try again after /);
    expect(again.status(dir).nextAllowed).toBe(s.nextAllowed);
    // Another folder may.
    expect(again.nextAllowed(path.join(dir, "other"))).toBeNull();
  });

  it("lets one that failed be tried again", async () => {
    served.set("/all_downloads.zip", 500);
    const d = rebrickable();
    d.start(dir, ["all"]);
    expect((await d.settled()).state).toBe("error");
    served.set("/all_downloads.zip", { body: await tables(all), etag: '"2"' });
    const retry = rebrickable();
    expect(retry.start(dir, ["all"])).toBeNull();
    const s = await retry.settled();
    expect(s.state).toBe("done");
    expect(s.files[0].result).toBe("new");
  });

  it("refuses what isn't Rebrickable's zip", async () => {
    served.set("/all_downloads.zip", { body: text("<html>Rate limited</html>"), etag: '"h"' });
    const d = rebrickable();
    d.start(dir, ["all"]);
    expect((await d.settled()).error).toMatch(/isn't a zip file/);
    served.set("/all_downloads.zip", { body: await tables(["sets", "themes"]), etag: '"s"' });
    const again = rebrickable();
    again.start(dir, ["all"]);
    expect((await again.settled()).error).toMatch(
      /has no color_mappings.csv, part_mappings.csv, elements.csv, inventory_parts.csv, so it isn't Rebrickable's/,
    );
  });
});
