<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, ref } from "vue";
import { AlignLeft, ChevronDown, LayoutGrid, List } from "lucide-vue-next";
import { usePopover } from "../popover";

/**
 * How the Parts panel shows its parts: one button with the current way's
 * icon, which opens the three to choose from.
 */
export type PartsView = "grid" | "list" | "text";

const view = defineModel<PartsView>({ required: true });

const VIEWS = [
  { value: "grid", label: "Grid", title: "Pictures in a grid", icon: LayoutGrid },
  { value: "list", label: "List", title: "A list with pictures", icon: List },
  { value: "text", label: "Text", title: "Text only", icon: AlignLeft },
] as const;
const current = computed(() => VIEWS.find((v) => v.value === view.value) ?? VIEWS[0]);

const root = ref<HTMLElement>();
const popover = ref<HTMLElement>();
const open = usePopover(root, popover);

function choose(v: PartsView) {
  view.value = v;
  open.value = false;
}
</script>

<template>
  <div ref="root" class="parts-view">
    <button
      class="trigger"
      :aria-expanded="open"
      aria-haspopup="true"
      :aria-label="`Show parts as: ${current.label}`"
      :title="`How parts are shown: ${current.title.toLowerCase()}`"
      @click="open = !open"
    >
      <component :is="current.icon" :size="14" />
      <ChevronDown :size="11" class="chevron" />
    </button>
    <div v-if="open" ref="popover" class="popover segmented" role="radiogroup" aria-label="How parts are shown">
      <button
        v-for="v in VIEWS"
        :key="v.value"
        :class="{ on: view === v.value }"
        role="radio"
        :aria-checked="view === v.value"
        :aria-label="v.label"
        :title="v.title"
        @click="choose(v.value)"
      >
        <component :is="v.icon" :size="14" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.parts-view {
  position: relative;
  display: flex;
}
.trigger {
  display: flex;
  align-items: center;
  gap: 1px;
  padding: 2px 3px 2px 5px;
}
.chevron {
  opacity: 0.7;
}
.popover {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 50;
  display: flex;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35);
}
.popover button {
  display: grid;
  place-items: center;
  padding: 4px 7px;
}
</style>
