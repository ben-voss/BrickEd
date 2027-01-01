<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onMounted } from "vue";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Box,
  ClipboardPaste,
  Columns2,
  Copy,
  FilePlus,
  Focus,
  FolderOpen,
  Grid3x3,
  Redo2,
  RotateCcw,
  RotateCw,
  Rotate3d,
  Save,
  Scissors,
  Settings,
  Sparkles,
  Square,
  SquarePlus,
  Trash2,
  Undo2,
} from "lucide-vue-next";
import type { GridSize } from "../editor/Editor";
import GridMenu from "./GridMenu.vue";
import PivotMenu from "./PivotMenu.vue";
import type { MenuCommand } from "@shared/ipc";
import { host } from "../host";
import { useEditorStore } from "../stores/editor";
import { useLibraryStore } from "../stores/library";
import { useViewStore } from "../stores/view";
import type { LayoutPreset } from "../layouts";
import MenuBar from "./MenuBar.vue";
import markUrl from "../../../resources/icon-mark.svg?url";

/**
 * The toolbar: file, undo, the selection's moves, grid, view and layout, and
 * the renderer. In the browser the File/Edit/View menus sit in front of it
 * (Electron has them natively). BrickEd's name and Settings are in it unless
 * the window's title bar has them (TitleBar.vue). Every button names its key in its tooltip.
 */
const store = useEditorStore();
const library = useLibraryStore();
const view = useViewStore();
onMounted(() => library.load());
const web = host.kind === "web";
const mod = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";

const cmd = (c: MenuCommand) => store.command(c);
const none = computed(() => store.selection.length === 0);
/** No model open (the Start page in front): only New, Open and Settings have something to do. */
const noDoc = computed(() => !store.editor);

/** Shift-click goes the other way, as ⇧R and ⇧T do. */
/** A click's modifiers, as the keys': ⇧ brings everything connected to the selection, ⌥ goes by an LDU or a degree. */
const how = (e: MouseEvent) => ({ stack: e.shiftKey, fine: e.altKey });
const turn = (e: MouseEvent, dir: 1 | -1) => store.editor?.rotate(0, dir, 0, how(e));
const tilt = (e: MouseEvent, dir: 1 | -1) => store.editor?.rotate(dir, 0, 0, how(e));
const MODS = " · ⇧-click: with all that is connected · ⌥-click: by a degree";

const GRIDS: { value: GridSize; label: string; title: string }[] = [
  { value: "large", label: "Stud", title: "Large grid: a stud across, a brick up, 90° turns (1)" },
  { value: "medium", label: "Plate", title: "Medium grid: half a stud across, a plate up, 45° turns (2)" },
  { value: "small", label: "LDU", title: "Small grid: 1 LDU, 15° turns (3)" },
];

const LAYOUTS: { id: LayoutPreset; label: string; title: string; icon: typeof Square }[] = [
  { id: "single", label: "Single view", title: "One 3D view", icon: Square },
  { id: "top-side", label: "Top and side views", title: "The 3D view, with views that start from the top and the side", icon: Columns2 },
];
</script>

