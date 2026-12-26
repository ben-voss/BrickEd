<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, ref } from "vue";
import { Palette } from "lucide-vue-next";
import type { ColorDef } from "@core/types";
import { useLibraryStore } from "../stores/library";
import { useEditorStore } from "../stores/editor";
import { colorLabel, colorName, colourGroups, cssColor } from "../colors";
import { usePopover } from "../popover";

/**
 * The Parts panel's colour filter: only the parts made in one colour, from
 * Rebrickable's data (which colours each part was made in). A button with
 * the colour chosen (or none), which opens the colours to choose from, each
 * with how many parts were made in it, and Any Colour to clear it. Without
 * Rebrickable's data there is nothing to go by: the button is off.
 */
const colour = defineModel<number | null>({ required: true });

const library = useLibraryStore();
const store = useEditorStore();
const root = ref<HTMLElement>();
const popover = ref<HTMLElement>();
const open = usePopover(root, popover);

const available = computed(() => !!library.partData);
const chosen = computed(() => (colour.value === null ? undefined : library.colorOf(colour.value)));

/** How many parts were made in each colour (LDraw code). */
const counts = computed(() => {
  const n = new Map<number, number>();
  for (const codes of Object.values(library.partData?.partColours ?? {})) for (const c of codes) n.set(c, (n.get(c) ?? 0) + 1);
  return n;
});

/** The colours parts were made in, by finish (the Colours panel's groups). */
const groups = computed(() => colourGroups(library.colors.filter((c) => counts.value.has(c.code))));

const chipTitle = (c: ColorDef) => {
  const n = counts.value.get(c.code) ?? 0;
  return `${colorLabel(c, c.code)}: ${n.toLocaleString("en")} ${n === 1 ? "part" : "parts"}`;
};

const title = computed(() => {
  if (!available.value) return "Filter by colour: needs Rebrickable's data (which colours each part was made in), not read yet";
  if (colour.value === null) return "Show only the parts made in a colour";
  return `Showing only the parts made in ${colorName(chosen.value, colour.value)}. Click to choose another, or any colour`;
});

function choose(code: number | null) {
  colour.value = code;
  open.value = false;
}
</script>

<template>
  <div ref="root" class="colour-filter">
    <button
      class="trigger"
      :class="{ on: colour !== null }"
      :disabled="!available"
      :aria-expanded="open"
      aria-haspopup="true"
      :aria-label="colour === null ? 'Filter by colour' : `Made in ${colorName(chosen, colour)}`"
      :title="title"
      @click="open = !open"
    >
      <span v-if="colour !== null" class="swatch" :style="{ background: cssColor(chosen) }" />
      <Palette v-else :size="14" />
    </button>
    <div v-if="open" ref="popover" class="popover" role="dialog" aria-label="Filter by colour">
      <div class="head">
        <span class="muted">Parts made in</span>
        <button class="link" :disabled="colour === null" @click="choose(null)">Any colour</button>
        <button
          v-if="counts.has(store.currentColor)"
          class="link current"
          :title="`The colour for new parts: ${chipTitle(library.colorOf(store.currentColor)!)}`"
          @click="choose(store.currentColor)"
        >
          <span class="swatch" :style="{ background: cssColor(library.colorOf(store.currentColor)) }" />
          Current
        </button>
      </div>
      <div class="colours">
        <template v-for="g in groups" :key="g.label">
          <h4>{{ g.label }}</h4>
          <div class="grid">
            <button
              v-for="c in g.items"
              :key="c.code"
              class="chip"
              :class="{ active: c.code === colour }"
              :data-code="c.code"
              :aria-label="chipTitle(c)"
              :aria-pressed="c.code === colour"
              :title="chipTitle(c)"
              :style="{ background: cssColor(c) }"
              @click="choose(c.code)"
            />
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.colour-filter {
  position: relative;
  display: flex;
}
.trigger {
  display: grid;
  place-items: center;
  padding: 2px 5px;
}
.trigger.on {
  background: var(--accent-dim);
  border-color: var(--accent);
}
.trigger .swatch {
  width: 14px;
  height: 14px;
}
.popover {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 50;
  display: grid;
  gap: 6px;
  width: min(232px, calc(100vw - 8px));
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--panel);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
  font-size: 12px;
}
.head {
  display: flex;
  align-items: center;
  gap: 10px;
  white-space: nowrap;
}
.head .muted {
  flex: 1;
}
.current {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.colours {
  max-height: 300px;
  overflow: auto;
}
h4 {
  margin: 6px 0 4px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
h4:first-child {
  margin-top: 0;
}
/* As the Colours panel's squares: whole pixels, not stretched. */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, 18px);
  grid-auto-rows: 18px;
  gap: 3px;
}
.chip {
  width: 18px;
  height: 18px;
  padding: 0;
  border: 1px solid rgba(0, 0, 0, 0.45);
  border-radius: 3px;
}
.chip.active {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>
