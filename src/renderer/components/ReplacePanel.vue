<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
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
const list = ref<HTMLElement>();
// The way picked stays in sight as ↑ and ↓ go down a long list.
watch(
  () => offer.value?.index,
  () => void nextTick(() => list.value?.querySelector("[aria-selected='true']")?.scrollIntoView({ block: "nearest" })),
);

/** An option's parts, one picture for each part and colour, with how many there are of it. */
function thumbs(parts: { file: string; color: number }[]) {
  const out = new Map<string, { file: string; color: number; count: number }>();
  for (const p of parts) {
    const key = `${p.file.toLowerCase()} ${p.color}`;
    const t = out.get(key);
    if (t) t.count++;
    else out.set(key, { file: p.file, color: p.color, count: 1 });
  }
  return [...out.values()];
}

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
    <ul ref="list" role="listbox" aria-label="Ways to replace them">
      <li
        v-for="(o, i) in offer.options"
        :key="i"
        role="option"
        :aria-selected="i === offer.index"
        :class="{ chosen: i === offer.index }"
        @click="store.showReplacement(i)"
        @dblclick="store.endReplacement(true)"
      >
        <span class="what">
          <span class="label">{{ o.label }}</span>
          <span class="count">{{ o.parts.length }} part{{ o.parts.length === 1 ? "" : "s" }}</span>
          <span v-for="n in o.notes" :key="n" class="note">{{ n }}</span>
        </span>
        <span class="thumbs" data-testid="replace-thumbs">
          <span v-for="t in thumbs(o.parts)" :key="`${t.file} ${t.color}`" class="cell" :title="t.file.replace(/\.dat$/i, '')">
            <PartThumb :file="t.file" :colour="t.color" />
            <span v-if="t.count > 1" class="times">× {{ t.count }}</span>
          </span>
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
  width: min(400px, calc(100% - 16px));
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
  flex-direction: column;
  gap: 6px;
  padding: 6px 8px;
  margin-bottom: 2px;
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
/* Every part, a picture each, wrapping: past two rows they scroll. */
.thumbs {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
  gap: 4px;
  max-height: 148px;
  overflow-y: auto;
}
.cell {
  position: relative;
  height: 64px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.04);
}
.cell > :first-child {
  width: 100%;
  height: 100%;
}
.times {
  position: absolute;
  right: 3px;
  bottom: 2px;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(25, 29, 40, 0.85);
  font-size: 11px;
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
