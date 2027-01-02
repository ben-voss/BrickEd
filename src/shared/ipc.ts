// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { DownloadedFile } from "./downloads";
import type { PanelCommand } from "./panels";
import type { RebrickableStatus } from "./rebrickable";
import type { RecentFile } from "./recent";
import type { ViewState, ViewStateEntry } from "./viewState";

/**
 * Contract between the Electron main process and the renderer, exposed by the
 * preload script as `window.bricked`. In the browser build it is absent and
 * the renderer uses its web host instead (see renderer/host.ts).
 */

/** Commands the native menu sends to the focused window. */
export type MenuCommand =
  | "new"
  | "open"
  | "close"
  | "save"
  | "save-as"
  | "undo"
  | "redo"
  | "cut"
  | "copy"
  | "paste"
  | "delete"
  | "select-all"
  | "select-none"
  | "select-invert"
  | "select-same-colour"
  | "select-same-part"
  | "select-same-both"
  | "select-connected"
  | "hide-selected"
  | "hide-others"
  | "show-all"
  | "frame"
  | "frame-selection"
  | "toggle-orthographic"
  | "export-image"
  | "export-gltf"
  | "export-obj"
  | "export-studio"
  | "export-parts-csv"
  | "export-bricklink"
  | "export-instructions"
  | "submodel-new"
  | "submodel-from-selection"
  | "submodel-inline"
  | "replace-substitutes"
  | "straighten-rotations"
  | "replace-parts"
  | "steps-all"
  | "step-first"
  | "step-previous"
  | "step-next"
  | "step-last"
  | "step-insert-after"
  | "step-insert-before"
  | "step-remove"
  | "step-move-here"
  | "step-move-previous"
  | "step-move-next"
  | "step-fade"
  | "step-numbering"
  | "pick-pivot"
  | "clear-pivot"
  | "reset-layout"
  | "layout-single"
  | "layout-top-side"
  | "add-view"
  | "settings"
  | "help"
  | "help-keys"
  | "about"
  | "start-page"
  | PanelCommand;

/** Whether a menu command can act now (and, for a setting, whether it is on). */
export interface MenuItemState {
  enabled: boolean;
  checked?: boolean;
}

/** The focused window's commands that have something to act on, sent to the native menu. Those left out are enabled. */
export type MenuState = Partial<Record<MenuCommand, MenuItemState>>;

export interface OpenedFile {
  /** Absolute path, or null for an example model opened from the library. */
  path: string | null;
  name: string;
  /** The file's text; empty for a binary file (a Studio .io), whose bytes are in `data`. */
  text: string;
  data?: Uint8Array;
  /** The library model's id, for an example opened from the library. */
  example?: string;
}

/** The window's title and file: those of its active document. */
export interface WindowState {
  /** The name of the document in front, or empty on the Start page. */
  title: string;
  dirty: boolean;
  path: string | null;
  /** Names of every open document with unsaved changes (closing the window asks about them). */
  unsaved: string[];
}

/** What to do with unsaved changes before closing a document. */
export type SaveAnswer = "save" | "discard" | "cancel";

/** What a save dialog offers for an exported file: "CSV files", ["csv"]. */
export interface ExportFilter {
  name: string;
  extensions: string[];
}

/** A file saved beside an exported one, with its base name (see shared/exportName.ts). */
export interface ExportCompanion {
  /** Without the dot: "mtl". */
  extension: string;
  /** After the base name, before the extension: "-print-1" (letters, digits, - and _ only). */
  suffix?: string;
  data: string | Uint8Array;
}

