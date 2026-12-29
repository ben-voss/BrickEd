// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

// The pictures in MANUAL.md and the README (npm run manual-images): not a test that passes or fails,
// so it is kept apart from the test suite. Pictures go to images/ (see e2e/manual.spec.ts).
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  testMatch: /manual\.spec\.ts/,
  timeout: 2 * 60_000,
  workers: 1,
  reporter: [["list"]],
  outputDir: "test-results",
  use: {
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 2,
    baseURL: "http://localhost:5180",
    channel: "chrome",
    launchOptions: { args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] },
  },
  webServer: {
    command: "npm run dev:web",
    url: "http://localhost:5180",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
