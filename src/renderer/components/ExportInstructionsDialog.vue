<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { ref, watch } from "vue";
import { useEditorStore } from "../stores/editor";
import { loadSetting, saveSetting } from "../settings";
import { host } from "../host";
import type { RenderStyle } from "@render/Viewer";

/**
 * Export Instructions: building instructions of the document in front, a
 * step to a picture, as HTML or PDF. Each step is drawn in turn (see
 * renderer/instructions.ts), with a progress bar and Cancel.
 */
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const store = useEditorStore();
const dialog = ref<HTMLDialogElement>();

const choices = ref(loadSetting("instructions"));
const style = ref<RenderStyle>("editor");
const stepCount = ref(0);
const busy = ref(false);
const done = ref(0);
const total = ref(0);
const message = ref<{ kind: "error" | "done"; text: string } | null>(null);
let abort: AbortController | null = null;

/** The browser can't make a PDF itself: it prints, and its print dialog saves one. */
const printsPdf = !host.htmlToPdf;

watch(
  () => props.open,
  (open) => {
    if (!open) return dialog.value?.close();
    message.value = null;
    choices.value = loadSetting("instructions");
    style.value = store.editor?.viewer.renderStyle ?? "editor";
    stepCount.value = store.editor?.stepCount ?? 0;
    dialog.value?.showModal();
  },
);

async function exportInstructions() {
  if (busy.value) return;
  busy.value = true;
  message.value = null;
  done.value = 0;
  total.value = 0;
  saveSetting("instructions", choices.value);
  abort = new AbortController();
  try {
    const where = await store.exportInstructions(
      { ...choices.value, style: style.value },
      (d, t) => {
        done.value = d;
        total.value = t;
      },
      abort.signal,
    );
    if (where) emit("close");
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") message.value = { kind: "done", text: "Stopped." };
    else message.value = { kind: "error", text: e instanceof Error ? e.message : String(e) };
  } finally {
    busy.value = false;
    abort = null;
  }
}

function cancel() {
  if (abort) abort.abort();
  else emit("close");
}

/** Esc stops the drawing rather than closing the dialog under it. */
function onCancel(e: Event) {
  if (!busy.value) return;
  e.preventDefault();
  abort?.abort();
}
</script>

<template>
  <dialog ref="dialog" class="instructions" aria-labelledby="export-instructions-title" @close="emit('close')" @cancel="onCancel">
    <header>
      <h2 id="export-instructions-title">Export Instructions</h2>
      <button class="close" title="Close (Esc)" aria-label="Close" :disabled="busy" @click="emit('close')">✕</button>
    </header>
    <form class="body" @submit.prevent="exportInstructions">
      <p class="intro">Building instructions: a picture of each step, with the parts it needs.</p>
      <fieldset :disabled="busy">
        <div class="row">
          <span class="label">Format</span>
          <div class="segmented" role="radiogroup" aria-label="Format">
            <button
              v-for="f in ['pdf', 'html'] as const"
              :key="f"
              type="button"
              role="radio"
              :aria-checked="choices.format === f"
              :class="{ on: choices.format === f }"
              @click="choices.format = f"
            >
              {{ f.toUpperCase() }}
            </button>
          </div>
        </div>
        <p v-if="printsPdf && choices.format === 'pdf'" class="hint">The print dialog opens: choose Save as PDF.</p>
        <div class="row">
          <span class="label">Page</span>
          <select v-model="choices.size" aria-label="Page size">
            <option value="A4">A4</option>
            <option value="Letter">Letter</option>
          </select>
          <div class="segmented" role="radiogroup" aria-label="Orientation">
            <button
              v-for="o in [true, false]"
              :key="String(o)"
              type="button"
              role="radio"
              :aria-checked="choices.landscape === o"
              :class="{ on: choices.landscape === o }"
              @click="choices.landscape = o"
            >
              {{ o ? "Landscape" : "Portrait" }}
            </button>
          </div>
        </div>
        <div class="row">
          <span class="label">Style</span>
          <div class="segmented" role="radiogroup" aria-label="Style">
            <button
              v-for="s in ['editor', 'realistic'] as const"
              :key="s"
              type="button"
              role="radio"
              :aria-checked="style === s"
              :class="{ on: style === s }"
              @click="style = s"
            >
              {{ s === "editor" ? "Editor" : "Realistic" }}
            </button>
          </div>
        </div>
        <label class="check"><input v-model="choices.fade" type="checkbox" /> Fade the parts of earlier steps</label>
        <label class="check"><input v-model="choices.cover" type="checkbox" /> A cover with the whole model</label>
        <label class="check"><input v-model="choices.partsList" type="checkbox" /> The parts list at the end</label>
      </fieldset>
      <p class="muted">{{ stepCount }} {{ stepCount === 1 ? "step" : "steps" }}, laid out to fill the pages</p>
      <div v-if="busy" class="progress" role="status">
        <progress :value="done" :max="Math.max(total, 1)"></progress>
        <span>{{ total ? `Drawing ${Math.min(done + 1, total)} of ${total}…` : "Getting ready…" }}</span>
      </div>
      <p v-else-if="message" :class="message.kind" role="status">{{ message.text }}</p>
      <footer>
        <button type="button" @click="cancel">{{ busy ? "Stop" : "Cancel" }}</button>
        <button type="submit" class="primary" :disabled="busy || stepCount === 0">Export…</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.instructions {
  width: min(460px, calc(100vw - 40px));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
}
.instructions::backdrop {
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
.intro,
.muted,
.hint {
  margin: 0;
  color: var(--muted);
}
.hint {
  font-size: 12px;
  margin-top: -4px;
}
fieldset {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  border: none;
}
.row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.label {
  width: 110px;
  color: var(--muted);
}
.check {
  display: flex;
  align-items: center;
  gap: 6px;
}
.progress {
  display: grid;
  gap: 4px;
}
.progress progress {
  width: 100%;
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
</style>
