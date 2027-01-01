// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { compareImages, openModel, openText } from "./helpers.ts";
import { NESTED } from "./models.ts";

// Render checks at a fixed 800×600 camera, with the per-copy randomness (colour variation, stud LOD
// hysteresis, depth of field) switched off so two renders are comparable.

// An example model, opened by name, and one built in the tests.
const MODELS = ["pyramid4", "nested"];
const STYLES = ["editor", "realistic"] as const;

type ViewerHandle = {
  setDepthOfField(on: boolean): void;
  setColorVariation(v: number): void;
  setStudLod(on: boolean): void;
  setAxisIndicator(mode: string): void;
  frameModel(): void;
  frameMs: number;
};

/** Pins the viewport to 800×600 at the model's framing, waits for it to settle, and screenshots it. */
async function fixCamera(page: Page) {
  // Each callback finds the viewer itself: the app's CSP forbids eval, so no code is passed in as text.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v: ViewerHandle = (window as any).brickedStore.editor.viewer;
    const el = document.querySelector(".viewport-host") as HTMLElement;
    Object.assign(el.style, { position: "fixed", left: "0px", top: "0px", width: "800px", height: "600px", zIndex: "1000", flex: "none" });
    v.setDepthOfField(false);
    v.setColorVariation(0);
    v.setStudLod(false);
    v.setAxisIndicator("off");
  });
  await page.waitForTimeout(500);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => ((window as any).brickedStore.editor.viewer as ViewerHandle).frameModel());
  await page.waitForTimeout(3000); // let SSR, shadows and the env map settle
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const frameMs = await page.evaluate(() => ((window as any).brickedStore.editor.viewer as ViewerHandle).frameMs);
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 800, height: 600 } });
  return { png, frameMs };
}

const renderApp = async (page: Page, model: string, style: string) => {
  const s = style as "editor" | "realistic";
  const errors = model === "nested" ? await openText(page, NESTED, s) : await openModel(page, model, s);
  return { ...(await fixCamera(page)), errors };
};

for (const model of MODELS) {
  for (const style of STYLES) {
    test(`${model} renders the same twice (${style})`, async ({ page, browser }, info) => {
      const a = await renderApp(page, model, style);
      expect(a.errors).toEqual([]);
      const page2 = await browser.newPage();
      const b = await renderApp(page2, model, style);
      await info.attach(`${model}-${style}.png`, { body: a.png, contentType: "image/png" });

      const diff = await compareImages(page, a.png, b.png);
      info.annotations.push({ type: "frame", description: `${a.frameMs.toFixed(1)} ms; repeat diff mean ${diff.mean.toFixed(2)}` });
      expect(diff.mean).toBeLessThan(0.5);
      expect(diff.over).toBeLessThan(200);
    });
  }
}
