// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// A white 6 x 6 plate, and a 2 x 4 brick high above it, towards the sun (REALISTIC_SUN, with the
// light fixed), so that its shadow falls on the plate. Looking straight down at the plate from far
// away, the brick is out of sight: only its shadow shows. Through a transparent red brick the
// sunlight comes out red: the shadow is red. An opaque red brick's shadow is grey.
const model = (colour: number) =>
  ["0 FILE main.ldr", "1 15 0 0 0 1 0 0 0 1 0 0 0 1 3958.dat", `1 ${colour} 20 -200 -200 1 0 0 0 1 0 0 0 1 3001.dat`, "0 NOFILE", ""].join(
    "\n",
  );

let opened = 0;
/** Opens `text` as a new document, and waits for its parts. */
async function open(page: Page, text: string, parts: number) {
  const name = `shadow${++opened}.ldr`;
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.name)).toBe(name);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.viewer.stats().placements)).toBe(parts);
}

/** The share of the picture that is clearly red: red over the other two's mean by 10 (of 255) or more. */
async function redness(page: Page, colour: number) {
  await open(page, model(colour), 2);
  return page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    v.setDepthOfField(false);
    v.setAxisIndicator("off");
    v.setLightFollowsView(false);
    v.frameModel();
    // Straight down at the plate's middle (the scene's origin), the view about 100 LDU across.
    const view = v.activeView;
    view.camera.fov = 10;
    view.camera.updateProjectionMatrix();
    view.controls.target.set(0, 0, 0);
    view.camera.position.set(0, 600, 1);
    view.controls.update();
    for (let i = 0; i < 40; i++) await new Promise((r) => requestAnimationFrame(r));
    const src: HTMLCanvasElement = view.context.canvas;
    const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    g.canvas.width = src.width;
    g.canvas.height = src.height;
    g.drawImage(src, 0, 0);
    const d = g.getImageData(0, 0, src.width, src.height).data;
    let red = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] - (d[i + 1] + d[i + 2]) / 2 >= 10) red++;
    return red / (d.length / 4);
  });
}

test("sunlight through transparent plastic takes its colour: a red shadow", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  const opaque = await redness(page, 4);
  const transparent = await redness(page, 36);
  expect(opaque).toBeLessThan(0.01);
  expect(transparent).toBeGreaterThan(0.1);
  expect(errors).toEqual([]);
});

// The same plate, and the brick low over it (a stud's height of air between), with no sun: the
// plate is lit by the sky alone. Looking in under the brick, low from the side (the brick just out
// of sight above), the plate is as white as the sky through clear plastic, and pink through red
// plastic: redder than the red light an opaque red brick bounces down onto it.
const roofed = (colour: number) =>
  ["0 FILE main.ldr", "1 15 0 0 0 1 0 0 0 1 0 0 0 1 3958.dat", `1 ${colour} 0 -60 0 1 0 0 0 1 0 0 0 1 3001.dat`, "0 NOFILE", ""].join("\n");

/** How much redder than green and blue (0..255) the plate under the brick is, on average. */
async function redUnder(page: Page, colour: number) {
  await open(page, roofed(colour), 2);
  return page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    v.setDepthOfField(false);
    v.setAxisIndicator("off");
    v.setLightFollowsView(false);
    v.setSunBrightness(0);
    v.frameModel();
    const view = v.activeView;
    view.camera.fov = 10;
    view.camera.updateProjectionMatrix();
    view.controls.target.set(0, 2, 0);
    view.camera.position.set(0, 60, 300);
    view.controls.update();
    for (let i = 0; i < 40; i++) await new Promise((r) => requestAnimationFrame(r));
    const src: HTMLCanvasElement = view.context.canvas;
    const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    g.canvas.width = src.width;
    g.canvas.height = src.height;
    g.drawImage(src, 0, 0);
    // The middle of the view: the plate under the brick.
    const d = g.getImageData(src.width / 4, src.height / 4, src.width / 2, src.height / 2).data;
    let red = 0;
    for (let i = 0; i < d.length; i += 4) red += d[i] - (d[i + 1] + d[i + 2]) / 2;
    return red / (d.length / 4);
  });
}

test("sky light through transparent plastic takes its colour too", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  const clear = await redUnder(page, 47);
  const red = await redUnder(page, 36);
  const opaque = await redUnder(page, 4);
  expect(Math.abs(clear)).toBeLessThan(2);
  expect(red).toBeGreaterThan(opaque + 2.5);
  expect(errors).toEqual([]);
});
