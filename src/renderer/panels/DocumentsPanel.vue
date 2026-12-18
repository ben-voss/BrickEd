<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { House, Plus, X } from "lucide-vue-next";
import DocumentViews from "../components/DocumentViews.vue";
import StartPage from "../components/StartPage.vue";
import StepBar from "../components/StepBar.vue";
import { START_TAB, useEditorStore } from "../stores/editor";
import { cmdKey, openContextMenu } from "../contextMenu";

/**
 * The open documents: a tab each, and the one in front's 3D views. Documents
 * behind keep their views (and cameras) as they were. The Start page has a
 * tab of its own, first, while it is open.
 */
const store = useEditorStore();
const mod = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";

/** Right-click a tab (its pointerdown has brought it to the front): save or close it, or the others. */
function tabMenu(id: string, e: MouseEvent) {
  store.activateDoc(id);
  if (id === START_TAB) {
    return openContextMenu(e, [
      { label: "Close", run: () => void store.closeDocument(id) },
      "-",
      { label: "New Document", run: () => store.command("new") },
    ]);
  }
  const others = store.tabs.filter((t) => t.id !== id).map((t) => t.id);
  openContextMenu(e, [
    { label: "Save", shortcut: cmdKey("S"), run: () => store.command("save") },
    { label: "Save As…", shortcut: cmdKey("S", true), run: () => store.command("save-as") },
    "-",
    { label: "Close", run: () => void store.closeDocument(id) },
    {
      label: "Close Others",
      run: async () => {
        for (const o of others) if (!(await store.closeDocument(o))) break;
      },
      disabled: others.length === 0,
    },
    "-",
    { label: "New Document", run: () => store.command("new") },
  ]);
}
</script>

<template>
  <div class="documents">
    <div class="tabs" role="tablist" aria-label="Documents">
      <div
        v-for="t in store.tabs"
        :key="t.id"
        class="tab"
        role="tab"
        :aria-selected="t.id === store.activeDocId"
        :class="{ on: t.id === store.activeDocId, start: t.start }"
        :title="t.path ?? t.name"
        @pointerdown="store.activateDoc(t.id)"
        @auxclick.prevent="$event.button === 1 && store.closeDocument(t.id)"
        @contextmenu="tabMenu(t.id, $event)"
      >
        <House v-if="t.start" class="icon" :size="13" aria-hidden="true" />
        <span class="name">{{ t.name }}</span>
        <span v-if="t.dirty" class="dot" title="Unsaved changes">●</span>
        <button
          class="close"
          :aria-label="`Close ${t.name}`"
          :title="`Close (${mod}W)`"
          @pointerdown.stop
          @click="store.closeDocument(t.id)"
        >
          <X :size="13" />
        </button>
      </div>
      <button class="new" aria-label="New document" :title="`New document`" @click="store.command('new')"><Plus :size="15" /></button>
    </div>
    <div class="bodies">
      <div v-if="store.startOpen" v-show="store.startShown" class="body">
        <StartPage />
      </div>
      <div v-for="d in store.docs" v-show="d.id === store.activeDocId" :key="d.id" class="body" :data-doc="d.id">
        <DocumentViews :doc="d" />
      </div>
    </div>
    <StepBar v-if="store.activeDoc" />
  </div>
</template>

<style scoped>
.documents {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.tabs {
  display: flex;
  align-items: stretch;
  flex: none;
  height: 26px;
  background: rgb(34, 48, 60);
  overflow-x: auto;
  scrollbar-width: none;
}
.tab {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 220px;
  padding: 0 4px 0 12px;
  border-right: 1px solid var(--border);
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
  cursor: default;
  user-select: none;
}
.tab.on {
  background: var(--panel);
  color: var(--text);
}
.name {
  overflow: hidden;
  text-overflow: ellipsis;
}
.dot {
  font-size: 9px;
}
.icon {
  flex: none;
  color: var(--accent);
}
.close,
.new {
  display: grid;
  place-items: center;
  border: none;
  background: none;
  color: inherit;
}
.close {
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 4px;
  opacity: 0;
}
.tab:hover .close,
.tab.on .close,
.close:focus-visible {
  opacity: 1;
}
.close:hover {
  background: rgba(255, 255, 255, 0.1);
}
.new {
  width: 26px;
  color: var(--muted);
}
.new:hover {
  color: var(--text);
}
.bodies {
  position: relative;
  flex: 1;
  min-height: 0;
}
.body {
  position: absolute;
  inset: 0;
}
</style>
