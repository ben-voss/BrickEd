// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Running BrickEd as if it had never been used, to try what a new user sees
 * (setting up the library, say), without touching your own settings,
 * library or recent files:
 *
 *   npm run dev:first-run           (or: npm run dev -- -- --first-run)
 *   npm run dev:web:first-run       (or: BRICKED_FIRST_RUN=1 npm run dev:web)
 *   electron . --first-run          (the built app)
 *
 * Settings, the app's data (its pages' storage, recent files) and the
 * default library and Rebrickable folders go in a new, empty folder under the system's
 * temporary folder, for this run only; LDRAW_LIBRARY is ignored. The dev
 * servers set this up before they start Electron, which finds it in
 * BRICKED_FIRST_RUN_DIR and uses the same folder.
 */

/** Whether a first run was asked for: --first-run (to Electron, or after electron-vite's --), or BRICKED_FIRST_RUN=1. */
export function firstRunAsked(argv: readonly string[] = process.argv, env: NodeJS.ProcessEnv = process.env): boolean {
  if (argv.includes("--first-run") || env.BRICKED_FIRST_RUN === "1" || !!env.BRICKED_FIRST_RUN_DIR) return true;
  try {
    const forwarded: unknown = JSON.parse(env.ELECTRON_CLI_ARGS ?? "[]");
    return Array.isArray(forwarded) && forwarded.includes("--first-run");
  } catch {
    return false;
  }
}

/** If asked for, points settings, the app's data and the default library at a new, empty folder. Returns it, or null. */
export function setUpFirstRun(asked = firstRunAsked()): string | null {
  if (!asked) return null;
  const known = process.env.BRICKED_FIRST_RUN_DIR;
  const dir = known && fs.existsSync(known) ? known : fs.mkdtempSync(path.join(os.tmpdir(), "bricked-first-run-"));
  process.env.BRICKED_FIRST_RUN_DIR = dir;
  process.env.BRICKED_SETTINGS = path.join(dir, "settings.json");
  process.env.BRICKED_USER_DATA = path.join(dir, "data");
  process.env.BRICKED_DEFAULT_LIBRARY = path.join(dir, "library");
  process.env.BRICKED_DEFAULT_REBRICKABLE = path.join(dir, "rebrickable");
  delete process.env.LDRAW_LIBRARY;
  if (!known)
    console.log(`[bricked] First run: as if BrickEd had never been used, in ${dir} (your own settings and library are left alone)`);
  return dir;
}

/** The default library folder: BRICKED_DEFAULT_LIBRARY when set (a first run's, or a test's), else `dir`. */
export const defaultLibrary = (dir: string): string => process.env.BRICKED_DEFAULT_LIBRARY || dir;

/**
 * The default folder for Rebrickable's data, and what is used while it has
 * none: BRICKED_DEFAULT_REBRICKABLE when set (a first run's, or a test's),
 * with nothing else; else `dir`, and `fallback`.
 */
export function defaultRebrickable(dir: string, fallback = ""): [string, string] {
  const set = process.env.BRICKED_DEFAULT_REBRICKABLE;
  return set ? [set, ""] : [dir, fallback];
}
