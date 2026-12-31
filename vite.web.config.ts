// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { aliases } from "./build/aliases.ts";
import { ldrawLibrary } from "./build/ldrawLibraryPlugin.ts";
import { defaultLibraryDir, modelDirs } from "./build/devPaths.ts";
import { LibraryHost } from "./src/main/library/LibraryHost.ts";
import { defaultLibrary, defaultRebrickable, setUpFirstRun } from "./src/main/firstRun.ts";

/** The editor as a plain web app (development, headless render tests). */
const root = import.meta.dirname;
// BRICKED_FIRST_RUN=1: as if BrickEd had never been used (see src/main/firstRun.ts), without the extra example models.
const firstRun = setUpFirstRun();
const library = new LibraryHost(
  defaultLibrary(defaultLibraryDir),
  firstRun ? [] : modelDirs,
  ...defaultRebrickable(`${root}/rebrickable`, `${root}/resources/rebrickable/all_downloads.zip`),
);

export default defineConfig({
  root: "src/renderer",
  resolve: { alias: aliases },
  plugins: [vue(), ldrawLibrary(library)],
  server: { port: 5180, strictPort: true },
  // Libraries loaded on first use (the reference harness's, glTF export's): bundled up front, so loading
  // them doesn't make the dev server reload the page, or refuse them as outdated, mid-run.
  optimizeDeps: { include: ["three/webgpu", "three-gpu-pathtracer/webgpu", "three/addons/exporters/GLTFExporter.js"] },
  build: { target: "es2022", outDir: "../../out/web", emptyOutDir: true },
  worker: { format: "es" },
});
