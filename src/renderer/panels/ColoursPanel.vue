<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type { ColorDef } from "@core/types";
import { useLibraryStore } from "../stores/library";
import { useEditorStore } from "../stores/editor";
import { colorLabel, colorName, cssColor } from "../colors";
import { openContextMenu } from "../contextMenu";
import { stableComputed } from "../stable";

/**
 * LDConfig colours grouped by finish (after bricked's ColorBrowserPanel),
 * after the colours the model uses (most used first). Clicking one makes it
 * the colour for new parts and recolours the selection. Selecting parts of
 * one colour makes it the current colour; the selection's colours are
 * marked. Hovering a square names its colour in a tooltip.
 *
 * For one part (the selection's, when its parts are all the same part, else
 * the one picked in the Parts panel), the colours it was never made in carry
 * a no-entry sign, from Rebrickable's data. They can still be used: LDraw
 * models may be any colour.
 */
const library = useLibraryStore();
const store = useEditorStore();
onMounted(() => library.load());

const GROUPS: { label: string; test: (c: ColorDef) => boolean }[] = [
  { label: "Solid", test: (c) => c.material === "plastic" && c.alpha >= 1 },
  { label: "Transparent", test: (c) => c.alpha < 1 },
  { label: "Chrome", test: (c) => c.material === "chrome" },
  { label: "Metallic", test: (c) => c.material === "metal" },
  { label: "Pearl", test: (c) => c.material === "pearl" },
  { label: "Rubber", test: (c) => c.material === "rubber" },
  { label: "Other", test: () => true },
];

const groups = computed(() => {
  const left = library.colors.filter((c) => c.code !== 16 && c.code !== 24);
  return GROUPS.map((g) => {
    const items = left.filter((c) => g.test(c));
    for (const c of items) left.splice(left.indexOf(c), 1);
    return { label: g.label, items };
  }).filter((g) => g.items.length > 0);
});

/** The colours of the model's parts (every copy, as drawn), most used first. */
const inModel = stableComputed(() => {
  void store.rev;
  const counts = new Map<number, number>();
  for (const e of store.editor?.partsList("model") ?? []) counts.set(e.color, (counts.get(e.color) ?? 0) + e.count);
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([code, count]) => ({ c: library.colorOf(code), code, count }))
    .filter((x): x is { c: ColorDef; code: number; count: number } => !!x.c);
});

const inSelection = computed(() => new Set(store.selectionColors));

/** The part whose colours are shown: the selection's, if all one part; with nothing selected, the one picked in Parts. */
const part = computed(() => {
  void store.selection;
  const refs = store.editor?.selectedRefs() ?? [];
  if (!refs.length) return library.picked;
  const files = new Set(refs.map((r) => r.file.toLowerCase()));
  return files.size === 1 ? refs[0].file : null;
});
/** The colours that part was made in (null: no part, or Rebrickable doesn't know it). */
const made = computed(() => (part.value && library.partData ? library.madeIn(part.value) : null));
const partLabel = computed(() => {
  if (!part.value) return "";
  const number = part.value.replace(/^.*[\\/]/, "").replace(/\.dat$/i, "");
  const d = library.describe(part.value);
  return d ? `${number} ${d}` : number;
});
const unmade = (code: number) => made.value !== null && !made.value.has(code);

const chipTitle = (c: ColorDef, count?: number) =>
  `${colorLabel(c, c.code)}${count === undefined ? "" : `: ${count} ${count === 1 ? "part" : "parts"}`}${inSelection.value.has(c.code) ? " (selected)" : ""}${unmade(c.code) ? " · never made in this colour" : ""}`;

/** The tooltip of the square under the pointer, shown at once below it (kept inside the window). */
const tip = ref<{ text: string; x: number; y: number } | null>(null);
function showTip(ev: MouseEvent | FocusEvent, text: string) {
  const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
  tip.value = { text, x: r.left + r.width / 2, y: r.bottom + 4 };
}
const tipStyle = computed(() => {
  if (!tip.value) return {};
  const half = Math.min(tip.value.text.length * 3.5 + 8, 160);
  const x = Math.max(half + 4, Math.min(window.innerWidth - half - 4, tip.value.x));
  return { left: `${x}px`, top: `${tip.value.y}px` };
});

function choose(c: ColorDef) {
  store.currentColor = c.code;
  store.editor?.recolourSelection(c.code);
}

/** Right-click: use it for new parts only, recolour only, or select the parts in it. */
function chipMenu(c: ColorDef, e: MouseEvent) {
  tip.value = null;
  const name = colorName(c, c.code);
  const n = store.selection.length;
  openContextMenu(e, [
    { label: "Use for New Parts", run: () => (store.currentColor = c.code), checked: store.currentColor === c.code },
    {
      label: n > 1 ? `Recolour ${n} Selected Parts` : "Recolour Selection",
      run: () => store.editor?.recolourSelection(c.code),
      disabled: n === 0,
    },
    "-",
    {
      label: `Select ${name} Parts`,
      run: () => store.editor?.selectColour(c.code),
      disabled: !inModel.value.some((x) => x.code === c.code),
    },
    { label: "Copy Colour Code", run: () => void navigator.clipboard?.writeText(String(c.code)) },
  ]);
}
</script>

