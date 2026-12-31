<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useLibraryStore } from "../stores/library";
import RenderSettings from "./RenderSettings.vue";
import Downloader from "./Downloader.vue";
import type { UpdateCheck } from "@shared/downloads";
import SetupSource from "./SetupSource.vue";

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

const status = computed(() => library.status);
const rb = computed(() => library.rebrickable);
const updates = computed(() => library.updates);
const partCount = computed(() => Object.values(library.index).reduce((n, list) => n + list.length, 0));

/** Goes up each time it closes: the sections start again, folded (a Change… left open is cancelled). */
const opened = ref(0);
watch(
  () => props.open,
  async (open) => {
    if (!open) {
      opened.value++;
      return dialog.value?.close();
    }
    dialog.value?.showModal();
    await library.load();
    void library.loadUpdates();
  },
);

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
const shortDay = (t: number) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "long" });
const mb = (n: number) => `${Math.round(n / 1e6)} MB`;

/** The zips in the library folder (none for an unzipped library, which BrickEd can't update). */
const zips = computed(() => status.value?.zips ?? []);
/** When the library's official zip (else any) was saved. */
const zipsDate = computed(() => {
  const z = zips.value.find((f) => f.id === "official") ?? zips.value[0];
  return z ? day(z.modified) : null;
});
/** Rebrickable's zip, where BrickEd can update it. */
const rbFiles = computed(() => (rb.value?.folder ? rb.value.files : []));

/** A source's last check, if of the files in use: whether it is the latest, and the newer files worth telling about. */
function checked(check: UpdateCheck | null | undefined) {
  if (!check) return null;
  const newer = check.files.filter((f) => f.notify);
  return {
    newer,
    latest: check.files.every((f) => f.state === "latest"),
    probably: newer.some((f) => f.probably),
    errors: check.files.flatMap((f) => (f.error ? [f.error] : [])),
  };
}
const libCheck = computed(() => (zips.value.length ? checked(updates.value?.library) : null));
const rbCheck = computed(() => (rbFiles.value.length ? checked(updates.value?.rebrickable) : null));

/** When the last check was: "today at 09:10", or a date. */
const lastChecked = computed(() => {
  const times = [updates.value?.library?.checkedAt, updates.value?.rebrickable?.checkedAt].filter((t): t is number => !!t);
  if (!times.length) return null;
  const t = new Date(Math.max(...times));
  const time = t.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return t.toDateString() === new Date().toDateString() ? `today at ${time}` : `${shortDay(t.getTime())} at ${time}`;
});
const checkError = ref<string | null>(null);
async function checkNow() {
  checkError.value = null;
  try {
    await library.checkUpdates();
  } catch (err) {
    checkError.value = err instanceof Error ? err.message : String(err);
  }
}
</script>

