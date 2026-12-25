// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, net, shell } from "electron";
import electronUpdater, { type UpdateInfo } from "electron-updater";
import { canInstallUpdates, macAppBundle, macZip, offerDialog, releaseUrl, RELEASES_URL, shouldOffer } from "@shared/updates";
import { canReplace, downloadMacUpdate, installOnQuit } from "./macUpdate";
import { loadSettings, saveSettings } from "./settings";

/**
 * Updates from the GitHub releases (electron-builder.yml's publish settings),
 * read by electron-updater from the latest*.yml files the release workflow
 * attaches to each release. Drafts aren't seen, so nothing is offered until
 * a release is published. A beta (0.2.0-beta) is offered newer betas and
 * releases; a release is offered only releases.
 *
 * - As the app starts (after a moment) and each day it stays open, unless
 *   turned off; and from Check for Updates… in the menu, which also says when
 *   there is nothing new, or why it couldn't look.
 * - A newer version is offered in a dialog: download and install it (Windows,
 *   AppImages, and a Mac app that can replace itself), or open its release
 *   page (a Linux .tar.gz, or a Mac app run from its disk image: see
 *   shared/updates.ts); later; or skip it, so it isn't offered again unless
 *   asked for.
 * - Downloaded, it installs on restart: now, or when the app next quits.
 *   Quitting asks about unsaved documents as usual. On a Mac, BrickEd
 *   downloads and installs it itself (main/macUpdate.ts), as macOS's updater
 *   takes only apps signed with a Developer ID.
 *
 * Only in a packaged app, never in tests (hidden windows). BRICKED_UPDATE_URL
 * points it at another server holding latest*.yml files (a generic one), so
 * it can be tried out, in development too.
 */

const { autoUpdater } = electronUpdater;
const DAY = 24 * 60 * 60 * 1000;

export interface Updates {
  /** Looks now, saying what it found (even nothing). */
  check(): Promise<void>;
  /** Whether it looks by itself (the menu's checkbox). */
  readonly automatic: boolean;
  setAutomatic(on: boolean): void;
}

