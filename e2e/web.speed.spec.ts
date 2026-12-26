// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { compareImages, openModel } from "./helpers.ts";

// The Render panel's Speed settings, and drawing straight to a view shown alone.
// Tests run with direct drawing off (they read views' own canvases); these turn it on.

const frames = (page: Page, n: number) =>
  page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
  }, n);

function viewer(page: Page, fn: string, ...args: unknown[]) {
  return page.evaluate(
    ([fn, args]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (window as any).brickedStore.editor.viewer;
      v[fn as string](...(args as unknown[]));
    },
    [fn, args] as const,
  );
}

/** Where the shared WebGL canvas is: the id of the view it is in, or null when it isn't in the page. */
const canvasIn = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const c: HTMLCanvasElement = (window as any).brickedStore.editor.viewer.renderer.domElement;
    return c.isConnected ? ((c.parentElement as HTMLElement).dataset.view ?? "?") : null;
  });

test("a view shown alone is drawn straight to, and looks as it does copied", async ({ page }) => {
  expect(await openModel(page, "pyramid4", "realistic")).toEqual([]);
  const host = page.locator(".viewport-host").first();
  await frames(page, 70);
  const copied = await host.screenshot();
  expect(await canvasIn(page)).toBeNull();

  await viewer(page, "setDirectDraw", true);
  await frames(page, 70);
  expect(await canvasIn(page)).toBe("viewport");
  const direct = await host.screenshot();
  const diff = await compareImages(page, copied, direct);
  expect(diff.mean).toBeLessThan(1);

  // More views: each copies its picture again, and the canvas leaves the page.
  await page.getByRole("radio", { name: "Top and side views" }).click();
  await expect(page.locator(".viewport-host")).toHaveCount(3);
  await frames(page, 10);
  expect(await canvasIn(page)).toBeNull();
  const blank = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('.viewport-host[data-view="viewport"] canvas')!;
    const d = c.getContext("2d")!.getImageData(c.width >> 1, c.height >> 1, 1, 1).data;
    return d[0] + d[1] + d[2] === 0;
  });
  expect(blank).toBe(false);

  await page.getByRole("radio", { name: "Single view" }).click();
  await expect(page.locator(".viewport-host")).toHaveCount(1);
  await frames(page, 10);
  expect(await canvasIn(page)).toBe("viewport");

  // A picture drawn on the canvas meanwhile (exporting an image) doesn't show in the view.
  await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (window as any).brickedStore.editor.viewer.renderImage(null, 64, 64, false);
  });
  const after = await host.screenshot();
  expect((await compareImages(page, direct, after)).mean).toBeLessThan(1);
});

/** Turns the active view a little each frame for `n` frames, then reports whether the last picture was drawn smaller. */
const turn = (page: Page, n: number) =>
  page.evaluate(async (n) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    const view = v.activeView;
    for (let i = 0; i < n; i++) {
      view.controls.rotateLeft(0.02);
      view.controls.update();
      await new Promise((r) => requestAnimationFrame(r));
    }
    return { low: view.lowShown as boolean, transform: v.renderer.domElement.style.transform as string };
  }, n);

test("a moving view is drawn smaller, and sharp again once it stops", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  await frames(page, 10);
  // One step is drawn at full size at once.
  expect((await turn(page, 1)).low).toBe(false);
  await page.waitForTimeout(300);
  // Moving: smaller.
  expect((await turn(page, 5)).low).toBe(true);
  await page.waitForTimeout(400);
  await frames(page, 2);
  expect(await page.evaluate(() => (window as any).brickedStore.editor.viewer.activeView.lowShown)).toBe(false); // eslint-disable-line @typescript-eslint/no-explicit-any

  // Drawn straight to: the canvas is scaled up to fill the view while it moves.
  await viewer(page, "setDirectDraw", true);
  await frames(page, 5);
  const moving = await turn(page, 5);
  expect(moving.low).toBe(true);
  expect(moving.transform).toMatch(/^scale\(/);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (window as any).brickedStore.editor.viewer.renderer.domElement.style.transform)).toBe(""); // eslint-disable-line @typescript-eslint/no-explicit-any

  // Off in the Render panel: full size while moving.
  await page.locator(".dv-tab", { hasText: /^Render$/ }).click();
  await page.getByRole("checkbox", { name: "Lower resolution while moving", exact: true }).uncheck();
  await frames(page, 5);
  expect((await turn(page, 5)).low).toBe(false);
});

