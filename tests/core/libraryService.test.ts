// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { writeZip } from "@core/studio/zip";
import { testLibraryDir } from "../../build/devPaths.ts";

const LIBRARY = testLibraryDir;

describe.runIf(LibraryService.isLibrary(LIBRARY))("library service", () => {
  it("serves parts by any case and slash style, and reports misses", async () => {
    const s = new LibraryService(LIBRARY);
    const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () =>
      JSON.stringify({ names: ["3001.DAT", "s\\3001s01.dat", "nope.dat"] }),
    );
    const { files } = JSON.parse(r!.body);
    expect(files["3001.DAT"].kind).toBe("part");
    expect(files["s\\3001s01.dat"].text).toContain("0 ");
    expect(files["nope.dat"]).toBeNull();
  });

  it("refuses model ids outside the model folders", async () => {
    const s = new LibraryService(LIBRARY);
    const r = await s.handle("model", new URLSearchParams({ id: "0:../LDConfig.ldr" }), "GET", async () => "");
    expect(r!.status).toBe(404);
  });

  it("builds and saves the part index when the library has none", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-lib-"));
    // The library's zips (or its unpacked official parts), without its part-index.json.
    for (const entry of fs.existsSync(path.join(LIBRARY, "complete.zip")) ? ["complete.zip", "ldrawunf.zip"] : ["official"]) {
      if (fs.existsSync(path.join(LIBRARY, entry))) fs.symlinkSync(path.join(LIBRARY, entry), path.join(dir, entry));
    }
    const s = new LibraryService(dir);
    const r = await s.handle("part-index", new URLSearchParams(), "GET", async () => "");
    const index = JSON.parse(r!.body);
    expect(index.Brick.some((p: { f: string }) => p.f === "3001")).toBe(true);
    expect(fs.existsSync(path.join(dir, "part-index.json"))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60000);
});

// LDraw's two downloads as they come: complete.zip has everything under ldraw/, ldrawunf.zip has parts/ and p/ at the top.
describe("a library of LDraw's zips", () => {
  const text = (t: string) => new TextEncoder().encode(t);
  const make = async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-zips-"));
    const official = await writeZip([
      { name: "ldraw/LDConfig.ldr", data: text("0 LDraw.org Configuration File\n") },
      { name: "ldraw/parts/3001.dat", data: text("0 Brick  2 x  4\r\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 s\\3001s01.dat\r\n") },
      { name: "ldraw/parts/s/3001s01.dat", data: text("0 ~Brick  2 x  4 without Front and Back Faces\n") },
      { name: "ldraw/parts/3002.dat", data: text("0 ~Brick  2 x  3 (Obsolete)\n") },
      { name: "ldraw/p/stud.dat", data: text("0 Stud\n" + "4 16 0 0 0 1 0 0 1 1 0 0 1 0\n".repeat(50)) },
    ]);
    const unofficial = await writeZip([
      { name: "parts/3001.dat", data: text("0 Brick  2 x  4 (newer, unofficial)\n") },
      { name: "parts/99999.dat", data: text("0 Plate  1 x  1 Unofficial\n") },
      { name: "p/box.dat", data: text("0 Box\n") },
    ]);
    fs.writeFileSync(path.join(dir, "complete.zip"), official);
    fs.writeFileSync(path.join(dir, "ldrawunf.zip"), unofficial);
    return dir;
  };

  it("is a library, and serves parts straight out of the zips, official first", async () => {
    const dir = await make();
    expect(LibraryService.isLibrary(dir)).toBe(true);
    const s = new LibraryService(dir);
    const { files } = await s.batch(["3001.DAT", "s\\3001s01.dat", "STUD.dat", "99999.dat", "box.dat", "nope.dat"]);
    expect(files["3001.DAT"]).toEqual({ kind: "part", text: expect.stringContaining("0 Brick  2 x  4\r\n") });
    expect(files["s\\3001s01.dat"]!.text).toContain("without Front and Back Faces");
    expect(files["STUD.dat"]).toEqual({ kind: "primitive", text: expect.stringMatching(/^0 Stud\n(4 .*\n){50}$/) });
    expect(files["99999.dat"]!.text).toContain("Unofficial");
    expect(files["box.dat"]!.kind).toBe("primitive");
    expect(files["nope.dat"]).toBeNull();
    expect(await s.ldconfig()).toContain("LDraw.org Configuration File");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("builds the part index from the zips, saves it, and builds it again when a zip is newer", async () => {
    const dir = await make();
    const index = await new LibraryService(dir).readPartIndex();
    expect(index.Brick).toEqual([
      { d: "2x3 (Obsolete)", f: "3002", iO: "t" },
      { d: "2x4", f: "3001" },
      { d: "2x4 (newer, unofficial)", f: "3001", iU: "t" },
    ]);
    expect(index.Plate).toEqual([{ d: "1x1 Unofficial", f: "99999", iU: "t" }]);
    const saved = path.join(dir, "part-index.json");
    expect(JSON.parse(fs.readFileSync(saved, "utf8"))).toEqual(index);

    // An index older than the zips (they were updated) is built again.
    fs.writeFileSync(saved, JSON.stringify({ Stale: [] }));
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(saved, old, old);
    expect((await new LibraryService(dir).readPartIndex()).Brick).toHaveLength(3);
    // One newer than both is used as it is.
    fs.writeFileSync(saved, JSON.stringify({ Kept: [] }));
    expect(await new LibraryService(dir).readPartIndex()).toEqual({ Kept: [] });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("uses the zips rather than unpacked folders beside them", async () => {
    const dir = await make();
    fs.mkdirSync(path.join(dir, "parts"));
    fs.writeFileSync(path.join(dir, "parts", "3001.dat"), "0 Old unpacked copy\n");
    const { files } = await new LibraryService(dir).batch(["3001.dat"]);
    expect(files["3001.dat"]!.text).toContain("0 Brick  2 x  4");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
