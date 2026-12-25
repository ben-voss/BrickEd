// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { canInstallUpdates, macAppBundle, macZip, offerDialog, releaseUrl, RELEASES_URL, shouldOffer } from "@shared/updates";

describe("updates", () => {
  it("install themselves on Windows, from an AppImage and on a Mac that can replace its app, not from a .tar.gz", () => {
    expect(canInstallUpdates("win32", {})).toBe(true);
    expect(canInstallUpdates("linux", { APPIMAGE: "/home/a/BrickEd.AppImage" })).toBe(true);
    expect(canInstallUpdates("linux", {})).toBe(false);
    expect(canInstallUpdates("darwin", {}, true)).toBe(true);
    expect(canInstallUpdates("darwin", {})).toBe(false);
  });

  it("find a Mac app's bundle, but not a translocated one", () => {
    expect(macAppBundle("/Applications/BrickEd.app/Contents/MacOS/BrickEd")).toBe("/Applications/BrickEd.app");
    expect(macAppBundle("/Users/a/Apps/My Tools/BrickEd 2.app/Contents/MacOS/BrickEd")).toBe("/Users/a/Apps/My Tools/BrickEd 2.app");
    expect(macAppBundle("/private/var/folders/x/T/AppTranslocation/1234/d/BrickEd.app/Contents/MacOS/BrickEd")).toBeNull();
    expect(macAppBundle("/usr/local/bin/electron")).toBeNull();
  });

  it("pick the Mac zip for the processor", () => {
    const files = [
      { url: "BrickEd-0.5.0-mac.zip" },
      { url: "BrickEd-0.5.0-arm64-mac.zip" },
      { url: "BrickEd-0.5.0.dmg" },
      { url: "BrickEd-0.5.0-arm64.dmg" },
    ];
    expect(macZip(files, "arm64")?.url).toBe("BrickEd-0.5.0-arm64-mac.zip");
    expect(macZip(files, "x64")?.url).toBe("BrickEd-0.5.0-mac.zip");
    expect(macZip(files.slice(2), "arm64")).toBeNull();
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
