<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, ref } from "vue";
import { House, Plus, X } from "lucide-vue-next";
import DocumentViews from "../components/DocumentViews.vue";
import StartPage from "../components/StartPage.vue";
import StepBar from "../components/StepBar.vue";
import { START_TAB, useEditorStore } from "../stores/editor";
import { cmdKey, openContextMenu, type MenuEntry } from "../contextMenu";

/**
 * The open documents: a tab each, in one or more panes side by side, each
 * pane showing its tab in front's 3D views. Documents behind keep their views
 * (and cameras) as they were. The Start page has a tab of its own while it is
 * open. A tab is dragged along its row to reorder it, onto another pane's
 * row to move it there, or onto the left or right of a pane to show it beside
 * that pane. The edge between two panes is dragged to share out the width.
 *
 * Every document's views stay in one container whatever pane it is in, placed
 * over its pane's part of it, so moving a tab never rebuilds its views.
 */
const store = useEditorStore();
const mod = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";
const bodies = ref<HTMLElement>();
const strips = ref<HTMLElement>();

/** Where each pane starts and how wide it is, as shares of the width. */
const places = computed(() => {
  const m = new Map<string, { left: number; width: number }>();
  let left = 0;
  for (const p of store.paneTabs) {
    m.set(p.id, { left, width: p.size });
    left += p.size;
  }
  return m;
});
const paneOfTab = computed(() => new Map(store.paneTabs.flatMap((p) => p.tabs.map((t) => [t.id, p] as const))));
const split = computed(() => store.paneTabs.length > 1);
const activePane = computed(() => paneOfTab.value.get(store.activeDocId ?? "")?.id ?? store.paneTabs[0]?.id);

/** A tab's body: shown when it is in front of its pane, over the pane's part of the window. */
const shownIn = (tab: string) => {
  const p = paneOfTab.value.get(tab);
  return !!p && p.front === tab;
};
const bodyStyle = (tab: string) => {
  const p = paneOfTab.value.get(tab);
  const at = p && places.value.get(p.id);
  return at ? { left: `${at.left * 100}%`, width: `${at.width * 100}%` } : {};
};

/** Right-click a tab (its pointerdown has brought it to the front): save or close it, or the others, or move it. */
function tabMenu(id: string, e: MouseEvent) {
  store.activateDoc(id);
  const panes = store.paneTabs;
  const at = panes.findIndex((p) => p.tabs.some((t) => t.id === id));
  const here = panes[at];
  const moves: MenuEntry[] = [
    { label: "Split Right", run: () => store.splitTab(id, here.id, "right"), disabled: !store.canSplitTab(id, here.id, "right") },
    ...(at > 0 ? [{ label: "Move to Left Pane", run: () => store.moveTab(id, panes[at - 1].id, panes[at - 1].tabs.length) }] : []),
    ...(at < panes.length - 1
      ? [{ label: "Move to Right Pane", run: () => store.moveTab(id, panes[at + 1].id, panes[at + 1].tabs.length) }]
      : []),
  ];
  if (id === START_TAB) {
    return openContextMenu(e, [
      { label: "Close", run: () => void store.closeDocument(id) },
      "-",
      ...moves,
      "-",
      { label: "New Document", run: () => store.command("new") },
    ]);
  }
  const others = store.tabs.filter((t) => t.id !== id).map((t) => t.id);
  openContextMenu(e, [
    { label: "Save", shortcut: cmdKey("S"), run: () => store.command("save") },
    { label: "Save As…", shortcut: cmdKey("S", true), run: () => store.command("save-as") },
    "-",
    { label: "Close", run: () => void store.closeDocument(id) },
    {
      label: "Close Others",
      run: async () => {
        for (const o of others) if (!(await store.closeDocument(o))) break;
      },
      disabled: others.length === 0,
    },
    "-",
    ...moves,
    "-",
    { label: "New Document", run: () => store.command("new") },
  ]);
}

// ---- Dragging tabs ----

/** Where a dragged tab would go: a place in a pane's row, or a new pane beside one. */
type Drop =
  | { kind: "row"; pane: string; index: number; x: number }
  | { kind: "into"; pane: string }
  | { kind: "split"; pane: string; side: "left" | "right" };
const dragging = ref<string | null>(null);
const drop = ref<Drop | null>(null);

const inside = (r: DOMRect, x: number, y: number) => x >= r.left && x < r.right && y >= r.top && y < r.bottom;

