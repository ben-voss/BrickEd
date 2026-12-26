<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { useLibraryStore, type PartInfo } from "../stores/library";
import { useEditorStore } from "../stores/editor";
import { PART_DRAG_TYPE, preparePartDrag, setPartDragImage } from "../dnd";
import { useSetting } from "../settings";
import { categoryTree } from "../partCategories";
import { searchParts } from "../partSearch";
import { openContextMenu } from "../contextMenu";
import PartThumb from "../components/PartThumb.vue";
import CategorySelect, { type CategoryOption } from "../components/CategorySelect.vue";
import PartsViewMenu from "../components/PartsViewMenu.vue";
import PartColourFilter from "../components/PartColourFilter.vue";
import { colorName, cssColor } from "../colors";
import { ArchiveX, ArrowRightLeft, ShieldAlert } from "lucide-vue-next";
import { stableComputed } from "../stable";

/**
 * Part library: pick a category or search
 * all parts by number or description; drag a part onto the viewport, or
 * double-click it to drop one in the middle of the view; click it to see it
 * in the part preview. Parts are shown as
 * a grid of pictures, a list with pictures, or text only; pictures are in the
 * current colour. With Rebrickable's data, the list can be narrowed to the
 * parts made in one colour.
 */
const library = useLibraryStore();
const store = useEditorStore();
onMounted(() => library.load());

const ALL = "All categories";
const category = useSetting("partsCategory");
const search = ref("");
const showUnofficial = ref(false);
const showObsolete = ref(false);
/** Moved and alias parts: they stand for another part (see core/document/substitutes). */
const showSubstitutes = ref(false);
const LIMIT = 400;

const view = useSetting("partsView");

/** Only the parts made in this colour (LDraw code), from Rebrickable's data; null: any colour. */
const colourFilter = ref<number | null>(null);
/** The parts made in it (by lower-case number), or null for no filter (none chosen, or no data to go by). */
const madeIn = computed(() => (colourFilter.value === null ? null : library.partsMadeIn(colourFilter.value)));

/** The categories, with the groups big ones are split into (partCategories.ts). */
const tree = computed(() => categoryTree(library.index));
/** The category dropdown's entries: all, then each category followed by its groups. */
/** Whether the toggles show a part: unofficial, obsolete and substitute parts only when theirs is on. */
function listed(p: PartInfo): boolean {
  if (!showUnofficial.value && p.iU) return false;
  // (Parts Rebrickable doesn't know aren't known to be made in the colour.)
  if (madeIn.value && !madeIn.value.has(library.partKey(p.f))) return false;
  // A moved part is marked obsolete too: the Substitutes toggle is the one for it.
  if (library.substitutes.entries.has(p)) return showSubstitutes.value;
  return showObsolete.value || !(p.iO || p.d.startsWith("~"));
}

/** How many parts the toggles show in each category and group ("Brick", "Brick/Modified"). */
const listedCounts = computed(() => {
  const counts = new Map<string, number>();
  const add = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);
  for (const [c, list] of Object.entries(library.index))
    for (const p of list) {
      if (!listed(p)) continue;
      add(c);
      const g = tree.value.groupOf.get(p);
      if (g) add(`${c}/${g}`);
    }
  return counts;
});

/** The category dropdown's entries: all, then each category followed by its groups; not those the toggles leave empty (but the one chosen). */
const categoryOptions = computed((): CategoryOption[] => {
  const shows = (v: string) => (listedCounts.value.get(v) ?? 0) > 0 || v === category.value;
  return [
    { value: ALL, label: ALL, group: false },
    ...tree.value.tree.flatMap((c) => [
      ...(shows(c.value) ? [{ value: c.value, label: c.name, group: false }] : []),
      ...c.groups.filter((g) => shows(g.value)).map((g) => ({ value: g.value, label: `${c.name} – ${g.name}`, group: true })),
    ]),
  ];
});

