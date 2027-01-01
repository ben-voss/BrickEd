<!--
  Copyright (c) 2021-2026 Ben Voß
  Licensed under the MIT License. See LICENCE in the project root.
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { DockviewVue, themeDark, type DockviewApi, type DockviewReadyEvent } from "dockview-vue";
import TitleBar from "./components/TitleBar.vue";
import Toolbar from "./components/Toolbar.vue";
import SettingsDialog, { type SettingsTab } from "./components/SettingsDialog.vue";
import HelpDialog, { type HelpTab } from "./components/HelpDialog.vue";
import ExportImageDialog from "./components/ExportImageDialog.vue";
import ExportInstructionsDialog from "./components/ExportInstructionsDialog.vue";
import SubstitutesDialog from "./components/SubstitutesDialog.vue";
import CalibrationDialog from "./components/CalibrationDialog.vue";
import LibrarySetupDialog from "./components/LibrarySetupDialog.vue";
import ContextMenu from "./components/ContextMenu.vue";
import DocumentsPanel from "./panels/DocumentsPanel.vue";
import ModelTreePanel from "./panels/ModelTreePanel.vue";
import PartLibraryPanel from "./panels/PartLibraryPanel.vue";
import ColoursPanel from "./panels/ColoursPanel.vue";
import PartPreviewPanel from "./panels/PartPreviewPanel.vue";
import RenderPanel from "./panels/RenderPanel.vue";
import InfoPanel from "./panels/InfoPanel.vue";
import PropertiesPanel from "./panels/PropertiesPanel.vue";
import PartsListPanel from "./panels/PartsListPanel.vue";
import { useEditorStore } from "./stores/editor";
import { useViewStore } from "./stores/view";
import { useLibraryStore } from "./stores/library";
import { useCalibrationStore } from "./stores/calibration";
import { host, readExample, rebrickableStatus } from "./host";
import type { MenuCommand } from "@shared/ipc";
import { buildWindow, loadWindow, openPanels, saveWindow, togglePanel } from "./layouts";
import type { ToolPanelId } from "@shared/panels";

const store = useEditorStore();
useViewStore(); // applies render settings once the viewport exists

let api: DockviewApi | null = null;

function onReady(e: DockviewReadyEvent) {
  api = e.api;
  loadWindow(e.api);
  e.api.onDidLayoutChange(() => saveWindow(e.api));
  // View > Panels ticks the open ones.
  const track = () => (store.openPanels = openPanels(e.api));
  e.api.onDidAddPanel(track);
  e.api.onDidRemovePanel(track);
  track();
}

const settingsOpen = ref(false);
const helpOpen = ref(false);
const helpTab = ref<HelpTab>("start");
/** Opens Help (the Help menu, F1); detail names the tab. */
function openHelp(e: Event) {
  helpTab.value = (e as CustomEvent<HelpTab | undefined>).detail ?? "start";
  helpOpen.value = true;
}
const exportInstructionsOpen = ref(false);
const openExportInstructions = () => {
  if (store.editor) exportInstructionsOpen.value = true;
};
const exportImageOpen = ref(false);
const openExportImage = () => {
  if (store.editor) exportImageOpen.value = true;
};
/** Setting up the library: the first time (when there is none), the Parts panel, or Settings. */
const setupOpen = ref(false);
const openSetup = () => {
  settingsOpen.value = false;
  setupOpen.value = true;
};
/** Set to put setting up Rebrickable's data off: it isn't offered by itself again (Settings still has it). */
const REBRICKABLE_LATER = "bricked.setup.rebrickableLater";
function closeSetup() {
  setupOpen.value = false;
  const library = useLibraryStore();
  if (library.rebrickable?.state === "none") localStorage.setItem(REBRICKABLE_LATER, "1");
  // Set up now: the first-time offer of render settings follows.
  if (library.status?.path) offerCalibration();
}
const settingsTab = ref<SettingsTab>("library");
/** Opens Settings (menu, toolbar, or the parts panel when there is no library); detail names the tab. */
function openSettings(e: Event) {
  const tab = (e as CustomEvent<SettingsTab | undefined>).detail;
  if (tab) settingsTab.value = tab;
  settingsOpen.value = true;
}

/**
 * Menu shortcuts in the browser (Electron's menu has them as accelerators).
 * ⌘N can't be had: the browser keeps it for a new window.
 */