function dropAt(x: number, y: number, tab: string): Drop | null {
  // Over a row of tabs: the place between the tabs nearest the pointer (the row's whole height and a little below).
  for (const row of strips.value?.querySelectorAll<HTMLElement>(".strip") ?? []) {
    const r = row.getBoundingClientRect();
    if (!inside(new DOMRect(r.left, r.top, r.width, r.height + 8), x, y)) continue;
    const els = [...row.querySelectorAll<HTMLElement>(".tab")];
    let index = els.findIndex((t) => {
      const b = t.getBoundingClientRect();
      return x < b.left + b.width / 2;
    });
    if (index < 0) index = els.length;
    const edge = index < els.length ? els[index].getBoundingClientRect().left : (els.at(-1)?.getBoundingClientRect().right ?? r.left);
    const pane = row.dataset.pane!;
    // Where it already is: nowhere to go.
    const own = els.findIndex((t) => t.dataset.tab === tab);
    if (own >= 0 && (index === own || index === own + 1)) return null;
    return { kind: "row", pane, index, x: edge - r.left };
  }
  // Over a pane's views: its outer quarters show the tab beside it, the middle moves the tab into it.
  const b = bodies.value?.getBoundingClientRect();
  if (!b || !inside(b, x, y)) return null;
  const u = (x - b.left) / b.width;
  const pane = store.paneTabs.find((p) => {
    const at = places.value.get(p.id)!;
    return u >= at.left && u < at.left + at.width;
  });
  if (!pane) return null;
  const at = places.value.get(pane.id)!;
  const f = (u - at.left) / at.width;
  const side = f < 0.25 ? "left" : f > 0.75 ? "right" : null;
  if (side && store.canSplitTab(tab, pane.id, side)) return { kind: "split", pane: pane.id, side };
  if (pane.tabs.some((t) => t.id === tab)) return null;
  return { kind: "into", pane: pane.id };
}

/** Where the drop would show, over the views: the half of the pane a split takes, or the whole pane. */
const dropBox = computed(() => {
  const d = drop.value;
  if (!d || d.kind === "row") return null;
  const at = places.value.get(d.pane)!;
  const width = d.kind === "split" ? at.width / 2 : at.width;
  const left = d.kind === "split" && d.side === "right" ? at.left + width : at.left;
  return { left: `${left * 100}%`, width: `${width * 100}%` };
});

