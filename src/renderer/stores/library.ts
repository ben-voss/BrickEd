// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { defineStore } from "pinia";
import { computed, ref, shallowRef } from "vue";
import { LIBRARY_BASE, type LibraryStatus } from "@shared/ipc";
import { parseLDConfig } from "@core/ldraw/colors";
import type { ColorDef } from "@core/types";
import {
  host,
  libraryStatus,
  listExamples,
  rebrickableData,
  rebrickableStatus,
  setLibrary,
  setRebrickable,
  setUpdates,
  updatesStatus,
  type ModelEntry,
} from "../host";
import type { PartColourData, RebrickableStatus } from "@shared/rebrickable";
import type { UpdatesStatus } from "@shared/downloads";
import { partNumber } from "@core/document/partsList";
import type { Candidate } from "@core/flex/pathFile";
import { resetPartGraphics } from "../thumbnails";
import { useEditorStore } from "./editor";
import { basicShape } from "@core/document/replaceParts";
import { slopeShape } from "@core/document/replaceSlopes";

/** One entry of part-index.json (see buildPartIndex): description, file, flags. */
export interface PartInfo {
  d: string;
  f: string;
  /** "t" when unofficial */
  iU?: string;
  /** "t" when obsolete */
  iO?: string;
  /** "t" for an alias */
  iA?: string;
  /** "t" for a physical-colour part */
  iP?: string;
  /** "t" for a third-party part */
  iT?: string;
}

/**
 * The part index, colours and example models of the library, and which
 * library that is. Loaded once per window, and again when the library changes.
 */
