// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { altKey, cmdKey, type MenuEntry, type MenuItem } from "./contextMenu";
import type { useEditorStore } from "./stores/editor";

type Store = ReturnType<typeof useEditorStore>;

/**
 * The right-click items for the selection, shared by the views and the model
 * tree. Run them after the right-click has selected what it was on. `at` is
 * where a paste lands (a view's right-click), else under the pointer. `hide`
 * replaces the Hide item (the model tree's, for its row). `edit: false` leaves
 * out Edit Submodel (the tree's submodel rows have their own).
 */
export function selectionItems(
  store: Store,
  opts: { at?: { clientX: number; clientY: number }; hide?: MenuItem; edit?: boolean } = {},
): MenuEntry[] {
  const ed = store.editor;
  if (!ed) return [];
  const n = store.selection.length;
  const none = n === 0;
  const cmd = (c: Parameters<Store["command"]>[0]) => () => store.command(c);
  const sub = store.selectedSubmodels === 1 && n === 1 ? store.selection[0] : null;
  const shown = store.currentStep;
  return [
    ...(sub !== null && opts.edit !== false ? [{ label: "Edit Submodel", run: () => ed.enterSubmodel(sub) }, "-" as const] : []),
    { label: "Cut", shortcut: cmdKey("X"), run: cmd("cut"), disabled: none },
    { label: "Copy", shortcut: cmdKey("C"), run: cmd("copy"), disabled: none },
    { label: "Paste", shortcut: cmdKey("V"), run: () => void store.pasteParts(opts.at) },
    {
      label: ed.pathPoint ? "Delete Point" : n > 1 ? `Delete ${n} Parts` : "Delete",
      shortcut: "Del",
      run: cmd("delete"),
      disabled: none,
      danger: !none,
    },
    "-",
    opts.hide ?? { label: "Hide", shortcut: "H", run: cmd("hide-selected"), disabled: none },
    { label: "Hide Others", shortcut: "⇧H", run: cmd("hide-others"), disabled: none },
    { label: "Show All", shortcut: altKey("H"), run: cmd("show-all"), disabled: store.hiddenCount === 0 },
    "-",
    none
      ? { label: "Frame Model", shortcut: "⇧F", run: cmd("frame") }
      : { label: "Frame Selection", shortcut: "F", run: cmd("frame-selection") },
    { label: "Select Connected", shortcut: "C", run: cmd("select-connected"), disabled: none },
    { label: "Select Same Colour", run: cmd("select-same-colour"), disabled: none },
    { label: "Select Same Part", run: cmd("select-same-part"), disabled: none },
    none
      ? { label: "Select All", shortcut: cmdKey("A"), run: cmd("select-all") }
      : { label: "Select None", shortcut: cmdKey("A", true), run: cmd("select-none") },
    "-",
    ...(n > 1 ? [{ label: "Replace with Fewer Parts…", run: cmd("replace-parts") }, "-" as const] : []),
    { label: "Move to New Submodel", shortcut: cmdKey("G"), run: cmd("submodel-from-selection"), disabled: none },
    ...(store.selectedSubmodels > 0
      ? [
          {
            label: store.selectedSubmodels > 1 ? "Inline Submodels" : "Inline Submodel",
            shortcut: cmdKey("G", true),
            run: cmd("submodel-inline"),
          },
        ]
      : []),
    ...(none ? [{ label: "New Submodel", run: cmd("submodel-new") }] : []),
    ...(none || store.stepCount < 2
      ? []
      : [
          "-" as const,
          ...(shown !== null ? [{ label: "Move to This Step", run: cmd("step-move-here") }] : []),
          { label: "Move to Previous Step", run: cmd("step-move-previous") },
          { label: "Move to Next Step", run: cmd("step-move-next") },
        ]),
    ...(store.context.length ? ["-" as const, { label: "Stop Editing Submodel", run: () => ed.leaveSubmodel() }] : []),
  ];
}

/** Moving the selection to the top or bottom of its step: enabled only when it is all in one step. Last in the menus. */
export function stepEdgeItems(store: Store): MenuEntry[] {
  const ed = store.editor;
  if (!ed) return [];
  const oneStep = ed.selectionStep() !== null;
  return [
    { label: "Move to Top of Step", disabled: !oneStep, run: () => ed.moveSelectionInStep("top") },
    { label: "Move to Bottom of Step", disabled: !oneStep, run: () => ed.moveSelectionInStep("bottom") },
  ];
}