const results = computed(() => {
  // "Brick", or one of its groups: "Brick/Modified".
  const slash = category.value.indexOf("/");
  const [name, group] = slash === -1 ? [category.value, null] : [category.value.slice(0, slash), category.value.slice(slash + 1)];
  const lists = category.value === ALL ? Object.values(library.index) : [library.index[name] ?? []];
  const out: PartInfo[] = [];
  for (const list of lists) {
    for (const p of list) {
      if (group && tree.value.groupOf.get(p) !== group) continue;
      if (listed(p)) out.push(p);
    }
  }
  // Any of the search's words, the parts with most of them first (partSearch.ts).
  return searchParts(out, search.value);
});

const fileOf = (p: PartInfo) => (/\.dat$/i.test(p.f) ? p.f : `${p.f}.dat`);

/** Every part by lower-case file name, with its category. */
const byFile = computed(() => {
  const m = new Map<string, { part: PartInfo; category: string }>();
  for (const [c, list] of Object.entries(library.index)) for (const p of list) m.set(fileOf(p).toLowerCase(), { part: p, category: c });
  return m;
});

/** The parts listed: the first LIMIT, and as far as the picked part if it is further down. */
const shown = computed(() => {
  const at = library.picked ? results.value.findIndex((p) => fileOf(p) === library.picked) : -1;
  return results.value.slice(0, Math.max(LIMIT, at + 1));
});

const list = ref<HTMLElement>();

// A new category starts at the top, its search cleared.
watch(category, () => {
  search.value = "";
  if (list.value) list.value.scrollTop = 0;
});

/**
 * Brings the picked part into view: into the list (its category, with the
 * search and filters that hid it cleared), then scrolled to.
 */
async function reveal(file: string) {
  const hit = byFile.value.get(file.toLowerCase());
  if (!hit) return;
  if (!results.value.includes(hit.part)) {
    // Its category, or its group of it when a group was chosen.
    const group = tree.value.groupOf.get(hit.part);
    if (category.value !== ALL) category.value = category.value.includes("/") && group ? `${hit.category}/${group}` : hit.category;
    search.value = "";
    if (madeIn.value && !madeIn.value.has(library.partKey(hit.part.f))) colourFilter.value = null;
    if (hit.part.iU) showUnofficial.value = true;
    if (library.substitutes.entries.has(hit.part)) showSubstitutes.value = true;
    else if (hit.part.iO || hit.part.d.startsWith("~")) showObsolete.value = true;
  }
  await nextTick();
  list.value?.querySelector("li.picked")?.scrollIntoView({ block: "nearest" });
}
watch(
  () => library.picked,
  (f) => f && void reveal(f),
);
onMounted(() => library.picked && void reveal(library.picked));

// Selecting parts in the model that are all one library part (posed or not) picks that part.
watch(
  () => store.selection.join(","),
  () => {
    const refs = store.editor?.selectedRefs() ?? [];
    const files = new Set(refs.map((r) => (store.editor?.libraryPartOf(r.file) ?? r.file).toLowerCase()));
    if (files.size !== 1) return;
    const hit = byFile.value.get([...files][0]);
    if (!hit) return; // a submodel, or a part the index doesn't list
    if (library.picked === fileOf(hit.part)) void reveal(fileOf(hit.part));
    else library.pick(fileOf(hit.part));
  },
);

/** Each part's category (the index lists parts by category). */
const categoryOf = computed(() => {
  const m = new Map<PartInfo, string>();
  for (const [c, list] of Object.entries(library.index)) for (const p of list) m.set(p, c);
  return m;
});

/** How many copies of each part (lower-case file name) the open model has, every copy counted. */
const inModel = stableComputed(() => {
  void store.rev;
  const m = new Map<string, number>();
  for (const e of store.editor?.partsList("model") ?? []) m.set(e.part.toLowerCase(), (m.get(e.part.toLowerCase()) ?? 0) + e.count);
  return m;
});

