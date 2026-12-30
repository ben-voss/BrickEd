<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { host } from "../host";
import { useLibraryStore } from "../stores/library";
import RenderSettings from "./RenderSettings.vue";
import LibraryDownloader from "./LibraryDownloader.vue";
import { LIBRARY_ZIPS } from "@shared/ldrawDownloads";

/**
 * Settings: the renderer and its parameters (applied as you change them,
 * saved per user), and the folder of the LDraw library (checked, saved in
 * settings.json, and loaded straight away without losing the open model),
 * and Rebrickable's data (which colours each part was made in).
 */
export type SettingsTab = "rendering" | "library";

const props = defineProps<{ open: boolean; tab: SettingsTab }>();
const emit = defineEmits<{ close: []; "update:tab": [tab: SettingsTab] }>();

const library = useLibraryStore();
const dialog = ref<HTMLDialogElement>();
const pathInput = ref<HTMLInputElement>();
const path = ref("");
const busy = ref(false);
const message = ref<{ kind: "error" | "done"; text: string } | null>(null);

const status = computed(() => library.status);
const source = computed(() => {
  const s = status.value;
  if (!s?.path) return "none";
  if (s.override && s.path === s.override) return "override";
  if (s.saved && s.path === s.saved) return "saved";
  return "default";
});
const partCount = computed(() => Object.values(library.index).reduce((n, list) => n + list.length, 0));
const changed = computed(() => path.value.trim() !== "" && path.value.trim() !== status.value?.path);

watch(
  () => props.open,
  async (open) => {
    if (!open) return dialog.value?.close();
    message.value = null;
    await library.load();
    path.value = status.value?.saved ?? status.value?.path ?? "";
    dialog.value?.showModal();
    await nextTick();
    if (props.tab === "library") pathInput.value?.focus();
  },
);

async function browse() {
  if (!host.chooseFolder) return;
  const dir = await host.chooseFolder("Choose the LDraw library folder", path.value || null);
  if (dir) {
    path.value = dir;
    await apply();
  }
}

async function apply() {
  if (busy.value) return;
  busy.value = true;
  message.value = null;
  try {
    await library.change(path.value);
    path.value = status.value?.saved ?? status.value?.path ?? path.value;
    message.value = {
      kind: "done",
      text:
        status.value?.override && status.value.path === status.value.override
          ? "Saved. LDRAW_LIBRARY is set, so that library stays in use until it is unset."
          : `Now using ${status.value?.path}.`,
    };
  } catch (err) {
    message.value = { kind: "error", text: err instanceof Error ? err.message : String(err) };
  } finally {
    busy.value = false;
  }
}

// ---- Rebrickable's data ----
const rb = computed(() => library.rebrickable);
const rbPath = ref("");
const rbBusy = ref(false);
const rbMessage = ref<{ kind: "error" | "done"; text: string } | null>(null);
const rbChanged = computed(() => rbPath.value.trim() !== "" && rbPath.value.trim() !== rb.value?.path);
const rbDate = computed(() =>
  rb.value?.modified ? new Date(rb.value.modified).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : null,
);
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    rbMessage.value = null;
    rbPath.value = rb.value?.saved ?? "";
  },
);

async function useRebrickable(file: string | null) {
  if (rbBusy.value) return;
  rbBusy.value = true;
  rbMessage.value = null;
  try {
    await library.changeRebrickable(file);
    rbPath.value = rb.value?.saved ?? "";
    rbMessage.value = { kind: "done", text: file ? `Now using ${rb.value?.path}.` : "Now using the data shipped with BrickEd." };
  } catch (err) {
    rbMessage.value = { kind: "error", text: err instanceof Error ? err.message : String(err) };
  } finally {
    rbBusy.value = false;
  }
}

async function browseRebrickable() {
  if (!host.chooseFile) return;
  const file = await host.chooseFile("Choose Rebrickable's downloads", rbPath.value || null, {
    name: "Rebrickable downloads (zip)",
    extensions: ["zip"],
  });
  if (file) {
    rbPath.value = file;
    await useRebrickable(file);
  }
}

