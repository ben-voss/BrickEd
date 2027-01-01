// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { command, openModel, openText } from "./helpers.ts";
import { NESTED } from "./models.ts";

const dialog = (page: Page) => page.getByRole("dialog", { name: "Export Image" });

/** Exports through the dialog at `w` x `h`, and returns the PNG's name and pixels (decoded in the page). */
async function exportImage(page: Page, w: number, h: number, transparent: boolean) {
  await command(page, "export-image");
  const d = dialog(page);
  await expect(d).toBeVisible();
  await d.getByRole("checkbox", { name: "Keep the view's shape" }).uncheck();
  await d.getByRole("spinbutton", { name: "Width" }).fill(String(w));
  await d.getByRole("spinbutton", { name: "Height" }).fill(String(h));
  const box = d.getByRole("checkbox", { name: "Transparent background" });
  if (transparent) await box.check();
  else await box.uncheck();
  const [file] = await Promise.all([page.waitForEvent("download"), d.getByRole("button", { name: "Export…" }).click()]);
  await expect(d).toBeHidden();
  const bytes = [...(await readFile((await file.path())!))];
  if (process.env.IMAGE_DUMP)
    await file.saveAs(
      `${process.env.IMAGE_DUMP}/${transparent ? "clear" : "opaque"}-${await page.evaluate(() => new URLSearchParams(location.search).get("style"))}.png`,
    );
  const image = await page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)], { type: "image/png" }));
    const c = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = c.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    return { width: bitmap.width, height: bitmap.height, data: [...ctx.getImageData(0, 0, bitmap.width, bitmap.height).data] };
  }, bytes);
  return { name: file.suggestedFilename(), png: bytes.slice(1, 4), ...image };
}

const pixel = (img: { width: number; data: number[] }, x: number, y: number) =>
  img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4);

for (const style of ["editor", "realistic"] as const) {
  test(`export the view as a PNG, opaque and with a transparent background (${style})`, async ({ page }) => {
    const errors = await openText(page, NESTED, style);

    const opaque = await exportImage(page, 640, 400, false);
    expect(opaque.name).toMatch(/^nested\.png$/i);
    expect(String.fromCharCode(...opaque.png)).toBe("PNG");
    expect([opaque.width, opaque.height]).toEqual([640, 400]);
    // Opaque everywhere; the corner is the background, the middle is the model.
    expect(opaque.data.filter((_, i) => i % 4 === 3).every((a) => a === 255)).toBe(true);
    const corner = pixel(opaque, 2, 2);
    const middle = pixel(opaque, 320, 200);
    expect(middle.slice(0, 3)).not.toEqual(corner.slice(0, 3));

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const drawn = () => page.evaluate(() => (window as any).brickedStore.editor.viewer.framesDrawn as number);
    const before = await drawn();
    const clear = await exportImage(page, 640, 400, true);
    expect([clear.width, clear.height]).toEqual([640, 400]);
    // The background is gone (the realistic ground keeps a trace of ambient occlusion, too faint to see).
    expect(pixel(clear, 2, 2)[3]).toBeLessThanOrEqual(8);
    expect(pixel(clear, 637, 397)[3]).toBeLessThanOrEqual(8);
    // Where the model covers the picture, it's opaque and the same colour as on the background.
    const solid = [];
    for (let i = 0; i < clear.data.length; i += 4) if (clear.data[i + 3] === 255) solid.push(i);
    expect(solid.length).toBeGreaterThan(640 * 400 * 0.02);
    // Every such pixel is compared. In the editor style none differ; in the realistic one, a pixel or two beyond the
    // focus, where depth of field blurs in a sliver of background (alpha rounds to 255, but a very dark channel moves
    // a few levels). Dark edges over the ground's shadow used to differ by up to 70 (see withNeutralGBuffer).
    const off = solid.filter((i) => [0, 1, 2].some((c) => Math.abs(clear.data[i + c] - opaque.data[i + c]) > 6));
    expect(off.length).toBeLessThanOrEqual(style === "editor" ? 0 : Math.ceil(solid.length * 0.001));
    // Some pixels are partly transparent: antialiased edges (and the ground's shadow).
    expect(clear.data.some((v, i) => i % 4 === 3 && v > 0 && v < 255)).toBe(true);

    // The views draw again afterwards.
    await expect.poll(drawn).toBeGreaterThan(before);
    expect(errors).toEqual([]);
  });
}

