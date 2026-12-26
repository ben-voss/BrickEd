// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { ContextMenuParams, MenuItemConstructorOptions } from "electron";

/**
 * The right-click menu for text: Electron shows none of its own. In a text
 * field, Undo, Redo, Cut, Copy, Paste and Select All, each enabled as the
 * field allows; on other selected text, Copy. Elsewhere none (the page's own
 * menus are drawn in the page). The items are Electron's roles, which act on
 * the focused field as the browser's own menu would.
 */
export function textMenuTemplate(p: Pick<ContextMenuParams, "isEditable" | "selectionText" | "editFlags">): MenuItemConstructorOptions[] {
  const f = p.editFlags;
  if (p.isEditable)
    return [
      { role: "undo", enabled: f.canUndo },
      { role: "redo", enabled: f.canRedo },
      { type: "separator" },
      { role: "cut", enabled: f.canCut },
      { role: "copy", enabled: f.canCopy },
      { role: "paste", enabled: f.canPaste },
      { type: "separator" },
      { role: "selectAll", enabled: f.canSelectAll },
    ];
  if (p.selectionText.trim()) return [{ role: "copy", enabled: f.canCopy }];
  return [];
}
