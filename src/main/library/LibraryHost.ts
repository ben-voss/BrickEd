// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";
import type { LibraryStatus } from "@shared/ipc";
import { LIBRARY_ZIPS, type LibraryZipFile, type LibraryZipId } from "../../shared/ldrawDownloads";
import { LibraryDownloads } from "./LibraryDownloads";
import { loadSettings, saveSettings, settingsFile } from "../settings";
import { LibraryService, ZIP_OFFICIAL, type LibraryResponse } from "./LibraryService";
import { RebrickableHost } from "../rebrickable/RebrickableHost";

/**
 * Which LDraw library is served, and the /api/library endpoint that reads and
 * changes it. Used by the Electron app (app:// protocol) and the Vite dev
 * servers alike, so the library is chosen the same way everywhere:
 *
 * 1. LDRAW_LIBRARY, when set (it overrides the setting, which can still be changed);
 * 2. the folder saved in settings.json;
 * 3. the default folder (the project's `library/` folder, in development).
 *
 * Choosing a library validates it, saves it to settings.json, and bumps
 * `generation` so pages know to reload their parts.
 */
export class LibraryHost {
  private service: LibraryService | null = null;
  /** Starts from the clock, so it only ever goes up, even across a server restart while a page stays open. */
  private generation = Date.now();
  /** Called after the library changes (Electron tells every window). */
  onChange: (status: LibraryStatus) => void = () => {};

  /** Rebrickable's data (which colours each part was made in): under /api/rebrickable. */
  readonly rebrickable: RebrickableHost;
  /** Downloads of LDraw's zips: under /api/library/download. */
  readonly downloads = new LibraryDownloads();

  /** `rebrickableFile`: the Rebrickable data shipped with BrickEd (resources/rebrickable/all_downloads.zip). */
  constructor(
    private readonly defaultDir: string,
    private readonly extraModelDirs: string[] = [],
    rebrickableFile = "",
  ) {
    this.rebrickable = new RebrickableHost(rebrickableFile);
    const dir = this.pick();
    if (dir) this.service = new LibraryService(dir, extraModelDirs);
  }

  get current(): LibraryService | null {
    return this.service;
  }

  status(): LibraryStatus {
    const saved = loadSettings().libraryPath ?? null;
    return {
      path: this.service?.libraryDir ?? null,
      saved,
      defaultPath: this.defaultDir,
      override: process.env.LDRAW_LIBRARY || null,
      generation: this.generation,
      settingsFile: settingsFile(),
      zips: this.service ? zipsIn(this.service.libraryDir) : [],
    };
  }

  /**
   * Downloads LDraw's zips into `dir`, then uses it as the library (read
   * again, if it is the one in use and a zip changed). Returns an error
   * message, or null when it has started.
   */
  download(dir: string, ids: LibraryZipId[]): string | null {
    const resolved = dir.trim() ? path.resolve(dir.trim().replace(/^~(?=$|\/)/, process.env.HOME ?? "~")) : "";
    if (resolved && fs.existsSync(resolved) && !fs.statSync(resolved).isDirectory()) return `${resolved} isn't a folder.`;
    return this.downloads.start(resolved, ids, (changed) => {
      const inUse = this.service?.libraryDir === resolved;
      if (inUse && !changed) return null;
      if (inUse) {
        this.service = new LibraryService(resolved, this.extraModelDirs);
        this.generation++;
        this.onChange(this.status());
        return null;
      }
      return this.setLibrary(resolved);
    });
  }

  /** Checks and switches to `dir`, and saves it as the library to use. Returns an error message, or null. */
  setLibrary(dir: string): string | null {
    const resolved = path.resolve(dir.trim().replace(/^~(?=$|\/)/, process.env.HOME ?? "~"));
    const problem = LibraryHost.problemWith(resolved);
    if (problem) return problem;
    saveSettings({ ...loadSettings(), libraryPath: resolved });
    // LDRAW_LIBRARY still wins; the saved folder is used once it is unset.
    const use = process.env.LDRAW_LIBRARY && LibraryService.isLibrary(process.env.LDRAW_LIBRARY) ? process.env.LDRAW_LIBRARY : resolved;
    if (use !== this.service?.libraryDir) {
      this.service = new LibraryService(use, this.extraModelDirs);
      this.generation++;
      this.onChange(this.status());
    }
    return null;
  }

  /** Why a folder can't be used as the library, or null if it can. */
  static problemWith(dir: string): string | null {
    if (!dir) return "Enter the folder of an LDraw library.";
    if (!fs.existsSync(dir)) return `${dir} doesn't exist.`;
    if (!fs.statSync(dir).isDirectory()) return `${dir} isn't a folder.`;
    if (!LibraryService.isLibrary(dir))
      return `${dir} has no ${ZIP_OFFICIAL} (or unpacked parts/ or official/parts/ folder), so it isn't an LDraw library.`;
    return null;
  }

  /** Handles a request under /api/. Null: not a library route. */
  async handle(route: string, search: URLSearchParams, method: string, body: () => Promise<string>): Promise<LibraryResponse | null> {
    if (route === "library/download") {
      if (method === "POST") {
        let request: { path?: unknown; zips?: unknown };
        try {
          request = JSON.parse(await body()) as typeof request;
        } catch {
          return json(400, { error: "Expected JSON: { path, zips }" });
        }
        const ids = Array.isArray(request.zips) ? request.zips.filter((z): z is LibraryZipId => z === "official" || z === "unofficial") : [];
        const error = this.download(String(request.path ?? ""), ids);
        return error ? json(409, { error }) : json(200, this.downloads.status());
      }
      return json(200, this.downloads.status());
    }
    if (route === "library/download/stop") {
      this.downloads.stop();
      return json(200, this.downloads.status());
    }
    if (route === "library") {
      if (method === "POST") {
        let dir = "";
        try {
          dir = String((JSON.parse(await body()) as { path?: unknown }).path ?? "");
        } catch {
          return json(400, { error: "Expected JSON: { path }" });
        }
        const error = this.setLibrary(dir);
        return error ? json(400, { error }) : json(200, this.status());
      }
      return json(200, this.status());
    }
    if (route === "rebrickable" || route.startsWith("rebrickable/")) return this.rebrickable.handle(route, method, body);
    if (!this.service) return { status: 503, contentType: "text/plain", body: "No LDraw library: set one up in Settings › Library." };
    return this.service.handle(route, search, method, body);
  }

  private pick(): string | null {
    const candidates = [process.env.LDRAW_LIBRARY, loadSettings().libraryPath, this.defaultDir];
    return candidates.find((p): p is string => !!p && LibraryService.isLibrary(p)) ?? null;
  }
}

/** LDraw's zips in a folder, as they are there. */
function zipsIn(dir: string): LibraryZipFile[] {
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  return LIBRARY_ZIPS.flatMap((z) => {
    const name = names.find((n) => n.toLowerCase() === z.file);
    if (!name) return [];
    const stat = fs.statSync(path.join(dir, name));
    return [{ id: z.id, file: name, size: stat.size, modified: stat.mtimeMs }];
  });
}

const json = (status: number, value: unknown): LibraryResponse => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(value),
});
