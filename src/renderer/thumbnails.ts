// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { PartModels } from "@render/parts/PartModels";
import { PartThumbnails } from "@render/parts/PartThumbnails";
import { LIBRARY_BASE } from "@shared/ipc";
import type { ColorDef } from "@core/types";

/**
 * The window's library part models (shared by the thumbnails and the part
 * preview), the thumbnail renderer, both made on first use, and one shared
 * IntersectionObserver that tells each thumbnail when it scrolls into view.
 */

let models: PartModels | null = null;
let renderer: PartThumbnails | null = null;
let colourList: ColorDef[] | null = null;

export function partModels(colours: ColorDef[]): PartModels {
  models ??= new PartModels(LIBRARY_BASE);
  if (colours !== colourList) models.setColours((colourList = colours));
  return models;
}

export function thumbnails(colours: ColorDef[]): PartThumbnails {
  // Twice the largest size shown, for high-DPI screens.
  renderer ??= new PartThumbnails(partModels(colours), 192);
  partModels(colours);
  return renderer;
}

/** Drops the part models and thumbnails (the library changed); the next use starts afresh. */
export function resetPartGraphics() {
  renderer?.dispose();
  models?.dispose();
  renderer = models = null;
  colourList = null;
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    renderer?.dispose();
    models?.dispose();
  });
}

type Visibility = (visible: boolean) => void;
const watchers = new WeakMap<Element, Visibility>();
let observer: IntersectionObserver | null = null;

/** Calls `onChange` as `el` scrolls in and out of view (with a margin, so thumbnails are ready as they arrive). */
export function watchVisibility(el: Element, onChange: Visibility): () => void {
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) watchers.get(e.target)?.(e.isIntersecting);
    },
    { rootMargin: "200px 0px" },
  );
  watchers.set(el, onChange);
  observer.observe(el);
  return () => {
    observer?.unobserve(el);
    watchers.delete(el);
  };
}
