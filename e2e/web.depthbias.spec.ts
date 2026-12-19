// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// A red and a blue 2 x 4 plate, half overlapping, their tops in one plane (as while placing one on
// the other): with neither selected, which top shows in the overlap is down to rounding and flickers;
// a selected copy is drawn in front there, and of two unselected copies that overlap, one is given
// a higher tie level and always wins (DEPTH_BIAS in materials.ts, depthLevels.ts).
const MODEL = ["0 FILE main.ldr", "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3020.dat", "1 1 40 0 10 1 0 0 0 1 0 0 0 1 3020.dat", "0 NOFILE", ""].join(
  "\n",
);

/** Red and blue pixels in a PNG. */
async function colours(page: Page, png: Buffer) {
  const p = await page.context().newPage();
  const counts = await p.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let red = 0;
    let blue = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, gr, b] = [d[i], d[i + 1], d[i + 2]];
      if (r > 120 && r > 2 * gr && r > 2 * b) red++;
      if (b > 100 && b > 1.5 * r && b > 1.2 * gr) blue++;
    }
    return { red, blue };
  }, png.toString("base64"));
  await p.close();
  return counts;
}

for (const style of ["editor", "realistic"] as const)
  test(`overlapping parts that share a face show one of them there, the same one every time (${style})`, async ({ page }) => {
    const errors = await openModel(page, "pyramid4", style);
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("menuitem", { name: "File" }).click();
    await page.getByRole("menuitem", { name: "Open…" }).click();
    await (await chooser).setFiles({ name: "overlap.ldr", mimeType: "text/plain", buffer: Buffer.from(MODEL) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.name)).toBe("overlap.ldr");
    const view = page.locator(".viewport-host").filter({ visible: true });
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (window as any).brickedStore.editor.viewer;
      v.setDepthOfField(false);
      v.setColorVariation(0);
      v.setAxisIndicator("off");
      v.frameModel();
    });
    const ids: string[] = await page.evaluate(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).brickedStore.editor.doc.files[0].lines.filter((l: any) => l.kind === "ref").map((l: any) => String(l.id)),
    );
    // Wait until both plates are drawn (the realistic renderer loads more slowly).
    await expect
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .poll(() => page.evaluate((k) => !(window as any).brickedStore.editor.viewer.boundsOf(k).isEmpty(), ids))
      .toBe(true);
    await page.waitForTimeout(1000);
    // The viewer's selection alone (no gizmo, whose rings are red and blue too).
    const shot = async (keys: string[]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await page.evaluate((k) => (window as any).brickedStore.editor.viewer.setSelection(k), keys);
      await page.waitForTimeout(1200);
      return colours(page, await view.screenshot());
    };
    const red = await shot([ids[0]]);
    const blue = await shot([ids[1]]);
    // The overlap (a quarter of each plate's top, less the studs) goes to whichever is selected.
    expect(red.red - blue.red).toBeGreaterThan(1500);
    expect(blue.blue - red.blue).toBeGreaterThan(1500);
    // Neither selected: the later copy has the higher tie level, so the overlap is all blue (as when
    // blue is selected), not a speckle of both.
    const none = await shot([]);
    const redSpan = red.red - blue.red;
    const blueSpan = blue.blue - red.blue;
    expect(none.red - blue.red).toBeLessThan(redSpan * 0.15);
    expect(blue.blue - none.blue).toBeLessThan(blueSpan * 0.15);
    expect(errors).toEqual([]);
  });
