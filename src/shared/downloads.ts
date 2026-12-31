// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * What BrickEd can download for the user, the pages it is offered on (to
 * download it by hand), and what downloading reports
 * (main/downloads.ts):
 *
 * - `library`: LDraw's two library zips, which BrickEd reads as they are
 *   (main/library/LibraryService.ts);
 * - `rebrickable`: the zip of all of Rebrickable's download tables, which
 *   BrickEd reads as it is (main/rebrickable).
 */

export type DownloadSource = "library" | "rebrickable";

export interface DownloadFile {
  /** Which one, within its source. */
  id: string;
  /** Its file name, in the folder. */
  file: string;
  /** Where it is downloaded from. */
  url: string;
  /** What it holds. */
  label: string;
  /** Whether it can be left out. */
  optional?: boolean;
}

export interface DownloadInfo {
  files: readonly DownloadFile[];
  /** The pages that offer them, to download them by hand. */
  pages: readonly { name: string; url: string }[];
  /** About how big they are, together. */
  size: string;
  /** How long to wait between downloads, ms (0: as often as asked). */
  interval: number;
}

const DAY = 24 * 60 * 60 * 1000;

/** LDraw's library zips. */
export const LIBRARY_ZIPS: readonly DownloadFile[] = [
  {
    id: "official",
    file: "complete.zip",
    url: "https://library.ldraw.org/library/updates/complete.zip",
    label: "The official parts (about 140 MB)",
  },
  {
    id: "unofficial",
    file: "ldrawunf.zip",
    url: "https://library.ldraw.org/library/unofficial/ldrawunf.zip",
    label: "The unofficial parts (about 70 MB, newer parts not yet checked)",
    optional: true,
  },
];

/**
 * Rebrickable's downloads: all its tables in one zip (BrickEd reads only
 * some of them: see main/rebrickable/summarise.ts).
 */
export const REBRICKABLE_ZIP: readonly DownloadFile[] = [
  {
    id: "all",
    file: "all_downloads.zip",
    url: "https://cdn.rebrickable.com/media/downloads/all_downloads.zip",
    label: "All of Rebrickable's tables: parts, colours, sets and more (about 21 MB)",
  },
];

export const DOWNLOADS: Record<DownloadSource, DownloadInfo> = {
  library: {
    files: LIBRARY_ZIPS,
    pages: [
      { name: "LDraw Parts Updates", url: "https://library.ldraw.org/updates" },
      { name: "LDraw Parts Tracker", url: "https://library.ldraw.org/tracker" },
    ],
    size: "about 210 MB",
    interval: 0,
  },
  rebrickable: {
    files: REBRICKABLE_ZIP,
    pages: [{ name: "Rebrickable Downloads", url: "https://rebrickable.com/downloads/" }],
    size: "about 21 MB",
    // Rebrickable asks that its downloads be fetched at most once a day.
    interval: DAY,
  },
};

/** One file of a download: how far it has got, and, once done, what became of it. */
export interface DownloadProgress {
  id: string;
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
  /** Where the file it replaced was kept. */
  backup?: string;
  error?: string;
}

/** A download into a folder (the last one, while the app runs). */
export interface Download {
  state: "idle" | "running" | "done" | "error" | "stopped";
  /** The folder downloaded into. */
  path: string | null;
  files: DownloadProgress[];
  /** Why it stopped, when it failed. */
  error?: string;
  /** When another may be started (ms since 1970), if not yet: for Rebrickable, a day after the last. */
  nextAllowed?: number | null;
}

/** A downloadable file in the folder in use: its size and when it was saved there. */
export interface DownloadedFile {
  id: string;
  file: string;
  size: number;
  modified: number;
}
