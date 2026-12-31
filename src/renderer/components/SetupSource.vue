<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Folder } from "lucide-vue-next";
import { DOWNLOADS, type Download, type DownloadSource } from "@shared/downloads";
import { host } from "../host";
import { useLibraryStore } from "../stores/library";
import Downloader from "./Downloader.vue";

/**
 * Setting up one thing BrickEd reads (the LDraw library, or Rebrickable's
 * data), three ways, for as much trust as the user has in BrickEd
 * downloading for them:
 *
 * - Download it for me: BrickEd downloads it into a folder (the default
 *   one, to start with) and uses it.
 * - I have it already: choose where it is.
 * - I'll download it myself: links to the pages it is offered on, and to
 *   its files; then choose where they were put.
 *
 * Once set up it folds to a line saying what is in use (with a button to
 * show it in Finder), with Change. Settings puts more there, in its
 * `details` slot, which is given `change` to open the three ways.
 */
type Way = "download" | "folder" | "manual";

const props = defineProps<{ source: DownloadSource; title: string; ready: boolean; inUse: string | null; defaultPath: string }>();

const library = useLibraryStore();
const info = computed(() => DOWNLOADS[props.source]);
const isLibrary = computed(() => props.source === "library");
const changing = ref(false);
const open = computed(() => !props.ready || changing.value);
const way = ref<Way>("download");
const downloadTo = ref(props.defaultPath);
const folder = ref("");
const busy = ref(false);
const message = ref<string | null>(null);
watch(
  () => props.defaultPath,
  (p) => (downloadTo.value ||= p),
);
// Set up (here or elsewhere): fold again.
watch(
  () => props.inUse,
  () => (changing.value = false),
);

async function browse(target: "download" | "folder" | "zip") {
  const current = target === "download" ? downloadTo.value : folder.value;
  const picked =
    target === "zip"
      ? await host.chooseFile?.("Choose a zip of Rebrickable's tables", current || null, { name: "Zip", extensions: ["zip"] })
      : await host.chooseFolder?.(
          target === "download" ? "Choose where to download it" : `Choose the folder ${props.title.toLowerCase()} is in`,
          current || null,
        );
  if (!picked) return;
  if (target === "download") downloadTo.value = picked;
  else {
    folder.value = picked;
    await useFolder();
  }
}

