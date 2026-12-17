// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { shallowRef } from "vue";

/**
 * The right-click menu: one for the whole window (components/ContextMenu.vue
 * draws it). Whatever was right-clicked builds its items and opens it at the
 * pointer.
 */
export interface MenuItem {
  label: string;
  run?: () => void;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  /** Shown in red: it deletes something. */
  danger?: boolean;
}
export type MenuEntry = MenuItem | "-";

export interface OpenMenu {
  x: number;
  y: number;
  items: MenuEntry[];
}

export const contextMenu = shallowRef<OpenMenu | null>(null);

/** Opens the menu at the pointer (or a point), unless it would be empty. Stops the browser's own menu. */
export function openContextMenu(
  e: { clientX: number; clientY: number; type?: string; preventDefault?: () => void; stopPropagation?: () => void },
  items: MenuEntry[],
) {
  e.preventDefault?.();
  // A contextmenu event goes no further (no other menu for it). The views open the menu on the right button's
  // release instead, and that must go on to the document, where the orbit controls end the right-drag pan it began.
  if (e.type === "contextmenu") e.stopPropagation?.();
  // No separators at either end, or two in a row (from sections left out).
  const tidy = items.filter((x, i, a) => x !== "-" || (i > 0 && a[i - 1] !== "-"));
  while (tidy.at(-1) === "-") tidy.pop();
  if (!tidy.length) return;
  contextMenu.value = { x: e.clientX, y: e.clientY, items: tidy };
}

export function closeContextMenu() {
  contextMenu.value = null;
}

const mac = typeof navigator !== "undefined" && navigator.platform.startsWith("Mac");
/** A ⌘ shortcut as shown: "⇧⌘S" on a Mac, "Ctrl+Shift+S" elsewhere. */
export const cmdKey = (k: string, shift = false) => (mac ? `${shift ? "⇧" : ""}⌘${k}` : `Ctrl+${shift ? "Shift+" : ""}${k}`);
/** A shortcut with ⌥ as shown: "⌥H", or "Alt+H". */
export const altKey = (k: string) => (mac ? `⌥${k}` : `Alt+${k}`);
