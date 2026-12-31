// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { defineConfig } from "electron-vite";
import vue from "@vitejs/plugin-vue";
import { aliases } from "./build/aliases.ts";
import { ldrawLibrary } from "./build/ldrawLibraryPlugin.ts";
import { defaultLibraryDir } from "./build/devPaths.ts";
import { LibraryHost } from "./src/main/library/LibraryHost.ts";
import { defaultLibrary, defaultRebrickable, setUpFirstRun } from "./src/main/firstRun.ts";

// `npm run dev -- -- --first-run`: as if BrickEd had never been used (see src/main/firstRun.ts). Set up
// here, before Electron starts, which finds the same folder in the environment it is started with.
setUpFirstRun();

// Development only: the renderer dev server serves the library under /api/.
// The packaged app serves it from the library chosen in settings (main/appProtocol.ts).
const devLibrary = new LibraryHost(
  defaultLibrary(defaultLibraryDir),
  [],
  ...defaultRebrickable(`${import.meta.dirname}/rebrickable`, `${import.meta.dirname}/resources/rebrickable/all_downloads.zip`),
);

export default defineConfig({
  main: {
    resolve: { alias: aliases },
  },
  preload: {
    resolve: { alias: aliases },
    // Sandboxed preloads must be CommonJS.
    build: { rollupOptions: { output: { format: "cjs", entryFileNames: "[name].cjs" } } },
  },
  renderer: {
    root: "src/renderer",
    resolve: { alias: aliases },
    plugins: [vue(), ldrawLibrary(devLibrary)],
    // Libraries loaded on first use (glTF export's): bundled up front, so loading them doesn't make the
    // dev server reload the page, or refuse them as outdated.
    optimizeDeps: { include: ["three/addons/exporters/GLTFExporter.js"] },
    build: { target: "es2022", rollupOptions: { input: "src/renderer/index.html" } },
    worker: { format: "es" },
  },
});
