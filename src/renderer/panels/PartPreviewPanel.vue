<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { PartPreview } from "@render/parts/PartPreview";
import { useLibraryStore } from "../stores/library";
import { useEditorStore } from "../stores/editor";
import { partModels } from "../thumbnails";
import { PART_DRAG_TYPE, preparePartDrag, setPartDragImage } from "../dnd";

/**
 * The part picked in the parts panel, large, in the current colour: drag to
 * turn it, right-drag to pan, scroll to zoom, double-click for the standard
 * view. Drag the name onto the model to add one.
 */
const library = useLibraryStore();
const store = useEditorStore();
const host = ref<HTMLElement>();
const state = ref({ loading: false, missing: false });
let preview: PartPreview | null = null;

const description = computed(() => (library.picked ? library.describe(library.picked) : ""));

function update() {
  void preview?.show(library.picked, store.currentColor);
}

function create() {
  preview?.dispose();
  preview = new PartPreview(host.value!, partModels(library.colors));
  preview.onChange = (s) => (state.value = s);
  update();
}

onMounted(async () => {
  await library.load();
  if (host.value) create();
});
// Another library: new models to show.
watch(
  () => library.generation,
  () => host.value && create(),
);
watch(() => [library.picked, store.currentColor, library.colors], update);
// Its picture ready for dragging it onto the model.
watch(
  () => [library.picked, store.currentColor, library.colors] as const,
  ([file, colour, colours]) => file && preparePartDrag(file, colour, colours),
  { immediate: true },
);
onBeforeUnmount(() => preview?.dispose());

function onDragStart(e: DragEvent) {
  if (!library.picked || !store.editor) return e.preventDefault();
  e.dataTransfer!.setData(PART_DRAG_TYPE, library.picked);
  e.dataTransfer!.setData("text/plain", library.picked);
  e.dataTransfer!.effectAllowed = "copy";
  setPartDragImage(e, library.picked, store.currentColor);
}
</script>

<template>
  <div class="preview">
    <div ref="host" class="view" title="Drag to turn · right-drag to pan · scroll to zoom · double-click to reset" />
    <p v-if="!library.picked" class="hint muted">Click a part in Parts to see it here.</p>
    <p v-else-if="state.loading" class="hint muted">Loading…</p>
    <p v-else-if="state.missing" class="hint muted">{{ library.picked }} couldn't be loaded.</p>
    <div
      v-if="library.picked"
      class="caption"
      :draggable="!!store.editor"
      :title="store.editor ? 'Drag onto the model to add one' : undefined"
      @dragstart="onDragStart"
    >
      <span class="num">{{ library.picked.replace(/\.dat$/i, "") }}</span>
      <span class="desc">{{ description }}</span>
    </div>
  </div>
</template>

<style scoped>
.preview {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 0;
}
.view {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  cursor: grab;
}
.view:active {
  cursor: grabbing;
}
.hint {
  position: absolute;
  inset: 0 0 auto;
  margin: 0;
  padding: 12px;
  text-align: center;
  pointer-events: none;
}
.caption {
  display: flex;
  gap: 8px;
  padding: 4px 8px;
  border-top: 1px solid var(--border);
  white-space: nowrap;
  cursor: grab;
}
.num {
  flex: none;
  color: var(--muted);
}
.desc {
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
