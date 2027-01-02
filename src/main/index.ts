// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { app, BrowserWindow, dialog, ipcMain, Menu, screen, shell } from "electron";
import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { baseName, fillName } from "@shared/exportName";
import {
  APP_SCHEME,
  IPC,
  type ExportCompanion,
  type ExportFilter,
  type MenuCommand,
  type MenuState,
  type OpenedFile,
  type SaveAnswer,
  type WindowState,
} from "@shared/ipc";
import { LibraryHost } from "./library/LibraryHost";
import { handleAppProtocol, registerAppScheme } from "./appProtocol";
import { buildMenu, focusedWindow, setMenuState } from "./menu";
import { textMenuTemplate } from "./textMenu";
import { startUpdates, type Updates } from "./updater";
import type { ExampleEntry } from "@shared/examples";
import type { ViewStateEntry } from "@shared/viewState";
import { ViewStates } from "./viewStates";
import { htmlToPdf } from "./pdf";
import { RecentFiles, type RecentNote } from "./recentFiles";
import { defaultLibrary, defaultRebrickable, setUpFirstRun } from "./firstRun";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Set by automated tests: keep windows off screen, and never ask anything on close. */
const HIDDEN = process.env.BRICKED_HIDDEN === "1";
const MODEL_FILTERS = [{ name: "LDraw Models", extensions: ["ldr", "mpd", "dat"] }];
/** Open also takes Studio files (imported: see core/studio/studio.ts). */
const OPEN_FILTERS = [
  { name: "LDraw and Studio Models", extensions: ["ldr", "mpd", "dat", "io"] },
  { name: "LDraw Models", extensions: ["ldr", "mpd", "dat"] },
  { name: "Studio Models", extensions: ["io"] },
];

// --first-run: as if BrickEd had never been used, in a new folder of its own (see firstRun.ts).
setUpFirstRun();

// Tests run with a data folder of their own (local storage, window layout), so they
// neither wait on the lock of a copy of the app you have open nor change its settings.
if (process.env.BRICKED_USER_DATA) app.setPath("userData", process.env.BRICKED_USER_DATA);

registerAppScheme();

// ---- Library ----------------------------------------------------------------------

/** What ships beside the app: `resources/` in development, the package's resources folder once packaged (electron-builder.yml). */
const RESOURCES = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "resources");

/**
 * LDRAW_LIBRARY, then the folder saved in settings, then a default: the project's `library/` folder in development,
 * `library/` in the app's data folder once packaged (no library is shipped). With none of them usable the app still
 * starts, and the window offers to set one up (as do the dev servers' pages): to download LDraw's zips into the default
 * folder, say. BRICKED_DEFAULT_LIBRARY names another default (tests and --first-run use it, to start with none).
 */
const library = new LibraryHost(
  defaultLibrary(app.isPackaged ? path.join(app.getPath("userData"), "library") : path.join(app.getAppPath(), "library")),
  [],
  // Rebrickable's data: downloaded into rebrickable/ in the app's data folder once packaged (none is shipped);
  // in development, the project's rebrickable/ folder, else a zip of the tables in resources/rebrickable/.
  ...defaultRebrickable(
    app.isPackaged ? path.join(app.getPath("userData"), "rebrickable") : path.join(app.getAppPath(), "rebrickable"),
    app.isPackaged ? "" : path.join(RESOURCES, "rebrickable/all_downloads.zip"),
  ),
);
// Rebrickable's data is read as the app starts (a few seconds the first time; then from its summary).
void library.rebrickable.load().catch(() => undefined);
library.rebrickable.onChange = (status) => {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(IPC.rebrickableChanged, status);
};
library.onChange = (status) => {
  refreshMenu(); // File > Open Example lists the new library's models
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(IPC.libraryChanged, status);
};

// ---- Updates (started once the app is ready) --------------------------------------

let updates: Updates | null = null;

// ---- Windows ----------------------------------------------------------------------

interface WindowInfo {
  state: WindowState;
  allowClose: boolean;
  /** Which menu items its document can use: the menu follows the focused window's. */
  menu: MenuState;
}
const windows = new Map<BrowserWindow, WindowInfo>();

/** The app icon (resources/icon.png; drawn by build/icon/makeIcon.ts): the windows' on Windows and Linux. */
const ICON = path.join(RESOURCES, "icon.png");