async function useFolder() {
  if (busy.value || !folder.value.trim()) return;
  busy.value = true;
  message.value = null;
  try {
    await (isLibrary.value ? library.change(folder.value) : library.changeRebrickable(folder.value));
    changing.value = false;
  } catch (err) {
    message.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

function downloaded(d: Download) {
  if (d.state === "done") changing.value = false;
}
</script>

<template>
  <section class="source" :data-testid="`setup-${source}`">
    <h3>
      <!-- The brick of BrickEd's logo (resources/icon.svg), as a bullet. -->
      <svg class="brick" viewBox="250 312 524 474" aria-hidden="true">
        <g stroke-linejoin="round">
          <polygon points="255.7,456.0 512.0,604.0 512.0,781.6 255.7,633.6" fill="#d8552c" />
          <polygon points="512.0,604.0 768.3,456.0 768.3,633.6 512.0,781.6" fill="#a93d1f" />
          <polygon points="512.0,308.0 768.3,456.0 512.0,604.0 255.7,456.0" fill="#f47a45" />
          <path d="M 457.6 348.7 L 457.6 382.0 A 54.4 31.4 0 0 0 566.4 382.0 L 566.4 348.7 Z" fill="#c94f25" />
          <ellipse cx="512.0" cy="348.7" rx="54.4" ry="31.4" fill="#f8925f" />
          <path d="M 585.8 422.7 L 585.8 456.0 A 54.4 31.4 0 0 0 694.6 456.0 L 694.6 422.7 Z" fill="#c94f25" />
          <ellipse cx="640.2" cy="422.7" rx="54.4" ry="31.4" fill="#f8925f" />
          <path d="M 329.4 422.7 L 329.4 456.0 A 54.4 31.4 0 0 0 438.2 456.0 L 438.2 422.7 Z" fill="#c94f25" />
          <ellipse cx="383.8" cy="422.7" rx="54.4" ry="31.4" fill="#f8925f" />
          <path d="M 457.6 496.7 L 457.6 530.0 A 54.4 31.4 0 0 0 566.4 530.0 L 566.4 496.7 Z" fill="#c94f25" />
          <ellipse cx="512.0" cy="496.7" rx="54.4" ry="31.4" fill="#f8925f" />
        </g>
      </svg>
      {{ title }}
      <slot name="badge" />
    </h3>
    <p v-if="$slots.default" class="intro"><slot /></p>
    <template v-if="!open">
      <p class="in-use">
        Using <code class="path" :data-testid="`setup-${source}-path`">{{ inUse }}</code>
        <button
          v-if="host.showInFolder && inUse"
          class="reveal"
          title="Show in Finder"
          aria-label="Show in Finder"
          :data-testid="`setup-${source}-reveal`"
          @click="host.showInFolder(inUse)"
        >
          <Folder :size="14" />
        </button>
        <template v-if="!$slots.details"
          >. <button class="link" :data-testid="`setup-${source}-change`" @click="changing = true">Change</button></template
        >
      </p>
      <slot name="details" :change="() => (changing = true)" />
    </template>
    <template v-else>
      <div class="ways" role="radiogroup" :aria-label="`How to set up ${title.toLowerCase()}`">
        <label :class="{ on: way === 'download' }">
          <input v-model="way" type="radio" value="download" :data-testid="`setup-${source}-download`" />
          <b>Download it for me</b>
          <span>BrickEd downloads it from {{ isLibrary ? "library.ldraw.org" : "rebrickable.com" }} ({{ info.size }}).</span>
        </label>
        <label :class="{ on: way === 'folder' }">
          <input v-model="way" type="radio" value="folder" :data-testid="`setup-${source}-folder`" />
          <b>I have it already</b>
          <span>Choose where it is.</span>
        </label>
        <label :class="{ on: way === 'manual' }">
          <input v-model="way" type="radio" value="manual" :data-testid="`setup-${source}-manual`" />
          <b>I'll download it myself</b>
          <span>From {{ isLibrary ? "LDraw's" : "Rebrickable's" }} own pages, in your browser.</span>
        </label>
      </div>

      <div v-if="way === 'download'" class="way">
        <div class="choose">
          <input v-model="downloadTo" type="text" spellcheck="false" autocomplete="off" :aria-label="`Download ${source} folder`" />
          <button v-if="host.chooseFolder" type="button" @click="browse('download')">Browse…</button>
        </div>
        <p class="note">Downloaded into this folder (made if it isn't there).</p>
        <Downloader :source="source" :path="downloadTo" setup @done="downloaded" />
      </div>

      <div v-else-if="way === 'folder'" class="way">
        <p class="note">
          <template v-if="isLibrary">
            A folder holding <code>complete.zip</code> (and <code>ldrawunf.zip</code>, if you have it), or an unzipped library with
            <code>parts/</code>, <code>p/</code> and <code>LDConfig.ldr</code>, as other LDraw programs install it.
          </template>
          <template v-else>
            Rebrickable's <code>all_downloads.zip</code>, or a folder holding it (or holding its tables, unzipped).
          </template>
        </p>
        <form class="choose" @submit.prevent="useFolder">
          <input
            v-model="folder"
            type="text"
            spellcheck="false"
            autocomplete="off"
            :placeholder="isLibrary ? '/path/to/ldraw' : '/path/to/rebrickable'"
            :aria-label="isLibrary ? 'Library folder' : 'Rebrickable data'"
            :disabled="busy"
          />
          <button v-if="host.chooseFolder" type="button" :disabled="busy" @click="browse('folder')">Browse…</button>
          <button v-if="!isLibrary && host.chooseFile" type="button" :disabled="busy" @click="browse('zip')">Zip…</button>
          <button type="submit" class="primary" :disabled="busy || !folder.trim()">{{ busy ? "Reading…" : "Use this" }}</button>
        </form>
        <p v-if="message" class="error" role="alert">{{ message }}</p>
      </div>

      <div v-else class="way" :data-testid="`setup-${source}-links`">
        <ol>
          <template v-if="isLibrary">
            <li v-for="(f, i) in info.files" :key="f.id">
              {{ f.label.replace(/ \(.*$/, "") }}{{ f.optional ? " (if you want them)" : "" }}: on the
              <a :href="info.pages[i].url" target="_blank" rel="noopener">{{ info.pages[i].name }}</a> page, download
              <a :href="f.url" target="_blank" rel="noopener"
                ><code>{{ f.file }}</code></a
              >.
            </li>
            <li>Put both zips in one folder. There's no need to unzip them.</li>
          </template>
          <template v-else>
            <li>
              On the <a :href="info.pages[0].url" target="_blank" rel="noopener">{{ info.pages[0].name }}</a> page, download all the data in
              one zip,
              <a :href="info.files[0].url" target="_blank" rel="noopener"
                ><code>{{ info.files[0].file }}</code></a
              >. Rebrickable asks that you download it at most once a day.
            </li>
            <li>Put it in a folder. There's no need to unzip it.</li>
          </template>
          <li><button class="link" :data-testid="`setup-${source}-choose`" @click="way = 'folder'">Choose that folder</button>.</li>
        </ol>
      </div>
      <p v-if="ready" class="cancel">
        <button class="link" :data-testid="`setup-${source}-cancel`" @click="changing = false">Cancel</button>
      </p>
    </template>
  </section>
</template>

<style scoped>
.source + .source {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
h3 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 4px;
}
.brick {
  width: 18px;
  height: 18px;
  flex: none;
}
.intro {
  margin: 0 0 8px;
  color: var(--muted);
}
.in-use {
  margin: 0;
  font-size: 12px;
}
.in-use .path {
  user-select: text;
}
.reveal {
  display: inline-grid;
  place-items: center;
  margin-left: 2px;
  padding: 2px 4px;
  vertical-align: -3px;
  color: var(--muted);
}
.reveal:hover {
  color: var(--text);
}
.cancel {
  margin: 8px 0 0;
  font-size: 12px;
}
.ways {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-bottom: 10px;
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
  margin: 0 0 8px;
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
