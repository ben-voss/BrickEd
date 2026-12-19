<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useEditorStore } from "../stores/editor";
import { useLibraryStore } from "../stores/library";
import PartThumb from "./PartThumb.vue";

/**
 * Replace Substitute Parts: the moved and alias parts the model uses, each
 * with the part it stands for and how many times it is used, to choose
 * which to replace (all of them, to start with).
 */
const store = useEditorStore();
const library = useLibraryStore();
const dialog = ref<HTMLDialogElement>();

const uses = computed(() => store.substituteReview?.uses ?? []);
/** The chosen substitutes, by normalised name. */
const chosen = ref(new Set<string>());

watch(
  () => store.substituteReview,
  (r) => {
    if (!r) return dialog.value?.close();
    chosen.value = new Set(r.uses.map((u) => u.key));
    if (!dialog.value?.open) dialog.value?.showModal();
  },
);

const partsChosen = computed(() => uses.value.reduce((n, u) => n + (chosen.value.has(u.key) ? u.count : 0), 0));
const allChosen = computed(() => uses.value.length > 0 && chosen.value.size === uses.value.length);
const someChosen = computed(() => chosen.value.size > 0 && !allChosen.value);

function toggle(key: string) {
  const s = new Set(chosen.value);
  if (!s.delete(key)) s.add(key);
  chosen.value = s;
}
function toggleAll() {
  chosen.value = allChosen.value ? new Set() : new Set(uses.value.map((u) => u.key));
}

const bare = (file: string) => file.replace(/\.dat$/i, "");
const KIND = { moved: "Moved", alias: "Alias" } as const;
const KIND_TITLE = {
  moved: "Renamed: the library keeps the old number so old models still load",
  alias: "Another number for the same part",
} as const;

function replace() {
  if (chosen.value.size) store.replaceSubstitutes(chosen.value);
}
function cancel() {
  store.substituteReview = null;
}
</script>

<template>
  <dialog ref="dialog" class="substitutes" aria-labelledby="substitutes-title" @close="cancel">
    <header>
      <h2 id="substitutes-title">Replace Substitute Parts</h2>
      <button class="close" title="Close (Esc)" aria-label="Close" @click="cancel">✕</button>
    </header>
    <form class="body" @submit.prevent="replace">
      <p class="intro">
        These parts stand in for other parts. Replacing one puts the part it stands for in its place, so the model looks the same.
      </p>
      <div class="table" role="table" aria-label="Substitute parts">
        <div class="row head" role="row">
          <span role="columnheader">
            <input type="checkbox" aria-label="Replace all" :checked="allChosen" :indeterminate="someChosen" @change="toggleAll" />
          </span>
          <span role="columnheader" class="part-col">Part</span>
          <span role="columnheader">Becomes</span>
          <span role="columnheader">Kind</span>
          <span role="columnheader" class="count">Used</span>
        </div>
        <div class="rows">
          <label v-for="u in uses" :key="u.key" class="row" role="row" :aria-label="bare(u.name)">
            <span role="cell">
              <input type="checkbox" :checked="chosen.has(u.key)" @change="toggle(u.key)" />
            </span>
            <span role="cell" class="thumb"><PartThumb :file="u.to" :colour="u.color" /></span>
            <span role="cell" class="name">{{ bare(u.name) }}</span>
            <span role="cell" class="to">
              <span class="arrow" aria-hidden="true">→</span>
              <span class="to-text">
                <strong>{{ bare(u.to) }}</strong>
                <span class="muted">{{ library.describe(u.to) }}</span>
              </span>
            </span>
            <span role="cell" class="kind" :class="u.kind" :title="KIND_TITLE[u.kind]">{{ KIND[u.kind] }}</span>
            <span role="cell" class="count">× {{ u.count }}</span>
          </label>
        </div>
      </div>
      <footer>
        <button type="button" @click="cancel">Cancel</button>
        <button type="submit" class="primary" :disabled="!chosen.size">
          Replace {{ partsChosen }} Part{{ partsChosen === 1 ? "" : "s" }}
        </button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.substitutes {
  width: min(620px, calc(100vw - 40px));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
}
.substitutes::backdrop {
  background: rgba(10, 12, 18, 0.55);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px 8px;
}
h2 {
  margin: 0;
  font-size: 16px;
}
.close {
  border: none;
  background: none;
  font-size: 16px;
  color: var(--muted);
}
.body {
  display: grid;
  gap: 10px;
  padding: 4px 16px 16px;
}
.intro {
  margin: 0;
  color: var(--muted);
}
.table {
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}
.rows {
  max-height: min(50vh, 420px);
  overflow-y: auto;
}
.row {
  display: grid;
  grid-template-columns: 24px 40px 90px 1fr 56px 44px;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
}
.rows .row {
  border-top: 1px solid var(--border);
  cursor: pointer;
}
.rows .row:hover {
  background: rgba(255, 255, 255, 0.04);
}
.head {
  font-size: 12px;
  color: var(--muted);
}
/* The header's "Part" spans the picture and the number. */
.head .part-col {
  grid-column: span 2;
}
.thumb {
  width: 40px;
  height: 40px;
}
.thumb :deep(*) {
  width: 100%;
  height: 100%;
}
.name {
  font-variant-numeric: tabular-nums;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.to {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.arrow {
  color: var(--muted);
}
.to-text {
  display: grid;
  min-width: 0;
}
.to-text > * {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.muted {
  color: var(--muted);
  font-size: 12px;
}
.kind {
  justify-self: start;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  border: 1px solid var(--border);
  color: var(--muted);
}
.count {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.primary:not(:disabled) {
  background: var(--accent-dim);
  border-color: var(--accent);
}
footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
