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
import { findViewState, putViewState, type ViewState, type ViewStateEntry } from "@shared/viewState";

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
  /** Another window chose other Rebrickable data (Electron). */
  onRebrickableChanged(handler: (status: RebrickableStatus) => void): void;
  /** How a file was left, if its text is unchanged since (see shared/viewState). */
  getViewState(key: string, hash: string): Promise<ViewState | null>;
  /** Keeps how a file is left: in the app's data folder (Electron), or the browser's storage. */
  putViewState(entry: ViewStateEntry): void;
}

/** Which Rebrickable data is in use, and whether it has been read yet. */
export async function rebrickableStatus(): Promise<RebrickableStatus> {
  const r = await fetch(`${LIBRARY_BASE}rebrickable`);
  if (!r.ok) throw new Error(`Couldn't read the Rebrickable settings (${r.status})`);
  return r.json();
}

/** Uses Rebrickable's data from `path` (null: the copy shipped with BrickEd). Throws with the reason when it can't. */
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

export async function readExample(entry: ModelEntry): Promise<OpenedFile> {
  const r = await fetch(`${LIBRARY_BASE}model?id=${encodeURIComponent(entry.id)}`);
  if (!r.ok) throw new Error(`Could not read ${entry.label}`);
  return { path: null, name: entry.label.split("/").pop() ?? entry.label, text: await r.text() };
}

function electronHost(api: NonNullable<Window["bricked"]>): Host {
  return {
    kind: "electron",
    open: () => api.openDialog(),
    save: (path, name, text) => api.save(path, name, text),
    exportFile: (name, data, filter, companions) => api.exportFile(name, data, filter, companions),
    setWindowState: (s) => api.setWindowState(s),
    setMenuState: (s) => api.setMenuState(s),
    askSave: (name) => api.askSave(name),
    onMenu: (h) => api.onMenu(h),
    onOpenFile: (h) => api.onOpenFile(h),
    onCloseRequest: (h) => api.onCloseRequest(h),
    chooseFolder: (title, start) => api.chooseFolder(title, start),
    chooseFile: (title, start, filter) => api.chooseFile(title, start, filter),
    onRebrickableChanged: (h) => api.onRebrickableChanged(h),
    onLibraryChanged: (h) => api.onLibraryChanged(h),
    getViewState: (key, hash) => api.getViewState(key, hash),
    putViewState: (entry) => api.putViewState(entry),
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
      for (const c of companions) download(`${base}.${c.extension}`, fillName(c.data, base));
      return name;
    },
    setWindowState: (s) => {
      document.title = `${s.dirty ? "● " : ""}${s.title} — BrickEd`;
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
  };
}

export const host: Host = window.bricked ? electronHost(window.bricked) : webHost();
