<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useLibraryStore } from "../stores/library";
import SetupSource from "./SetupSource.vue";

/**
 * Setting up what BrickEd reads, the first time it is used (when it has no
 * library, or no Rebrickable data, and hasn't been told to set that up
 * later), or from Settings: the LDraw parts library, which it needs, and
 * Rebrickable's data, which it can do without. Each is downloaded for the
 * user, chosen, or downloaded by hand (see SetupSource).
 */
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const library = useLibraryStore();
const dialog = ref<HTMLDialogElement>();
const libraryReady = computed(() => !!library.status?.path);
const rb = computed(() => library.rebrickable);
const rebrickableReady = computed(() => !!rb.value && rb.value.state !== "none");

watch(
  () => props.open,
  async (open) => {
    if (!open) return dialog.value?.close();
    await library.load();
    if (!rb.value) await library.refreshRebrickable().catch(() => undefined);
    dialog.value?.showModal();
  },
);

function onCancel(e: Event) {
  // Esc: set up later (Settings > Library, or the Parts panel, opens this again).
  e.preventDefault();
  emit("close");
}
</script>

<template>
  <dialog ref="dialog" class="setup" aria-labelledby="setup-title" data-testid="library-setup" @cancel="onCancel" @close="emit('close')">
    <header>
      <h2 id="setup-title">Set up BrickEd</h2>
      <button class="close" title="Set up later (Esc)" aria-label="Close" @click="emit('close')">✕</button>
    </header>
    <div class="body">
      <SetupSource
        source="library"
        title="The LDraw parts library"
        :ready="libraryReady"
        :in-use="library.status?.path ?? null"
        :default-path="library.status?.defaultPath ?? ''"
      >
        BrickEd builds with the parts of the <a href="https://www.ldraw.org/" target="_blank" rel="noopener">LDraw</a> library: free files,
        made by LDraw's volunteers, of every LEGO part they have drawn. It comes as two zip files, which BrickEd reads as they are.
      </SetupSource>
      <SetupSource
        source="rebrickable"
        title="Rebrickable's part data"
        :ready="rebrickableReady"
        :in-use="rb?.path ?? null"
        :default-path="rb?.defaultPath ?? ''"
      >
        <template #badge><span class="optional">optional</span></template>
        <a href="https://rebrickable.com/" target="_blank" rel="noopener">Rebrickable</a> provides data on LEGO parts: which colours each
        part was made in, and the part numbers for <a href="https://www.bricklink.com/" target="_blank" rel="noopener">BrickLink</a> Wanted
        Lists.
      </SetupSource>
    </div>
    <footer>
      <span class="note">Settings › Library changes these later, and downloads updates.</span>
      <button v-if="libraryReady" class="primary" @click="emit('close')">Done</button>
      <button v-else @click="emit('close')">Set Up Later</button>
    </footer>
  </dialog>
</template>

<style scoped>
.setup {
  width: min(640px, calc(100vw - 40px));
  max-height: calc(100vh - 60px);
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
}
.setup[open] {
  display: flex;
  flex-direction: column;
}
.setup::backdrop {
  background: rgba(10, 12, 18, 0.55);
}
header,
footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 16px 8px;
}
footer {
  padding: 8px 16px 12px;
  border-top: 1px solid var(--border);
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
  overflow: auto;
  padding: 0 16px 12px;
}
.optional {
  font-weight: normal;
  font-size: 11px;
  color: var(--muted);
}
.primary:not(:disabled) {
  background: var(--accent-dim);
  border-color: var(--accent);
}
.note {
  color: var(--muted);
  font-size: 12px;
}
</style>