export const useLibraryStore = defineStore("library", () => {
  const index = shallowRef<Record<string, PartInfo[]>>({});
  const colors = shallowRef<ColorDef[]>([]);
  const examples = shallowRef<ModelEntry[]>([]);
  const loaded = ref(false);
  /** Which library is in use; null until first loaded. */
  const status = shallowRef<LibraryStatus | null>(null);
  /** Goes up each time the parts are reloaded from another library (thumbnails and the preview start again). */
  const generation = ref(0);
  /** The part picked in the parts panel, shown in the part preview (file name, e.g. "3001.dat"). */
  const picked = ref<string | null>(localStorage.getItem("bricked.library.picked"));
  function pick(file: string | null) {
    picked.value = file;
    if (file) localStorage.setItem("bricked.library.picked", file);
    else localStorage.removeItem("bricked.library.picked");
  }
  const error = ref<string | null>(null);

  const categories = computed(() => Object.keys(index.value).sort((a, b) => a.localeCompare(b)));

  /**
   * Substitute parts (see core/document/substitutes): moved ones ("~Moved to",
   * the index's Moved category) and aliases ("="). The entries, and their
   * file names as references resolve them ("10.dat").
   */
  const substitutes = computed(() => {
    const entries = new Set<PartInfo>(index.value.Moved ?? []);
    for (const list of Object.values(index.value)) for (const p of list) if (p.iA) entries.add(p);
    return { entries, files: new Set([...entries].map((p) => `${p.f}.dat`.toLowerCase())) };
  });

  let loading: Promise<void> | null = null;
  function load(): Promise<void> {
    if (loaded.value) return Promise.resolve();
    loading ??= fetchAll().finally(() => (loading = null));
    return loading;
  }

  async function fetchAll() {
    try {
      error.value = null;
      status.value = await libraryStatus();
      if (!status.value.path) {
        index.value = {};
        colors.value = [];
        examples.value = [];
        error.value = "No LDraw library: set one up in Settings › Library.";
        loaded.value = true;
        return;
      }
      const [idx, ldconfig, models] = await Promise.all([
        fetch(`${LIBRARY_BASE}part-index`).then((r) => (r.ok ? r.json() : {})),
        fetch(`${LIBRARY_BASE}ldconfig`).then((r) => (r.ok ? r.text() : "")),
        listExamples(),
      ]);
      index.value = idx;
      colors.value = [...parseLDConfig(ldconfig).values()];
      examples.value = models;
      loaded.value = true;
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  }

  const colorOf = (code: number) => colors.value.find((c) => c.code === code);

  /**
   * Flexible parts in the library (not aliases), with full descriptions:
   * what a flexible part can count as, or be swapped for. (Loosely chosen:
   * the Editor reads each for what it is.)
   */
  const flexCandidates = computed<Candidate[]>(() => {
    const out: Candidate[] = [];
    for (const [category, list] of Object.entries(index.value))
      for (const p of list) {
        if (p.iA || !/pneumatic tube|flex-system hose|ribbed hose|braided|flexible/i.test(p.d)) continue;
        const description = p.d.toLowerCase().startsWith(category.toLowerCase()) ? p.d : `${category} ${p.d}`;
        out.push({ part: p.f.toLowerCase().endsWith(".dat") ? p.f : `${p.f}.dat`, description });
      }
    return out;
  });

  /**
   * The plain bricks, plates, tiles, baseplates, Technic bricks and plates
   * and slopes (see core/document/replaceParts
   * and replaceSlopes), as file names with full descriptions: official ones,
   * neither obsolete nor substitutes. Of each size the one to use comes
   * first: a plain brick or plate before one with a groove, a tile with a
   * groove before one without.
   */
  const basicParts = computed(() => {
    const out: { file: string; description: string; rank: number }[] = [];
    for (const category of ["Brick", "Plate", "Tile", "Baseplate", "Technic", "Slope"])
      for (const p of index.value[category] ?? []) {
        if (p.iU || p.iO || p.iA || p.iP || p.iT) continue;
        const description = p.d.toLowerCase().startsWith(category.toLowerCase()) ? p.d : `${category} ${p.d}`;
        if (!(category === "Slope" ? slopeShape(description, false) : basicShape(description, false))) continue;
        const rank = /without groove/i.test(description) ? 2 : /with groove/i.test(description) === (category === "Tile") ? 0 : 1;
        out.push({ file: p.f.toLowerCase().endsWith(".dat") ? p.f : `${p.f}.dat`, description, rank });
      }
    return out.sort((a, b) => a.rank - b.rank).map(({ file, description }) => ({ file, description }));
  });

  /**
   * Full description of a part file ("Brick 2 x 2"): the index stores
   * descriptions without their category name, so it is put back.
   */
  const descriptions = computed(() => {
    const m = new Map<string, string>();
    // An official part's description wins over an unofficial one's of the same name: the library serves the official file.
    const official = new Set<string>();
    for (const [category, list] of Object.entries(index.value)) {
      for (const p of list) {
        const key = p.f.toLowerCase().replace(/\.dat$/, "");
        if (p.iU && official.has(key)) continue;
        const d = p.d.toLowerCase().startsWith(category.toLowerCase()) ? p.d : `${category} ${p.d}`;
        m.set(key, d);
        if (!p.iU) official.add(key);
      }
    }
    return m;
  });
  const describe = (file: string) =>
    descriptions.value.get(
      file
        .trim()
        .replace(/\\/g, "/")
        .toLowerCase()
        .replace(/\.dat$/, ""),
    ) ?? "";

  /**
   * After the library changed (here, or in another window): reload the parts,
   * pictures and model. Reloads run one at a time, and a change already
   * loaded is skipped: in Electron a window hears about its own change twice
   * (the answer to its request, and main's broadcast to every window).
   */
  let reloads: Promise<void> = Promise.resolve();
  function reload(next: LibraryStatus): Promise<void> {
    const run = async () => {
      const current = status.value;
      if (current && next.generation <= current.generation) {
        if (next.generation === current.generation) status.value = next;
        return;
      }
      loaded.value = false;
      resetPartGraphics();
      await load();
      generation.value++;
      await useEditorStore().reloadLibrary();
    };
    const done = reloads.then(run);
    reloads = done.catch(() => {});
    return done;
  }

  /** Uses the library in `path` from now on (saved in settings). Throws with the reason if it can't. */
  async function change(path: string) {
    await reload(await setLibrary(path));
  }

  /** Reads which library is in use again, and reloads if it changed (after a download, say). */
  async function refresh() {
    await reload(await libraryStatus());
  }

  host.onLibraryChanged((s) => void reload(s));

  // ---- Rebrickable's data ----

  /** Which Rebrickable data is in use; null until first asked. */
  const rebrickable = shallowRef<RebrickableStatus | null>(null);
  /** Its summary: which colours each part was made in, BrickLink's numbers. Null until read (or if it can't be). */
  const partData = shallowRef<PartColourData | null>(null);

  /** Reads it (the server may still be unpacking it: this waits). */
  async function loadRebrickable() {
    try {
      rebrickable.value = await rebrickableStatus();
      partData.value = await rebrickableData();
      rebrickable.value = await rebrickableStatus();
    } catch (err) {
      console.warn("Rebrickable data:", err);
    }
  }
  let rebrickableLoad = loadRebrickable();
  /** The data once it has been read (as the window opens, it may still be): null if it can't be. */
  async function rebrickableReady(): Promise<PartColourData | null> {
    await rebrickableLoad;
    if (!partData.value) await (rebrickableLoad = loadRebrickable());
    return partData.value;
  }
  /** Reads Rebrickable's data again (after a download, say): its status at once, then the data. */
  async function refreshRebrickable() {
    rebrickable.value = await rebrickableStatus();
    await (rebrickableLoad = loadRebrickable());
  }
  host.onRebrickableChanged((s) => {
    if (!rebrickable.value || s.generation > rebrickable.value.generation) rebrickableLoad = loadRebrickable();
  });

  /** Uses the Rebrickable data in `path` from now on (null: the default folder). Throws with the reason if it can't. */
  async function changeRebrickable(path: string | null) {
    rebrickable.value = await setRebrickable(path);
    partData.value = await rebrickableData();
  }

  /** Whether LDraw's or Rebrickable's servers have newer files (see main/updates.ts); null until asked. */
  const updates = ref<UpdatesStatus | null>(null);
  let updatesTimer: ReturnType<typeof setTimeout> | null = null;
  /** Reads the checks for updates (asking starts those due, as BrickEd starts), and again while one runs. */
  async function loadUpdates() {
    try {
      updates.value = await updatesStatus();
    } catch {
      return;
    }
    if (updates.value.checking && !updatesTimer)
      updatesTimer = setTimeout(() => {
        updatesTimer = null;
        void loadUpdates();
      }, 1000);
  }
  /** Checks for updates now. Throws with the reason if it can't. */
  async function checkUpdates() {
    updates.value = { ...(updates.value ?? { enabled: true, library: null, rebrickable: null }), checking: true };
    try {
      updates.value = await setUpdates({ check: true });
    } catch (err) {
      await loadUpdates();
      throw err;
    }
  }
  /** Turns the checks as BrickEd starts on or off. */
  async function setCheckUpdates(enabled: boolean) {
    updates.value = await setUpdates({ enabled });
  }

  const partKey = (file: string) => partNumber(file.trim().replace(/\\/g, "/")).toLowerCase();
  /** The colours a part was made in (LDraw codes), or null when Rebrickable doesn't know the part (or isn't read yet). */
  function madeIn(file: string): ReadonlySet<number> | null {
    const codes = partData.value?.partColours[partKey(file)];
    return codes ? new Set(codes) : null;
  }

  /**
   * The parts made in a colour (LDraw code), by their number in lower case
   * ("3001", as partColours has them), or null without Rebrickable's data.
   * Worked out once a colour.
   */
  const madeInColour = computed(() => {
    void partData.value;
    return new Map<number, ReadonlySet<string>>();
  });
  function partsMadeIn(code: number): ReadonlySet<string> | null {
    const data = partData.value;
    if (!data) return null;
    let parts = madeInColour.value.get(code);
    if (!parts) {
      const found = new Set<string>();
      for (const [part, codes] of Object.entries(data.partColours)) if (codes.includes(code)) found.add(part);
      madeInColour.value.set(code, (parts = found));
    }
    return parts;
  }

  return {
    index,
    flexCandidates,
    basicParts,
    colors,
    examples,
    loaded,
    error,
    status,
    generation,
    picked,
    pick,
    categories,
    substitutes,
    load,
    reload,
    refresh,
    change,
    colorOf,
    describe,
    rebrickable,
    partData,
    changeRebrickable,
    refreshRebrickable,
    updates,
    loadUpdates,
    checkUpdates,
    setCheckUpdates,
    madeIn,
    partKey,
    partsMadeIn,
    rebrickableReady,
  };
});