<template>
  <dialog ref="dialog" class="settings" aria-labelledby="settings-title" @close="emit('close')">
    <header>
      <h2 id="settings-title">Settings</h2>
      <button class="close" title="Close (Esc)" aria-label="Close" @click="emit('close')">✕</button>
    </header>
    <nav class="segmented tabs" role="tablist">
      <button role="tab" :aria-selected="tab === 'library'" :class="{ on: tab === 'library' }" @click="emit('update:tab', 'library')">
        Library
      </button>
      <button role="tab" :aria-selected="tab === 'rendering'" :class="{ on: tab === 'rendering' }" @click="emit('update:tab', 'rendering')">
        Rendering
      </button>
    </nav>

    <section v-if="tab === 'rendering'" class="body" role="tabpanel">
      <p class="intro">Changes apply straight away and are kept for next time. The Render panel has the same settings.</p>
      <RenderSettings detailed />
    </section>

    <section v-else class="body library" role="tabpanel">
      <SetupSource
        :key="`library-${opened}`"
        source="library"
        title="The LDraw parts library"
        :ready="!!status?.path"
        :in-use="status?.path ?? null"
        :default-path="status?.defaultPath ?? ''"
      >
        <template #badge>
          <span v-if="libCheck?.newer.length" class="new" data-testid="library-update-available">Update available</span>
        </template>
        <template #details="{ change }">
          <p class="stats" data-testid="library-stats">
            <template v-if="status?.override && status.path === status.override">From LDRAW_LIBRARY · </template>
            {{ partCount.toLocaleString() }} parts · {{ library.colors.length }} colours
            <template v-if="zipsDate"> · zips from {{ zipsDate }}</template>
            <span v-if="libCheck?.latest" class="done"> · the latest</span>
          </p>
          <p v-if="status?.override && status.path !== status.override" class="note">
            LDRAW_LIBRARY is set to <code>{{ status.override }}</code>: it is used instead, until it is unset.
          </p>
          <p v-if="libCheck?.newer.length" class="newer" data-testid="library-newer">
            <template v-for="(f, i) in libCheck.newer" :key="f.id"
              >{{ i ? " and " : libCheck.newer.length > 1 ? "Newer " : "A newer " }}<code>{{ f.file }}</code
              ><template v-if="f.modified"> (from {{ shortDay(f.modified) }}{{ f.size ? `, ${mb(f.size)}` : "" }})</template></template
            >
            {{ libCheck.newer.length > 1 ? "are" : "is" }} on library.ldraw.org{{
              libCheck.probably ? " (probably: BrickEd didn't download the one here, so it can only compare their sizes)" : ""
            }}. The old {{ libCheck.newer.length > 1 ? "ones" : "one" }} will be kept in <code>backups/</code>.
          </p>
          <Downloader
            v-if="zips.length && status?.path"
            source="library"
            :path="status.path"
            :files="zips.map((z) => z.id)"
            :up-to-date="libCheck?.latest"
          >
            <button data-testid="settings-library-change" @click="change">Change…</button>
          </Downloader>
          <template v-else>
            <p class="note" data-testid="library-unzipped">
              This library is unzipped, so BrickEd can't update it: update it as you installed it.
            </p>
            <button data-testid="settings-library-change" @click="change">Change…</button>
          </template>
        </template>
      </SetupSource>

      <SetupSource
        v-if="rb"
        :key="`rebrickable-${opened}`"
        source="rebrickable"
        title="Rebrickable's part data"
        :ready="rb.state !== 'none'"
        :in-use="rb.state !== 'none' ? rb.path : null"
        :default-path="rb.defaultPath"
      >
        <template #badge>
          <span class="optional">optional</span>
          <span v-if="rbCheck?.newer.length" class="new" data-testid="rebrickable-update-available">Update available</span>
        </template>
        <template #details="{ change }">
          <p class="stats" data-testid="rebrickable-stats">
            <template v-if="rb.state === 'ready'">
              {{ rb.parts.toLocaleString() }} parts<template v-if="rb.modified"> · made {{ day(rb.modified) }}</template>
            </template>
            <template v-else-if="rb.state === 'loading'">Reading it…</template>
            <template v-if="!rb.saved && rb.path !== rb.defaultPath"> · a copy for development</template>
            <span v-if="rbCheck?.latest" class="done"> · the latest</span>
          </p>
          <p v-if="rb.state === 'error'" class="error">Couldn't read it: {{ rb.error }}</p>
          <p v-if="rbCheck?.newer.length" class="newer" data-testid="rebrickable-newer">
            A newer <code>{{ rbCheck.newer[0].file }}</code><template v-if="rbCheck.newer[0].modified">
              (from {{ shortDay(rbCheck.newer[0].modified) }}{{ rbCheck.newer[0].size ? `, ${mb(rbCheck.newer[0].size)}` : "" }})</template
            >
            is on rebrickable.com{{
              rbCheck.probably ? " (probably: BrickEd didn't download the one here, so it can only compare their sizes)" : ""
            }}. The old one will be kept in <code>backups/</code>.
          </p>
          <Downloader v-if="rb.folder" source="rebrickable" :path="rb.folder" :files="['all']" :up-to-date="rbCheck?.latest">
            <button data-testid="settings-rebrickable-change" @click="change">Change…</button>
          </Downloader>
          <template v-else>
            <p class="note">BrickEd can only update Rebrickable's <code>all_downloads.zip</code>, or a folder holding it.</p>
            <button data-testid="settings-rebrickable-change" @click="change">Change…</button>
          </template>
        </template>
      </SetupSource>

      <footer v-if="zips.length || rbFiles.length" class="checks" data-testid="update-checks">
        <label>
          <input
            type="checkbox"
            data-testid="check-updates"
            :checked="updates?.enabled ?? true"
            @change="library.setCheckUpdates(($event.target as HTMLInputElement).checked)"
          />
          Check for updates when BrickEd starts
        </label>
        <span class="muted">
          <template v-if="updates?.checking">Checking…</template>
          <template v-else>
            {{ lastChecked ? `Checked ${lastChecked}` : "Not checked yet" }} ·
            <button class="link" data-testid="check-now" @click="checkNow">Check Now</button>
          </template>
        </span>
      </footer>
      <p v-if="checkError" class="error" role="alert">{{ checkError }}</p>
      <p v-else-if="[...(libCheck?.errors ?? []), ...(rbCheck?.errors ?? [])].length" class="note" data-testid="check-errors">
        {{ [...(libCheck?.errors ?? []), ...(rbCheck?.errors ?? [])].join(" ") }}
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
code {
  word-break: break-all;
  font-size: 12px;
}
.body.library {
  padding-top: 14px;
}
.library :deep(h3) {
  font-size: 14px;
}
.stats {
  margin: 2px 0 8px;
  color: var(--muted);
  font-size: 12px;
}
.new {
  padding: 0 6px;
  border-radius: 4px;
  background: #e7b351;
  color: #1a1d27;
  font-size: 11px;
  font-weight: 600;
}
.optional {
  color: var(--muted);
  font-size: 12px;
  font-weight: normal;
}
.newer {
  margin: 0 0 8px;
  padding: 6px 8px;
  border-left: 3px solid #e7b351;
  border-radius: 4px;
  background: rgba(231, 179, 81, 0.1);
  font-size: 12px;
}
.checks {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
  font-size: 12px;
}
.checks label {
  display: flex;
  align-items: center;
  gap: 6px;
}
.muted {
  color: var(--muted);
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
