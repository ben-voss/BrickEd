// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, openText, state } from "./helpers.ts";
import { STEPPED } from "./models.ts";

/** Every drawn copy as "part @ matrix" (rounded), sorted: the model as drawn, whatever its structure. */
const drawn = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    return (e.sync.placements as { part: string; color: number; m: number[] }[])
      .map((p) => `${p.part} ${p.color} @ ${p.m.map((n) => Math.round(n * 1000) / 1000).join(" ")}`)
      .sort();
  });

/** The document's text and its submodels. */
const doc = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    return { text: e.text as string, submodels: e.submodels() as { name: string; key: string; uses: number }[] };
  });

type Line = { kind: "ref"; id: number; file: string } | { kind: "raw"; text: string };
/** A file's lines (the main model's when key is null). */
const lines = (page: Page, key: string | null) =>
  page.evaluate((key) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const files = (window as any).brickedStore.editor.doc.files as { key: string; lines: Line[] }[];
    return (key ? files.find((f) => f.key === key)! : files[0]).lines;
  }, key);
const refs = async (page: Page, key: string | null) =>
  (await lines(page, key)).filter((l): l is Extract<Line, { kind: "ref" }> => l.kind === "ref");

const list = (page: Page) => page.getByRole("list", { name: "Model tree" });
/** The (first) row of a submodel in the Model Tree: a copy of it, or its row under Unused submodels. */
const row = (page: Page, key: string) => list(page).locator(`[data-key="${key}"]`).first();

/** Scrolls the Model Tree (which draws only the rows in sight) until a submodel's row is drawn. */
async function reveal(page: Page, key: string) {
  const scroll = (to: "top" | "down") =>
    page.evaluate((t) => {
      const el = document.querySelector(".panel.tree .scroller")!;
      if (t === "top") el.scrollTop = 0;
      else if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) return true;
      else el.scrollTop += el.clientHeight / 2;
      return false;
    }, to);
  await scroll("top");
  for (let i = 0; i < 200; i++) {
    // Drawn: bring it to the middle of the list, so hovering it doesn't scroll other rows in or out.
    // (The list may redraw between looking and scrolling: then look again.)
    const centred = await page.evaluate((k) => {
      const el = document.querySelector(`[aria-label="Model tree"] [data-key="${k}"]`);
      el?.scrollIntoView({ block: "center" });
      return !!el;
    }, key);
    if (centred) {
      await page.waitForTimeout(50);
      return;
    }
    if (await scroll("down")) return;
    await page.waitForTimeout(20);
  }
}

/** A submodel row's tool button (shown when the row is hovered). */
async function tool(page: Page, key: string, name: string) {
  await reveal(page, key);
  await row(page, key).hover();
  return page.getByRole("button", { name });
}

