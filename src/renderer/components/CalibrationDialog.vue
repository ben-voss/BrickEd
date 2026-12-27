<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useCalibrationStore } from "../stores/calibration";

/**
 * Choose Settings for This Computer: the offer (the first time), the test
 * scene drawn where the documents are (the size they are drawn at) while
 * it is timed, and what it changed, with Undo.
 */
const calib = useCalibrationStore();
const dialog = ref<HTMLDialogElement>();
const stage = ref<HTMLDivElement>();
/** Where the test scene is drawn: over the documents, or the middle of the window without any. */
const stageBox = ref({ left: 0, top: 0, width: 0, height: 0 });

function placeStage() {
  const r = document.querySelector(".documents .bodies")?.getBoundingClientRect();
  if (r && r.width >= 200 && r.height >= 150) {
    stageBox.value = { left: r.left, top: r.top, width: r.width, height: r.height };
  } else {
    const w = Math.round(innerWidth * 0.7);
    const h = Math.round(innerHeight * 0.75);
    stageBox.value = { left: (innerWidth - w) / 2, top: (innerHeight - h) / 2, width: w, height: h };
  }
}

watch(
  () => calib.phase,
  async (p) => {
    if (p === "idle") return dialog.value?.close();
    if (!dialog.value?.open) dialog.value?.showModal();
    if (p === "running") {
      placeStage();
      await nextTick();
      if (stage.value) void calib.run(stage.value);
    }
  },
);

const stageStyle = computed(() => {
  const b = stageBox.value;
  return { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` };
});
const percent = computed(() => Math.round(calib.progress * 100));
const title = computed(
  () =>
    ({
      offer: "Choose Render Settings?",
      running: "Choosing Render Settings…",
      done: "Render Settings Chosen",
      failed: "Couldn't Choose Render Settings",
      idle: "",
    })[calib.phase],
);
/** Esc closes it (when timing, stops it). */
function onCancel(e: Event) {
  e.preventDefault();
  calib.close();
}
</script>

<template>
  <dialog
    ref="dialog"
    class="calibration"
    :class="{ running: calib.phase === 'running' }"
    aria-labelledby="calibration-title"
    @cancel="onCancel"
  >
    <div v-if="calib.phase === 'running'" ref="stage" class="stage" :style="stageStyle" aria-hidden="true"></div>
    <div class="card">
      <header>
        <h2 id="calibration-title">{{ title }}</h2>
      </header>

      <template v-if="calib.phase === 'offer'">
        <p>
          BrickEd can draw a test scene for a few seconds to find the render settings that look best while turning the view stays smooth on
          this computer.
        </p>
        <p class="muted">You can do this again at any time with Choose Settings for This Computer, in the Render panel.</p>
        <footer>
          <button @click="calib.close()">Not Now</button>
          <button class="primary" autofocus @click="calib.start()">Choose Settings</button>
        </footer>
      </template>

      <template v-else-if="calib.phase === 'running'">
        <p>{{ calib.message || "Starting…" }}</p>
        <div class="bar" role="progressbar" aria-label="Progress" :aria-valuenow="percent" aria-valuemin="0" aria-valuemax="100">
          <div :style="{ width: `${percent}%` }"></div>
        </div>
        <footer>
          <button @click="calib.cancel()">Cancel</button>
        </footer>
      </template>

      <template v-else-if="calib.phase === 'done' && calib.outcome">
        <p v-if="calib.outcome.changes.length">These settings changed:</p>
        <p v-else>Your settings already suit this computer: nothing changed.</p>
        <ul v-if="calib.outcome.changes.length" class="changes" aria-label="Changes">
          <li v-for="c in calib.outcome.changes" :key="c">{{ c }}</li>
        </ul>
        <p class="muted">
          With them, turning the view draws about {{ calib.outcome.fps }} frames a second, and a still view is sharp in
          {{ Math.max(1, Math.round(calib.outcome.stillMs)) }} ms.
        </p>
        <p v-if="calib.outcome.over" class="note">
          This computer is slow to draw even with the quickest settings: a smaller window, or the editor renderer, will be smoother.
        </p>
        <p v-if="calib.outcome.onBattery" class="note">
          Measured on battery power, which can be slower: plug in and choose again for the settings to use when plugged in.
        </p>
        <footer>
          <button v-if="calib.outcome.changes.length" @click="calib.undo()">Undo</button>
          <button class="primary" autofocus @click="calib.close()">Done</button>
        </footer>
      </template>

      <template v-else-if="calib.phase === 'failed'">
        <p>{{ calib.error }}</p>
        <footer>
          <button class="primary" autofocus @click="calib.close()">Close</button>
        </footer>
      </template>
    </div>
  </dialog>
</template>

<style scoped>
.calibration {
  width: min(440px, calc(100vw - 40px));
  padding: 0;
  border: none;
  background: none;
  color: var(--text);
  overflow: visible;
}
.calibration::backdrop {
  background: rgba(10, 12, 18, 0.55);
}
/* While timing, the test scene shows undimmed where the documents are, the card over it. */
.calibration.running::backdrop {
  background: rgba(10, 12, 18, 0.25);
}
.stage {
  position: fixed;
  overflow: hidden;
}
.card {
  position: relative;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
  padding: 0 16px 14px;
}
header {
  padding: 12px 0 0;
}
h2 {
  margin: 0;
  font-size: 16px;
}
p {
  margin: 10px 0 0;
}
.muted {
  color: var(--muted);
  font-size: 12px;
}
.note {
  font-size: 12px;
  color: var(--warning, #e0b050);
}
.changes {
  margin: 6px 0 0;
  padding-left: 18px;
  font-variant-numeric: tabular-nums;
}
.bar {
  margin-top: 10px;
  height: 6px;
  border-radius: 3px;
  background: var(--border);
  overflow: hidden;
}
.bar > div {
  height: 100%;
  background: var(--accent);
  transition: width 0.2s;
}
footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 14px;
}
.primary {
  background: var(--accent-dim);
}
</style>
