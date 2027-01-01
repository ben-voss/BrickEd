// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openText } from "./helpers.ts";
import { OVERHANG } from "./models.ts";

// Sky occlusion (volume/SkyProbes.ts, or SkyOcclusion.ts): the environment map lights every surface as if the sky were
// open, so a hollow under an overhang was lit like an open face. OVERHANG (models.ts) is an upside-down
// plate under a wider plate: its hollow faces up, into the cover. With the model's sky occlusion
// they must come out darker than without it, while a face with open sky above stays as it was.

/** The mean colour of a 3 x 3 patch around each point (CSS pixels) of a screenshot. */
async function sample(page: Page, points: number[][]): Promise<number[][]> {
  const png = await page.screenshot();
  return page.evaluate(
    async ([b64, pts]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const scale = img.width / window.innerWidth;
      return pts.map(([x, y]) => {
        const d = g.getImageData(Math.round(x * scale) - 1, Math.round(y * scale) - 1, 3, 3).data;
        const s = [0, 0, 0];
        for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) s[k] += d[i + k] / 9;
        return s;
      });
    },
    [png.toString("base64"), points] as const,
  );
}

test("a hollow under the model is shaded from the sky; an open face is not", async ({ page }) => {
  const errors = await openText(page, OVERHANG, "realistic");
  const found = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const v = e.viewer;
    v.setDepthOfField(false);
    v.setColorVariation(0);
    v.setReflections(false);
    v.setLightFollowsView(false); // the sun where the style puts it, whichever way the view turns
    // The 2 x 4 plate (upside down under the cover), seen from the side and above.
    const plate = e.sync.placements.find((p: { part: string }) => p.part === "3020.dat");
    const view = v.active;
    const t = view.controls.target;
    view.camera.position.copy(t).add(t.clone().set(1, 0.9, -1));
    view.controls.update();
    v.frameKeys([plate.key]);
    view.camera.position.sub(t).multiplyScalar(2.2).add(t);
    view.controls.update();
    v.invalidate();
    await new Promise((r) => setTimeout(r, 3000));
    // Plate space: the floor of its hollow (the underside of its top, y 4) between the end tube
    // and the end wall, which is under the cover; and the top of that end wall (x -40), with open
    // sky above it.
    const m = plate.m as number[];
    const canvas = document.querySelector('.viewport-host[data-view="viewport"] canvas') as HTMLCanvasElement;
    const r = canvas.getBoundingClientRect();
    const toScreen = ([x, y, z]: number[]) => {
      const w = [m[0] * x + m[1] * y + m[2] * z + m[9], m[3] * x + m[4] * y + m[5] * z + m[10], m[6] * x + m[7] * y + m[8] * z + m[11]];
      const s = t.clone().set(w[0], -w[1], -w[2]).project(v.camera);
      return [Math.round(r.left + ((s.x + 1) / 2) * r.width), Math.round(r.top + ((1 - s.y) / 2) * r.height)];
    };
    const points = [toScreen([-30, 4, 0]), toScreen([-40, 4, 0])];
    return { points, onPlate: points.map(([x, y]) => v.pick(x, y)?.key === plate.key) };
  });
  expect(found.onPlate).toEqual([true, true]);
  const [hollow, open] = await sample(page, found.points);

  await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    // The same view without sky occlusion (from either source: the probes or the model drawn from the sky).
    v.updateSky = v.updateProbes = () => false;
    v.invalidate();
    await new Promise((r) => setTimeout(r, 3000));
  });
  const [hollowNoSky, openNoSky] = await sample(page, found.points);

  // The hollow loses much of its (sky-blue) light; the open wall top doesn't change.
  expect(hollow[0]).toBeLessThan(hollowNoSky[0] * 0.85);
  expect(hollow[2]).toBeLessThan(hollowNoSky[2] * 0.5);
  for (let k = 0; k < 3; k++) expect(Math.abs(open[k] - openNoSky[k])).toBeLessThan(6);
  // And it ends up darker than the open face, as a hollow should.
  expect(hollow[0]).toBeLessThan(open[0]);
  expect(errors).toEqual([]);
});

test("Render > Sky shading turns the sky shading off and on", async ({ page }) => {
  const errors = await openText(page, OVERHANG, "realistic");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const skyOn = () => page.evaluate(() => (window as any).brickedStore.editor.viewer.updateSky() as boolean);
  expect(await skyOn()).toBe(true);
  await page.locator(".dv-tab", { hasText: /^Render$/ }).click();
  const box = page.getByRole("checkbox", { name: /Sky shading/ });
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect.poll(skyOn).toBe(false);
  await box.check();
  await expect.poll(skyOn).toBe(true);
  expect(errors).toEqual([]);
});
