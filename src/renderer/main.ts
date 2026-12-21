// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { createApp } from "vue";
import { createPinia } from "pinia";
import "dockview-vue/dist/styles/dockview.css";
import "./style.css";
import App from "./App.vue";
import { useEditorStore } from "./stores/editor";

const app = createApp(App).use(createPinia());
app.mount("#app");

// Development and tests: the editor from DevTools or Playwright, and the path-traced reference
// harness (loaded on first use; never in a release build).
if (import.meta.env.DEV) {
  const w = window as unknown as { brickedStore: unknown; brickedReference: unknown };
  w.brickedStore = useEditorStore();
  w.brickedReference = () => import("@render/reference/harness");
}
