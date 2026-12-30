<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useEditorStore } from "../stores/editor";
import { loadSetting, saveSetting } from "../settings";
import { host } from "../host";
import { contentArea, LAYOUT } from "@core/document/instructions";
import type { RenderStyle } from "@render/Viewer";
import type { InstructionOptions, Instructions } from "../instructions";

/**
 * Export Instructions: building instructions of the document in front, a
 * step to a picture, as HTML or PDF, with a preview of their pages. The
 * preview is drawn as the dialog opens and again a moment after a choice
 * changes (see renderer/instructions.ts); Export saves what it shows, so
 * nothing is drawn twice. The format doesn't change the pages.
 */
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const store = useEditorStore();
const dialog = ref<HTMLDialogElement>();

const choices = ref(loadSetting("instructions"));
const style = ref<RenderStyle>("editor");
const stepCount = ref(0);
const done = ref(0);
const total = ref(0);
const saving = ref(false);
const message = ref<{ kind: "error" | "done"; text: string } | null>(null);

/** The browser can't make a PDF itself: it prints, and its print dialog saves one. */
const printsPdf = !host.htmlToPdf;

const options = computed((): InstructionOptions => ({ ...choices.value, style: style.value }));
/** What the pages depend on: every choice but the format. */
const keyOf = (o: InstructionOptions) => JSON.stringify({ ...o, format: null });

/** The pages shown, and the choices they were made with. */
const preview = shallowRef<(Instructions & { key: string }) | null>(null);
/** The pages being drawn, for these choices. */
// (Shallow: compared by identity, so not wrapped in a proxy.)
const building = shallowRef<{ key: string; promise: Promise<Instructions>; abort: AbortController; byUser: boolean } | null>(null);
/** One drawing at a time: the next waits for the last to put the views back. */
let last: Promise<unknown> = Promise.resolve();

const current = computed(() => (preview.value?.key === keyOf(options.value) ? preview.value : null));

const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/** The instructions for the choices made: the preview's, the ones being drawn, or new ones (stopping any others). */
function build(): Promise<Instructions> {
  const o = options.value;
  const key = keyOf(o);
  if (preview.value?.key === key) return Promise.resolve(preview.value);
  if (building.value?.key === key) return building.value.promise;
  building.value?.abort.abort();
  const abort = new AbortController();
  const promise = last.then(async () => {
    abort.signal.throwIfAborted();
    const made = await store.makeInstructions(
      o,
      (d, t) => {
        if (building.value?.abort !== abort) return;
        done.value = d;
        total.value = t;
      },
      abort.signal,
    );
    if (!made) throw new Error("There is no model to make instructions of.");
    return made;
  });
  last = promise.catch(() => {});
  const entry = { key, promise, abort, byUser: false };
  building.value = entry;
  done.value = 0;
  total.value = 0;
  promise.then(
    (made) => {
      if (building.value === entry) preview.value = { ...made, key };
    },
    (e) => {
      if (building.value === entry && !isAbort(e)) message.value = { kind: "error", text: e instanceof Error ? e.message : String(e) };
      if (building.value === entry && isAbort(e) && entry.byUser) message.value = { kind: "done", text: "Stopped." };
    },
  );
  promise
    .finally(() => {
      if (building.value === entry) building.value = null;
    })
    .catch(() => {});
  return promise;
}

/** A drawing waiting for the choices to settle. */
const pending = ref(false);
let soon: ReturnType<typeof setTimeout> | undefined;
/** Whether pages are being drawn, or are about to be. */
const drawing = computed(() => building.value !== null || pending.value);

/** Stops the drawing (or the one about to start); `byUser`: from Stop, which says so. */
function stop(byUser = false) {
  if (pending.value) {
    clearTimeout(soon);
    pending.value = false;
    if (byUser) message.value = { kind: "done", text: "Stopped." };
  }
  if (!building.value) return;
  building.value.byUser = byUser;
  building.value.abort.abort();
}

watch(
  () => keyOf(options.value),
  () => {
    if (!props.open) return;
    message.value = null;
    clearTimeout(soon);
    // Stop drawing pages that are no longer wanted straight away; draw the new ones once the choices settle.
    if (building.value && building.value.key !== keyOf(options.value)) stop();
    pending.value = true;
    done.value = 0;
    total.value = 0;
    soon = setTimeout(() => {
      pending.value = false;
      void build().catch(() => {});
    }, 400);
  },
);

watch(
  () => props.open,
  (open) => {
    clearTimeout(soon);
    pending.value = false;
    if (!open) {
      stop();
      preview.value = null;
      return dialog.value?.close();
    }
    message.value = null;
    choices.value = loadSetting("instructions");
    style.value = store.editor?.viewer.renderStyle ?? "editor";
    stepCount.value = store.editor?.stepCount ?? 0;
    dialog.value?.showModal();
    if (stepCount.value) void build().catch(() => {});
  },
);

