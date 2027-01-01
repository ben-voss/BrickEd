// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, openText, state } from "./helpers.ts";
import { STEPPED } from "./models.ts";

const tree = (page: Page) => page.getByRole("list", { name: "Model tree" });
const scroller = (page: Page) => page.locator(".tree .scroller");

/** The main model's references, in file order: id and step. */
const mainRefs = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const steps = e.steps();
    return (e.doc.files[0].lines as { kind: string; id: number }[])
      .filter((l) => l.kind === "ref")
      .map((l) => ({ id: l.id, step: steps.stepOf.get(l.id) as number }));
  });

test("a large model lists every part, drawing only the rows in sight", async ({ page }) => {
  const errors = await openModel(page, "pyramid50");
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  const items = parseInt(await page.locator(".tree .header .muted").innerText(), 10);
  expect(items).toBeGreaterThan(5000); // past the old limit
  // Only the rows in sight (and a few more) are in the page.
  expect(await tree(page).locator("li").count()).toBeLessThan(150);

  // Selecting the last part in the view scrolls the list to it.
  const last = (await mainRefs(page)).at(-1)!.id;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate((id) => (window as any).brickedStore.editor.select([id]), last);
  await expect(tree(page).locator(`li[data-id="${last}"]`)).toBeInViewport();
  await expect(tree(page).locator(`li[data-id="${last}"]`)).toHaveClass(/selected/);

  // Scrolling back to the top draws the first rows again.
  await scroller(page).evaluate((el) => (el.scrollTop = 0));
  const first = (await mainRefs(page))[0].id;
  await expect(tree(page).locator(`li[data-id="${first}"]`)).toBeInViewport();
  expect(errors).toEqual([]);
});

test("selecting parts scrolls the first of them into view, unfolding the steps they are in", async ({ page }) => {
  const errors = await openModel(page, "pyramid50");
  const refs = await mainRefs(page);
  const select = (ids: number[]) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    page.evaluate((ids) => (window as any).brickedStore.editor.select(ids), ids);
  const row = (id: number) => tree(page).locator(`li[data-id="${id}"]`);

  // Steps start folded: the last part's step unfolds, and the list scrolls to the end it grew to.
  const last = refs.at(-1)!.id;
  await select([last]);
  await expect(row(last)).toBeInViewport();

  // The last part of the biggest step, with every step folded again: the list grows by the whole step.
  await page.getByRole("button", { name: "Fold all steps", exact: true }).click();
  await scroller(page).evaluate((el) => (el.scrollTop = 0));
  const sizes = new Map<number, number>();
  for (const r of refs) sizes.set(r.step, (sizes.get(r.step) ?? 0) + 1);
  const big = [...sizes].sort((a, b) => b[1] - a[1])[0][0];
  const end = refs.filter((r) => r.step === big).at(-1)!.id;
  await select([end]);
  await expect(row(end)).toBeInViewport();

  // Several parts: the first of them, in tree order, whichever was selected first.
  await scroller(page).evaluate((el) => (el.scrollTop = 0));
  const middle = refs[Math.floor(refs.length / 2)];
  const later = refs.find((r) => r.step > middle.step)!;
  await select([later.id, middle.id]);
  await expect(row(middle.id)).toBeInViewport();
  expect(errors).toEqual([]);
});

test("step headers: show a step, later steps dimmed, a later row shows its step", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  const headers = tree(page).locator("li.step");
  await expect(headers.first()).toHaveText(/Step 1$/);
  await headers.filter({ hasText: "Step 3" }).first().click();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.currentStep)).toBe(3);
  await expect(headers.filter({ hasText: "Step 3" }).first()).toHaveClass(/current/);
  const refs = await mainRefs(page);
  const later = refs.find((r) => r.step === 5)!;
  await expect(tree(page).locator(`li[data-id="${later.id}"]`)).toHaveClass(/later/);
  // Clicking it shows its step, and selects it.
  await tree(page).locator(`li[data-id="${later.id}"]`).click();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.currentStep)).toBe(5);
  expect((await state(page)).selection).toBe(1);
  // Clicking the shown step's header shows every step again.
  await headers.filter({ hasText: "Step 5" }).first().click();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.currentStep)).toBe(null);
  expect(errors).toEqual([]);
});

