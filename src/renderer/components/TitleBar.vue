<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { ref } from "vue";
import { Settings } from "lucide-vue-next";
import { host } from "../host";
import { useEditorStore } from "../stores/editor";
import markUrl from "../../../resources/icon-mark.svg?url";

/**
 * The window's title bar, drawn by the page where the host leaves it to us
 * (Electron on a Mac, host.ownTitleBar): the traffic lights on the left,
 * BrickEd's mark and name, a dash and the open file's name, and Settings on
 * the right. The bar drags the window; a double-click zooms it, as a Mac's does.
 */
const store = useEditorStore();
/** In full screen the traffic lights go, and so does their room. */
const full = ref(false);
host.onFullScreen((f) => (full.value = f));
</script>

<template>
  <header class="titlebar" :class="{ full }" data-testid="titlebar">
    <span class="title">
      <img :src="markUrl" alt="" width="18" height="18" />
      <span class="name">
        <strong>BrickEd</strong>
        <template v-if="store.editor">
          — <span data-testid="titlebar-file">{{ store.title }}</span>
          <span v-if="store.dirty" class="edited">Edited</span>
        </template>
      </span>
    </span>
    <span class="spacer" />
    <button class="tool" title="Settings (⌘,)" aria-label="Settings" @click="store.command('settings')"><Settings :size="16" /></button>
  </header>
</template>

<style scoped>
.titlebar {
  display: flex;
  align-items: center;
  flex: none;
  height: 34px;
  /* Room for the traffic lights (main/index.ts places them at 12, 11). */
  padding: 0 8px 0 80px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
  user-select: none;
  white-space: nowrap;
  -webkit-app-region: drag;
}
.titlebar.full {
  padding-left: 12px;
}
.title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
}
.title img {
  display: block;
  flex: none;
}
.name {
  overflow: hidden;
  text-overflow: ellipsis;
}
/* The name is the logo's word: larger than the file name after it. */
.name strong {
  font-size: 16px;
  letter-spacing: 0.01em;
}
.edited {
  margin-left: 6px;
  color: var(--muted);
  font-size: 0.92em;
}
.spacer {
  flex: 1;
}
.tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 24px;
  padding: 0;
  border-color: transparent;
  background: transparent;
  -webkit-app-region: no-drag;
}
.tool:hover {
  border-color: var(--border);
}
</style>
