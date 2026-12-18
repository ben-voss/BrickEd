// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The files opened or saved lately, newest first, for the Start page. The app
 * keeps them in its data folder (main/recentFiles.ts); the browser, which has
 * no paths to open again, keeps each file's contents too (renderer/host.ts).
 */
export interface RecentFile {
  /** Its file's path, `example:` and a library model's id, or `name:` and a name (a file the browser opened). */
  key: string;
  name: string;
  /** Absolute path, or null (an example, or a file the browser opened). */
  path: string | null;
  /** A library model's id, for an example opened from the library. */
  example?: string;
  /** When it was last opened or saved (ms since 1970). */
  at: number;
  /** It's gone: the file was moved or deleted (filled in when the list is read). */
  missing?: boolean;
  /** A picture of it, from its main 3D view as it was last left: an image data URL. */
  thumbnail?: string;
}

/** Thumbnails are small pictures: anything larger, or not an image, is not kept. */
export const THUMBNAIL_MAX_LENGTH = 200_000;
export const validThumbnail = (v: unknown): v is string =>
  typeof v === "string" && v.length <= THUMBNAIL_MAX_LENGTH && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v);

/** The list with `key`'s thumbnail set (unchanged when there is no such entry). */
export function setThumbnail(list: readonly RecentFile[], key: string, thumbnail: string): RecentFile[] {
  return list.map((r) => (r.key === key ? { ...r, thumbnail } : r));
}

/** How many the Start page lists. */
export const RECENT_KEPT = 12;

/** The key of a file: by path when it has one, else the example it came from, else its name. */
export function recentKey(path: string | null, name: string, example?: string): string {
  if (path) return path;
  if (example) return `example:${example}`;
  return `name:${name}`;
}

/** The list with `entry` first (in place of an older entry for the same file, whose thumbnail it keeps), at most `kept` long. */
export function addRecent(list: readonly RecentFile[], entry: RecentFile, kept = RECENT_KEPT): RecentFile[] {
  const old = list.find((r) => r.key === entry.key);
  const first = old?.thumbnail && !entry.thumbnail ? { ...entry, thumbnail: old.thumbnail } : entry;
  return [first, ...list.filter((r) => r.key !== entry.key)].slice(0, kept);
}

/** A list read from storage, keeping only entries of the right shape. */
export function validRecent(value: unknown): RecentFile[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (r): r is RecentFile =>
      !!r &&
      typeof r === "object" &&
      typeof r.key === "string" &&
      typeof r.name === "string" &&
      (r.path === null || typeof r.path === "string") &&
      (r.example === undefined || typeof r.example === "string") &&
      typeof r.at === "number" &&
      (r.thumbnail === undefined || validThumbnail(r.thumbnail)),
  );
}
