// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { Download, DownloadedFile, DownloadFile, DownloadProgress, FileUpdate } from "../shared/downloads";

/**
 * Downloads files into a folder, one download at a time, reporting how far
 * it has got: LDraw's library zips (main/library) and Rebrickable's tables
 * (main/rebrickable), each with a check of its own.
 *
 * Each file is downloaded beside the one there (as `<name>.download`) and
 * checked to be what it should be. If it is the same as the one there, it is
 * dropped; if it differs, the old one is moved into `backups/<date and
 * time>/` (never overwritten), and the new one takes its place. When the
 * server said what it sent last time (ETag, Last-Modified, kept in
 * `downloads.json`), it is asked for the file only if it has changed since.
 *
 * With an `interval`, a folder is downloaded into at most once in it (as
 * Rebrickable asks: once a day), counted from the last time it was asked.
 *
 * `updates` asks the server whether it has newer files than those in a
 * folder, without downloading them: a HEAD request, conditional on what it
 * sent last time, which it answers with 304 Not Modified if nothing changed.
 */

/** What the server said about each file it sent (by file name), to ask next time only if it has changed; and when it was asked. */
type Sent = Record<string, { etag?: string; lastModified?: string; size: number; checkedAt?: number }>;

/**
 * What the server said of a file put in a folder by hand (by name), taken as
 * the file's own once found to be the same size: so later checks ask whether
 * it has changed since, as for one BrickEd downloaded. `modified` is the
 * file's own date, so that a file put there since isn't taken for it.
 */
export type Adopted = Record<string, { etag?: string; lastModified?: string; size: number; modified: number }>;

const SENT_FILE = "downloads.json";
const BACKUPS = "backups";

/** `files` downloaded from `base` (a URL their names are added to) instead, when it is set: for tests. */
export function fromBase(files: readonly DownloadFile[], base: string | undefined): DownloadFile[] {
  if (!base) return [...files];
  const root = base.endsWith("/") ? base : `${base}/`;
  return files.map((f) => ({ ...f, url: `${root}${f.file}` }));
}

/** The files of `files` in a folder, as they are there (matched without regard to case). */
export function filesIn(dir: string, files: readonly DownloadFile[]): DownloadedFile[] {
  const names = fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? fs.readdirSync(dir) : [];
  return files.flatMap((f) => {
    const name = names.find((n) => n.toLowerCase() === f.file.toLowerCase());
    if (!name) return [];
    const stat = fs.statSync(path.join(dir, name));
    return [{ id: f.id, file: name, size: stat.size, modified: stat.mtimeMs }];
  });
}

export interface DownloadsOptions {
  /** Throws unless a downloaded file (at `file`) is what it should be. */
  check: (file: string, what: DownloadFile) => void | Promise<void>;
  /** At most one download into a folder this often, ms (0: no limit). */
  interval?: number;
  /** What it is, for its messages ("Rebrickable"). */
  name?: string;
}

export class Downloads {
  private current: Download = { state: "idle", path: null, files: [] };
  private abort: AbortController | null = null;
  private running: Promise<void> | null = null;
  private readonly files: readonly DownloadFile[];
  private readonly options: DownloadsOptions;

  constructor(files: readonly DownloadFile[], options: DownloadsOptions) {
    this.files = files;
    this.options = options;
  }

  /** How the download under way, or the last one, is going; and when the next may be into `dir` (by default, the last one's). */
  status(dir = this.current.path): Download {
    const s = structuredClone(this.current);
    s.nextAllowed = dir ? this.nextAllowed(dir) : null;
    return s;
  }

  /** Whether a download is under way. */
  get busy(): boolean {
    return this.current.state === "running";
  }

  /** When the next download into `dir` may start (ms since 1970), or null if it may now. */
  nextAllowed(dir: string): number | null {
    const interval = this.options.interval ?? 0;
    if (!interval) return null;
    // Not while a file it needs is missing (the last download failed part way, say): those there are asked for only if changed.
    const there = new Set(filesIn(dir, this.files).map((f) => f.id));
    if (this.files.some((f) => !f.optional && !there.has(f.id))) return null;
    // From the oldest of the last times each was asked for, so a retry after one failed is allowed.
    const sent = readSentSync(dir);
    const asked = this.files.flatMap((f) => (there.has(f.id) && sent[f.file]?.checkedAt ? [sent[f.file].checkedAt!] : []));
    if (!asked.length) return null;
    const next = Math.min(...asked) + interval;
    return next > Date.now() ? next : null;
  }

