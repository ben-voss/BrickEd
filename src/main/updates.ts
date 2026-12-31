// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";
import type { DownloadSource, UpdateCheck, UpdatesStatus } from "../shared/downloads";
import type { Adopted, Downloads } from "./downloads";
import { loadSettings, saveSettings, settingsFile } from "./settings";

/**
 * Whether LDraw's and Rebrickable's servers have newer files than those in
 * use, asked without downloading them (Downloads.updates). As BrickEd starts
 * (when the page first asks), at most once a day for each folder, unless
 * turned off in Settings (settings.json's `checkPartUpdates`); or straight
 * away, when asked to (Check Now). Nothing is downloaded until the user
 * says so.
 *
 * The last check of each source is kept in `updates.json` beside
 * settings.json, so the start page can say so after a restart, and nothing
 * is written into the folders themselves. So are the ETags taken on by files
 * put in a folder by hand (see Downloads.updates), by folder.
 *
 * BRICKED_NO_UPDATE_CHECK=1 stops the checks as BrickEd starts (the tests set
 * it, so that they don't ask the real servers); Check Now still asks.
 */
const DAY = 24 * 60 * 60 * 1000;

export interface UpdateSource {
  /** The folder whose files are checked, or null when there is none BrickEd can update. */
  folder: () => string | null;
  downloads: Downloads;
}

export class UpdateChecker {
  private readonly sources: Record<DownloadSource, UpdateSource>;
  private checking: Promise<void> | null = null;

  constructor(sources: Record<DownloadSource, UpdateSource>) {
    this.sources = sources;
  }

  get enabled(): boolean {
    return loadSettings().checkPartUpdates !== false;
  }

  set enabled(on: boolean) {
    saveSettings({ ...loadSettings(), checkPartUpdates: on });
  }

  /** The last check of each source's folder in use (null: none yet, or of another folder). */
  status(): UpdatesStatus {
    const saved = readChecks();
    const of = (source: DownloadSource): UpdateCheck | null => {
      const dir = this.sources[source].folder();
      const check = saved[source];
      return dir && check && check.path === dir ? check : null;
    };
    return { enabled: this.enabled, checking: !!this.checking, library: of("library"), rebrickable: of("rebrickable") };
  }

  /** Starts the checks that are due as BrickEd starts (none if turned off), in the background. */
  checkIfDue() {
    if (!this.enabled || process.env.BRICKED_NO_UPDATE_CHECK === "1") return;
    const s = this.status();
    const due = (["library", "rebrickable"] as const).filter(
      (source) => this.sources[source].folder() && (!s[source] || Date.now() - s[source].checkedAt > DAY),
    );
    if (due.length) void this.check(due);
  }

  /** Checks these sources now (all, by default); resolves when done. */
  check(sources: readonly DownloadSource[] = ["library", "rebrickable"]): Promise<void> {
    const previous = this.checking ?? Promise.resolve();
    const run: Promise<void> = previous.then(async () => {
      for (const source of sources) {
        const dir = this.sources[source].folder();
        if (!dir || !fs.existsSync(dir)) continue;
        const before = readChecks();
        const { files, adopted } = await this.sources[source].downloads.updates(dir, before.adopted?.[dir]);
        if (!files.length) continue;
        const check: UpdateCheck = { path: dir, checkedAt: Date.now(), files, available: files.some((f) => f.notify) };
        const after = readChecks();
        writeChecks({ ...after, [source]: check, adopted: { ...after.adopted, [dir]: adopted } });
      }
    });
    // Kept while it runs (never rejecting, so the next check can follow it), and cleared once the last is done.
    const tracked: Promise<void> = run
      .catch(() => undefined)
      .finally(() => {
        if (this.checking === tracked) this.checking = null;
      });
    this.checking = tracked;
    // Resolves once no longer checking (or rejects as the check did).
    return tracked.then(() => run);
  }
}

function checksFile(): string {
  return path.join(path.dirname(settingsFile()), "updates.json");
}

/** updates.json: each source's last check, and the ETags taken on by files put in a folder by hand (by folder). */
type Checks = Partial<Record<DownloadSource, UpdateCheck>> & { adopted?: Record<string, Adopted> };

function readChecks(): Checks {
  try {
    return JSON.parse(fs.readFileSync(checksFile(), "utf8")) as Checks;
  } catch {
    return {};
  }
}

function writeChecks(checks: Checks) {
  try {
    fs.mkdirSync(path.dirname(checksFile()), { recursive: true });
    fs.writeFileSync(checksFile(), JSON.stringify(checks, null, 2));
  } catch {
    console.warn(`[updates] could not save ${checksFile()}`);
  }
}

const json = (status: number, value: unknown) => ({ status, contentType: "application/json", body: JSON.stringify(value) });

/**
 * The routes, under /api/library/:
 *
 *   GET  updates                          -> UpdatesStatus (and starts the checks due, as BrickEd starts)
 *   POST updates { check?: true, enabled?: boolean } -> UpdatesStatus (once checked, with check)
 */
export async function updatesRoute(method: string, body: () => Promise<string>, updates: UpdateChecker) {
  if (method !== "POST") {
    updates.checkIfDue();
    return json(200, updates.status());
  }
  let request: { check?: unknown; enabled?: unknown };
  try {
    request = JSON.parse(await body()) as typeof request;
  } catch {
    return json(400, { error: "Expected JSON: { check, enabled }" });
  }
  if (typeof request.enabled === "boolean") updates.enabled = request.enabled;
  if (request.check === true) await updates.check();
  return json(200, updates.status());
}
