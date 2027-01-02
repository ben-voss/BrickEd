// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import {
  LIBRARY_BASE,
  type ExportCompanion,
  type ExportFilter,
  type LibraryStatus,
  type MenuCommand,
  type MenuState,
  type OpenedFile,
  type SaveAnswer,
  type WindowState,
} from "@shared/ipc";
import { baseName, fillName } from "@shared/exportName";
import type { PartColourData, RebrickableStatus } from "@shared/rebrickable";
import type { Download, DownloadSource, UpdatesStatus } from "@shared/downloads";
import { findViewState, putViewState, type ViewState, type ViewStateEntry } from "@shared/viewState";
import { addRecent, recentKey, setThumbnail, validRecent, validThumbnail, type RecentFile } from "@shared/recent";

/**
 * What the editor needs from its surroundings, for Electron and for the
 * browser. Electron goes through the preload bridge (native dialogs, menus,
 * the file system); the browser uses file inputs, downloads and an in-app
 * menu bar.
 */
export interface Host {
  readonly kind: "electron" | "web";
  open(): Promise<OpenedFile | null>;
  /** Writes the file (asking for a location when `path` is null). Resolves to its path, or null if cancelled. */
  save(path: string | null, suggestedName: string, text: string): Promise<string | null>;
  /**
   * Writes an exported file (a parts list, an image, a 3D model...), and any
   * companions beside it with its base name: a save dialog, or downloads in
   * the browser. Its path or name, or null if cancelled.
   */
  exportFile(
    suggestedName: string,
    data: string | Uint8Array,
    filter: ExportFilter,
    companions?: ExportCompanion[],
  ): Promise<string | null>;
  /** A PDF of an HTML document (Electron), or null where there is none: the browser prints it instead (see printHtml). */
  readonly htmlToPdf: ((html: string) => Promise<Uint8Array>) | null;
  setWindowState(state: WindowState): void;
  /** Enables the native menu's items to match (Electron; the browser's menu bar reads the store itself). */
  setMenuState(state: MenuState): void;
  /** Asks whether to save a document's changes before closing it. */
  askSave(name: string): Promise<SaveAnswer>;
  onMenu(handler: (command: MenuCommand) => void): void;
  onOpenFile(handler: (file: OpenedFile) => void): void;
  onCloseRequest(handler: () => Promise<boolean>): void;
  /** A native folder picker (Electron), or null where there is none (the browser can't name folders on the server). */
  readonly chooseFolder: ((title: string, start: string | null) => Promise<string | null>) | null;
  /** Another window changed the library (Electron). */
  onLibraryChanged(handler: (status: LibraryStatus) => void): void;
  /** A native picker for Rebrickable's data (Electron), or null (the browser can't name files on the server). */
  readonly chooseFile: ((title: string, start: string | null, filter: ExportFilter) => Promise<string | null>) | null;
  /** Shows a file or folder in Finder, selected (Electron), or null where there is none (the browser can't). */
  readonly showInFolder: ((path: string) => void) | null;
  /** Another window chose other Rebrickable data (Electron). */
  onRebrickableChanged(handler: (status: RebrickableStatus) => void): void;
  /** How a file was left, if its text is unchanged since (see shared/viewState). */
  getViewState(key: string, hash: string): Promise<ViewState | null>;
  /** Keeps how a file is left: in the app's data folder (Electron), or the browser's storage. */
  putViewState(entry: ViewStateEntry): void;
  /** The files opened and saved lately, newest first (see shared/recent). */
  recentFiles(): Promise<RecentFile[]>;
  /** Notes a file opened or saved (the browser keeps its contents, having no path to read it from again). Its key in the list. */
  addRecent(file: OpenedFile): string;
  /** A picture of a recent file (an image data URL). */
  setRecentThumbnail(key: string, thumbnail: string): void;
  /** Reads a recent file again. Throws when it can't be had. */
  openRecent(r: RecentFile): Promise<OpenedFile>;
  /** Forgets a recent file, or all of them (no key). */
  forgetRecent(key?: string): Promise<void>;
  /** The recent files changed (in this window or, in Electron, another). */
  onRecentChanged(handler: () => void): void;
  /**
   * BrickEd draws the window's title bar itself (Electron on a Mac, beside the
   * traffic lights): its name, the open file's and Settings go there, not in the toolbar.
   */
  readonly ownTitleBar: boolean;
  /** The window went into or out of full screen (Electron). */
  onFullScreen(handler: (full: boolean) => void): void;
}

