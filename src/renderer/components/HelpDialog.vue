<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { REVISION } from "three";
import {
  BookOpen,
  Boxes,
  Copy,
  ExternalLink,
  FolderOpen,
  Keyboard,
  Layers,
  ListOrdered,
  MousePointer2,
  Palette,
  Rotate3d,
  Download,
  Info,
  Search,
} from "lucide-vue-next";
import { version } from "../../../package.json";
import iconUrl from "../../../resources/icon.svg?url";
import { host } from "../host";
import { useLibraryStore } from "../stores/library";
import { SHORTCUTS, isMac, keysOf, toOther } from "../shortcuts";

/**
 * Help: getting started, every key and mouse action (for this platform, or
 * the other), and About (version, library, credits). Help menu items and F1
 * open it at a tab; on a Mac, About is in the app menu.
 */
export type HelpTab = "start" | "keys" | "about";

const props = defineProps<{ open: boolean; tab: HelpTab }>();
const emit = defineEmits<{ close: []; "update:tab": [tab: HelpTab] }>();

const library = useLibraryStore();
const dialog = ref<HTMLDialogElement>();
const filterInput = ref<HTMLInputElement>();

watch(
  () => props.open,
  async (open) => {
    if (!open) return dialog.value?.close();
    copied.value = false;
    dialog.value?.showModal();
    await nextTick();
    if (props.tab === "keys") filterInput.value?.focus();
  },
);

const TABS: { id: HelpTab; label: string; icon: typeof Info }[] = [
  { id: "start", label: "Getting Started", icon: BookOpen },
  { id: "keys", label: "Keyboard and Mouse", icon: Keyboard },
  { id: "about", label: "About", icon: Info },
];

// ---- Getting started ----

/** A key as written on this platform. */
const k = (mac: string) => (isMac ? mac : toOther(mac));

// ---- Keys ----

/** Whose keys are listed: this platform's, until the other is chosen. */
const listMac = ref(isMac);
const filter = ref("");
const groups = computed(() => {
  const q = filter.value.trim().toLowerCase();
  return SHORTCUTS.map((g) => ({
    ...g,
    items: g.items
      .filter((s) => !s.only || s.only === host.kind)
      .map((s) => ({ ...s, keys: keysOf(s, listMac.value) }))
      .filter((s) => !q || s.action.toLowerCase().includes(q) || s.keys.some((x) => x.toLowerCase().includes(q))),
  })).filter((g) => g.items.length);
});

// ---- About ----

const agent = navigator.userAgent;
const electronVersion = agent.match(/Electron\/([\d.]+)/)?.[1] ?? null;
const chromeVersion = agent.match(/Chrome\/([\d.]+)/)?.[1] ?? null;
const platformName = isMac
  ? "macOS"
  : /Win/.test(navigator.platform)
    ? "Windows"
    : /Linux/.test(navigator.platform)
      ? "Linux"
      : navigator.platform;
const partCount = computed(() => Object.values(library.index).reduce((n, list) => n + list.length, 0));

const details = computed(() => [
  { label: "Version", value: `${version} (${host.kind === "electron" ? "desktop app" : "web"})` },
  { label: "Platform", value: platformName },
  ...(electronVersion ? [{ label: "Electron", value: electronVersion }] : []),
  ...(chromeVersion ? [{ label: "Chromium", value: chromeVersion }] : []),
  { label: "three.js", value: `r${REVISION}` },
  {
    label: "LDraw library",
    value: library.status?.path
      ? `${library.status.path} (${partCount.value.toLocaleString()} parts, ${library.colors.length} colours)`
      : "None chosen: see Settings > Library",
  },
]);

const copied = ref(false);
async function copyDetails() {
  const text = [`BrickEd ${version}`, ...details.value.map((d) => `${d.label}: ${d.value}`)].join("\n");
  await navigator.clipboard?.writeText(text).catch(() => {});
  copied.value = true;
}

