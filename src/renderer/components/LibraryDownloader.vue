<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { LIBRARY_ZIPS, type LibraryDownload, type LibraryZipId, type LibraryZipProgress } from "@shared/ldrawDownloads";
import { libraryDownload, startLibraryDownload, stopLibraryDownload } from "../host";
import { useLibraryStore } from "../stores/library";

/**
 * Downloads LDraw's zips from library.ldraw.org into a folder, and then uses
 * it as the library: the choice of zips, a Download button, and how far
 * each zip has got. The download runs in the server (or the app's main
 * process), so it goes on if this is closed, and shows again when opened.
 *
 * `setup`: the first download (the official parts can't be left out).
 * Otherwise, updating: a zip that changed replaces the one there, which is
 * kept in the folder's backups/.
 */
const props = defineProps<{ path: string; setup?: boolean; disabled?: boolean }>();
const emit = defineEmits<{ done: [download: LibraryDownload] }>();

const library = useLibraryStore();
const chosen = ref<Record<LibraryZipId, boolean>>({ official: true, unofficial: true });
const download = shallowRef<LibraryDownload | null>(null);
const error = ref<string | null>(null);
const running = computed(() => download.value?.state === "running");
/** Shown once this has started one, or one is under way (started before it opened). */
const shown = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;

const ids = computed(() => LIBRARY_ZIPS.filter((z) => chosen.value[z.id]).map((z) => z.id));

onMounted(async () => {
  try {
    const d = await libraryDownload();
    if (d.state === "running") {
      download.value = d;
      shown.value = true;
      poll();
    }
  } catch {
    // (No download to show.)
  }
});
onBeforeUnmount(() => timer && clearTimeout(timer));

function poll() {
  timer = setTimeout(async () => {
    timer = null;
    try {
      const d = await libraryDownload();
      download.value = d;
      if (d.state === "running") return poll();
      if (d.state === "done") await library.refresh();
      emit("done", d);
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  }, 250);
}

async function start() {
  if (running.value) return;
  error.value = null;
  try {
    download.value = await startLibraryDownload(props.path, ids.value);
    shown.value = true;
    poll();
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
}

async function stop() {
  download.value = await stopLibraryDownload();
}

const mb = (n: number) => `${(n / 1e6).toLocaleString(undefined, { maximumFractionDigits: n < 1e7 ? 1 : 0 })} MB`;
/** What a zip's row says. */
function says(f: LibraryZipProgress): string {
  switch (f.state) {
    case "waiting":
      return "Waiting";
    case "downloading":
      return f.total ? `${mb(f.received)} of ${mb(f.total)}` : mb(f.received);
    case "checking":
      return "Checking it";
    case "stopped":
      return "Stopped";
    case "error":
      return f.error ?? "Failed";
    case "done":
      return f.result === "unchanged"
        ? "Already the latest"
        : f.result === "updated"
          ? `Updated (the old one is kept in ${f.backup?.replace(/^.*[\\/](backups[\\/])/, "$1") ?? "backups"})`
          : "Downloaded";
  }
}
const fraction = (f: LibraryZipProgress) =>
  f.state === "done" ? 1 : f.total ? Math.min(f.received / f.total, 1) : f.state === "downloading" ? 0.05 : 0;
</script>

<template>
  <div class="downloader" data-testid="library-downloader">
    <div class="zips">
      <label v-for="z in LIBRARY_ZIPS" :key="z.id" :title="z.url">
        <input
          v-model="chosen[z.id]"
          type="checkbox"
          :disabled="running || (setup && z.id === 'official')"
          :data-testid="`download-${z.id}`"
        />
        {{ z.label }} <code>{{ z.file }}</code>&nbsp;<span class="muted">{{
          z.id === "official" ? "(about 140 MB)" : "(about 70 MB, newer parts not yet checked)"
        }}</span>
      </label>
    </div>
    <div class="actions">
      <button
        v-if="!running"
        class="primary"
        data-testid="download-start"
        :disabled="disabled || !ids.length || !path.trim()"
        @click="start"
      >
        {{ setup ? "Download" : "Download the Latest" }}
      </button>
      <button v-else data-testid="download-stop" @click="stop">Stop</button>
    </div>
    <ul v-if="shown && download" class="progress" aria-live="polite">
      <li v-for="f in download.files" :key="f.id" :class="f.state" :data-testid="`progress-${f.id}`">
        <span class="name">{{ f.file }}</span>
        <progress :value="fraction(f)" max="1" />
        <span class="says">{{ says(f) }}</span>
      </li>
    </ul>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-else-if="shown && download?.state === 'error' && download.error" class="error" role="alert">{{ download.error }}</p>
  </div>
</template>

<style scoped>
.zips {
  display: grid;
  gap: 4px;
  margin-bottom: 8px;
}
.zips code {
  font-size: 12px;
}
.muted {
  color: var(--muted);
  font-size: 12px;
}
.actions {
  display: flex;
  gap: 6px;
}
.primary:not(:disabled) {
  background: var(--accent-dim);
  border-color: var(--accent);
}
.progress {
  display: grid;
  gap: 4px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
  font-size: 12px;
}
.progress li {
  display: grid;
  grid-template-columns: 90px 120px 1fr;
  align-items: center;
  gap: 8px;
}
.progress progress {
  width: 100%;
}
.progress .error .says {
  color: var(--danger);
}
.progress .done .says {
  color: var(--accent);
}
.name {
  font-family: ui-monospace, monospace;
}
.error {
  color: var(--danger);
}
</style>
