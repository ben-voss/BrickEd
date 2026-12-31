// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Downloads, fromBase } from "../../src/main/downloads";
import { UpdateChecker, updatesRoute } from "../../src/main/updates";
import { LIBRARY_ZIPS } from "../../src/shared/downloads";

// Asking a server of the test's own whether it has newer files than a folder's, without downloading them
// (files made here: no LDraw library text).

const DAY = 24 * 60 * 60 * 1000;

/** What the server serves, by path: bytes, with an ETag and when they last changed. */
const served = new Map<string, { body: Uint8Array; etag: string; modified: number }>();
/** The requests it had: method and path. */
const requests: { method: string; path: string }[] = [];
let server: http.Server;
let base = "";

beforeAll(async () => {
  server = http.createServer((req, res) => {
    requests.push({ method: req.method ?? "", path: req.url ?? "" });
    const s = served.get(req.url ?? "");
    if (!s) return void res.writeHead(404).end();
    const headers = { "Content-Length": s.body.byteLength, ETag: s.etag, "Last-Modified": new Date(s.modified).toUTCString() };
    if (req.headers["if-none-match"] === s.etag) return void res.writeHead(304, headers).end();
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : s.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => server.close());

let dir = "";
let settingsDir = "";
const env = { ...process.env };
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-updates-"));
  settingsDir = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-updates-settings-"));
  process.env.BRICKED_SETTINGS = path.join(settingsDir, "settings.json");
  delete process.env.BRICKED_NO_UPDATE_CHECK;
  served.clear();
  requests.length = 0;
  const now = Date.now();
  served.set("/complete.zip", { body: new Uint8Array(100).fill(1), etag: '"o1"', modified: now - 10 * DAY });
  served.set("/ldrawunf.zip", { body: new Uint8Array(50).fill(2), etag: '"u1"', modified: now - 10 * DAY });
});
afterEach(() => {
  process.env = { ...env };
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(settingsDir, { recursive: true, force: true });
});

/** LDraw's zips from the test's server; checked as anything, since these aren't zips. */
const zips = () => new Downloads(fromBase(LIBRARY_ZIPS, base), { check: () => {}, name: "LDraw" });
/** Downloads both into the folder, as BrickEd does (so it knows what the server sent). */
async function download() {
  const d = zips();
  expect(d.start(dir, ["official", "unofficial"])).toBeNull();
  expect((await d.settled()).state).toBe("done");
  requests.length = 0;
}
/** The server has a newer one: other bytes, changed `ago` ms ago. */
function change(file: string, ago = 0, size = 120) {
  served.set(`/${file}`, { body: new Uint8Array(size).fill(3), etag: `"${file}-2"`, modified: Date.now() - ago });
}

describe("asking whether there are newer files", () => {
  it("asks without downloading, and says the files are the latest", async () => {
    await download();
    const files = (await zips().updates(dir)).files;
    expect(files.map((f) => [f.id, f.state, f.notify])).toEqual([
      ["official", "latest", false],
      ["unofficial", "latest", false],
    ]);
    // HEAD requests only, conditional on what was sent: answered 304.
    expect(requests.map((r) => r.method)).toEqual(["HEAD", "HEAD"]);
  });

  it("says which are newer, with when they changed and how big they are", async () => {
    await download();
    change("complete.zip", DAY);
    const [official, unofficial] = (await zips().updates(dir)).files;
    expect(official).toMatchObject({ id: "official", state: "newer", notify: true, size: 120 });
    expect(official.probably).toBeUndefined();
    expect(official.modified).toBeGreaterThan(Date.now() - DAY - 5000);
    expect(unofficial).toMatchObject({ state: "latest", notify: false });
    expect(fs.readFileSync(path.join(dir, "complete.zip"))).toHaveLength(100);
  });

  it("tells of newer unofficial parts only once those here are a month behind", async () => {
    await download();
    // The unofficial zip changes almost every day: newer, but not worth telling about.
    change("ldrawunf.zip", 0);
    expect((await zips().updates(dir)).files[1]).toMatchObject({ state: "newer", notify: false });
    // Forty days on from the one here: told.
    served.get("/ldrawunf.zip")!.modified = Date.now() + 30 * DAY;
    expect((await zips().updates(dir)).files[1]).toMatchObject({ state: "newer", notify: true });
  });

  it("guesses, from their sizes, for files BrickEd didn't download", async () => {
    fs.writeFileSync(path.join(dir, "complete.zip"), new Uint8Array(100));
    fs.writeFileSync(path.join(dir, "ldrawunf.zip"), new Uint8Array(10));
    const [official, unofficial] = (await zips().updates(dir)).files;
    expect(official).toMatchObject({ state: "latest", probably: true });
    expect(unofficial).toMatchObject({ state: "newer", probably: true });
  });

  it("takes on the server's ETag for a file put there by hand, once it is the same size", async () => {
    const official = path.join(dir, "complete.zip");
    fs.writeFileSync(official, new Uint8Array(100));
    // The first time: compared by size, the same, so its ETag is taken on (no download, nothing written there).
    const first = await zips().updates(dir);
    expect(first.files[0]).toMatchObject({ state: "latest", probably: true });
    expect(first.adopted["complete.zip"]).toMatchObject({ etag: '"o1"', size: 100 });
    expect(fs.readdirSync(dir)).toEqual(["complete.zip"]);
    // From then on, asked whether it has changed since: answered 304.
    const second = await zips().updates(dir, first.adopted);
    expect(second.files[0].state).toBe("latest");
    expect(second.files[0].probably).toBeUndefined();
    expect(second.adopted).toEqual(first.adopted);
    // A newer one, even of the same size, is told of for sure.
    change("complete.zip", 0, 100);
    const third = await zips().updates(dir, second.adopted);
    expect(third.files[0]).toMatchObject({ state: "newer", notify: true });
    expect(third.files[0].probably).toBeUndefined();
    // Once the file is replaced (another date), what was taken on goes with it.
    fs.utimesSync(official, new Date(), new Date(Date.now() - DAY));
    const replaced = await zips().updates(dir, second.adopted);
    expect(replaced.files[0]).toMatchObject({ probably: true });
    expect(replaced.adopted["complete.zip"]).toMatchObject({ etag: '"complete.zip-2"' });
  });

  it("says what went wrong when the server can't be asked", async () => {
    await download();
    const files = (await new Downloads(fromBase(LIBRARY_ZIPS, "http://127.0.0.1:1/"), { check: () => {} }).updates(dir)).files;
    expect(files[0].state).toBe("unknown");
    expect(files[0].error).toMatch(/^Couldn't ask 127.0.0.1:1 about complete.zip: /);
  });
});

describe("checking as BrickEd starts", () => {
  const checker = (folder: () => string | null = () => dir) =>
    new UpdateChecker({ library: { folder, downloads: zips() }, rebrickable: { folder: () => null, downloads: zips() } });
  const ask = async (c: UpdateChecker, method = "GET", body: unknown = {}) =>
    JSON.parse((await updatesRoute(method, async () => JSON.stringify(body), c)).body) as ReturnType<UpdateChecker["status"]>;

  it("checks once a day, keeping the result beside settings.json", async () => {
    await download();
    change("complete.zip");
    const c = checker();
    expect(c.status()).toMatchObject({ enabled: true, library: null, rebrickable: null });
    // Asking starts the check that is due.
    expect((await ask(c)).checking).toBe(true);
    await c.check([]);
    const status = c.status();
    expect(status.checking).toBe(false);
    expect(status.library).toMatchObject({ path: dir, available: true });
    expect(fs.existsSync(path.join(settingsDir, "updates.json"))).toBe(true);
    // Not again the same day, even after a restart.
    requests.length = 0;
    checker().checkIfDue();
    expect(requests).toEqual([]);
    // Downloaded by BrickEd: nothing to take on.
    expect(JSON.parse(fs.readFileSync(path.join(settingsDir, "updates.json"), "utf8")).adopted).toEqual({ [dir]: {} });
    // Of another folder: none.
    expect(checker(() => path.join(dir, "other")).status().library).toBeNull();
  });

  it("checks only when asked, if turned off (and in tests)", async () => {
    await download();
    const c = checker();
    expect((await ask(c, "POST", { enabled: false })).enabled).toBe(false);
    expect(JSON.parse(fs.readFileSync(process.env.BRICKED_SETTINGS!, "utf8")).checkPartUpdates).toBe(false);
    expect((await ask(c)).checking).toBe(false);
    process.env.BRICKED_NO_UPDATE_CHECK = "1";
    await ask(c, "POST", { enabled: true });
    expect((await ask(c)).checking).toBe(false);
    expect(requests).toEqual([]);
    // Check Now still asks.
    const checked = await ask(c, "POST", { check: true });
    expect(checked.library).toMatchObject({ available: false, files: [{ state: "latest" }, { state: "latest" }] });
  });
});
