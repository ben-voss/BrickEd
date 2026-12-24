// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, state } from "./helpers.ts";

// duck.ldr: the main model has 9 steps (ending with a STEP line); its Mechanism submodel has 7, and the
// Leg inside it 5. In build order: the main model's steps 1-8, Leg's (9-13), Mechanism's (14-20), and
// the main model's step 9, which places the Mechanism (21).

/** The steps of the document in front, what is drawn, and the file's text. */
const steps = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = (window as any).brickedStore;
    const e = s.editor;
    return {
      count: s.stepCount as number,
      current: s.currentStep as number | null,
      shown: e.sync.placements.filter((p: { key: string }) => e.isShown(p.key)).length as number,
      faded: e.viewer.faded !== null,
      text: e.text as string,
      selectionStep: (e.selectionProperties()?.step ?? null) as number | null,
    };
  });

const bar = (page: Page) => page.getByRole("toolbar", { name: "Steps" });

test("steps: step through, insert, remove, add parts into the step shown, and undo it all", async ({ page }) => {
  const errors = await openModel(page, "duck");
  const original = await steps(page);
  expect(original).toMatchObject({ count: 21, current: null, faded: false });
  await expect(bar(page).getByText("21 steps")).toBeVisible();
  await expect(bar(page).getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");

  // Step 1 shows fewer parts; the next step more. Earlier steps fade.
  await bar(page).getByRole("button", { name: "First step" }).click();
  await expect(bar(page).getByText("Step 1 of 21")).toBeVisible();
  const first = await steps(page);
  expect(first.shown).toBeLessThan(original.shown);
  expect(first.faded).toBe(true);
  await page.locator(".viewport canvas").first().hover();
  await page.keyboard.press("]");
  await expect.poll(async () => (await steps(page)).current).toBe(2);
  expect((await steps(page)).shown).toBeGreaterThan(first.shown);
  // The slider.
  await bar(page).getByRole("slider", { name: "Step" }).fill("5");
  await expect.poll(async () => (await steps(page)).current).toBe(5);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); // (the keys are the view's)
  await page.keyboard.press("[");
  await expect.poll(async () => (await steps(page)).current).toBe(4);
  await page.keyboard.press("[");
  await page.keyboard.press("[");
  await expect.poll(async () => (await steps(page)).current).toBe(2);

  // A new step after step 2 is shown, empty; a pasted part goes into it.
  await bar(page).getByRole("button", { name: "Insert step after" }).click();
  await expect(bar(page).getByText("Step 3 of 22")).toBeVisible();
  expect((await state(page)).undoLabel).toBe("Insert Step");
  const empty = await steps(page);
  await page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).brickedStore.editor.paste("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3005.dat\n", null),
  );
  await expect.poll(async () => (await steps(page)).shown).toBe(empty.shown + 1);
  expect((await steps(page)).selectionStep).toBe(3);
  await expect(page.getByTestId("selection-step")).toHaveText("In step 3 of 22");

  // Removing the step: its part joins step 2, which is shown.
  await bar(page).getByRole("button", { name: "Remove step" }).click();
  await expect(bar(page).getByText("Step 2 of 21")).toBeVisible();
  expect((await steps(page)).selectionStep).toBe(2);

  // Moving the selection to the next step shows that step, so it stays in view.
  await command(page, "step-move-next");
  await expect.poll(async () => (await steps(page)).current).toBe(3);
  expect((await steps(page)).selectionStep).toBe(3);
  expect((await state(page)).selection).toBe(1);
  // And back to step 2 from there ("Move selection here" moves it into the step shown).
  await bar(page).getByRole("button", { name: "Previous step" }).click();
  await expect.poll(async () => (await steps(page)).current).toBe(2);
  expect((await state(page)).selection).toBe(0); // in a later step: not shown, so not selected
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => (window as any).brickedStore.editor.selectAll());
  const all = (await state(page)).selection;
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.select([e.selectedRefs()[0].id]);
  });
  expect(all).toBeGreaterThan(1);
  expect((await steps(page)).selectionStep).toBe(1);
  await bar(page).getByRole("button", { name: "Move selection here" }).click();
  await expect.poll(async () => (await steps(page)).selectionStep).toBe(2);
  expect((await state(page)).undoLabel).toBe("Move to Step");

  // Fading is a setting.
  await bar(page).getByRole("button", { name: "Fade earlier steps" }).click();
  expect((await steps(page)).faded).toBe(false);
  await bar(page).getByRole("button", { name: "Fade earlier steps" }).click();
  expect((await steps(page)).faded).toBe(true);

  // Undoing every edit gives back the file as it was.
  for (let i = 0; i < 5; i++) await command(page, "undo");
  await expect.poll(async () => (await steps(page)).text).toBe(original.text);

  // All steps again.
  await bar(page).getByRole("button", { name: "All" }).click();
  await expect.poll(async () => (await steps(page)).current).toBe(null);
  expect((await steps(page)).shown).toBe(original.shown);
  expect((await steps(page)).faded).toBe(false);
  expect(errors).toEqual([]);
});

