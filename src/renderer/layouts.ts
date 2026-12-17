// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { DockviewApi, GridviewApi, SerializedGridviewComponent } from "dockview-vue";
import { Orientation } from "dockview-vue";
import type { ViewStart } from "@render/ModelView";
import { TOOL_PANELS, type ToolPanelId } from "@shared/panels";
import { loadSetting, saveSetting } from "./settings";

/**
 * Layouts at two levels.
 *
 * The window: the tool panels (parts, preview, colours, tree, properties, info, render)
 * around one Documents panel. Arranged with dockview and saved once.
 *
 * Inside the Documents panel, each open document has a tab, and its 3D views
 * share the tab in a grid with no tabs of their own (see DocumentViews.vue).
 * The presets lay out that grid; changes to a preset's arrangement (moved,
 * added, resized views) are kept per preset, so switching back finds it as
 * you left it, and a new document starts with it.
 */
export type LayoutPreset = "single" | "top-side";

export const LAYOUT_PRESETS: { id: LayoutPreset; label: string; title: string }[] = [
  { id: "single", label: "Single", title: "One 3D view" },
  { id: "top-side", label: "Top + Side", title: "The 3D view, with views that start from the top and the side" },
];

/** A 3D view's params in a document's grid. */
export interface ViewParams {
  start: ViewStart;
  /** Orthographic rather than perspective (the Top and Side views start so). */
  ortho?: boolean;
  /** Its name, shown in the view's corner (the handle to move it by). */
  title: string;
}

export const DOCUMENTS_PANEL = "documents";
/** Saved window layouts before documents had tabs are left behind: they held the views. */
const WINDOW_KEY = "bricked.layout.v2";
/** Set once the Properties panel has been added to a saved layout, so closing it keeps it closed. */
const PROPERTIES_ADDED_KEY = "bricked.layout.properties";
/** Likewise the Parts List panel. */
const PARTS_LIST_ADDED_KEY = "bricked.layout.partslist";
const viewsKey = (p: LayoutPreset) => `bricked.views.v1.${p}`;

// ---- The window ------------------------------------------------------------------

/** Lays out the window as it starts. */
export function buildWindow(a: DockviewApi) {
  a.clear();
  a.addPanel({ id: DOCUMENTS_PANEL, component: DOCUMENTS_PANEL, title: "Documents" });
  a.addPanel({
    id: "library",
    component: "library",
    title: "Parts",
    position: { referencePanel: DOCUMENTS_PANEL, direction: "left" },
    initialWidth: 300,
  });
  addPreview(a);
  a.addPanel({
    id: "colours",
    component: "colours",
    title: "Colours",
    position: { referencePanel: "preview", direction: "below" },
    initialHeight: 260,
  });
  a.addPanel({
    id: "tree",
    component: "tree",
    title: "Model Tree",
    position: { referencePanel: DOCUMENTS_PANEL, direction: "right" },
    initialWidth: 300,
  });
  addProperties(a);
  a.addPanel({ id: "info", component: "info", title: "Info", position: { referencePanel: "properties", direction: "below" } });
  a.addPanel({ id: "render", component: "render", title: "Render", position: { referencePanel: "info", direction: "within" } });
  addPartsList(a);
  a.getPanel("info")?.api.setActive();

  // The left column: parts list on top, then the preview, then colours.
  // Sizing a group moves the sash shared with its neighbour, so: parts list, then colours; the preview gets the rest.
  a.getPanel("library")?.group.api.setSize({ height: Math.max(200, a.height - 240 - 260) });
  a.getPanel("colours")?.group.api.setSize({ height: 240 });
  settleDocuments(a);
}

/** The selection's Properties, under the model tree (or beside the documents, if the tree was closed). */
export function addProperties(a: DockviewApi) {
  a.addPanel({
    id: "properties",
    component: "properties",
    title: "Properties",
    position: a.getPanel("tree") ? { referencePanel: "tree", direction: "below" } : { referencePanel: DOCUMENTS_PANEL, direction: "right" },
    initialHeight: 230,
  });
}

/** The Parts List, a tab beside Info (or beside the documents, if Info was closed). */
export function addPartsList(a: DockviewApi) {
  const info = a.getPanel("info") ?? a.getPanel("render");
  a.addPanel({
    id: "partslist",
    component: "partslist",
    title: "Parts List",
    position: info ? { referencePanel: info.id, direction: "within" } : { referencePanel: DOCUMENTS_PANEL, direction: "right" },
    inactive: true,
  });
}

