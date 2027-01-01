// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test } from "@playwright/test";
import { openText } from "./helpers.ts";
import { OVERHANG } from "./models.ts";

// A copy placed mirrored (a transform with a negative determinant) must still light as its outside.
// Every tube under a brick or plate (stud3, stud4) is drawn as a mirrored stud copy, and its
// normals once pointed into the plastic: lit from inside, its ring mirrored the sky (silver grey
// on an orange plate). OVERHANG (models.ts) has an upside-down orange plate, tubes up.

test("tubes under a plate (mirrored stud copies) light like the plate around them", async ({ page }) => {
  const errors = await openText(page, OVERHANG, "realistic");
  const points = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const v = e.viewer;
    v.setDepthOfField(false);
    v.setColorVariation(0);
    v.setReflections(false); // what's left is the plain lighting, where the fault showed most
    // The 2 x 4 plate alone (the rest hidden: nothing shades it), seen from straight above.
    const plate = e.sync.placements.find((p: { part: string }) => p.part === "3020.dat");
    for (const p of e.sync.placements) if (p.key !== plate.key) e.hidden.add(p.key);
    e.hiddenChanged();
    const view = v.active;
    view.camera.position.copy(view.controls.target).add(view.controls.target.clone().set(0, 1, 0.001));
    view.controls.update();
    v.frameKeys([plate.key]);
    await new Promise((r) => setTimeout(r, 3000));
    // Plate space: the tubes (stud4 at x -20, 0, 20, y 4, Y flipped) end at y 8 in a ring of radius 6-8;
    // the plate's outer wall ends there too (x 36-40).
    const m = plate.m as number[];
    const canvas = document.querySelector('.viewport-host[data-view="viewport"] canvas') as HTMLCanvasElement;
    const r = canvas.getBoundingClientRect();
    const toScreen = ([x, y, z]: number[]) => {
      const w = [m[0] * x + m[1] * y + m[2] * z + m[9], m[3] * x + m[4] * y + m[5] * z + m[10], m[6] * x + m[7] * y + m[8] * z + m[11]];
      const s = view.controls.target.clone().set(w[0], -w[1], -w[2]).project(v.camera);
      return [Math.round(r.left + ((s.x + 1) / 2) * r.width), Math.round(r.top + ((1 - s.y) / 2) * r.height)];
    };
    return { ring: toScreen([7, 8, 0]), wall: toScreen([38, 8, 0]) };
  });
  const png = await page.screenshot();
  const [ring, wall] = await page.evaluate(
    async ([b64, pts]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const scale = img.width / window.innerWidth;
      // The mean colour of a 3 x 3 patch.
      const at = ([x, y]: number[]) => {
        const d = g.getImageData(Math.round(x * scale) - 1, Math.round(y * scale) - 1, 3, 3).data;
        const s = [0, 0, 0];
        for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) s[k] += d[i + k] / 9;
        return s;
      };
      return [at(pts.ring), at(pts.wall)];
    },
    [png.toString("base64"), points] as const,
  );
  // Both orange: much more red than blue (the silver ring was nearly grey), and alike in brightness.
  expect(wall[0]).toBeGreaterThan(2 * wall[2]);
  expect(ring[0]).toBeGreaterThan(2 * ring[2]);
  expect(Math.abs(ring[0] - wall[0])).toBeLessThan(60);
  expect(errors).toEqual([]);
});