const CREDITS: { name: string; what: string; url: string; license?: string }[] = [
  { name: "LDraw Parts Library", what: "the parts and colours", url: "https://library.ldraw.org/", license: "CC BY 4.0" },
  { name: "three.js", what: "3D drawing", url: "https://threejs.org/", license: "MIT" },
  { name: "Vue and Pinia", what: "the interface", url: "https://vuejs.org/", license: "MIT" },
  { name: "dockview", what: "panels", url: "https://dockview.dev/", license: "MIT" },
  { name: "Electron", what: "the desktop app", url: "https://www.electronjs.org/", license: "MIT" },
  { name: "Lucide", what: "icons", url: "https://lucide.dev/", license: "ISC" },
  {
    name: "Rebrickable",
    what: "which colours each part was made in, and BrickLink's colour and part numbers",
    url: "https://rebrickable.com/downloads/",
  },
  { name: "Claude", what: "written with the assistance of Claude Code, by Anthropic", url: "https://claude.com/claude-code" },
];
</script>

<template>
  <dialog ref="dialog" class="help" aria-labelledby="help-title" @close="emit('close')">
    <header>
      <h2 id="help-title">{{ tab === "about" ? "About BrickEd" : "BrickEd Help" }}</h2>
      <button class="close" title="Close (Esc)" aria-label="Close" @click="emit('close')">✕</button>
    </header>
    <nav class="segmented tabs" role="tablist" aria-label="Help">
      <button
        v-for="t in TABS"
        :key="t.id"
        role="tab"
        :aria-selected="tab === t.id"
        :class="{ on: tab === t.id }"
        @click="emit('update:tab', t.id)"
      >
        <component :is="t.icon" :size="14" /> {{ t.label }}
      </button>
    </nav>

    <!-- Getting started -->
    <section v-if="tab === 'start'" class="body start" role="tabpanel" aria-label="Getting Started">
      <p class="lead">BrickEd builds and edits brick models in the LDraw format. The basics, in the order you'll want them:</p>
      <ol class="cards">
        <li>
          <FolderOpen :size="20" class="glyph" />
          <h3>Open a model</h3>
          <p>
            <b>File › Open</b> (<kbd>{{ k("⌘O") }}</kbd
            >) reads LDraw <code>.ldr</code>, <code>.mpd</code> and <code>.dat</code> files, and Studio <code>.io</code> files. Or try one
            from <b>File › Open Example</b>.
          </p>
        </li>
        <li>
          <Rotate3d :size="20" class="glyph" />
          <h3>Look around</h3>
          <p>
            Drag to orbit, right-drag to pan, scroll to zoom. <kbd>F</kbd> frames the model, <kbd>{{ k("⇧F") }}</kbd> the selection.
          </p>
        </li>
        <li>
          <Boxes :size="20" class="glyph" />
          <h3>Add parts</h3>
          <p>
            Search the <b>Parts</b> panel, then drag a part onto the model, or double-click it. It lands on the studs under the pointer.
          </p>
        </li>
        <li>
          <MousePointer2 :size="20" class="glyph" />
          <h3>Select and move</h3>
          <p>
            Click to select, <kbd>{{ k("⇧-drag") }}</kbd> for a box. The arrow keys move, <kbd>R</kbd> and <kbd>T</kbd> turn, or drag the
            gizmo's arrows and rings.
          </p>
        </li>
        <li>
          <Palette :size="20" class="glyph" />
          <h3>Colour</h3>
          <p>Click a colour in the <b>Colours</b> panel to recolour the selection. It's the colour for new parts too.</p>
        </li>
        <li>
          <Layers :size="20" class="glyph" />
          <h3>Submodels</h3>
          <p>
            <kbd>{{ k("⌘G") }}</kbd> moves the selection into a new submodel. Double-click a submodel to edit it; <kbd>Esc</kbd> steps back
            out. Every copy of a submodel changes with it: right-click a copy in the Model Tree and choose Clone to change it on its own.
          </p>
        </li>
        <li>
          <ListOrdered :size="20" class="glyph" />
          <h3>Steps</h3>
          <p>
            Each building step adds parts. <kbd>{{ k("⌥←") }}</kbd> and <kbd>{{ k("⌥→") }}</kbd> walk through them; the
            <b>Model Tree</b> shows and reorders them.
          </p>
        </li>
        <li>
          <Download :size="20" class="glyph" />
          <h3>Save and share</h3>
          <p>
            <kbd>{{ k("⌘S") }}</kbd> saves LDraw. <b>File › Export</b> makes pictures, glTF and OBJ models, parts lists and Studio files.
          </p>
        </li>
      </ol>
      <p class="tip">
        Right-click anything (<template v-if="isMac">or <kbd>⌃</kbd>-click </template>) for what you can do with it.
        <button class="link" @click="emit('update:tab', 'keys')">Keyboard and Mouse</button> lists every key.
      </p>
    </section>

    <!-- Keys -->
    <section v-else-if="tab === 'keys'" class="body keys" role="tabpanel" aria-label="Keyboard and Mouse">
      <div class="keybar">
        <label class="search">
          <Search :size="14" />
          <input ref="filterInput" v-model="filter" type="search" placeholder="Find a key or command" aria-label="Find a key or command" />
        </label>
        <div class="segmented platform" role="group" aria-label="Keys for">
          <button :class="{ on: listMac }" :aria-pressed="listMac" @click="listMac = true">Mac</button>
          <button :class="{ on: !listMac }" :aria-pressed="!listMac" @click="listMac = false">Windows and Linux</button>
        </div>
      </div>
      <p v-if="!groups.length" class="muted">Nothing matches “{{ filter }}”.</p>
      <div v-for="g in groups" :key="g.title" class="group">
        <h3>{{ g.title }}</h3>
        <p v-if="g.note" class="muted note">{{ g.note }}</p>
        <table>
          <tbody>
            <tr v-for="s in g.items" :key="s.mac + s.action">
              <th scope="row">
                <template v-for="(alt, i) in s.keys" :key="alt">
                  <span v-if="i" class="or">or</span>
                  <!-- "R / ⇧R": a key each, with the slashes between. -->
                  <template v-for="(one, j) in alt.split(' / ')" :key="one">
                    <span v-if="j" class="slash">/</span>
                    <kbd>{{ one }}</kbd>
                  </template>
                </template>
              </th>
              <td>{{ s.action }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- About -->
    <section v-else class="body about" role="tabpanel" aria-label="About">
      <div class="hero">
        <img :src="iconUrl" alt="" class="icon" width="112" height="112" />
        <div>
          <h3 class="name">BrickEd</h3>
          <p class="version">Version {{ version }}</p>
          <p class="tagline">An editor for LDraw brick models.</p>
        </div>
      </div>

      <dl class="details">
        <template v-for="d in details" :key="d.label">
          <dt>{{ d.label }}</dt>
          <dd :title="d.value">{{ d.value }}</dd>
        </template>
      </dl>
      <div class="actions">
        <button @click="copyDetails"><Copy :size="14" /> {{ copied ? "Copied" : "Copy Details" }}</button>
        <a class="button" href="https://www.ldraw.org/" target="_blank" rel="noopener">LDraw.org <ExternalLink :size="13" /></a>
      </div>

      <h4>Made with</h4>
      <ul class="credits">
        <li v-for="c in CREDITS" :key="c.name">
          <a :href="c.url" target="_blank" rel="noopener">{{ c.name }}</a>
          <span class="muted">{{ c.what }}{{ c.license ? ` · ${c.license}` : "" }}</span>
        </li>
      </ul>

      <p class="legal">
        LDraw™ is a trademark of the Estate of James Jessiman. LEGO® and BrickLink® are trademarks of the LEGO Group, which does not
        sponsor, authorise or endorse this software.
      </p>
    </section>
  </dialog>
</template>

<style scoped>
.help {
  width: min(720px, calc(100vw - 40px));
  height: min(640px, calc(100vh - 60px));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.55);
}
.help[open] {
  display: flex;
  flex-direction: column;
}
.help::backdrop {
  background: rgba(10, 12, 18, 0.55);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px 10px;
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
  margin: 0 18px 4px;
}
.tabs button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.body {
  flex: 1;
  overflow: auto;
  padding: 12px 18px 18px;
}
kbd {
  display: inline-block;
  min-width: 1.7em;
  padding: 0 6px;
  border: 1px solid #3a4257;
  border-bottom-width: 2px;
  border-radius: 4px;
  background: var(--panel-2);
  color: #dfe3ea;
  /* The system font: its ⌘ ⇧ ⌥ ⌃ are drawn full size. */
  font:
    500 12px/1.6 system-ui,
    -apple-system,
    "Segoe UI",
    sans-serif;
  text-align: center;
  white-space: nowrap;
}
code {
  font-size: 12px;
  color: #d9dde6;
}