/** Which Rebrickable data is in use, and whether it has been read yet. */
export async function rebrickableStatus(): Promise<RebrickableStatus> {
  const r = await fetch(`${LIBRARY_BASE}rebrickable`);
  if (!r.ok) throw new Error(`Couldn't read the Rebrickable settings (${r.status})`);
  return r.json();
}

/** Uses Rebrickable's data from `path` (null: the default folder). Throws with the reason when it can't. */
export async function setRebrickable(path: string | null): Promise<RebrickableStatus> {
  const r = await fetch(`${LIBRARY_BASE}rebrickable`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  const body = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
  return body;
}

/** Rebrickable's data, summarised (waits while the server reads it). Null when it can't be read. */
export async function rebrickableData(): Promise<PartColourData | null> {
  const r = await fetch(`${LIBRARY_BASE}rebrickable/data`);
  return r.ok ? r.json() : null;
}

/** Which library is in use (both shells serve /api/library). */
export async function libraryStatus(): Promise<LibraryStatus> {
  const r = await fetch(`${LIBRARY_BASE}library`);
  if (!r.ok) throw new Error(`Couldn't read the library settings (${r.status})`);
  return r.json();
}

/** Switches to the library in `path` and saves it in settings. Throws with the reason when it can't be used. */
export async function setLibrary(path: string): Promise<LibraryStatus> {
  const r = await fetch(`${LIBRARY_BASE}library`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  const body = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
  return body;
}

/**
 * A source's download under way, or the last one, with when the next may be
 * into `path` (both shells download in the server: see main/downloads.ts).
 */
export async function downloadStatus(source: DownloadSource, path?: string): Promise<Download> {
  const r = await fetch(`${LIBRARY_BASE}${source}/download${path ? `?path=${encodeURIComponent(path)}` : ""}`);
  if (!r.ok) throw new Error(`Couldn't read the download (${r.status})`);
  return r.json();
}

/** Starts downloading a source's files (by id) into `path`, to use once done. Throws with the reason when it can't start. */
export async function startDownload(source: DownloadSource, path: string, files: string[]): Promise<Download> {
  const r = await fetch(`${LIBRARY_BASE}${source}/download`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, files }),
  });
  const body = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
  return body;
}

/** The checks for newer files on LDraw's and Rebrickable's servers (asking starts those due, as BrickEd starts: see main/updates.ts). */
export async function updatesStatus(): Promise<UpdatesStatus> {
  const r = await fetch(`${LIBRARY_BASE}library/updates`);
  if (!r.ok) throw new Error(`Couldn't read the checks for updates (${r.status})`);
  return r.json();
}

/** Checks for updates now (`check`), or turns the checks as BrickEd starts on or off. */
export async function setUpdates(request: { check?: true; enabled?: boolean }): Promise<UpdatesStatus> {
  const r = await fetch(`${LIBRARY_BASE}library/updates`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  const body = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
  return body;
}

/** Stops a source's download under way. */
export async function stopDownload(source: DownloadSource): Promise<Download> {
  const r = await fetch(`${LIBRARY_BASE}${source}/download/stop`, { method: "POST" });
  return r.json();
}

/** Which of these files (normalised names) the library has: for Studio imports, whose subpart copies are only used where it hasn't. */
export async function libraryHas(names: string[]): Promise<Set<string>> {
  const r = await fetch(`${LIBRARY_BASE}ldraw/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ names }),
  });
  if (!r.ok) return new Set();
  const { files } = (await r.json()) as { files: Record<string, unknown> };
  return new Set(names.filter((n) => files[n]));
}

/** Library files' text (normalised names; null for those it hasn't), for reading substitute parts. */
export async function libraryTexts(names: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>(names.map((n) => [n, null]));
  if (names.length === 0) return out;
  const r = await fetch(`${LIBRARY_BASE}ldraw/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ names }),
  });
  if (!r.ok) return out;
  const { files } = (await r.json()) as { files: Record<string, { text?: string } | null> };
  for (const n of names) out.set(n, files[n]?.text ?? null);
  return out;
}

export interface ModelEntry {
  id: string;
  label: string;
  size: number;
}

/** Example models in the library folder (both shells serve them under /api/). */
export async function listExamples(): Promise<ModelEntry[]> {
  const r = await fetch(`${LIBRARY_BASE}models`);
  return r.ok ? r.json() : [];
}

export function readExample(entry: ModelEntry): Promise<OpenedFile> {
  return readExampleById(entry.id, entry.label.split("/").pop() ?? entry.label);
}

async function readExampleById(id: string, name: string): Promise<OpenedFile> {
  const r = await fetch(`${LIBRARY_BASE}model?id=${encodeURIComponent(id)}`);
  if (!r.ok) throw new Error(`Couldn't read ${name}: it isn't in the library now.`);
  return { path: null, name, text: await r.text(), example: id };
}

