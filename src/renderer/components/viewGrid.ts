// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { InjectionKey, Ref } from "vue";

/** What a document's grid of views (DocumentViews) gives each of its views (ViewSlot). */
export interface ViewGridContext {
  docId: string;
  /** How many views the grid has. */
  count: Ref<number>;
  /** The view being dragged, if one is. */
  dragging: Ref<string | null>;
  /** Starts dragging a view by its name. */
  startDrag(id: string, e: PointerEvent): void;
}

export const VIEW_GRID: InjectionKey<ViewGridContext> = Symbol("view-grid");
