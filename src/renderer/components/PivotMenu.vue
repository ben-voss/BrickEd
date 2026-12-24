<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ChevronDown, LocateFixed } from "lucide-vue-next";
import { formatNumber } from "@core/document/io";
import type { PivotMode } from "../editor/Editor";
import { useEditorStore } from "../stores/editor";

/**
 * What the selection turns about: the pivot setting, or a point picked on
 * the model (P), which takes its place until cleared (⌥P).
 */
const store = useEditorStore();

const MODES: { value: PivotMode; label: string; title: string }[] = [
  { value: "auto", label: "Automatic", title: "One part turns about its own origin; several about their centre" },
  { value: "centre", label: "Centre of the selection", title: "The middle of the selection's bounds, even for one part" },
  { value: "origin", label: "Origin of the first part", title: "The origin of the part selected first" },
];

const picked = computed(() => {
  void store.rev;
  const p = store.editor?.pivotPoint;
  return p ? [p.x, p.y, p.z].map(formatNumber).join(", ") : null;
});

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

function pick() {
  open.value = false;
  store.command("pick-pivot");
}
</script>

<template>
  <div ref="root" class="pivot-menu">
    <button
      class="tool"
      :class="{ on: picked }"
      :disabled="!store.editor"
      :aria-pressed="!!picked"
      aria-label="Pick pivot point"
      :title="
        picked
          ? `Turning about a picked point (${picked}). Click to pick another (P); ⌥P clears it.`
          : 'Pick a point on the model to turn about (P)'
      "
      @click="pick"
    >
      <LocateFixed :size="17" />
    </button>
    <button
      class="tool more"
      :disabled="!store.editor"
      :aria-expanded="open"
      aria-label="Pivot"
      title="What the selection turns about"
      @click="open = !open"
    >
      <ChevronDown :size="14" />
    </button>
    <div v-if="open" class="popover" role="dialog" aria-label="Pivot">
      <p class="muted">Turn the selection about</p>
      <label v-for="m in MODES" :key="m.value" :title="m.title">
        <input type="radio" name="pivot" :value="m.value" :checked="store.pivotMode === m.value" @change="store.setPivotMode(m.value)" />
        {{ m.label }}
      </label>
      <div class="point">
        <template v-if="picked">
          <span
            >Picked point: <strong>{{ picked }}</strong></span
          >
          <button class="link" @click="store.command('clear-pivot')">Clear (⌥P)</button>
        </template>
        <button v-else class="link" @click="pick">Pick a point on the model (P)…</button>
      </div>
      <p class="muted note">A picked point takes the place of the setting, and moves with the selection.</p>
    </div>
  </div>
</template>

<style scoped>
.pivot-menu {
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
.tool.on {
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
  gap: 6px;
  width: 250px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--panel);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
  white-space: normal; /* the toolbar doesn't wrap */
  font-size: 12px;
}
.popover p {
  margin: 0;
}
.popover label {
  display: flex;
  align-items: center;
  gap: 6px;
}
.point {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
}
</style>
