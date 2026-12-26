// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { nextTick, onBeforeUnmount, ref, watch, type Ref } from "vue";

/**
 * A popover's open state, for a button that opens it under itself: closed
 * by a click outside `root` (the button and the popover) or by Escape (which
 * closes only the popover, not whatever else Escape would do). Given the
 * popover itself, it is placed in the window, not the panel: under the
 * button, its right edge at the button's, moved sideways to stay inside the
 * window, and not cut off by a narrow panel.
 */
export function usePopover(root: Ref<HTMLElement | undefined>, popover?: Ref<HTMLElement | undefined>) {
  const open = ref(false);
  const place = () => {
    const el = popover?.value;
    const at = root.value;
    if (!el || !at) return;
    const b = at.getBoundingClientRect();
    const margin = 4;
    const width = el.offsetWidth;
    const left = Math.max(margin, Math.min(b.right - width, window.innerWidth - margin - width));
    Object.assign(el.style, { position: "fixed", top: `${b.bottom + 4}px`, left: `${left}px`, right: "auto" });
  };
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
      window.addEventListener("resize", place);
      void nextTick(place);
    } else {
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", place);
    }
  });
  onBeforeUnmount(() => (open.value = false));
  return open;
}