/* Getting started */
.lead {
  margin: 0 0 12px;
  color: var(--muted);
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.cards li {
  display: grid;
  grid-template-columns: 28px 1fr;
  grid-template-rows: auto 1fr;
  column-gap: 8px;
  padding: 12px 14px;
  border: 1px solid #2c3447;
  border-radius: 8px;
  background: linear-gradient(180deg, #252c3c, #21283a);
}
.glyph {
  grid-row: span 2;
  color: var(--accent);
  margin-top: 1px;
}
.cards h3 {
  margin: 0 0 4px;
  font-size: 13px;
}
.cards p {
  margin: 0;
  color: #b4bccb;
  line-height: 1.55;
}
.tip {
  margin: 14px 0 0;
  padding: 10px 12px;
  border-left: 3px solid var(--accent);
  border-radius: 4px;
  background: var(--accent-dim);
}

/* Keys */
.keybar {
  position: sticky;
  top: -12px;
  z-index: 1;
  display: flex;
  gap: 10px;
  align-items: center;
  margin: -12px -18px 8px;
  padding: 12px 18px 10px;
  background: var(--panel);
}
.search {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  border: 1px solid #3a4257;
  border-radius: 5px;
  background: var(--bg);
  color: var(--muted);
}
.search input {
  flex: 1;
  border: none;
  background: none;
  outline: none;
  padding: 5px 0;
  color: var(--text);
}
.platform {
  flex: none;
}
.platform button {
  padding: 4px 10px;
  white-space: nowrap;
}
.group h3 {
  margin: 14px 0 2px;
  font-size: 12px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
.note {
  margin: 0 0 4px;
  font-size: 12px;
}
table {
  width: 100%;
  border-collapse: collapse;
}
tr + tr th,
tr + tr td {
  border-top: 1px solid #2a3142;
}
th {
  width: 40%;
  padding: 6px 12px 6px 0;
  text-align: left;
  font-weight: normal;
  vertical-align: top;
}
td {
  padding: 7px 0;
  color: #b4bccb;
}
.or,
.slash {
  margin: 0 5px;
  color: var(--muted);
  font-size: 12px;
}

/* About */
.hero {
  display: flex;
  align-items: center;
  gap: 20px;
  margin: 4px 0 18px;
  padding: 18px 20px;
  border-radius: 10px;
  background: radial-gradient(circle at 15% 50%, rgba(71, 166, 168, 0.22), transparent 55%), linear-gradient(135deg, #283044, #1d2230);
  border: 1px solid #2c3447;
}
.icon {
  flex: none;
  filter: drop-shadow(0 6px 14px rgba(0, 0, 0, 0.45));
}
.name {
  margin: 0;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: #eef1f6;
}
.version {
  margin: 2px 0 6px;
  color: var(--accent);
  font-weight: 600;
}
.tagline {
  margin: 0;
  color: var(--muted);
}
.details {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 5px 16px;
  margin: 0;
  padding: 12px 14px;
  border: 1px solid #2c3447;
  border-radius: 8px;
  background: var(--bg);
  font-size: 12px;
}
dt {
  color: var(--muted);
}
dd {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}
.actions {
  display: flex;
  gap: 8px;
  margin: 10px 0 18px;
}
.actions button,
.actions .button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
a.button {
  padding: 4px 10px;
  border: 1px solid #3a4257;
  border-radius: 4px;
  background: var(--panel-2);
  color: var(--text);
  text-decoration: none;
}
a.button:hover {
  background: var(--hover);
}
h4 {
  margin: 0 0 6px;
  font-size: 12px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
.credits {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 14px;
  margin: 0 0 16px;
  padding: 0;
  list-style: none;
}
.credits li {
  display: contents;
}
.credits a {
  color: var(--accent);
  text-decoration: none;
  white-space: nowrap;
}
.credits a:hover {
  text-decoration: underline;
}
.credits .muted {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}
.legal {
  margin: 0;
  padding-top: 12px;
  border-top: 1px solid #2a3142;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
}
</style>