/** The file being edited (null: the main model). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const editing = (page: Page) => page.evaluate(() => (window as any).brickedStore.contextFile as string | null);

test("a submodel's steps come before the step that places it, and showing one edits it", async ({ page }) => {
  const errors = await openModel(page, "duck");
  await bar(page).getByRole("button", { name: "Last step" }).click();
  await expect(bar(page).getByText("Step 21 of 21")).toBeVisible();
  await expect(bar(page).getByTestId("step-building")).toHaveCount(0);
  expect(await editing(page)).toBe(null);
  const whole = (await steps(page)).shown;

  // The step before builds the Mechanism (its last step): it is edited, in its copy.
  await bar(page).getByRole("button", { name: "Previous step" }).click();
  await expect(bar(page).getByTestId("step-building")).toHaveText("· Mechanism 7/7");
  expect(await editing(page)).toBe("mechanism.ldr");
  expect((await steps(page)).shown).toBe(whole);

  // Leg's first step: the Leg inside the Mechanism, being built.
  await bar(page).getByRole("slider", { name: "Step" }).fill("9");
  await expect(bar(page).getByTestId("step-building")).toHaveText("· Leg 1/5");
  expect(await editing(page)).toBe("leg.ldr");
  const leg = (await steps(page)).shown;
  expect(leg).toBeLessThan(whole);

  // A step inserted there is the Leg's.
  await bar(page).getByRole("button", { name: "Insert step after" }).click();
  await expect(bar(page).getByText("Step 10 of 22")).toBeVisible();
  await expect(bar(page).getByTestId("step-building")).toHaveText("· Leg 2/6");
  await command(page, "undo");
  await expect(bar(page).getByText("of 21")).toBeVisible();

  // Back to the main model's step 8.
  await bar(page).getByRole("slider", { name: "Step" }).fill("8");
  await expect.poll(async () => editing(page)).toBe(null);
  expect((await steps(page)).shown).toBeLessThan(leg);

  // Entering the Mechanism at step 8 shows its first step (built after 8); leaving it, the step that places it.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const m = e.doc.files[0].lines.find((l: { kind: string; file?: string }) => l.kind === "ref" && /mechanism\.ldr$/i.test(l.file ?? ""));
    e.enterSubmodel(m.id);
  });
  await expect.poll(async () => (await steps(page)).current).toBe(14);
  await expect(bar(page).getByTestId("step-building")).toHaveText("· Mechanism 1/7");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => (window as any).brickedStore.editor.leaveSubmodel());
  await expect.poll(async () => (await steps(page)).current).toBe(21);

  // Dot notation numbers a submodel's steps under the step that places it: the Leg's third step
  // is under the Mechanism's step that places it, under the main model's step 9.
  const sliderWidth = async () => (await bar(page).getByRole("slider", { name: "Step" }).boundingBox())!.width;
  await bar(page).getByRole("button", { name: "All" }).click();
  const width = await sliderWidth();
  await bar(page).getByRole("slider", { name: "Step" }).fill("11");
  await bar(page).getByRole("button", { name: "Number submodel steps 1.1, 1.2" }).click();
  // The slider keeps its width whatever the label says.
  expect(await sliderWidth()).toBe(width);
  await expect(bar(page).getByText(/^Step 9\.\d\.3 \(11 of 21\)/)).toBeVisible();
  await expect(page.getByRole("list", { name: "Model tree" }).locator("li.step.current")).toHaveText(/Step 9\.\d\.3$/);
  await bar(page).getByRole("button", { name: "Number submodel steps 1.1, 1.2" }).click();
  await expect(bar(page).getByText("Step 11 of 21")).toBeVisible();

  // The Model Tree numbers the steps the same way, and its step headers show them.
  await page.getByRole("list", { name: "Model tree" }).getByText("Step 8", { exact: true }).click();
  await expect.poll(async () => (await steps(page)).current).toBe(8);
  expect(errors).toEqual([]);
});
