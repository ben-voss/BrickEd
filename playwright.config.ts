// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { defineConfig } from "@playwright/test";
import { testSettingsFile } from "./build/devPaths.ts";

// The tests never ask LDraw's or Rebrickable's servers for updates as BrickEd starts (see src/main/updates.ts):
// the dev servers and the Electron apps they start inherit this.
process.env.BRICKED_NO_UPDATE_CHECK = "1";

// Render and editing checks, driven through the real app.
// - "web" runs against the web dev server (started here if it isn't running).
// - "electron" launches the built app (run `npm run build` first).
// Rendering needs a GPU, so this uses the installed Chrome with Metal/ANGLE rather than headless-shell.
export default defineConfig({
  testDir: "e2e",
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  outputDir: "test-results",
  use: {
    viewport: { width: 1500, height: 950 },
    deviceScaleFactor: 1,
  },
  projects: [
    {
      name: "web",
      testMatch: /web\..*\.spec\.ts/,
      use: {
        baseURL: "http://localhost:5180",
        channel: "chrome",
        launchOptions: { args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] },
      },
    },
    { name: "electron", testMatch: /electron\..*\.spec\.ts/ },
  ],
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