async function createWindow(): Promise<BrowserWindow> {
  // Cascade from the focused window, else 80% of the screen.
  const current = BrowserWindow.getFocusedWindow();
  const bounds = current
    ? { ...current.getBounds(), x: current.getBounds().x + 40, y: current.getBounds().y + 40 }
    : (() => {
        const { width, height } = screen.getPrimaryDisplay().workAreaSize;
        return {
          x: Math.round(width * 0.1),
          y: Math.round(height * 0.1),
          width: Math.round(width * 0.8),
          height: Math.round(height * 0.8),
        };
      })();

  const win = new BrowserWindow({
    ...bounds,
    show: false,
    // Automated tests run with hidden windows that still render.
    paintWhenInitiallyHidden: true,
    title: app.name,
    backgroundColor: "#1e2329",
    // On a Mac the page draws the title bar (components/TitleBar.vue), with the traffic lights in it.
    ...(process.platform === "darwin" ? { titleBarStyle: "hidden" as const, trafficLightPosition: { x: 12, y: 11 } } : { icon: ICON }),
    webPreferences: {
      preload: path.join(here, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: !HIDDEN,
    },
  });
  const info: WindowInfo = { state: { title: "Untitled", dirty: false, path: null, unsaved: [] }, allowClose: false, menu: {} };
  windows.set(win, info);
  win.on("focus", () => setMenuState(info.menu));
  win.on("enter-full-screen", () => win.webContents.send(IPC.fullScreen, true));
  win.on("leave-full-screen", () => win.webContents.send(IPC.fullScreen, false));
  if (!HIDDEN) win.once("ready-to-show", () => win.show());
  win.on("closed", () => {
    windows.delete(win);
    if (!windows.size) setMenuState(null); // on a Mac the app stays open: grey out the document's items
  });
  // Text fields and selected text get the usual Cut, Copy and Paste menu (the page draws its other menus).
  win.webContents.on("context-menu", (_e, params) => {
    const template = textMenuTemplate(params);
    if (template.length) Menu.buildFromTemplate(template).popup({ window: win });
  });
  // Links in the page (Help, About) open in the browser; the window never navigates away or opens another.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.on("close", (e) => {
    // Test windows are hidden and nobody can answer the prompt: they close without asking.
    if (info.allowClose || !info.state.unsaved.length || HIDDEN) return;
    e.preventDefault();
    void confirmClose(win, info);
  });

  const loaded = new Promise<void>((resolve) => win.webContents.once("did-finish-load", () => resolve()));
  if (process.env.ELECTRON_RENDERER_URL) await win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else await win.loadURL(`${APP_SCHEME}://bricked/index.html`);
  await loaded;
  return win;
}

/** Save, Cancel, Don't Save: about one document, or about several. */
function askSave(win: BrowserWindow, names: string[]) {
  const several = names.length > 1;
  return dialog.showMessageBox(win, {
    type: "warning",
    message: several
      ? `Do you want to save the changes to ${names.length} documents?`
      : `Do you want to save the changes you made to ${names[0]}?`,
    detail: several
      ? `${names.join(", ")}\n\nYour changes will be lost if you don't save them.`
      : "Your changes will be lost if you don't save them.",
    buttons: [several ? "Save All" : "Save", "Cancel", "Don't Save"],
    defaultId: 0,
    cancelId: 1,
  });
}

async function confirmClose(win: BrowserWindow, info: WindowInfo) {
  const { response } = await askSave(win, info.state.unsaved);
  if (response === 1) return;
  if (response === 0) {
    // Ask the renderer to save; it replies whether it did.
    const saved = await new Promise<boolean>((resolve) => {
      ipcMain.once(IPC.closeReply, (e, ok: boolean) => e.sender === win.webContents && resolve(ok));
      win.webContents.send(IPC.closeRequest);
    });
    if (!saved) return;
  }
  info.allowClose = true;
  win.close();
}

async function readOpened(file: string): Promise<OpenedFile> {
  if (/\.io$/i.test(file)) return { path: file, name: path.basename(file), text: "", data: new Uint8Array(await fsp.readFile(file)) };
  return { path: file, name: path.basename(file), text: await fsp.readFile(file, "utf8") };
}

