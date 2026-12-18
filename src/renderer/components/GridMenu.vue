<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import { ChevronDown, Magnet } from "lucide-vue-next";
import { useEditorStore } from "../stores/editor";

/**
 * Snapping on or off, and the grid's steps one by one (the presets set all
 * three): how far a move goes across and up or down, and how far a turn goes.
 * The lists follow LeoCAD's. Snapping onto studs is set here too.
 */
const store = useEditorStore();

const ACROSS = [
  { value: 1, label: "1 LDU" },
  { value: 5, label: "¼ stud (5 LDU)" },
  { value: 10, label: "½ stud (10 LDU)" },
  { value: 20, label: "1 stud (20 LDU)" },
  { value: 40, label: "2 studs" },
  { value: 80, label: "4 studs" },
  { value: 160, label: "8 studs" },
];
const VERTICAL = [
  { value: 1, label: "1 LDU" },
  { value: 4, label: "Stud height (4 LDU)" },
  { value: 8, label: "1 plate (8 LDU)" },
  { value: 24, label: "1 brick (24 LDU)" },
  { value: 48, label: "2 bricks" },
  { value: 96, label: "4 bricks" },
  { value: 192, label: "8 bricks" },
];
const ANGLES = [1, 5, 15, 22.5, 30, 45, 60, 90, 180].map((a) => ({ value: a, label: `${a}°` }));

/** A value that isn't in a list (from an older setting) is shown as it is. */
const withCurrent = (list: { value: number; label: string }[], v: number, unit: string) =>
  list.some((o) => o.value === v) ? list : [...list, { value: v, label: `${v}${unit}` }].sort((a, b) => a.value - b.value);

const open = ref(false);
const root = ref<HTMLElement>();
const onOutside = (e: PointerEvent) => {
  if (!root.value?.contains(e.target as Node)) open.value = false;
};
const onKey = (e: KeyboardEvent) => {
  if (e.key !== "Escape") return;
  e.stopPropagation(); // closing the menu, not also deselecting
  open.value = false;
};
watch(open, (o) => {
  if (o) {
    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKey, true);
  } else {
    window.removeEventListener("pointerdown", onOutside, true);
    window.removeEventListener("keydown", onKey, true);
  }
});
onBeforeUnmount(() => (open.value = false));

const pick = (key: "across" | "vertical" | "angle", e: Event) => store.setGrid({ [key]: Number((e.target as HTMLSelectElement).value) });
</script>

<template>
  <div ref="root" class="grid-menu">
    <button
      class="tool snap"
      :class="{ on: store.grid.snap }"
      :disabled="!store.editor"
      :aria-pressed="store.grid.snap"
      aria-label="Snapping"
      :title="
        store.grid.snap
          ? 'Snapping on: the gizmo, new parts and pastes keep to the grid. Click to move freely.'
          : 'Snapping off: the gizmo, new parts and pastes move freely. Click to keep to the grid.'
      "
      @click="store.setGrid({ snap: !store.grid.snap })"
    >
      <Magnet :size="17" />
    </button>
    <button
      class="tool more"
      :disabled="!store.editor"
      :aria-expanded="open"
      aria-label="Grid settings"
      title="Grid settings: the steps for moves and turns"
      @click="open = !open"
    >
      <ChevronDown :size="14" />
    </button>
    <div v-if="open" class="popover" role="dialog" aria-label="Grid settings">
      <label>
        <span>Across</span>
        <select aria-label="Move across" :value="store.grid.across" @change="pick('across', $event)">
          <option v-for="o in withCurrent(ACROSS, store.grid.across, ' LDU')" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </label>
      <label>
        <span>Up and down</span>
        <select aria-label="Move up and down" :value="store.grid.vertical" @change="pick('vertical', $event)">
          <option v-for="o in withCurrent(VERTICAL, store.grid.vertical, ' LDU')" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </label>
      <label>
        <span>Turn</span>
        <select aria-label="Turn" :value="store.grid.angle" @change="pick('angle', $event)">
          <option v-for="o in withCurrent(ANGLES, store.grid.angle, '°')" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </label>
      <label class="check">
        <input type="checkbox" :checked="store.grid.snap" @change="store.setGrid({ snap: ($event.target as HTMLInputElement).checked })" />
        Snap the gizmo, new parts and pastes to the grid
      </label>
      <label class="check">
        <input
          type="checkbox"
          :checked="store.grid.studs"
          @change="store.setGrid({ studs: ($event.target as HTMLInputElement).checked })"
        />
        Put new, pasted and dragged parts on the studs under the pointer (hold ⌥ while dragging not to)
      </label>
      <label class="check">
        <input
          type="checkbox"
          :checked="store.grid.collide"
          @change="store.setGrid({ collide: ($event.target as HTMLInputElement).checked })"
        />
        Collision detection: don't let parts go into each other
      </label>
      <p class="muted">Keys, the toolbar's moves and the Properties panel's ↑ ↓ always step by these. Stud, Plate and LDU set all three.</p>
    </div>
  </div>
</template>

<style scoped>
.grid-menu {
  position: relative;
  display: flex;
  align-items: center;
}
/* As the toolbar's buttons. */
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
.snap.on {
  background: var(--accent-dim);
  border-color: var(--accent);
}
.tool.more {
  width: 18px;
}
.popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 50;
  display: grid;
  gap: 8px;
  width: 260px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--panel);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
  white-space: normal; /* the toolbar doesn't wrap */
  user-select: text;
}
.popover select {
  width: 100%;
  min-width: 0;
}
.popover label {
  display: grid;
  grid-template-columns: 80px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.popover label.check {
  display: flex;
  align-items: flex-start;
}
.popover p {
  margin: 0;
  font-size: 12px;
}
</style>
