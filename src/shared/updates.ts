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
 * installer and AppImages can. A Mac app can only replace itself when it is
 * signed with an Apple Developer ID, and BrickEd's are signed ad hoc; a Linux
 * .tar.gz has nothing to install it. Those get the release page instead.
 */
export function canInstallUpdates(platform: string, env: { APPIMAGE?: string }): boolean {
  if (platform === "win32") return true;
  if (platform === "linux") return !!env.APPIMAGE;
  return false;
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