<template>
  <header class="toolbar">
    <strong v-if="!host.ownTitleBar" class="brand"><img :src="markUrl" alt="" width="18" height="18" />BrickEd</strong>
    <MenuBar v-if="web" />
    <span v-if="web" class="sep" />

    <div class="group" role="group" aria-label="File">
      <button class="tool" :title="web ? 'New' : `New (${mod}N)`" aria-label="New" @click="cmd('new')"><FilePlus :size="17" /></button>
      <button class="tool" :title="`Open… (${mod}O)`" aria-label="Open" @click="cmd('open')"><FolderOpen :size="17" /></button>
      <button class="tool" :title="`Save (${mod}S)`" aria-label="Save" :disabled="noDoc" @click="cmd('save')"><Save :size="17" /></button>
    </div>
    <span class="sep" />

    <div class="group" role="group" aria-label="History">
      <button
        class="tool"
        :disabled="!store.canUndo"
        :title="`${store.undoLabel ? `Undo ${store.undoLabel}` : 'Undo'} (${mod}Z)`"
        aria-label="Undo"
        @click="cmd('undo')"
      >
        <Undo2 :size="17" />
      </button>
      <button
        class="tool"
        :disabled="!store.canRedo"
        :title="`${store.redoLabel ? `Redo ${store.redoLabel}` : 'Redo'} (⇧${mod}Z)`"
        aria-label="Redo"
        @click="cmd('redo')"
      >
        <Redo2 :size="17" />
      </button>
    </div>
    <span class="sep" />

    <div class="group" role="group" aria-label="Clipboard">
      <button class="tool" :disabled="none" :title="`Cut (${mod}X)`" aria-label="Cut" @click="cmd('cut')"><Scissors :size="17" /></button>
      <button class="tool" :disabled="none" :title="`Copy (${mod}C)`" aria-label="Copy" @click="cmd('copy')"><Copy :size="17" /></button>
      <button
        class="tool"
        :disabled="noDoc"
        :title="`Paste (${mod}V) · with the keyboard, the parts land under the pointer`"
        aria-label="Paste"
        @click="cmd('paste')"
      >
        <ClipboardPaste :size="17" />
      </button>
    </div>
    <span class="sep" />

    <div class="group" role="group" aria-label="Selection">
      <button class="tool" :disabled="none" :title="`Turn about the vertical (R)${MODS}`" aria-label="Turn" @click="turn($event, 1)">
        <RotateCw :size="17" />
      </button>
      <button class="tool" :disabled="none" :title="`Turn the other way (E)${MODS}`" aria-label="Turn back" @click="turn($event, -1)">
        <RotateCcw :size="17" />
      </button>
      <button class="tool" :disabled="none" :title="`Tilt (T)${MODS}`" aria-label="Tilt" @click="tilt($event, 1)">
        <Rotate3d :size="17" />
      </button>
      <button class="tool" :disabled="none" :title="`Tilt the other way (Y)${MODS}`" aria-label="Tilt back" @click="tilt($event, -1)">
        <Rotate3d :size="17" class="mirrored" />
      </button>
      <button
        class="tool"
        :disabled="none"
        title="Raise (PgUp) · ⇧-click: with all that is connected · ⌥-click: by an LDU"
        aria-label="Raise"
        @click="store.editor?.nudgeVertical(1, how($event))"
      >
        <ArrowUpToLine :size="17" />
      </button>
      <button
        class="tool"
        :disabled="none"
        title="Lower (PgDn) · ⇧-click: with all that is connected · ⌥-click: by an LDU"
        aria-label="Lower"
        @click="store.editor?.nudgeVertical(-1, how($event))"
      >
        <ArrowDownToLine :size="17" />
      </button>
      <button class="tool" :disabled="none" title="Snap to the grid (G)" aria-label="Snap to grid" @click="store.editor?.snapToGrid()">
        <Grid3x3 :size="17" />
      </button>
      <button class="tool" :disabled="none" title="Delete (Del)" aria-label="Delete" @click="cmd('delete')"><Trash2 :size="17" /></button>
    </div>

    <div class="segmented grid" role="radiogroup" aria-label="Grid">
      <button
        v-for="g in GRIDS"
        :key="g.value"
        :class="{ on: store.gridName === g.value }"
        :disabled="noDoc"
        role="radio"
        :aria-checked="store.gridName === g.value"
        :title="g.title"
        @click="store.setGrid(g.value)"
      >
        {{ g.label }}
      </button>
    </div>
    <GridMenu />
    <PivotMenu />
    <span class="sep" />

    <div class="group" role="group" aria-label="View">
      <button class="tool" title="Frame the model in the active view (⇧F)" aria-label="Frame model" :disabled="noDoc" @click="cmd('frame')">
        <Focus :size="17" />
      </button>
      <div class="segmented" role="radiogroup" aria-label="Layout">
        <button
          v-for="l in LAYOUTS"
          :key="l.id"
          class="tool"
          :class="{ on: store.preset === l.id }"
          :disabled="noDoc"
          role="radio"
          :aria-checked="store.preset === l.id"
          :aria-label="l.label"
          :title="l.title"
          @click="cmd(l.id === 'single' ? 'layout-single' : 'layout-top-side')"
        >
          <component :is="l.icon" :size="17" />
        </button>
      </div>
      <button class="tool" title="Add another 3D view" aria-label="Add 3D view" :disabled="noDoc" @click="cmd('add-view')">
        <SquarePlus :size="17" />
      </button>
    </div>
    <span class="sep" />

    <div class="segmented" role="radiogroup" aria-label="Renderer">
      <button
        :class="{ on: view.settings.style === 'editor' }"
        :disabled="noDoc"
        role="radio"
        :aria-checked="view.settings.style === 'editor'"
        title="Editor renderer: flat colours and edge lines, quick to draw"
        @click="view.settings.style = 'editor'"
      >
        <Box :size="15" /> Editor
      </button>
      <button
        :class="{ on: view.settings.style === 'realistic' }"
        :disabled="noDoc"
        role="radio"
        :aria-checked="view.settings.style === 'realistic'"
        title="Realistic renderer: soft lighting, reflections, on a baseplate"
        @click="view.settings.style = 'realistic'"
      >
        <Sparkles :size="15" /> Realistic
      </button>
    </div>

    <span class="spacer" />
    <button v-if="!host.ownTitleBar" class="tool" :title="`Settings (${mod},)`" aria-label="Settings" @click="cmd('settings')">
      <Settings :size="17" />
    </button>
  </header>
</template>

<style scoped>
.mirrored {
  transform: scaleX(-1);
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 8px;
  background: rgb(32, 46, 58);
  border-bottom: 1px solid var(--border);
  user-select: none;
  white-space: nowrap;
}
.brand {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0 4px 0 0;
}
/* The app icon's brick and corners, without its tile (resources/icon-mark.svg). */
.brand img {
  display: block;
}
.group {
  display: flex;
  align-items: center;
  gap: 2px;
}
.tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 26px;
  padding: 0;
  border-color: transparent;
  background: transparent;
}
.tool:hover:not(:disabled) {
  border-color: var(--border);
}
.segmented .tool {
  border-color: var(--border);
  background: var(--panel-2);
}
.segmented .tool.on,
.segmented button.on {
  background: var(--accent-dim);
  border-color: var(--accent);
}
.segmented > button:not(.tool) {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
}
.grid {
  margin-left: 4px;
}
.sep {
  flex: none;
  width: 1px;
  height: 20px;
  margin: 0 3px;
  background: rgba(255, 255, 255, 0.08);
}
.spacer {
  flex: 1;
}
</style>