/** Opens a file in the focused window, or a new one if there is none. */
async function openPath(file: string, target?: BrowserWindow | null) {
  const opened = await readOpened(file);
  const win = target ?? focusedWindow() ?? (await createWindow());
  win.webContents.send(IPC.openFile, opened);
  win.focus();
}

/** File > Open Example: opens a model from the library, untitled (Save asks where). */
async function openExample(entry: ExampleEntry) {
  const abs = library.current?.resolveModel(entry.id);
  if (!abs) return;
  const opened: OpenedFile = { path: null, name: path.basename(abs), text: await fsp.readFile(abs, "utf8"), example: entry.id };
  const win = focusedWindow() ?? (await createWindow());
  win.webContents.send(IPC.openFile, opened);
  win.focus();
}

function refreshMenu() {
  buildMenu(
    {
      send: (command: MenuCommand) => {
        const win = focusedWindow();
        if (win) win.webContents.send(IPC.menu, command);
        else if (command === "new") void createWindow(); // no window open (on a Mac): New opens one
      },
      newWindow: () => void createWindow(),
      open: async () => {
        const win = focusedWindow();
        const file = await showOpenDialog(win);
        if (file) await openPath(file, win);
      },
      preferences: () => focusedWindow()?.webContents.send(IPC.menu, "settings" satisfies MenuCommand),
      openExample: (entry) => void openExample(entry),
      updates: updates && {
        check: () => void updates!.check(),
        automatic: updates.automatic,
        setAutomatic: (on) => updates!.setAutomatic(on),
      },
    },
    library.current?.listModels() ?? [],
  );
}

async function showOpenDialog(win: BrowserWindow | null) {
  const r = win
    ? await dialog.showOpenDialog(win, { properties: ["openFile"], filters: OPEN_FILTERS })
    : await dialog.showOpenDialog({ properties: ["openFile"], filters: OPEN_FILTERS });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
}

// ---- IPC --------------------------------------------------------------------------

const senderWindow = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => BrowserWindow.fromWebContents(e.sender);

ipcMain.handle(IPC.openDialog, async (e) => {
  const file = await showOpenDialog(senderWindow(e));
  return file ? readOpened(file) : null;
});

ipcMain.handle(IPC.readFile, async (_e, file: string) => readOpened(file));

// How documents were left (the Model Tree, hidden parts, selection, cameras), kept for when they're opened again.
let viewStates: ViewStates | null = null;
const states = () => (viewStates ??= ViewStates.in(app.getPath("userData")));
ipcMain.handle(IPC.viewStateGet, (_e, key: string, hash: string) => states().get(key, hash));
ipcMain.on(IPC.viewStatePut, (_e, entry: ViewStateEntry) => states().put(entry));

// The files opened and saved lately, for the Start page. Windows report each open and save (see stores/editor.ts);
// every window's Start page is told when the list changes.
let recentFiles: RecentFiles | null = null;
const recent = () => (recentFiles ??= RecentFiles.in(app.getPath("userData")));
const recentChanged = () => {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(IPC.recentChanged);
};
ipcMain.handle(IPC.recentList, () => recent().list());
ipcMain.on(IPC.recentAdd, (_e, note: RecentNote) => {
  recent().add(note);
  // The system's list too: the Dock's and File > Open Recent on a Mac, the jump list on Windows.
  if (typeof note?.path === "string") app.addRecentDocument(note.path);
  recentChanged();
});
ipcMain.on(IPC.recentThumbnail, (_e, key: string, thumbnail: string) => {
  if (recent().setThumbnail(key, thumbnail)) recentChanged();
});
ipcMain.handle(IPC.recentForget, (_e, key?: string) => {
  recent().forget(typeof key === "string" ? key : undefined);
  if (key === undefined) app.clearRecentDocuments();
  recentChanged();
});

ipcMain.handle(IPC.save, async (e, file: string | null, suggestedName: string, text: string) => {
  let target = file;
  if (!target) {
    const win = senderWindow(e);
    const options: Electron.SaveDialogOptions = { defaultPath: suggestedName, filters: MODEL_FILTERS };
    const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
  }
  await fsp.writeFile(target, text, "utf8");
  return target;
});

