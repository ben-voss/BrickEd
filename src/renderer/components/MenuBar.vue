<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { Check, ChevronRight } from "lucide-vue-next";
import type { MenuCommand } from "@shared/ipc";
import { groupExamples } from "@shared/examples";
import { TOOL_PANELS, panelCommand } from "@shared/panels";
import { readExample, type ModelEntry } from "../host";
import { useEditorStore } from "../stores/editor";
import { useLibraryStore } from "../stores/library";

/**
 * File, Edit and View menus for the browser, where there is no native menu
 * bar. They match Electron's (src/main/menu.ts).
 */
interface Item {
  label: string;
  shortcut?: string;
  run?: () => void;
  disabled?: boolean;
  checked?: boolean;
  submenu?: Entry[];
}
type Entry = Item | "-";

const store = useEditorStore();
const library = useLibraryStore();
const cmd = (c: MenuCommand) => () => store.command(c);
const mac = navigator.platform.startsWith("Mac");
/** "⇧⌘S" on a Mac, "Ctrl+Shift+S" elsewhere. */
const key = (k: string, shift = false) => (mac ? `${shift ? "⇧" : ""}⌘${k}` : `Ctrl+${shift ? "Shift+" : ""}${k}`);

async function openExample(entry: ModelEntry) {
  await store.openFile(await readExample(entry));
}

const examples = computed<Entry[]>(() => {
  const groups = groupExamples(library.examples);
  const items = (g: (typeof groups)[number]): Item[] =>
    g.items.map(({ entry, name }) => ({ label: name, run: () => void openExample(entry) }));
  return groups.length === 1 ? items(groups[0]) : groups.map((g) => ({ label: g.name, submenu: items(g) }));
});

const menus = computed<{ label: string; items: Entry[] }[]>(() => {
  const state = store.menuState;
  /** A command's item: run it, enabled and checked as the store says (see menuState). */
  const c = (label: string, command: MenuCommand, shortcut?: string): Item => ({
    label,
    shortcut,
    run: cmd(command),
    disabled: state[command] ? !state[command].enabled : false,
    checked: state[command]?.checked,
  });
  return [
    {
      label: "File",
      items: [
        c("New", "new"),
        c("Open…", "open", key("O")),
        { label: "Open Example", submenu: examples.value, disabled: examples.value.length === 0 },
        "-",
        c("Close", "close"),
        c("Save", "save", key("S")),
        c("Save As…", "save-as", key("S", true)),
        "-",
        c("Export Image…", "export-image", key("E", true)),
        c("Export 3D Model as glTF (.glb)…", "export-gltf"),
        c("Export 3D Model as OBJ…", "export-obj"),
        c("Export Parts List as CSV…", "export-parts-csv"),
        c("Export BrickLink Wanted List…", "export-bricklink"),
        c("Export Studio Model (.io)…", "export-studio"),
        c("Export Instructions…", "export-instructions"),
        "-",
        c("Settings…", "settings", key(",")),
      ],
    },
    {
      label: "Edit",
      items: [
        c(store.undoLabel ? `Undo ${store.undoLabel}` : "Undo", "undo", key("Z")),
        c(store.redoLabel ? `Redo ${store.redoLabel}` : "Redo", "redo", key("Z", true)),
        "-",
        c("Cut", "cut", key("X")),
        c("Copy", "copy", key("C")),
        c("Paste", "paste", key("V")),
        c("Delete", "delete", "Del"),
        "-",
        c("Select All", "select-all", key("A")),
        c("Select None", "select-none", key("A", true)),
        c("Invert Selection", "select-invert", key("I")),
        c("Select Connected", "select-connected", "C"),
        "-",
        c("Select Same Colour", "select-same-colour"),
        c("Select Same Part", "select-same-part"),
        c("Select Same Part and Colour", "select-same-both"),
        "-",
        c("Pick Pivot Point", "pick-pivot", "P"),
        c("Clear Pivot Point", "clear-pivot", "⌥P"),
      ],
    },
    {
      label: "Model",
      items: [
        c("New Submodel", "submodel-new"),
        c("Move Selection to New Submodel", "submodel-from-selection", key("G")),
        c("Inline Submodel", "submodel-inline", key("G", true)),
        "-",
        c("Replace with Fewer Parts…", "replace-parts"),
        c("Replace Substitute Parts…", "replace-substitutes"),
        c("Straighten Rotations", "straighten-rotations"),
      ],
    },
    {
      label: "View",
      items: [
        c("Frame Selection", "frame-selection", "F"),
        c("Frame Model", "frame", "⇧F"),
        c("Orthographic", "toggle-orthographic", "O"),
        "-",
        c("Hide Selected", "hide-selected", "H"),
        c("Hide Others", "hide-others", "⇧H"),
        c("Show All", "show-all", "⌥H"),
        "-",
        c("Single View", "layout-single"),
        c("Top and Side Views", "layout-top-side"),
        c("Add 3D View", "add-view"),
        { label: "Panels", submenu: TOOL_PANELS.map((p) => c(p.title, panelCommand(p.id))) },
        c("Reset Layout", "reset-layout"),
      ],
    },
    {
      label: "Steps",
      items: [
        c("Show All Steps", "steps-all"),
        c("First Step", "step-first"),
        c("Previous Step", "step-previous", "["),
        c("Next Step", "step-next", "]"),
        c("Last Step", "step-last"),
        "-",
        c("Insert Step After", "step-insert-after"),
        c("Insert Step Before", "step-insert-before"),
        c("Remove Step", "step-remove"),
        "-",
        c("Move Selection to This Step", "step-move-here"),
        c("Move Selection to Previous Step", "step-move-previous"),
        c("Move Selection to Next Step", "step-move-next"),
        "-",
        c("Fade Earlier Steps", "step-fade"),
        c("Number Submodel Steps 1.1, 1.2…", "step-numbering"),
      ],
    },
    {
      label: "Help",
      items: [
        c("BrickEd Help", "help", "F1"),
        c("Keyboard and Mouse", "help-keys"),
        c("Start Page", "start-page"),
        "-",
        { label: "LDraw.org", run: () => void window.open("https://www.ldraw.org/", "_blank", "noopener") },
        "-",
        c("About BrickEd", "about"),
      ],
    },
  ];
});

