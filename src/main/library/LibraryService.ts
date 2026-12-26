// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { buildPartIndex, firstLineOf, indexOf, partFromHead, type FoundPart, type PartIndex } from "./buildPartIndex";
import { ZipArchive, type ZipFileEntry } from "./ZipArchive";

/**
 * Serves an LDraw library from disk: parts and primitives by name, LDConfig,
 * and the example models.
 *
 * The library is a folder holding either LDraw's two downloads, as they are
 * (ZIP_OFFICIAL and, optionally, ZIP_UNOFFICIAL: parts are read straight out
 * of them), or an unpacked library (parts/ and p/, or official/ and
 * unofficial/). When the zips are there, they are used, and unpacked folders
 * beside them are not. Example models come from a models/ folder beside
 * either. Used by the packaged app's app:// protocol and by
 * the Vite dev servers, through the same `handle()`, so the renderer and the
 * geometry worker see identical endpoints in both:
 *
 *   POST <base>/ldraw/batch   { names: string[] } -> { files: { [name]: { kind, text } | null } }
 *   POST <base>/ldraw/images  { names: string[] } -> { files: { [name]: base64 PNG | null } } (texmaps)
 *   GET  <base>/ldconfig      -> LDConfig.ldr text
 *   GET  <base>/models        -> [{ id, label, size }]
 *   GET  <base>/model?id=...  -> model text
 *
 * Part lookups are resolved against a lower-cased index of the library, so
 * the worker makes one request per dependency "wave" instead of probing
 * parts/, p/, unofficial/... with a miss for every guess.
 */

export type LibraryKind = "part" | "primitive" | "model";

// Search order matters: official before unofficial, parts before primitives.
const SEARCH_ROOTS: [string, LibraryKind][] = [
  ["official/parts", "part"],
  ["official/p", "primitive"],
  ["parts", "part"],
  ["p", "primitive"],
  ["unofficial/parts", "part"],
  ["unofficial/p", "primitive"],
  ["models", "model"],
];

export interface ModelEntry {
  id: string;
  label: string;
  size: number;
}

export interface LibraryResponse {
  status: number;
  contentType: string;
  body: string;
}

function walk(dir: string, rel: string, out: (rel: string, abs: string) => void) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(abs, r, out);
    else out(r, abs);
  }
}

const normalise = (name: string) => name.trim().replace(/\\/g, "/").toLowerCase();

/** LDraw's complete library (library.ldraw.org/library/updates/complete.zip): everything under ldraw/. */
export const ZIP_OFFICIAL = "complete.zip";
/** LDraw's unofficial parts (library.ldraw.org/library/unofficial/ldrawunf.zip): parts/ and p/ at the top. */
export const ZIP_UNOFFICIAL = "ldrawunf.zip";

/** Where an indexed file is: on disk, or in one of the zips. */
type Source = { kind: LibraryKind; file: string } | { kind: LibraryKind; zip: ZipArchive; entry: ZipFileEntry };

