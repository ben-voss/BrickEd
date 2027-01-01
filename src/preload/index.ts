// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { contextBridge, ipcRenderer } from "electron";
import {
  IPC,
  type BrickedApi,
  type ExportCompanion,
  type ExportFilter,
  type LibraryStatus,
  type MenuCommand,
  type MenuState,
  type OpenedFile,
  type WindowState,
} from "@shared/ipc";
import type { RebrickableStatus } from "@shared/rebrickable";
import type { ViewStateEntry } from "@shared/viewState";

const api: BrickedApi = {
  openDialog: () => ipcRenderer.invoke(IPC.openDialog),
  readFile: (path: string) => ipcRenderer.invoke(IPC.readFile, path),
  htmlToPdf: (html: string) => ipcRenderer.invoke(IPC.htmlToPdf, html),
  save: (path: string | null, suggestedName: string, text: string) => ipcRenderer.invoke(IPC.save, path, suggestedName, text),
  exportFile: (suggestedName: string, data: string | Uint8Array, filter: ExportFilter, companions?: ExportCompanion[]) =>
    ipcRenderer.invoke(IPC.exportFile, suggestedName, data, filter, companions ?? []),
  setWindowState: (state: WindowState) => ipcRenderer.send(IPC.windowState, state),
  setMenuState: (state: MenuState) => ipcRenderer.send(IPC.menuState, state),
  askSave: (name: string) => ipcRenderer.invoke(IPC.askSave, name),
  onCloseRequest: (handler: () => Promise<boolean>) => {
    ipcRenderer.on(IPC.closeRequest, async () => ipcRenderer.send(IPC.closeReply, await handler()));
  },
  onMenu: (handler: (command: MenuCommand) => void) => {
    ipcRenderer.on(IPC.menu, (_e, command: MenuCommand) => handler(command));
  },
  onOpenFile: (handler: (file: OpenedFile) => void) => {
    ipcRenderer.on(IPC.openFile, (_e, file: OpenedFile) => handler(file));
  },
  chooseFolder: (title: string, start: string | null) => ipcRenderer.invoke(IPC.chooseFolder, title, start),
  chooseFile: (title: string, start: string | null, filter: ExportFilter) => ipcRenderer.invoke(IPC.chooseFile, title, start, filter),
  showInFolder: (path: string) => ipcRenderer.send(IPC.showInFolder, path),
  onRebrickableChanged: (handler: (status: RebrickableStatus) => void) => {
    ipcRenderer.on(IPC.rebrickableChanged, (_e, status: RebrickableStatus) => handler(status));
  },
  onLibraryChanged: (handler: (status: LibraryStatus) => void) => {
    ipcRenderer.on(IPC.libraryChanged, (_e, status: LibraryStatus) => handler(status));
  },
  getViewState: (key: string, hash: string) => ipcRenderer.invoke(IPC.viewStateGet, key, hash),
  putViewState: (entry: ViewStateEntry) => ipcRenderer.send(IPC.viewStatePut, entry),
  recentFiles: () => ipcRenderer.invoke(IPC.recentList),
  addRecent: (path: string | null, name: string, example?: string) => ipcRenderer.send(IPC.recentAdd, { path, name, example }),
  setRecentThumbnail: (key: string, thumbnail: string) => ipcRenderer.send(IPC.recentThumbnail, key, thumbnail),
  forgetRecent: (key?: string) => ipcRenderer.invoke(IPC.recentForget, key),
  onRecentChanged: (handler: () => void) => {
    ipcRenderer.on(IPC.recentChanged, () => handler());
  },
  onFullScreen: (handler: (full: boolean) => void) => {
    ipcRenderer.on(IPC.fullScreen, (_e, full: boolean) => handler(full));
  },
};

contextBridge.exposeInMainWorld("bricked", api);