/** The open menu's index, or null. Once one is open, hovering another title opens that one. */
const open = ref<number | null>(null);
const root = ref<HTMLElement>();

function choose(item: Item) {
  if (item.disabled || item.submenu || !item.run) return;
  open.value = null;
  item.run();
}

const onDocDown = (e: PointerEvent) => {
  if (open.value !== null && !root.value?.contains(e.target as Node)) open.value = null;
};
const onKey = (e: KeyboardEvent) => {
  if (e.key === "Escape" && open.value !== null) {
    open.value = null;
    e.stopPropagation();
  }
};
onMounted(() => {
  window.addEventListener("pointerdown", onDocDown, true);
  window.addEventListener("keydown", onKey, true);
});
onBeforeUnmount(() => {
  window.removeEventListener("pointerdown", onDocDown, true);
  window.removeEventListener("keydown", onKey, true);
});
</script>

<template>
  <nav ref="root" class="menubar" role="menubar">
    <div v-for="(m, i) in menus" :key="m.label" class="top" :class="{ open: open === i }">
      <button
        class="title"
        role="menuitem"
        aria-haspopup="menu"
        :aria-expanded="open === i"
        @click="open = open === i ? null : i"
        @pointerenter="open !== null && (open = i)"
      >
        {{ m.label }}
      </button>
      <ul v-if="open === i" class="menu" role="menu" :aria-label="m.label">
        <template v-for="(entry, k) in m.items" :key="k">
          <li v-if="entry === '-'" class="separator" role="separator" />
          <li
            v-else
            class="item"
            :class="{ disabled: entry.disabled, sub: entry.submenu }"
            role="menuitem"
            :aria-disabled="entry.disabled || undefined"
            :aria-haspopup="entry.submenu ? 'menu' : undefined"
            @click="choose(entry)"
          >
            <span class="check"><Check v-if="entry.checked" :size="13" /></span>
            <span class="label">{{ entry.label }}</span>
            <span v-if="entry.shortcut" class="shortcut">{{ entry.shortcut }}</span>
            <ChevronRight v-if="entry.submenu" :size="13" class="chevron" />
            <!-- Submenus (Open Example, and its folders) open on hover. -->
            <ul v-if="entry.submenu && !entry.disabled" class="menu flyout" role="menu" :aria-label="entry.label">
              <template v-for="(s, j) in entry.submenu" :key="j">
                <li v-if="s === '-'" class="separator" role="separator" />
                <li v-else class="item" :class="{ sub: s.submenu }" role="menuitem" @click.stop="choose(s)">
                  <span class="check"><Check v-if="s.checked" :size="13" /></span>
                  <span class="label">{{ s.label }}</span>
                  <ChevronRight v-if="s.submenu" :size="13" class="chevron" />
                  <ul v-if="s.submenu" class="menu flyout scroll" role="menu" :aria-label="s.label">
                    <li v-for="(t, n) in s.submenu" :key="n" class="item" role="menuitem" @click.stop="t !== '-' && choose(t)">
                      <span class="check" />
                      <span class="label">{{ t === "-" ? "" : t.label }}</span>
                    </li>
                  </ul>
                </li>
              </template>
            </ul>
          </li>
        </template>
      </ul>
    </div>
  </nav>
</template>

<style scoped>
.menubar {
  display: flex;
  align-items: center;
  height: 100%;
}
.top {
  position: relative;
}
.title {
  border: none;
  background: none;
  padding: 4px 9px;
}
.top.open .title {
  background: var(--hover);
}
.menu {
  position: absolute;
  z-index: 100;
  top: 100%;
  left: 0;
  min-width: 220px;
  margin: 2px 0 0;
  padding: 4px;
  list-style: none;
  background: var(--panel-2);
  border: 1px solid var(--border);
  border-radius: 6px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
}
.item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px 4px 4px;
  border-radius: 4px;
  white-space: nowrap;
  cursor: default;
}
.item:hover:not(.disabled) {
  background: var(--accent-dim);
}
.item.disabled {
  opacity: 0.45;
}
.check {
  display: inline-flex;
  width: 14px;
}
.label {
  flex: 1;
}
.shortcut {
  margin-left: 24px;
  color: var(--muted);
}
.chevron {
  margin-left: 16px;
  color: var(--muted);
}
.separator {
  height: 1px;
  margin: 4px 6px;
  background: var(--border);
}
.flyout {
  display: none;
  top: -5px;
  /* Overlapping the parent a little, so the pointer never crosses a gap on the way in. */
  left: calc(100% - 4px);
  margin: 0;
}
.item.sub:hover > .flyout {
  display: block;
}
.flyout.scroll {
  max-height: 70vh;
  overflow-y: auto;
}
</style>
