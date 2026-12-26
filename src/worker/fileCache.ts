// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { LDrawFile } from "@core/ldraw/parse";

/** What a parsed file weighs: its commands (about 200 bytes each, parsed), and one for the entry. */
export const weightOf = (f: LDrawFile | null | undefined) => (f ? f.commands.length : 0) + 1;

/**
 * The geometry worker's library files, parsed (null: not in the library),
 * kept to build more parts from while they weigh no more than `budget`.
 * Each remembers the build it was last used in; past the budget, those used
 * longest ago go (to three quarters of it), between builds only (one under
 * way may be about to use them), and never those used by the builds just
 * done (all those under way together since the last time none was). A file
 * let go is fetched again when needed.
 */
export class FileCache {
  private readonly files = new Map<string, LDrawFile | null>();
  private readonly used = new Map<string, number>();
  private weight = 0;
  /** Builds begun so far, and those under way; the first of those under way together lately. */
  private builds = 0;
  private building = 0;
  private since = 1;

  constructor(readonly budget: number) {}

  /** Starts a build: files it uses are kept over older ones. Its number. */
  begin(): number {
    if (this.building++ === 0) this.since = this.builds + 1;
    return ++this.builds;
  }

  /** Ends a build; the cache is trimmed once none is under way. */
  end() {
    this.building--;
    this.trim();
  }

  has(name: string): boolean {
    return this.files.has(name);
  }

  /** A file (undefined: not fetched), marked used by the latest build. */
  get(name: string): LDrawFile | null | undefined {
    const f = this.files.get(name);
    if (f !== undefined) this.used.set(name, this.builds);
    return f;
  }

  set(name: string, file: LDrawFile | null) {
    this.weight += weightOf(file) - (this.files.has(name) ? weightOf(this.files.get(name)) : 0);
    this.files.set(name, file);
    this.used.set(name, this.builds);
  }

  /** What the kept files weigh. */
  get size(): number {
    return this.weight;
  }

  /** Lets the files used longest ago go, if they weigh too much (see the class). */
  private trim() {
    if (this.building > 0 || this.weight <= this.budget) return;
    const gone: string[] = [];
    const oldest = [...this.used].sort((a, b) => a[1] - b[1]);
    for (const [name, when] of oldest) {
      if (this.weight <= this.budget * 0.75 || when >= this.since) break;
      this.weight -= weightOf(this.files.get(name));
      this.files.delete(name);
      this.used.delete(name);
      gone.push(name);
    }
    this.onTrim(gone);
  }

  /** Called with the names let go. */
  onTrim: (names: string[]) => void = () => {};
}