function electronHost(api: NonNullable<Window["bricked"]>): Host {
  return {
    kind: "electron",
    open: () => api.openDialog(),
    save: (path, name, text) => api.save(path, name, text),
    exportFile: (name, data, filter, companions) => api.exportFile(name, data, filter, companions),
    htmlToPdf: (html) => api.htmlToPdf(html),
    setWindowState: (s) => api.setWindowState(s),
    setMenuState: (s) => api.setMenuState(s),
    askSave: (name) => api.askSave(name),
    onMenu: (h) => api.onMenu(h),
    onOpenFile: (h) => api.onOpenFile(h),
    onCloseRequest: (h) => api.onCloseRequest(h),
    chooseFolder: (title, start) => api.chooseFolder(title, start),
    chooseFile: (title, start, filter) => api.chooseFile(title, start, filter),
    showInFolder: (path) => api.showInFolder(path),
    onRebrickableChanged: (h) => api.onRebrickableChanged(h),
    onLibraryChanged: (h) => api.onLibraryChanged(h),
    getViewState: (key, hash) => api.getViewState(key, hash),
    putViewState: (entry) => api.putViewState(entry),
    recentFiles: () => api.recentFiles(),
    addRecent: (f) => {
      api.addRecent(f.path, f.name, f.example);
      return recentKey(f.path, f.name, f.example);
    },
    setRecentThumbnail: (key, thumbnail) => api.setRecentThumbnail(key, thumbnail),
    openRecent: async (r) => {
      if (r.example && !r.path) return readExampleById(r.example, r.name);
      if (!r.path) throw new Error(`Couldn't open ${r.name}.`);
      try {
        return await api.readFile(r.path);
      } catch {
        throw new Error(`Couldn't open ${r.name}: it isn't at ${r.path} now.`);
      }
    },
    forgetRecent: (key) => api.forgetRecent(key),
    onRecentChanged: (h) => api.onRecentChanged(h),
    ownTitleBar: navigator.platform.startsWith("Mac"),
    onFullScreen: (h) => api.onFullScreen(h),
  };
}

// ---- The browser's recent files ----
// The list is in localStorage; the files themselves (which the browser can't read again
// from a path) in IndexedDB, as they can be large. Examples are read from the library.

const WEB_RECENT = "bricked.recent";
const RECENT_DB = "bricked-recent";
const RECENT_STORE = "files";

interface StoredFile {
  text: string;
  data?: Uint8Array;
}

function webRecentList(): RecentFile[] {
  try {
    return validRecent(JSON.parse(localStorage.getItem(WEB_RECENT) ?? "[]"));
  } catch {
    return [];
  }
}

function setWebRecentList(list: RecentFile[]) {
  try {
    localStorage.setItem(WEB_RECENT, JSON.stringify(list));
  } catch {
    // Storage full or off: the Start page lists what it can.
  }
}

