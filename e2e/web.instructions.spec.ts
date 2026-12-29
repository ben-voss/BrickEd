// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import { command, openModel } from "./helpers.ts";

// Export Instructions, in the browser: the dialog draws each step and the
// HTML downloads, its steps on pages, a submodel built in line, and
// the thumbnails in it once each. The model is shown as before afterwards.

const at = (color: number, x: number, file: string) => `1 ${color} ${x} 0 0 1 0 0 0 1 0 0 0 1 ${file}`;

/** Two steps in the main model, the second placing two copies of a two-step submodel. */
const MODEL = [
  "0 FILE house.ldr",
  "0 A Little House",
  "0 Author: Someone",
  at(1, 0, "3001.dat"),
  at(1, 40, "3001.dat"),
  "0 STEP",
  at(16, 0, "wall.ldr"),
  at(4, 80, "wall.ldr"),
  "0 STEP",
  "0 NOFILE",
  "0 FILE wall.ldr",
  "0 Wall",
  at(16, 0, "3004.dat"),
  "0 STEP",
  "1 14 0 -24 0 1 0 0 0 1 0 0 0 1 3005.dat",
  "0 STEP",
  "0 NOFILE",
  "",
].join("\n");

async function open(page: Page) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name: "house.ldr", mimeType: "text/plain", buffer: Buffer.from(MODEL) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.name)).toBe("house.ldr");
}

/** What the views show: the step, how many parts are hidden, and how many selected. */
const shown = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    return { step: e.currentStep as number | null, hidden: e.hiddenCount as number, selected: e.selection.size as number };
  });

test("exports the steps as HTML pages, and leaves the model as it was", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await open(page);
  await command(page, "select-all");
  await command(page, "export-instructions");
  const dialog = page.getByRole("dialog", { name: "Export Instructions" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("4 steps, laid out to fill the pages");
  await dialog.getByRole("radio", { name: "HTML" }).click();
  const before = await shown(page);

  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export…" }).click();
  const d = await download;
  expect(d.suggestedFilename()).toBe("house instructions.html");
  const html = fs.readFileSync(await d.path(), "utf8");
  await expect(dialog).toBeHidden();

  // A cover, the four steps (the wall's two first, under a heading, on a page of their own), and the parts list.
  expect(html.match(/<section class="sheet /g)).toHaveLength(5);
  expect(html.match(/<div class="step">/g)).toHaveLength(4);
  expect(html).toContain("<h1>A Little House</h1>");
  expect(html).toContain('<p class="by">Someone</p>');
  expect(html).toContain("Build the wall</span><b>2×</b>");
  expect(html.match(/<span class="number">\d<\/span>/g)).toEqual([1, 2, 3, 4].map((n) => `<span class="number">${n}</span>`));
  // A picture a step, and the cover's.
  expect(html.match(/src="data:image\/jpeg;base64,/g)).toHaveLength(5);
  // Thumbnails once each: the 2 × 4 (blue), the wall's 1 × 2 (grey, and red in the
  // second wall, in the parts list) and 1 × 1 (yellow).
  expect(html.match(/background-image:url\("data:image\/png;base64,/g)).toHaveLength(4);
  expect(await shown(page)).toEqual(before);
  expect(errors).toEqual([]);
});

test("a stopped export puts the step shown and the hidden parts back", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await open(page);
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.setStep(1);
    e.select([e.doc.files[0].lines.find((l: { kind: string }) => l.kind === "ref").id]);
    e.hideSelected();
  });
  await expect.poll(async () => (await shown(page)).hidden).toBe(1);
  const before = await shown(page);
  const failed = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = (window as any).brickedStore;
    const stop = new AbortController();
    stop.abort();
    const options = { format: "html", size: "A4", landscape: true, style: "editor", fade: true, cover: true, partsList: true };
    return s
      .exportInstructions(options, () => {}, stop.signal)
      .then(
        () => "finished",
        (e: Error) => e.name,
      );
  });
  expect(failed).toBe("AbortError");
  expect(await shown(page)).toEqual(before);
  expect(errors).toEqual([]);
});

test("in the browser, a PDF goes through the print dialog", async ({ page }) => {
  await openModel(page, "pyramid4");
  await command(page, "export-instructions");
  const dialog = page.getByRole("dialog", { name: "Export Instructions" });
  await dialog.getByRole("radio", { name: "PDF" }).click();
  await expect(dialog).toContainText("The print dialog opens: choose Save as PDF.");
  await dialog.getByRole("radio", { name: "HTML" }).click();
  await expect(dialog).not.toContainText("print dialog");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
