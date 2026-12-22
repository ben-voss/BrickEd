// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel, state } from "./helpers.ts";

/** Each view of the document in front: whether it is orthographic, and its camera's zoom. */
const views = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const viewer = (window as any).brickedStore.editor.viewer;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return [...viewer.views.values()].map((v: any) => ({
      id: v.id as string,
      ortho: v.orthographic as boolean,
      cameraOrtho: Boolean(v.camera.isOrthographicCamera),
      zoom: v.camera.zoom as number,
    }));
  });

test("orthographic views: O and the view menu switch, picking and zoom work, Top + Side starts in perspective", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const canvas = page.locator(".viewport canvas").first();
  const box = (await canvas.boundingBox())!;
  expect((await views(page))[0]).toMatchObject({ ortho: false, cameraOrtho: false });
  const before = await canvas.screenshot();

  // O switches the active view; the picture changes (no perspective) but the model is still in view.
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.keyboard.press("o");
  await expect.poll(async () => (await views(page))[0].cameraOrtho).toBe(true);
  await page.waitForTimeout(300);
  const after = await canvas.screenshot();
  expect(after.equals(before)).toBe(false);
  expect(after.length).toBeGreaterThan(5000);

  // Clicking picks a part, and the gizmo is drawn for it.
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  const gizmo = await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).brickedStore.editor.viewer.gizmoPointOnScreen(1, 0, 0),
  );
  expect(gizmo).not.toBeNull();

  // The wheel zooms (the frustum shrinks; the camera doesn't move in).
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => (await views(page))[0].zoom).toBeGreaterThan(1);

  // The view menu shows it, and switches back.
  await page.getByRole("button", { name: "3D View options" }).click();
  const item = page.getByRole("menuitemcheckbox", { name: "Orthographic" });
  await expect(item).toHaveAttribute("aria-checked", "true");
  await item.click();
  await expect.poll(async () => (await views(page))[0].cameraOrtho).toBe(false);

  // Top + Side: every view starts in perspective.
  await page.getByRole("radio", { name: "Top and side views" }).click();
  await expect.poll(async () => (await views(page)).length).toBe(3);
  const byId = Object.fromEntries((await views(page)).map((v) => [v.id, v.ortho]));
  expect(byId).toEqual({ viewport: false, "view-top": false, "view-side": false });
  // Each draws the model.
  for (const id of ["view-top", "view-side"]) {
    const pic = await page.locator(`[data-slot="${id}"] canvas`).screenshot();
    expect(pic.length).toBeGreaterThan(3000);
  }
  expect(errors).toEqual([]);
});

test("the Render panel switches the active view's projection, and says depth of field is off in an orthographic one", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  await page.getByText("Render", { exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "Render" });
  const perspective = panel.getByRole("radio", { name: "Perspective" });
  const orthographic = panel.getByRole("radio", { name: "Orthographic" });
  const note = panel.getByText("Not in an orthographic view");
  await expect(perspective).toHaveAttribute("aria-checked", "true");
  await expect(note).toHaveCount(0);

  await orthographic.click();
  await expect.poll(async () => (await views(page))[0].cameraOrtho).toBe(true);
  await expect(orthographic).toHaveAttribute("aria-checked", "true");
  await expect(note).toBeVisible();

  // O switches it back, and the panel follows.
  const box = (await page.locator(".viewport canvas").first().boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.keyboard.press("o");
  await expect(perspective).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => (await views(page))[0].cameraOrtho).toBe(false);
  await expect(note).toHaveCount(0);
  expect(errors).toEqual([]);
});
