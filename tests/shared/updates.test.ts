// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { canInstallUpdates, offerDialog, releaseUrl, RELEASES_URL, shouldOffer } from "@shared/updates";

describe("updates", () => {
  it("install themselves on Windows and from an AppImage, not on a Mac or from a .tar.gz", () => {
    expect(canInstallUpdates("win32", {})).toBe(true);
    expect(canInstallUpdates("linux", { APPIMAGE: "/home/a/BrickEd.AppImage" })).toBe(true);
    expect(canInstallUpdates("linux", {})).toBe(false);
    expect(canInstallUpdates("darwin", {})).toBe(false);
  });

  it("are offered when newer, but not a skipped version unless asked for", () => {
    expect(shouldOffer({ newer: false, version: "0.1.0" }, undefined, true)).toBe(false);
    expect(shouldOffer({ newer: true, version: "0.2.0" }, undefined, false)).toBe(true);
    expect(shouldOffer({ newer: true, version: "0.2.0" }, "0.2.0", false)).toBe(false);
    expect(shouldOffer({ newer: true, version: "0.2.0" }, "0.2.0", true)).toBe(true);
    // A newer one than the version skipped is offered again.
    expect(shouldOffer({ newer: true, version: "0.3.0" }, "0.2.0", false)).toBe(true);
  });

  it("offer to install, or the release page where they can't install themselves", () => {
    const install = offerDialog("0.2.0", "0.1.0-beta", true);
    expect(install.message).toBe("BrickEd 0.2.0 is available");
    expect(install.detail).toMatch(/^You have 0\.1\.0-beta\. /);
    expect(install.buttons).toEqual(["Download and Install", "Later", "Skip This Version"]);
    expect(install.answers).toEqual(["install", "later", "skip"]);
    const page = offerDialog("0.2.0", "0.1.0", false);
    expect(page.buttons[0]).toBe("Open Release Page");
    expect(page.answers).toEqual(["page", "later", "skip"]);
    expect(page.buttons.length).toBe(page.answers.length);
  });

  it("link to a version's release, tagged with a v", () => {
    expect(releaseUrl("0.2.0-beta")).toBe(`${RELEASES_URL}/tag/v0.2.0-beta`);
    expect(RELEASES_URL).toBe("https://github.com/ben-voss/BrickEd/releases");
  });
});
