// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/// <reference types="vite/client" />
import type { BrickedApi } from "@shared/ipc";

declare global {
  interface Window {
    /** Present in Electron (see preload/index.ts); absent in the browser build. */
    bricked?: BrickedApi;
  }
}

declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent<object, object, unknown>;
  export default component;
}
