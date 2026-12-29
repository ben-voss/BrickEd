<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from "vue";
import { useEditorStore } from "../stores/editor";
import PartThumb from "./PartThumb.vue";

/**
 * Replace with Fewer Parts: the ways fewer bricks, plates and tiles fill the
 * space the selected parts do, the one picked shown in the model in their
 * place. ↑ and ↓ pick another, Return keeps it, Esc puts the parts back.
 */
const store = useEditorStore();
const offer = computed(() => store.replaceOffer);
const replaces = computed(() => offer.value?.options[0]?.replaces ?? 0);

/** Up to three pictures of an option's parts, the rest counted. */
const thumbs = (parts: { file: string; color: number }[]) => parts.slice(0, 3);

function onKey(e: KeyboardEvent) {
  const o = offer.value;
  if (!o) return;
  const t = e.target;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
  const handled = () => {
    e.preventDefault();
    e.stopPropagation();
  };
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    handled();
    const n = o.options.length;
    store.showReplacement((o.index + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
  } else if (e.key === "Enter") {
    handled();
    store.endReplacement(true);
  } else if (e.key === "Escape") {
    handled();
    store.endReplacement(false);
  }
}
onMounted(() => window.addEventListener("keydown", onKey, true));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey, true));
</script>

<template>
  <div v-if="offer" class="replace" role="dialog" aria-label="Replace with fewer parts" data-testid="replace-panel">
    <header>Replace {{ replaces }} parts with</header>
    <ul role="listbox" aria-label="Ways to replace them">
      <li
        v-for="(o, i) in offer.options"
        :key="i"
        role="option"
        :aria-selected="i === offer.index"
        :class="{ chosen: i === offer.index }"
        @click="store.showReplacement(i)"
        @dblclick="store.endReplacement(true)"
      >
        <span class="thumbs">
          <PartThumb v-for="(p, k) in thumbs(o.parts)" :key="k" :file="p.file" :colour="p.color" />
        </span>
        <span class="what">
          <span class="label">{{ o.label }}</span>
          <span class="count">{{ o.parts.length }} part{{ o.parts.length === 1 ? "" : "s" }}</span>
          <span v-for="n in o.notes" :key="n" class="note">{{ n }}</span>
        </span>
      </li>
    </ul>
    <footer>
      <span class="keys">↑↓ to choose</span>
      <button @click="store.endReplacement(false)">Cancel</button>
      <button class="primary" @click="store.endReplacement(true)">Replace</button>
    </footer>
  </div>
</template>

<style scoped>
.replace {
  position: absolute;
  top: 38px;
  right: 8px;
  width: 300px;
  max-height: calc(100% - 50px);
  display: flex;
  flex-direction: column;
  border: 1px solid rgba(71, 166, 168, 0.7);
  border-radius: 6px;
  background: rgba(25, 29, 40, 0.94);
  color: #e8ebf0;
  font-size: 13px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
}
header {
  padding: 8px 10px 4px;
  color: var(--muted);
}
ul {
  margin: 0;
  padding: 0 4px;
  list-style: none;
  overflow-y: auto;
}
li {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 4px 6px;
  border-radius: 4px;
  cursor: pointer;
}
li:hover {
  background: var(--hover);
}
li.chosen {
  background: var(--accent-dim);
  outline: 1px solid var(--accent);
}
.thumbs {
  flex: none;
  display: flex;
  width: 48px;
  height: 48px;
  flex-wrap: wrap;
}
.thumbs :deep(*) {
  flex: 1 1 24px;
  min-width: 24px;
  min-height: 24px;
}
.thumbs :deep(*:only-child) {
  flex-basis: 48px;
  height: 48px;
}
.what {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.label {
  overflow-wrap: anywhere;
}
.count {
  color: var(--muted);
  font-size: 12px;
}
.note {
  color: #e6b450;
  font-size: 12px;
}
footer {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
}
.keys {
  flex: 1;
  color: var(--muted);
  font-size: 12px;
}
.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: white;
}
</style>
