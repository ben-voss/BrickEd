// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Where development and the tests look for the LDraw library and extra
 * example models. Neither is part of the repository: put them (or links to
 * them) in the project's `library/` and `models/` folders, which Git
 * ignores, or point LDRAW_LIBRARY and MODEL_DIRS elsewhere.
 */
export const projectRoot = findRoot(import.meta.dirname);

/**
 * The nearest folder up from `dir` with a package.json. Not simply this file's parent: electron-vite bundles its
 * config, with this file, into a file in the project's root, so there `import.meta.dirname` is the root itself.
 */
function findRoot(dir: string): string {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, "package.json"))) return d;
    if (path.dirname(d) === d) return path.resolve(dir, "..");
  }
}

/** The library used when none is saved in settings: the project's `library/` folder. */
export const defaultLibraryDir = path.join(projectRoot, "library");

/**
 * The settings the Playwright tests' web server keeps (BRICKED_SETTINGS), not yours: so it reads the
 * test library above and none you have chosen in Settings. Emptied each time the server starts
 * (build/testData.ts), as tests change settings.
 */
export const testSettingsFile = path.join(os.tmpdir(), "bricked-web-tests", "settings.json");

/** The library the tests read: LDRAW_LIBRARY, else the default. */
export const testLibraryDir = process.env.LDRAW_LIBRARY || defaultLibraryDir;

/** Folders of example models besides the library's `models/`: MODEL_DIRS (separated by ":"), else the project's `models/`. */
export const modelDirs = process.env.MODEL_DIRS ? process.env.MODEL_DIRS.split(":") : [path.join(projectRoot, "models")];

/** An example model by file name, from the library's `models/` or the model folders, if there is one. */
export function exampleModel(name: string): string | undefined {
  return [path.join(testLibraryDir, "models"), ...modelDirs].map((d) => path.join(d, name)).find((f) => fs.existsSync(f));
}
