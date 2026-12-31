<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { DOWNLOADS, type Download, type DownloadProgress, type DownloadSource } from "@shared/downloads";
import { downloadStatus, startDownload, stopDownload } from "../host";
import { useLibraryStore } from "../stores/library";

/**
 * Downloads a source's files into a folder, and then uses it: LDraw's
 * library zips from library.ldraw.org, or Rebrickable's zip of its tables. The choice
 * of files, a Download button, and how far each has got. The download runs
 * in the server (or the app's main process), so it goes on if this is
 * closed, and shows again when opened.
 *
 * `setup`: the first download (the files that can't be left out are
 * ticked for good). Otherwise, updating: a file that changed replaces the
 * one there, which is kept in the folder's backups/. With `files`, just
 * those (the ones in the folder, say), with no choice shown; `upToDate`:
 * the server has nothing newer, so there is nothing to download. Its slot
 * goes beside the button.
 */
const props = defineProps<{
  source: DownloadSource;
  path: string;
  setup?: boolean;
  disabled?: boolean;
  files?: readonly string[];
  upToDate?: boolean;
}>();
const emit = defineEmits<{ done: [download: Download] }>();

const library = useLibraryStore();
const info = computed(() => DOWNLOADS[props.source]);
const chosen = ref<Record<string, boolean>>(Object.fromEntries(DOWNLOADS[props.source].files.map((f) => [f.id, true])));
const download = shallowRef<Download | null>(null);
const error = ref<string | null>(null);
const running = computed(() => download.value?.state === "running");
/** Shown once this has started one, or one is under way (started before it opened). */
const shown = ref(false);
/** When the next download into the folder may start (Rebrickable's: a day after the last), if not yet. */
const nextAllowed = ref<number | null>(null);
let timer: ReturnType<typeof setTimeout> | null = null;

const ids = computed(() => props.files ?? info.value.files.filter((f) => chosen.value[f.id]).map((f) => f.id));

async function readStatus() {
  try {
    const d = await downloadStatus(props.source, props.path.trim() || undefined);
    nextAllowed.value = d.state === "running" ? null : (d.nextAllowed ?? null);
    if (d.state === "running") {
      download.value = d;
      shown.value = true;
      if (!timer) poll();
    }
  } catch {
    // (No download to show.)
  }
}
onMounted(readStatus);
watch(() => props.path, readStatus);
onBeforeUnmount(() => timer && clearTimeout(timer));

function poll() {
  timer = setTimeout(async () => {
    timer = null;
    try {
      const d = await downloadStatus(props.source);
      download.value = d;
      if (d.state === "running") return poll();
      nextAllowed.value = d.nextAllowed ?? null;
      if (d.state === "done") {
        await (props.source === "library" ? library.refresh() : library.refreshRebrickable());
        // It is checked again once downloaded.
        void library.loadUpdates();
      }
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
    download.value = await startDownload(props.source, props.path, [...ids.value]);
    shown.value = true;
    poll();
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
}

async function stop() {
  download.value = await stopDownload(props.source);
}

const when = (t: number) => new Date(t).toLocaleString(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" });
const mb = (n: number) => `${(n / 1e6).toLocaleString(undefined, { maximumFractionDigits: n < 1e7 ? 1 : 0 })} MB`;
/** What a file's row says. */
function says(f: DownloadProgress): string {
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
const fraction = (f: DownloadProgress) =>
  f.state === "done" ? 1 : f.total ? Math.min(f.received / f.total, 1) : f.state === "downloading" ? 0.05 : 0;
</script>

<template>
  <div class="downloader" :data-testid="`${source}-downloader`">
    <div v-if="!files" class="files">
      <label v-for="f in info.files" :key="f.id" :title="`${f.label}: ${f.url}`">
        <input v-model="chosen[f.id]" type="checkbox" :disabled="running || (setup && !f.optional)" :data-testid="`download-${f.id}`" />
        <code>{{ f.file }}</code>&nbsp;<span class="muted">{{ f.label }}</span>
      </label>
    </div>
    <div class="actions">
      <button
        v-if="!running"
        data-testid="download-start"
        :class="{ primary: !upToDate }"
        :disabled="disabled || upToDate || !ids.length || !path.trim() || nextAllowed !== null"
        @click="start"
      >
        {{ setup ? "Download" : "Download the Latest" }}
      </button>
      <button v-else data-testid="download-stop" @click="stop">Stop</button>
      <slot />
      <span v-if="nextAllowed !== null && !running && !upToDate" class="muted" data-testid="download-later">
        Rebrickable asks for its downloads at most once a day: again after {{ when(nextAllowed) }}.
      </span>
    </div>
    <template v-if="shown && download">
      <ul class="progress" aria-live="polite">
        <li v-for="f in download.files" :key="f.id" :class="f.state" :data-testid="`progress-${f.id}`">
          <span class="name">{{ f.file }}</span>
          <progress :value="fraction(f)" max="1" />
          <span class="says">{{ says(f) }}</span>
        </li>
      </ul>
    </template>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-else-if="shown && download?.state === 'error' && download.error" class="error" role="alert">{{ download.error }}</p>
  </div>
</template>

<style scoped>
.files {
  display: grid;
  gap: 4px;
  margin-bottom: 8px;
}
.files code {
  font-size: 12px;
}
.muted {
  color: var(--muted);
  font-size: 12px;
}
.actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.primary:not(:disabled) {
  background: var(--accent-dim);
  border-color: var(--accent);
}
/* One grid for all the rows, so the names' column fits the longest (all_downloads.zip) and the bars line up. */
.progress {
  display: grid;
  grid-template-columns: max-content 120px minmax(0, 1fr);
  align-items: center;
  gap: 4px 8px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
  font-size: 12px;
}
.progress li {
  display: contents;
}
.progress progress {
  width: 100%;
}
.progress .error .says,
.progress li.error .says {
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
