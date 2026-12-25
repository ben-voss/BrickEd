// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

/**
 * Updates on a Mac, which macOS's own updater (Squirrel.Mac, under
 * electron-updater) won't install: it takes only an app signed with a
 * Developer ID, and BrickEd's are signed ad hoc. So BrickEd does it itself:
 *
 * 1. downloads the release's zip for this processor (latest-mac.yml names it,
 *    with its SHA-512), and checks it;
 * 2. unpacks it with ditto, which keeps the app's signature, and checks that;
 * 3. once the app has quit, a shell script swaps the new app in for the old
 *    one, where it is, and opens it again if asked. If the swap fails, the old
 *    one is put back.
 *
 * Nothing here needs Electron, so it can be tried out from tests.
 */

const run = promisify(execFile);

export interface MacDownload {
  /** The zip's address. */
  url: string;
  /** Its SHA-512, in base64, from latest-mac.yml. */
  sha512: string;
  /** Its size in bytes, for the progress. */
  size: number;
}

/** Whether the app in `bundle` can be replaced: its folder (and the bundle itself) can be written to. Not from a disk image, say. */
export function canReplace(bundle: string): boolean {
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
    fs.accessSync(bundle, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Downloads `download` into `dir` (emptied first), checks it, and unpacks it.
 * Resolves to the new .app, ready for installOnQuit. `onProgress` is given the
 * fraction downloaded.
 */
export async function downloadMacUpdate(
  download: MacDownload,
  dir: string,
  onProgress: (fraction: number) => void,
  fetchFn: (url: string) => Promise<Response> = fetch,
): Promise<string> {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const zip = path.join(dir, "update.zip");

  const res = await fetchFn(download.url);
  if (!res.ok || !res.body) throw new Error(`Couldn't download the update (${res.status} ${res.statusText})`);
  const total = download.size || Number(res.headers.get("content-length")) || 0;
  const hash = createHash("sha512");
  let got = 0;
  const count = new Transform({
    transform(chunk: Buffer, _enc, done) {
      hash.update(chunk);
      got += chunk.length;
      if (total) onProgress(Math.min(1, got / total));
      done(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), count, fs.createWriteStream(zip));
  if (hash.digest("base64") !== download.sha512) throw new Error("The update didn't download correctly (its checksum is wrong)");

  const unpacked = path.join(dir, "app");
  await run("/usr/bin/ditto", ["-x", "-k", zip, unpacked]);
  fs.rmSync(zip, { force: true });
  const app = fs.readdirSync(unpacked).find((f) => f.endsWith(".app"));
  if (!app) throw new Error("The update has no app in it");
  const bundle = path.join(unpacked, app);
  // Its signature (ad hoc) still covers every file: nothing was lost or changed on the way.
  await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle]);
  // Downloaded by BrickEd, not a browser, so it shouldn't be quarantined; if it is, macOS would ask before opening it.
  await run("/usr/bin/xattr", ["-dr", "com.apple.quarantine", bundle]).catch(() => undefined);
  return bundle;
}

/**
 * Waits for process `pid` to end (for at most a minute), then puts `staged` in
 * place of `target`, keeping the old app until the new one is in, and opens it
 * if `relaunch` is 1. Arguments: pid, target, staged, relaunch.
 */
export const SWAP_SCRIPT = `
pid="$1"; target="$2"; staged="$3"; relaunch="$4"
i=0
while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 600 ]; do sleep 0.1; i=$((i + 1)); done
old="$staged.previous"
rm -rf "$old"
if mv "$target" "$old"; then
  if mv "$staged" "$target"; then rm -rf "$old"; else mv "$old" "$target"; fi
fi
if [ "$relaunch" = 1 ]; then open "$target"; fi
`;

/** Starts the swap, to run once this process has quit (call it as the app quits). */
export function installOnQuit(staged: string, target: string, relaunch: boolean, pid = process.pid) {
  spawn("/bin/sh", ["-c", SWAP_SCRIPT, "sh", String(pid), target, staged, relaunch ? "1" : "0"], {
    detached: true,
    stdio: "ignore",
  }).unref();
}