  /**
   * Starts downloading files (by id) into `dir` (made if it isn't there).
   * `done` is called when it ends with every file downloaded, with whether
   * any changed; it returns an error message, or null. Returns an error
   * message, or null when it has started.
   */
  start(
    dir: string,
    ids: readonly string[],
    done: (changed: boolean) => string | null | Promise<string | null> = () => null,
  ): string | null {
    if (this.busy) return "A download is already under way.";
    const files = this.files.filter((f) => ids.includes(f.id));
    if (!files.length) return "Choose what to download.";
    if (!dir) return "Choose a folder to download into.";
    const next = this.nextAllowed(dir);
    if (next !== null) {
      const when = new Date(next).toLocaleString(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" });
      return `${this.options.name ?? "The server"} asks that its downloads be fetched at most once a day: try again after ${when}.`;
    }
    this.abort = new AbortController();
    this.current = {
      state: "running",
      path: dir,
      files: files.map((f) => ({ id: f.id, file: f.file, received: 0, total: null, state: "waiting" })),
    };
    const signal = this.abort.signal;
    this.running = (async () => {
      try {
        await fsp.mkdir(dir, { recursive: true });
        for (const [i, f] of files.entries()) await this.download(dir, f, this.current.files[i], signal);
        const changed = this.current.files.some((f) => f.result !== "unchanged");
        const problem = await done(changed);
        this.current.state = problem ? "error" : "done";
        if (problem) this.current.error = problem;
      } catch (err) {
        const stopped = signal.aborted;
        this.current.state = stopped ? "stopped" : "error";
        if (!stopped) this.current.error = err instanceof Error ? err.message : String(err);
        for (const f of this.current.files)
          if (f.state === "waiting" || f.state === "downloading" || f.state === "checking") f.state = "stopped";
      } finally {
        this.abort = null;
      }
    })();
    return null;
  }

  /**
   * Whether the server has newer files than those in `dir` (those of its
   * files there), asked without downloading them. For a file BrickEd
   * downloaded, the server is asked whether it has changed since. One put
   * there by hand is compared by size the first time (a guess: `probably`),
   * and, the same, takes the server's ETag as its own (`adopted`, as given
   * back): from then on it is asked about as one BrickEd downloaded.
   *
   * LDraw's and Rebrickable's servers make their ETags of a file's date and
   * size (nginx's), not its contents, so one can't be worked out from the
   * file: a file downloaded in a browser has the date it was downloaded.
   */
  async updates(dir: string, adopted: Adopted = {}): Promise<{ files: FileUpdate[]; adopted: Adopted }> {
    const sent = await readSent(dir);
    const there = filesIn(dir, this.files);
    const adopting: Adopted = {};
    const files = await Promise.all(
      there.map(async (local): Promise<FileUpdate> => {
        const what = this.files.find((f) => f.id === local.id)!;
        const own = adopted[what.file];
        const taken = own && own.size === local.size && own.modified === local.modified ? own : null;
        const last = sent[what.file]?.size === local.size ? sent[what.file] : taken;
        if (taken && last === taken) adopting[what.file] = taken;
        const result: FileUpdate = { id: what.id, file: local.file, state: "unknown", modified: null, size: null, notify: false };
        const headers: Record<string, string> = {};
        if (last?.etag) headers["If-None-Match"] = last.etag;
        if (last?.lastModified) headers["If-Modified-Since"] = last.lastModified;
        try {
          const res = await fetch(what.url, { method: "HEAD", headers, signal: AbortSignal.timeout(20_000) });
          const modified = Date.parse(res.headers.get("last-modified") ?? "");
          const size = Number(res.headers.get("content-length"));
          result.modified = Number.isFinite(modified) ? modified : null;
          result.size = Number.isFinite(size) && size > 0 ? size : null;
          if (res.status === 304) result.state = "latest";
          else if (!res.ok) throw new Error(`the server said ${res.status} ${res.statusText}`.trim());
          else if (last && (last.etag || last.lastModified)) {
            // Asked if changed, but the server sent its details anyway: compare them with what it sent last time.
            const same = last.etag ? res.headers.get("etag") === last.etag : res.headers.get("last-modified") === last.lastModified;
            result.state = same ? "latest" : "newer";
          } else {
            result.probably = true;
            result.state = result.size === null || result.size === local.size ? "latest" : "newer";
            const etag = res.headers.get("etag") ?? undefined;
            const lastModified = res.headers.get("last-modified") ?? undefined;
            if (result.state === "latest" && (etag || lastModified))
              adopting[what.file] = { etag, lastModified, size: local.size, modified: local.modified };
          }
          if (result.state === "newer") {
            // How far behind the one here is: from when the server last changed it, or (put there by hand) when it was saved.
            const since = Date.parse(last?.lastModified ?? "") || local.modified;
            result.notify = !what.notifyAfter || result.modified === null || result.modified - since > what.notifyAfter;
          }
        } catch (err) {
          const cause = err instanceof TypeError && err.cause instanceof Error ? err.cause.message : null;
          result.error = `Couldn't ask ${new URL(what.url).host} about ${what.file}: ${cause ?? (err instanceof Error ? err.message : String(err))}`;
        }
        return result;
      }),
    );
    return { files, adopted: adopting };
  }

  /** Stops the download under way: the files already there are left as they were. */
  stop() {
    this.abort?.abort();
  }

  /** Waits for the download under way to end (for tests). */
  async settled(): Promise<Download> {
    await this.running;
    return this.status();
  }

  private async download(dir: string, what: DownloadFile, progress: DownloadProgress, signal: AbortSignal) {
    const target = path.join(dir, what.file);
    const partial = `${target}.download`;
    const sent = await readSent(dir);
    const had = fs.existsSync(target) ? fs.statSync(target) : null;
    // Asked for only if changed: when the file there is the one the server sent last time.
    const last = had && sent[what.file]?.size === had.size ? sent[what.file] : null;
    const headers: Record<string, string> = {};
    if (last?.etag) headers["If-None-Match"] = last.etag;
    if (last?.lastModified) headers["If-Modified-Since"] = last.lastModified;
    const note = async (record: Sent[string]) => writeSent(dir, { ...(await readSent(dir)), [what.file]: record });

    try {
      progress.state = "downloading";
      const res = await fetch(what.url, { headers, signal });
      if (res.status === 304) {
        await note({ ...last!, checkedAt: Date.now() });
        progress.state = "done";
        progress.result = "unchanged";
        return;
      }
      if (!res.ok || !res.body) throw new Error(`Couldn't download ${what.file}: the server said ${res.status} ${res.statusText}`.trim());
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
        throw new Error(`${what.file} came incomplete (${progress.received} of ${progress.total} bytes)`);

      progress.state = "checking";
      await this.options.check(partial, what);
      const record = {
        etag: res.headers.get("etag") ?? undefined,
        lastModified: res.headers.get("last-modified") ?? undefined,
        size: progress.received,
        checkedAt: Date.now(),
      };
      if (had && had.size === progress.received && (await sameFile(partial, target))) {
        await fsp.rm(partial);
        progress.result = "unchanged";
      } else {
        if (had) {
          const folder = path.join(dir, BACKUPS, stamp(new Date()));
          await fsp.mkdir(folder, { recursive: true });
          progress.backup = path.join(folder, what.file);
          await fsp.rename(target, progress.backup);
        }
        await fsp.rename(partial, target);
        progress.result = had ? "updated" : "new";
      }
      await note(record);
      progress.state = "done";
    } catch (err) {
      await fsp.rm(partial, { force: true });
      progress.state = signal.aborted ? "stopped" : "error";
      if (signal.aborted) throw err;
      // fetch's own failures (no network, no such server) say only "fetch failed": say why, and of what.
      const cause = err instanceof TypeError && err.cause instanceof Error ? err.cause.message : null;
      const problem = cause ? new Error(`Couldn't download ${what.file} from ${new URL(what.url).host}: ${cause}`) : err;
      progress.error = problem instanceof Error ? problem.message : String(problem);
      throw problem;
    }
  }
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

function readSentSync(dir: string): Sent {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, SENT_FILE), "utf8")) as Sent;
  } catch {
    return {};
  }
}