/**
 * A part's tooltip: its description, file and category, BrickLink's number
 * and how many colours it was made in (from Rebrickable's data, when it knows
 * the part), how many the open model has, and its flags.
 */
function partTip(p: PartInfo): string {
  const file = fileOf(p);
  const key = file.replace(/\.dat$/i, "").toLowerCase();
  const data = library.partData;
  const lines = [library.describe(file) || p.d, `${file} · ${categoryOf.value.get(p) ?? ""}`.replace(/ · $/, "")];
  const colours = data?.partColours[key]?.length;
  const bricklink = data?.bricklinkParts[key] ?? (colours ? key : null);
  if (bricklink) lines.push(`BrickLink: ${bricklink}`);
  if (colours) lines.push(`Made in ${colours} ${colours === 1 ? "colour" : "colours"}`);
  const sets = data?.partSets?.[key];
  if (sets) {
    const [count, first, last] = sets;
    lines.push(`In ${count.toLocaleString("en")} ${count === 1 ? "set" : "sets"}, ${first === last ? first : `${first}–${last}`}`);
  }
  const copies = inModel.value.get(file.toLowerCase());
  if (copies) lines.push(`In this model: ${copies}`);
  const flags = [
    p.iU && "Unofficial",
    (p.iO || p.d.startsWith("~")) && "Obsolete",
    p.iA && "An alias of another part",
    p.iP && "Physical colour (always this colour)",
    p.iT && "Third-party",
  ].filter(Boolean);
  if (flags.length) lines.push(flags.join(" · "));
  return lines.join("\n");
}

const openSettings = () => window.dispatchEvent(new CustomEvent("bricked:settings", { detail: "library" }));

function onDragStart(e: DragEvent, p: PartInfo) {
  // No model open (the Start page): nowhere to drop it.
  if (!store.editor) return e.preventDefault();
  e.dataTransfer!.setData(PART_DRAG_TYPE, fileOf(p));
  e.dataTransfer!.setData("text/plain", fileOf(p));
  e.dataTransfer!.effectAllowed = "copy";
  // The part alone under the pointer, not its row.
  setPartDragImage(e, fileOf(p), store.currentColor, (e.currentTarget as HTMLElement).querySelector("img"));
}

/** Right-click a part: add it, show it in the Part panel, or copy its number. */
function partMenu(p: PartInfo, e: MouseEvent) {
  library.pick(fileOf(p));
  openContextMenu(e, [
    { label: "Add to Model", run: () => addToView(p), disabled: !store.editor },
    { label: "Show in Part Panel", run: () => library.pick(fileOf(p)) },
    "-",
    { label: "Copy Part Number", run: () => void navigator.clipboard?.writeText(p.f.replace(/\.dat$/i, "")) },
  ]);
}

function addToView(p: PartInfo) {
  const canvas = store.editor?.viewer.activeView?.canvas;
  if (!canvas) return;
  const r = canvas.getBoundingClientRect();
  void store.editor!.addPartAt(fileOf(p), store.currentColor, r.left + r.width / 2, r.top + r.height / 2);
}
</script>