/** The part preview, under the parts list. */
export function addPreview(a: DockviewApi) {
  a.addPanel({
    id: "preview",
    component: "preview",
    title: "Part",
    position: a.getPanel("library") ? { referencePanel: "library", direction: "below" } : undefined,
    initialHeight: 240,
  });
}

type Direction = "left" | "right" | "above" | "below" | "within";

/**
 * Where a closed panel goes back: beside the first of these panels that is
 * open, else at the side of the documents where it starts.
 */
const HOMES: Record<ToolPanelId, [string, Direction][]> = {
  library: [
    ["preview", "above"],
    ["colours", "above"],
    [DOCUMENTS_PANEL, "left"],
  ],
  preview: [
    ["library", "below"],
    ["colours", "above"],
    [DOCUMENTS_PANEL, "left"],
  ],
  colours: [
    ["preview", "below"],
    ["library", "below"],
    [DOCUMENTS_PANEL, "left"],
  ],
  tree: [
    ["properties", "above"],
    ["info", "above"],
    ["render", "above"],
    ["partslist", "above"],
    [DOCUMENTS_PANEL, "right"],
  ],
  properties: [
    ["tree", "below"],
    ["info", "above"],
    ["render", "above"],
    ["partslist", "above"],
    [DOCUMENTS_PANEL, "right"],
  ],
  info: [
    ["render", "within"],
    ["partslist", "within"],
    ["properties", "below"],
    ["tree", "below"],
    [DOCUMENTS_PANEL, "right"],
  ],
  render: [
    ["info", "within"],
    ["partslist", "within"],
    ["properties", "below"],
    ["tree", "below"],
    [DOCUMENTS_PANEL, "right"],
  ],
  partslist: [
    ["info", "within"],
    ["render", "within"],
    ["properties", "below"],
    ["tree", "below"],
    [DOCUMENTS_PANEL, "right"],
  ],
};

/** View > Panels: closes tool panel `id` if it is open, else puts it back where it belongs, in front. */
export function togglePanel(a: DockviewApi, id: ToolPanelId) {
  const open = a.getPanel(id);
  if (open) return void open.api.close();
  const [reference, direction] = HOMES[id].find(([ref]) => a.getPanel(ref)) ?? [DOCUMENTS_PANEL, "right"];
  const beside = direction === "left" || direction === "right";
  a.addPanel({
    id,
    component: id,
    title: TOOL_PANELS.find((p) => p.id === id)!.title,
    position: { referencePanel: reference, direction },
    // A new column next to the documents gets a usual width; a new row shares its column.
    ...(beside && reference === DOCUMENTS_PANEL ? { initialWidth: 300 } : {}),
  });
  a.getPanel(id)?.api.setActive();
}

/** The tool panels open now. */
export function openPanels(a: DockviewApi): ToolPanelId[] {
  return TOOL_PANELS.filter((p) => a.getPanel(p.id)).map((p) => p.id);
}

/**
 * The Documents panel has its own tabs (one per document): its group shows
 * no dockview tab, and other panels can't be dropped into it (they would
 * bring the tab bar back). It can still be docked beside them.
 */
function settleDocuments(a: DockviewApi) {
  const group = a.getPanel(DOCUMENTS_PANEL)?.group;
  if (!group) return;
  group.header.hidden = true;
  group.locked = "no-drop-target";
}

/** Shows the window as it was last left, else as it starts. */
export function loadWindow(a: DockviewApi) {
  const saved = localStorage.getItem(WINDOW_KEY);
  try {
    if (saved) a.fromJSON(JSON.parse(saved));
    else buildWindow(a);
  } catch {
    buildWindow(a);
  }
  const docs = a.getPanel(DOCUMENTS_PANEL);
  // Alone in its group, or the layout is from something else.
  if (!docs || docs.group.panels.length > 1) buildWindow(a);
  if (!a.getPanel("preview")) {
    addPreview(a);
    a.getPanel("preview")?.group.api.setSize({ height: 260 });
  }
  // Layouts saved before there was a Properties panel get one.
  if (!a.getPanel("properties") && !localStorage.getItem(PROPERTIES_ADDED_KEY)) {
    addProperties(a);
    a.getPanel("properties")?.group.api.setSize({ height: 230 });
  }
  localStorage.setItem(PROPERTIES_ADDED_KEY, "1");
  // And a Parts List.
  if (!a.getPanel("partslist") && !localStorage.getItem(PARTS_LIST_ADDED_KEY)) addPartsList(a);
  localStorage.setItem(PARTS_LIST_ADDED_KEY, "1");
  settleDocuments(a);
}

