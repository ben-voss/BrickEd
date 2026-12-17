<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed } from "vue";
import { Blend, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Minus, Plus } from "lucide-vue-next";
import type { MenuCommand } from "@shared/ipc";
import { useEditorStore } from "../stores/editor";

/**
 * The building steps of the document in front, across the whole model in
 * build order (a submodel's steps come before the step that places it): all
 * of them, or the model up to one step, with earlier steps faded. A
 * submodel's step edits that submodel. New and pasted parts go into the step
 * shown.
 */
const store = useEditorStore();
const cmd = (c: MenuCommand) => store.command(c);

const all = computed(() => store.currentStep === null);
const count = computed(() => store.stepCount);
const shown = computed(() => store.currentStep ?? count.value);
const label = computed(() => {
  void store.rev;
  if (all.value) return `${count.value} ${count.value === 1 ? "step" : "steps"}`;
  // In dot notation, the place in the whole build too: "Step 9.3.2 (11 of 21)".
  return store.nestedSteps
    ? `Step ${store.editor?.stepLabel(shown.value) ?? shown.value} (${shown.value} of ${count.value})`
    : `Step ${shown.value} of ${count.value}`;
});
/** Which file the step shown builds, for a submodel's step: "Mail Car 2/3". */
const building = computed(() => {
  void store.rev;
  if (all.value) return null;
  const info = store.editor?.stepInfo(shown.value);
  return info && !info.main ? `${info.name.replace(/\.ldr$/i, "")} ${info.step}/${info.count}` : null;
});

function onSlide(e: Event) {
  store.editor?.setStep(Number((e.target as HTMLInputElement).value));
}
</script>

<template>
  <div class="steps" role="toolbar" aria-label="Steps">
    <button class="all" :aria-pressed="all" title="Show every step" @click="cmd('steps-all')">All</button>
    <span class="sep" />
    <button aria-label="First step" title="First step" :disabled="shown === 1 && !all" @click="cmd('step-first')">
      <ChevronFirst :size="15" />
    </button>
    <button aria-label="Previous step" title="Previous step (⌥←)" :disabled="shown === 1 && !all" @click="cmd('step-previous')">
      <ChevronLeft :size="15" />
    </button>
    <input
      class="slider"
      type="range"
      aria-label="Step"
      min="1"
      :max="count"
      :value="shown"
      :disabled="count < 2"
      :class="{ dim: all }"
      @input="onSlide"
    />
    <button aria-label="Next step" title="Next step (⌥→)" :disabled="shown === count && !all" @click="cmd('step-next')">
      <ChevronRight :size="15" />
    </button>
    <button aria-label="Last step" title="Last step" :disabled="shown === count && !all" @click="cmd('step-last')">
      <ChevronLast :size="15" />
    </button>
    <span class="label" aria-live="polite" :title="building ? `${label} · ${building}` : label"
      >{{ label }}<span v-if="building" class="building" data-testid="step-building"> · {{ building }}</span></span
    >
    <span class="sep" />
    <button aria-label="Insert step after" title="Insert an empty step after this one, and show it" @click="cmd('step-insert-after')">
      <Plus :size="15" />
    </button>
    <button
      aria-label="Remove step"
      title="Remove this step: its parts join the step before"
      :disabled="count < 2"
      @click="cmd('step-remove')"
    >
      <Minus :size="15" />
    </button>
    <button
      class="text"
      title="Move the selected parts into this step"
      :disabled="all || store.selection.length === 0"
      @click="cmd('step-move-here')"
    >
      Move selection here
    </button>
    <span class="grow" />
    <button
      class="text numbering"
      aria-label="Number submodel steps 1.1, 1.2"
      title="Number a submodel's steps under the step that places it (1, 1.1, 1.2, 2…), or 1 to the last through the whole model"
      :aria-pressed="store.nestedSteps"
      @click="cmd('step-numbering')"
    >
      1.1
    </button>
    <button aria-label="Fade earlier steps" title="Fade earlier steps" :aria-pressed="store.fadeSteps" @click="cmd('step-fade')">
      <Blend :size="15" />
    </button>
  </div>
</template>

<style scoped>
.steps {
  display: flex;
  align-items: center;
  flex: none;
  gap: 2px;
  height: 32px;
  padding: 0 6px;
  border-top: 1px solid var(--border);
  background: var(--panel);
  color: var(--text);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
}
button {
  display: grid;
  place-items: center;
  min-width: 24px;
  height: 24px;
  padding: 0 4px;
  border: none;
  border-radius: 4px;
  background: none;
  color: inherit;
  font-size: 12px;
}
button:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.08);
}
button:disabled {
  color: var(--muted);
  opacity: 0.5;
}
button[aria-pressed="true"] {
  background: var(--accent);
  color: white;
}
.all {
  padding: 0 8px;
}
.text {
  padding: 0 8px;
}
.slider {
  flex: 0 1 260px;
  min-width: 60px;
  accent-color: var(--accent);
}
.slider.dim {
  opacity: 0.45;
}
/*
 * A fixed width (as the slider's), whatever the text: so the slider and the
 * buttons after it stay put as steps are shown. Long labels are cut short
 * (the whole text is the label's title).
 */
.label {
  flex: 0 1 230px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 0 6px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.sep {
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background: var(--border);
}
.grow {
  flex: 1;
}
.building {
  color: var(--muted);
}
</style>
