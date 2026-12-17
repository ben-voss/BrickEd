// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { Unzip, UnzipInflate } from "fflate";
import type { PartColourData, RebrickableStatus } from "@shared/rebrickable";
import { loadSettings, saveSettings, settingsFile } from "../settings";
import { lineSplitter, SET_TABLES, splitCsv, Summariser, TABLES, type Table } from "./summarise";

/**
 * Rebrickable's data: which colours each part was made in, and BrickLink's
 * numbers. Read from a zip of Rebrickable's download CSVs (one ships with
 * BrickEd), or a fresher one the user chooses in Settings: a zip, or a folder
 * of the .csv or .csv.gz files as Rebrickable offers them.
 *
 * BrickEd never downloads it: Rebrickable asks that its downloads be fetched
 * at most once a day, so updating is left to the user.
 *
 * Unpacking and reading 150 MB of CSV takes a few seconds, so the summary is
 * kept in the settings folder and used again while the file is unchanged.
 *
 *   GET  rebrickable        -> RebrickableStatus
 *   POST rebrickable        { path: string | null } -> RebrickableStatus (null: the shipped data)
 *   GET  rebrickable/data   -> PartColourData (waits while it is read; 503 if it can't be)
 */
const CACHE_VERSION = 4; // 2: an LDraw colour claimed by two of Rebrickable's takes the one with its number; 3: BrickLink part numbers from the part an LDraw number means; 4: sets and years

export class RebrickableHost {
  private loading: Promise<PartColourData> | null = null;
  private data: PartColourData | null = null;
  private error: string | null = null;
  private generation = Date.now();
  /** Called after another file is chosen (Electron tells every window). */
  onChange: (status: RebrickableStatus) => void = () => {};

  constructor(readonly defaultPath: string) {}

  /** The file in use: the saved one, else the shipped one. */
  get path(): string {
    return loadSettings().rebrickablePath || this.defaultPath;
  }

  status(): RebrickableStatus {
    return {
      path: this.path,
      saved: loadSettings().rebrickablePath ?? null,
      defaultPath: this.defaultPath,
      state: this.data ? "ready" : this.error ? "error" : "loading",
      error: this.error,
      modified: this.data?.source.modified ?? null,
      parts: this.data ? Object.keys(this.data.partColours).length : 0,
      generation: this.generation,
    };
  }