let recentDb: Promise<IDBDatabase> | null = null;
function openRecentDb(): Promise<IDBDatabase> {
  return (recentDb ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(RECENT_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(RECENT_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

/** Runs one request on the files' store, resolving to its result. */
async function recentStore<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openRecentDb();
  return new Promise((resolve, reject) => {
    const req = f(db.transaction(RECENT_STORE, mode).objectStore(RECENT_STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function webRecent() {
  const handlers: (() => void)[] = [];
  const changed = () => handlers.forEach((h) => h());
  return {
    recentFiles: async (): Promise<RecentFile[]> => {
      const list = webRecentList();
      const stored = new Set(await recentStore("readonly", (s) => s.getAllKeys()).catch(() => [] as IDBValidKey[]));
      return list.map((r) => (!r.example && !stored.has(r.key) ? { ...r, missing: true } : r));
    },
    addRecent: (f: OpenedFile): string => {
      const key = recentKey(null, f.name, f.example);
      const entry: RecentFile = { key, name: f.name, path: null, at: Date.now() };
      if (f.example) entry.example = f.example;
      const before = webRecentList();
      const after = addRecent(before, entry);
      setWebRecentList(after);
      const dropped = before.filter((r) => !after.some((a) => a.key === r.key)).map((r) => r.key);
      void (async () => {
        try {
          if (!f.example) {
            const file: StoredFile = f.data ? { text: "", data: f.data } : { text: f.text };
            await recentStore("readwrite", (s) => s.put(file, key));
          }
          for (const k of dropped) await recentStore("readwrite", (s) => s.delete(k));
        } catch {
          // Storage full or off: the file is listed, and says it can't be opened.
        }
        changed();
      })();
      return key;
    },
    setRecentThumbnail: (key: string, thumbnail: string) => {
      if (!validThumbnail(thumbnail)) return;
      setWebRecentList(setThumbnail(webRecentList(), key, thumbnail));
      changed();
    },
    openRecent: async (r: RecentFile): Promise<OpenedFile> => {
      if (r.example) return readExampleById(r.example, r.name);
      const file = await recentStore<StoredFile | undefined>("readonly", (s) => s.get(r.key)).catch(() => undefined);
      if (!file) throw new Error(`Couldn't open ${r.name}: the browser no longer has it. Open it from its file again.`);
      return file.data ? { path: null, name: r.name, text: "", data: file.data } : { path: null, name: r.name, text: file.text };
    },
    forgetRecent: async (key?: string) => {
      const list = webRecentList();
      const gone = key === undefined ? list.map((r) => r.key) : [key];
      setWebRecentList(list.filter((r) => !gone.includes(r.key)));
      try {
        if (key === undefined) await recentStore("readwrite", (s) => s.clear());
        else await recentStore("readwrite", (s) => s.delete(key));
      } catch {
        // Nothing kept.
      }
      changed();
    },
    onRecentChanged: (h: () => void) => void handlers.push(h),
  };
}

/** The browser keeps fewer files' states than the app: its storage is small. */
const WEB_VIEW_STATES = "bricked.viewStates";
const WEB_VIEW_STATES_KEPT = 20;

function webViewStates(): ViewStateEntry[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(WEB_VIEW_STATES) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Downloads text as a file (the browser's save). */
function download(name: string, data: string | Uint8Array): string {
  const a = document.createElement("a");
  const type = typeof data === "string" ? "text/plain" : "application/octet-stream";
  a.href = URL.createObjectURL(new Blob([data as BlobPart], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return name;
}

function webHost(): Host {
  const openHandlers: ((f: OpenedFile) => void)[] = [];
  /** Documents with unsaved changes: leaving the page asks first. */
  let unsaved = 0;
  const readFile = async (file: File): Promise<OpenedFile> =>
    /\.io$/i.test(file.name)
      ? { path: null, name: file.name, text: "", data: new Uint8Array(await file.arrayBuffer()) }
      : { path: null, name: file.name, text: await file.text() };
  // Drop a model anywhere to open it.
  window.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
  });
  window.addEventListener("drop", async (e) => {
    const f = e.dataTransfer?.files[0];
    if (!f) return;
    e.preventDefault();
    const opened = await readFile(f);
    for (const h of openHandlers) h(opened);
  });
  return {
    kind: "web",
    ownTitleBar: false,
    onFullScreen: () => {},
    open: () =>
      new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".ldr,.mpd,.dat,.io";
        input.onchange = async () => resolve(input.files?.[0] ? await readFile(input.files[0]) : null);
        input.oncancel = () => resolve(null);
        input.click();
      }),
    save: async (_path, name, text) => download(name, text),
    exportFile: async (name, data, _filter, companions = []) => {
      const base = baseName(name);
      download(name, fillName(data, base));
      for (const c of companions) download(`${base}${c.suffix ?? ""}.${c.extension}`, fillName(c.data, base));
      return name;
    },
    htmlToPdf: null,
    setWindowState: (s) => {
      document.title = s.title ? `${s.dirty ? "● " : ""}${s.title} — BrickEd` : "BrickEd";
      unsaved = s.unsaved.length;
    },
    setMenuState: () => {},
    // The browser has no three-way question: OK discards, Cancel keeps the tab open.
    askSave: async (name) => (window.confirm(`Discard the unsaved changes to ${name}?`) ? "discard" : "cancel"),
    onMenu: () => {},
    onOpenFile: (h) => openHandlers.push(h),
    onCloseRequest: () => {
      window.addEventListener("beforeunload", (e) => {
        if (unsaved > 0) e.preventDefault();
      });
    },
    chooseFolder: null,
    chooseFile: null,
    showInFolder: null,
    onRebrickableChanged: () => {},
    onLibraryChanged: () => {},
    getViewState: async (key, hash) => findViewState(webViewStates(), key, hash),
    putViewState: (entry) => {
      try {
        localStorage.setItem(WEB_VIEW_STATES, JSON.stringify(putViewState(webViewStates(), entry, WEB_VIEW_STATES_KEPT)));
      } catch {
        // Storage full or off: the file opens as it would anyway.
      }
    },
    ...webRecent(),
  };
}

export const host: Host = window.bricked ? electronHost(window.bricked) : webHost();