// An exported file (a parts list, an image, a 3D model...): its own filter, and not a recent file.
// Companions (an OBJ's MTL) go beside it, with its base name.
ipcMain.handle(
  IPC.exportFile,
  async (e, suggestedName: string, data: string | Uint8Array, filter: ExportFilter, companions: ExportCompanion[] = []) => {
    const win = senderWindow(e);
    const options: Electron.SaveDialogOptions = { defaultPath: suggestedName, filters: [filter, { name: "All Files", extensions: ["*"] }] };
    const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (r.canceled || !r.filePath) return null;
    const base = baseName(r.filePath);
    const write = (file: string, d: string | Uint8Array) => {
      const filled = fillName(d, base);
      return typeof filled === "string" ? fsp.writeFile(file, filled, "utf8") : fsp.writeFile(file, filled);
    };
    await write(r.filePath, data);
    const stem = r.filePath.replace(/\.[^.\\/]*$/, "");
    for (const c of companions) {
      // Only beside the file, never elsewhere.
      if (!/^[a-z0-9]+$/i.test(c.extension) || !/^[-\w]*$/.test(c.suffix ?? "")) continue;
      await write(`${stem}${c.suffix ?? ""}.${c.extension}`, c.data);
    }
    return r.filePath;
  },
);

ipcMain.handle(IPC.htmlToPdf, (_e, html: string) => htmlToPdf(html));

// Closing one document's tab. Test windows are hidden and nobody can answer: they discard.
ipcMain.handle(IPC.askSave, async (e, name: string): Promise<SaveAnswer> => {
  const win = senderWindow(e);
  if (!win || HIDDEN) return "discard";
  const { response } = await askSave(win, [name]);
  return (["save", "cancel", "discard"] as const)[response];
});

ipcMain.on(IPC.menuState, (e, state: MenuState) => {
  const win = senderWindow(e);
  const info = win && windows.get(win);
  if (!win || !info) return;
  info.menu = state;
  if (focusedWindow() === win) setMenuState(state);
});

ipcMain.on(IPC.windowState, (e, state: WindowState) => {
  const win = senderWindow(e);
  const info = win && windows.get(win);
  if (!win || !info) return;
  info.state = state;
  // As the page's title bar has it (TitleBar.vue): the native one shows in full screen, and in the Window menu.
  win.setTitle(state.title ? `${app.name} — ${state.title}${state.dirty ? " — Edited" : ""}` : app.name);
  win.setDocumentEdited(state.dirty);
  win.setRepresentedFilename(state.path ?? "");
});

ipcMain.handle(IPC.chooseFile, async (e, title: string, start: string | null, filter: ExportFilter) => {
  // A zip, or (on a Mac, where one dialog can pick either) a folder of CSV files.
  const options: Electron.OpenDialogOptions = {
    title,
    properties: process.platform === "darwin" ? ["openFile", "openDirectory"] : ["openFile"],
    defaultPath: start ?? undefined,
    filters: [filter],
  };
  const win = senderWindow(e);
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return r.canceled ? null : (r.filePaths[0] ?? null);
});

ipcMain.on(IPC.showInFolder, (_e, file: unknown) => {
  if (typeof file === "string" && path.isAbsolute(file) && fs.existsSync(file)) shell.showItemInFolder(file);
});

ipcMain.handle(IPC.chooseFolder, async (e, title: string, start: string | null) => {
  const options: Electron.OpenDialogOptions = { title, properties: ["openDirectory"], defaultPath: start ?? undefined };
  const win = senderWindow(e);
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return r.canceled ? null : (r.filePaths[0] ?? null);
});

// ---- App lifecycle ----------------------------------------------------------------

const pendingOpen: string[] = [];
app.on("open-file", (e, file) => {
  e.preventDefault();
  if (app.isReady()) void openPath(file);
  else pendingOpen.push(file);
});

app.whenReady().then(async () => {
  const rendererDir = path.join(here, "../renderer");
  handleAppProtocol(rendererDir, library);

  updates = startUpdates({ hidden: HIDDEN, onChange: refreshMenu });
  refreshMenu();
  // A packaged app's icon comes from its bundle; in development the dock would show Electron's.
  if (process.platform === "darwin" && !app.isPackaged && fs.existsSync(ICON)) app.dock?.setIcon(ICON);

  const first = await createWindow();
  const fromArgs = process.argv.slice(app.isPackaged ? 1 : 2).filter((a) => /\.(ldr|mpd|dat|io)$/i.test(a) && fs.existsSync(a));
  for (const file of [...pendingOpen, ...fromArgs]) await openPath(file, first);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
