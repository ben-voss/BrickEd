// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The keys and mouse actions, for Help > Keyboard and Mouse. They are written
 * as on a Mac (⌘ ⌥ ⌃ ⇧) and shown in Windows and Linux form elsewhere: ⌘ and
 * ⌃ become Ctrl, ⌥ Alt, ⇧ Shift. Where the platforms differ in more than the
 * names of the keys, an entry gives both. docs/input-and-shortcuts.md is the
 * full account; keep the two in step.
 */
export interface Shortcut {
  /** As on a Mac; alternatives separated by " or ". */
  mac: string;
  /** On Windows and Linux, where it isn't just `mac` with the keys renamed. */
  other?: string;
  action: string;
  /** Electron or browser only. */
  only?: "electron" | "web";
}
export interface ShortcutGroup {
  title: string;
  note?: string;
  items: Shortcut[];
}

export const SHORTCUTS: ShortcutGroup[] = [
  {
    title: "In a 3D view",
    note: "These go to the active view: the last one clicked. ⇧ means more (with a move or turn: everything connected to the selection comes too), ⌥ less or fine (a move or turn by an LDU or a degree).",
    items: [
      { mac: "← → ↑ ↓", action: "Move the selection, and what hangs off it by its joints, along the nearest grid axis" },
      { mac: "PgUp / PgDn", action: "Raise / lower the selection" },
      { mac: "R / E", action: "Turn about the vertical / the other way" },
      { mac: "T / Y", action: "Tilt / the other way" },
      {
        mac: "⇧ with a move or turn",
        other: "Shift with a move or turn",
        action: "Everything connected comes too: all it is joined to (a whole minifig) and what is stacked on that",
      },
      { mac: "⌥ with a move or turn", other: "Alt with a move or turn", action: "By an LDU or a degree, off the grid" },
      { mac: "C", action: "Select connected: all the selection is joined to (a whole minifig) and what is stacked on that" },
      { mac: "G", action: "Snap the selection to the grid" },
      { mac: "1 / 2 / 3", action: "Large, medium or small grid" },
      { mac: "H / ⇧H / ⌥H", action: "Hide the selection / hide the rest / show all" },
      { mac: "⌫ or ⌦", other: "Delete or Backspace", action: "Delete the selection" },
      { mac: "Esc", action: "Select none; again, stop editing the submodel" },
      { mac: "F / ⇧F", action: "Frame the selection (or the model, with nothing selected) / the whole model" },
      { mac: "P / ⌥P", action: "Pick a pivot point / clear it" },
      { mac: "O", action: "Perspective or orthographic" },
      { mac: "[ / ]", action: "Previous / next step" },
    ],
  },
  {
    title: "Mouse and trackpad",
    items: [
      { mac: "Click", action: "Select" },
      { mac: "⇧-click or ⌘-click", action: "Add to or take from the selection" },
      { mac: "Right-click or ⌃-click", other: "Right-click", action: "Menu of commands for what's under the pointer" },
      { mac: "Drag or ⌥-drag", action: "Orbit" },
      { mac: "Right-drag or ⌘-drag", other: "Right-drag or Ctrl-drag", action: "Pan" },
      { mac: "Scroll or pinch", other: "Scroll wheel", action: "Zoom" },
      { mac: "⇧-drag", action: "Box select: rightwards what's inside, leftwards what it touches" },
      { mac: "⇧⌥-drag", other: "Shift+Alt-drag or Ctrl+Shift-drag (Linux)", action: "Box: take out of the selection" },
      { mac: "Drag a selected part", action: "Move the selection, and what hangs off it by its joints: onto studs or a joint, else level" },
      {
        mac: "⇧ dragging a part or the gizmo",
        other: "Shift dragging a part or the gizmo",
        action: "Bring everything connected too: all it is joined to and what is stacked on that (held at the press or during the drag)",
      },
      { mac: "⌥ dragging a part", other: "Alt dragging a part", action: "Move it without snapping onto studs or joints" },
      { mac: "Double-click", action: "On a submodel: edit it. On a part: orbit about it" },
      { mac: "Double-click outside", action: "Stop editing the submodel" },
    ],
  },
  {
    title: "Files and editing",
    items: [
      { mac: "⌘N", action: "New document", only: "electron" },
      { mac: "⌘O", action: "Open…" },
      { mac: "⌘S / ⇧⌘S", action: "Save / Save As…" },
      { mac: "⌘W", action: "Close the document", only: "electron" },
      { mac: "⇧⌘E", action: "Export Image…" },
      { mac: "⌘Z", action: "Undo" },
      { mac: "⇧⌘Z or ⌘Y", action: "Redo" },
      { mac: "⌘X / ⌘C / ⌘V", action: "Cut / Copy / Paste" },
      { mac: "⌘A / ⇧⌘A", action: "Select all / none" },
      { mac: "⌘I", action: "Invert the selection" },
      { mac: "⌘G / ⇧⌘G", action: "Move to a new submodel / inline a submodel" },
      { mac: "⌘,", action: "Settings" },
      { mac: "F1", action: "Help" },
    ],
  },
];

const MODS: Record<string, string> = { "⌃": "Ctrl", "⌘": "Ctrl", "⇧": "Shift", "⌥": "Alt" };
const ORDER = ["Ctrl", "Shift", "Alt"];

/** A Mac key combination in Windows and Linux form: "⇧⌘S" → "Ctrl+Shift+S", "⇧-click" → "Shift-click". */
export function toOther(mac: string): string {
  return mac.replace(/([⌃⌥⇧⌘]+)(\S*)/g, (_m, mods: string, rest: string) => {
    const names = [...new Set([...mods].map((c) => MODS[c]))].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    if (!rest) return names.join("+");
    return rest.startsWith("-") ? `${names.join("+")}${rest}` : `${names.join("+")}+${rest}`;
  });
}

export const isMac = typeof navigator !== "undefined" && navigator.platform.startsWith("Mac");

/** An entry's keys for this platform, split into its alternatives (" or "). */
export function keysOf(s: Shortcut, mac = isMac): string[] {
  return (mac ? s.mac : (s.other ?? toOther(s.mac))).split(" or ");
}
