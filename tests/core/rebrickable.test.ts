// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { zipSync, strToU8 } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RebrickableHost } from "../../src/main/rebrickable/RebrickableHost";
import { splitCsv, lineSplitter } from "../../src/main/rebrickable/summarise";
import type { PartColourData, RebrickableStatus } from "../../src/shared/rebrickable";

/** A few rows of each table Rebrickable's downloads have, as they write them. */
const TABLES = {
  color_mappings: [
    "id,ext_system,ext_id,ext_descr,is_export_id,is_import_id",
    '0,BL,11,"[""Black""]",True,True',
    '0,LD,0,"[""Black""]",True,True',
    '0,LD,256,"[""Rubber_Black""]",False,True',
    '4,BL,5,"[""Red""]",True,True',
    '4,LD,4,"[""Red""]",True,True',
    '14,LD,14,"[""Yellow""]",True,True',
    '14,BL,3,"[""Yellow""]",True,True',
    '14,BL,999,"[""Old Yellow""]",False,True',
  ],
  part_mappings: [
    "part_num,ext_system,ext_id,is_export_id,is_import_id",
    "3001,BL,3001,True,True",
    "35750pr0001,LD,37276p01,True,True",
    "35750pr0001,BL,35750pb01,True,True",
    "3626cpr1,BL,3626cpb1,True,True",
  ],
  elements: ["element_id,part_num,color_id,design_id", "300121,3001,4,3001", "300101,3001,0,3001", "1,35750pr0001,14,"],
  inventory_parts: [
    "inventory_id,part_num,color_id,quantity,is_spare,img_url",
    "1,3001,14,2,False,https://cdn.example/x.jpg",
    "1,3626cpr1,14,1,False,",
    "1,3003,-1,1,False,",
  ],
};
const csv = (rows: string[]) => rows.join("\r\n") + "\r\n";

describe("splitCsv and lineSplitter", () => {
  it("splits quoted fields with commas and doubled quotes", () => {
    expect(splitCsv('0,BL,11,"[""Black"", ""Noir""]",True')).toEqual(["0", "BL", "11", '["Black", "Noir"]', "True"]);
    expect(splitCsv("a,,c")).toEqual(["a", "", "c"]);
  });
  it("joins lines split across chunks", () => {
    const lines: string[] = [];
    const s = lineSplitter((l) => lines.push(l));
    for (const part of ["ab", "c\r\nde", "f\nlast"]) s.push(new TextEncoder().encode(part));
    s.end();
    expect(lines).toEqual(["abc", "def", "last"]);
  });
});

describe("Summariser", () => {
  it("gives an LDraw code claimed by two of Rebrickable's colours the one with its number, in either order", async () => {
    const { Summariser } = await import("../../src/main/rebrickable/summarise");
    const rows = [
      '178,LD,178,"[""Pearl_Yellow""]",True,True',
      "178,BL,81,x,True,True",
      '1084,LD,178,"[""Pearl_Yellow""]",True,True',
      "1084,BL,238,x,True,True",
    ];
    for (const order of [rows, [...rows].reverse()]) {
      const s = new Summariser();
      s.row("color_mappings", TABLES.color_mappings[0].split(","));
      for (const r of order) s.row("color_mappings", splitCsv(r));
      expect(s.finish({ path: "", modified: 0 }).bricklinkColours[178]).toBe(81);
    }
  });
});