test("steps start folded; they unfold by hand, all at once, or to show a part or the step shown", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  const step1 = tree(page).locator("li.step").first();
  const inStep1 = (await mainRefs(page)).filter((r) => r.step === 1);
  // Steps start folded: only their headers, each saying how many parts it adds.
  await expect(tree(page).locator(`li[data-id="${inStep1[0].id}"]`)).toHaveCount(0);
  await expect(step1).toContainText(`${inStep1.length} part`);
  // The tree's count is still every item of the model.
  expect(parseInt(await page.locator(".tree .header .muted").innerText(), 10)).toBe((await mainRefs(page)).length);

  // Selecting one of its parts (as in a view) unfolds it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate((id) => (window as any).brickedStore.editor.select([id]), inStep1[0].id);
  await expect(tree(page).locator(`li[data-id="${inStep1[0].id}"]`)).toHaveClass(/selected/);

  // Folded and unfolded by hand; folding doesn't change the step shown.
  await step1.getByRole("button", { name: "Fold step 1", exact: true }).click();
  await expect(tree(page).locator(`li[data-id="${inStep1[0].id}"]`)).toHaveCount(0);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expect(await page.evaluate(() => (window as any).brickedStore.currentStep)).toBe(null);
  await step1.getByRole("button", { name: "Unfold step 1", exact: true }).click();
  await expect(tree(page).locator(`li[data-id="${inStep1[0].id}"]`)).toBeVisible();

  // Fold all, and unfold all.
  await page.getByRole("button", { name: "Fold all steps", exact: true }).click();
  await expect(tree(page).locator("li.part")).toHaveCount(0);
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  await expect(tree(page).locator(`li[data-id="${inStep1[0].id}"]`)).toBeVisible();

  // Showing a step unfolds it.
  await page.getByRole("button", { name: "Fold all steps", exact: true }).click();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => (window as any).brickedStore.editor.setStep(1));
  await expect(tree(page).locator(`li[data-id="${inStep1[0].id}"]`)).toBeVisible();
  expect(errors).toEqual([]);
});

test("the delete button beside a row's eye deletes that part, one undo step", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  const before = await mainRefs(page);
  const row = tree(page).locator(`li[data-id="${before[0].id}"]`);
  // Shown on hover, beside the eye.
  await row.hover();
  const file = await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (id) => (window as any).brickedStore.editor.doc.files[0].lines.find((l: { id?: number }) => l.id === id).file as string,
    before[0].id,
  );
  await row.getByRole("button", { name: `Delete ${file}` }).click();
  await expect.poll(async () => (await mainRefs(page)).length).toBe(before.length - 1);
  expect((await mainRefs(page)).some((r) => r.id === before[0].id)).toBe(false);
  expect((await state(page)).undoLabel).toBe("Delete Part");
  await command(page, "undo");
  await expect.poll(async () => (await mainRefs(page)).length).toBe(before.length);
  expect(errors).toEqual([]);
});

test("dragging rows reorders them, or moves them into another step, one undo step each", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  const before = await mainRefs(page);
  const text = await page.evaluate(() => (window as unknown as { brickedStore: { editor: { text: string } } }).brickedStore.editor.text);
  const row = (id: number) => tree(page).locator(`li[data-id="${id}"]`);

  // The first part below the third: the second and third move up.
  await row(before[0].id).dragTo(row(before[2].id), { targetPosition: { x: 40, y: 16 } });
  await expect.poll(async () => (await mainRefs(page)).slice(0, 3).map((r) => r.id)).toEqual([before[1].id, before[2].id, before[0].id]);
  expect((await state(page)).undoLabel).toBe("Move Part in List");

  // Onto a step header: into that step, at its start.
  const header = tree(page).locator("li.step", { hasText: "Step 2" }).first();
  await row(before[1].id).dragTo(header);
  await expect.poll(async () => (await mainRefs(page)).find((r) => r.id === before[1].id)!.step).toBe(2);
  const step2 = (await mainRefs(page)).filter((r) => r.step === 2);
  expect(step2[0].id).toBe(before[1].id);

  // A selection moves together.
  const ids = [before[3].id, before[4].id];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate((ids) => (window as any).brickedStore.editor.select(ids), ids);
  await row(ids[0]).dragTo(row(before[0].id), { targetPosition: { x: 40, y: 3 } });
  // Step 1 was [2, 0, 3, 4] (part 1 went to step 2): 3 and 4 go before 0.
  await expect
    .poll(async () => (await mainRefs(page)).slice(0, 4).map((r) => r.id))
    .toEqual([before[2].id, before[3].id, before[4].id, before[0].id]);
  expect((await state(page)).undoLabel).toBe("Move Parts in List");

  for (let i = 0; i < 3; i++) await command(page, "undo");
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { brickedStore: { editor: { text: string } } }).brickedStore.editor.text))
    .toBe(text);
  expect(errors).toEqual([]);
});

