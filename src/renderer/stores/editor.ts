// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { defineStore } from "pinia";
import { computed, markRaw, reactive, ref, shallowRef, watch } from "vue";
import type { GridviewApi, SerializedGridviewComponent } from "dockview-vue";
import type { MenuCommand, MenuState, OpenedFile } from "@shared/ipc";
import { mainFile, refsOf } from "@core/document/Document";
import {
  Editor,
  GRID_PRESETS,
  gridPreset,
  type GridSettings,
  type GridSize,
  type PartsListScope,
  type PivotMode,
  type ReplacementOption,
} from "../editor/Editor";
import { brickLinkNumbers, brickLinkXml, partsListCsv } from "@core/document/partsList";
import { NAME_TOKEN } from "@shared/exportName";
import { TOOL_PANELS, panelCommand, panelOf, type ToolPanelId } from "@shared/panels";
import { useLibraryStore } from "./library";
import { colorName } from "../colors";
import { host, libraryHas, libraryTexts } from "../host";
import { countByKind, findSubstitutes, substituteUses, type Substitute, type SubstituteUse } from "@core/document/substitutes";
import { loadSetting, saveSetting } from "../settings";
import type { InstructionOptions, Instructions } from "../instructions";
import type { ViewStart } from "@render/ModelView";
import { fingerprint, treeKey } from "@core/document/viewState";
import { viewStateKey, type ViewState } from "@shared/viewState";
import type { RecentFile } from "@shared/recent";
import {
  addView,
  buildViews,
  forgetViews,
  lastPreset,
  loadViews,
  moveView,
  rememberPreset,
  savedViews,
  saveViews,
  type LayoutPreset,
  type ViewDrop,
} from "../layouts";
import { stableComputed } from "../stable";
import * as panes from "../docPanes";

/** One open document: its tab in the Documents panel, its Editor, and how its views are arranged. */
export interface DocTab {
  readonly id: string;
  readonly editor: Editor;
  /** The layout preset its views follow. */
  preset: LayoutPreset;
  /** Its arrangement of each preset used (kept when it switches to another preset). */
  layouts: Partial<Record<LayoutPreset, SerializedGridviewComponent>>;
  /** Loading progress, or null. */
  progress: string | null;
  /** Its Model Tree's folding and scroll (row keys in ids). */
  tree: DocTree;
  /** The file as it is on disk: its view-state key and fingerprint (null until opened from, or saved to, a file). */
  disk: { key: string; hash: string } | null;
  /** Its key in the recent files (null until opened from, or saved to, a file): its picture goes there. */
  recent: string | null;
}

/** A document's Model Tree, kept with the document (see ModelTreePanel). */
export interface DocTree {
  /** Submodel rows opened (row keys). */
  expanded: Set<string>;
  /** Steps fold unless opened (else open unless folded); `toggled` lists the step headers (row keys) that went the other way. */
  foldByDefault: boolean;
  toggled: Set<string>;
  scrollTop: number;
  /** Counts restores, so the panel knows to scroll to scrollTop. */
  restored: number;
}

const newTree = (): DocTree => ({ expanded: new Set(), foldByDefault: true, toggled: new Set(), scrollTop: 0, restored: 0 });

let nextDoc = 1;

/** The Start page's tab id (it is no document: see the store's startOpen). */
export const START_TAB = "start";

/** The recent files' pictures: from the main 3D view, at twice the size the Start page shows them. */
const MAIN_VIEW = "viewport";

/** RGBA pixels, rows from the top, as a PNG. */
async function encodePng(data: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("The image couldn't be encoded.");
  ctx.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
}
const THUMBNAIL_WIDTH = 192;
const THUMBNAIL_HEIGHT = 144;
/** How long after a document opens its picture is taken (its views have been laid out by then). */
const THUMBNAIL_DELAY = 400;

/** The commands that act on a document: greyed out while the Start page is in front. */
const DOCUMENT_COMMANDS: MenuCommand[] = [
  "save",
  "save-as",
  "undo",
  "redo",
  "cut",
  "copy",
  "paste",
  "delete",
  "select-all",
  "select-none",
  "select-invert",
  "select-same-colour",
  "select-same-part",
  "select-same-both",
  "select-connected",
  "hide-selected",
  "hide-others",
  "show-all",
  "frame",
  "frame-selection",
  "toggle-orthographic",
  "export-image",
  "export-gltf",
  "export-obj",
  "export-studio",
  "export-parts-csv",
  "export-bricklink",
  "export-instructions",
  "submodel-new",
  "submodel-from-selection",
  "submodel-inline",
  "replace-substitutes",
  "straighten-rotations",
  "replace-parts",
  "steps-all",
  "step-first",
  "step-previous",
  "step-next",
  "step-last",
  "step-insert-after",
  "step-insert-before",
  "step-remove",
  "step-move-here",
  "step-move-previous",
  "step-move-next",
  "pick-pivot",
  "clear-pivot",
  "layout-single",
  "layout-top-side",
  "add-view",
];

/**
 * The window's open documents, for the UI. Each has its own Editor (document,
 * undo history, selection, views); they share the window's renderer. The
 * active document's Editor is `editor`: the toolbar, menus and panels act on
 * it. The store mirrors what panels show, refreshed whenever an Editor
 * reports a change (`rev`).
 */
