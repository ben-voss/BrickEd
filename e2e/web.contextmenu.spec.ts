// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, state } from "./helpers.ts";

const menu = (page: Page) => page.getByRole("menu", { name: "Context menu" });
const item = (page: Page, name: string | RegExp) => menu(page).getByRole("menuitem", { name, exact: true });
const tree = (page: Page) => page.getByRole("list", { name: "Model tree" });

/** The main model's reference ids, in file order. */
const mainIds = (page: Page) =>
  page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((window as any).brickedStore.editor.doc.files[0].lines as { kind: string; id: number }[])
      .filter((l) => l.kind === "ref")
      .map((l) => l.id),
  );

test("right-clicking a view selects the part under the pointer and offers the selection's commands", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  const at = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.4 };

  // A right-drag pans, with no menu.
  await page.mouse.move(at.x, at.y);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(at.x + 40, at.y + 20, { steps: 4 });
  await page.mouse.up({ button: "right" });
  await expect(menu(page)).toHaveCount(0);
  expect((await state(page)).selection).toBe(0);

  // A right-click selects the brick and opens the menu there.
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(menu(page)).toBeVisible();
  expect((await state(page)).selection).toBe(1);
  await expect(item(page, "Copy")).toBeVisible();
  // Last, moving the selection within its step (one part: one step, so enabled).
  const labels = await menu(page)
    .getByRole("menuitem")
    .evaluateAll((els) => els.map((el) => [el.getAttribute("aria-label"), el.getAttribute("aria-disabled")]));
  expect(labels.slice(-2)).toEqual([
    ["Move to Top of Step", null],
    ["Move to Bottom of Step", null],
  ]);
  // Moving the pointer while the menu is open leaves the view where it was (the right-click's pan has ended).
  const camera = () =>
    page.evaluate(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      [...(window as any).brickedStore.editor.viewer.views.values()][0].camera.position.toArray(),
    );
  // (Once the earlier right-drag's easing has settled.)
  let still = await camera();
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(100);
    const now = await camera();
    if (now.every((v: number, k: number) => Math.abs(v - still[k]) < 1e-3)) break;
    still = now;
  }
  for (let i = 1; i <= 6; i++) await page.mouse.move(at.x - i * 30, at.y + i * 20);
  await page.waitForTimeout(300);
  // (Within an LDU: the easing's last fractions. Panning with the menu open moved it by a hundred.)
  (await camera()).forEach((v: number, k: number) => expect(Math.abs(v - still[k])).toBeLessThan(1));
  // Esc closes it, leaving the selection.
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  expect((await state(page)).selection).toBe(1);

  // On a Mac, ⌃-click opens it too (and selects nothing more).
  if (process.platform === "darwin") {
    await page.mouse.click(1, 1); // away: closes it
    await page.keyboard.down("Control");
    await page.mouse.click(at.x, at.y);
    await page.keyboard.up("Control");
    await expect(menu(page)).toBeVisible();
    expect((await state(page)).selection).toBe(1);
    await page.keyboard.press("Escape");
  }

  // Move to Top of Step from the menu, over empty space (which keeps the selection): the last part of a step
  // with several goes before the others.
  const refs = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const e = (window as any).brickedStore.editor;
      const { stepOf } = e.steps();
      return (e.doc.files[0].lines as { kind: string; id: number }[])
        .filter((l) => l.kind === "ref")
        .map((l) => ({ id: l.id, step: stepOf.get(l.id) as number }));
    });
  const inStep = async (step: number) => (await refs()).filter((r) => r.step === step).map((r) => r.id);
  const step = (await refs()).find((r, _, all) => all.filter((o) => o.step === r.step).length > 1)!.step;
  const ids = await inStep(step);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate((id) => (window as any).brickedStore.editor.select([id]), ids.at(-1));
  await page.mouse.click(box.x + 8, box.y + box.height - 8, { button: "right" });
  await item(page, "Move to Top of Step").click();
  await expect.poll(() => inStep(step)).toEqual([ids.at(-1), ...ids.slice(0, -1)]);
  expect((await state(page)).undoLabel).toBe("Move to Top of Step");
  await command(page, "undo");
  await expect.poll(() => inStep(step)).toEqual(ids);

  // Delete from the menu (of the brick under the pointer).
  await page.mouse.click(1, 1);
  const before = (await state(page)).placements;
  await page.mouse.click(at.x, at.y, { button: "right" });
  await item(page, "Delete").click();
  await expect(menu(page)).toHaveCount(0);
  await expect.poll(async () => (await state(page)).placements).toBe(before - 1);
  expect((await state(page)).undoLabel).toMatch(/^Delete/);
  expect(errors).toEqual([]);
});

test("the model tree's menus: hide and show a part, move parts to a new submodel, add a step", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  const [a, b] = await mainIds(page);
  const row = tree(page).locator(`li[data-id="${a}"]`);

  // Right-clicking a row selects it; Hide hides it, and its menu then offers Show.
  await row.click({ button: "right" });
  expect((await state(page)).selection).toBe(1);
  await item(page, "Hide").click();
  await expect(row).toHaveClass(/hidden/);
  await row.click({ button: "right" });
  await item(page, "Show").click();
  await expect(row).not.toHaveClass(/hidden/);

  // With two rows selected, the menu acts on both: into a new submodel.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate((ids) => (window as any).brickedStore.editor.select(ids), [a, b]);
  await tree(page).locator(`li[data-id="${b}"]`).click({ button: "right" });
  expect((await state(page)).selection).toBe(2);
  await expect(item(page, "Delete 2 Parts")).toBeVisible();
  await item(page, "Move to New Submodel").click();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.submodels().length)).toBe(1);
  expect((await state(page)).undoLabel).toBe("Move to New Submodel");

  // A step header's menu adds a step after it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const steps = await page.evaluate(() => (window as any).brickedStore.stepCount);
  await tree(page).locator("li.step").first().click({ button: "right" });
  await item(page, "Insert Step After").click();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.stepCount)).toBe(steps + 1);
  expect(errors).toEqual([]);
});

test("the keys work the menu, and a colour's menu selects the parts in it", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const chip = page.getByRole("group", { name: "Colours in this model" }).locator("button").first();
  const code = Number(await chip.getAttribute("data-code"));
  await chip.click({ button: "right" });
  await expect(menu(page)).toBeFocused();
  // Down to the first item that can be chosen (Recolour is off with nothing selected), then on to Select.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menu(page).locator(".item.active")).toHaveText(/^Select .* Parts$/);
  await page.keyboard.press("Enter");
  await expect(menu(page)).toHaveCount(0);
  // Every part selected is in that colour.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.selectionColors)).toEqual([code]);
  expect((await state(page)).selection).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