/** When a zip was saved, and how big it is: "30 December 2026 · 139 MB". */
const zipSays = (z: { size: number; modified: number }) =>
  `${new Date(z.modified).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })} · ${Math.round(z.size / 1e6)} MB`;
const openSetup = () => window.dispatchEvent(new CustomEvent("bricked:library-setup"));

function useDefault() {
  if (!status.value) return;
  path.value = status.value.defaultPath;
  void apply();
}
</script>

<template>
  <dialog ref="dialog" class="settings" aria-labelledby="settings-title" @close="emit('close')">
    <header>
      <h2 id="settings-title">Settings</h2>
      <button class="close" title="Close (Esc)" aria-label="Close" @click="emit('close')">✕</button>
    </header>
    <nav class="segmented tabs" role="tablist">
      <button role="tab" :aria-selected="tab === 'rendering'" :class="{ on: tab === 'rendering' }" @click="emit('update:tab', 'rendering')">
        Rendering
      </button>
      <button role="tab" :aria-selected="tab === 'library'" :class="{ on: tab === 'library' }" @click="emit('update:tab', 'library')">
        Library
      </button>
    </nav>

    <section v-if="tab === 'rendering'" class="body" role="tabpanel">
      <p class="intro">Changes apply straight away and are kept for next time. The Render panel has the same settings.</p>
      <RenderSettings detailed />
    </section>

    <section v-else class="body" role="tabpanel">
      <p class="intro">
        The LDraw parts library: a folder holding LDraw's <code>complete.zip</code>, and optionally <code>ldrawunf.zip</code>
        for the unofficial parts, as downloaded from
        <a href="https://library.ldraw.org/" target="_blank" rel="noopener">library.ldraw.org</a> (no need to unzip them). An unzipped
        library works too: <code>parts/</code> and <code>p/</code> (or <code>official/</code> and <code>unofficial/</code>), and
        <code>LDConfig.ldr</code>.
        <template v-if="host.kind === 'web'"> It is a folder on the computer running the dev server.</template>
      </p>

      <h3>In use</h3>
      <div v-if="status?.path" class="current">
        <code class="path">{{ status.path }}</code>
        <span class="muted">
          {{ source === "override" ? "from LDRAW_LIBRARY" : source === "saved" ? "saved in settings" : "the default library" }}
          · {{ partCount.toLocaleString() }} parts · {{ library.colors.length }} colours · {{ library.examples.length }} example models
        </span>
      </div>
      <p v-else class="error">
        No usable library. Choose its folder below, or
        <button class="link" data-testid="settings-setup" @click="openSetup">set one up</button> (BrickEd can download it).
      </p>
      <p v-if="status?.override" class="note">
        LDRAW_LIBRARY is set to <code>{{ status.override }}</code>. It is used instead of the folder saved here until it is unset.
      </p>

      <h3>Folder</h3>
      <form class="choose" @submit.prevent="apply">
        <input
          ref="pathInput"
          v-model="path"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="/path/to/ldraw"
          aria-label="Library folder"
          :disabled="busy"
        />
        <button v-if="host.chooseFolder" type="button" :disabled="busy" @click="browse">Browse…</button>
        <button type="submit" class="primary" :disabled="busy || !changed">{{ busy ? "Loading…" : "Use this library" }}</button>
      </form>
      <p v-if="message" :class="message.kind === 'error' ? 'error' : 'done'" role="status">{{ message.text }}</p>
      <p class="note">
        <button v-if="status && status.path !== status.defaultPath" class="link" :disabled="busy" @click="useDefault">
          Use the default library
        </button>
        <template v-if="status && status.path !== status.defaultPath">
          (<code>{{ status.defaultPath }}</code
          >) ·
        </template>
        Saved in <code>{{ status?.settingsFile }}</code>. The open model stays open and is redrawn from the new library.
      </p>

      <template v-if="status?.path">
        <h3 id="library-updates">Updates</h3>
        <template v-if="status.zips.length">
          <ul class="zips" aria-labelledby="library-updates" data-testid="library-zips">
            <li v-for="z in status.zips" :key="z.id">
              <code>{{ z.file }}</code> <span class="muted">{{ zipSays(z) }}</span>
            </li>
          </ul>
          <p class="intro">
            Downloads the latest zips from library.ldraw.org into this folder. One that has changed replaces the one here, which is kept in
            <code>backups/</code>; one that hasn't is left as it is. Or download them yourself from the
            <template v-for="(z, i) in LIBRARY_ZIPS" :key="z.id"
              >{{ i ? " and " : "" }}<a :href="z.page" target="_blank" rel="noopener">{{ z.pageName }}</a></template
            >
            pages.
          </p>
          <LibraryDownloader :path="status.path" :disabled="busy" />
        </template>
        <p v-else class="note" data-testid="library-unzipped">
          This library is unzipped, so BrickEd can't update it: update it as you installed it, or
          <button class="link" @click="openSetup">download a new one</button> into another folder.
        </p>
      </template>

      <h3 id="rebrickable-title">Rebrickable data</h3>
      <p class="intro">
        Which colours each part was made in (the Colours panel marks the others), and BrickLink's colour and part numbers for Wanted Lists:
        from <a href="https://rebrickable.com/downloads/" target="_blank" rel="noopener">Rebrickable's downloads</a>. BrickEd ships with a
        copy and never downloads it itself. For fresher data, download the CSV files there (Rebrickable asks that you do so at most once a
        day) and choose the zip, or the folder holding <code>elements.csv</code>, <code>inventory_parts.csv</code>,
        <code>color_mappings.csv</code> and <code>part_mappings.csv</code> (.csv or .csv.gz).
      </p>
      <div v-if="rb" class="current-data" aria-labelledby="rebrickable-title">
        <code class="path">{{ rb.path }}</code>
        <span class="muted">
          {{ rb.saved ? "saved in settings" : "shipped with BrickEd" }}
          <template v-if="rb.state === 'ready'"> · made {{ rbDate }} · {{ rb.parts.toLocaleString() }} parts</template>
          <template v-else-if="rb.state === 'loading'"> · reading…</template>
        </span>
      </div>
      <p v-if="rb?.state === 'error'" class="error">Couldn't read it: {{ rb.error }}</p>
      <form class="choose" @submit.prevent="useRebrickable(rbPath.trim() || null)">
        <input
          v-model="rbPath"
          type="text"
          spellcheck="false"
          autocomplete="off"
          :placeholder="rb?.defaultPath ?? '/path/to/all_downloads.zip'"
          aria-label="Rebrickable data file"
          :disabled="rbBusy"
        />
        <button
          v-if="host.chooseFile"
          type="button"
          aria-label="Browse for Rebrickable data…"
          :disabled="rbBusy"
          @click="browseRebrickable"
        >
          Browse…
        </button>
        <button type="submit" class="primary" :disabled="rbBusy || !rbChanged">{{ rbBusy ? "Reading…" : "Use this data" }}</button>
      </form>
      <p v-if="rbMessage" :class="rbMessage.kind === 'error' ? 'error' : 'done'" role="status">{{ rbMessage.text }}</p>
      <p v-if="rb?.saved" class="note">
        <button class="link" :disabled="rbBusy" @click="useRebrickable(null)">Use the data shipped with BrickEd</button>
      </p>
    </section>
  </dialog>
</template>

<style scoped>
.settings {
  width: min(560px, calc(100vw - 40px));
  max-height: calc(100vh - 60px);
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
}
.settings[open] {
  display: flex;
  flex-direction: column;
}
.settings::backdrop {
  background: rgba(10, 12, 18, 0.55);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px 8px;
}
h2 {
  margin: 0;
  font-size: 16px;
}
.close {
  border: none;
  background: none;
  font-size: 16px;
  color: var(--muted);
}
.tabs {
  margin: 0 16px;
}
.body {
  overflow: auto;
  padding: 4px 16px 16px;
}
.intro {
  color: var(--muted);
}
.current,
.current-data {
  display: grid;
  gap: 4px;
}
.path,
code {
  word-break: break-all;
  font-size: 12px;
}
.zips {
  margin: 0 0 6px;
  padding: 0;
  list-style: none;
}
.muted {
  color: var(--muted);
}
.choose {
  display: flex;
  gap: 6px;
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
.error {
  color: var(--danger);
}
.done {
  color: var(--accent);
}
.note {
  color: var(--muted);
  font-size: 12px;
}
</style>
