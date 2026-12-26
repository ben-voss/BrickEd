// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { onBeforeUnmount, ref, watch, type Ref } from "vue";

/**
 * A popover's open state, for a button that opens it under itself: closed
 * by a click outside `root` (the button and the popover) or by Escape (which
 * closes only the popover, not whatever else Escape would do).
 */
export function usePopover(root: Ref<HTMLElement | undefined>) {
  const open = ref(false);
  const onOutside = (e: PointerEvent) => {
    if (!root.value?.contains(e.target as Node)) open.value = false;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    open.value = false;
  };
  watch(open, (o) => {
    if (o) {
      window.addEventListener("pointerdown", onOutside, true);
      window.addEventListener("keydown", onKey, true);
    } else {
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKey, true);
    }
  });
  onBeforeUnmount(() => (open.value = false));
  return open;
}
