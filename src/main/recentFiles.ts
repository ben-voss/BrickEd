// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";
import { addRecent, recentKey, setThumbnail, validRecent, validThumbnail, type RecentFile } from "@shared/recent";

/** What a window reports opening or saving: the file, or the library model it came from. */
export interface RecentNote {
  path: string | null;
  name: string;
  example?: string;
}

/**
 * The files opened and saved lately (see shared/recent), in recent-files.json
 * in the app's data folder, for the Start page of every window. Read once,
 * then kept in memory; written on each change.
 */
export class RecentFiles {
  private entries: RecentFile[] | null = null;

  constructor(private readonly file: string) {}

  static in(folder: string) {
    return new RecentFiles(path.join(folder, "recent-files.json"));
  }

  /** Newest first; files no longer there are marked missing. */
  list(): RecentFile[] {
    return this.read().map((r) => (r.path && !fs.existsSync(r.path) ? { ...r, missing: true } : r));
  }

  add(note: RecentNote, at = Date.now()) {
    if (typeof note?.name !== "string" || (note.path !== null && typeof note.path !== "string")) return;
    const example = typeof note.example === "string" ? note.example : undefined;
    if (!note.path && !example) return; // nothing to open it from again
    const entry: RecentFile = { key: recentKey(note.path, note.name, example), name: note.name, path: note.path, at };
    if (example && !note.path) entry.example = example;
    this.write(addRecent(this.read(), entry));
  }

  /** A picture of a listed file. False when it isn't listed, or isn't a picture. */
  setThumbnail(key: string, thumbnail: string): boolean {
    if (typeof key !== "string" || !validThumbnail(thumbnail) || !this.read().some((r) => r.key === key)) return false;
    this.write(setThumbnail(this.read(), key, thumbnail));
    return true;
  }

  /** Forgets one file, or (with no key) all of them. */
  forget(key?: string) {
    this.write(key === undefined ? [] : this.read().filter((r) => r.key !== key));
  }

  private write(entries: RecentFile[]) {
    this.entries = entries;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      // Write beside it, then move it in place: a crash mid-write leaves the old file.
      const temp = `${this.file}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(entries));
      fs.renameSync(temp, this.file);
    } catch {
      // The list lasts until the app quits.
    }
  }

  private read(): RecentFile[] {
    if (this.entries) return this.entries;
    try {
      this.entries = validRecent(JSON.parse(fs.readFileSync(this.file, "utf8")));
    } catch {
      this.entries = [];
    }
    return this.entries;
  }
}