<template>
  <div class="panel library">
    <div class="controls">
      <div class="row">
        <CategorySelect v-model="category" :options="categoryOptions" label="Category" />
        <button
          class="toggle"
          :class="{ on: showUnofficial }"
          :aria-pressed="showUnofficial"
          aria-label="Unofficial"
          title="Show unofficial parts"
          @click="showUnofficial = !showUnofficial"
        >
          <ShieldAlert :size="14" />
        </button>
        <button
          class="toggle"
          :class="{ on: showObsolete }"
          :aria-pressed="showObsolete"
          aria-label="Obsolete"
          title="Show obsolete parts"
          @click="showObsolete = !showObsolete"
        >
          <ArchiveX :size="14" />
        </button>
        <button
          class="toggle"
          :class="{ on: showSubstitutes }"
          :aria-pressed="showSubstitutes"
          aria-label="Substitutes"
          title="Show substitute parts: moved (renamed) parts and aliases, which stand for another part"
          @click="showSubstitutes = !showSubstitutes"
        >
          <ArrowRightLeft :size="14" />
        </button>
      </div>
      <div class="row">
        <input
          v-model="search"
          type="search"
          placeholder="Search parts"
          title="Search by part number or name: any of the words, the parts with most of them first"
        />
        <PartColourFilter v-model="colourFilter" />
        <PartsViewMenu v-model="view" />
      </div>
      <p v-if="madeIn" class="filtered">
        Made in <span class="swatch" :style="{ background: cssColor(library.colorOf(colourFilter!)) }" />
        {{ colorName(library.colorOf(colourFilter!), colourFilter!) }}: {{ results.length.toLocaleString("en") }}
        {{ results.length === 1 ? "part" : "parts" }}
        <button class="link" @click="colourFilter = null">Any colour</button>
      </p>
    </div>
    <p v-if="library.error" class="muted">{{ library.error }} <button class="link" @click="openSettings">Settings…</button></p>
    <p v-else-if="!library.loaded" class="muted">Loading the part index…</p>
    <p v-else-if="Object.keys(library.index).length === 0" class="muted">No part-index.json in the library.</p>
    <ul ref="list" class="results" :class="view">
      <li
        v-for="p in shown"
        :key="(p.iU ? 'u:' : '') + p.f"
        :draggable="!!store.editor"
        :title="partTip(p)"
        @pointerdown="store.editor && preparePartDrag(fileOf(p), store.currentColor, library.colors)"
        @dragstart="onDragStart($event, p)"
        :class="{ picked: library.picked === fileOf(p) }"
        @click="library.pick(fileOf(p))"
        @dblclick="addToView(p)"
        @contextmenu="partMenu(p, $event)"
      >
        <PartThumb v-if="view !== 'text'" :file="fileOf(p)" :colour="store.currentColor" />
        <span class="num">{{ p.f }}</span>
        <span v-if="view !== 'grid'" class="desc">{{ p.d }}</span>
      </li>
    </ul>
    <p v-if="results.length > shown.length" class="muted more">{{ results.length - shown.length }} more: refine the search.</p>
  </div>
</template>

<style scoped>
.library {
  display: flex;
  flex-direction: column;
  padding: 0;
}
.controls {
  display: grid;
  gap: 6px;
  padding: 8px;
  border-bottom: 1px solid var(--border);
}
.row {
  display: flex;
  align-items: stretch;
  gap: 4px;
}
.row input {
  flex: 1;
  width: 0; /* shrink to the space left, not the input's natural width */
}
.filtered {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  color: var(--muted);
  font-size: 12px;
}
.filtered .link {
  margin-left: auto;
}
.toggle.on {
  background: var(--accent-dim);
  border-color: var(--accent);
}
.toggle {
  flex: none;
  display: grid;
  place-items: center;
  padding: 2px 5px;
}
.results {
  flex: 1;
  overflow: auto;
  margin: 0;
  padding: 4px 0;
  list-style: none;
}
.results li {
  display: flex;
  gap: 8px;
  padding: 2px 8px;
  cursor: grab;
  white-space: nowrap;
}
.results li:hover {
  background: var(--hover);
}
.results li.picked {
  background: var(--accent-dim);
}
.results.list li {
  align-items: center;
  padding: 2px 6px;
}
.results.list .thumb {
  width: 40px;
  height: 40px;
}
.results.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
  gap: 4px;
  padding: 6px;
  align-content: start;
}
.results.grid li {
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 4px 2px;
  border-radius: 4px;
}
.results.grid .thumb {
  width: 76px;
  height: 76px;
}
.results.grid .num {
  width: 100%;
  text-align: center;
  font-size: 11px;
}
.num {
  flex: none;
  width: 72px;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.desc {
  overflow: hidden;
  text-overflow: ellipsis;
}
.more,
.library > p {
  padding: 0 8px;
}
</style>
