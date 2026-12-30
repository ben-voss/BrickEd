// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { contentArea, LAYOUT, type PageSize, type StepPage } from "./instructions";

/**
 * Building instructions as one HTML file that needs nothing else: its
 * pictures are in it (as data URLs), and each part's thumbnail is in it once,
 * as a CSS class, however many steps use it. It shows as pages on screen,
 * and prints (or becomes a PDF) a page to a sheet.
 */

/** A part in a step's parts box, or in the parts list at the end. */
export interface BookPart {
  /** Its thumbnail: a key of Book.thumbs. */
  thumb: string;
  count: number;
  /** Its number and colour, shown on hover: "3001 · Red". */
  title: string;
}

/** A step in a callout. */
export interface BookCalloutStep {
  /** Its number, as shown. */
  label: string;
  /** The picture, as a data URL. */
  picture: string;
  parts: BookPart[];
  /** Whether it is seen from another side than the step before it (a ROTSTEP): marked with a turn arrow. */
  turned: boolean;
}

/** A submodel built in a box on its step's page: its steps, each `width` wide with pictures `picture` big (millimetres), and how many to build. */
export interface BookCallout {
  copies: number;
  width: number;
  picture: { width: number; height: number };
  steps: BookCalloutStep[];
}

export interface BookStep extends BookCalloutStep {
  /** A heading for a submodel's first step ("Build the cottage"), and how many to build; else null. */
  heading: { text: string; copies: number } | null;
  callouts: BookCallout[];
}

export interface InventoryPart extends BookPart {
  number: string;
  colour: string;
  description: string;
}

export interface Book {
  title: string;
  author: string | null;
  size: PageSize;
  landscape: boolean;
  cover: { picture: string; parts: number; steps: number } | null;
  /** The pages of steps, as layoutPages lays them out. */
  pages: StepPage<BookStep>[];
  inventory: InventoryPart[] | null;
  /** Thumbnails by key, as data URLs. */
  thumbs: ReadonlyMap<string, string>;
  /** What made it, for the document's metadata ("BrickEd 0.4.0"). */
  generator: string;
}

