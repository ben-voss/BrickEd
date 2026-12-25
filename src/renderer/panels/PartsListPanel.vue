<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useEditorStore } from "../stores/editor";
import { useLibraryStore } from "../stores/library";
import { colorName, cssColor } from "../colors";
import { partNumber } from "@core/document/partsList";
import type { PartsListScope } from "../editor/Editor";
import { openContextMenu } from "../contextMenu";
import { stableComputed } from "../stable";

/**
 * How many of each part in each colour: in the whole model, the submodel
 * being edited, the selection or the step shown. Clicking a row selects
 * those parts (in the file being edited). Exports as CSV or a BrickLink
 * Wanted List.
 */
const store = useEditorStore();
const library = useLibraryStore();
onMounted(() => library.load());

const scope = ref<PartsListScope>("model");
const SCOPES: { value: PartsListScope; label: string }[] = [
  { value: "model", label: "Whole model" },
  { value: "submodel", label: "This submodel" },
  { value: "selection", label: "Selection" },
  { value: "step", label: "This step" },
];

const entries = stableComputed(() => {
  void store.rev;
  return store.editor?.partsList(scope.value) ?? [];
});
const total = computed(() => entries.value.reduce((n, e) => n + e.count, 0));

const empty = computed(() => {
  if (!store.editor) return "Open a model to see its parts.";
  if (scope.value === "selection") return "Nothing selected.";
  if (scope.value === "step" && store.currentStep === null) return "All steps are shown: pick a step to list its parts.";
  return "No parts.";
});

/** Right-click a row: select those parts, see the part, or copy its number. */
function rowMenu(part: string, color: number, e: MouseEvent) {
  openContextMenu(e, [
    { label: "Select These Parts", run: () => store.editor?.selectPartAndColour(part, color) },
    { label: "Show in Part Panel", run: () => library.pick(part) },
    "-",
    { label: "Copy Part Number", run: () => void navigator.clipboard?.writeText(partNumber(part)) },
  ]);
}

const unmapped = ref<string[]>([]);
async function exportAs(format: "csv" | "bricklink") {
  const missing = await store.exportPartsList(format, scope.value);
  if (missing) unmapped.value = format === "bricklink" ? missing : [];
}
</script>

<template>
  <div class="panel partslist">
    <p v-if="!store.editor" class="muted">No model is open.</p>
    <template v-else>
      <div class="bar">
        <select v-model="scope" aria-label="Parts list scope" @change="unmapped = []">
          <option v-for="s in SCOPES" :key="s.value" :value="s.value">{{ s.label }}</option>
        </select>
        <span class="muted total" data-testid="parts-total">
          {{ total.toLocaleString() }} {{ total === 1 ? "part" : "parts" }}, {{ entries.length }}
          {{ entries.length === 1 ? "kind" : "kinds" }}
        </span>
      </div>

      <p v-if="!entries.length" class="muted">{{ empty }}</p>
      <ul v-else class="rows" aria-label="Parts list">
        <li v-for="e in entries" :key="`${e.part} ${e.color}`">
          <button
            type="button"
            :data-part="e.part"
            :data-color="e.color"
            :title="`Select ${partNumber(e.part)} in ${colorName(library.colorOf(e.color), e.color)}`"
            @click="store.editor?.selectPartAndColour(e.part, e.color)"
            @contextmenu="rowMenu(e.part, e.color, $event)"
          >
            <span class="swatch" :style="{ background: cssColor(library.colorOf(e.color)) }" />
            <span class="text">
              <span class="desc">{{ library.describe(e.part) || partNumber(e.part) }}</span>
              <span class="muted">{{ partNumber(e.part) }} · {{ colorName(library.colorOf(e.color), e.color) }}</span>
            </span>
            <span class="count">×{{ e.count }}</span>
          </button>
        </li>
      </ul>

      <div class="bar exports">
        <button type="button" :disabled="!entries.length" @click="exportAs('csv')">Export CSV…</button>
        <button type="button" :disabled="!entries.length" @click="exportAs('bricklink')">BrickLink Wanted List…</button>
      </div>
      <p v-if="unmapped.length" class="muted note" role="status">
        BrickLink has no match for {{ unmapped.join(", ") }}: those items were exported without a colour.
      </p>
    </template>
  </div>
</template>

<style scoped>
.partslist {
  display: flex;
  flex-direction: column;
  height: 100%;
  box-sizing: border-box;
}
.bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.total {
  font-size: 12px;
}
.rows {
  list-style: none;
  margin: 8px 0;
  padding: 0;
  overflow-y: auto;
  flex: 1;
  min-height: 0;
}
.rows button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 3px 4px;
  border: 0;
  background: none;
  color: inherit;
  text-align: left;
  cursor: pointer;
  border-radius: 3px;
}
.rows button:hover {
  background: var(--hover);
}
.swatch {
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 3px;
  border: 1px solid var(--border);
}
.text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}
.text > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.text .muted {
  font-size: 11px;
}
.count {
  font-variant-numeric: tabular-nums;
}
.note {
  font-size: 12px;
  margin: 6px 0 0;
}
</style>
