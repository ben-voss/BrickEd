<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import { useEditorStore } from "../stores/editor";
import { stableComputed } from "../stable";

/** Model and frame statistics, and the keys. The selection is in Properties. */
const store = useEditorStore();
const fmt = (n: number) => n.toLocaleString();
const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

const frame = ref({ ms: 0, calls: 0, triangles: 0, lines: 0, idle: false });
const timer = setInterval(() => {
  const v = store.editor?.viewer;
  if (!v) {
    // No model open (the Start page): nothing is drawn.
    frame.value = { ms: 0, calls: 0, triangles: 0, lines: 0, idle: false };
    return;
  }
  const info = v.renderer.info.render;
  frame.value = { ms: v.frameMs, calls: info.calls, triangles: info.triangles, lines: info.lines, idle: !v.drawing };
}, 500);
onBeforeUnmount(() => clearInterval(timer));

const stats = stableComputed(() => {
  void store.rev;
  return store.editor?.viewer.stats() ?? null;
});
</script>

<template>
  <div class="panel">
    <p v-if="!store.editor" class="muted">No model is open.</p>
    <template v-else>
      <h3>Model</h3>
      <dl v-if="stats" class="stats">
        <dt>Placements</dt>
        <dd>{{ fmt(stats.placements) }}</dd>
        <dt>Unique parts</dt>
        <dd>{{ fmt(stats.uniqueParts) }}</dd>
        <dt>Transparent</dt>
        <dd>{{ fmt(stats.transparentPlacements) }}</dd>
        <dt>Triangles in scene</dt>
        <dd>{{ fmt(stats.drawnTriangles) }}</dd>
        <dt>GPU memory</dt>
        <dd>{{ mb(stats.instancedBytes) }}</dd>
        <dt>Last edit rebuild</dt>
        <dd>{{ store.lastSync ? `${store.lastSync.rebuildMs.toFixed(1)} ms` : "—" }}</dd>
      </dl>

      <h3>Frame</h3>
      <dl class="stats">
        <dt>Frame time</dt>
        <dd :title="frame.idle ? 'Nothing is moving, so nothing is drawn. The time is from the last frames that were.' : undefined">
          {{ frame.ms.toFixed(1) }} ms<span v-if="frame.idle" class="muted"> (idle)</span>
        </dd>
        <dt>Draw calls</dt>
        <dd>{{ fmt(frame.calls) }}</dd>
        <dt>Triangles drawn</dt>
        <dd>{{ fmt(frame.triangles) }}</dd>
      </dl>

      <template v-if="store.lastSync?.missing.length">
        <h3>Missing files</h3>
        <p class="muted">{{ store.lastSync.missing.join(", ") }}</p>
      </template>

      <h3>Keys</h3>
      <p class="keys">
        <kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd> move along the nearest axis · <kbd>PgUp</kbd><kbd>PgDn</kbd> up and down ·
        <kbd>R</kbd>/<kbd>E</kbd> turn · <kbd>T</kbd>/<kbd>Y</kbd> tilt · with <kbd>⇧</kbd>: all that is connected too · with <kbd>⌥</kbd>:
        an LDU or a degree · <kbd>C</kbd> select connected · <kbd>G</kbd> snap to grid · <kbd>H</kbd>/<kbd>⇧H</kbd>/<kbd>⌥H</kbd> hide, hide
        others, show all · <kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> grid size · <kbd>Del</kbd> delete · <kbd>Esc</kbd> deselect ·
        <kbd>F</kbd>/<kbd>⇧F</kbd> frame selection, model · <kbd>O</kbd> orthographic · <kbd>[</kbd><kbd>]</kbd> step · <kbd>P</kbd>/<kbd
          >⌥P</kbd
        >
        pick, clear pivot · drag a selected part: move it (<kbd>⇧</kbd>: with all that is connected) · double-click: orbit around that point
        · <kbd>⇧</kbd>-drag: box select (rightwards: inside; leftwards: touching; with <kbd>⌥</kbd>: deselect) · right-drag: pan
      </p>
    </template>
  </div>
</template>

<style scoped>
.desc {
  margin: 0 0 6px;
}
.keys {
  line-height: 1.9;
  font-size: 12px;
}
</style>
