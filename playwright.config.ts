// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { defineConfig } from "@playwright/test";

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
    command: "npm run dev:web",
    url: "http://localhost:5180",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