test("move parts into a new submodel, rename it, inline it, delete it, and undo it all", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const original = await doc(page);
  const picture = await drawn(page);
  expect(original.submodels).toEqual([]);

  // Two parts into a new submodel (⌘G): one reference takes their place, selected; nothing moves.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const refs = e.doc.files[0].lines.filter((l: { kind: string }) => l.kind === "ref");
    e.select(refs.slice(0, 2).map((l: { id: number }) => l.id));
  });
  expect((await state(page)).selection).toBe(2);
  await command(page, "submodel-from-selection");
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Move to New Submodel");
  expect((await state(page)).selection).toBe(1);
  await expect.poll(async () => drawn(page)).toEqual(picture);
  const made = await doc(page);
  expect(made.submodels).toEqual([{ name: "Submodel.ldr", key: "submodel.ldr", uses: 1 }]);
  expect(made.text).toContain("0 FILE Submodel.ldr");

  // Its row in the Model Tree renames it.
  await (await tool(page, "submodel.ldr", "Rename Submodel.ldr")).click();
  await page.getByRole("textbox", { name: "New name for Submodel.ldr" }).fill("Roof");
  await page.keyboard.press("Enter");
  await reveal(page, "roof.ldr");
  await expect(row(page, "roof.ldr")).toContainText("Roof");
  expect((await doc(page)).text).toMatch(/0 FILE Roof\.ldr[\s\S]*0 Name: Roof\.ldr/);
  expect((await doc(page)).text).not.toContain("Submodel.ldr");

  // A new, empty submodel is entered; a name that's taken is refused.
  await page.getByRole("button", { name: "New submodel" }).click();
  await expect.poll(async () => page.evaluate(() => (window as any).brickedStore.contextFile)).toBe("submodel.ldr"); // eslint-disable-line @typescript-eslint/no-explicit-any
  await (await tool(page, "submodel.ldr", "Rename Submodel.ldr")).click();
  await page.getByRole("textbox", { name: "New name for Submodel.ldr" }).fill("roof");
  await expect(page.locator(".tree").getByRole("alert")).toHaveText("There is already a file called Roof.ldr.");
  await page.keyboard.press("Enter");
  await expect(page.locator(".tree").getByRole("alert")).toBeVisible(); // still renaming
  await page.keyboard.press("Escape");
  await reveal(page, "submodel.ldr");
  await expect(row(page, "submodel.ldr")).toContainText("Submodel");

  // Back out, select the Roof copy, and inline it (⇧⌘G): its two parts come back, selected, where they were.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.setContext([], []);
    e.select(
      e.doc.files[0].lines
        .filter((l: { kind: string; file: string }) => l.kind === "ref" && l.file === "Roof.ldr")
        .map((l: { id: number }) => l.id),
    );
  });
  expect((await state(page)).selection).toBe(1);
  await command(page, "submodel-inline");
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Inline Submodel");
  expect((await state(page)).selection).toBe(2);
  await expect.poll(async () => drawn(page)).toEqual(picture);
  // Roof is no longer used: it's listed after the tree.
  await reveal(page, "roof.ldr");
  await expect(row(page, "roof.ldr")).toHaveClass(/unused/);

  // Deleting an unused submodel.
  await (await tool(page, "roof.ldr", "Delete Roof.ldr")).click();
  await expect(list(page).locator('[data-key="roof.ldr"]')).toHaveCount(0);

  // Undoing everything gives back the file as it was.
  for (let i = 0; i < 5; i++) await command(page, "undo");
  await expect.poll(async () => (await doc(page)).text).toBe(original.text);
  expect(errors).toEqual([]);
});

test("a model's submodels: edit one, add a copy, delete one with its copies", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  const before = await doc(page);
  expect(before.submodels.map((s) => [s.name, s.uses])).toEqual([
    ["Leg.ldr", 2],
    ["Mechanism.ldr", 1],
  ]);

  // Double-clicking Mechanism's row edits it; its Legs show in the tree below it.
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  await reveal(page, "mechanism.ldr");
  await row(page, "mechanism.ldr").dblclick();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(async () => page.evaluate(() => (window as any).brickedStore.contextFile)).toBe("mechanism.ldr");
  await expect(row(page, "mechanism.ldr")).toHaveClass(/editing/);
  await expect(list(page).locator('[data-key="leg.ldr"]')).toHaveCount(2);

  // Edit Leg: in its first copy (inside Mechanism).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => (window as any).brickedStore.editor.editSubmodel("leg.ldr"));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(async () => page.evaluate(() => (window as any).brickedStore.contextFile)).toBe("leg.ldr");
  await reveal(page, "leg.ldr");
  await expect(row(page, "leg.ldr")).toHaveClass(/editing/);

  // Add a copy of Leg into Mechanism (the file being edited one level out).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => (window as any).brickedStore.editor.leaveSubmodel());
  const parts = (await state(page)).placements;
  await (await tool(page, "leg.ldr", "Add a copy of Leg.ldr")).click();
  await reveal(page, "leg.ldr");
  await expect(row(page, "leg.ldr")).toContainText("3 copies");
  await expect.poll(async () => (await state(page)).placements).toBeGreaterThan(parts);

  // Deleting Mechanism removes its copy too (and so the Legs in it): one undo puts it all back.
  await (await tool(page, "mechanism.ldr", "Delete Mechanism.ldr")).click();
  await expect(list(page).locator('[data-key="mechanism.ldr"]')).toHaveCount(0);
  expect((await doc(page)).text).not.toContain("Mechanism.ldr");
  await command(page, "undo");
  await command(page, "undo");
  await expect.poll(async () => (await doc(page)).text).toBe(before.text);
  expect(errors).toEqual([]);
});

