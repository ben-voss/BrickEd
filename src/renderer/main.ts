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

// Development and tests: the editor from DevTools or Playwright.
if (import.meta.env.DEV) (window as unknown as { brickedStore: unknown }).brickedStore = useEditorStore();
