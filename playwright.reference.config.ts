// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

// The path-traced reference harness (npm run reference): slow, and not a test that passes or fails,
// so it is kept apart from the test suite. Results go to reference-results/ (see e2e/reference.spec.ts).
import { defineConfig } from "@playwright/test";
import { testSettingsFile } from "./build/devPaths.ts";

// The tests never ask LDraw's or Rebrickable's servers for updates as BrickEd starts (see src/main/updates.ts):
// the dev servers and the Electron apps they start inherit this.
process.env.BRICKED_NO_UPDATE_CHECK = "1";

export default defineConfig({
  testDir: "e2e",
  testMatch: /reference\.spec\.ts/,
  timeout: 30 * 60_000,
  workers: 1,
  reporter: [["list"]],
  outputDir: "test-results",
  use: {
    viewport: { width: 1500, height: 950 },
    deviceScaleFactor: 1,
    baseURL: "http://localhost:5180",
    channel: "chrome",
    launchOptions: { args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"] },
  },
  webServer: {
    // First, LDraw's library and Rebrickable's data, downloaded if they aren't there (build/testData.ts).
    command: "node build/testData.ts && npm run dev:web",
    url: "http://localhost:5180",
    // Settings of its own, so it reads the test library, not one chosen in your Settings. (A web dev
    // server you have running is used as it is, with yours.)
    env: { BRICKED_SETTINGS: testSettingsFile },
    reuseExistingServer: true,
    // (The first run's downloads are about 230 MB.)
    timeout: 30 * 60_000,
  },
});
