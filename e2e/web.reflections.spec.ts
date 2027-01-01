// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

// Reflections traced against a depth pyramid (src/render/hiZ.ts), the same every frame: in the
// realistic style the first frame after a change is final, and a still view stops drawing.
import { expect, test, type Page } from "@playwright/test";
import { openModel, openText } from "./helpers.ts";
import { NESTED } from "./models.ts";

/** WebGL's own complaints (an incomplete framebuffer, say), which aren't page errors. */
function glErrors(page: Page): string[] {
  const out: string[] = [];
  page.on("console", (m) => {
    if (/GL_INVALID|WebGL:/.test(m.text())) out.push(m.text());
  });
  return out;
}

test("each level of the depth pyramid holds the nearest of the level below", async ({ page }) => {
  const gl = glErrors(page);
  const errors = await openModel(page, "pyramid4", "realistic");
  await page.waitForTimeout(300);
  const levels = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    const view = [...v.views.values()][0];
    const hiZ = view.ssr.hiZ;
    const r = v.renderer;
    const ctx = r.getContext() as WebGL2RenderingContext;
    const out: { w: number; h: number; d: number[] }[] = [];
    for (let l = 0; l < hiZ.levelCount; l++) {
      const w = Math.max(1, hiZ.target.width >> l);
      const h = Math.max(1, hiZ.target.height >> l);
      r.setRenderTarget(hiZ.target, 0, l);
      const buf = new Float32Array(w * h * 4);
      ctx.readPixels(0, 0, w, h, ctx.RGBA, ctx.FLOAT, buf);
      out.push({ w, h, d: Array.from(buf.filter((_, i) => i % 4 === 0)) });
    }
    r.setRenderTarget(null);
    return out;
  });
  expect(levels.length).toBeGreaterThan(5);
  expect(levels[levels.length - 1].w === 1 || levels[levels.length - 1].h === 1).toBe(true);
  // Some model, some background (far beyond everything).
  expect(levels[0].d.some((d) => d < 1e29)).toBe(true);
  expect(levels[0].d.some((d) => d > 1e29)).toBe(true);
  let wrong = 0;
  for (let l = 1; l < levels.length; l++) {
    const below = levels[l - 1];
    const level = levels[l];
    for (let y = 0; y < level.h; y++)
      for (let x = 0; x < level.w; x++) {
        // 2 x 2 below, and a third row or column at an odd edge.
        const x1 = x === level.w - 1 && below.w % 2 === 1 ? 2 * x + 2 : 2 * x + 1;
        const y1 = y === level.h - 1 && below.h % 2 === 1 ? 2 * y + 2 : 2 * y + 1;
        let nearest = Infinity;
        for (let j = 2 * y; j <= Math.min(y1, below.h - 1); j++)
          for (let i = 2 * x; i <= Math.min(x1, below.w - 1); i++) nearest = Math.min(nearest, below.d[j * below.w + i]);
        if (level.d[y * level.w + x] !== nearest) wrong++;
      }
  }
  expect(wrong).toBe(0);
  expect(gl).toEqual([]);
  expect(errors).toEqual([]);
});

test("in the realistic style a still view draws once, and that frame is final", async ({ page }) => {
  const gl = glErrors(page);
  const errors = await openText(page, NESTED, "realistic");
  await page.waitForTimeout(500);
  const result = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    // Drawn again and again on purpose: not movement, so at full size.
    v.setMotionResolution(false);
    const view = [...v.views.values()][0];
    const read = () => view.context.getImageData(0, 0, view.pixelWidth, view.pixelHeight).data as Uint8ClampedArray;
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    // A change: the view draws it, then stops.
    v.invalidate();
    await frames();
    const drawing = v.drawing;
    const pending = view.pending;
    const first = read();
    // Drawn again and again with nothing changed: the same picture, to the byte.
    let same = true;
    for (let i = 0; i < 5; i++) {
      v.invalidate();
      v.frame();
      const again = read();
      for (let k = 0; k < first.length; k++)
        if (again[k] !== first[k]) {
          same = false;
          break;
        }
    }
    return { drawing, pending, same, settles: view.ssr.settles };
  });
  expect(result.settles).toBe(false);
  expect(result.pending).toBe(0);
  expect(result.drawing).toBe(false);
  expect(result.same).toBe(true);
  expect(gl).toEqual([]);
  expect(errors).toEqual([]);
});

test("screen-space ambient occlusion (parts' own occlusion off) still settles over frames", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  const settles = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    v.setMotionResolution(false);
    v.setPartOcclusion(false);
    v.invalidate();
    v.frame();
    const view = [...v.views.values()][0];
    const out = { settles: view.ssr.settles, pending: view.pending };
    v.setPartOcclusion(true);
    return out;
  });
  expect(settles.settles).toBe(true);
  expect(settles.pending).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
