<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { Box, BookOpen, Download, FilePlus, FolderOpen, X } from "lucide-vue-next";
import iconUrl from "../../../resources/icon.svg?url";
import changelog from "../../../CHANGELOG.md?raw";
import { version } from "../../../package.json";
import { releaseNotes } from "@shared/releaseNotes";
import type { RecentFile } from "@shared/recent";
import { useEditorStore } from "../stores/editor";
import { useLibraryStore } from "../stores/library";
import { useSetting } from "../settings";
import { host } from "../host";

/**
 * The Start page: what the window shows before a document is opened (and
 * once the last one is closed). It makes a new model or opens one, lists the
 * files opened lately, and shows this version's release notes until told not
 * to (a new version's notes show again). When LDraw's or Rebrickable's
 * servers have newer files (see main/updates.ts), it says so, until put off
 * (it says so again for files newer still).
 */
const store = useEditorStore();
const mod = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";

const notes = releaseNotes(changelog, version);
/** The version whose notes were hidden: these show while it isn't this one. */
const hiddenFor = useSetting("releaseNotesHidden");
const dontShow = computed({
  get: () => hiddenFor.value === version,
  set: (on) => (hiddenFor.value = on ? version : ""),
});
/** Hiding them takes effect next time: the notes being read stay until the page is left. */
const notesShown = ref(!!notes && !dontShow.value);

/** Where a recent file is: its folder, or where else it came from. */
function whereOf(r: RecentFile) {
  if (r.missing) return r.path ? `Not found at ${r.path}` : "No longer kept by the browser";
  if (r.path) return r.path.replace(/[\\/][^\\/]*$/, "") || r.path;
  return r.example ? "Library example" : "Kept by the browser";
}

const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
/** "14:05" today, "Yesterday", else the date. */
function whenOf(at: number) {
  const day = (t: number) => new Date(t).toDateString();
  if (day(at) === day(Date.now())) return timeFormat.format(at);
  if (day(at) === day(Date.now() - 86_400_000)) return "Yesterday";
  return dayFormat.format(at);
}

const library = useLibraryStore();
/** The newer files worth telling about, of each source, as "source:file:date": the notice put off is the one for these. */
const newer = computed(() => {
  const u = library.updates;
  const of = (source: "library" | "rebrickable") => (u?.[source]?.files ?? []).filter((f) => f.notify).map((f) => ({ source, ...f }));
  return [...of("library"), ...of("rebrickable")];
});
const putOff = useSetting("updatesPutOff");
const signature = computed(() => newer.value.map((f) => `${f.source}:${f.file}:${f.modified ?? ""}`).join("|"));
const notice = computed(() => {
  if (!newer.value.length || putOff.value === signature.value) return null;
  const sources = new Set(newer.value.map((f) => f.source));
  const latest = Math.max(...newer.value.map((f) => f.modified ?? 0));
  const from = latest ? ` (from ${new Date(latest).toLocaleDateString(undefined, { day: "numeric", month: "long" })})` : "";
  if (sources.size > 1) return "Newer LDraw parts and Rebrickable data are available.";
  return sources.has("library")
    ? `Newer LDraw parts are on library.ldraw.org${from}.`
    : `Newer Rebrickable data is on rebrickable.com${from}.`;
});
const openUpdates = () => window.dispatchEvent(new CustomEvent("bricked:settings", { detail: "library" }));

// Another window may have opened files meanwhile (Electron tells every window; this is for when it didn't).
const refresh = () => void store.loadRecent();
onMounted(() => {
  refresh();
  window.addEventListener("focus", refresh);
});
onBeforeUnmount(() => window.removeEventListener("focus", refresh));
</script>