export function saveWindow(a: DockviewApi) {
  localStorage.setItem(WINDOW_KEY, JSON.stringify(a.toJSON()));
}

// ---- A document's views ---------------------------------------------------------------

/** The preset new documents start with: the last one chosen. */
export function lastPreset(): LayoutPreset {
  return loadSetting("layoutPreset");
}

export function rememberPreset(p: LayoutPreset) {
  saveSetting("layoutPreset", p);
}

/** Lays out a preset's views as it starts. */
export function buildViews(g: GridviewApi, preset: LayoutPreset) {
  g.clear();
  g.addPanel({ id: "viewport", component: "view", params: { start: "default", title: "3D View" } satisfies ViewParams });
  if (preset === "top-side") {
    // The 3D view on the left; top over side on the right.
    g.addPanel({
      id: "view-top",
      component: "view",
      params: { start: "top", ortho: true, title: "Top" } satisfies ViewParams,
      position: { referencePanel: "viewport", direction: "right" },
    });
    g.addPanel({
      id: "view-side",
      component: "view",
      params: { start: "side", ortho: true, title: "Side" } satisfies ViewParams,
      position: { referencePanel: "view-top", direction: "below" },
    });
    g.getPanel("view-top")?.api.setSize({ width: Math.round(g.width * 0.4) });
  }
}

/** A preset's arrangement as last left (in any document), if there is one. */
export function savedViews(preset: LayoutPreset): SerializedGridviewComponent | null {
  try {
    const saved = localStorage.getItem(viewsKey(preset));
    return saved ? (JSON.parse(saved) as SerializedGridviewComponent) : null;
  } catch {
    return null;
  }
}

export function saveViews(preset: LayoutPreset, layout: SerializedGridviewComponent) {
  localStorage.setItem(viewsKey(preset), JSON.stringify(layout));
}

export function forgetViews(preset: LayoutPreset) {
  localStorage.removeItem(viewsKey(preset));
}

/** Shows an arrangement, or the preset as it starts if there is none (or it doesn't load). */
export function loadViews(g: GridviewApi, preset: LayoutPreset, layout: SerializedGridviewComponent | null) {
  try {
    if (layout) g.fromJSON(layout);
  } catch {
    layout = null;
  }
  if (!layout || !g.panels.length) buildViews(g, preset);
}

/** Where a view goes next to another: beside it, or in its place (the two swap). */
export type ViewDrop = "left" | "right" | "above" | "below" | "swap";

/** Another 3D view, next to `beside` (by default to its right). Its id. */
export function addView(g: GridviewApi, beside?: string, direction: Exclude<ViewDrop, "swap"> = "right", start: ViewStart = "default") {
  let n = 2;
  while (g.getPanel(`view-${n}`)) n++;
  const id = `view-${n}`;
  const ref = beside && g.getPanel(beside) ? beside : g.panels[0]?.id;
  g.addPanel({
    id,
    component: "view",
    params: { start, title: `3D View ${n}` } satisfies ViewParams,
    position: ref ? { referencePanel: ref, direction } : undefined,
  });
  return id;
}

/**
 * Moves view `id` next to view `target`, or swaps the two. A moved view
 * takes half of the target's room; a swap keeps both places' sizes.
 */
export function moveView(g: GridviewApi, id: string, target: string, where: ViewDrop) {
  const panel = g.getPanel(id);
  if (!panel || id === target || !g.getPanel(target)) return;
  if (where === "swap") return void g.fromJSON(swapLeaves(g.toJSON(), id, target));
  const params = panel.params as unknown as ViewParams;
  g.removePanel(panel);
  g.addPanel({ id, component: "view", params, position: { referencePanel: target, direction: where } });
}

interface Leaf {
  type: "leaf";
  data: { id: string };
}
interface Branch {
  type: "branch";
  data: (Leaf | Branch)[];
}

/** The layout with views `a` and `b` in each other's places. */
export function swapLeaves(layout: SerializedGridviewComponent, a: string, b: string): SerializedGridviewComponent {
  const copy = JSON.parse(JSON.stringify(layout)) as SerializedGridviewComponent;
  const leaves: Leaf[] = [];
  const walk = (n: Leaf | Branch) => (n.type === "leaf" ? leaves.push(n) : n.data.forEach(walk));
  walk(copy.grid.root as unknown as Leaf | Branch);
  const la = leaves.find((l) => l.data.id === a);
  const lb = leaves.find((l) => l.data.id === b);
  if (la && lb) [la.data, lb.data] = [lb.data, la.data];
  return copy;
}

export const VIEW_GRID_ORIENTATION = Orientation.HORIZONTAL;