<template>
  <div class="panel" @wheel.passive="tip = null">
    <p v-if="made" class="made" role="note">
      <span class="sign" aria-hidden="true" />
      <span
        >Never made in the marked colours: <b :title="partLabel">{{ partLabel }}</b></span
      >
    </p>
    <template v-if="inModel.length">
      <h3>In this model</h3>
      <div class="grid" aria-label="Colours in this model" role="group">
        <button
          v-for="x in inModel"
          :key="x.code"
          class="chip"
          :class="{ active: x.code === store.currentColor, selected: inSelection.has(x.code), unmade: unmade(x.code) }"
          :data-code="x.code"
          :aria-label="chipTitle(x.c, x.count)"
          :style="{ background: cssColor(x.c) }"
          @click="choose(x.c)"
          @contextmenu="chipMenu(x.c, $event)"
          @mouseenter="showTip($event, chipTitle(x.c, x.count))"
          @focus="showTip($event, chipTitle(x.c, x.count))"
          @mouseleave="tip = null"
          @blur="tip = null"
        />
      </div>
    </template>
    <template v-for="g in groups" :key="g.label">
      <h3>{{ g.label }}</h3>
      <div class="grid">
        <button
          v-for="c in g.items"
          :key="c.code"
          class="chip"
          :class="{ active: c.code === store.currentColor, selected: inSelection.has(c.code), unmade: unmade(c.code) }"
          :data-code="c.code"
          :aria-label="chipTitle(c)"
          :style="{ background: cssColor(c) }"
          @click="choose(c)"
          @contextmenu="chipMenu(c, $event)"
          @mouseenter="showTip($event, chipTitle(c))"
          @focus="showTip($event, chipTitle(c))"
          @mouseleave="tip = null"
          @blur="tip = null"
        />
      </div>
    </template>
    <Teleport to="body">
      <div v-if="tip" class="colour-tip" role="tooltip" :style="tipStyle">{{ tip.text }}</div>
    </Teleport>
  </div>
</template>

<style scoped>
.colour-tip {
  position: fixed;
  z-index: 1000;
  max-width: 320px;
  padding: 3px 7px;
  border-radius: 4px;
  background: rgba(20, 20, 24, 0.95);
  color: #eee;
  font-size: 12px;
  white-space: nowrap;
  pointer-events: none;
  transform: translateX(-50%);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.4);
}
/* Fixed 22px chips and gaps, not stretched to fill the row: stretched, they came out 22.17px wide at
   fractional positions, and their edges blurred across pixels. */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, 22px);
  grid-auto-rows: 22px;
  gap: 4px;
}
.chip {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid rgba(0, 0, 0, 0.5);
  border-radius: 3px;
}
/* A colour of the selection (when it has several, none is the current one): a dot. */
.chip.selected {
  position: relative;
}
/* 8px with its border, in the 20px inside the chip's border: centred on whole pixels. */
.chip.selected::after {
  content: "";
  position: absolute;
  inset: 0;
  margin: auto;
  box-sizing: border-box;
  width: 8px;
  height: 8px;
  border: 1px solid rgba(0, 0, 0, 0.6);
  border-radius: 50%;
  background: white;
}
/* Never made in this colour: a no-entry sign, 14px in the 20px inside the border (whole pixels). */
.chip.unmade {
  position: relative;
}
.chip.unmade::before,
.made .sign {
  content: "";
  position: absolute;
  inset: 0;
  margin: auto;
  box-sizing: border-box;
  width: 14px;
  height: 14px;
  border: 2px solid rgba(255, 255, 255, 0.92);
  border-radius: 50%;
  /* The slash, white with dark edges: it shows over the selection's dot too, which it sits above. */
  background: linear-gradient(
    45deg,
    transparent calc(50% - 2px),
    rgba(0, 0, 0, 0.45) calc(50% - 2px),
    rgba(0, 0, 0, 0.45) calc(50% - 1px),
    rgba(255, 255, 255, 0.95) calc(50% - 1px),
    rgba(255, 255, 255, 0.95) calc(50% + 1px),
    rgba(0, 0, 0, 0.45) calc(50% + 1px),
    rgba(0, 0, 0, 0.45) calc(50% + 2px),
    transparent calc(50% + 2px)
  );
  z-index: 1;
  /* A dark edge, so it shows on white and yellow too. */
  box-shadow:
    0 0 0 1px rgba(0, 0, 0, 0.45),
    inset 0 0 0 1px rgba(0, 0, 0, 0.45);
}
.made {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 16px;
  color: var(--muted);
}
.made b {
  overflow: hidden;
  color: var(--text);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.made span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.made .sign {
  position: relative;
  flex: none;
  margin: 0;
  background-color: #6b6f78;
}
.chip.active {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>
