// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canReplace, downloadMacUpdate, installOnQuit } from "../../src/main/macUpdate";

/** A tiny app, signed ad hoc as BrickEd's are, whose executable prints `version`. */
function makeApp(dir: string, version: string): string {
  const app = path.join(dir, "Tiny.app");
  fs.mkdirSync(path.join(app, "Contents/MacOS"), { recursive: true });
  fs.writeFileSync(
    path.join(app, "Contents/Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>tiny</string>
<key>CFBundleIdentifier</key><string>io.github.ben-voss.bricked.test</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
</dict></plist>`,
  );
  fs.writeFileSync(path.join(app, "Contents/MacOS/tiny"), `#!/bin/sh\necho ${version}\n`, { mode: 0o755 });
  execFileSync("/usr/bin/codesign", ["-s", "-", "--force", app]);
  return app;
}

const versionOf = (app: string) => execFileSync(path.join(app, "Contents/MacOS/tiny")).toString().trim();

/** A fetch that serves `file`, as a download would. */
const serve = (file: string) => async () => new Response(fs.readFileSync(file));

describe.runIf(process.platform === "darwin")("Mac updates", () => {
  let root = "";
  let zip = "";
  let sha512 = "";
  let size = 0;
  // The release's zip, as electron-builder makes it, with its checksum as latest-mac.yml gives it.
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-update-"));
    const release = path.join(root, "release");
    fs.mkdirSync(release);
    zip = path.join(root, "Tiny-mac.zip");
    execFileSync("/usr/bin/ditto", ["-c", "-k", "--keepParent", makeApp(release, "2.0.0"), zip]);
    sha512 = createHash("sha512").update(fs.readFileSync(zip)).digest("base64");
    size = fs.statSync(zip).size;
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it("downloads, checks and unpacks the new app, reporting its progress", async () => {
    const seen: number[] = [];
    const app = await downloadMacUpdate(
      { url: "https://example.test/Tiny-mac.zip", sha512, size },
      path.join(root, "dl"),
      (f) => seen.push(f),
      serve(zip),
    );
    expect(path.basename(app)).toBe("Tiny.app");
    expect(versionOf(app)).toBe("2.0.0");
    expect(seen.at(-1)).toBe(1);
    expect(fs.existsSync(path.join(root, "dl/update.zip"))).toBe(false);
  });

  it("refuses a download whose checksum is wrong", async () => {
    const wrong = createHash("sha512").update("something else").digest("base64");
    await expect(
      downloadMacUpdate({ url: "https://example.test/x.zip", sha512: wrong, size }, path.join(root, "bad"), () => {}, serve(zip)),
    ).rejects.toThrow(/checksum/);
  });

  it("swaps the new app in for the old one once the app has quit", async () => {
    const installed = path.join(root, "Applications");
    fs.mkdirSync(installed);
    const target = makeApp(installed, "1.0.0");
    expect(canReplace(target)).toBe(true);
    const staged = await downloadMacUpdate(
      { url: "https://example.test/Tiny-mac.zip", sha512, size },
      path.join(root, "staged"),
      () => {},
      serve(zip),
    );

    // The running app, until it quits.
    const running = spawn("/bin/sleep", ["1"]);
    installOnQuit(staged, target, false, running.pid);
    await new Promise((r) => setTimeout(r, 300));
    expect(versionOf(target)).toBe("1.0.0"); // not while it runs
    for (let i = 0; i < 50 && versionOf(target) !== "2.0.0"; i++) await new Promise((r) => setTimeout(r, 100));
    expect(versionOf(target)).toBe("2.0.0");
    expect(fs.existsSync(staged)).toBe(false);
    expect(fs.existsSync(`${staged}.previous`)).toBe(false);
  });
});