// One black 1 x 1 plate, close up: its outline, edge lines over the background, once took the background out of their
// colour (the G-buffer's reflected light cleared to it), so the same pixel was the edge's grey on black, darker on grey,
// and near-black on the usual light background, and the transparent picture (drawn on black and on grey) didn't match
// the opaque one there.
test("a transparent export's opaque pixels match the opaque export, at a part's outline too", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (text) => (window as any).brickedStore.openFile({ path: null, name: "outline.ldr", text }),
    "1 0 0 0 0 1 0 0 0 1 0 0 0 1 3024.dat\n",
  );
  await page.waitForFunction(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    return e.name === "outline.ldr" && !e.loading && !!e.lastSync;
  });
  await page.waitForTimeout(500);
  const opaque = await exportImage(page, 640, 400, false);
  const clear = await exportImage(page, 640, 400, true);
  const solid = [];
  for (let i = 0; i < clear.data.length; i += 4) if (clear.data[i + 3] === 255) solid.push(i);
  expect(solid.length).toBeGreaterThan(640 * 400 * 0.1); // the plate fills much of the picture
  const off = solid.filter((i) => [0, 1, 2].some((c) => Math.abs(clear.data[i + c] - opaque.data[i + c]) > 6));
  expect(off.length).toBe(0);
  expect(errors).toEqual([]);
});

// One red 2 x 4 brick: its top reflects its back studs, whose outlines are against the background. A ray hitting a
// stud's outline took its colour, partly the background's (antialiased), so the reflection there was tinted by the
// background, and the transparent picture (drawn on black and on grey) didn't match the opaque one.
test("a transparent export's opaque pixels match the opaque export where a part reflects an outline", async ({ page }) => {
  const errors = await openText(page, { name: "reflect.ldr", text: "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n" });
  await page.waitForTimeout(500);
  const opaque = await exportImage(page, 640, 400, false);
  const clear = await exportImage(page, 640, 400, true);
  const solid = [];
  for (let i = 0; i < clear.data.length; i += 4) if (clear.data[i + 3] === 255) solid.push(i);
  expect(solid.length).toBeGreaterThan(640 * 400 * 0.1); // the brick fills much of the picture
  const off = solid.filter((i) => [0, 1, 2].some((c) => Math.abs(clear.data[i + c] - opaque.data[i + c]) > 6));
  expect(off.length).toBe(0);
  expect(errors).toEqual([]);
});

test("the dialog keeps the view's shape, and refuses sizes the GPU can't draw", async ({ page }) => {
  await openModel(page, "pyramid4");
  await command(page, "export-image");
  const d = dialog(page);
  const w = d.getByRole("spinbutton", { name: "Width" });
  const h = d.getByRole("spinbutton", { name: "Height" });
  const view = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer.activeView;
    return { w: v.pixelWidth, h: v.pixelHeight };
  });
  // Starts at twice the view's size.
  await expect(w).toHaveValue(String(view.w * 2));
  await expect(h).toHaveValue(String(view.h * 2));
  await w.fill("1000");
  await expect(h).toHaveValue(String(Math.round(1000 / (view.w / view.h))));
  await w.fill("100000");
  await expect(d.getByRole("alert")).toContainText("pixels on a side");
  await expect(d.getByRole("button", { name: "Export…" })).toBeDisabled();
  await d.getByRole("button", { name: "1920 × 1080" }).click();
  await expect(w).toHaveValue("1920");
  await expect(h).toHaveValue("1080");
  await expect(d.getByRole("checkbox", { name: "Keep the view's shape" })).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(d).toBeHidden();
});
