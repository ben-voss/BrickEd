// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultLibrary, defaultRebrickable, firstRunAsked, setUpFirstRun } from "../../src/main/firstRun";

const KEYS = [
  "BRICKED_FIRST_RUN_DIR",
  "BRICKED_SETTINGS",
  "BRICKED_USER_DATA",
  "BRICKED_DEFAULT_LIBRARY",
  "BRICKED_DEFAULT_REBRICKABLE",
  "LDRAW_LIBRARY",
];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("a first run", () => {
  it("is asked for by the flag, electron-vite's forwarded arguments, or the environment", () => {
    expect(firstRunAsked(["electron", "."], {})).toBe(false);
    expect(firstRunAsked(["electron", ".", "--first-run"], {})).toBe(true);
    expect(firstRunAsked([], { ELECTRON_CLI_ARGS: JSON.stringify(["--first-run"]) })).toBe(true);
    expect(firstRunAsked([], { ELECTRON_CLI_ARGS: "not json" })).toBe(false);
    expect(firstRunAsked([], { BRICKED_FIRST_RUN: "1" })).toBe(true);
    // Electron, started by the dev server that set one up.
    expect(firstRunAsked([], { BRICKED_FIRST_RUN_DIR: "/somewhere" })).toBe(true);
  });

  it("puts settings, data and the default library in a new folder, shared with Electron", () => {
    for (const k of KEYS) delete process.env[k];
    expect(setUpFirstRun(false)).toBeNull();
    expect(defaultLibrary("/the/default")).toBe("/the/default");
    expect(defaultRebrickable("/rb", "/rb.zip")).toEqual(["/rb", "/rb.zip"]);
    process.env.LDRAW_LIBRARY = "/my/library";
    const dir = setUpFirstRun(true)!;
    expect(path.dirname(dir)).toBe(os.tmpdir());
    expect(path.basename(dir)).toMatch(/^bricked-first-run-/);
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(process.env.BRICKED_SETTINGS).toBe(path.join(dir, "settings.json"));
    expect(process.env.BRICKED_USER_DATA).toBe(path.join(dir, "data"));
    expect(defaultLibrary("/the/default")).toBe(path.join(dir, "library"));
    // No development zip to fall back on: it starts with none.
    expect(defaultRebrickable("/rb", "/rb.zip")).toEqual([path.join(dir, "rebrickable"), ""]);
    expect(process.env.LDRAW_LIBRARY).toBeUndefined();
    // Asked again (Electron, after the dev server): the same folder.
    expect(setUpFirstRun(true)).toBe(dir);
    fs.rmSync(dir, { recursive: true });
  });
});
