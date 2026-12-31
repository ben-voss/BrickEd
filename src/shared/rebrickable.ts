// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { DownloadedFile } from "./downloads";

/**
 * What BrickEd takes from Rebrickable's downloads (rebrickable.com/downloads),
 * summarised by src/main/rebrickable: served as GET /api/rebrickable/data.
 */
export interface PartColourData {
  source: {
    /** The zip or folder read. */
    path: string;
    /** When that file was last changed (ms since 1970): about when Rebrickable made it. */
    modified: number;
  };
  /** LDraw colour code -> BrickLink colour id. */
  bricklinkColours: Record<number, number>;
  /** LDraw part number (lower case, no ".dat") -> the LDraw colour codes it was made in. */
  partColours: Record<string, number[]>;
  /** LDraw part number -> BrickLink item number, where they differ. */
  bricklinkParts: Record<string, string>;
  /** LDraw part number -> [how many sets it is in, the first set's year, the last's]. Empty without the set tables. */
  partSets: Record<string, [number, number, number]>;
}

/** GET /api/rebrickable (POST { path } to use another file; { path: null } for the default folder). */
export interface RebrickableStatus {
  /** The zip or folder in use: the saved one, else the default folder. */
  path: string;
  /** The one saved in settings.json, if any. */
  saved: string | null;
  /** The folder BrickEd downloads the data into, used when no other is chosen. */
  defaultPath: string;
  /**
   * The folder its zip is downloaded into to update it: the folder in use, or
   * the one holding the all_downloads.zip in use. Null for other data (a zip
   * of another name), which BrickEd can't update.
   */
  folder: string | null;
  /** Rebrickable's zip in that folder, if there. */
  files: DownloadedFile[];
  /** `none`: there is no data yet (nothing chosen, nothing downloaded). */
  state: "none" | "loading" | "ready" | "error";
  error: string | null;
  /** When the data in use was made (its file's date), once ready. */
  modified: number | null;
  /** How many parts have colours, once ready. */
  parts: number;
  /** Goes up each time the data changes, so pages know to fetch it again. */
  generation: number;
}
