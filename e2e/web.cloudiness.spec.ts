// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test } from "@playwright/test";
import { openModel } from "./helpers.ts";

// A clear 2 x 4 brick on its own (realistic). Cloudy plastic scatters some of the light passing
// through it, lit as the plastic is: the cloudier it is, the milkier, so lighter where it is lit
// (and letting less of what is behind it through).
const MODEL = ["0 FILE main.ldr", "1 47 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat", "0 NOFILE", ""].join("\n");

test("cloudier transparent plastic is milkier", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name: "clear.ldr", mimeType: "text/plain", buffer: Buffer.from(MODEL) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.name)).toBe("clear.ldr");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.waitForFunction(() => ((window as any).brickedStore.editor.viewer.probeInfo()?.traced ?? 0) > 0, null, { timeout: 60000 });

  /** How much lighter than the background (its corner) the picture is, summed over the pixels lighter than it, at a cloudiness. */
  const lightness = (cloudiness: number) =>
    page.evaluate(async (c) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (window as any).brickedStore.editor.viewer;
      v.setDepthOfField(false);
      v.setAxisIndicator("off");
      v.setCloudiness(c);
      v.frameModel();
      for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
      const src: HTMLCanvasElement = v.activeView.context.canvas;
      const g = document.createElement("canvas").getContext("2d")!;
      g.canvas.width = src.width;
      g.canvas.height = src.height;
      g.drawImage(src, 0, 0);
      const d = g.getImageData(0, 0, src.width, src.height).data;
      const bg = [d[0], d[1], d[2]];
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += Math.max(0, d[i] - bg[0] + d[i + 1] - bg[1] + d[i + 2] - bg[2]);
      return sum / (d.length / 4);
    }, cloudiness);

  const clear = await lightness(0);
  const cloudy = await lightness(0.5);
  expect(cloudy).toBeGreaterThan(clear + 3);
  expect(errors).toEqual([]);
});