const WEB_SHORTCUTS: Record<string, MenuCommand> = {
  ",": "settings",
  o: "open",
  s: "save",
  "shift+s": "save-as",
  z: "undo",
  "shift+z": "redo",
  y: "redo",
  a: "select-all",
  "shift+a": "select-none",
  i: "select-invert",
  g: "submodel-from-selection",
  "shift+g": "submodel-inline",
  "shift+e": "export-image",
};
function onKey(e: KeyboardEvent) {
  // F1: Help (Electron's menu has it as an accelerator).
  if (e.key === "F1" && host.kind === "web" && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    return store.command("help");
  }
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
  const combo = (e.shiftKey ? "shift+" : "") + e.key.toLowerCase();
  // Electron's menu has the rest as accelerators; ⌘Y / Ctrl+Y (Redo) is a second key for one item, which a menu can't give.
  const c = host.kind === "web" ? WEB_SHORTCUTS[combo] : combo === "y" ? "redo" : undefined;
  // With Select All greyed out (all selected already, or nothing to select), the menu lets ⌘A
  // through to the page, which would select the panels' text.
  if (!c && combo === "a" && store.menuState["select-all"]?.enabled === false) return e.preventDefault();
  if (!c) return;
  e.preventDefault();
  store.command(c); // undo, redo and select-all leave text fields to themselves
}

/**
 * Alt+← and Alt+→ are the browser's Back and Forward on Windows and Linux,
 * which would leave the page (and the open documents). Here they step through
 * the selection by an LDU (in a view), so the browser never gets them, wherever the
 * focus is: they mean nothing in a text field there. On a Mac, ⌥← and ⌥→ move
 * by words in text and aren't Back, so they are left alone.
 */
const mac = navigator.platform.startsWith("Mac");
function onNavKey(e: KeyboardEvent) {
  if (host.kind !== "web" || mac || !e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") e.preventDefault();
}

/**
 * On Windows and Linux, releasing Alt on its own opens the window's menu bar
 * (Electron's, and Firefox's). That is right when Alt is pressed alone, but
 * not after Alt+H, Alt+←/→ or a Shift+Alt-drag here: Electron only sees the
 * Alt key (the page takes the rest), so it would take the release for a lone
 * Alt. When anything else happened while Alt was down, the release is the
 * page's, and the menu bar stays as it was.
 */
let altUsed = false;
function onAltKey(e: KeyboardEvent) {
  if (mac) return;
  if (e.type === "keydown") {
    if (e.key === "Alt") {
      if (!e.repeat) altUsed = false;
    } else if (e.altKey) altUsed = true;
  } else if (e.key === "Alt" && altUsed) {
    e.preventDefault();
    altUsed = false;
  }
}
/** A press or the wheel with Alt held uses it too (a box select, a zoom). */
function onAltPointer(e: PointerEvent | WheelEvent) {
  if (e.altKey) altUsed = true;
}

/**
 * A mouse's back and forward buttons (3 and 4) would leave the page too, in
 * any browser: browsers act on the button's release unless the page stops
 * it, and some on the press, so every event of the click is stopped, and
 * kept from the page.
 */
const MOUSE_NAV_EVENTS = ["pointerdown", "pointerup", "mousedown", "mouseup", "auxclick"] as const;
function onNavButton(e: MouseEvent) {
  if (host.kind !== "web" || (e.button !== 3 && e.button !== 4)) return;
  e.preventDefault();
  e.stopPropagation(); // nothing in the page acts on them either (the views' orbit controls would start on the press)
}

/**
 * A right-click in a text field is the field's: the browser's menu (or, in
 * Electron, the main process's), with Cut, Copy and Paste. The panels' own
 * menus never see it, whatever holds the field.
 */
function onTextContextMenu(e: MouseEvent) {
  const t = e.target;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable))
    e.stopPropagation();
}

/**
 * The first time BrickEd is used (with a library: the test scene needs its parts), it offers
 * to choose render settings for the computer; after that, only the Render panel's button does.
 * Not under test automation, unless asked for (?calibrate=offer).
 */
function offerCalibration() {
  const calib = useCalibrationStore();
  const asked = new URLSearchParams(location.search).get("calibrate") === "offer";
  if (!calib.record.asked && (asked || !navigator.webdriver)) calib.offer();
}

/** Reset Layout: the window's panels as they start (the store resets the document's views). */
function resetLayout() {
  if (api) buildWindow(api);
}

/** View > Panels: a panel closed from its tab comes back (or an open one closes). */
function onTogglePanel(e: Event) {
  if (api) togglePanel(api, (e as CustomEvent<ToolPanelId>).detail);
}