test("a row's menu moves the selection to the top or bottom of its step, when it is all in one step", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  const before = await mainRefs(page);
  // A step with at least three parts.
  const counts = new Map<number, number>();
  for (const r of before) counts.set(r.step, (counts.get(r.step) ?? 0) + 1);
  const step = [...counts].find(([, n]) => n >= 3)![0];
  const inStep = (refs: { id: number; step: number }[]) => refs.filter((r) => r.step === step).map((r) => r.id);
  const ids = inStep(before);
  const menu = page.getByRole("menu", { name: "Context menu" });
  const item = (name: string) => menu.getByRole("menuitem", { name, exact: true });
  const rightClick = async (id: number) => {
    const row = tree(page).locator(`li[data-id="${id}"]`);
    await row.scrollIntoViewIfNeeded();
    await row.click({ button: "right" });
  };

  // The last part of the step, to the top.
  await rightClick(ids.at(-1)!);
  // Cut, Copy and Paste first, then hiding; these two last.
  const labels = await menu.getByRole("menuitem").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  expect(labels.slice(0, 3)).toEqual(["Cut", "Copy", "Paste"]);
  expect(labels.indexOf("Hide")).toBeGreaterThan(labels.indexOf("Paste"));
  expect(labels.slice(labels.indexOf("Hide"), labels.indexOf("Hide") + 3)).toEqual(["Hide", "Hide Others", "Show All"]);
  expect(labels.slice(-2)).toEqual(["Move to Top of Step", "Move to Bottom of Step"]);
  await item("Move to Top of Step").click();
  await expect.poll(async () => inStep(await mainRefs(page))).toEqual([ids.at(-1), ...ids.slice(0, -1)]);
  expect((await state(page)).undoLabel).toBe("Move to Top of Step");

  // Back again, to the bottom: as it was.
  await rightClick(ids.at(-1)!);
  await item("Move to Bottom of Step").click();
  await expect.poll(async () => inStep(await mainRefs(page))).toEqual(ids);

  // Parts of two steps: both are disabled.
  const other = before.find((r) => r.step !== step)!.id;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate((sel) => (window as any).brickedStore.editor.select(sel), [ids[0], other]);
  await rightClick(ids[0]);
  await expect(item("Move to Top of Step")).toHaveAttribute("aria-disabled", "true");
  await expect(item("Move to Bottom of Step")).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");

  await command(page, "undo");
  await command(page, "undo");
  await expect.poll(async () => (await mainRefs(page)).map((r) => r.id)).toEqual(before.map((r) => r.id));
  expect(errors).toEqual([]);
});

test("moving the selection to the top or bottom of its step scrolls the list to follow it", async ({ page }) => {
  const errors = await openModel(page, "pyramid50");
  const refs = await mainRefs(page);
  // The biggest step: far longer than the list is high.
  const sizes = new Map<number, number>();
  for (const r of refs) sizes.set(r.step, (sizes.get(r.step) ?? 0) + 1);
  const big = [...sizes].sort((a, b) => b[1] - a[1])[0][0];
  const ids = refs.filter((r) => r.step === big).map((r) => r.id);
  const row = (id: number) => tree(page).locator(`li[data-id="${id}"]`);
  const run = (code: string) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    page.evaluate((code) => new Function("ed", code)((window as any).brickedStore.editor), code);

  // The last two parts of the step, selected: the list scrolls to them, at the step's end.
  const set = ids.slice(-2);
  await run(`ed.select(${JSON.stringify(set)})`);
  await expect(row(set[0])).toBeInViewport();

  // To the top of the step: the list follows them up, the whole set in sight.
  await run(`ed.moveSelectionInStep("top")`);
  await expect
    .poll(async () =>
      (await mainRefs(page))
        .filter((r) => r.step === big)
        .map((r) => r.id)
        .slice(0, 2),
    )
    .toEqual(set);
  await expect(row(set[0])).toBeInViewport();
  await expect(row(set[1])).toBeInViewport();
  await expect(row(ids.at(-3)!)).not.toBeInViewport();

  // And back to the bottom: down again.
  await run(`ed.moveSelectionInStep("bottom")`);
  await expect(row(set[0])).toBeInViewport();
  await expect(row(set[1])).toBeInViewport();
  await expect(row(ids[0])).not.toBeInViewport();
  expect(errors).toEqual([]);
});

