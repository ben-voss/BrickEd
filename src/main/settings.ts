// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Settings kept outside the renderer, in settings.json in the app's data
 * folder: the same file Electron's app.getPath("userData") names for the app
 * "bricked". Computed without Electron, so the Vite dev servers read and
 * write the same file and use the same library as the app.
 *
 * BRICKED_SETTINGS names another file (tests use this so they never touch
 * the real settings).
 */
export interface Settings {
  /** Folder of the LDraw library (contains parts/ and p/, or official/). */
  libraryPath?: string;
  /** Rebrickable's data, when not the default folder: its zip, a folder holding it, or a folder of its CSV files. */
  rebrickablePath?: string;
  /** Ask LDraw's and Rebrickable's servers, once a day as the app starts, whether they have newer files (default on). */
  checkPartUpdates?: boolean;
  /** Look for a new version on GitHub as the app starts, and each day it stays open (default on). */
  checkForUpdates?: boolean;
  /** A version the user chose to skip: not offered again unless they look for updates themselves. */
  skippedVersion?: string;
}

export function settingsFile(): string {
  if (process.env.BRICKED_SETTINGS) return process.env.BRICKED_SETTINGS;
  const home = os.homedir();
  const base =
    process.platform === "darwin"
      ? path.join(home, "Library", "Application Support")
      : process.platform === "win32"
        ? (process.env.APPDATA ?? path.join(home, "AppData", "Roaming"))
        : (process.env.XDG_CONFIG_HOME ?? path.join(home, ".config"));
  return path.join(base, "bricked", "settings.json");
}

export function loadSettings(): Settings {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf8")) as Settings;
  } catch {
    return {};
  }
}

export function saveSettings(settings: Settings): void {
  const file = settingsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
}
