// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addRecent, recentKey, setThumbnail, validRecent, validThumbnail, type RecentFile } from "@shared/recent";
import { RecentFiles } from "../../src/main/recentFiles";

const file = (key: string, at = 0): RecentFile => ({ key, name: key, path: null, at });

describe("recent files", () => {
  it("are keyed by path, else by the example, else by name", () => {
    expect(recentKey("/a/b.ldr", "b.ldr", "x")).toBe("/a/b.ldr");
    expect(recentKey(null, "b.ldr", "models/b.ldr")).toBe("example:models/b.ldr");
    expect(recentKey(null, "b.ldr")).toBe("name:b.ldr");
  });

  it("list the newest first, each file once, and only so many", () => {
    let list: RecentFile[] = [];
    for (const k of ["a", "b", "c"]) list = addRecent(list, file(k));
    list = addRecent(list, file("a", 5));
    expect(list.map((r) => r.key)).toEqual(["a", "c", "b"]);
    expect(addRecent(list, file("d"), 3).map((r) => r.key)).toEqual(["d", "a", "c"]);
  });

  it("keep their pictures when opened again, and take only small images", () => {
    const picture = "data:image/webp;base64,UklGRg==";
    const list = setThumbnail([file("a"), file("b")], "a", picture);
    expect(list[0].thumbnail).toBe(picture);
    expect(addRecent(list, file("a", 9))[0]).toEqual({ ...file("a", 9), thumbnail: picture });
    expect(validThumbnail(picture)).toBe(true);
    expect(validThumbnail("data:text/html;base64,PGI+")).toBe(false);
    expect(validThumbnail(`data:image/png;base64,${"A".repeat(300_000)}`)).toBe(false);
    expect(validRecent([{ ...file("c"), thumbnail: "javascript:alert(1)" }])).toEqual([]);
  });

  it("read from storage keep only entries of the right shape", () => {
    expect(validRecent([file("a"), { key: 1 }, null, "x", { ...file("b"), path: 3 }])).toEqual([file("a")]);
    expect(validRecent({})).toEqual([]);
  });

  it("are kept in the app's data folder, with files no longer there marked missing", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-recent-"));
    try {
      const model = path.join(dir, "house.ldr");
      fs.writeFileSync(model, "0 House\n");
      const recent = RecentFiles.in(dir);
      recent.add({ path: model, name: "house.ldr" }, 1);
      recent.add({ path: null, name: "duck.ldr", example: "models/duck.ldr" }, 2);
      recent.add({ path: null, name: "nowhere.ldr" }, 3); // nothing to open it from again: not listed
      fs.rmSync(model);
      const again = RecentFiles.in(dir).list();
      expect(again).toEqual([
        { key: "example:models/duck.ldr", name: "duck.ldr", path: null, example: "models/duck.ldr", at: 2 },
        { key: model, name: "house.ldr", path: model, at: 1, missing: true },
      ]);
      recent.forget("example:models/duck.ldr");
      expect(
        RecentFiles.in(dir)
          .list()
          .map((r) => r.name),
      ).toEqual(["house.ldr"]);
      recent.forget();
      expect(RecentFiles.in(dir).list()).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