<template>
  <div class="start" data-testid="start-page">
    <div class="page">
      <header>
        <img :src="iconUrl" alt="" width="56" height="56" />
        <div>
          <h1>BrickEd</h1>
          <p class="version">Version {{ version }}</p>
        </div>
      </header>

      <p v-if="store.error" class="error" role="alert">
        {{ store.error }}
        <button class="dismiss" aria-label="Dismiss" @click="store.error = null"><X :size="14" /></button>
      </p>

      <p v-if="notice" class="update" data-testid="update-notice">
        <Download :size="16" class="icon" />
        <span>{{ notice }}</span>
        <button class="primary" data-testid="update-notice-open" @click="openUpdates">Update…</button>
        <button class="link" data-testid="update-notice-later" @click="putOff = signature">Not now</button>
      </p>

      <div class="columns" :class="{ single: !notesShown }">
        <div class="main">
          <section aria-labelledby="start-new">
            <h2 id="start-new">Start</h2>
            <div class="actions">
              <button class="action" @click="store.command('new')">
                <FilePlus :size="18" />
                <span>New Model</span>
                <kbd v-if="host.kind === 'electron'">{{ mod }}N</kbd>
              </button>
              <button class="action" @click="store.command('open')">
                <FolderOpen :size="18" />
                <span>Open…</span>
                <kbd>{{ mod }}O</kbd>
              </button>
              <button class="action" @click="store.command('help')">
                <BookOpen :size="18" />
                <span>Getting Started</span>
              </button>
            </div>
          </section>

          <section aria-labelledby="start-recent">
            <div class="heading">
              <h2 id="start-recent">Recent</h2>
              <button v-if="store.recentFiles.length" class="link" @click="store.forgetRecent()">Clear</button>
            </div>
            <ul v-if="store.recentFiles.length" class="recent" aria-labelledby="start-recent">
              <li v-for="r in store.recentFiles" :key="r.key" :class="{ missing: r.missing }">
                <button class="open" :disabled="r.missing" :title="r.path ?? r.name" @click="store.openRecent(r)">
                  <span class="thumb" aria-hidden="true">
                    <img v-if="r.thumbnail" :src="r.thumbnail" alt="" width="96" height="72" />
                    <Box v-else :size="22" />
                  </span>
                  <span class="name">{{ r.name }}</span>
                  <span class="where">{{ whereOf(r) }}</span>
                  <span class="when">{{ whenOf(r.at) }}</span>
                </button>
                <button
                  class="forget"
                  :aria-label="`Remove ${r.name} from the list`"
                  title="Remove from the list"
                  @click="store.forgetRecent(r.key)"
                >
                  <X :size="13" />
                </button>
              </li>
            </ul>
            <p v-else class="empty">The models you open and save will be listed here.</p>
          </section>

          <button v-if="notes && !notesShown" class="link whats-new" @click="notesShown = true">What's new in {{ version }}</button>
        </div>

        <section v-if="notes && notesShown" class="notes" aria-labelledby="start-notes">
          <h2 id="start-notes">What's new in {{ version }}</h2>
          <div class="body">
            <template v-for="(b, i) in notes" :key="i">
              <h3 v-if="b.kind === 'heading'">
                <template v-for="(t, j) in b.text" :key="j">{{ t.text }}</template>
              </h3>
              <p v-else-if="b.kind === 'paragraph'">
                <template v-for="(t, j) in b.text" :key="j">
                  <a v-if="t.href" :href="t.href" target="_blank" rel="noopener">{{ t.text }}</a>
                  <b v-else-if="t.bold">{{ t.text }}</b>
                  <code v-else-if="t.code">{{ t.text }}</code>
                  <template v-else>{{ t.text }}</template>
                </template>
              </p>
              <ul v-else>
                <li v-for="(item, k) in b.items" :key="k">
                  <template v-for="(t, j) in item" :key="j">
                    <a v-if="t.href" :href="t.href" target="_blank" rel="noopener">{{ t.text }}</a>
                    <b v-else-if="t.bold">{{ t.text }}</b>
                    <code v-else-if="t.code">{{ t.text }}</code>
                    <template v-else>{{ t.text }}</template>
                  </template>
                </li>
              </ul>
            </template>
          </div>
          <label class="hide">
            <input v-model="dontShow" type="checkbox" />
            Don't show these notes again
          </label>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.start {
  position: absolute;
  inset: 0;
  overflow: auto;
  background: var(--bg);
  color: var(--text);
}
.page {
  max-width: 980px;
  margin: 0 auto;
  padding: 40px 32px;
}
header {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 28px;
}
h1 {
  margin: 0;
  font-size: 26px;
  font-weight: 600;
}
.version {
  margin: 2px 0 0;
  color: var(--muted);
  font-size: 12px;
}
.error {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 20px;
  padding: 8px 10px;
  border: 1px solid var(--danger);
  border-radius: 6px;
  color: var(--text);
  font-size: 13px;
}
.update {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 20px;
  padding: 8px 10px;
  border: 1px solid #e7b351;
  border-radius: 6px;
  background: rgba(231, 179, 81, 0.08);
  font-size: 13px;
}
.update span {
  flex: 1;
}
.update .icon {
  color: #e7b351;
}
.update .primary {
  background: var(--accent-dim);
  border-color: var(--accent);
}
.update .link {
  color: var(--muted);
}
.dismiss {
  margin-left: auto;
  border: none;
  background: none;
  color: var(--muted);
}
.columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 40px;
  align-items: start;
}
.columns.single {
  grid-template-columns: minmax(0, 1fr);
  max-width: 560px;
}
@media (max-width: 820px) {
  .columns {
    grid-template-columns: minmax(0, 1fr);
  }
}
section + section {
  margin-top: 28px;
}
h2 {
  margin: 0 0 10px;
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}
.actions {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.action {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  border: none;
  border-radius: 6px;
  background: none;
  color: var(--text);
  font-size: 14px;
  text-align: left;
}
.action svg {
  color: var(--accent);
}
.action:hover,
.open:hover:not(:disabled) {
  background: var(--hover);
}
kbd {
  margin-left: auto;
  color: var(--muted);
  font-family: inherit;
  font-size: 12px;
}
.link {
  padding: 0;
  border: none;
  background: none;
  color: var(--accent);
  font-size: 12px;
}
.link:hover {
  text-decoration: underline;
}
.whats-new {
  margin-top: 28px;
}
.recent {
  margin: 0;
  padding: 0;
  list-style: none;
}
.recent li {
  position: relative;
  display: flex;
  align-items: center;
}
.open {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-rows: auto auto;
  grid-template-areas: "thumb name when" "thumb where where";
  align-content: center;
  flex: 1;
  min-width: 0;
  column-gap: 12px;
  row-gap: 2px;
  padding: 5px 34px 5px 6px;
  border: none;
  border-radius: 6px;
  background: none;
  color: var(--text);
  text-align: left;
}
.thumb {
  grid-area: thumb;
  display: grid;
  place-items: center;
  width: 96px;
  height: 72px;
  overflow: hidden;
  border-radius: 4px;
  background: var(--panel);
  color: var(--muted);
}
.thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.missing .thumb img {
  opacity: 0.4;
}
.name {
  align-self: end;
  grid-area: name;
  overflow: hidden;
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.where {
  align-self: start;
  grid-area: where;
  overflow: hidden;
  color: var(--muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.when {
  align-self: end;
  grid-area: when;
  color: var(--muted);
  font-size: 12px;
}
.missing .name {
  color: var(--muted);
  text-decoration: line-through;
}
.forget {
  position: absolute;
  right: 6px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: none;
  color: var(--muted);
  opacity: 0;
}
.recent li:hover .forget,
.forget:focus-visible,
.missing .forget {
  opacity: 1;
}
.forget:hover {
  background: rgba(255, 255, 255, 0.1);
  color: var(--text);
}
.empty {
  margin: 0;
  padding: 0 10px;
  color: var(--muted);
  font-size: 13px;
}
.notes {
  padding: 18px 20px 14px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel);
}
.notes .body {
  font-size: 13px;
  line-height: 1.55;
}
.notes h3 {
  margin: 16px 0 4px;
  font-size: 13px;
  font-weight: 600;
}
.notes p,
.notes ul {
  margin: 0 0 8px;
}
.notes ul {
  padding-left: 18px;
}
.notes li + li {
  margin-top: 3px;
}
.notes a {
  color: var(--accent);
}
.notes code {
  padding: 0 3px;
  border-radius: 3px;
  background: var(--panel-2);
  font-size: 12px;
}
.hide {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
  color: var(--muted);
  font-size: 12px;
}
</style>
