// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";
import { findViewState, putViewState, type ViewState, type ViewStateEntry } from "@shared/viewState";

/**
 * How documents were left (see shared/viewState), in view-state.json in the
 * app's data folder: the most recent files', each with its file's
 * fingerprint. Read once, then kept in memory; written on each change.
 */
export class ViewStates {
  private entries: ViewStateEntry[] | null = null;

  constructor(private readonly file: string) {}

  static in(folder: string) {
    return new ViewStates(path.join(folder, "view-state.json"));
  }

  get(key: string, hash: string): ViewState | null {
    return findViewState(this.read(), key, hash);
  }

  put(entry: ViewStateEntry) {
    if (typeof entry?.key !== "string" || typeof entry.hash !== "string" || entry.state?.version !== 1) return;
    this.entries = putViewState(this.read(), entry);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      // Write beside it, then move it in place: a crash mid-write leaves the old file.
      const temp = `${this.file}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(this.entries));
      fs.renameSync(temp, this.file);
    } catch {
      // Not worth troubling anyone over: the documents open as they would anyway.
    }
  }

  private read(): ViewStateEntry[] {
    if (this.entries) return this.entries;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      this.entries = Array.isArray(parsed) ? parsed : [];
    } catch {
      this.entries = [];
    }
    return this.entries;
  }
}
