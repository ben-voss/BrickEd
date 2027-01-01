// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

// The soft sun (volume/sunShadow.ts): the realistic sun is a disc, so shadows blur with the
// distance to what casts them. Drawn with it and without it (a point sun), only the shadows' edges
// differ; and the same frame drawn twice is the same picture.
import { expect, test } from "@playwright/test";
import { openText } from "./helpers.ts";
import { OVERHANG } from "./models.ts";

test("the realistic sun's shadows soften with distance", async ({ page }) => {
  const errors = await openText(page, OVERHANG, "realistic");
  const changed = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    v.setDepthOfField(false);
    v.setColorVariation(0);
    v.setReflections(false);
    v.setAxisIndicator("off");
    const id = v.viewIds()[0];
    const grab = async (soft: boolean) => {
      v.setSoftSun(soft);
      const c: HTMLCanvasElement = await v.renderImage(id, 600, 400, false, false);
      return c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    };
    const hard = await grab(false);
    const soft = await grab(true);
    const softAgain = await grab(true);
    let differ = 0;
    let unstable = 0;
    for (let i = 0; i < hard.length; i += 4) {
      if (Math.abs(hard[i] - soft[i]) + Math.abs(hard[i + 1] - soft[i + 1]) + Math.abs(hard[i + 2] - soft[i + 2]) > 6) differ++;
      if (soft[i] !== softAgain[i] || soft[i + 1] !== softAgain[i + 1] || soft[i + 2] !== softAgain[i + 2]) unstable++;
    }
    return { differ, unstable, pixels: hard.length / 4 };
  });
  // Some of the picture (the shadows' edges) changes, not all of it.
  expect(changed.differ).toBeGreaterThan(200);
  expect(changed.differ).toBeLessThan(changed.pixels * 0.2);
  // The same frame twice is the same picture: nothing in the shadows changes over time.
  expect(changed.unstable).toBe(0);
  expect(errors).toEqual([]);
});