function tabDown(id: string, e: PointerEvent) {
  store.activateDoc(id);
  if (e.button !== 0) return;
  const x0 = e.clientX;
  const y0 = e.clientY;
  const move = (ev: PointerEvent) => {
    if (!dragging.value && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
    dragging.value = id;
    drop.value = dropAt(ev.clientX, ev.clientY, id);
  };
  const end = (ev: Event) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    window.removeEventListener("keydown", key, true);
    const d = drop.value;
    dragging.value = null;
    drop.value = null;
    if (ev.type !== "pointerup" || !d) return;
    if (d.kind === "row") store.moveTab(id, d.pane, d.index);
    else if (d.kind === "into") store.moveTab(id, d.pane, Infinity);
    else store.splitTab(id, d.pane, d.side);
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.stopPropagation();
    drop.value = null;
    end(ev);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
  window.addEventListener("keydown", key, true);
}

// ---- The edges between panes ----

const resizing = ref(false);
function edgeDown(left: string, e: PointerEvent) {
  if (e.button !== 0) return;
  e.preventDefault();
  const width = bodies.value!.getBoundingClientRect().width;
  let last = e.clientX;
  resizing.value = true;
  const move = (ev: PointerEvent) => {
    store.resizePanes(left, (ev.clientX - last) / width);
    last = ev.clientX;
  };
  const end = () => {
    resizing.value = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

/** A click or press in a pane's views makes its document the window's (a drag of parts onto it too). */
function bodyDown(tab: string) {
  store.activateDoc(tab);
}
</script>

<template>
  <div class="documents" :class="{ moving: !!dragging, resizing }">
    <div ref="strips" class="strips">
      <div
        v-for="(p, n) in store.paneTabs"
        :key="p.id"
        class="strip"
        :class="{ active: split && p.id === activePane }"
        :style="{ flex: `${p.size} 1 0` }"
        :data-pane="p.id"
        role="tablist"
        :aria-label="n === 0 ? 'Documents' : `Documents, pane ${n + 1}`"
      >
        <div
          v-for="t in p.tabs"
          :key="t.id"
          class="tab"
          role="tab"
          :data-tab="t.id"
          :aria-selected="t.id === p.front"
          :class="{ on: t.id === p.front, start: t.start, dragged: t.id === dragging }"
          :title="t.path ?? t.name"
          @pointerdown="tabDown(t.id, $event)"
          @auxclick.prevent="$event.button === 1 && store.closeDocument(t.id)"
          @contextmenu="tabMenu(t.id, $event)"
        >
          <House v-if="t.start" class="icon" :size="13" aria-hidden="true" />
          <span class="name">{{ t.name }}</span>
          <span v-if="t.dirty" class="dot" title="Unsaved changes">●</span>
          <button
            class="close"
            :aria-label="`Close ${t.name}`"
            :title="`Close (${mod}W)`"
            @pointerdown.stop
            @click="store.closeDocument(t.id)"
          >
            <X :size="13" />
          </button>
        </div>
        <button v-if="p.id === activePane" class="new" aria-label="New document" :title="`New document`" @click="store.command('new')">
          <Plus :size="15" />
        </button>
        <span v-if="drop?.kind === 'row' && drop.pane === p.id" class="insert" :style="{ left: `${drop.x}px` }" />
      </div>
    </div>
    <div ref="bodies" class="bodies">
      <div
        v-if="store.startOpen"
        v-show="shownIn(START_TAB)"
        class="body"
        :class="{ beside: (places.get(paneOfTab.get(START_TAB)?.id ?? '')?.left ?? 0) > 0 }"
        :style="bodyStyle(START_TAB)"
        @pointerdown.capture="bodyDown(START_TAB)"
      >
        <StartPage />
      </div>
      <div
        v-for="d in store.docs"
        v-show="shownIn(d.id)"
        :key="d.id"
        class="body"
        :class="{ beside: (places.get(paneOfTab.get(d.id)?.id ?? '')?.left ?? 0) > 0 }"
        :style="bodyStyle(d.id)"
        :data-doc="d.id"
        @pointerdown.capture="bodyDown(d.id)"
        @dragenter="bodyDown(d.id)"
      >
        <DocumentViews :doc="d" />
      </div>
      <template v-for="(p, n) in store.paneTabs" :key="p.id">
        <div
          v-if="n < store.paneTabs.length - 1"
          class="edge"
          role="separator"
          aria-orientation="vertical"
          :aria-label="`Between panes ${n + 1} and ${n + 2}`"
          :style="{ left: `${(places.get(p.id)!.left + p.size) * 100}%` }"
          @pointerdown="edgeDown(p.id, $event)"
        />
      </template>
      <div v-if="dropBox" class="drop" :style="dropBox" />
    </div>
    <StepBar v-if="store.activeDoc" />
  </div>
</template>

<style scoped>
.documents {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.strips {
  display: flex;
  flex: none;
  height: 26px;
  background: rgb(34, 48, 60);
}
.strip {
  position: relative;
  display: flex;
  align-items: stretch;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.strip + .strip {
  border-left: 1px solid var(--border);
}
/* With panes side by side, the active one's tab in front is marked. */
.strip.active .tab.on {
  box-shadow: inset 0 2px 0 var(--accent);
}
.insert {
  position: absolute;
  top: 3px;
  bottom: 3px;
  width: 2px;
  margin-left: -1px;
  background: var(--accent);
  pointer-events: none;
}
.tab {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 220px;
  padding: 0 4px 0 12px;
  border-right: 1px solid var(--border);
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
  cursor: default;
  user-select: none;
}
.tab.on {
  background: var(--panel);
  color: var(--text);
}
.tab.dragged {
  opacity: 0.5;
}
.moving,
.moving * {
  cursor: grabbing !important;
}
.resizing,
.resizing * {
  cursor: col-resize !important;
}
.name {
  overflow: hidden;
  text-overflow: ellipsis;
}
.dot {
  font-size: 9px;
}
.icon {
  flex: none;
  color: var(--accent);
}
.close,
.new {
  display: grid;
  place-items: center;
  border: none;
  background: none;
  color: inherit;
}
.close {
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 4px;
  opacity: 0;
}
.tab:hover .close,
.tab.on .close,
.close:focus-visible {
  opacity: 1;
}
.close:hover {
  background: rgba(255, 255, 255, 0.1);
}
.new {
  width: 26px;
  color: var(--muted);
}
.new:hover {
  color: var(--text);
}
.bodies {
  position: relative;
  flex: 1;
  min-height: 0;
}
.body {
  position: absolute;
  top: 0;
  bottom: 0;
}
.body.beside {
  border-left: 1px solid var(--border);
}
.edge {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 7px;
  margin-left: -3px;
  z-index: 6;
  cursor: col-resize;
}
.edge:hover {
  background: linear-gradient(to right, transparent 3px, var(--accent) 3px, var(--accent) 4px, transparent 4px);
}
.drop {
  position: absolute;
  top: 0;
  bottom: 0;
  border: 2px solid var(--accent);
  border-radius: 4px;
  background: rgba(80, 160, 255, 0.22);
  pointer-events: none;
  z-index: 7;
  transition:
    left 0.08s,
    width 0.08s;
}
</style>