test("a step header's delete button deletes the step and its parts, one undo step", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  const text = () => page.evaluate(() => (window as any).brickedStore.editor.text as string); // eslint-disable-line @typescript-eslint/no-explicit-any
  const stepLines = (t: string) => t.split("\n").filter((l) => /^0\s+(ROT)?STEP\b/i.test(l.trim())).length;
  const before = await text();
  const refs = await mainRefs(page);
  // The main model's second step, with its parts.
  const gone = refs.filter((r) => r.step === 2).map((r) => r.id);
  expect(gone.length).toBeGreaterThan(0);
  const header = tree(page).locator("li.step:not(.inner)").nth(1);
  const button = header.getByRole("button", { name: /^Delete step / });
  await header.hover();
  await expect(button).toHaveAttribute("title", `Delete this step and its ${gone.length === 1 ? "part" : `${gone.length} parts`}`);
  await button.click();

  await expect.poll(async () => (await mainRefs(page)).length).toBe(refs.length - gone.length);
  const after = await mainRefs(page);
  expect(after.some((r) => gone.includes(r.id))).toBe(false);
  // The step is gone too: the next one's parts take its number.
  expect(stepLines(await text())).toBe(stepLines(before) - 1);
  const third = refs.filter((r) => r.step === 3).map((r) => r.id);
  expect(after.filter((r) => r.step === 2).map((r) => r.id)).toEqual(third);
  expect((await state(page)).undoLabel).toBe("Delete Step");

  // One undo puts it all back.
  await command(page, "undo");
  await expect.poll(text).toBe(before);
  expect(errors).toEqual([]);
});

test("in a narrow panel, long names are cut short and the row's buttons stay in it, the eye at the right", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const name = "A very long submodel name that will not fit in a narrow panel";
  const text = [
    "0 FILE main.ldr",
    `1 16 0 0 0 1 0 0 0 1 0 0 0 1 ${name}.ldr`,
    `1 16 100 0 0 1 0 0 0 1 0 0 0 1 ${name}.ldr`,
    "0 NOFILE",
    `0 FILE ${name}.ldr`,
    "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
    "0 NOFILE",
    "",
  ].join("\n");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name: "long.mpd", mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  await expect(tree(page).locator("li.part").first()).toContainText(name);
  await page.addStyleTag({ content: ".panel.tree { width: 200px !important; }" });

  const row = tree(page).locator("li.part").first();
  await row.hover();
  const box = (await row.boundingBox())!;
  const del = (await row.getByRole("button", { name: `Delete this copy of ${name}.ldr` }).boundingBox())!;
  const eye = (await row.getByRole("button", { name: `Hide ${name}.ldr` }).boundingBox())!;
  expect(eye.x + eye.width).toBeLessThanOrEqual(box.x + box.width);
  expect(del.x + del.width).toBeLessThanOrEqual(eye.x);
  // The submodel's tools fit too, left of delete.
  const rename = (await row.getByRole("button", { name: `Rename ${name}.ldr` }).boundingBox())!;
  expect(rename.x).toBeGreaterThanOrEqual(box.x);
  expect(rename.x + rename.width).toBeLessThanOrEqual(del.x);
  // The name is cut short (its title has all of it); the row says it is a submodel with two copies.
  const file = row.locator(".file");
  expect(await file.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await expect(file).toHaveAttribute("title", name);
  await expect(row.locator(".desc")).toHaveAttribute("title", "Submodel, 2 copies");
  // A step header: an icon and its number (the main model's step comes after the submodel's).
  await expect(tree(page).locator("li.step").first()).toHaveText("Step 2");
  expect(errors).toEqual([]);
});