export const useEditorStore = defineStore("editor", () => {
  /** Replaced (not mutated) when a tab opens or closes; each tab's own fields are reactive. */
  const docs = shallowRef<DocTab[]>([]);
  /** A document's id, or START_TAB with the Start page in front. */
  const activeDocId = ref<string | null>(null);
  /** The Start page has a tab: at launch, and once the last document is closed, until a document takes its place. */
  const startOpen = ref(false);
  const startShown = computed(() => startOpen.value && activeDocId.value === START_TAB);
  const activeDoc = computed(() => docs.value.find((d) => d.id === activeDocId.value) ?? null);
  /**
   * The tabs in panes side by side (see docPanes.ts), following the open
   * tabs: activeDocId is always the active pane's tab in front.
   */
  const layout = reactive(panes.newLayout());
  const openTabs = () => [...(startOpen.value ? [START_TAB] : []), ...docs.value.map((d) => d.id)];
  watch(
    () => [docs.value, startOpen.value, activeDocId.value] as const,
    () => panes.sync(layout, openTabs(), activeDocId.value, [START_TAB]),
    { flush: "sync", immediate: true },
  );
  const editor = computed(() => activeDoc.value?.editor ?? null);
  /** The grid of 3D views of each document (registered by DocumentViews when it's ready). */
  const grids = new Map<string, GridviewApi>();
  /** Bumped on every Editor change; computed values below depend on it. */
  const rev = ref(0);
  const progress = computed(() => activeDoc.value?.progress ?? null);
  const error = ref<string | null>(null);
  /** Something to know that isn't an error (shown in the viewport until clicked). */
  const notice = ref<string | null>(null);
  /** A notice that goes away by itself after a few seconds (unless another has taken its place). */
  function showNotice(message: string, ms = 4000) {
    notice.value = message;
    setTimeout(() => {
      if (notice.value === message) notice.value = null;
    }, ms);
  }
  /** Colour for new parts (and the colour panel's highlight). */
  const currentColor = ref(4);

  // ---- Substitute parts (moved and alias parts: see core/document/substitutes) ----

  /** A model just opened that uses substitutes: offered to replace them (in its viewport), until answered. */
  const substituteOffer = ref<{ docId: string; moved: number; alias: number } | null>(null);

  /** The substitutes an editor's model uses, read from the library once its index has loaded. */
  async function substitutesOf(e: Editor): Promise<Map<string, Substitute>> {
    const library = useLibraryStore();
    await library.load();
    return findSubstitutes(e.doc, library.substitutes.files, libraryTexts);
  }

  /** Offers to replace a newly opened document's substitutes, if it has any. */
  async function offerSubstitutes(d: DocTab) {
    try {
      const counts = countByKind(d.editor.doc, await substitutesOf(d.editor));
      if (counts.moved + counts.alias > 0 && docs.value.includes(d)) substituteOffer.value = { docId: d.id, ...counts };
    } catch {
      // Not offered: Model > Replace Substitute Parts still finds them.
    }
  }

  /** The Replace Substitute Parts dialog: the substitutes a document uses, to choose which to replace. */
  const substituteReview = ref<{ docId: string; subs: Map<string, Substitute>; uses: SubstituteUse[] } | null>(null);

  /** Model > Replace Substitute Parts (and the offer's Review): opens the dialog, or says there are none. */
  const reviewSubstitutes = () =>
    run(async () => {
      const d = activeDoc.value;
      if (!d) return;
      substituteOffer.value = null;
      const subs = await substitutesOf(d.editor);
      const uses = substituteUses(d.editor.doc, subs);
      if (!uses.length) return showNotice("This model uses no moved or alias parts.");
      if (docs.value.includes(d)) substituteReview.value = { docId: d.id, subs, uses };
    });

  /** The dialog's Replace: replaces the chosen substitutes (by normalised name) in its document. */
  function replaceSubstitutes(keys: Iterable<string>) {
    const r = substituteReview.value;
    substituteReview.value = null;
    const e = r && docById(r.docId)?.editor;
    if (!e) return;
    const n = e.replaceSubstitutes(r.subs, new Set(keys));
    if (n) showNotice(`Replaced ${n} moved or alias part${n === 1 ? "" : "s"} with the part${n === 1 ? "" : "s"} they stand for.`);
  }

  // ---- Straightening rotations (see core/document/straighten) ----

  /** A model just opened with submodels whose rotations can be straightened: offered (in its viewport), until answered. */
  const straightenOffer = ref<{ docId: string; files: string[] } | null>(null);

  /** Offers to straighten a newly opened document's rotations, if any can be. */
  function offerStraightening(d: DocTab) {
    const files = d.editor.straightenable();
    if (files.length && docs.value.includes(d)) straightenOffer.value = { docId: d.id, files };
  }

  /** Model > Straighten Rotations (and the offer's Straighten): one undo step, or says there is nothing to do. */
  function straightenRotations() {
    const d = activeDoc.value;
    if (!d) return;
    if (straightenOffer.value?.docId === d.id) straightenOffer.value = null;
    const n = d.editor.straightenRotations();
    if (!n) return showNotice("This model's submodels are as straight as they can be.");
    showNotice(`Straightened the rotations in ${n} submodel${n === 1 ? "" : "s"}. The model looks the same.`, 6000);
  }

  // ---- Replacing parts with fewer (see Editor.replacementOptions) ----

  /** The ways to replace a document's selected parts, while one of them is shown in it; `index` is the one shown. */
  const replaceOffer = ref<{ docId: string; options: ReplacementOption[]; index: number } | null>(null);

  /** Edit > Replace with Fewer Parts: shows the best way, and offers the others; or says why there are none. */
  const offerReplacements = () =>
    run(async () => {
      const d = activeDoc.value;
      if (!d) return;
      const got = await d.editor.replacementOptions();
      if (typeof got === "string") return showNotice(got, 6000);
      if (activeDoc.value !== d || got.length === 0) return;
      replaceOffer.value = { docId: d.id, options: got, index: 0 };
      d.editor.previewReplacement(got[0]);
    });

  /** Shows another of the ways offered. */
  function showReplacement(index: number) {
    const o = replaceOffer.value;
    const e = o && docById(o.docId)?.editor;
    if (!e || index < 0 || index >= o.options.length) return;
    o.index = index;
    e.previewReplacement(o.options[index]);
  }

  /** Keeps the way shown (`commit`), or puts the parts back. */
  function endReplacement(commit: boolean) {
    const o = replaceOffer.value;
    replaceOffer.value = null;
    if (o) docById(o.docId)?.editor.endReplacement(commit);
  }

  // (Stable: the same data keeps its value, so a selection the motors move along every frame is no new selection.)
  const read = <T>(f: (e: Editor) => T, fallback: T) =>
    stableComputed(() => {
      void rev.value;
      return editor.value ? f(editor.value) : fallback;
    });

  const title = read((e) => e.name, "Start");
  const path = read((e) => e.path, null as string | null);
  const dirty = read((e) => e.dirty, false);
  const selection = read((e) => [...e.selection], [] as number[]);
  /** The colours of the selected parts, each once, in order of code. */
  const selectionColors = read((e) => [...new Set(e.selectedRefs().map((r) => r.color))].sort((a, b) => a - b), [] as number[]);
  // Selecting parts of one colour makes it the current colour, so the Colours panel shows it
  // (not the main and edge colours, 16 and 24, which new parts shouldn't get).
  watch(
    () => selectionColors.value.join(","),
    () => {
      const [only, ...more] = selectionColors.value;
      if (only !== undefined && more.length === 0 && only !== 16 && only !== 24) currentColor.value = only;
    },
  );
  const hiddenCount = read((e) => e.hiddenCount, 0);
  const canUndo = read((e) => e.history.canUndo, false);
  const canRedo = read((e) => e.history.canRedo, false);
  const undoLabel = read((e) => e.history.undoLabel, null as string | null);
  const redoLabel = read((e) => e.history.redoLabel, null as string | null);
  const lastSync = read((e) => e.lastSync, null);
  /** How many parts the model has (every copy), and how many references Select All would select. */
  const partCount = read((e) => e.partCount, 0);
  const selectableCount = read((e) => e.selectableCount, 0);
  /** The grid, for every document; kept for next time. */
  const grid = ref<GridSettings>(loadSetting("grid"));
  const gridName = computed(() => gridPreset(grid.value));
  /** What selections turn about, for every document; kept for next time. */
  const pivotMode = ref<PivotMode>(loadSetting("pivot"));
  /** Fade the steps before the one shown, for every document; kept for next time. */
  const fadeSteps = ref(loadSetting("fadeSteps"));
  /** Number steps in dot notation (1, 1.1, 1.2, 2: see Editor.stepLabel). */
  const nestedSteps = ref(loadSetting("nestedSteps"));
  /** How many of the selected references are submodels (Inline acts on them). */
  const selectedSubmodels = read((e) => e.selectedSubmodels().length, 0);
  /** The submodel being edited (its file's key), or null for the main model. */
  const contextFile = read((e) => e.contextFileKey, null as string | null);
  /** The steps of the context file of the document in front, and the one shown (null: all). */
  const stepCount = read((e) => e.stepCount, 1);
  const currentStep = read((e) => e.currentStep, null as number | null);
  /** The document in front has a picked pivot (P). */
  const pivotPicked = read((e) => e.pivotPoint !== null, false);
  const document = read((e) => e.doc, null);
  /** The submodels being edited into, outermost first ([] for the main model). */
  const contextTrail = read((e) => e.contextTrail(), [] as { id: number; name: string }[]);
  const context = read((e) => [...e.context], [] as number[]);
  /** The main model's references (for the model tree). */
  const mainRefs = read((e) => refsOf(mainFile(e.doc)).map((r) => ({ id: r.id, file: r.file, color: r.color })), []);
  /** The view keys and the parts list act on (the last one clicked) in the active document. */
  const activeView = read((e) => e.viewer.activeView?.id ?? null, null as string | null);
  /** The active view of the document in front is orthographic. */
  const activeOrthographic = read((e) => e.viewer.activeView?.orthographic ?? false, false);
  /** How many 3D views the active document has (the active one is outlined when there are several). */
  const viewCount = read((e) => e.viewer.viewCount, 0);
  const preset = computed(() => activeDoc.value?.preset ?? lastPreset());
  /** A tab as shown: the Start page's, or a document's name and unsaved changes. */
  const tabInfo = (id: string) => {
    if (id === START_TAB) return { id, name: "Start", path: null as string | null, dirty: false, start: true };
    const e = docById(id)!.editor;
    return { id, name: e.name, path: e.path, dirty: e.dirty, start: false };
  };
  /** The panes, left to right, each with its tabs. */
  const paneTabs = computed(() => {
    void rev.value;
    return layout.panes.map((p) => ({
      id: p.id,
      size: p.size,
      front: p.front,
      tabs: p.tabs.filter((t) => t === START_TAB || docById(t)).map(tabInfo),
    }));
  });
  /** Every tab, pane by pane. */
  const tabs = computed(() => paneTabs.value.flatMap((p) => p.tabs));

  /** After a change to the layout: its active pane's tab in front is the window's document. */
  function layoutChanged() {
    activeDocId.value = panes.focused(layout);
    rev.value++;
    publishWindowState();
  }
  /** Drags a tab to place `index` in pane `pane`'s row (its own pane's to reorder it). */
  function moveTab(tab: string, pane: string, index: number) {
    panes.moveTab(layout, tab, pane, index);
    layoutChanged();
  }
  /** Shows a tab in a new pane beside pane `beside`. */
  function splitTab(tab: string, beside: string, side: "left" | "right") {
    panes.splitWith(layout, tab, beside, side);
    layoutChanged();
  }
  const canSplitTab = (tab: string, beside: string, side: "left" | "right") => panes.canSplit(layout, tab, beside, side);
  /** Moves the edge after pane `left` by `delta` of the width. */
  function resizePanes(left: string, delta: number) {
    panes.resize(layout, left, delta);
  }

  // ---- Menu state ----

  /** Text has the focus or is selected: the Edit menu's commands then act on it (see command()). */
  const textFocus = ref({ editing: false, selected: false });
  const updateTextFocus = () => {
    const a = window.document.activeElement;
    const editing = a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || (a instanceof HTMLElement && a.isContentEditable);
    const sel = window.getSelection();
    const selected = editing || (!!sel && !sel.isCollapsed && sel.toString().trim() !== "");
    if (editing !== textFocus.value.editing || selected !== textFocus.value.selected) textFocus.value = { editing, selected };
  };
  for (const ev of ["focusin", "focusout", "selectionchange"]) window.document.addEventListener(ev, updateTextFocus);

  /**
   * Which commands have something to act on now, and the settings that are on:
   * the browser's menu bar and Electron's native menu both follow it. A
   * command left out is always enabled.
   */
  /** The tool panels open in the window (App.vue keeps it up to date), for View > Panels. */
  const openPanels = ref<ToolPanelId[]>([]);

  const menuState = computed<MenuState>(() => {
    const on = (enabled: boolean, checked?: boolean) => (checked === undefined ? { enabled } : { enabled, checked });
    const none = selection.value.length === 0;
    const empty = partCount.value === 0;
    const { editing, selected } = textFocus.value;
    const step = currentStep.value;
    return {
      // In a text field these act on its text.
      undo: on(editing || canUndo.value),
      redo: on(editing || canRedo.value),
      cut: on(editing || !none),
      copy: on(selected || !none),
      "select-all": on(editing || selectableCount.value > selection.value.length),
      delete: on(!none),
      "select-none": on(!none),
      "select-invert": on(selectableCount.value > 0),
      "select-same-colour": on(!none),
      "select-same-part": on(!none),
      "select-same-both": on(!none),
      "select-connected": on(!none),
      "clear-pivot": on(pivotPicked.value),
      "submodel-from-selection": on(!none),
      "submodel-inline": on(selectedSubmodels.value > 0),
      "replace-parts": on(selection.value.length > 1),
      "straighten-rotations": on(!empty),
      frame: on(!empty),
      "frame-selection": on(!none),
      "toggle-orthographic": on(true, activeOrthographic.value),
      "hide-selected": on(!none),
      "hide-others": on(!none),
      "show-all": on(hiddenCount.value > 0),
      "layout-single": on(true, preset.value === "single"),
      "layout-top-side": on(true, preset.value === "top-side"),
      "export-image": on(!empty),
      "export-gltf": on(!empty),
      "export-obj": on(!empty),
      "export-studio": on(!empty),
      "export-parts-csv": on(!empty),
      "export-bricklink": on(!empty),
      "export-instructions": on(!empty),
      "steps-all": on(true, step === null),
      "step-first": on(step !== 1),
      "step-previous": on(step !== 1),
      "step-next": on(step !== stepCount.value),
      "step-last": on(step !== stepCount.value),
      "step-remove": on(stepCount.value > 1),
      "step-move-here": on(!none && step !== null),
      "step-move-previous": on(!none),
      "step-move-next": on(!none),
      "step-fade": on(true, fadeSteps.value),
      "step-numbering": on(true, nestedSteps.value),
      ...Object.fromEntries(TOOL_PANELS.map((p) => [panelCommand(p.id), on(true, openPanels.value.includes(p.id))])),
      // The Start page in front: nothing to act on but itself.
      ...(editor.value ? {} : Object.fromEntries(DOCUMENT_COMMANDS.map((c) => [c, on(false)]))),
      // A text field's own: always there to act on its text. (A greyed-out item would also take
      // its key, so ⌘C and the rest would do nothing in the field.)
      ...(editing && {
        undo: on(true),
        redo: on(true),
        cut: on(true),
        copy: on(true),
        paste: on(true),
        "select-all": on(true),
      }),
      ...(!editing && selected && { copy: on(true) }),
      close: on(!!editor.value || startShown.value),
      "start-page": on(!startShown.value),
    };
  });
  // Sent only when it changes (it is recomputed on every edit).
  watch(
    () => JSON.stringify(menuState.value),
    () => host.setMenuState(menuState.value),
    { immediate: true },
  );

  function publishWindowState() {
    host.setWindowState({
      title: editor.value ? title.value : "",
      dirty: dirty.value,
      path: path.value,
      unsaved: docs.value.filter((d) => d.editor.dirty).map((d) => d.editor.name),
    });
  }

  const docById = (id: string) => docs.value.find((d) => d.id === id) ?? null;

  /** A new tab with an empty Editor (the caller loads something into it). */
  function addDoc(): DocTab {
    const id = `doc-${nextDoc++}`;
    const e = markRaw(new Editor());
    e.grid = { ...grid.value };
    e.pivotMode = pivotMode.value;
    e.fadeEarlierSteps = fadeSteps.value;
    e.nestedStepNumbers = nestedSteps.value;
    const p = lastPreset();
    const d = reactive({ id, editor: e, preset: p, layouts: {}, progress: null, tree: newTree(), disk: null, recent: null }) as DocTab;
    e.onChange = () => {
      rev.value++;
      publishWindowState();
    };
    e.onProgress = (m) => (d.progress = m);
    e.onBlocked = (m) => showNotice(m);
    const library = useLibraryStore();
    e.flexCandidates = () => library.flexCandidates;
    e.basicParts = () => library.basicParts;
    e.madeIn = (file) => library.madeIn(file);
    e.onReplacementEnded = () => {
      if (replaceOffer.value?.docId === id) replaceOffer.value = null;
    };
    e.partTexts = libraryTexts;
    docs.value = [...docs.value, d];
    // A document opened or made from the Start page takes its place.
    if (startShown.value) startOpen.value = false;
    activeDocId.value = id;
    added.forEach((f) => f(e));
    return d;
  }

  /** Called with each new Editor (the render settings apply themselves to it). */
  const added: ((e: Editor) => void)[] = [];
  function onEditorAdded(f: (e: Editor) => void) {
    added.push(f);
    docs.value.forEach((d) => f(d.editor));
  }

  /** Brings a document's tab to the front. */
  function activateDoc(id: string) {
    if (!(docById(id) || (id === START_TAB && startOpen.value)) || activeDocId.value === id) return;
    activeDocId.value = id;
    rev.value++;
    publishWindowState();
  }

  /** The next free "untitled" name among the open documents. */
  function untitledName() {
    const names = new Set(docs.value.map((d) => d.editor.name.toLowerCase()));
    for (let n = 1; ; n++) {
      const name = n === 1 ? "untitled.ldr" : `untitled ${n}.ldr`;
      if (!names.has(name)) return name;
    }
  }

  /**
   * The element of 3D view `viewId` of document `docId` (its canvas and axis
   * indicator), starting from `start`. A view keeps its element (and camera)
   * when its panel is moved, so moving it loses nothing.
   */
  function attachView(docId: string, viewId: string, start: ViewStart, orthographic = false): HTMLElement {
    const viewer = docById(docId)!.editor.viewer;
    const view = viewer.addView(viewId, start);
    viewer.setOrthographic(viewId, orthographic);
    rev.value++;
    return view.host;
  }

  function activateView(docId: string, viewId: string) {
    activateDoc(docId);
    docById(docId)?.editor.viewer.activate(viewId);
    rev.value++;
  }

  /** A view was closed (or left out of the arrangement now shown). */
  function detachView(docId: string, viewId: string) {
    docById(docId)?.editor.viewer.removeView(viewId);
    rev.value++;
  }

  // ---- Arranging a document's views ----

  function registerGrid(docId: string, g: GridviewApi | null) {
    if (g) grids.set(docId, g);
    else grids.delete(docId);
  }

  /** Drops views the grid no longer shows (after a preset switch or reset). */
  function pruneViews(d: DocTab) {
    const g = grids.get(d.id);
    if (!g) return;
    const shown = new Set(g.panels.map((p) => p.id));
    for (const id of d.editor.viewer.viewIds()) if (!shown.has(id)) d.editor.viewer.removeView(id);
    rev.value++;
  }

  /** Frames the model in every view once the views have their new sizes. */
  function reframeSoon(d: DocTab) {
    requestAnimationFrame(() => requestAnimationFrame(() => d.editor.viewer.frameModel()));
  }

  /** Arranges the active document's views by another preset (its own arrangement of it, else the last one left). */
  function setPreset(p: LayoutPreset) {
    const d = activeDoc.value;
    const g = d && grids.get(d.id);
    rememberPreset(p);
    if (!d || !g || d.preset === p) return;
    d.layouts[d.preset] = g.toJSON();
    d.preset = p;
    loadViews(g, p, d.layouts[p] ?? savedViews(p));
    pruneViews(d);
    reframeSoon(d);
  }

  /** The active document's views as its preset starts. */
  function resetViews() {
    const d = activeDoc.value;
    const g = d && grids.get(d.id);
    if (!d || !g) return;
    forgetViews(d.preset);
    delete d.layouts[d.preset];
    buildViews(g, d.preset);
    pruneViews(d);
    reframeSoon(d);
  }

  /** Another 3D view in the active document, next to `beside` (by default the active view). */
  function splitView(beside?: string, direction: "right" | "below" = "right", docId = activeDocId.value) {
    const d = docId ? docById(docId) : null;
    const g = d && grids.get(d.id);
    if (!d || !g) return;
    const id = addView(g, beside ?? d.editor.viewer.activeView?.id, direction);
    activateView(d.id, id);
  }

  /** Closes a 3D view (not the last one). */
  function closeView(docId: string, viewId: string) {
    const g = grids.get(docId);
    const panel = g?.getPanel(viewId);
    if (!g || !panel || g.panels.length < 2) return;
    g.removePanel(panel);
    detachView(docId, viewId);
  }

  /** Switches a view between perspective and orthographic; its arrangement keeps it. */
  function setOrthographic(docId: string, viewId: string, on: boolean) {
    const d = docById(docId);
    if (!d) return;
    d.editor.viewer.setOrthographic(viewId, on);
    const g = grids.get(docId);
    const panel = g?.getPanel(viewId);
    if (g && panel) {
      panel.api.updateParameters({ ortho: on });
      const layout = g.toJSON();
      d.layouts[d.preset] = layout;
      saveViews(d.preset, layout);
    }
    rev.value++;
  }

  /** Switches the active view of the document in front (O). */
  function toggleOrthographic() {
    const d = activeDoc.value;
    const v = d?.editor.viewer.activeView;
    if (d && v) setOrthographic(d.id, v.id, !v.orthographic);
  }

  function arrangeView(docId: string, viewId: string, target: string, where: ViewDrop) {
    const g = grids.get(docId);
    if (g) moveView(g, viewId, target, where);
  }

  async function run(task: () => Promise<void>) {
    try {
      error.value = null;
      await task();
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  }

  /** Where an opened file goes: the active tab if it's an untouched new document, else a new tab. */
  function tabForOpening(): DocTab {
    const d = activeDoc.value;
    return d && d.editor.pristine && !d.progress ? d : addDoc();
  }

  const openFile = (file: OpenedFile) =>
    run(async () => {
      notice.value = null;
      if (file.data) return importStudio(file);
      const d = tabForOpening();
      activateDoc(d.id);
      d.tree = newTree();
      d.disk = null;
      await d.editor.open(file.text, file.name, file.path);
      d.recent = host.addRecent(file);
      d.disk = { key: viewStateKey(file.path, file.name), hash: await fingerprint(file.text) };
      const kept = await host.getViewState(d.disk.key, d.disk.hash);
      if (kept) restoreViewState(d, kept);
      void thumbnailSoon(d);
      void offerSubstitutes(d);
      offerStraightening(d);
    });

  // ---- How documents are left (see shared/viewState) ----

  /** Puts a document back as it was left: the Model Tree, what was hidden and selected, the step and the cameras. */
  function restoreViewState(d: DocTab, s: ViewState) {
    const e = d.editor;
    e.applyViewState(s);
    const ids = (keys: string[]) => new Set(keys.map((k) => treeKey(e.doc, k, "ids")).filter((k): k is string => k !== null));
    d.tree = {
      expanded: ids(s.tree.expanded),
      foldByDefault: s.tree.foldByDefault,
      toggled: ids(s.tree.toggled),
      scrollTop: s.tree.scrollTop,
      restored: d.tree.restored + 1,
    };
    e.viewer.restoreCameras(s.cameras);
    rev.value++;
  }

  /** Keeps how a document is left, if it is as it is on disk (a state for changes thrown away would fit no file). */
  function keepViewState(d: DocTab) {
    const e = d.editor;
    if (!d.disk || e.dirty) return;
    const positions = (keys: Set<string>) => [...keys].map((k) => treeKey(e.doc, k, "positions")).filter((k): k is string => k !== null);
    const state: ViewState = {
      version: 1,
      ...e.viewState(),
      tree: {
        foldByDefault: d.tree.foldByDefault,
        toggled: positions(d.tree.toggled),
        expanded: positions(d.tree.expanded),
        scrollTop: d.tree.scrollTop,
      },
      cameras: e.viewer.cameraStates(),
    };
    host.putViewState({ ...d.disk, state });
  }

  /** A picture of a document's main 3D view, for the Start page's recent files. */
  async function keepThumbnail(d: DocTab) {
    const e = d.editor;
    if (!d.recent || !e.partCount || !docs.value.includes(d)) return;
    try {
      const canvas = await e.viewer.renderImage(MAIN_VIEW, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, true);
      host.setRecentThumbnail(d.recent, canvas.toDataURL("image/webp", 0.85));
    } catch {
      // No picture: the Start page shows the file without one.
    }
  }

  /** A picture once a document just opened has its views sized and its camera put back. */
  async function thumbnailSoon(d: DocTab) {
    await new Promise((resolve) => setTimeout(resolve, THUMBNAIL_DELAY));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await keepThumbnail(d);
  }

  /** Keeps how every document is left (the window is closing). */
  function keepViewStates() {
    for (const d of docs.value) keepViewState(d);
  }

  /**
   * Opens a Studio .io file as a new, untitled LDraw document (Save asks
   * where; File > Export Studio Model writes .io again).
   */
  async function importStudio(file: OpenedFile) {
    const { readStudio } = await import("@core/studio/studio");
    const name = file.name.replace(/\.io$/i, "") + ".ldr";
    const studio = await readStudio(file.data!, name, libraryHas);
    const d = tabForOpening();
    activateDoc(d.id);
    await d.editor.open(studio.text, name, null);
    d.recent = host.addRecent(file);
    void thumbnailSoon(d);
    const notes = [];
    if (studio.customParts.length) {
      const n = studio.customParts.length;
      notes.push(`${n} custom part${n === 1 ? " is" : "s are"} embedded in the document`);
    }
    if (studio.straightened.length) {
      const n = studio.straightened.length;
      notes.push(`the rotations in ${n} submodel${n === 1 ? " were" : "s were"} straightened (the model looks the same)`);
    }
    if (notes.length) notice.value = `Opened ${file.name} from Studio. ${notes.join("; ")}.`;
  }

  /** A new document, in a new tab. */
  const newDocument = () =>
    run(async () => {
      const name = untitledName();
      await addDoc().editor.newDocument(name);
    });

  async function open() {
    const file = await host.open();
    if (file) await openFile(file);
  }

  // ---- The Start page ----

  /** The files opened and saved lately, newest first (the Start page lists them). */
  const recentFiles = ref<RecentFile[]>([]);
  async function loadRecent() {
    recentFiles.value = await host.recentFiles().catch(() => []);
  }
  host.onRecentChanged(() => void loadRecent());

  /** Opens a recent file again (in place of the Start page, when it's in front). */
  const openRecent = (r: RecentFile) =>
    run(async () => {
      const file = await host.openRecent(r);
      await openFile(file);
    });

  /** Forgets a recent file, or (with no key) all of them. */
  async function forgetRecent(key?: string) {
    await host.forgetRecent(key);
    await loadRecent();
  }

  /** Opens the Start page's tab (if it isn't open) and brings it to the front. */
  function showStart() {
    startOpen.value = true;
    activeDocId.value = START_TAB;
    rev.value++;
    publishWindowState();
    void loadRecent();
  }

  /** Closes the Start page's tab. With no document open, a new one takes its place: there is always something in the window. */
  async function closeStart() {
    if (!startOpen.value) return;
    const next = panes.removeTab(layout, START_TAB);
    startOpen.value = false;
    if (activeDocId.value === START_TAB) activeDocId.value = next;
    rev.value++;
    publishWindowState();
    if (!docs.value.length) await newDocument();
  }

  async function saveDoc(d: DocTab, as = false): Promise<boolean> {
    const e = d.editor;
    const text = e.text;
    const written = await host.save(as ? null : e.path, e.name, text);
    if (!written) return false;
    e.saved(written);
    d.recent = host.addRecent({ path: host.kind === "web" ? null : written, name: e.name, text });
    void keepThumbnail(d);
    // The browser's save downloads a copy: what it opens next time is the file of that name.
    d.disk = { key: viewStateKey(host.kind === "web" ? null : written, e.name), hash: await fingerprint(text) };
    keepViewState(d);
    return true;
  }

  /**
   * Exports the parts list of the document in front (of `scope`) as CSV or
   * a BrickLink Wanted List. Resolves to null if cancelled or empty, else to
   * the names of colours BrickLink has no match for (left out of the XML).
   */
  async function exportPartsList(format: "csv" | "bricklink", scope: PartsListScope = "model"): Promise<string[] | null> {
    const e = editor.value;
    if (!e) return null;
    const entries = e.partsList(scope);
    if (entries.length === 0) return null;
    const library = useLibraryStore();
    const base = e.name.replace(/\.(ldr|mpd|dat)$/i, "");
    if (format === "csv") {
      const csv = partsListCsv(
        entries,
        (p) => library.describe(p) || p,
        (c) => colorName(library.colorOf(c), c),
      );
      return (await host.exportFile(`${base} parts.csv`, csv, { name: "CSV Files", extensions: ["csv"] })) ? [] : null;
    }
    // BrickLink's colour and part numbers come from Rebrickable's data (it may still be being read as the window opens).
    const data = await library.rebrickableReady();
    if (!data) {
      error.value =
        "A BrickLink Wanted List needs Rebrickable's data for BrickLink's numbers, and it couldn't be read: see Settings > Library.";
      return null;
    }
    const { xml, unmapped } = brickLinkXml(entries, brickLinkNumbers(data));
    const written = await host.exportFile(`${base} wanted list.xml`, xml, { name: "BrickLink Wanted List", extensions: ["xml"] });
    return written ? unmapped.map((c) => colorName(library.colorOf(c), c)) : null;
  }

  /**
   * Saves a PNG of the active view of the document in front (see
   * Viewer.renderImage). Resolves to where it went, or null if cancelled;
   * rejects with a message the user can read.
   */
  async function exportImage(width: number, height: number, transparent: boolean): Promise<string | null> {
    const e = editor.value;
    if (!e) return null;
    const canvas = await e.viewer.renderImage(e.viewer.activeView?.id ?? null, width, height, transparent);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("The picture couldn't be encoded.");
    const base = e.name.replace(/\.(ldr|mpd|dat)$/i, "");
    return host.exportFile(`${base}.png`, new Uint8Array(await blob.arrayBuffer()), { name: "PNG Images", extensions: ["png"] });
  }

  /**
   * Draws the document in front's building instructions (see
   * renderer/instructions.ts), or null if there is no document. `progress`
   * hears how many pictures are done; rejects with an AbortError when
   * `signal` aborts.
   */
  async function makeInstructions(
    options: InstructionOptions,
    progress: (done: number, total: number) => void,
    signal: AbortSignal,
  ): Promise<Instructions | null> {
    const e = editor.value;
    if (!e) return null;
    const library = useLibraryStore();
    const { makeInstructions } = await import("../instructions");
    return makeInstructions(
      e,
      options,
      { colours: library.colors, describe: library.describe, colorOf: library.colorOf },
      progress,
      signal,
    );
  }

  /**
   * Saves instructions made by makeInstructions as HTML, or as a PDF (the
   * app), or opens the print dialog on them (the browser, whose dialog can
   * save a PDF). Resolves to where they went, "print" for the print dialog,
   * or null if cancelled.
   */
  async function saveInstructions(html: string, format: InstructionOptions["format"]): Promise<string | null> {
    const e = editor.value;
    if (!e) return null;
    const base = `${e.name.replace(/\.(ldr|mpd|dat|io)$/i, "")} instructions`;
    if (format === "html") return host.exportFile(`${base}.html`, html, { name: "Web Pages", extensions: ["html"] });
    if (!host.htmlToPdf) {
      const { printHtml } = await import("../instructions");
      await printHtml(html);
      return "print";
    }
    const pdf = await host.htmlToPdf(html);
    return host.exportFile(`${base}.pdf`, pdf, { name: "PDF Documents", extensions: ["pdf"] });
  }

  /** Draws the instructions and saves them (makeInstructions, then saveInstructions). */
  async function exportInstructions(
    options: InstructionOptions,
    progress: (done: number, total: number) => void,
    signal: AbortSignal,
  ): Promise<string | null> {
    const made = await makeInstructions(options, progress, signal);
    return made ? saveInstructions(made.html, options.format) : null;
  }

  /**
   * Exports the document in front as a 3D model (see render/modelExport.ts):
   * glTF binary, or OBJ with its MTL beside it. Resolves to where it went,
   * or null if cancelled or there is nothing to export.
   */
  async function exportModel(format: "glb" | "obj"): Promise<string | null> {
    const e = editor.value;
    if (!e) return null;
    const source = e.exportSource();
    if (!source.placements.length) return null;
    const base = e.name.replace(/\.(ldr|mpd|dat)$/i, "");
    const { exportGlb, exportObj } = await import("@render/modelExport");
    if (format === "glb") {
      const glb = await exportGlb(source, base);
      return host.exportFile(`${base}.glb`, glb, { name: "glTF Binary", extensions: ["glb"] });
    }
    const suffix = (n: number) => `-print-${n}`;
    const { obj, mtl, images } = exportObj(source, `${NAME_TOKEN}.mtl`, (n) => `${NAME_TOKEN}${suffix(n)}.png`);
    // One byte array: a large model's OBJ can be longer than a string may be.
    const encoder = new TextEncoder();
    const parts = obj.map((s) => encoder.encode(s));
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      bytes.set(p, at);
      at += p.length;
    }
    const pngs = await Promise.all(images.map((im) => encodePng(im.data, im.width, im.height)));
    return host.exportFile(`${base}.obj`, bytes, { name: "Wavefront OBJ", extensions: ["obj"] }, [
      { extension: "mtl", data: mtl },
      ...pngs.map((data, i) => ({ extension: "png", suffix: suffix(i + 1), data })),
    ]);
  }

  /** Exports the document in front as a Studio .io file, with a thumbnail of its active view. */
  async function exportStudio(): Promise<string | null> {
    const e = editor.value;
    if (!e) return null;
    const { writeStudio } = await import("@core/studio/studio");
    let thumbnail: Uint8Array | undefined;
    if (e.partCount) {
      const canvas = await e.viewer.renderImage(e.viewer.activeView?.id ?? null, 800, 600, true);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (blob) thumbnail = new Uint8Array(await blob.arrayBuffer());
    }
    const io = await writeStudio(e.doc, { totalParts: e.partCount, thumbnail });
    const base = e.name.replace(/\.(ldr|mpd|dat)$/i, "");
    return host.exportFile(`${base}.io`, io, { name: "Studio Models", extensions: ["io"] });
  }

  async function save(as = false): Promise<boolean> {
    const d = activeDoc.value;
    return d ? saveDoc(d, as) : false;
  }

  /** Saves every document with unsaved changes (closing the window), showing each as it goes. False if one wasn't saved. */
  async function saveAll(): Promise<boolean> {
    for (const d of docs.value.filter((d) => d.editor.dirty)) {
      activateDoc(d.id);
      if (!(await saveDoc(d))) return false;
    }
    return true;
  }

  /** Closes a document's tab, asking first if it has unsaved changes. False if it stayed open. */
  async function closeDocument(id = activeDocId.value): Promise<boolean> {
    if (id === START_TAB) {
      await closeStart();
      return true;
    }
    const d = id ? docById(id) : null;
    if (!d) return false;
    if (d.editor.dirty) {
      activateDoc(d.id);
      const answer = await host.askSave(d.editor.name);
      if (answer === "cancel") return false;
      if (answer === "save" && !(await saveDoc(d))) return false;
    }
    keepViewState(d);
    if (substituteOffer.value?.docId === d.id) substituteOffer.value = null;
    if (straightenOffer.value?.docId === d.id) straightenOffer.value = null;
    if (substituteReview.value?.docId === d.id) substituteReview.value = null;
    // Its picture as it was left (not with changes thrown away).
    if (!d.editor.dirty) await keepThumbnail(d);
    // The tab beside it in its pane comes to the front (or, its pane emptied, the next pane's).
    const next = panes.removeTab(layout, d.id);
    docs.value = docs.value.filter((x) => x !== d);
    grids.delete(d.id);
    if (activeDocId.value === d.id) activeDocId.value = next ?? (startOpen.value ? START_TAB : null);
    d.editor.dispose();
    rev.value++;
    publishWindowState();
    // With the last one closed, the Start page.
    if (!docs.value.length) showStart();
    return true;
  }

  /** The library changed: every document draws again from it. */
  /** Redraws every document from the new library. An error from the old one (say, no library at all) goes with it. */
  async function reloadLibrary() {
    await run(async () => {
      await Promise.all(docs.value.map((d) => d.editor.reloadLibrary()));
    });
  }

  // ---- Clipboard ----
  // Keyboard shortcuts and Electron's Edit menu (roles cut/copy/paste) raise the page's clipboard
  // events, handled below. Toolbar buttons and the browser's menu use the async clipboard API.

  /** The last parts copied: pasting falls back to them when the clipboard can't be read. */
  let copied: string | null = null;

  /** Whether a clipboard event belongs to text (a field, or text selected in a panel) rather than parts. */
  function forText(): boolean {
    const a = window.document.activeElement;
    if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || (a instanceof HTMLElement && a.isContentEditable)) return true;
    if (window.document.querySelector("dialog[open]")) return true;
    const sel = window.getSelection();
    return !!sel && !sel.isCollapsed && sel.toString().trim() !== "";
  }

  function onCopy(ev: ClipboardEvent, cut: boolean) {
    const e = editor.value;
    if (!e || forText()) return;
    const text = cut ? e.cutSelection() : e.copySelection();
    if (!text) return;
    ev.preventDefault();
    ev.clipboardData?.setData("text/plain", text);
    copied = text;
  }
  window.addEventListener("copy", (ev) => onCopy(ev, false));
  window.addEventListener("cut", (ev) => onCopy(ev, true));
  window.addEventListener("paste", (ev) => {
    if (!editor.value || forText()) return;
    ev.preventDefault();
    void pasteText(ev.clipboardData?.getData("text/plain") || copied);
  });

  async function pasteText(text: string | null, at?: { clientX: number; clientY: number }) {
    const e = editor.value;
    if (!e || !text) return;
    await run(async () => {
      if ((await (at ? e.paste(text, at) : e.paste(text))) === 0) error.value = "Nothing to paste: the clipboard has no LDraw parts.";
    });
  }

  /** Copy or cut from a button or menu item. */
  async function copyParts(cut: boolean) {
    const e = editor.value;
    const text = e && (cut ? e.cutSelection() : e.copySelection());
    if (!text) return;
    copied = text;
    await navigator.clipboard?.writeText(text).catch(() => undefined);
  }

  /** Paste from a button or menu item: the system clipboard if it can be read, else the last parts copied here. */
  /** Pastes the clipboard's parts: under the pointer, or at a point (a right-click's). */
  async function pasteParts(at?: { clientX: number; clientY: number }) {
    const text = await (navigator.clipboard?.readText().catch(() => null) ?? Promise.resolve(null));
    await pasteText(text && /^\s*1\s/m.test(text) ? text : copied, at);
  }

  /** Native menu and in-app menu bar commands. */
  function command(c: MenuCommand) {
    const panel = panelOf(c);
    if (panel) return void window.dispatchEvent(new CustomEvent("bricked:toggle-panel", { detail: panel }));
    // A replacement shown: put back before anything else acts.
    if (replaceOffer.value) endReplacement(false);
    const e = editor.value;
    const typing = (() => {
      const a = window.document.activeElement;
      return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement;
    })();
    switch (c) {
      case "new":
        return void newDocument();
      case "open":
        return void open();
      case "save":
        return void save();
      case "save-as":
        return void save(true);
      // The menu's accelerators reach us even in text fields: let those keep their text editing.
      case "undo":
        return typing ? void window.document.execCommand("undo") : e?.undo();
      case "redo":
        return typing ? void window.document.execCommand("redo") : e?.redo();
      case "select-all":
        return typing ? void window.document.execCommand("selectAll") : e?.selectAll();
      case "cut":
        return typing ? void window.document.execCommand("cut") : void copyParts(true);
      case "copy":
        return typing ? void window.document.execCommand("copy") : void copyParts(false);
      case "paste":
        return typing ? void window.document.execCommand("paste") : void pasteParts();
      case "select-none":
        return e?.selectNone();
      case "select-invert":
        return typing ? undefined : e?.invertSelection();
      case "select-same-colour":
        return e?.selectSame("colour");
      case "select-same-part":
        return e?.selectSame("part");
      case "select-same-both":
        return e?.selectSame("both");
      case "select-connected":
        return e?.selectConnected();
      case "hide-selected":
        return e?.hideSelected();
      case "hide-others":
        return e?.hideOthers();
      case "show-all":
        return e?.showAll();
      case "delete":
        return e?.deleteSelection();
      case "frame":
        return e?.frame();
      case "frame-selection":
        return e?.frameSelection();
      case "toggle-orthographic":
        return toggleOrthographic();
      case "export-gltf":
        return void run(async () => void (await exportModel("glb")));
      case "export-obj":
        return void run(async () => void (await exportModel("obj")));
      case "export-studio":
        return void run(async () => void (await exportStudio()));
      case "export-image":
        return void window.dispatchEvent(new CustomEvent("bricked:export-image"));
      case "export-instructions":
        return void window.dispatchEvent(new CustomEvent("bricked:export-instructions"));
      case "export-parts-csv":
        return void exportPartsList("csv");
      case "export-bricklink":
        return void exportPartsList("bricklink");
      case "submodel-new":
        return void e?.newSubmodel();
      case "submodel-from-selection":
        return void e?.moveSelectionToNewSubmodel();
      case "submodel-inline":
        return void e?.inlineSelection();
      case "replace-substitutes":
        return void reviewSubstitutes();
      case "straighten-rotations":
        return straightenRotations();
      case "replace-parts":
        return void offerReplacements();
      case "steps-all":
        return e?.setStep(e.currentStep === null ? e.stepCount : null);
      case "step-first":
        return e?.setStep(1);
      case "step-previous":
        return e?.stepBy(-1);
      case "step-next":
        return e?.stepBy(1);
      case "step-last":
        return e?.setStep(e.stepCount);
      case "step-insert-after":
        return e?.insertStepAfter();
      case "step-insert-before":
        return e?.insertStepBefore();
      case "step-remove":
        return e?.removeStep();
      case "step-move-here":
        return e?.moveSelectionToStep("shown");
      case "step-move-previous":
        return e?.moveSelectionToStep("previous");
      case "step-move-next":
        return e?.moveSelectionToStep("next");
      case "step-fade":
        return setFadeSteps(!fadeSteps.value);
      case "step-numbering":
        return setNestedSteps(!nestedSteps.value);
      case "pick-pivot":
        return void e?.pickPivot();
      case "clear-pivot":
        return e?.clearPivot();
      case "close":
        return void closeDocument();
      case "reset-layout":
        resetViews();
        return window.dispatchEvent(new CustomEvent("bricked:reset-layout"));
      case "layout-single":
        return setPreset("single");
      case "layout-top-side":
        return setPreset("top-side");
      case "add-view":
        return splitView();
      case "settings":
        return window.dispatchEvent(new CustomEvent("bricked:settings"));
      case "help":
        return window.dispatchEvent(new CustomEvent("bricked:help", { detail: "start" }));
      case "help-keys":
        return window.dispatchEvent(new CustomEvent("bricked:help", { detail: "keys" }));
      case "about":
        return window.dispatchEvent(new CustomEvent("bricked:help", { detail: "about" }));
      case "start-page":
        return showStart();
    }
  }

  function setFadeSteps(on: boolean) {
    fadeSteps.value = on;
    for (const d of docs.value) d.editor.setFadeEarlierSteps(on);
    saveSetting("fadeSteps", on);
    rev.value++;
  }

  function setNestedSteps(on: boolean) {
    nestedSteps.value = on;
    for (const d of docs.value) d.editor.nestedStepNumbers = on;
    saveSetting("nestedSteps", on);
    rev.value++;
  }

  function setPivotMode(m: PivotMode) {
    pivotMode.value = m;
    for (const d of docs.value) d.editor.pivotMode = m;
    saveSetting("pivot", m);
    editor.value?.refreshGizmo();
    rev.value++;
  }

  /** A preset (keys 1, 2, 3), or some of the grid's settings. */
  function setGrid(g: GridSize | Partial<GridSettings>) {
    grid.value = { ...grid.value, ...(typeof g === "string" ? GRID_PRESETS[g] : g) };
    for (const d of docs.value) d.editor.grid = { ...grid.value };
    saveSetting("grid", grid.value);
    rev.value++;
  }

  host.onMenu(command);
  host.onOpenFile((f) => void openFile(f));
  host.onCloseRequest(async () => {
    const ok = await saveAll();
    if (ok) keepViewStates();
    return ok;
  });
  // Leaving the page (the browser), or the window going (if it didn't ask first).
  window.addEventListener("pagehide", keepViewStates);

  return {
    docs,
    tabs,
    paneTabs,
    moveTab,
    splitTab,
    canSplitTab,
    resizePanes,
    activeDocId,
    startOpen,
    startShown,
    showStart,
    recentFiles,
    loadRecent,
    openRecent,
    forgetRecent,
    activeDoc,
    docById,
    activateDoc,
    closeDocument,
    onEditorAdded,
    reloadLibrary,
    registerGrid,
    setPreset,
    preset,
    resetViews,
    splitView,
    closeView,
    arrangeView,
    setOrthographic,
    toggleOrthographic,
    activeOrthographic,
    editor,
    rev,
    progress,
    error,
    notice,
    substituteOffer,
    straightenOffer,
    straightenRotations,
    substituteReview,
    replaceOffer,
    offerReplacements,
    showReplacement,
    endReplacement,
    reviewSubstitutes,
    replaceSubstitutes,
    currentColor,
    title,
    path,
    dirty,
    selection,
    selectionColors,
    hiddenCount,
    canUndo,
    canRedo,
    undoLabel,
    redoLabel,
    lastSync,
    partCount,
    menuState,
    openPanels,
    grid,
    gridName,
    pivotMode,
    pivotPicked,
    setPivotMode,
    fadeSteps,
    setFadeSteps,
    nestedSteps,
    setNestedSteps,
    stepCount,
    currentStep,
    selectedSubmodels,
    exportPartsList,
    exportImage,
    exportInstructions,
    makeInstructions,
    saveInstructions,
    exportModel,
    exportStudio,
    contextFile,
    document,
    mainRefs,
    context,
    contextTrail,
    attachView,
    detachView,
    activeView,
    activateView,
    viewCount,
    open,
    openFile,
    newDocument,
    save,
    command,
    pasteParts,
    setGrid,
  };
});