  /** Starts reading the data (the app does on startup); the summary when it is ready. */
  load(): Promise<PartColourData> {
    this.loading ??= (async () => {
      const file = this.path;
      try {
        this.error = null;
        this.data = await summary(file);
        return this.data;
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err);
        console.warn(`[rebrickable] ${file}: ${this.error}`);
        throw err;
      }
    })();
    return this.loading;
  }

  /** Uses another file from now on (saved in settings), or the shipped one for null. An error message, or null. */
  async use(file: string | null): Promise<string | null> {
    const resolved = file ? path.resolve(file.trim().replace(/^~(?=$|\/)/, process.env.HOME ?? "~")) : null;
    if (resolved) {
      const problem = problemWith(resolved);
      if (problem) return problem;
      // Read it before switching, so a file that turns out not to be Rebrickable's leaves the data in use alone.
      try {
        await summary(resolved);
      } catch (err) {
        return `${resolved}: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    const settings = loadSettings();
    if (resolved) settings.rebrickablePath = resolved;
    else delete settings.rebrickablePath;
    saveSettings(settings);
    this.loading = null;
    this.data = null;
    await this.load().catch(() => undefined);
    this.generation++;
    this.onChange(this.status());
    return null;
  }

  /** Handles a request under /api/. Null: not a Rebrickable route. */
  async handle(route: string, method: string, body: () => Promise<string>) {
    const json = (status: number, value: unknown) => ({ status, contentType: "application/json", body: JSON.stringify(value) });
    if (route === "rebrickable") {
      if (method !== "POST") {
        void this.load().catch(() => undefined);
        return json(200, this.status());
      }
      let file: string | null;
      try {
        const p = (JSON.parse(await body()) as { path?: unknown }).path;
        file = typeof p === "string" && p.trim() ? p : null;
      } catch {
        return json(400, { error: "Expected JSON: { path }" });
      }
      const error = await this.use(file);
      return error ? json(400, { error }) : json(200, this.status());
    }
    if (route === "rebrickable/data") {
      try {
        return json(200, await this.load());
      } catch {
        return json(503, { error: this.error });
      }
    }
    return null;
  }
}

/** Why a file can't be Rebrickable's data, or null if it may be. */
function problemWith(file: string): string | null {
  if (!fs.existsSync(file)) return `${file} doesn't exist.`;
  if (fs.statSync(file).isDirectory()) {
    const missing = TABLES.filter((t) => !fs.existsSync(path.join(file, `${t}.csv`)) && !fs.existsSync(path.join(file, `${t}.csv.gz`)));
    return missing.length ? `${file} has no ${missing.map((t) => `${t}.csv`).join(", ")}.` : null;
  }
  return /\.zip$/i.test(file) ? null : `${file} isn't a zip or a folder of Rebrickable's CSV files.`;
}

/** The summary of a file: from the cache while the file is unchanged, else read and cached. */
async function summary(file: string): Promise<PartColourData> {
  const problem = problemWith(file);
  if (problem) throw new Error(problem);
  const modified = Math.max(...stamps(file));
  const key = `${CACHE_VERSION}|${path.resolve(file)}|${modified}|${fs.statSync(file).size}`;
  const cacheFile = path.join(path.dirname(settingsFile()), "rebrickable-summary.json");
  try {
    const cached = JSON.parse(await fsp.readFile(cacheFile, "utf8")) as { key: string; data: PartColourData };
    if (cached.key === key) return cached.data;
  } catch {
    // none yet, or unreadable: read the file
  }
  const t0 = Date.now();
  const s = new Summariser();
  await (fs.statSync(file).isDirectory() ? readFolder(file, s) : readZip(file, s));
  const missing = TABLES.filter((t) => !s.tablesRead.includes(t));
  if (missing.length) throw new Error(`no ${missing.map((t) => `${t}.csv`).join(", ")} in it`);
  const data = s.finish({ path: path.resolve(file), modified });
  console.log(`[rebrickable] read ${file} in ${Date.now() - t0} ms: ${Object.keys(data.partColours).length} parts`);
  await fsp.mkdir(path.dirname(cacheFile), { recursive: true });
  await fsp.writeFile(cacheFile, JSON.stringify({ key, data })).catch(() => console.warn(`[rebrickable] could not save ${cacheFile}`));
  return data;
}

/** When a zip, or a folder's CSV files, last changed. */
function stamps(file: string): number[] {
  if (!fs.statSync(file).isDirectory()) return [fs.statSync(file).mtimeMs];
  return fs
    .readdirSync(file)
    .filter((f) => /\.csv(\.gz)?$/i.test(f))
    .map((f) => fs.statSync(path.join(file, f)).mtimeMs);
}

/** Which table a file in the zip or folder is ("inventory_parts.csv" -> inventory_parts), if one we read. */
function tableOf(name: string): Table | null {
  const base = path.basename(name).replace(/\.csv(\.gz)?$/i, "");
  return ([...TABLES, ...SET_TABLES] as readonly string[]).includes(base) && /\.csv(\.gz)?$/i.test(name) ? (base as Table) : null;
}

/** Streams the zip's CSV files through the summariser, never holding a whole one in memory. */
function readZip(file: string, s: Summariser): Promise<void> {
  return new Promise((resolve, reject) => {
    const unzip = new Unzip();
    unzip.register(UnzipInflate);
    unzip.onfile = (entry) => {
      const table = /\.csv$/i.test(entry.name) ? tableOf(entry.name) : null;
      if (!table) return;
      const lines = lineSplitter((l) => s.row(table, splitCsv(l)));
      entry.ondata = (err, chunk, final) => {
        if (err) return reject(err);
        lines.push(chunk);
        if (final) lines.end();
      };
      entry.start();
    };
    const stream = fs.createReadStream(file, { highWaterMark: 1 << 20 });
    stream.on("data", (chunk) => {
      try {
        unzip.push(chunk as Buffer, false);
      } catch (err) {
        stream.destroy();
        reject(err instanceof Error ? new Error(`not a readable zip (${err.message})`) : err);
      }
    });
    stream.on("end", () => {
      try {
        unzip.push(new Uint8Array(0), true);
        resolve();
      } catch (err) {
        reject(err);
      }
    });
    stream.on("error", reject);
  });
}

async function readFolder(dir: string, s: Summariser): Promise<void> {
  for (const table of [...TABLES, ...SET_TABLES]) {
    const plain = path.join(dir, `${table}.csv`);
    if (!fs.existsSync(plain) && !fs.existsSync(`${plain}.gz`)) continue; // a set table left out: no sets and years
    const file = fs.existsSync(plain) ? plain : `${plain}.gz`;
    await new Promise<void>((resolve, reject) => {
      const lines = lineSplitter((l) => s.row(table, splitCsv(l)));
      const input = fs.createReadStream(file, { highWaterMark: 1 << 20 });
      const stream = file.endsWith(".gz") ? input.pipe(zlib.createGunzip()) : input;
      stream.on("data", (c: Buffer) => lines.push(c));
      stream.on("end", () => {
        lines.end();
        resolve();
      });
      stream.on("error", reject);
      input.on("error", reject);
    });
  }
}
