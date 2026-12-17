// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { ColorDef } from "@core/types";
import { thumbnails } from "./thumbnails";

/** MIME type of a part dragged from the part library onto the viewport; the data is the part's file name. */
export const PART_DRAG_TYPE = "application/x-bricked-part";

/** The drag picture's size (CSS pixels). */
const DRAG_SIZE = 96;

/**
 * The picture shown under the pointer while a part is dragged: the part
 * alone (its thumbnail, drawn on a transparent background), not the row or
 * caption it was dragged from. The browser takes the picture as the drag
 * starts, so it must be decoded by then: `preparePartDrag` draws it ahead
 * (when a part is pressed, or picked), into an image kept in the page.
 */
let image: HTMLImageElement | null = null;
let ready: string | null = null;
let wanted: string | null = null;

function dragImage(): HTMLImageElement {
  if (!image) {
    image = document.createElement("img");
    image.alt = "";
    image.width = image.height = DRAG_SIZE;
    // In the page (the browser draws the drag picture from it as it is shown), but out of sight.
    Object.assign(image.style, { position: "fixed", left: `-${DRAG_SIZE * 2}px`, top: "0", pointerEvents: "none" });
    document.body.append(image);
  }
  return image;
}

/** Gets the picture of `file` in `colour` ready to drag. */
export function preparePartDrag(file: string, colour: number, colours: ColorDef[]) {
  const key = `${file}|${colour}`;
  if (wanted === key || colours.length === 0) return; // (no colours yet: the library is still loading)
  wanted = key;
  void thumbnails(colours)
    .get(file, colour)
    .then(async (url) => {
      if (!url || wanted !== key) return;
      const img = dragImage();
      img.src = url;
      await img.decode().catch(() => undefined);
      if (wanted === key) ready = key;
    });
}

/**
 * Sets a drag's picture to the part: the prepared picture, else `fallback`
 * (a thumbnail already on screen), else the browser's own.
 */
export function setPartDragImage(e: DragEvent, file: string, colour: number, fallback?: HTMLImageElement | null) {
  if (!e.dataTransfer) return;
  if (image && ready === `${file}|${colour}`) e.dataTransfer.setDragImage(image, DRAG_SIZE / 2, DRAG_SIZE / 2);
  else if (fallback?.complete && fallback.naturalWidth) e.dataTransfer.setDragImage(fallback, fallback.width / 2, fallback.height / 2);
}