onBeforeUnmount(() => {
  clearTimeout(soon);
  stop();
});

async function exportInstructions() {
  if (saving.value) return;
  saving.value = true;
  message.value = null;
  // Draw now, if waiting to.
  clearTimeout(soon);
  pending.value = false;
  saveSetting("instructions", choices.value);
  try {
    const made = await build();
    const where = await store.saveInstructions(made.html, choices.value.format);
    if (where) emit("close");
  } catch (e) {
    if (!isAbort(e)) message.value = { kind: "error", text: e instanceof Error ? e.message : String(e) };
  } finally {
    saving.value = false;
  }
}

function cancel() {
  if (drawing.value) stop(true);
  else emit("close");
}

/** Esc closes the dialog (stopping the drawing); while exporting, it stops the export. */
function onCancel(e: Event) {
  if (!saving.value) return;
  e.preventDefault();
  stop(true);
}

// The preview: the pages at their size, scaled to fit the pane's width.
const pane = ref<HTMLElement>();
const paneWidth = ref(600);
const paneHeight = ref(500);
let resize: ResizeObserver | null = null;
watch(pane, (el) => {
  resize?.disconnect();
  if (!el) return;
  resize = new ResizeObserver(() => {
    paneWidth.value = el.clientWidth;
    paneHeight.value = el.clientHeight;
  });
  resize.observe(el);
});
onBeforeUnmount(() => resize?.disconnect());
const frame = computed(() => {
  const area = contentArea(choices.value.size, choices.value.landscape);
  // The page and its margins, and room either side, in CSS pixels.
  const width = ((area.width + 2 * LAYOUT.margin + 16) * 96) / 25.4;
  const scale = Math.min(1, paneWidth.value / width);
  return { width, height: paneHeight.value / scale, scale };
});
</script>

<template>
  <dialog ref="dialog" class="instructions" aria-labelledby="export-instructions-title" @close="emit('close')" @cancel="onCancel">
    <header>
      <h2 id="export-instructions-title">Export Instructions</h2>
      <button class="close" title="Close (Esc)" aria-label="Close" :disabled="saving" @click="emit('close')">✕</button>
    </header>
    <form class="body" @submit.prevent="exportInstructions">
      <div class="options">
        <p class="intro">Building instructions: a picture of each step, with the parts it needs.</p>
        <fieldset :disabled="saving">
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
          <label class="check"><input v-model="choices.callouts" type="checkbox" /> Small submodels in boxes on the page</label>
        </fieldset>
        <p class="muted" data-testid="instructions-count">
          {{ stepCount }} {{ stepCount === 1 ? "step" : "steps"
          }}<template v-if="current"> on {{ current.pages }} {{ current.pages === 1 ? "page" : "pages" }}</template>
        </p>
        <div v-if="drawing" class="progress" role="status">
          <progress :value="done" :max="Math.max(total, 1)"></progress>
          <span>{{ total ? `Drawing ${Math.min(done + 1, total)} of ${total}…` : "Getting ready…" }}</span>
        </div>
        <p v-else-if="saving" role="status">Saving…</p>
        <p v-else-if="message" :class="message.kind" role="status">{{ message.text }}</p>
        <footer>
          <button type="button" @click="cancel">{{ drawing ? "Stop" : "Cancel" }}</button>
          <button type="submit" class="primary" :disabled="saving || stepCount === 0">Export…</button>
        </footer>
      </div>
      <div ref="pane" class="preview" :class="{ stale: !current }">
        <iframe
          v-if="preview"
          title="Preview of the instructions"
          data-testid="instructions-preview"
          sandbox="allow-same-origin"
          :srcdoc="preview.html"
          :style="{ width: `${frame.width}px`, height: `${frame.height}px`, transform: `scale(${frame.scale})` }"
        ></iframe>
        <p v-else class="empty">{{ stepCount ? "Drawing the pages…" : "The model has no steps." }}</p>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.instructions {
  width: min(1100px, calc(100vw - 40px));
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
  grid-template-columns: 340px 1fr;
  gap: 16px;
  height: min(680px, calc(100vh - 100px));
  padding: 4px 16px 16px;
}
.options {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  overflow: auto;
}
.options footer {
  margin-top: auto;
}
.preview {
  position: relative;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: #c9ccd2;
}
.preview iframe {
  display: block;
  border: none;
  transform-origin: 0 0;
  transition: opacity 0.2s;
}
/* Pages of other choices, while the new ones are drawn. */
.preview.stale iframe {
  opacity: 0.45;
}
.empty {
  margin: 0;
  padding: 24px;
  color: #3b4250;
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
  width: 90px;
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