test("cloning a copy of a submodel makes it a submodel of its own, to change apart from the others", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  const before = await doc(page);
  const shown = await drawn(page);
  const menu = page.getByRole("menu", { name: "Context menu" });

  // In Mechanism (double-click to edit it), right-click its second Leg, and Clone it.
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  await reveal(page, "mechanism.ldr");
  await row(page, "mechanism.ldr").dblclick();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(async () => page.evaluate(() => (window as any).brickedStore.contextFile)).toBe("mechanism.ldr");
  await reveal(page, "leg.ldr");
  const legs = list(page).locator('[data-key="leg.ldr"]');
  await expect(legs).toHaveCount(2);
  const id = (await refs(page, "mechanism.ldr")).filter((r) => r.file === "Leg.ldr")[1].id;
  await legs.nth(1).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Clone", exact: true }).click();

  await expect
    .poll(async () => (await doc(page)).submodels.map((s) => [s.name, s.uses]))
    .toEqual([
      ["Leg.ldr", 1],
      ["Mechanism.ldr", 1],
      ["Leg (2).ldr", 1],
    ]);
  // The same copy, where it was, now of the clone: the model looks the same.
  expect(await refs(page, "mechanism.ldr")).toContainEqual(expect.objectContaining({ id, file: "Leg (2).ldr" }));
  expect(await drawn(page)).toEqual(shown);

  // Changing the clone leaves the original Leg as it was.
  const leg = (await refs(page, "leg.ldr")).map((r) => r.id);
  const clone = (await refs(page, "leg (2).ldr")).map((r) => r.id);
  await page.evaluate((ids) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.editSubmodel("leg (2).ldr");
    e.select(ids);
  }, clone);
  await command(page, "delete");
  await expect.poll(async () => (await refs(page, "leg (2).ldr")).length).toBe(0);
  expect((await refs(page, "leg.ldr")).map((r) => r.id)).toEqual(leg);

  // Two undos: the deletion, then the clone.
  await command(page, "undo");
  await command(page, "undo");
  await expect.poll(async () => (await doc(page)).text).toBe(before.text);
  expect(errors).toEqual([]);
});

test("a submodel's row shows its own name, whatever case the reference spells it in, as renaming starts from", async ({ page }) => {
  await openText(page, STEPPED);
  const text = [
    "0 FILE Main.ldr",
    "1 4 0 0 0 1 0 0 0 1 0 0 0 1 wing.ldr",
    "0 NOFILE",
    "0 FILE Wing.ldr",
    "1 16 0 0 0 1 0 0 0 1 0 0 0 1 3003.dat",
    "0 NOFILE",
    "",
  ].join("\n");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name: "wings.mpd", mimeType: "text/plain", buffer: Buffer.from(text) });
  await expect(page.getByRole("tablist", { name: "Documents" }).getByRole("tab", { name: /wings\.mpd/ })).toBeVisible();
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  await reveal(page, "wing.ldr");
  await expect(row(page, "wing.ldr").locator(".file")).toHaveText("Wing");
  await (await tool(page, "wing.ldr", "Rename Wing.ldr")).click();
  await expect(page.getByRole("textbox", { name: "New name for Wing.ldr" })).toHaveValue("Wing");
});

test("dragging parts onto a submodel's row in the tree moves them into it, hidden or not, where they were", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  const before = await doc(page);
  const shape = await drawn(page);
  const inMechanism = async () => (await refs(page, "mechanism.ldr")).length;
  const count = await inMechanism();

  // Hide the Mechanism copy: it still takes a drop.
  await reveal(page, "mechanism.ldr");
  const copy = (await refs(page, null)).find((l) => /mechanism/i.test(l.file))!.id;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate((id) => (window as any).brickedStore.editor.setHidden(String(id), true), copy);

  // A part of the main model near Mechanism's row (the tree draws only rows in sight), dropped on the middle of it.
  await reveal(page, "mechanism.ldr");
  const near = row(page, "mechanism.ldr").locator("xpath=following-sibling::li[@data-id and not(@data-key)][1]");
  const part = (await near.count())
    ? near
    : row(page, "mechanism.ldr").locator("xpath=preceding-sibling::li[@data-id and not(@data-key)][1]");
  const id = Number(await part.getAttribute("data-id"));
  await part.dragTo(row(page, "mechanism.ldr"), { targetPosition: { x: 60, y: 10 } });
  await expect.poll(inMechanism).toBe(count + 1);
  expect((await refs(page, null)).some((l) => l.id === id)).toBe(false);
  expect((await state(page)).undoLabel).toBe("Move Part to Submodel");

  // Shown again, the model is drawn as before: the part kept its place and colour.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate((id) => (window as any).brickedStore.editor.setHidden(String(id), false), copy);
  await expect.poll(() => drawn(page)).toEqual(shape);

  // One undo puts it back.
  await command(page, "undo");
  await expect.poll(async () => (await doc(page)).text).toBe(before.text);
  expect(errors).toEqual([]);
});

