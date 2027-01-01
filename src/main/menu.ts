// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { app, BrowserWindow, Menu, shell, type MenuItemConstructorOptions } from "electron";
import type { MenuCommand, MenuState } from "@shared/ipc";
import { groupExamples, type ExampleEntry } from "@shared/examples";
import { TOOL_PANELS, panelCommand } from "@shared/panels";

const isMac = process.platform === "darwin";
/**
 * Reload and Toggle Developer Tools: in development only, or with BRICKED_DEVTOOLS=1 (to look
 * into a problem in a released build). Reloading would throw away the open documents unasked.
 */
const developer = () => !app.isPackaged || process.env.BRICKED_DEVTOOLS === "1";

export interface MenuActions {
  send(command: MenuCommand): void;
  newWindow(): void;
  open(): void;
  preferences(): void;
  openExample(entry: ExampleEntry): void;
  /** Check for Updates…, and whether the app looks by itself: absent where there are no updates (not packaged). */
  updates?: { check(): void; automatic: boolean; setAutomatic(on: boolean): void } | null;
}

/**
 * The application menu: File, Edit, Model, View, Steps, Window and Help. Document commands go to the focused window's renderer.
 *
 * Delete and the arrow keys have no accelerators here: the renderer handles
 * them, so they keep working in text fields.
 */
export function buildMenu(actions: MenuActions, examples: readonly ExampleEntry[] = []): void {
  built = { actions, examples };
  render();
}

let built: { actions: MenuActions; examples: readonly ExampleEntry[] } | null = null;
/** The focused window's (see setMenuState); null when there is no window. */
let state: MenuState | null = {};

/**
 * Enables and checks the items to match the focused window's document, so
 * items with nothing to act on are greyed out. The menu is built again, as
 * Windows and Linux don't redraw an item changed in place. Null: no window is
 * open, and only New (which opens one) is enabled of the window's commands.
 */
export function setMenuState(next: MenuState | null): void {
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  render();
}

/** A command's state: enabled unless the window says otherwise (or there is no window). */
const stateOf = (command: MenuCommand) => (state ? (state[command] ?? { enabled: true }) : { enabled: command === "new" });

