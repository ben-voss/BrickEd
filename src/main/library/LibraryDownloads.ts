// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { LIBRARY_ZIPS, type LibraryDownload, type LibraryZip, type LibraryZipId, type LibraryZipProgress } from "../../shared/ldrawDownloads";
import { ZipArchive } from "./ZipArchive";

/**
 * Downloads LDraw's library zips (complete.zip, ldrawunf.zip) into a
 * folder, one download at a time, reporting how far it has got.
 *
 * Each zip is downloaded beside the one there (as `<name>.download`) and
 * checked to be the zip it should be. If it is the same as the one there,
 * it is dropped; if it differs, the old one is moved into `backups/` (never
 * overwritten), and the new one takes its place. When the server says what
 * it sent last time (ETag, Last-Modified, kept in `downloads.json`), it is
 * asked for the zip only if it has changed since.
 *
 * BRICKED_LDRAW_DOWNLOADS names another place to download from (a URL the
 * zips' names are added to): tests use it, to download from a server of
 * their own.
 */

/** What the server said about each zip it sent (by file name), to ask next time only if it has changed. */
type Sent = Record<string, { etag?: string; lastModified?: string; size: number }>;

const SENT_FILE = "downloads.json";
const BACKUPS = "backups";

/** The zips to download, from BRICKED_LDRAW_DOWNLOADS when it is set. */
export function libraryZips(base = process.env.BRICKED_LDRAW_DOWNLOADS): LibraryZip[] {
  if (!base) return [...LIBRARY_ZIPS];
  const root = base.endsWith("/") ? base : `${base}/`;
  return LIBRARY_ZIPS.map((z) => ({ ...z, url: `${root}${z.file}` }));
}

export class LibraryDownloads {
  private current: LibraryDownload = { state: "idle", path: null, files: [] };
  private abort: AbortController | null = null;
  private running: Promise<void> | null = null;

  /** What to download, and from where. */
  private readonly zips: readonly LibraryZip[];

  constructor(zips: readonly LibraryZip[] = libraryZips()) {
    this.zips = zips;
  }

  status(): LibraryDownload {
    return structuredClone(this.current);
  }

  /** Whether a download is under way. */
  get busy(): boolean {
    return this.current.state === "running";
  }

  /**
   * Starts downloading zips into `dir` (made if it isn't there). `done` is
   * called when it ends with every zip downloaded, with whether any changed.
   * Returns an error message, or null when it has started.
   */
  start(dir: string, ids: readonly LibraryZipId[], done: (changed: boolean) => string | null = () => null): string | null {
    if (this.busy) return "A download is already under way.";
    const zips = this.zips.filter((z) => ids.includes(z.id));
    if (!zips.length) return "Choose what to download.";
    if (!dir) return "Choose a folder to download into.";
    this.abort = new AbortController();
    this.current = {
      state: "running",
      path: dir,
      files: zips.map((z) => ({ id: z.id, file: z.file, received: 0, total: null, state: "waiting" })),
    };
    const signal = this.abort.signal;
    this.running = (async () => {
      try {
        await fsp.mkdir(dir, { recursive: true });
        for (const [i, zip] of zips.entries()) await this.download(dir, zip, this.current.files[i], signal);
        const changed = this.current.files.some((f) => f.result !== "unchanged");
        const problem = done(changed);
        this.current.state = problem ? "error" : "done";
        if (problem) this.current.error = problem;
      } catch (err) {
        const stopped = signal.aborted;
        this.current.state = stopped ? "stopped" : "error";
        if (!stopped) this.current.error = err instanceof Error ? err.message : String(err);
        for (const f of this.current.files) if (f.state === "waiting" || f.state === "downloading" || f.state === "checking") f.state = "stopped";
      } finally {
        this.abort = null;
      }
    })();
    return null;
  }

  /** Stops the download under way: the zips already there are left as they were. */
  stop() {
    this.abort?.abort();
  }

  /** Waits for the download under way to end (for tests). */
  async settled(): Promise<LibraryDownload> {
    await this.running;
    return this.status();
  }

