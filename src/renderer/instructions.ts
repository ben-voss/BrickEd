// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { Editor } from "./editor/Editor";
import {
  calloutSize,
  contentArea,
  layoutPages,
  modelInfo,
  planCallouts,
  type Callout,
  type CalloutLaidOut,
  type InstructionStep,
  type PageSize,
  type PlannedStep,
  type StepPage,
} from "@core/document/instructions";
import {
  instructionsHtml,
  type Book,
  type BookCallout,
  type BookPart,
  type BookStep,
  type InventoryPart,
} from "@core/document/instructionsHtml";
import { sameTurn, type StepTurn } from "@core/document/rotstep";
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
  /** Small submodels built in callouts (see planCallouts); LPub's callout markers are followed either way. */
  callouts: boolean;
}

/** How sharp the pictures are, in pixels per inch of the page. */
const DPI = 200;

export interface InstructionSources {
  colours: ColorDef[];
  describe: (part: string) => string;
  colorOf: (code: number) => ColorDef | undefined;
}

/** Instructions made: the HTML, and how many pages it prints on (the parts list may take more). */
export interface Instructions {
  html: string;
  pages: number;
}

/** A step laid out, with what it was laid out from. */
type Laid = { step: PlannedStep; number: number; model: string | null; parts: number; heading: boolean; callouts: CalloutLaidOut[] };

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
): Promise<Instructions> {
  const steps = e.instructionSteps();
  const planned = planCallouts(e.doc, e.buildOrder(), steps, options.callouts);
  const pictures = new Map<string, string>();
  const total = steps.length + (options.cover ? 1 : 0);
  let cover: string | null = null;
  let pages: StepPage<Laid>[] = [];
  const viewer = e.viewer;
  const style = viewer.renderStyle;
  const depthOfField = viewer.depthOfFieldOn;
  const px = DPI / 25.4;
  try {
    viewer.setRenderStyle(options.style);
    viewer.setDepthOfField(false);
    await e.beginInstructions();
    // A callout's pictures all show its model as finished, each seen as its step is.
    const calloutExtent = (c: Callout) => {
      const frame = c.steps[c.steps.length - 1].number;
      const e_ = c.steps.map((s) => e.instructionExtent(c.model, frame, s.turn));
      return { width: Math.max(...e_.map((x) => x.width)), height: Math.max(...e_.map((x) => x.height)) };
    };
    const laid: Laid[] = planned.map((s) => ({
      step: s,
      number: s.number,
      model: s.model,
      parts: s.parts.length,
      heading: s.first && !s.main,
      callouts: s.callouts.map((c) => ({
        extent: calloutExtent(c),
        steps: c.steps.map((x) => ({ parts: x.parts.length })),
        copies: c.copies,
      })),
    }));
    // Laid out once each model is measured: its pictures' shape is its shape as seen.
    pages = layoutPages(laid, (x, frame) => e.instructionExtent(x.model, frame, x.step.turn), options.size, options.landscape);
    let done = 0;
    progress(done, total);
    const draw = async (key: string, s: InstructionStep, frame: number, size: { width: number; height: number }, turn: StepTurn | null) => {
      signal.throwIfAborted();
      const canvas = await e.instructionPicture(
        s.number,
        s.model,
        options.fade,
        Math.max(1, size.width * px),
        Math.max(1, size.height * px),
        frame,
        turn,
      );
      pictures.set(key, canvas.toDataURL("image/jpeg", 0.9));
      progress(++done, total);
      // Let the window show the progress.
      await new Promise((r) => setTimeout(r));
    };
    for (const page of pages) {
      const frame = page.steps[page.steps.length - 1].number;
      for (const x of page.steps) {
        await draw(`${x.number}`, x.step, frame, page.picture, x.step.turn);
        for (const [ci, c] of x.step.callouts.entries()) {
          const size = calloutSize(x.callouts[ci].extent).picture;
          const last = c.steps[c.steps.length - 1].number;
          for (const cs of c.steps) await draw(`${cs.number}`, cs, last, size, cs.turn);
        }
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
  // A step is marked turned where it is seen otherwise than the step before it in its model.
  const turned = (s: InstructionStep, before: InstructionStep | undefined) =>
    before && before.model === s.model ? !sameTurn(s.turn, before.turn) : s.turn !== null;
  const label = (s: PlannedStep) => (e.nestedStepNumbers ? e.stepLabel(s.number) : String(s.index));
  const bookStep = (x: Laid, before: InstructionStep | undefined): BookStep => {
    const s = x.step;
    return {
      label: label(s),
      heading: s.first && !s.main ? { text: `Build the ${s.name.replace(/\.(ldr|mpd|dat)$/i, "")}`, copies: s.copies } : null,
      picture: pictures.get(`${s.number}`)!,
      parts: s.parts.map(part),
      turned: turned(s, before),
      callouts: s.callouts.map((c, ci): BookCallout => ({
        copies: c.copies,
        ...calloutSize(x.callouts[ci].extent),
        steps: c.steps.map((cs, k) => ({
          // (A callout of one step needs no number.)
          label: c.steps.length > 1 ? String(cs.index) : "",
          picture: pictures.get(`${cs.number}`)!,
          parts: cs.parts.map(part),
          turned: turned(cs, c.steps[k - 1]),
        })),
      })),
    };
  };
  const info = modelInfo(e.doc.files[0]);
  const flat = pages.flatMap((p) => p.steps.map((x) => x.step));
  const book: Book = {
    title: info.title ?? e.name.replace(/\.(ldr|mpd|dat|io)$/i, ""),
    author: info.author,
    size: options.size,
    landscape: options.landscape,
    cover: cover ? { picture: cover, parts: inventory.reduce((n, q) => n + q.count, 0) || partCount(steps), steps: steps.length } : null,
    pages: pages.map((p) => ({ ...p, steps: p.steps.map((x) => bookStep(x, flat[flat.indexOf(x.step) - 1])) })),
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
  return { html: instructionsHtml(book), pages: pages.length + (cover ? 1 : 0) + (book.inventory?.length ? 1 : 0) };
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