function render(): void {
  if (!built) return;
  const { actions, examples } = built;
  const item = (label: string, command: MenuCommand, accelerator?: string): MenuItemConstructorOptions => {
    const { enabled, checked } = stateOf(command);
    return {
      id: command,
      label,
      accelerator,
      enabled,
      ...(checked === undefined ? {} : { type: "checkbox" as const, checked }),
      click: () => actions.send(command),
    };
  };
  /** Cut, Copy and Paste keep their roles (they act on text fields too), enabled as the window says. */
  const role = (r: "cut" | "copy" | "paste"): MenuItemConstructorOptions => ({ role: r, id: r, enabled: stateOf(r).enabled });
  /** Check for Updates… and its setting: under About in the app menu on a Mac, else in Help. */
  const updates = actions.updates;
  const updateItems: MenuItemConstructorOptions[] = updates
    ? [
        { label: "Check for Updates…", click: () => updates.check() },
        {
          label: "Check for Updates Automatically",
          type: "checkbox",
          checked: updates.automatic,
          click: (i) => updates.setAutomatic(i.checked),
        },
      ]
    : [];

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              item(`About ${app.name}`, "about"),
              ...updateItems,
              { type: "separator" },
              { label: "Settings…", accelerator: "CommandOrControl+,", click: () => actions.preferences() },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: "File",
      submenu: [
        item("New", "new", "CommandOrControl+N"),
        { label: "New Window", accelerator: "Shift+CommandOrControl+N", click: () => actions.newWindow() },
        { type: "separator" },
        { label: "Open…", accelerator: "CommandOrControl+O", click: () => actions.open() },
        { label: "Open Recent", role: "recentDocuments", submenu: [{ label: "Clear Recently Opened", role: "clearRecentDocuments" }] },
        { label: "Open Example", submenu: exampleMenu(examples, actions), enabled: examples.length > 0 },
        { type: "separator" },
        item("Close", "close", "CommandOrControl+W"),
        item("Save", "save", "CommandOrControl+S"),
        item("Save As…", "save-as", "Shift+CommandOrControl+S"),
        { type: "separator" },
        item("Export Image…", "export-image", "Shift+CommandOrControl+E"),
        {
          label: "Export 3D Model",
          submenu: [item("glTF Binary (.glb)…", "export-gltf"), item("Wavefront OBJ…", "export-obj")],
        },
        {
          label: "Export Parts List",
          submenu: [item("CSV…", "export-parts-csv"), item("BrickLink Wanted List…", "export-bricklink")],
        },
        item("Export Studio Model (.io)…", "export-studio"),
        item("Export Instructions…", "export-instructions"),
        { type: "separator" },
        ...(isMac
          ? []
          : [
              { label: "Settings…", accelerator: "CommandOrControl+,", click: () => actions.preferences() } as MenuItemConstructorOptions,
              { type: "separator" } as const,
            ]),
        isMac ? { label: "Close Window", role: "close", accelerator: "Shift+CommandOrControl+W" } : { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        item("Undo", "undo", "CommandOrControl+Z"),
        item("Redo", "redo", "Shift+CommandOrControl+Z"),
        { type: "separator" },
        role("cut"),
        role("copy"),
        role("paste"),
        item("Delete", "delete"),
        { type: "separator" },
        item("Select All", "select-all", "CommandOrControl+A"),
        item("Select None", "select-none", "Shift+CommandOrControl+A"),
        item("Invert Selection", "select-invert", "CommandOrControl+I"),
        { ...item("Select Connected", "select-connected", "C"), registerAccelerator: false },
        { type: "separator" },
        item("Select Same Colour", "select-same-colour"),
        item("Select Same Part", "select-same-part"),
        item("Select Same Part and Colour", "select-same-both"),
        { type: "separator" },
        { ...item("Pick Pivot Point", "pick-pivot", "P"), registerAccelerator: false },
        { ...item("Clear Pivot Point", "clear-pivot", "Alt+P"), registerAccelerator: false },
      ],
    },
    {
      label: "Model",
      submenu: [
        item("New Submodel", "submodel-new"),
        item("Move Selection to New Submodel", "submodel-from-selection", "CommandOrControl+G"),
        item("Inline Submodel", "submodel-inline", "Shift+CommandOrControl+G"),
        { type: "separator" },
        item("Replace with Fewer Parts…", "replace-parts"),
        item("Replace Substitute Parts…", "replace-substitutes"),
        item("Straighten Rotations", "straighten-rotations"),
      ],
    },
    {
      label: "View",
      submenu: [
        { ...item("Frame Selection", "frame-selection", "F"), registerAccelerator: false },
        { ...item("Frame Model", "frame", "Shift+F"), registerAccelerator: false },
        { ...item("Orthographic", "toggle-orthographic", "O"), registerAccelerator: false },
        { type: "separator" },
        // The keys work in the views; shown here, not registered (a plain H would stop typing it in fields).
        { ...item("Hide Selected", "hide-selected", "H"), registerAccelerator: false },
        { ...item("Hide Others", "hide-others", "Shift+H"), registerAccelerator: false },
        { ...item("Show All", "show-all", "Alt+H"), registerAccelerator: false },
        { type: "separator" },
        item("Single View", "layout-single"),
        item("Top and Side Views", "layout-top-side"),
        item("Add 3D View", "add-view"),
        { label: "Panels", submenu: TOOL_PANELS.map((p) => item(p.title, panelCommand(p.id))) },
        item("Reset Layout", "reset-layout"),
        ...(developer() ? [{ type: "separator" } as const, { role: "reload" } as const, { role: "toggleDevTools" } as const] : []),
        // On a Mac the system adds Enter Full Screen to the View menu itself: ours would be a second one.
        ...(isMac ? [] : [{ type: "separator" } as const, { role: "togglefullscreen" } as const]),
      ],
    },
    {
      label: "Steps",
      submenu: [
        item("Show All Steps", "steps-all"),
        item("First Step", "step-first"),
        // [ and ] work in the views; not registered, so they can still be typed in text fields.
        { ...item("Previous Step", "step-previous", "["), registerAccelerator: false },
        { ...item("Next Step", "step-next", "]"), registerAccelerator: false },
        item("Last Step", "step-last"),
        { type: "separator" },
        item("Insert Step After", "step-insert-after"),
        item("Insert Step Before", "step-insert-before"),
        item("Remove Step", "step-remove"),
        { type: "separator" },
        item("Move Selection to This Step", "step-move-here"),
        item("Move Selection to Previous Step", "step-move-previous"),
        item("Move Selection to Next Step", "step-move-next"),
        { type: "separator" },
        item("Fade Earlier Steps", "step-fade"),
        item("Number Submodel Steps 1.1, 1.2…", "step-numbering"),
      ],
    },
    { role: "windowMenu" },
    {
      // On a Mac, the Help menu also gets the system's search field.
      role: "help",
      submenu: [
        item(`${app.name} Help`, "help", "F1"),
        item("Keyboard and Mouse", "help-keys"),
        item("Start Page", "start-page"),
        { type: "separator" },
        { label: "LDraw.org", click: () => void shell.openExternal("https://www.ldraw.org/") },
        // On a Mac, About is in the app menu.
        ...(isMac ? [] : [{ type: "separator" } as const, ...updateItems, item(`About ${app.name}`, "about")]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** File > Open Example: one submenu per folder (or the models themselves when there is only one folder). */
function exampleMenu(examples: readonly ExampleEntry[], actions: MenuActions): MenuItemConstructorOptions[] {
  const groups = groupExamples(examples);
  const items = (g: (typeof groups)[number]) =>
    g.items.map(({ entry, name }) => ({ label: name, click: () => actions.openExample(entry) }));
  if (groups.length === 1) return items(groups[0]);
  return groups.map((g) => ({ label: g.name, submenu: items(g) }));
}

export const focusedWindow = () => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