  private async download(dir: string, zip: LibraryZip, progress: LibraryZipProgress, signal: AbortSignal) {
    const target = path.join(dir, zip.file);
    const partial = `${target}.download`;
    const sent = await readSent(dir);
    const had = fs.existsSync(target) ? fs.statSync(target) : null;
    // Asked for only if changed: when the zip there is the one the server sent last time.
    const last = had && sent[zip.file]?.size === had.size ? sent[zip.file] : null;
    const headers: Record<string, string> = {};
    if (last?.etag) headers["If-None-Match"] = last.etag;
    if (last?.lastModified) headers["If-Modified-Since"] = last.lastModified;

    try {
      progress.state = "downloading";
      const res = await fetch(zip.url, { headers, signal });
      if (res.status === 304) {
        progress.state = "done";
        progress.result = "unchanged";
        return;
      }
      if (!res.ok || !res.body) throw new Error(`Couldn't download ${zip.file}: the server said ${res.status} ${res.statusText}`.trim());
      const length = Number(res.headers.get("content-length"));
      progress.total = Number.isFinite(length) && length > 0 ? length : null;
      const out = fs.createWriteStream(partial);
      const closed = new Promise<void>((resolve, reject) => {
        out.on("finish", () => resolve());
        out.on("error", reject);
      });
      try {
        for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
          progress.received += chunk.byteLength;
          if (!out.write(chunk)) await new Promise<void>((resolve) => out.once("drain", () => resolve()));
        }
      } finally {
        out.end();
      }
      await closed;
      if (progress.total !== null && progress.received !== progress.total)
        throw new Error(`${zip.file} came incomplete (${progress.received} of ${progress.total} bytes)`);

      progress.state = "checking";
      checkZip(partial, zip);
      const record = {
        etag: res.headers.get("etag") ?? undefined,
        lastModified: res.headers.get("last-modified") ?? undefined,
        size: progress.received,
      };
      if (had && had.size === progress.received && (await sameFile(partial, target))) {
        await fsp.rm(partial);
        progress.result = "unchanged";
      } else {
        if (had) {
          const folder = path.join(dir, BACKUPS, stamp(new Date()));
          await fsp.mkdir(folder, { recursive: true });
          progress.backup = path.join(folder, zip.file);
          await fsp.rename(target, progress.backup);
        }
        await fsp.rename(partial, target);
        progress.result = had ? "updated" : "new";
      }
      await writeSent(dir, { ...(await readSent(dir)), [zip.file]: record });
      progress.state = "done";
    } catch (err) {
      await fsp.rm(partial, { force: true });
      progress.state = signal.aborted ? "stopped" : "error";
      if (signal.aborted) throw err;
      // fetch's own failures (no network, no such server) say only "fetch failed": say why, and of what.
      const cause = err instanceof TypeError && err.cause instanceof Error ? err.cause.message : null;
      const problem = cause ? new Error(`Couldn't download ${zip.file} from ${new URL(zip.url).host}: ${cause}`) : err;
      progress.error = problem instanceof Error ? problem.message : String(problem);
      throw problem;
    }
  }
}

/** Throws unless `file` is the zip it should be: LDraw's official library under ldraw/, or the unofficial parts. */
function checkZip(file: string, zip: LibraryZip) {
  let names: string[];
  try {
    names = new ZipArchive(file).entries.map((e) => e.name.toLowerCase());
  } catch {
    throw new Error(`What was downloaded as ${zip.file} isn't a zip file.`);
  }
  const parts = zip.id === "official" ? /^ldraw\/parts\/[^/]+\.dat$/ : /^parts\/[^/]+\.dat$/;
  if (!names.some((n) => parts.test(n))) throw new Error(`What was downloaded as ${zip.file} has no parts in it, so it isn't LDraw's.`);
  if (zip.id === "official" && !names.includes("ldraw/ldconfig.ldr")) throw new Error(`The ${zip.file} downloaded has no LDConfig.ldr.`);
}

async function sameFile(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  return x === y;
}

async function hash(file: string): Promise<string> {
  const h = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) h.update(chunk as Buffer);
  return h.digest("hex");
}

/** A backup folder's name: when, to the second, sorting in order ("2026-12-30 11.05.09"). */
function stamp(d: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
}

async function readSent(dir: string): Promise<Sent> {
  try {
    return JSON.parse(await fsp.readFile(path.join(dir, SENT_FILE), "utf8")) as Sent;
  } catch {
    return {};
  }
}

async function writeSent(dir: string, sent: Sent) {
  await fsp.writeFile(path.join(dir, SENT_FILE), JSON.stringify(sent, null, 2));
}