test("dragging parts onto a step header of another submodel moves them into that step of it", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  const shape = await drawn(page);
  // Open Mechanism's copy in the tree: its own steps show under it.
  await reveal(page, "mechanism.ldr");
  await row(page, "mechanism.ldr").getByRole("button", { name: "Open Mechanism.ldr" }).click();
  const header = list(page).locator("li.step.inner").first();
  await expect(header).toBeVisible();
  // In the middle of the list, so hovering it doesn't scroll rows in or out.
  await page.evaluate(() => {
    const el = document.querySelector(".panel.tree .scroller")!;
    const h = el.querySelector("li.step.inner") as HTMLElement;
    el.scrollTop += h.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 2;
  });
  const part = header.locator("xpath=preceding-sibling::li[@data-id and not(@data-key)][1]");
  const id = Number(await part.getAttribute("data-id"));
  const file = (await refs(page, null)).find((l) => l.id === id)!.file;
  const before = (await refs(page, "mechanism.ldr")).map((l) => l.id);
  await part.dragTo(header, { targetPosition: { x: 60, y: 10 } });
  await expect.poll(async () => (await refs(page, null)).some((l) => l.id === id)).toBe(false);
  // In Mechanism now, at the end of its first step (the header dropped on): before its first STEP line.
  const mech = await lines(page, "mechanism.ldr");
  const added = mech.findIndex((l) => l.kind === "ref" && !before.includes(l.id));
  expect(added).toBeGreaterThan(-1);
  expect((mech[added] as { file: string }).file).toBe(file);
  const firstStep = mech.findIndex((l) => l.kind === "raw" && /^0\s+(ROT)?STEP\b/.test(l.text.trim()));
  expect(firstStep === -1 || added < firstStep).toBe(true);
  expect(mech.slice(0, added).some((l) => l.kind === "ref")).toBe(true);
  await expect.poll(() => drawn(page)).toEqual(shape);
  expect(errors).toEqual([]);
});

test("a submodel's step header's delete button deletes that step from the submodel's file, one undo step", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  const before = await doc(page);
  const shape = await drawn(page);
  // Each of Mechanism's parts with its step (a STEP line ends one), and how many STEP lines it has.
  const mechanism = async () => {
    let step = 1;
    const parts: { id: number; step: number }[] = [];
    let steps = 0;
    for (const l of await lines(page, "mechanism.ldr")) {
      if (l.kind === "ref") parts.push({ id: l.id, step });
      else if (/^0\s+(ROT)?STEP\b/i.test(l.text.trim())) {
        step++;
        steps++;
      }
    }
    return { parts, steps };
  };
  const start = await mechanism();
  const mainBefore = (await refs(page, null)).map((r) => r.id);

  // Open Mechanism's copy: its second step's header.
  await reveal(page, "mechanism.ldr");
  await row(page, "mechanism.ldr").getByRole("button", { name: "Open Mechanism.ldr" }).click();
  const header = list(page).locator("li.step.inner").nth(1);
  await expect(header).toBeVisible();
  await header.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const button = header.locator("button.step-delete"); // (hidden until hovered: no role to find it by)
  const global = Number((await button.getAttribute("aria-label"))!.match(/(\d+)$/)![1]);
  const info = await page.evaluate((k) => (window as any).brickedStore.editor.stepInfo(k), global); // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(info.file).toBe("mechanism.ldr");
  expect(info.step).toBe(2);
  const gone = start.parts.filter((p) => p.step === 2).map((p) => p.id);
  expect(gone.length).toBeGreaterThan(0);
  // It says the submodel's file changes, so every copy of it.
  await expect(button).toHaveAttribute("title", /from Mechanism \(in every copy of it\)$/);

  await header.hover();
  await button.click();
  await expect.poll(async () => (await mechanism()).parts.length).toBe(start.parts.length - gone.length);
  const end = await mechanism();
  expect(end.parts.some((p) => gone.includes(p.id))).toBe(false);
  expect(end.steps).toBe(start.steps - 1);
  // Its third step's parts are its second now; the main model is as it was.
  expect(end.parts.filter((p) => p.step === 2).map((p) => p.id)).toEqual(start.parts.filter((p) => p.step === 3).map((p) => p.id));
  expect((await refs(page, null)).map((r) => r.id)).toEqual(mainBefore);
  expect((await state(page)).undoLabel).toBe("Delete Step");
  await expect.poll(async () => (await drawn(page)).length).toBeLessThan(shape.length);

  // One undo puts it all back.
  await command(page, "undo");
  await expect.poll(async () => (await doc(page)).text).toBe(before.text);
  await expect.poll(() => drawn(page)).toEqual(shape);
  expect(errors).toEqual([]);
});
