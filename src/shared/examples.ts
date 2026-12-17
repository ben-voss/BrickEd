// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/** An example model in the library's models folders (GET /api/models). */
export interface ExampleEntry {
  id: string;
  /** "folder/file.ldr", the folder being the models folder's parent (e.g. "library"). */
  label: string;
}

export interface ExampleGroup<T extends ExampleEntry> {
  /** The folder the examples come from. */
  name: string;
  items: { entry: T; name: string }[];
}

/**
 * Examples grouped by folder, for File > Open Example (native and in-app
 * menus): the library's own models first, then the rest by name.
 */
export function groupExamples<T extends ExampleEntry>(entries: readonly T[]): ExampleGroup<T>[] {
  const groups = new Map<string, ExampleGroup<T>>();
  for (const entry of entries) {
    const slash = entry.label.indexOf("/");
    const folder = slash < 0 ? "" : entry.label.slice(0, slash);
    const name = entry.label.slice(slash + 1);
    let g = groups.get(folder);
    if (!g) groups.set(folder, (g = { name: folder === "library" ? "Library" : folder, items: [] }));
    g.items.push({ entry, name });
  }
  return [...groups.values()].sort((a, b) => (a.name === "Library" ? -1 : b.name === "Library" ? 1 : a.name.localeCompare(b.name)));
}