/** A zip entry's path within the library: complete.zip's leading ldraw/ taken off. */
const libraryPath = (name: string) => name.replace(/^ldraw\//i, "");

/** A folder's file names, matched without regard to case. */
function findFile(dir: string, name: string): string | null {
  if (!fs.existsSync(dir)) return null;
  const found = fs.readdirSync(dir).find((f) => f.toLowerCase() === name.toLowerCase());
  return found ? path.join(dir, found) : null;
}

export class LibraryService {
  private index: Map<string, Source> | null = null;
  readonly modelDirs: string[];
  /** LDraw's zips, when the library is them: official first. */
  private readonly zips: { archive: ZipArchive; unofficial: boolean }[] | null;

  constructor(
    readonly libraryDir: string,
    modelDirs: string[] = [],
  ) {
    // Links followed: a folder's examples are grouped under the name of the folder it is really in.
    this.modelDirs = [path.join(libraryDir, "models"), ...modelDirs]
      .map((p) => path.resolve(p))
      .filter((p) => fs.existsSync(p))
      .map((p) => fs.realpathSync(p));
    const official = findFile(libraryDir, ZIP_OFFICIAL);
    if (official) {
      const unofficial = findFile(libraryDir, ZIP_UNOFFICIAL);
      this.zips = [{ archive: new ZipArchive(official), unofficial: false }];
      if (unofficial) this.zips.push({ archive: new ZipArchive(unofficial), unofficial: true });
    } else {
      this.zips = null;
    }
  }

  /** True when the folder looks like an LDraw library: LDraw's complete.zip, or an unpacked library. */
  static isLibrary(dir: string): boolean {
    return !!findFile(dir, ZIP_OFFICIAL) || ["parts", "official/parts"].some((p) => fs.existsSync(path.join(dir, p)));
  }

  private getIndex() {
    if (this.index) return this.index;
    const t0 = Date.now();
    const index = new Map<string, Source>();
    if (this.zips) {
      // Official before unofficial, and parts before primitives, as for folders.
      for (const prefix of ["parts/", "p/"]) {
        for (const { archive } of this.zips) {
          for (const entry of archive.entries) {
            const rel = libraryPath(entry.name).toLowerCase();
            if (!rel.startsWith(prefix)) continue;
            const key = rel.slice(prefix.length);
            if (!index.has(key)) index.set(key, { zip: archive, entry, kind: prefix === "p/" ? "primitive" : "part" });
          }
        }
      }
    }
    for (const [sub, kind] of SEARCH_ROOTS) {
      if (this.zips && kind !== "model") continue; // the zips' parts, the folder's models
      const root = path.join(this.libraryDir, sub);
      if (!fs.existsSync(root)) continue;
      walk(root, "", (rel, abs) => {
        const key = rel.toLowerCase();
        if (!index.has(key)) index.set(key, { file: abs, kind });
      });
    }
    console.log(`[ldraw] indexed ${index.size} library files from ${this.libraryDir} in ${Date.now() - t0} ms`);
    this.index = index;
    return index;
  }

  async batch(names: string[]) {
    const read = await this.read(names);
    const files: Record<string, { kind: LibraryKind; text: string } | null> = {};
    for (const name of names) {
      const r = read.get(name);
      files[name] = r ? { kind: r.kind, text: r.data.toString("utf8") } : null;
    }
    return { files };
  }

  /**
   * Texmap images (PNG), base64: each looked up under textures/ first, then
   * as named (as LDraw's texmap extension says), in the parts' folders.
   */
  async images(names: string[]) {
    const idx = this.getIndex();
    const where = names.map((n) => [`textures/${normalise(n)}`, normalise(n)].find((k) => idx.has(k)) ?? null);
    const read = await this.read(where.filter((w): w is string => w !== null));
    const files: Record<string, string | null> = {};
    names.forEach((name, i) => {
      const r = where[i] ? read.get(where[i]) : undefined;
      files[name] = r ? r.data.toString("base64") : null;
    });
    return { files };
  }

  /** Library files' bytes, by name (as indexed). */
  private async read(names: string[]): Promise<Map<string, { kind: LibraryKind; data: Buffer }>> {
    const idx = this.getIndex();
    const files = new Map<string, { kind: LibraryKind; data: Buffer }>();
    // Files from the zips are read together, one open per archive.
    const fromZip = new Map<ZipArchive, { name: string; entry: ZipFileEntry; kind: LibraryKind }[]>();
    await Promise.all(
      names.map(async (name) => {
        const hit = idx.get(normalise(name));
        if (!hit) return;
        if ("file" in hit) files.set(name, { kind: hit.kind, data: await fsp.readFile(hit.file) });
        else {
          let list = fromZip.get(hit.zip);
          if (!list) fromZip.set(hit.zip, (list = []));
          list.push({ name, entry: hit.entry, kind: hit.kind });
        }
      }),
    );
    for (const [zip, list] of fromZip) {
      const data = await zip.read(list.map((l) => l.entry));
      list.forEach((l, i) => files.set(l.name, { kind: l.kind, data: data[i] }));
    }
    return files;
  }

  async ldconfig(): Promise<string | null> {
    if (this.zips) {
      const { archive } = this.zips[0];
      const entry = archive.entries.find((e) => libraryPath(e.name).toLowerCase() === "ldconfig.ldr");
      return entry ? (await archive.read([entry]))[0].toString("utf8") : null;
    }
    const file = ["LDConfig.ldr", "ldconfig.ldr"].map((f) => path.join(this.libraryDir, f)).find((f) => fs.existsSync(f));
    return file ? fsp.readFile(file, "utf8") : null;
  }

  listModels(): ModelEntry[] {
    const models: ModelEntry[] = [];
    this.modelDirs.forEach((dir, d) => {
      walk(dir, "", (rel, abs) => {
        if (!/\.(ldr|mpd|dat)$/i.test(rel) || /ldconfig/i.test(rel)) return;
        models.push({ id: `${d}:${rel}`, label: `${path.basename(path.dirname(dir))}/${rel}`, size: fs.statSync(abs).size });
      });
    });
    return models.sort((a, b) => a.label.localeCompare(b.label));
  }

  /** Absolute path of a model id from listModels(), or null if it escapes its folder. */
  resolveModel(id: string): string | null {
    const sep = id.indexOf(":");
    const dir = this.modelDirs[Number(id.slice(0, sep))];
    if (!dir) return null;
    const abs = path.resolve(dir, id.slice(sep + 1));
    return abs.startsWith(dir + path.sep) && fs.existsSync(abs) ? abs : null;
  }

  private partIndex: Promise<PartIndex> | null = null;

  /**
   * The library's part-index.json; built from the parts when there isn't one
   * (and saved next to them if the folder is writable). With the zips, one
   * older than either zip is built again: the zips were updated.
   */
  readPartIndex(): Promise<PartIndex> {
    this.partIndex ??= (async () => {
      const file = path.join(this.libraryDir, "part-index.json");
      const newest = Math.max(0, ...(this.zips ?? []).map((z) => z.archive.stamp.mtimeMs));
      if (fs.existsSync(file) && fs.statSync(file).mtimeMs >= newest) return JSON.parse(await fsp.readFile(file, "utf8")) as PartIndex;
      const t0 = Date.now();
      const index = this.zips ? await this.zipPartIndex() : await buildPartIndex(this.libraryDir);
      console.log(`[ldraw] built the part index in ${Date.now() - t0} ms`);
      await fsp.writeFile(file, JSON.stringify(index)).catch(() => console.warn(`[ldraw] could not save ${file}`));
      return index;
    })();
    return this.partIndex;
  }

  /** The part index of the zips: each part straight under parts/ (subparts and primitives aren't listed). */
  private async zipPartIndex(): Promise<PartIndex> {
    const found: FoundPart[] = [];
    for (const { archive, unofficial } of this.zips ?? []) {
      const parts = archive.entries.filter((e) => /^parts\/[^/]+\.dat$/i.test(libraryPath(e.name)));
      const data = await archive.read(parts);
      parts.forEach((e, i) => found.push(partFromHead(libraryPath(e.name).slice(6), firstLineOf(data[i].toString("utf8")), unofficial)));
    }
    return indexOf(found);
  }

  /**
   * One request, relative to the base path (e.g. "ldraw/batch"). Returns null
   * for paths this service doesn't own.
   */
  async handle(route: string, search: URLSearchParams, method: string, body: () => Promise<string>): Promise<LibraryResponse | null> {
    const json = (value: unknown, status = 200): LibraryResponse => ({
      status,
      contentType: "application/json",
      body: JSON.stringify(value),
    });
    const text = (value: string): LibraryResponse => ({ status: 200, contentType: "text/plain; charset=utf-8", body: value });
    try {
      switch (route) {
        case "ldraw/batch": {
          if (method !== "POST") return json({ error: "POST only" }, 405);
          const { names } = JSON.parse(await body()) as { names: string[] };
          return json(await this.batch(names));
        }
        case "ldraw/images": {
          if (method !== "POST") return json({ error: "POST only" }, 405);
          const { names } = JSON.parse(await body()) as { names: string[] };
          return json(await this.images(names));
        }
        case "ldconfig": {
          const t = await this.ldconfig();
          return t === null ? json({ error: "LDConfig.ldr not found" }, 404) : text(t);
        }
        case "models":
          return json(this.listModels());
        case "model": {
          const abs = this.resolveModel(search.get("id") ?? "");
          return abs ? text(await fsp.readFile(abs, "utf8")) : json({ error: "not found" }, 404);
        }
        case "part-index":
          return json(await this.readPartIndex());
      }
    } catch (err) {
      return json({ error: String(err) }, 500);
    }
    return null;
  }
}