describe("Summariser: parts", () => {
  it("gives an LDraw part BrickLink's number for the part it means, not an old mould it also draws", async () => {
    const { Summariser } = await import("../../src/main/rebrickable/summarise");
    const rows = [
      "3003a,BL,3003old,True,True",
      "3003a,LD,3003,True,False",
      "3003,LD,3003,True,True",
      "3003,BL,3003,True,True",
      "6223,BL,3003,True,False",
    ];
    for (const order of [rows, [...rows].reverse()]) {
      const s = new Summariser();
      s.row("part_mappings", TABLES.part_mappings[0].split(","));
      for (const r of order) s.row("part_mappings", splitCsv(r));
      s.row("color_mappings", TABLES.color_mappings[0].split(","));
      s.row("color_mappings", splitCsv('4,LD,4,"[""Red""]",True,True'));
      s.row("color_mappings", splitCsv('6,LD,6,"[""Brown""]",True,True'));
      s.row("elements", TABLES.elements[0].split(","));
      s.row("elements", ["1", "3003", "4", ""]);
      s.row("elements", ["2", "3003a", "6", ""]);
      const data = s.finish({ path: "", modified: 0 });
      expect(data.bricklinkParts["3003"]).toBeUndefined(); // 3003, the same as LDraw's
      expect(data.partColours["3003"]).toEqual([4, 6]); // both moulds' colours
    }
  });

  it("Summariser: sets and years, through minifigures too", async () => {
    const { Summariser } = await import("../../src/main/rebrickable/summarise");
    const s = new Summariser();
    const feed = (table: Parameters<typeof s.row>[0], rows: string[]) => rows.forEach((r) => s.row(table, splitCsv(r)));
    feed("part_mappings", ["part_num,ext_system,ext_id,is_export_id,is_import_id", "3626cpr1,LD,3626cp01,True,True"]);
    feed("inventory_parts", [
      "inventory_id,part_num,color_id,quantity,is_spare,img_url",
      "1,3001,4,2,False,",
      "2,3001,4,1,False,",
      "2,3001,14,1,False,", // the same set twice: counted once
      "3,3626cpr1,14,1,False,", // a minifigure's head
    ]);
    feed("inventories", ["id,version,set_num", "1,1,375-1", "2,1,6080-1", "3,1,fig-000001", "4,1,6080-1", "5,1,6086-1"]);
    feed("inventory_minifigs", ["inventory_id,fig_num,quantity", "4,fig-000001,2", "5,fig-000001,1"]);
    feed("sets", [
      "set_num,name,year,theme_id,num_parts,img_url",
      "375-1,Castle,1978,1,767,",
      "6080-1,King's Castle,1984,1,670,",
      "6086-1,Black Knight's Castle,1992,1,588,",
    ]);
    const data = s.finish({ path: "", modified: 0 });
    expect(data.partSets["3001"]).toEqual([2, 1978, 1984]);
    expect(data.partSets["3626cp01"]).toEqual([2, 1984, 1992]);
    expect(data.partSets["3003"]).toBeUndefined();
  });

  it("Summariser: no set tables, no sets", async () => {
    const { Summariser } = await import("../../src/main/rebrickable/summarise");
    const s = new Summariser();
    s.row("inventory_parts", "inventory_id,part_num,color_id,quantity,is_spare,img_url".split(","));
    s.row("inventory_parts", splitCsv("1,3001,4,2,False,"));
    expect(s.finish({ path: "", modified: 0 }).partSets).toEqual({});
  });
});

