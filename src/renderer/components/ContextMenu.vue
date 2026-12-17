<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Check } from "lucide-vue-next";
import { closeContextMenu, contextMenu, type MenuItem } from "../contextMenu";

/**
 * The right-click menu (see contextMenu.ts), drawn like the menu bar's
 * menus. It opens at the pointer, kept inside the window; the arrow keys
 * and Enter work it, and Esc, a click elsewhere, scrolling or leaving the
 * window close it.
 */
const el = ref<HTMLElement>();
const pos = ref({ left: 0, top: 0 });
/** The item the keys are on (its index in the menu's entries), or -1. */
const active = ref(-1);

watch(contextMenu, async (m) => {
  active.value = -1;
  if (!m) return;
  pos.value = { left: m.x, top: m.y };
  await nextTick();
  const r = el.value?.getBoundingClientRect();
  if (!r) return;
  // Kept inside the window: flipped to the pointer's other side where it would run off.
  const left = m.x + r.width > window.innerWidth - 4 ? Math.max(4, m.x - r.width) : m.x;
  const top = m.y + r.height > window.innerHeight - 4 ? Math.max(4, m.y - r.height) : m.y;
  pos.value = { left, top };
  el.value?.focus({ preventScroll: true });
});

function choose(item: MenuItem) {
  if (item.disabled || !item.run) return;
  closeContextMenu();
  item.run();
}

/** The next item that can be chosen, from `from`, stepping by `d` (round the ends). */
function nextEnabled(from: number, d: 1 | -1) {
  const items = contextMenu.value?.items ?? [];
  for (let n = 1; n <= items.length; n++) {
    const i = (from + d * n + items.length * 2) % items.length;
    const x = items[i];
    if (x !== "-" && !x.disabled) return i;
  }
  return -1;
}

function onKeydown(e: KeyboardEvent) {
  const m = contextMenu.value;
  if (!m) return;
  e.stopPropagation(); // not to the views' editing keys
  if (e.key === "Escape") closeContextMenu();
  else if (e.key === "ArrowDown") active.value = nextEnabled(active.value < 0 ? -1 : active.value, 1);
  else if (e.key === "ArrowUp") active.value = nextEnabled(active.value < 0 ? m.items.length : active.value, -1);
  else if (e.key === "Enter" || e.key === " ") {
    const x = m.items[active.value];
    if (x && x !== "-") choose(x);
  } else if (e.key === "Tab") closeContextMenu();
  else return;
  e.preventDefault();
}

const onDown = (e: PointerEvent) => {
  if (contextMenu.value && !el.value?.contains(e.target as Node)) closeContextMenu();
};
const onWheel = (e: WheelEvent) => {
  if (contextMenu.value && !el.value?.contains(e.target as Node)) closeContextMenu();
};
const close = () => closeContextMenu();
onMounted(() => {
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("wheel", onWheel, { capture: true, passive: true });
  window.addEventListener("blur", close);
  window.addEventListener("resize", close);
});
onBeforeUnmount(() => {
  window.removeEventListener("pointerdown", onDown, true);
  window.removeEventListener("wheel", onWheel, true);
  window.removeEventListener("blur", close);
  window.removeEventListener("resize", close);
});
</script>

<template>
  <Teleport to="body">
    <ul
      v-if="contextMenu"
      ref="el"
      class="context-menu"
      role="menu"
      aria-label="Context menu"
      tabindex="-1"
      :style="{ left: `${pos.left}px`, top: `${pos.top}px` }"
      @keydown="onKeydown"
      @contextmenu.prevent
    >
      <template v-for="(x, i) in contextMenu.items" :key="i">
        <li v-if="x === '-'" class="separator" role="separator" />
        <li
          v-else
          class="item"
          :class="{ disabled: x.disabled, active: i === active, danger: x.danger }"
          role="menuitem"
          :aria-label="x.label"
          :aria-keyshortcuts="x.shortcut"
          :aria-disabled="x.disabled || undefined"
          @pointerenter="active = x.disabled ? -1 : i"
          @pointerleave="active = -1"
          @click="choose(x)"
        >
          <span class="check"><Check v-if="x.checked" :size="13" /></span>
          <span class="label">{{ x.label }}</span>
          <span v-if="x.shortcut" class="shortcut">{{ x.shortcut }}</span>
        </li>
      </template>
    </ul>
  </Teleport>
</template>

<style scoped>
.context-menu {
  position: fixed;
  z-index: 2000;
  min-width: 200px;
  max-height: calc(100vh - 8px);
  overflow-y: auto;
  margin: 0;
  padding: 4px;
  list-style: none;
  background: var(--panel-2);
  border: 1px solid var(--border);
  border-radius: 6px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  font-size: 13px;
  outline: none;
  user-select: none;
}
.item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px 4px 4px;
  border-radius: 4px;
  white-space: nowrap;
  cursor: default;
}
.item.active {
  background: var(--accent-dim);
}
.item.disabled {
  opacity: 0.45;
}
.item.danger .label {
  color: #ff8a80;
}
.check {
  display: inline-flex;
  width: 14px;
}
.label {
  flex: 1;
}
.shortcut {
  margin-left: 24px;
  color: var(--muted);
}
.separator {
  height: 1px;
  margin: 4px 6px;
  background: var(--border);
}
</style>
