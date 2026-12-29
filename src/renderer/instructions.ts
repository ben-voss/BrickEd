// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { Editor } from "./editor/Editor";
import { contentArea, layoutPages, modelInfo, type InstructionStep, type PageSize, type StepPage } from "@core/document/instructions";
import { instructionsHtml, type Book, type BookPart, type BookStep, type InventoryPart } from "@core/document/instructionsHtml";
import { partNumber, type PartsListEntry } from "@core/document/partsList";
import type { RenderStyle } from "@render/Viewer";
import { colorName } from "./colors";
import { thumbnails } from "./thumbnails";
import { version } from "../../package.json";
import type { ColorDef } from "@core/types";

/**
 * Export Instructions: each step drawn in turn (see Editor.instructionPicture),
 * its parts' thumbnails, and the parts list, made into one HTML file (see
 * core/document/instructionsHtml.ts), which a PDF is printed from.
 */

export interface InstructionOptions {
  format: "html" | "pdf";
  size: PageSize;
  landscape: boolean;
  style: RenderStyle;
  fade: boolean;
  cover: boolean;
  partsList: boolean;
}

/** How sharp the pictures are, in pixels per inch of the page. */
const DPI = 200;

export interface InstructionSources {
  colours: ColorDef[];
  describe: (part: string) => string;
  colorOf: (code: number) => ColorDef | undefined;
}

/**
 * Draws the instructions of `e` and writes them as HTML. `progress` hears
 * how many pictures are done of how many; aborting `signal` stops between
 * pictures (and rejects with an AbortError). The views show the model as
 * before when it finishes, however it finishes.
 */
export async function makeInstructions(
  e: Editor,
  options: InstructionOptions,
  sources: InstructionSources,
  progress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<string> {
  const steps = e.instructionSteps();
  const pictures = new Map<number, string>();
  const total = steps.length + (options.cover ? 1 : 0);
  let cover: string | null = null;
  let pages: StepPage<InstructionStep>[] = [];
  const viewer = e.viewer;
  const style = viewer.renderStyle;
  const depthOfField = viewer.depthOfFieldOn;
  try {
    viewer.setRenderStyle(options.style);
    viewer.setDepthOfField(false);
    await e.beginInstructions();
    // Laid out once each model is measured: its pictures' shape is its shape as seen.
    pages = layoutPages(
      steps.map((s) => ({ step: s, number: s.number, model: s.model, parts: s.parts.length, heading: s.first && !s.main })),
      (model, step) => e.instructionExtent(model, step),
      options.size,
      options.landscape,
    ).map((p) => ({ ...p, steps: p.steps.map((x) => x.step) }));
    const px = DPI / 25.4;
    let done = 0;
    progress(done, total);
    for (const page of pages) {
      const frame = page.steps[page.steps.length - 1].number;
      for (const s of page.steps) {
        signal.throwIfAborted();
        const w = Math.max(1, page.picture.width * px);
        const h = Math.max(1, page.picture.height * px);
        const canvas = await e.instructionPicture(s.number, s.model, options.fade, w, h, frame);
        pictures.set(s.number, canvas.toDataURL("image/jpeg", 0.9));
        progress(++done, total);
        // Let the window show the progress.
        await new Promise((r) => setTimeout(r));
      }
    }
    if (options.cover) {
      signal.throwIfAborted();
      const area = contentArea(options.size, options.landscape);
      const canvas = await e.instructionPicture(null, null, false, area.width * px, area.height * 0.7 * px);
      cover = canvas.toDataURL("image/jpeg", 0.9);
      progress(++done, total);
    }
  } finally {
    await e.endInstructions();
    viewer.setRenderStyle(style);
    viewer.setDepthOfField(depthOfField);
  }

  const inventory = options.partsList ? e.partsList("model") : [];
  const thumbs = await thumbnailsOf([...steps.flatMap((s) => s.parts), ...inventory], sources.colours, signal);
  const colour = (c: number) => colorName(sources.colorOf(c), c);
  const part = (q: PartsListEntry): BookPart => ({
    thumb: thumbKey(q),
    count: q.count,
    title: `${partNumber(q.part)} · ${colour(q.color)}${sources.describe(q.part) ? ` · ${sources.describe(q.part)}` : ""}`,
  });
  const bookStep = (s: InstructionStep): BookStep => ({
    label: e.stepLabel(s.number),
    heading: s.first && !s.main ? { text: `Build the ${s.name.replace(/\.(ldr|mpd|dat)$/i, "")}`, copies: s.copies } : null,
    picture: pictures.get(s.number)!,
    parts: s.parts.map(part),
  });
  const info = modelInfo(e.doc.files[0]);
  const book: Book = {
    title: info.title ?? e.name.replace(/\.(ldr|mpd|dat|io)$/i, ""),
    author: info.author,
    size: options.size,
    landscape: options.landscape,
    cover: cover ? { picture: cover, parts: inventory.reduce((n, q) => n + q.count, 0) || partCount(steps), steps: steps.length } : null,
    pages: pages.map((p) => ({ ...p, steps: p.steps.map(bookStep) })),
    inventory: options.partsList
      ? inventory.map((q): InventoryPart => ({
          ...part(q),
          number: partNumber(q.part),
          colour: colour(q.color),
          description: sources.describe(q.part),
        }))
      : null,
    thumbs,
    generator: `BrickEd ${version}`,
  };
  return instructionsHtml(book);
}

const partCount = (steps: readonly InstructionStep[]) => steps.reduce((n, s) => n + s.parts.reduce((m, q) => m + q.count, 0), 0);

const thumbKey = (q: { part: string; color: number }) => `${q.part}|${q.color}`;

/** Each part's thumbnail in its colour, as a data URL (a part with none is left out: its box stays empty). */
async function thumbnailsOf(entries: readonly PartsListEntry[], colours: ColorDef[], signal: AbortSignal): Promise<Map<string, string>> {
  const t = thumbnails(colours);
  const out = new Map<string, string>();
  for (const q of entries) {
    const key = thumbKey(q);
    if (out.has(key)) continue;
    signal.throwIfAborted();
    const url = t.peek(q.part, q.color) ?? (await t.get(q.part, q.color, signal));
    if (!url) continue;
    // Through an image: the page may show blob: URLs, but not fetch them.
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext("2d")!.drawImage(img, 0, 0);
    out.set(key, c.toDataURL("image/png"));
  }
  return out;
}

/**
 * Prints an HTML document from a hidden frame (the browser's print dialog
 * can save it as a PDF): for the web build, which can't make PDFs itself.
 */
export function printHtml(html: string): Promise<void> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    frame.setAttribute("aria-hidden", "true");
    frame.onload = () => {
      const w = frame.contentWindow!;
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        frame.remove();
        resolve();
      };
      w.addEventListener("afterprint", done, { once: true });
      // Its pictures are in the page: printing as soon as it has loaded catches them all.
      w.focus();
      w.print();
      // Some browsers print without afterprint (or block until done): tidy up anyway.
      setTimeout(done, 60_000);
    };
    // (Not a blob: URL, which the window's content policy keeps out of frames.)
    frame.srcdoc = html;
    document.body.append(frame);
  });
}
