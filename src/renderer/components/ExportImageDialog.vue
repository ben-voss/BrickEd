<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useEditorStore } from "../stores/editor";
import { loadSetting, saveSetting } from "../settings";

/**
 * Export Image: a PNG of the active view at any size (up to what the GPU
 * allows), optionally with a transparent background. The size starts at the
 * view's own (in device pixels), doubled; its shape can follow the view's.
 */
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const store = useEditorStore();
const dialog = ref<HTMLDialogElement>();
const widthInput = ref<HTMLInputElement>();

const width = ref(1920);
const height = ref(1080);
const keepShape = ref(true);
const transparent = ref(loadSetting("imageTransparent"));
const busy = ref(false);
const message = ref<{ kind: "error" | "done"; text: string } | null>(null);

/** The active view's size in device pixels, and the largest side the GPU draws. */
const view = ref({ width: 1, height: 1 });
const max = ref(8192);
const aspect = computed(() => view.value.width / view.value.height);

const PRESETS = computed(() => [
  { label: "View size", w: view.value.width, h: view.value.height },
  { label: "2×", w: view.value.width * 2, h: view.value.height * 2 },
  { label: "1920 × 1080", w: 1920, h: 1080 },
  { label: "3840 × 2160", w: 3840, h: 2160 },
  { label: "2048 × 2048", w: 2048, h: 2048 },
]);

watch(
  () => props.open,
  async (open) => {
    if (!open) return dialog.value?.close();
    message.value = null;
    const viewer = store.editor?.viewer;
    const v = viewer?.activeView;
    if (viewer && v) {
      view.value = { width: Math.max(v.pixelWidth, 1), height: Math.max(v.pixelHeight, 1) };
      max.value = viewer.maxImageSize;
    }
    setSize(view.value.width * 2, view.value.height * 2, false);
    keepShape.value = true;
    dialog.value?.showModal();
    await nextTick();
    widthInput.value?.select();
  },
);

/** Sets the size, scaled down (keeping its shape) to fit the largest side. */
function setSize(w: number, h: number, free = true) {
  const s = Math.min(1, max.value / Math.max(w, h));
  width.value = Math.max(1, Math.round(w * s));
  height.value = Math.max(1, Math.round(h * s));
  if (free) keepShape.value = Math.abs(w / h - aspect.value) < 0.01;
}

function onWidth() {
  if (keepShape.value) height.value = Math.max(1, Math.round(width.value / aspect.value));
}
function onHeight() {
  if (keepShape.value) width.value = Math.max(1, Math.round(height.value * aspect.value));
}
function onKeepShape() {
  if (keepShape.value) onWidth();
}

const problem = computed(() => {
  const [w, h] = [width.value, height.value];
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) return "Width and height are whole numbers of pixels.";
  if (w > max.value || h > max.value) return `At most ${max.value} pixels on a side.`;
  if (w * h > 36e6) return "At most 36 million pixels.";
  return null;
});

async function exportImage() {
  if (busy.value || problem.value) return;
  busy.value = true;
  message.value = null;
  saveSetting("imageTransparent", transparent.value);
  // Let "Rendering…" show before the GPU gets busy.
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
  try {
    const where = await store.exportImage(width.value, height.value, transparent.value);
    if (where) {
      message.value = { kind: "done", text: `Saved ${where}.` };
      emit("close");
    }
  } catch (e) {
    message.value = { kind: "error", text: e instanceof Error ? e.message : String(e) };
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <dialog ref="dialog" class="export" aria-labelledby="export-image-title" @close="emit('close')">
    <header>
      <h2 id="export-image-title">Export Image</h2>
      <button class="close" title="Close (Esc)" aria-label="Close" @click="emit('close')">✕</button>
    </header>
    <form class="body" @submit.prevent="exportImage">
      <p class="intro">A PNG of the active view, without the selection, gizmo or axes.</p>
      <div class="size">
        <label
          >Width
          <input ref="widthInput" v-model.number="width" type="number" min="1" :max="max" step="1" @input="onWidth" />
        </label>
        <span class="by">×</span>
        <label
          >Height
          <input v-model.number="height" type="number" min="1" :max="max" step="1" @input="onHeight" />
        </label>
        <span class="muted">pixels</span>
      </div>
      <div class="presets">
        <button v-for="p in PRESETS" :key="p.label" type="button" @click="setSize(p.w, p.h)">{{ p.label }}</button>
      </div>
      <label class="check"><input v-model="keepShape" type="checkbox" @change="onKeepShape" /> Keep the view's shape</label>
      <label class="check"><input v-model="transparent" type="checkbox" /> Transparent background</label>
      <p v-if="problem" class="error" role="alert">{{ problem }}</p>
      <p v-else-if="message" :class="message.kind" role="status">{{ message.text }}</p>
      <footer>
        <span v-if="busy" class="muted" role="status">Rendering…</span>
        <button type="button" @click="emit('close')">Cancel</button>
        <button type="submit" class="primary" :disabled="busy || !!problem">Export…</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.export {
  width: min(440px, calc(100vw - 40px));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
}
.export::backdrop {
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
.size {
  display: flex;
  align-items: end;
  gap: 8px;
}
.size label {
  display: grid;
  gap: 2px;
  font-size: 12px;
  color: var(--muted);
}
.size input {
  width: 90px;
}
.by {
  padding-bottom: 4px;
}
.presets {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.presets button {
  font-size: 12px;
}
.check {
  display: flex;
  align-items: center;
  gap: 6px;
}
.primary:not(:disabled) {
  background: var(--accent-dim);
  border-color: var(--accent);
}
.error {
  margin: 0;
  color: var(--danger);
}
.done {
  margin: 0;
}
footer {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
}
footer .muted {
  margin-right: auto;
}
</style>
