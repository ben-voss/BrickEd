<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { onBeforeUnmount, provide, ref } from "vue";
import { GridviewVue, type GridviewApi, type GridviewReadyEvent, type VueComponent } from "dockview-vue";
import ViewSlot from "./ViewSlot.vue";
import { useEditorStore, type DocTab } from "../stores/editor";
import { loadViews, saveViews, savedViews, VIEW_GRID_ORIENTATION, type ViewDrop } from "../layouts";
import { VIEW_GRID } from "./viewGrid";

/**
 * A document's 3D views, in a grid with no tabs: the edges between views
 * resize them, and a view moves by dragging its name (see ViewSlot). Its
 * arrangement follows the document's layout preset, and changes to it are
 * kept for that preset.
 */
const props = defineProps<{ doc: DocTab }>();
const store = useEditorStore();
const root = ref<HTMLElement>();
let api: GridviewApi | null = null;

const components = { view: ViewSlot as unknown as VueComponent };
const count = ref(0);
const dragging = ref<string | null>(null);
/** Where a dragged view would land: the highlighted part of the view under the pointer. */
const drop = ref<{ target: string; where: ViewDrop; box: { left: number; top: number; width: number; height: number } } | null>(null);

function onReady(e: GridviewReadyEvent) {
  api = e.api;
  const d = props.doc;
  loadViews(e.api, d.preset, d.layouts[d.preset] ?? savedViews(d.preset));
  count.value = e.api.panels.length;
  store.registerGrid(d.id, e.api);
  e.api.onDidLayoutChange(() => {
    count.value = e.api.panels.length;
    const layout = e.api.toJSON();
    d.layouts[d.preset] = layout;
    saveViews(d.preset, layout); // new documents start with it
  });
}
onBeforeUnmount(() => store.registerGrid(props.doc.id, null));

/** The view under a point, and which part of it: an edge (go beside it) or the middle (swap). */
function dropAt(x: number, y: number, from: string) {
  const host = root.value!.getBoundingClientRect();
  for (const p of api?.panels ?? []) {
    if (p.id === from) continue;
    const el = root.value!.querySelector(`[data-slot="${CSS.escape(p.id)}"]`);
    const r = el?.getBoundingClientRect();
    if (!r || x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
    const u = (x - r.left) / r.width;
    const v = (y - r.top) / r.height;
    const box = { left: r.left - host.left, top: r.top - host.top, width: r.width, height: r.height };
    if (u > 0.3 && u < 0.7 && v > 0.3 && v < 0.7) return { target: p.id, where: "swap" as const, box };
    const edges = [
      ["left", u],
      ["right", 1 - u],
      ["above", v],
      ["below", 1 - v],
    ] as const;
    const [where] = edges.reduce((a, b) => (b[1] < a[1] ? b : a));
    // The half of the view it would take.
    if (where === "left" || where === "right") box.width /= 2;
    if (where === "above" || where === "below") box.height /= 2;
    if (where === "right") box.left += box.width;
    if (where === "below") box.top += box.height;
    return { target: p.id, where, box };
  }
  return null;
}

function startDrag(id: string, e: PointerEvent) {
  if (e.button !== 0 || count.value < 2) return;
  e.preventDefault();
  const x0 = e.clientX;
  const y0 = e.clientY;
  const move = (ev: PointerEvent) => {
    if (!dragging.value && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
    dragging.value = id;
    drop.value = dropAt(ev.clientX, ev.clientY, id);
  };
  const end = (ev: Event) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    window.removeEventListener("keydown", key, true);
    const d = drop.value;
    const moved = dragging.value;
    dragging.value = null;
    drop.value = null;
    if (ev.type === "pointerup" && moved && d) store.arrangeView(props.doc.id, id, d.target, d.where);
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.stopPropagation();
    drop.value = null;
    end(ev);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
  window.addEventListener("keydown", key, true);
}

provide(VIEW_GRID, { docId: props.doc.id, count, dragging, startDrag });
</script>

<template>
  <div ref="root" class="views" :class="{ moving: !!dragging }">
    <GridviewVue class="grid" :orientation="VIEW_GRID_ORIENTATION" :components="components" @ready="onReady" />
    <div
      v-if="drop"
      class="drop"
      :class="drop.where"
      :style="{ left: `${drop.box.left}px`, top: `${drop.box.top}px`, width: `${drop.box.width}px`, height: `${drop.box.height}px` }"
    >
      <span>{{ drop.where === "swap" ? "Swap" : "" }}</span>
    </div>
  </div>
</template>

<style scoped>
.views {
  position: relative;
  height: 100%;
}
.views.moving {
  cursor: grabbing;
}
.views.moving :deep(canvas) {
  pointer-events: none;
}
.grid {
  --dv-separator-border: var(--border);
  --dv-active-sash-color: var(--accent);
  --dv-background-color: var(--bg);
}
.grid :deep(.dv-view) {
  /* A hairline between views. */
  box-shadow: inset 0 0 0 0.5px var(--border);
}
.drop {
  position: absolute;
  display: grid;
  place-items: center;
  border: 2px solid var(--accent);
  border-radius: 4px;
  background: rgba(80, 160, 255, 0.22);
  color: white;
  font-weight: 600;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  pointer-events: none;
  z-index: 5;
  transition:
    left 0.08s,
    top 0.08s,
    width 0.08s,
    height 0.08s;
}
</style>
