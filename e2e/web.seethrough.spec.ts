// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// A 2 x 4 brick, black or white, with four clear 1 x 1 bricks in a row just in front of it, seen
// straight on from far away: through each, two walls (four surfaces). Transparent plastic lets
// through most of what is behind it, and adds its reflections and haze. So through the clear
// bricks the black and white brick still look clearly different. (Blended over what was behind as
// lit surfaces at half strength, as transparent parts used to be, four surfaces let through a
// sixteenth of it: black and white looked nearly alike, both light grey.)
const back = (colour: number) => `1 ${colour} 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat`;
const CLEAR = [-30, -10, 10, 30].map((x) => `1 47 ${x} 0 21 1 0 0 0 1 0 0 0 1 3005.dat`);

let opened = 0;
async function open(page: Page, lines: string[]) {
  const name = `m${++opened}.ldr`;
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  const text = ["0 FILE main.ldr", ...lines, "0 NOFILE", ""].join("\n");
  await (await chooser).setFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.name)).toBe(name);
  // Every part drawn (the geometry comes from the worker).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.viewer.stats().placements)).toBe(lines.length);
}

/**
 * The picture's luminance (linear light, 0..1) per pixel, looking level at the back brick (the
 * first part) from far away, on the side the clear bricks are on.
 */
function shot(page: Page) {
  return page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const editor = (window as any).brickedStore.editor;
    const v = editor.viewer;
    v.setDepthOfField(false);
    v.setAxisIndicator("off");
    v.setLightFollowsView(false);
    v.frameModel();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ids: string[] = editor.doc.files[0].lines.filter((l: any) => l.kind === "ref").map((l: any) => String(l.id));
    // Bounds are in the model's space: into the scene's.
    const box = v.boundsOf([ids[0]]);
    const centre = v.modelRoot.localToWorld(box.getCenter(box.min.clone()));
    const clear = ids.length > 1 ? v.modelRoot.localToWorld(v.boundsOf([ids[1]]).getCenter(box.min.clone())) : null;
    const side = clear ? Math.sign(clear.z - centre.z) : 1;
    const view = v.activeView;
    view.camera.fov = 8;
    view.camera.updateProjectionMatrix();
    view.controls.target.copy(centre);
    view.camera.position.set(centre.x, centre.y, centre.z + side * 900);
    view.controls.update();
    for (let i = 0; i < 40; i++) await new Promise((r) => requestAnimationFrame(r));
    const src: HTMLCanvasElement = view.context.canvas;
    const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    g.canvas.width = src.width;
    g.canvas.height = src.height;
    g.drawImage(src, 0, 0);
    const d = g.getImageData(0, 0, src.width, src.height).data;
    const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const lum: number[] = [];
    for (let i = 0; i < d.length; i += 4) lum.push(0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]));
    return lum;
  });
}

test("what is behind clear plastic shows through it", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  await open(page, [back(0)]);
  const black = await shot(page);
  await open(page, [back(15)]);
  const white = await shot(page);
  await open(page, [back(0), ...CLEAR]);
  const blackThrough = await shot(page);
  await open(page, [back(15), ...CLEAR]);
  const whiteThrough = await shot(page);
  // Where the back brick is: black and white differ.
  const brick = black.map((l, i) => (white[i] - l > 0.2 ? i : -1)).filter((i) => i >= 0);
  expect(brick.length).toBeGreaterThan(2000);
  const contrast = (a: number[], b: number[]) => brick.reduce((s, i) => s + b[i] - a[i], 0) / brick.length;
  const share = contrast(blackThrough, whiteThrough) / contrast(black, white);
  // Measured on the finished picture (tone mapped, the clear bricks shading the brick behind them
  // as if solid: light through transparent parts is still to come), so well under the plastic's
  // own share (about two thirds through four surfaces), but far above the old blend's sixteenth.
  expect(share).toBeGreaterThan(0.3);
  expect(share).toBeLessThan(0.98); // the clear bricks are there
  expect(errors).toEqual([]);
});