const text = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const attr = (s: string) => text(s).replace(/"/g, "&quot;");

export function instructionsHtml(book: Book): string {
  const area = contentArea(book.size, book.landscape);
  const thumbClass = new Map([...book.thumbs.keys()].map((k, i) => [k, `t${i}`]));
  const thumb = (part: BookPart) => `<i class="t ${thumbClass.get(part.thumb) ?? ""}" title="${attr(part.title)}"></i>`;

  const sheets: string[] = [];
  let folio = 0;
  const sheet = (cls: string, body: string) => {
    folio++;
    sheets.push(`<section class="sheet ${cls}">${body}<span class="folio">${folio}</span></section>`);
  };

  if (book.cover) {
    const c = book.cover;
    sheet(
      "cover",
      `<h1>${text(book.title)}</h1>` +
        (book.author ? `<p class="by">${text(book.author)}</p>` : "") +
        `<img class="picture" src="${c.picture}" alt="${attr(book.title)}">` +
        `<p class="facts">${c.parts.toLocaleString("en")} ${c.parts === 1 ? "part" : "parts"} · ${c.steps} ${c.steps === 1 ? "step" : "steps"}</p>`,
    );
  }

  const mm = (n: number) => `${Math.round(n * 100) / 100}mm`;
  const size = (p: { width: number; height: number }) => `width:${mm(p.width)};height:${mm(p.height)}`;
  const top = (s: BookCalloutStep) => {
    const parts = s.parts.length
      ? `<div class="parts">${s.parts.map((q) => `<span class="part">${thumb(q)}<b>${q.count}×</b></span>`).join("")}</div>`
      : "";
    const turn = s.turned ? `<span class="turn" title="Turn the model round">↻</span>` : "";
    return `<div class="top"><span class="number">${text(s.label)}${turn}</span>${parts}</div>`;
  };
  const callout = (c: BookCallout, across: number) =>
    `<div class="callout" style="grid-template-columns:repeat(${across},${mm(c.width)})">${c.steps
      .map(
        (s) =>
          `<div class="step">${top(s)}` +
          `<img class="picture" style="${size(c.picture)}" src="${s.picture}" alt="Step ${attr(s.label)}"></div>`,
      )
      .join("")}${c.copies > 1 ? `<b class="copies">${c.copies}×</b>` : ""}</div>`;
  for (const page of book.pages) {
    const steps = page.steps
      .map((s) => {
        const heading = s.heading
          ? `<div class="build"><span>${text(s.heading.text)}</span>${s.heading.copies > 1 ? `<b>${s.heading.copies}×</b>` : ""}</div>`
          : "";
        const picture = `<img class="picture" style="${size(page.picture)}" src="${s.picture}" alt="Step ${attr(s.label)}">`;
        // Callouts go beside the picture (see besideCallouts).
        const callouts = s.callouts.length
          ? `<div class="beside">${picture}<div class="callouts">${s.callouts.map((c, i) => callout(c, page.calloutColumns?.[i] ?? 1)).join("")}</div></div>`
          : picture;
        return `<div class="step">${heading}${top(s)}${callouts}</div>`;
      })
      .join("");
    sheet("steps", `<div class="grid" style="grid-template-columns:repeat(${page.columns},${mm(page.width)})">${steps}</div>`);
  }

  // The parts list flows over as many sheets as it takes.
  const inventory = book.inventory?.length
    ? `<section class="sheet flow"><h2>Parts</h2><div class="inventory">${book.inventory
        .map(
          (q) =>
            `<div class="item">${thumb(q)}<b>${q.count}×</b><span class="what"><span>${text(q.number)}</span>` +
            `<span class="muted">${text(q.colour)}</span></span></div>`,
        )
        .join("")}</div></section>`
    : "";

  const thumbs = [...book.thumbs].map(([k, url]) => `.${thumbClass.get(k)}{background-image:url("${url}")}`).join("\n");
  const content = mm(area.width);
  const contentH = mm(area.height);
  const L = LAYOUT;
  const margin = `${L.margin}mm`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="${attr(book.generator)}">
<title>${text(book.title)}</title>
<style>
@page { size: ${book.size} ${book.landscape ? "landscape" : "portrait"}; margin: ${margin}; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html { background: #c9ccd2; }
body { margin: 0; padding: 8mm 0; font: 11pt/1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1d2330; }
.sheet { position: relative; width: ${content}; height: ${contentH}; margin: 0 auto 8mm; padding: 0; background: #fff;
  box-shadow: 0 0 0 ${margin} #fff, 0 0 0 calc(${margin} + 1px) #b5b9c2; margin-top: calc(${margin} + 8mm); overflow: hidden; }
.sheet.flow { height: auto; min-height: ${contentH}; overflow: visible; }
.folio { position: absolute; right: 0; bottom: -7mm; font-size: 9pt; color: #6b7280; }
.flow .folio { display: none; }
.cover { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4mm; text-align: center; }
.cover h1 { margin: 0; font-size: 28pt; }
.cover .by, .cover .facts { margin: 0; color: #4b5563; }
.cover .picture { flex: 1; min-height: 0; max-width: 100%; object-fit: contain; }
.grid { display: grid; height: 100%; gap: ${L.gap}mm; justify-content: space-evenly; align-content: space-evenly; }
.step { display: flex; flex-direction: column; min-width: 0; }
.build { display: flex; align-items: center; justify-content: space-between; height: ${L.heading}mm; margin-bottom: ${L.headingGap}mm;
  padding: 0 3mm; border-radius: 2mm; background: #e8f1fb; border: 0.4mm solid #9cc3ea; font-weight: 600; }
.build b { font-size: 14pt; }
.top { display: flex; align-items: flex-start; gap: ${L.number.gap}mm; }
.number { position: relative; flex: none; width: ${L.number.width}mm; height: ${L.number.height}mm; font-size: 26pt; font-weight: 700; line-height: 1; }
.turn { position: absolute; left: 0; top: ${L.number.height}mm; font-size: 16pt; font-weight: 400; color: #2563eb; }
.beside { display: flex; align-items: flex-start; justify-content: space-between; gap: ${L.gap}mm; margin-top: ${L.pictureGap}mm; }
.beside > .picture { margin: 0; }
.callouts { display: flex; flex-direction: column; gap: ${L.callout.gap}mm; }
.callout { position: relative; display: grid; align-items: start; gap: ${L.callout.gap}mm;
  padding: ${L.callout.padding / 2}mm ${L.callout.padding / 2}mm calc(${L.callout.padding / 2}mm + var(--copies, 0mm));
  border: ${L.callout.border / 2}mm solid #d9b44a; border-radius: 2mm; background: #fdf7e3; }
.callout:has(.copies) { --copies: ${L.callout.copies}mm; }
.callout .number { font-size: 18pt; }
.copies { position: absolute; right: 3mm; bottom: 1.5mm; font-size: 16pt; }
.parts { display: flex; flex-wrap: wrap; gap: ${L.part.rowGap}mm ${L.part.columnGap}mm; padding: ${L.partsPadding.y / 2}mm ${L.partsPadding.x / 2}mm;
  border: ${L.partsBorder / 2}mm solid #c7ccd6; border-radius: 2mm; background: #f4f6f9; }
.part { display: inline-flex; align-items: flex-end; width: ${L.part.width}mm; height: ${L.part.height}mm; }
.part b { font-size: 9pt; margin-left: -1mm; }
.t { display: inline-block; flex: none; width: 14mm; height: 14mm; background: center / contain no-repeat; }
.step .picture { display: block; margin: ${L.pictureGap}mm auto 0; object-fit: contain; }
h2 { margin: 0 0 4mm; font-size: 18pt; }
.inventory { display: grid; grid-template-columns: repeat(auto-fill, minmax(40mm, 1fr)); gap: 2mm 4mm; }
.item { display: flex; align-items: center; gap: 2mm; break-inside: avoid; }
.item .what { display: grid; font-size: 9pt; }
.muted { color: #6b7280; }
@media print {
  html, body { background: none; padding: 0; }
  .sheet { margin: 0; box-shadow: none; break-after: page; }
  .sheet:last-child { break-after: auto; }
}
${thumbs}
</style>
</head>
<body>
${sheets.join("\n")}
${inventory}
</body>
</html>
`;
}
