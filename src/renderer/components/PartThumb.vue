<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useLibraryStore } from "../stores/library";
import { thumbnails, watchVisibility } from "../thumbnails";

/** A picture of a library part in a colour, drawn when it first scrolls into view. */
const props = defineProps<{ file: string; colour: number }>();

const library = useLibraryStore();
const el = ref<HTMLElement>();
const url = ref<string | null>(null);
const state = ref<"waiting" | "done" | "failed">("waiting");
let visible = false;
let pending: AbortController | null = null;
let unwatch = () => {};

function request() {
  const t = thumbnails(library.colors);
  const cached = t.peek(props.file, props.colour);
  if (cached !== undefined) return show(cached);
  if (!visible || pending) return;
  const ask = (pending = new AbortController());
  void t.get(props.file, props.colour, ask.signal).then((u) => {
    if (ask.signal.aborted) return;
    pending = null;
    show(u);
  });
}

function cancel() {
  pending?.abort();
  pending = null;
}

function show(u: string | null) {
  url.value = u;
  state.value = u ? "done" : "failed";
}

onMounted(() => {
  unwatch = watchVisibility(el.value!, (v) => {
    visible = v;
    if (v) request();
    else cancel();
  });
});

watch(
  () => [props.file, props.colour],
  ([file], [oldFile]) => {
    cancel();
    // Keep the old picture until the new one is ready, so changing colour doesn't flash.
    if (file !== oldFile) url.value = null;
    state.value = "waiting";
    request();
  },
);

// Another library: start again.
watch(
  () => library.generation,
  () => {
    cancel();
    url.value = null;
    state.value = "waiting";
    request();
  },
);

onBeforeUnmount(() => {
  unwatch();
  cancel();
});
</script>

<template>
  <span ref="el" class="thumb" :class="state">
    <img v-if="url" :src="url" alt="" draggable="false" />
  </span>
</template>

<style scoped>
.thumb {
  display: inline-block;
  flex: none;
  border-radius: 4px;
  background: var(--panel-2);
}
.thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.thumb.failed {
  background: repeating-linear-gradient(45deg, var(--panel-2) 0 4px, transparent 4px 8px);
}
</style>
