<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref } from "vue";
import type { GridviewPanelApi } from "dockview-vue";
import { Ellipsis } from "lucide-vue-next";
import type { ViewStart } from "@render/ModelView";
import ViewportPanel from "../panels/ViewportPanel.vue";
import { useEditorStore } from "../stores/editor";
import type { ViewParams } from "../layouts";
import { VIEW_GRID, type ViewGridContext } from "./viewGrid";

/**
 * One 3D view in a document's grid. It has no tab: its name, in the corner,
 * is the handle to move it by (drag it onto another view: to one of its
 * sides to go beside it, onto its middle to swap places), and the ⋯ beside
 * the name has the rest (split, look from, close).
 */
const props = defineProps<{ params: ViewParams; api: GridviewPanelApi }>();
const grid = inject(VIEW_GRID) as ViewGridContext;
const store = useEditorStore();
const id = computed(() => props.api.id);
const only = computed(() => grid.count.value < 2);
const dragging = computed(() => grid.dragging.value === id.value);

const menuOpen = ref(false);
const menu = ref<HTMLElement>();

function closeOnOutside(e: PointerEvent) {
  if (!menu.value?.parentElement?.contains(e.target as Node)) menuOpen.value = false;
}
function toggleMenu() {
  menuOpen.value = !menuOpen.value;
  if (menuOpen.value) window.addEventListener("pointerdown", closeOnOutside, true);
  else window.removeEventListener("pointerdown", closeOnOutside, true);
}
function run(f: () => void) {
  f();
  menuOpen.value = false;
  window.removeEventListener("pointerdown", closeOnOutside, true);
}
onBeforeUnmount(() => window.removeEventListener("pointerdown", closeOnOutside, true));

const LOOKS: { start: ViewStart; label: string }[] = [
  { start: "default", label: "3D" },
  { start: "top", label: "Top" },
  { start: "front", label: "Front" },
  { start: "side", label: "Side" },
];
const lookFrom = (s: ViewStart) => store.docById(grid.docId)?.editor.viewer.lookFrom(id.value, s);
const orthographic = computed(() => {
  void store.rev;
  return store.docById(grid.docId)?.editor.viewer.isOrthographic(id.value) ?? false;
});
</script>

<template>
  <div class="slot" :class="{ dragging }" :data-slot="id">
    <ViewportPanel :doc-id="grid.docId" :view-id="id" :start="params.start ?? 'default'" :ortho="params.ortho ?? false" />
    <div class="handle" :class="{ open: menuOpen }">
      <button
        class="name"
        :class="{ movable: !only }"
        :title="only ? params.title : `${params.title}: drag onto another view to move it there`"
        @pointerdown="grid.startDrag(id, $event)"
      >
        {{ params.title }}
      </button>
      <button ref="menu" class="more" :aria-label="`${params.title} options`" :aria-expanded="menuOpen" @click="toggleMenu">
        <Ellipsis :size="14" />
      </button>
      <div v-if="menuOpen" class="menu" role="menu">
        <button role="menuitem" @click="run(() => store.splitView(id, 'right', grid.docId))">Split right</button>
        <button role="menuitem" @click="run(() => store.splitView(id, 'below', grid.docId))">Split below</button>
        <hr />
        <div class="label">Look from</div>
        <div class="looks">
          <button v-for="l in LOOKS" :key="l.start" role="menuitem" @click="run(() => lookFrom(l.start))">{{ l.label }}</button>
        </div>
        <button
          role="menuitemcheckbox"
          :aria-checked="orthographic"
          title="No perspective: sizes don't shrink with distance (O)"
          @click="run(() => store.setOrthographic(grid.docId, id, !orthographic))"
        >
          <span class="check">{{ orthographic ? "✓" : "" }}</span>Orthographic
        </button>
        <hr />
        <button role="menuitem" :disabled="only" @click="run(() => store.closeView(grid.docId, id))">Close view</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.slot {
  position: relative;
  height: 100%;
}
.slot.dragging {
  opacity: 0.55;
}
.handle {
  position: absolute;
  top: 6px;
  left: 6px;
  display: flex;
  align-items: center;
  gap: 2px;
  z-index: 2;
}
.handle button {
  border: none;
  border-radius: 5px;
  background: rgba(25, 29, 40, 0.55);
  color: #e8ecf2;
  font-size: 12px;
  line-height: 1;
}
.name {
  padding: 5px 8px;
  user-select: none;
  touch-action: none;
}
.name.movable {
  cursor: grab;
}
.name.movable:active {
  cursor: grabbing;
}
.more {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  opacity: 0;
  transition: opacity 0.12s;
}
.slot:hover .more,
.handle.open .more,
.more:focus-visible {
  opacity: 1;
}
.handle button:hover {
  background: rgba(25, 29, 40, 0.85);
}
.menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  display: flex;
  flex-direction: column;
  min-width: 170px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--panel);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
}
.menu button {
  padding: 6px 8px;
  border-radius: 4px;
  background: none;
  color: var(--text);
  text-align: left;
}
.menu button:hover:not(:disabled) {
  background: var(--accent);
  color: white;
}
.menu button:disabled {
  color: var(--muted);
}
.menu hr {
  width: 100%;
  margin: 4px 0;
  border: none;
  border-top: 1px solid var(--border);
}
.menu .label {
  padding: 2px 8px;
  color: var(--muted);
  font-size: 11px;
}
.check {
  display: inline-block;
  width: 14px;
}
.looks {
  display: flex;
  gap: 2px;
}
.looks button {
  flex: 1;
  text-align: center;
}
</style>