export interface BrickedApi {
  openDialog(): Promise<OpenedFile | null>;
  /** A PDF of an HTML document, at the page size its CSS asks for (see main/pdf.ts). */
  htmlToPdf(html: string): Promise<Uint8Array>;
  readFile(path: string): Promise<OpenedFile>;
  /** Writes to `path`, or asks for one when it is null. Resolves to the path written, or null if cancelled. */
  save(path: string | null, suggestedName: string, text: string): Promise<string | null>;
  /** Writes an exported file where the user chooses (not a model: not added to recent files). Its path, or null if cancelled. */
  exportFile(
    suggestedName: string,
    data: string | Uint8Array,
    filter: ExportFilter,
    companions?: ExportCompanion[],
  ): Promise<string | null>;
  setWindowState(state: WindowState): void;
  /** Enables and checks the native menu's items to match the window's document. */
  setMenuState(state: MenuState): void;
  /** Asks whether to save a document's changes before it closes (Save, Don't Save, Cancel). */
  askSave(name: string): Promise<SaveAnswer>;
  /** Answer to the main process asking whether the window may close. */
  onCloseRequest(handler: () => Promise<boolean>): void;
  onMenu(handler: (command: MenuCommand) => void): void;
  /** Files opened from the OS (Finder, recent files, command line). */
  onOpenFile(handler: (file: OpenedFile) => void): void;
  /** A native folder picker. Resolves to the folder chosen, or null; it doesn't change the library. */
  chooseFolder(title: string, start: string | null): Promise<string | null>;
  /** A native picker for a file or a folder: Rebrickable's data. Resolves to the one chosen, or null. */
  chooseFile(title: string, start: string | null, filter: ExportFilter): Promise<string | null>;
  /** Shows a file or folder in Finder (Explorer, the file manager), selected. */
  showInFolder(path: string): void;
  /** Another window chose other Rebrickable data. */
  onRebrickableChanged(handler: (status: RebrickableStatus) => void): void;
  /** The library was changed (by this window or another one). */
  onLibraryChanged(handler: (status: LibraryStatus) => void): void;
  /** How a file was left, if it is unchanged since (see shared/viewState). */
  getViewState(key: string, hash: string): Promise<ViewState | null>;
  /** Keeps how a file is left. */
  putViewState(entry: ViewStateEntry): void;
  /** The files opened and saved lately, newest first (see shared/recent). */
  recentFiles(): Promise<RecentFile[]>;
  /** Notes a file opened or saved: its path, or the library model it came from. */
  addRecent(path: string | null, name: string, example?: string): void;
  /** A picture of a recent file (an image data URL; see shared/recent). */
  setRecentThumbnail(key: string, thumbnail: string): void;
  /** Forgets a recent file, or all of them (no key). */
  forgetRecent(key?: string): Promise<void>;
  /** The recent files changed (in this window or another). */
  onRecentChanged(handler: () => void): void;
  /** The window went into or out of full screen (the title bar's traffic lights hide there). */
  onFullScreen(handler: (full: boolean) => void): void;
}

/** Which LDraw library is in use: GET /api/library (POST { path } to change it). */
export interface LibraryStatus {
  /** The folder being served, or null when there is no usable library. */
  path: string | null;
  /** The folder saved in settings.json, if any. */
  saved: string | null;
  /** Used when nothing is saved: the project's `library/` folder (in development). */
  defaultPath: string;
  /** LDRAW_LIBRARY, which overrides the saved folder while it is set. */
  override: string | null;
  /** Goes up each time the library changes, so pages know to reload their parts. */
  generation: number;
  /** Where the choice is saved. */
  settingsFile: string;
  /** LDraw's zips in the folder in use (none for an unzipped library). */
  zips: DownloadedFile[];
}

export const IPC = {
  openDialog: "file:open-dialog",
  readFile: "file:read",
  save: "file:save",
  exportFile: "file:export",
  htmlToPdf: "file:html-to-pdf",
  windowState: "window:state",
  menuState: "window:menu-state",
  closeRequest: "window:close-request",
  askSave: "window:ask-save",
  closeReply: "window:close-reply",
  menu: "menu",
  openFile: "file:opened",
  chooseFolder: "dialog:choose-folder",
  libraryChanged: "library:changed",
  chooseFile: "dialog:choose-file",
  showInFolder: "shell:show-in-folder",
  rebrickableChanged: "rebrickable:changed",
  viewStateGet: "view-state:get",
  viewStatePut: "view-state:put",
  recentList: "recent:list",
  recentAdd: "recent:add",
  recentForget: "recent:forget",
  recentThumbnail: "recent:thumbnail",
  recentChanged: "recent:changed",
  fullScreen: "window:full-screen",
} as const;

/**
 * Library endpoints are served under /api/ on the renderer's own origin
 * everywhere: by the Vite dev servers (build/ldrawLibraryPlugin.ts) and, in
 * the packaged app, by the app:// protocol (main/appProtocol.ts).
 */
export const LIBRARY_BASE = "/api/";
export const APP_SCHEME = "app";
