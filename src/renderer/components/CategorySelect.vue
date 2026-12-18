<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
/**
 * A dropdown of the part categories and their groups, in place of a native
 * select: typing finds the first entry starting with what's typed, and
 * scrolls it to the top of the list, so a category's groups show below it
 * (a native menu puts the match wherever the system likes, often at the
 * bottom). Arrow keys, Home, End, Page Up and Down move; Enter or a click
 * chooses; Esc or a click away closes.
 */
import { computed, nextTick, onBeforeUnmount, ref } from "vue";
import { ChevronDown } from "lucide-vue-next";

export interface CategoryOption {
  value: string;
  /** As shown: "Brick", or "Brick – Plain" for a group (indented). */
  label: string;
  group: boolean;
}

const props = defineProps<{ modelValue: string; options: CategoryOption[]; label: string }>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

/** How long a pause starts a new search, as in native lists. */
const TYPE_PAUSE = 800;

const open = ref(false);
const active = ref(0);
const button = ref<HTMLButtonElement>();
const list = ref<HTMLUListElement>();
const place = ref({ left: 0, top: 0, width: 0, maxHeight: 0 });
const selected = computed(() => props.options.find((o) => o.value === props.modelValue) ?? props.options[0]);
const id = `category-${Math.random().toString(36).slice(2)}`;

let typed = "";
let typedAt = 0;

function optionEl(i: number): HTMLElement | null {
  return list.value?.querySelector<HTMLElement>(`[data-index="${i}"]`) ?? null;
}

/** Scrolls entry `i` into view: to the top of the list (`top`), else just enough. */
function reveal(i: number, top: boolean) {
  const el = optionEl(i);
  const l = list.value;
  if (!el || !l) return;
  if (top) l.scrollTop = el.offsetTop - l.clientTop - 4;
  else el.scrollIntoView({ block: "nearest" });
}

async function show() {
  if (open.value) return;
  const r = button.value!.getBoundingClientRect();
  const below = window.innerHeight - r.bottom - 8;
  place.value = { left: r.left, top: r.bottom + 2, width: Math.max(r.width, 220), maxHeight: Math.max(below, 160) };
  active.value = Math.max(
    0,
    props.options.findIndex((o) => o.value === props.modelValue),
  );
  open.value = true;
  window.addEventListener("pointerdown", onAway, true);
  await nextTick();
  reveal(active.value, true);
}

function close(focus = true) {
  if (!open.value) return;
  open.value = false;
  typed = "";
  window.removeEventListener("pointerdown", onAway, true);
  if (focus) button.value?.focus();
}

function choose(i: number) {
  const o = props.options[i];
  if (o && o.value !== props.modelValue) emit("update:modelValue", o.value);
  close();
}

function onAway(e: PointerEvent) {
  const t = e.target as Node;
  if (!list.value?.contains(t) && !button.value?.contains(t)) close(false);
}

function move(to: number) {
  active.value = Math.min(Math.max(to, 0), props.options.length - 1);
  reveal(active.value, false);
}

/** Typing: the first entry (category, or "Category – group") starting with what's typed since the last pause. */
async function find(key: string) {
  const now = performance.now();
  typed = now - typedAt > TYPE_PAUSE ? key : typed + key;
  typedAt = now;
  const q = typed.toLowerCase();
  const i = props.options.findIndex((o) => o.label.toLowerCase().startsWith(q));
  if (i < 0) return;
  await show();
  active.value = i;
  reveal(i, true);
}

function onKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const page = Math.max(Math.floor((list.value?.clientHeight ?? 200) / 22) - 1, 1);
  const keys: Record<string, () => void> = {
    ArrowDown: () => (open.value ? move(active.value + 1) : void show()),
    ArrowUp: () => (open.value ? move(active.value - 1) : void show()),
    PageDown: () => open.value && move(active.value + page),
    PageUp: () => open.value && move(active.value - page),
    Home: () => open.value && move(0),
    End: () => open.value && move(props.options.length - 1),
    Enter: () => (open.value ? choose(active.value) : void show()),
    Escape: () => close(),
    Tab: () => close(false),
    " ": () => (open.value && !typed ? choose(active.value) : open.value ? void find(" ") : void show()),
  };
  // The keys it takes go no further: letters are the 3D view's shortcuts (P, H...), arrows nudge.
  const run = keys[e.key];
  if (run) {
    if (e.key === "Tab") return run();
    if (e.key === "Escape" && !open.value) return;
    e.preventDefault();
    e.stopPropagation();
    run();
    return;
  }
  if (e.key.length === 1) {
    e.preventDefault();
    e.stopPropagation();
    void find(e.key);
  }
}

onBeforeUnmount(() => window.removeEventListener("pointerdown", onAway, true));
</script>

<template>
  <button
    ref="button"
    type="button"
    class="category-select"
    role="combobox"
    :aria-label="label"
    aria-haspopup="listbox"
    :aria-expanded="open"
    :aria-controls="id"
    :aria-activedescendant="open ? `${id}-${active}` : undefined"
    @click="open ? close() : void show()"
    @keydown="onKey"
  >
    <span class="value">{{ selected?.label }}</span>
    <ChevronDown :size="14" class="chevron" />
  </button>
  <Teleport to="body">
    <ul
      v-if="open"
      :id="id"
      ref="list"
      class="category-list"
      role="listbox"
      :aria-label="label"
      :style="{
        left: `${place.left}px`,
        top: `${place.top}px`,
        minWidth: `${place.width}px`,
        maxHeight: `${place.maxHeight}px`,
      }"
      @mousedown.prevent
    >
      <li
        v-for="(o, i) in options"
        :id="`${id}-${i}`"
        :key="o.value"
        role="option"
        :data-index="i"
        :data-value="o.value"
        :aria-selected="o.value === modelValue"
        :class="{ active: i === active, group: o.group, chosen: o.value === modelValue }"
        @pointermove="active = i"
        @click="choose(i)"
      >
        {{ o.label }}
      </li>
    </ul>
  </Teleport>
</template>

<style scoped>
/* Takes the room left in its row, as the search field does. */
.category-select {
  flex: 1;
  width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  text-align: left;
  min-width: 0;
}
.value {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chevron {
  flex: none;
  opacity: 0.7;
}
.category-list {
  position: fixed;
  z-index: 2000;
  overflow-y: auto;
  margin: 0;
  padding: 4px;
  list-style: none;
  background: var(--panel-2);
  border: 1px solid var(--border);
  border-radius: 6px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  font-size: 13px;
  user-select: none;
}
li {
  padding: 3px 8px;
  border-radius: 4px;
  white-space: nowrap;
  cursor: default;
}
li.group {
  padding-left: 22px;
}
li.chosen {
  color: var(--accent);
}
li.active {
  background: var(--accent-dim);
}
</style>
