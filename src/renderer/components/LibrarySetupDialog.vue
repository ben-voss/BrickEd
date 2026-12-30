<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { LIBRARY_ZIPS, type LibraryDownload } from "@shared/ldrawDownloads";
import { host } from "../host";
import { useLibraryStore } from "../stores/library";
import LibraryDownloader from "./LibraryDownloader.vue";

/**
 * Setting up the LDraw library, the first time BrickEd is used (when it has
 * none), or from Settings: three ways, for as much trust as the user has in
 * BrickEd downloading for them.
 *
 * - Download it for me: BrickEd downloads LDraw's zips into a folder (the
 *   default library folder, to start with) and uses it.
 * - I have it already: choose its folder.
 * - I'll download it myself: links to the pages LDraw offers the zips on;
 *   then choose the folder they were put in.
 */
type Way = "download" | "folder" | "manual";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const library = useLibraryStore();
const dialog = ref<HTMLDialogElement>();
const way = ref<Way>("download");
const downloadTo = ref("");
const folder = ref("");
const busy = ref(false);
const message = ref<string | null>(null);
const ready = computed(() => !!library.status?.path);

watch(
  () => props.open,
  async (open) => {
    if (!open) return dialog.value?.close();
    message.value = null;
    await library.load();
    downloadTo.value ||= library.status?.defaultPath ?? "";
    dialog.value?.showModal();
    await nextTick();
  },
);

async function browse(target: "download" | "folder") {
  if (!host.chooseFolder) return;
  const current = target === "download" ? downloadTo.value : folder.value;
  const dir = await host.chooseFolder(
    target === "download" ? "Choose where to download the library" : "Choose the LDraw library folder",
    current || null,
  );
  if (!dir) return;
  if (target === "download") downloadTo.value = dir;
  else {
    folder.value = dir;
    await useFolder();
  }
}

