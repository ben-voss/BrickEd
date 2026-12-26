// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { ContextMenuParams } from "electron";
import { textMenuTemplate } from "../../src/main/textMenu";

const flags = (on: Partial<ContextMenuParams["editFlags"]> = {}): ContextMenuParams["editFlags"] => ({
  canUndo: false,
  canRedo: false,
  canCut: false,
  canCopy: false,
  canPaste: false,
  canDelete: false,
  canSelectAll: false,
  canEditRichly: false,
  ...on,
});
const roles = (t: ReturnType<typeof textMenuTemplate>) => t.filter((i) => i.type !== "separator").map((i) => [i.role, i.enabled]);

describe("the right-click menu for text", () => {
  it("in a text field: the editing roles, each enabled as the field allows", () => {
    const t = textMenuTemplate({ isEditable: true, selectionText: "", editFlags: flags({ canPaste: true, canSelectAll: true }) });
    expect(roles(t)).toEqual([
      ["undo", false],
      ["redo", false],
      ["cut", false],
      ["copy", false],
      ["paste", true],
      ["selectAll", true],
    ]);
  });
  it("on selected text elsewhere: Copy", () => {
    const t = textMenuTemplate({ isEditable: false, selectionText: "3001", editFlags: flags({ canCopy: true }) });
    expect(roles(t)).toEqual([["copy", true]]);
  });
  it("anywhere else: none (the page draws its own)", () => {
    expect(textMenuTemplate({ isEditable: false, selectionText: "  ", editFlags: flags() })).toEqual([]);
  });
});