async function writeSent(dir: string, sent: Sent) {
  await fsp.writeFile(path.join(dir, SENT_FILE), JSON.stringify(sent, null, 2));
}

/** A folder typed by the user, made absolute ("~" is the home folder); "" for none. */
export function resolveDir(dir: string): string {
  const d = dir.trim();
  return d ? path.resolve(d.replace(/^~(?=$|[\\/])/, process.env.HOME ?? process.env.USERPROFILE ?? "~")) : "";
}

const json = (status: number, value: unknown) => ({ status, contentType: "application/json", body: JSON.stringify(value) });

/**
 * A source's download routes, under /api/<source>/: `route` is what follows
 * (null: not one of them).
 *
 *   GET  download[?path=]          -> Download (with when the next may be into path, or the last one's folder)
 *   POST download { path, files }  -> Download, once started (409 with { error } if it can't)
 *   POST download/stop             -> Download
 *
 * `start` starts one: an error message, or null.
 */
export async function downloadRoute(
  route: string,
  search: URLSearchParams,
  method: string,
  body: () => Promise<string>,
  downloads: Downloads,
  start: (dir: string, ids: string[]) => string | null,
) {
  if (route === "download/stop") {
    downloads.stop();
    return json(200, downloads.status());
  }
  if (route !== "download") return null;
  if (method !== "POST") {
    const dir = search.get("path");
    return json(200, downloads.status(dir ? resolveDir(dir) : undefined));
  }
  let request: { path?: unknown; files?: unknown };
  try {
    request = JSON.parse(await body()) as typeof request;
  } catch {
    return json(400, { error: "Expected JSON: { path, files }" });
  }
  const ids = Array.isArray(request.files) ? request.files.filter((f): f is string => typeof f === "string") : [];
  const dir = resolveDir(String(request.path ?? ""));
  if (dir && fs.existsSync(dir) && !fs.statSync(dir).isDirectory()) return json(409, { error: `${dir} isn't a folder.` });
  const error = start(dir, ids);
  return error ? json(409, { error }) : json(200, downloads.status());
}