async function useFolder() {
  if (busy.value || !folder.value.trim()) return;
  busy.value = true;
  message.value = null;
  try {
    await library.change(folder.value);
    emit("close");
  } catch (err) {
    message.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

function downloaded(d: LibraryDownload) {
  if (d.state === "done" && library.status?.path) emit("close");
}

function onCancel(e: Event) {
  // Esc: set up later (Settings > Library, or the Parts panel, opens this again).
  e.preventDefault();
  emit("close");
}
</script>

<template>
  <dialog ref="dialog" class="setup" aria-labelledby="setup-title" data-testid="library-setup" @cancel="onCancel" @close="emit('close')">
    <header>
      <h2 id="setup-title">Set up the LDraw parts library</h2>
      <button class="close" title="Set up later (Esc)" aria-label="Close" @click="emit('close')">✕</button>
    </header>
    <div class="body">
      <p class="intro">
        BrickEd builds with the parts of the <a href="https://www.ldraw.org/" target="_blank" rel="noopener">LDraw</a> library: free files,
        made by LDraw's volunteers, of every LEGO part they have drawn. It comes as two zip files, which BrickEd reads as they are.
      </p>
      <div class="ways" role="radiogroup" aria-label="How to set it up">
        <label :class="{ on: way === 'download' }">
          <input v-model="way" type="radio" value="download" data-testid="setup-download" />
          <b>Download it for me</b>
          <span>BrickEd downloads the zips from library.ldraw.org and uses them.</span>
        </label>
        <label :class="{ on: way === 'folder' }">
          <input v-model="way" type="radio" value="folder" data-testid="setup-folder" />
          <b>I have it already</b>
          <span>Choose the folder it is in.</span>
        </label>
        <label :class="{ on: way === 'manual' }">
          <input v-model="way" type="radio" value="manual" data-testid="setup-manual" />
          <b>I'll download it myself</b>
          <span>From LDraw's own pages, in your browser.</span>
        </label>
      </div>

      <section v-if="way === 'download'" class="way">
        <h3>Download into</h3>
        <div class="choose">
          <input v-model="downloadTo" type="text" spellcheck="false" autocomplete="off" aria-label="Download folder" />
          <button v-if="host.chooseFolder" type="button" @click="browse('download')">Browse…</button>
        </div>
        <p class="note">The folder is made if it isn't there.</p>
        <LibraryDownloader :path="downloadTo" setup @done="downloaded" />
      </section>

      <section v-else-if="way === 'folder'" class="way">
        <h3>Library folder</h3>
        <p class="note">
          A folder holding <code>complete.zip</code> (and <code>ldrawunf.zip</code>, if you have it), or an unzipped library with
          <code>parts/</code>, <code>p/</code> and <code>LDConfig.ldr</code>, as other LDraw programs install it.
        </p>
        <form class="choose" @submit.prevent="useFolder">
          <input
            v-model="folder"
            type="text"
            spellcheck="false"
            autocomplete="off"
            placeholder="/path/to/ldraw"
            aria-label="Library folder"
            :disabled="busy"
          />
          <button v-if="host.chooseFolder" type="button" :disabled="busy" @click="browse('folder')">Browse…</button>
          <button type="submit" class="primary" :disabled="busy || !folder.trim()">{{ busy ? "Loading…" : "Use this library" }}</button>
        </form>
        <p v-if="message" class="error" role="alert">{{ message }}</p>
      </section>

      <section v-else class="way" data-testid="setup-links">
        <ol>
          <li v-for="z in LIBRARY_ZIPS" :key="z.id">
            {{ z.label }}{{ z.id === "unofficial" ? " (if you want them)" : "" }}: on the
            <a :href="z.page" target="_blank" rel="noopener">{{ z.pageName }}</a> page, download
            <a :href="z.url" target="_blank" rel="noopener"
              ><code>{{ z.file }}</code></a
            >.
          </li>
          <li>Put both zips in one folder. There's no need to unzip them.</li>
          <li><button class="link" data-testid="setup-choose-folder" @click="way = 'folder'">Choose that folder</button>.</li>
        </ol>
      </section>
    </div>
    <footer>
      <span class="note">Settings › Library changes it later, and downloads updates.</span>
      <button v-if="ready" class="primary" @click="emit('close')">Done</button>
      <button v-else @click="emit('close')">Set Up Later</button>
    </footer>
  </dialog>
</template>

<style scoped>
.setup {
  width: min(600px, calc(100vw - 40px));
  max-height: calc(100vh - 60px);
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
}
.setup[open] {
  display: flex;
  flex-direction: column;
}
.setup::backdrop {
  background: rgba(10, 12, 18, 0.55);
}
header,
footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 16px 8px;
}
footer {
  padding: 8px 16px 12px;
  border-top: 1px solid var(--border);
}
h2 {
  margin: 0;
  font-size: 16px;
}
h3 {
  margin: 0 0 6px;
}
.close {
  border: none;
  background: none;
  font-size: 16px;
  color: var(--muted);
}
.body {
  overflow: auto;
  padding: 0 16px 12px;
}
.intro {
  margin-top: 0;
  color: var(--muted);
}
.ways {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-bottom: 14px;
}
.ways label {
  display: grid;
  grid-template-columns: auto 1fr;
  align-content: start;
  gap: 2px 6px;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  cursor: pointer;
}
.ways label.on {
  border-color: var(--accent);
  background: var(--accent-dim);
}
.ways span {
  grid-column: 2;
  color: var(--muted);
  font-size: 12px;
}
.choose {
  display: flex;
  gap: 6px;
  margin-bottom: 4px;
}
.choose input {
  flex: 1;
  min-width: 0;
  font-family: ui-monospace, monospace;
  font-size: 12px;
}
.primary:not(:disabled) {
  background: var(--accent-dim);
  border-color: var(--accent);
}
.note {
  color: var(--muted);
  font-size: 12px;
}
code {
  font-size: 12px;
}
ol {
  margin: 0;
  padding-left: 20px;
  display: grid;
  gap: 6px;
}
.error {
  color: var(--danger);
}
</style>
