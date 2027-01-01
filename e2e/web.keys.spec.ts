// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test } from "@playwright/test";
import { openModel, openText, state } from "./helpers.ts";
import { STEPPED } from "./models.ts";

test("Caps Lock doesn't shift the view keys; ⇧⌘A selects none; ⌘Y redoes", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  const start = (await state(page)).matrix;

  // R turns one way.
  await page.keyboard.press("r");
  const turned = (await state(page)).matrix;
  expect(turned).not.toEqual(start);
  await page.keyboard.press("ControlOrMeta+z");
  expect((await state(page)).matrix).toEqual(start);

  // E turns it back; T tilts and Y tilts back; ⌥R turns by a degree (by the key's place: ⌥ changes what it types).
  await page.keyboard.press("r");
  await page.keyboard.press("e");
  expect((await state(page)).matrix).toEqual(start);
  await page.keyboard.press("t");
  expect((await state(page)).matrix).not.toEqual(start);
  await page.keyboard.press("y");
  expect((await state(page)).matrix).toEqual(start);
  await page.keyboard.press("Alt+r");
  const degree = (await state(page)).matrix!;
  expect(degree[2]).toBeCloseTo(Math.sin(Math.PI / 180), 6);
  for (let i = 0; i < 5; i++) await page.keyboard.press("ControlOrMeta+z");
  expect((await state(page)).matrix).toEqual(start);

  // With Caps Lock on, the key types "R" but Shift isn't held: the same turn as r, not ⇧R's.
  await page.evaluate(() =>
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "R", code: "KeyR", shiftKey: false, bubbles: true, cancelable: true })),
  );
  expect((await state(page)).matrix).toEqual(turned);

  // ⌘Y / Ctrl+Y redoes, as ⇧⌘Z does.
  await page.keyboard.press("ControlOrMeta+z");
  expect((await state(page)).matrix).toEqual(start);
  await page.keyboard.press("ControlOrMeta+y");
  expect((await state(page)).matrix).toEqual(turned);

  // ⇧⌘A / Ctrl+Shift+A selects none.
  await page.keyboard.press("ControlOrMeta+Shift+a");
  await expect.poll(async () => (await state(page)).selection).toBe(0);
  expect(errors).toEqual([]);
});

test("on Windows and Linux, Alt+← and Alt+→ never reach the browser as Back and Forward; [ and ] change the step", async ({ page }) => {
  // As a Windows browser: navigator.platform is all the app goes by.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "platform", { get: () => "Win32" }));
  const errors = await openText(page, STEPPED);
  const url = page.url();
  // Whether the last keydown was stopped from doing what the browser does with it.
  await page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    window.addEventListener("keydown", (e) => ((window as any).lastPrevented = e.defaultPrevented)),
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const prevented = () => page.evaluate(() => (window as any).lastPrevented as boolean);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const step = () => page.evaluate(() => (window as any).brickedStore.currentStep as number | null);

  // In the view: [ the step before, ] the one after; Alt+← (a fine move, with nothing selected nothing) isn't Back.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => (window as any).brickedStore.editor.setStep(3));
  await page.locator(".viewport canvas").first().hover();
  await page.keyboard.press("[");
  await expect.poll(step).toBe(2);
  await page.keyboard.press("]");
  await expect.poll(step).toBe(3);
  await page.keyboard.press("Alt+ArrowLeft");
  expect(await prevented()).toBe(true);
  expect(await step()).toBe(3);

  // In a text field too: the step stays, but the browser still doesn't go back.
  const search = page.locator(".library input").first();
  await search.focus();
  await page.keyboard.press("Alt+ArrowLeft");
  expect(await prevented()).toBe(true);
  expect(await step()).toBe(3);
  expect(page.url()).toBe(url);
  expect(errors).toEqual([]);
});

test("a mouse's back and forward buttons don't leave the page", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // Every event of a back (3) or forward (4) click is stopped; the browser acts on one of them.
  const stopped = await page.evaluate(() =>
    [3, 4].flatMap((button) =>
      (["pointerdown", "pointerup", "mousedown", "mouseup", "auxclick"] as const).map((type) => {
        const Event = type.startsWith("pointer") ? PointerEvent : MouseEvent;
        const e = new Event(type, { button, bubbles: true, cancelable: true });
        document.querySelector(".viewport canvas")!.dispatchEvent(e);
        return e.defaultPrevented;
      }),
    ),
  );
  expect(stopped.every(Boolean)).toBe(true);
  // Other buttons go on as before: a left press isn't stopped here.
  const left = await page.evaluate(() => {
    const e = new MouseEvent("mouseup", { button: 0, bubbles: true, cancelable: true });
    document.querySelector(".tree")!.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(left).toBe(false);
  expect(errors).toEqual([]);
});

test("a sideways trackpad swipe can't overscroll the page into Back or Forward", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const behaviour = await page.evaluate(() =>
    [document.documentElement, document.body].map((el) => getComputedStyle(el).overscrollBehaviorX),
  );
  expect(behaviour).toEqual(["none", "none"]);
  expect(errors).toEqual([]);
});

test("on Windows and Linux, releasing Alt after using it doesn't open the menu bar; Alt alone still does", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "platform", { get: () => "Win32" }));
  const errors = await openModel(page, "pyramid4");
  // Whether the last Alt release was kept from the window (its menu bar).
  await page.evaluate(() =>
    window.addEventListener("keyup", (e) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (e.key === "Alt") (window as any).altKept = e.defaultPrevented;
    }),
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const kept = () => page.evaluate(() => (window as any).altKept as boolean);

  // Alt alone: the window gets it, so the menu bar opens as usual.
  await page.keyboard.press("Alt");
  expect(await kept()).toBe(false);

  // Alt+H (show all): the release is kept.
  await page.keyboard.down("Alt");
  await page.keyboard.press("h");
  await page.keyboard.up("Alt");
  expect(await kept()).toBe(true);

  // Shift+Alt-drag (a box that takes away): kept too.
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await page.keyboard.down("Shift");
  await page.keyboard.down("Alt");
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await page.keyboard.up("Shift");
  expect(await kept()).toBe(true);

  // And Alt alone again afterwards: back to the window.
  await page.keyboard.press("Alt");
  expect(await kept()).toBe(false);
  expect(errors).toEqual([]);
});
