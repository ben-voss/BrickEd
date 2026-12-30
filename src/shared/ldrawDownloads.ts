// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * LDraw's two library downloads, which BrickEd reads as they are (see
 * main/library/LibraryService.ts), the pages they are offered on, and what
 * downloading them reports (main/library/LibraryDownloads.ts).
 */

export type LibraryZipId = "official" | "unofficial";

export interface LibraryZip {
  id: LibraryZipId;
  /** Its file name, in the library folder. */
  file: string;
  /** Where it is downloaded from. */
  url: string;
  /** The page that offers it, to download it by hand. */
  page: string;
  /** What the page is called. */
  pageName: string;
  /** What it holds. */
  label: string;
}

export const LIBRARY_ZIPS: readonly LibraryZip[] = [
  {
    id: "official",
    file: "complete.zip",
    url: "https://library.ldraw.org/library/updates/complete.zip",
    page: "https://library.ldraw.org/updates",
    pageName: "LDraw Parts Updates",
    label: "The official parts",
  },
  {
    id: "unofficial",
    file: "ldrawunf.zip",
    url: "https://library.ldraw.org/library/unofficial/ldrawunf.zip",
    page: "https://library.ldraw.org/tracker",
    pageName: "LDraw Parts Tracker",
    label: "The unofficial parts",
  },
];

/** One zip of a download: how far it has got, and, once done, what became of it. */
export interface LibraryZipProgress {
  id: LibraryZipId;
  file: string;
  /** Bytes received, and expected (null if the server didn't say). */
  received: number;
  total: number | null;
  state: "waiting" | "downloading" | "checking" | "done" | "error" | "stopped";
  /**
   * Once done: `new` (there was none), `updated` (it had changed: the old one
   * is in `backup`), or `unchanged` (the one there is the latest).
   */
  result?: "new" | "updated" | "unchanged";
  /** Where the zip it replaced was kept. */
  backup?: string;
  error?: string;
}

/** A download of the library's zips into a folder (the last one, while the app runs). */
export interface LibraryDownload {
  state: "idle" | "running" | "done" | "error" | "stopped";
  /** The folder downloaded into. */
  path: string | null;
  files: LibraryZipProgress[];
  /** Why it stopped, when it failed. */
  error?: string;
}

/** A library zip in the folder in use: its size and when it was saved there. */
export interface LibraryZipFile {
  id: LibraryZipId;
  file: string;
  size: number;
  modified: number;
}
