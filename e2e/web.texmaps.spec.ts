// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// A white 2 x 4 tile printed with LDraw's texmap extension (87079pxf: a yellow and red "DEFENDER"
// on black, its image in the library's parts/textures/), beside the same tile plain (87079).
const MODEL = (part: string) => ["0 FILE main.ldr", `1 15 0 0 0 1 0 0 0 1 0 0 0 1 ${part}`, "0 NOFILE", ""].join("\n");

/** Yellow pixels in a PNG (the print's: the tile is white, the background grey). */
async function yellow(page: Page, png: Buffer) {
  const p = await page.context().newPage();
  const n = await p.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let count = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 140 && d[i + 1] > 120 && d[i + 2] < 0.6 * d[i + 1]) count++;
    return count;
  }, png.toString("base64"));
  await p.close();
  return n;
}

async function show(page: Page, part: string) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name: `${part}.ldr`, mimeType: "text/plain", buffer: Buffer.from(MODEL(part)) });
  await expect
    .poll(() =>
      page.evaluate((n) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const e = (window as any).brickedStore.editor;
        return e.name === n && !e.loading && !!e.lastSync;
      }, `${part}.ldr`),
    )
    .toBe(true);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const missing = await page.evaluate(() => (window as any).brickedStore.editor.lastSync.missing as string[]);
  expect(missing).toEqual([]);
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    v.setDepthOfField(false);
    v.setAxisIndicator("off");
    v.frameModel();
  });
  const view = page.locator(".viewport-host").filter({ visible: true });
  // (Until it has settled: the realistic renderer refines its first frames.)
  await page.waitForTimeout(1500);
  return yellow(page, await view.screenshot());
}

for (const style of ["editor", "realistic"] as const)
  test(`a part printed with a texmap shows its image (${style})`, async ({ page }) => {
    await openModel(page, "pyramid4", style);
    const printed = await show(page, "87079pxf.dat");
    const plain = await show(page, "87079.dat");
    expect(plain).toBeLessThan(50);
    expect(printed).toBeGreaterThan(2000);
  });

test("the part preview shows a texmap's image too", async ({ page }) => {
  // (Picked as the parts panel keeps it: printed parts are listed under their plain part.)
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("bricked.library.picked", "87079pxf.dat"));
  await page.reload();
  await expect(page.locator(".preview .caption")).toContainText("DEFENDER");
  const view = page.locator(".preview .view");
  await expect.poll(async () => yellow(page, await view.screenshot()), { timeout: 10_000 }).toBeGreaterThan(500);
});
