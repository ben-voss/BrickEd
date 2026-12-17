// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LibraryHost } from "../../src/main/library/LibraryHost";
import type { LibraryStatus } from "../../src/shared/ipc";

/** A minimal LDraw library: one part and an LDConfig. */
function makeLibrary(root: string, name: string, part: string) {
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, "parts"), { recursive: true });
  fs.mkdirSync(path.join(dir, "p"), { recursive: true });
  fs.writeFileSync(path.join(dir, "parts", `${part}.dat`), `0 Brick ${part}\n0 Name: ${part}.dat\n`);
  fs.writeFileSync(path.join(dir, "LDConfig.ldr"), `0 LDConfig ${name}\n`);
  return dir;
}

describe("LibraryHost", () => {
  let tmp: string;
  let settings: string;
  let a: string;
  let b: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-host-"));
    settings = path.join(tmp, "config", "settings.json");
    vi.stubEnv("BRICKED_SETTINGS", settings);
    vi.stubEnv("LDRAW_LIBRARY", "");
    a = makeLibrary(tmp, "a", "1111");
    b = makeLibrary(tmp, "b", "2222");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const get = async (host: LibraryHost, route: string) => {
    const r = await host.handle(route, new URLSearchParams(), "GET", async () => "");
    return r!;
  };
  const post = async (host: LibraryHost, body: unknown) => {
    const r = await host.handle("library", new URLSearchParams(), "POST", async () => JSON.stringify(body));
    return { status: r!.status, body: JSON.parse(String(r!.body)) };
  };

  it("uses the default library until one is saved", async () => {
    const host = new LibraryHost(a);
    const status = JSON.parse(String((await get(host, "library")).body)) as LibraryStatus;
    expect(status).toMatchObject({ path: a, saved: null, defaultPath: a, override: null, settingsFile: settings });
    expect(String((await get(host, "ldconfig")).body)).toContain("LDConfig a");
  });

  it("switches library, saves it, and serves the new one", async () => {
    const host = new LibraryHost(a);
    const changes: LibraryStatus[] = [];
    host.onChange = (s) => changes.push(s);

    const first = JSON.parse(String((await get(host, "library")).body)) as LibraryStatus;
    const r = await post(host, { path: b });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ path: b, saved: b, generation: first.generation + 1 });
    expect(changes.map((c) => c.path)).toEqual([b]);
    expect(JSON.parse(fs.readFileSync(settings, "utf8"))).toEqual({ libraryPath: b });
    expect(String((await get(host, "ldconfig")).body)).toContain("LDConfig b");

    // A new host (next launch, or the other shell) starts with the saved library.
    expect(new LibraryHost(a).current?.libraryDir).toBe(b);

    // Choosing the same library again changes nothing.
    await post(host, { path: b });
    expect(changes).toHaveLength(1);
  });

  it("refuses folders that aren't libraries, and keeps the current one", async () => {
    const host = new LibraryHost(a);
    const missing = await post(host, { path: path.join(tmp, "nope") });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toMatch(/doesn't exist/);
    const notLibrary = await post(host, { path: tmp });
    expect(notLibrary.body.error).toMatch(/isn't an LDraw library/);
    expect((await post(host, {})).body.error).toMatch(/isn't an LDraw library|Enter the folder/);
    expect(await post(host, "nonsense")).toMatchObject({ status: 400 });
    expect(host.current?.libraryDir).toBe(a);
    expect(fs.existsSync(settings)).toBe(false);
  });

  it("lets LDRAW_LIBRARY override the saved folder", async () => {
    vi.stubEnv("LDRAW_LIBRARY", a);
    const host = new LibraryHost(b);
    const r = await post(host, { path: b });
    expect(r.body).toMatchObject({ path: a, saved: b, override: a });
    expect(host.current?.libraryDir).toBe(a);
  });

  it("starts without a library when none is usable, and says so", async () => {
    const host = new LibraryHost(path.join(tmp, "missing"));
    expect(JSON.parse(String((await get(host, "library")).body)).path).toBeNull();
    expect((await get(host, "ldconfig")).status).toBe(503);
    await post(host, { path: a });
    expect(host.current?.libraryDir).toBe(a);
  });
});