describe("RebrickableHost", () => {
  let tmp: string;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-rb-"));
    vi.stubEnv("BRICKED_SETTINGS", path.join(tmp, "config", "settings.json"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const zip = (name: string, tables: Partial<typeof TABLES> = TABLES) => {
    const file = path.join(tmp, name);
    fs.writeFileSync(
      file,
      zipSync(
        Object.fromEntries(
          Object.entries(tables)
            .filter(([, rows]) => rows)
            .map(([t, rows]) => [`${t}.csv`, strToU8(csv(rows))]),
        ),
      ),
    );
    return file;
  };
  const get = async <T>(host: RebrickableHost, route: string) => {
    const r = (await host.handle(route, new URLSearchParams(), "GET", async () => ""))!;
    return { status: r.status, body: JSON.parse(r.body) as T };
  };

  it("summarises a zip: each LDraw part's colours, and BrickLink's numbers", async () => {
    const host = new RebrickableHost(zip("all_downloads.zip"));
    const { status, body: data } = await get<PartColourData>(host, "rebrickable/data");
    expect(status).toBe(200);
    // 3001 in Red and Black (elements) and Yellow (a set); Rubber Black is Black too.
    expect(data.partColours["3001"]).toEqual([0, 4, 14, 256]);
    // Rebrickable's 35750pr0001 is LDraw's 37276p01.
    expect(data.partColours["37276p01"]).toEqual([14]);
    expect(data.partColours["35750pr0001"]).toBeUndefined();
    expect(data.partColours["3626cpr1"]).toEqual([14]);
    // The unknown colour (-1) counts for nothing.
    expect(data.partColours["3003"]).toBeUndefined();
    // LDraw colour -> BrickLink colour, through Rebrickable's: the export row wins.
    expect(data.bricklinkColours).toEqual({ 0: 11, 256: 11, 4: 5, 14: 3 });
    // BrickLink part numbers, where they differ from LDraw's.
    expect(data.bricklinkParts).toEqual({ "37276p01": "35750pb01", "3626cpr1": "3626cpb1" });
    expect((await get<RebrickableStatus>(host, "rebrickable")).body).toMatchObject({ state: "ready", parts: 3, saved: null });
  });

  it("reads a folder of .csv.gz files, as Rebrickable offers them", async () => {
    const dir = path.join(tmp, "downloads");
    fs.mkdirSync(dir);
    for (const [t, rows] of Object.entries(TABLES)) fs.writeFileSync(path.join(dir, `${t}.csv.gz`), zlib.gzipSync(csv(rows)));
    const host = new RebrickableHost(zip("shipped.zip", { ...TABLES, elements: TABLES.elements.slice(0, 1) }));
    const r = (await host.handle("rebrickable", new URLSearchParams(), "POST", async () => JSON.stringify({ path: dir })))!;
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toMatchObject({ path: dir, saved: dir, state: "ready" });
    expect((await get<PartColourData>(host, "rebrickable/data")).body.partColours["3001"]).toEqual([0, 4, 14, 256]);
  });

  it("has none until its folder has some, using a fallback zip meanwhile", async () => {
    const folder = path.join(tmp, "rebrickable");
    const none = await get<RebrickableStatus>(new RebrickableHost(folder), "rebrickable");
    expect(none.body).toMatchObject({ path: folder, defaultPath: folder, state: "none", files: [] });
    // In development: the zip in resources/, while the folder has nothing.
    const fallback = zip("all_downloads.zip");
    const host = new RebrickableHost(folder, fallback);
    expect((await get<RebrickableStatus>(host, "rebrickable")).body.path).toBe(fallback);
    // Once the folder has Rebrickable's zip (as BrickEd downloads it), it is used, and read from the zip.
    fs.mkdirSync(folder);
    fs.renameSync(zip("downloaded.zip"), path.join(folder, "all_downloads.zip"));
    const status = (await get<RebrickableStatus>(host, "rebrickable")).body;
    expect(status.path).toBe(folder);
    expect(status.files.map((f) => f.file)).toEqual(["all_downloads.zip"]);
    expect((await get<PartColourData>(host, "rebrickable/data")).body.partColours["3001"]).toEqual([0, 4, 14, 256]);
  });

  it("is updated in the folder in use, or the one holding the all_downloads.zip in use", async () => {
    const folder = path.join(tmp, "default");
    const status = async (host: RebrickableHost) => (await get<RebrickableStatus>(host, "rebrickable")).body;
    // The development copy: updated by downloading into the default folder.
    expect((await status(new RebrickableHost(folder, zip("all_downloads.zip")))).folder).toBe(folder);
    // Rebrickable's zip, chosen where it was downloaded to: updated there.
    const downloads = path.join(tmp, "Downloads");
    fs.mkdirSync(downloads);
    fs.renameSync(zip("x.zip"), path.join(downloads, "all_downloads.zip"));
    const host = new RebrickableHost(folder);
    await host.use(path.join(downloads, "all_downloads.zip"));
    expect(await status(host)).toMatchObject({ folder: downloads, files: [{ id: "all", file: "all_downloads.zip" }] });
    // A folder of the tables, unzipped: not updated.
    const tables = path.join(tmp, "tables");
    fs.mkdirSync(tables);
    for (const [t, rows] of Object.entries(TABLES)) fs.writeFileSync(path.join(tables, `${t}.csv`), csv(rows));
    await host.use(tables);
    expect(await status(host)).toMatchObject({ path: tables, folder: null });
    // A zip of another name: not updated.
    await host.use(zip("mine.zip"));
    expect(await status(host)).toMatchObject({ folder: null, files: [] });
  });

  it("refuses a file that isn't Rebrickable's, and keeps the data in use", async () => {
    const shipped = zip("shipped.zip");
    const host = new RebrickableHost(shipped);
    await host.load();
    const changed = vi.fn();
    host.onChange = changed;
    const notZip = path.join(tmp, "notes.txt");
    fs.writeFileSync(notZip, "hello");
    const bad = (await host.handle("rebrickable", new URLSearchParams(), "POST", async () => JSON.stringify({ path: notZip })))!;
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.body).error).toMatch(/isn't a zip/);
    const partialTables: Partial<typeof TABLES> = { ...TABLES };
    delete partialTables.inventory_parts;
    const partial = zip("partial.zip", partialTables);
    const r = (await host.handle("rebrickable", new URLSearchParams(), "POST", async () => JSON.stringify({ path: partial })))!;
    expect(JSON.parse(r.body).error).toMatch(/no inventory_parts\.csv/);
    expect(changed).not.toHaveBeenCalled();
    expect(host.status()).toMatchObject({ path: shipped, state: "ready" });
  });

  it("keeps the summary, and reads the file again only when it changes", async () => {
    const file = zip("all_downloads.zip");
    await new RebrickableHost(file).load();
    // The same file: the cached summary, even with the file unreadable as a zip... unless it changed.
    const cache = path.join(tmp, "config", "rebrickable-summary.json");
    expect(fs.existsSync(cache)).toBe(true);
    const again = await new RebrickableHost(file).load();
    expect(again.partColours["3001"]).toEqual([0, 4, 14, 256]);
    zip("all_downloads.zip", { ...TABLES, elements: TABLES.elements.slice(0, 1), inventory_parts: TABLES.inventory_parts.slice(0, 1) });
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    expect((await new RebrickableHost(file).load()).partColours["3001"]).toBeUndefined();
  });
});

// The zip shipped with BrickEd (resources/rebrickable): read it whole, and check parts everyone knows.
const shipped = path.resolve(import.meta.dirname, "../../resources/rebrickable/all_downloads.zip");
describe.runIf(fs.existsSync(shipped))("the shipped Rebrickable data", () => {
  it("knows the colours of a 2x4 brick and BrickLink's colours", { timeout: 120_000 }, async () => {
    vi.stubEnv("BRICKED_SETTINGS", path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bricked-rb-")), "settings.json"));
    const t0 = Date.now();
    const data = await new RebrickableHost(shipped).load();
    console.log(`read in ${Date.now() - t0} ms; ${Object.keys(data.partColours).length} parts; ${JSON.stringify(data).length} bytes`);
    expect(data.partColours["3001"]).toEqual(expect.arrayContaining([0, 1, 4, 14, 15, 71, 72]));
    expect(data.partColours["3001"]).not.toContain(10_000);
    expect(data.bricklinkColours[71]).toBe(86); // Light Bluish Grey
    expect(data.bricklinkColours[72]).toBe(85); // Dark Bluish Grey
    const [sets, first, last] = data.partSets["3001"];
    expect(sets).toBeGreaterThan(1000);
    expect(first).toBeLessThanOrEqual(1960);
    expect(last).toBeGreaterThanOrEqual(2024);
    vi.unstubAllEnvs();
  });
});