test("reflections and depth of field at half resolution look much as at full", async ({ page }) => {
  expect(await openModel(page, "pyramid4", "realistic")).toEqual([]);
  await page.locator(".dv-tab", { hasText: /^Render$/ }).click();
  const host = page.locator(".viewport-host").first();
  await frames(page, 70);
  const half = await host.screenshot();
  await page.getByRole("checkbox", { name: "Reflections at half resolution", exact: true }).uncheck();
  await page.getByRole("checkbox", { name: "Depth of field at half resolution", exact: true }).uncheck();
  await frames(page, 70);
  const full = await host.screenshot();
  const diff = await compareImages(page, half, full);
  expect(diff.mean).toBeGreaterThan(0); // it does draw differently
  expect(diff.mean).toBeLessThan(2);
});

test("each lighter G-buffer draws, and looks much as the full one", async ({ page }) => {
  const gl: string[] = [];
  page.on("console", (m) => {
    if (/GL_INVALID|WebGL:/.test(m.text())) gl.push(m.text());
  });
  for (const style of ["realistic", "editor"] as const) {
    expect(await openModel(page, "pyramid4", style)).toEqual([]);
    await viewer(page, "setReflections", true);
    await viewer(page, "setMotionResolution", false);
    await viewer(page, "setGBuffer", { samples: 4, albedo8: false, info8: false, packed: false, fxaa: false });
    const host = page.locator(".viewport-host").first();
    await frames(page, 70);
    const full = await host.screenshot();
    const lighter = [
      { albedo8: true, info8: true },
      { albedo8: false, info8: false, packed: true },
      { packed: false, samples: 2 },
      { samples: 0 },
      { samples: 0, fxaa: true },
      { samples: 0, albedo8: true, packed: true, fxaa: true },
    ];
    for (const o of lighter) {
      await viewer(page, "setGBuffer", o);
      await frames(page, 70);
      const diff = await compareImages(page, full, await host.screenshot());
      expect(diff.mean, `${style} ${JSON.stringify(o)}`).toBeLessThan(1.5);
    }
    await viewer(page, "setGBuffer", { samples: 4, albedo8: false, info8: false, packed: false, fxaa: false });
    await frames(page, 70);
    expect((await compareImages(page, full, await host.screenshot())).mean).toBeLessThan(0.05); // back as it was
  }
  expect(gl).toEqual([]);
});

test("the Render panel's G-buffer controls reach the views", async ({ page }) => {
  expect(await openModel(page, "pyramid4", "realistic")).toEqual([]);
  await page.locator(".dv-tab", { hasText: /^Render$/ }).click();
  await page.getByRole("combobox", { name: "Multisampling" }).first().selectOption("0");
  await page.getByRole("combobox", { name: "Precision" }).first().selectOption("albedo8");
  await page.getByRole("checkbox", { name: "Three targets", exact: true }).check();
  await page.getByRole("checkbox", { name: "Smooth edges (FXAA)", exact: true }).check();
  // Four changes in a row are drawn smaller, as for moving (another pipeline): then sharp, through the view's own.
  const state = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (window as any).brickedStore.editor.viewer;
      return { ...v.gbuffer, count: v.activeView.ssr.target.textures.length, samples: v.activeView.ssr.target.samples };
    });
  await expect.poll(state).toEqual({ samples: 0, albedo8: true, info8: false, packed: true, fxaa: true, count: 3 });
});
