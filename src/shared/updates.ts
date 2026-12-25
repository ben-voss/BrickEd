// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Updates from GitHub releases: what the app offers when a newer version is
 * out (main/updater.ts does the checking, downloading and installing). Kept
 * free of Electron, so it can be tested.
 */

/** The releases page (electron-builder.yml's publish settings name the same repository). */
export const RELEASES_URL = "https://github.com/ben-voss/BrickEd/releases";

/** A version's release page: tags are the version with a v (v0.2.0). */
export const releaseUrl = (version: string) => `${RELEASES_URL}/tag/v${version}`;

/**
 * Whether an update can download and install itself here. The Windows
 * installer and AppImages can, through electron-updater. A Mac app can when
 * it can replace itself (`macReplaceable`, see macAppBundle): BrickEd's are
 * signed ad hoc, which macOS's own updater won't take, so main/macUpdate.ts
 * swaps the app itself. A Linux .tar.gz has nothing to install it. Those that
 * can't get the release page instead.
 */
export function canInstallUpdates(platform: string, env: { APPIMAGE?: string }, macReplaceable = false): boolean {
  if (platform === "win32") return true;
  if (platform === "linux") return !!env.APPIMAGE;
  if (platform === "darwin") return macReplaceable;
  return false;
}

/**
 * The .app bundle a Mac app runs from (its executable is in Contents/MacOS), or
 * null where it can't replace itself: not in a bundle, or translocated (run
 * where it was downloaded, without being moved, so macOS runs a read-only copy).
 */
export function macAppBundle(execPath: string): string | null {
  const m = /^(\/.+?\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath);
  if (!m || m[1].includes("/AppTranslocation/")) return null;
  return m[1];
}

/** The zip in a release's latest-mac.yml for this Mac's processor: arm64 has its own, x64 has none in its name. */
export function macZip<T extends { url: string }>(files: T[], arch: string): T | null {
  const zips = files.filter((f) => f.url.endsWith(".zip"));
  return (arch === "arm64" ? zips.find((f) => /-arm64-mac\.zip$/.test(f.url)) : zips.find((f) => !/arm64/.test(f.url))) ?? null;
}

/** A newer version, if any, and whether to tell the user: not about a version they skipped, unless they asked. */
export function shouldOffer(found: { newer: boolean; version: string }, skipped: string | undefined, asked: boolean): boolean {
  if (!found.newer) return false;
  return asked || found.version !== skipped;
}

/** The answers to the update dialog, in its buttons' order. */
export type OfferAnswer = "install" | "page" | "later" | "skip";

export interface OfferDialog {
  message: string;
  detail: string;
  buttons: string[];
  answers: OfferAnswer[];
}

/** The dialog offering version `version` to an app at `current`. */
export function offerDialog(version: string, current: string, installable: boolean): OfferDialog {
  // One that can't install itself (see canInstallUpdates) comes from its release page.
  const how = installable
    ? "It downloads in the background, then installs when you restart BrickEd."
    : "Download it from its release page, and replace this copy of BrickEd with it.";
  return {
    message: `BrickEd ${version} is available`,
    detail: `You have ${current}. ${how}`,
    buttons: [installable ? "Download and Install" : "Open Release Page", "Later", "Skip This Version"],
    answers: [installable ? "install" : "page", "later", "skip"],
  };
}