onMounted(async () => {
  window.addEventListener("bricked:reset-layout", resetLayout);
  window.addEventListener("bricked:toggle-panel", onTogglePanel);
  window.addEventListener("bricked:settings", openSettings);
  window.addEventListener("bricked:library-setup", openSetup);
  window.addEventListener("bricked:help", openHelp);
  window.addEventListener("bricked:export-image", openExportImage);
  window.addEventListener("bricked:export-instructions", openExportInstructions);
  window.addEventListener("keydown", onKey);
  window.addEventListener("contextmenu", onTextContextMenu, true);
  window.addEventListener("keydown", onNavKey, true);
  window.addEventListener("keydown", onAltKey, true);
  window.addEventListener("keyup", onAltKey, true);
  window.addEventListener("pointerdown", onAltPointer, true);
  window.addEventListener("wheel", onAltPointer, { capture: true, passive: true });
  for (const t of MOUSE_NAV_EVENTS) window.addEventListener(t, onNavButton, true);
  // No usable library (the first time BrickEd is used), or no Rebrickable data (unless put off): set them up.
  const library = useLibraryStore();
  void library.load().then(async () => {
    // Asking starts the day's check for newer files (unless turned off): the Start page says if there are.
    void library.loadUpdates();
    if (library.status && !library.status.path) return openSetup();
    const rb = await rebrickableStatus().catch(() => null);
    if (rb?.state === "none" && !localStorage.getItem(REBRICKABLE_LATER)) return openSetup();
    offerCalibration();
  });
  // Start with an example (?model=part-of-its-name, handy for tests), else the Start page.
  // (A file opened from the system as the app starts takes the Start page's place.)
  const wanted = new URLSearchParams(location.search).get("model")?.toLowerCase();
  if (!wanted) return store.showStart();
  await library.load();
  const entry = library.examples.find((m) => m.label.toLowerCase().includes(wanted));
  if (entry) return store.openFile(await readExample(entry));
  store.showStart();
});
onBeforeUnmount(() => {
  window.removeEventListener("bricked:reset-layout", resetLayout);
  window.removeEventListener("bricked:toggle-panel", onTogglePanel);
  window.removeEventListener("bricked:settings", openSettings);
  window.removeEventListener("bricked:library-setup", openSetup);
  window.removeEventListener("bricked:help", openHelp);
  window.removeEventListener("bricked:export-image", openExportImage);
  window.removeEventListener("bricked:export-instructions", openExportInstructions);
  window.removeEventListener("keydown", onKey);
  window.removeEventListener("contextmenu", onTextContextMenu, true);
  window.removeEventListener("keydown", onNavKey, true);
  window.removeEventListener("keydown", onAltKey, true);
  window.removeEventListener("keyup", onAltKey, true);
  window.removeEventListener("pointerdown", onAltPointer, true);
  window.removeEventListener("wheel", onAltPointer, true);
  for (const t of MOUSE_NAV_EVENTS) window.removeEventListener(t, onNavButton, true);
});
</script>

<template>
  <div class="app">
    <TitleBar v-if="host.ownTitleBar" />
    <Toolbar />
    <SettingsDialog v-model:tab="settingsTab" :open="settingsOpen" @close="settingsOpen = false" />
    <HelpDialog v-model:tab="helpTab" :open="helpOpen" @close="helpOpen = false" />
    <ExportImageDialog :open="exportImageOpen" @close="exportImageOpen = false" />
    <ExportInstructionsDialog :open="exportInstructionsOpen" @close="exportInstructionsOpen = false" />
    <SubstitutesDialog />
    <CalibrationDialog />
    <LibrarySetupDialog :open="setupOpen" @close="closeSetup" />
    <ContextMenu />
    <div class="dock">
      <DockviewVue style="height: 100%" :theme="themeDark" @ready="onReady">
        <template #panel-documents><DocumentsPanel /></template>
        <template #panel-library><PartLibraryPanel /></template>
        <template #panel-colours><ColoursPanel /></template>
        <template #panel-preview><PartPreviewPanel /></template>
        <template #panel-tree><ModelTreePanel /></template>
        <template #panel-properties><PropertiesPanel /></template>
        <template #panel-info><InfoPanel /></template>
        <template #panel-render><RenderPanel /></template>
        <template #panel-partslist><PartsListPanel /></template>
      </DockviewVue>
    </div>
  </div>
</template>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.dock {
  position: relative;
  flex: 1;
  min-height: 0;
}
.dock :deep(.dv-dockview) {
  --dv-background-color: var(--bg);
  --dv-group-view-background-color: var(--panel);
  --dv-tabs-and-actions-container-background-color: rgb(34, 48, 60);
  /* Panel tabs: 26px, as the document tabs (not dockview's 35px). */
  --dv-tabs-and-actions-container-height: 26px;
  --dv-activegroup-visiblepanel-tab-background-color: var(--panel);
  --dv-inactivegroup-visiblepanel-tab-background-color: var(--panel);
  --dv-separator-border: var(--border);
  --dv-paneview-header-border-color: var(--border);
  --dv-active-sash-color: var(--accent);
}
</style>