/** The updates, or null where there are none (not packaged, or under test). */
export function startUpdates(options: { hidden: boolean; onChange(): void }): Updates | null {
  const feed = process.env.BRICKED_UPDATE_URL;
  if (options.hidden || (!app.isPackaged && !feed)) return null;

  autoUpdater.autoDownload = false; // only when asked to
  autoUpdater.autoInstallOnAppQuit = true;
  if (feed) {
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.setFeedURL({ provider: "generic", url: feed });
  }
  // A Mac app replaces itself where it is, if it can write there.
  const bundle = process.platform === "darwin" ? macAppBundle(process.execPath) : null;
  const installable = canInstallUpdates(process.platform, process.env, !!bundle && canReplace(bundle));
  const macDir = path.join(app.getPath("userData"), "updates");
  if (bundle) fs.rmSync(macDir, { recursive: true, force: true }); // one downloaded before, never installed
  let busy = false;
  let downloaded: string | null = null;
  /** A Mac update downloaded and unpacked, to swap in as the app quits; restart: to open it again then. */
  let macStaged: { app: string; restart: boolean } | null = null;
  app.on("will-quit", () => {
    if (macStaged && bundle) installOnQuit(macStaged.app, bundle, macStaged.restart);
  });

  const parent = () => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const show = (o: Electron.MessageBoxOptions) => {
    const win = parent();
    return win ? dialog.showMessageBox(win, o) : dialog.showMessageBox(o);
  };
  const progress = (fraction: number) => {
    for (const w of BrowserWindow.getAllWindows()) w.setProgressBar(fraction);
  };

  autoUpdater.on("download-progress", (p) => progress(p.percent / 100));
  autoUpdater.on("update-downloaded", (info) => {
    progress(-1);
    downloaded = info.version;
    void offerRestart(info.version);
  });

  async function offerRestart(version: string) {
    const { response } = await show({
      type: "info",
      message: `BrickEd ${version} is ready to install`,
      detail: "Restart BrickEd to use it, or it installs the next time you quit.",
      buttons: ["Restart Now", "Later"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) return;
    if (macStaged) {
      macStaged.restart = true;
      app.quit(); // the swap starts as it quits (will-quit), once any unsaved documents have been seen to
    } else autoUpdater.quitAndInstall();
  }

  /** Downloads and unpacks a Mac update; update-downloaded's part (offering the restart) once it's ready. */
  async function downloadMac(info: UpdateInfo) {
    const zip = macZip(info.files, process.arch);
    if (!zip) throw new Error(`The release has no zip for this Mac (${process.arch})`);
    const url = feed
      ? new URL(zip.url, feed.endsWith("/") ? feed : `${feed}/`).href
      : `${RELEASES_URL}/download/v${info.version}/${zip.url}`;
    try {
      const staged = await downloadMacUpdate({ url, sha512: zip.sha512, size: zip.size ?? 0 }, macDir, progress, net.fetch);
      macStaged = { app: staged, restart: false };
    } finally {
      progress(-1);
    }
    downloaded = info.version;
    void offerRestart(info.version);
  }

  async function offerReleasesPage() {
    const { response } = await show({
      type: "info",
      message: "This copy of BrickEd can't update itself",
      detail: `New versions are on ${RELEASES_URL}`,
      buttons: ["Open Releases Page", "OK"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) await shell.openExternal(RELEASES_URL);
  }

  /** Looks for a newer version; `asked` from the menu, else by itself (and then quiet unless there is one). */
  async function look(asked: boolean) {
    if (busy) return;
    if (downloaded) {
      if (asked) await offerRestart(downloaded);
      return;
    }
    busy = true;
    let downloading = false;
    try {
      const result = await autoUpdater.checkForUpdates();
      if (result === null) {
        // Nothing to update this copy with (a Linux .tar.gz): the releases page, when asked.
        if (asked) await offerReleasesPage();
        return;
      }
      const version = result.updateInfo.version;
      const found = { newer: result.isUpdateAvailable, version };
      if (!shouldOffer(found, loadSettings().skippedVersion, asked)) {
        if (asked)
          await show({
            type: "info",
            message: "BrickEd is up to date",
            detail: `${app.getVersion()} is the newest version.`,
            buttons: ["OK"],
          });
        return;
      }
      const offer = offerDialog(version, app.getVersion(), installable);
      const { response } = await show({
        type: "info",
        message: offer.message,
        detail: offer.detail,
        buttons: offer.buttons,
        defaultId: 0,
        cancelId: 1,
      });
      switch (offer.answers[response]) {
        case "install":
          downloading = true;
          if (bundle) await downloadMac(result.updateInfo);
          else await autoUpdater.downloadUpdate(); // update-downloaded offers the restart
          break;
        case "page":
          await shell.openExternal(releaseUrl(version));
          break;
        case "skip":
          saveSettings({ ...loadSettings(), skippedVersion: version });
          break;
      }
    } catch (e) {
      progress(-1);
      // By itself: say nothing (offline, say), unless it failed while downloading what the user chose to install.
      // Asked: say why, and where to look instead.
      if (asked || downloading)
        await show({
          type: "warning",
          message: downloading ? "Couldn't download the update" : "Couldn't check for updates",
          detail: `${e instanceof Error ? e.message.split("\n")[0] : String(e)}\n\nNew versions are on ${RELEASES_URL}`,
          buttons: ["OK"],
        });
      else console.error("Update check failed:", e);
    } finally {
      busy = false;
    }
  }

  const automatic = () => loadSettings().checkForUpdates !== false;
  setTimeout(() => automatic() && void look(false), 10_000).unref();
  setInterval(() => automatic() && void look(false), DAY).unref();

  return {
    check: () => look(true),
    get automatic() {
      return automatic();
    },
    setAutomatic(on: boolean) {
      saveSettings({ ...loadSettings(), checkForUpdates: on });
      options.onChange();
    },
  };
}
