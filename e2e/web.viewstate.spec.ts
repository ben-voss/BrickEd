// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/* eslint-disable @typescript-eslint/no-explicit-any */
import { expect, test, type Page } from "@playwright/test";
import { command, openText } from "./helpers.ts";
import { STEPPED } from "./models.ts";

/** The view states the browser kept (newest first). */
const kept = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("bricked.viewStates") ?? "[]"));

/** Closes the document in front (its state is kept as it goes). */
const close = (page: Page) => page.evaluate(() => (window as any).brickedStore.closeDocument());

test("a document reopens as it was left: tree, hidden, selected, step and camera", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  await page.evaluate(() => {
    const s = (window as any).brickedStore;
    const e = s.editor;
    const refs = e.doc.files[0].lines.filter((l: any) => l.kind === "ref");
    const sub = refs.find((r: any) => e.doc.files.some((f: any, i: number) => i > 0 && f.key === r.file.toLowerCase()));
    // A submodel's row opened, one step unfolded, and the rows scrolled.
    s.activeDoc.tree.expanded = new Set([`/${sub.id}`]);
    s.activeDoc.tree.toggled = new Set(["#2"]);
    // One part hidden.
    e.setHidden(String(refs[0].id), true);
    // Turned a little from where it starts.
    const v = e.viewer;
    const view = [...v.views.values()][0] as any;
    view.camera.position.add(view.camera.position.clone().sub(view.controls.target).multiplyScalar(0.3));
    view.controls.target.x += 7;
    view.controls.update();
  });
  // The first step shown, and another of its parts selected.
  await command(page, "step-first");
  await page.evaluate(() => {
    const e = (window as any).brickedStore.editor;
    const refs = e.doc.files[0].lines.filter((l: any) => l.kind === "ref");
    e.select([refs.findLast((r: any) => e.steps().stepOf.get(r.id) === 1).id]);
  });
  await page.locator(".tree .scroller").evaluate((el) => {
    el.scrollTop = 40;
    el.dispatchEvent(new Event("scroll"));
  });
  await close(page);
  const [first] = await kept(page);
  expect(first.key).toBe("name:stepped.ldr");
  const left = first.state;
  expect(left.hidden).toEqual(["0"]);
  expect(left.selection.length).toBe(1);
  expect(left.shownStep).not.toBeNull();
  expect(left.tree.expanded.length).toBe(1);
  expect(left.tree.toggled).toContain("#2");
  expect(left.tree.scrollTop).toBe(40);
  expect(Object.keys(left.cameras).length).toBeGreaterThan(0);

  // Open it again: as it was left.
  await openText(page, STEPPED);
  const back = await page.evaluate(() => {
    const s = (window as any).brickedStore;
    const e = s.editor;
    const refs = e.doc.files[0].lines.filter((l: any) => l.kind === "ref");
    return {
      hidden: e.isHiddenItself(String(refs[0].id)),
      selected: s.selection.length === 1 && s.selection[0] === refs.findLast((r: any) => e.steps().stepOf.get(r.id) === 1).id,
      step: s.currentStep,
      expanded: s.activeDoc.tree.expanded.size,
      toggled: [...s.activeDoc.tree.toggled],
    };
  });
  expect(back.hidden).toBe(true);
  expect(back.selected).toBe(true);
  expect(back.step).toBe(1);
  expect(back.expanded).toBe(1);
  expect(back.toggled).toContain("#2");
  await expect.poll(() => page.locator(".tree .scroller").evaluate((el) => el.scrollTop)).toBe(40);
  // The camera, and everything else, comes back the same.
  await close(page);
  const [again] = await kept(page);
  const { cameras, ...rest } = again.state;
  const { cameras: leftCameras, ...leftRest } = left;
  expect(rest).toEqual(leftRest);
  for (const [id, c] of Object.entries(leftCameras) as [string, any][]) {
    for (let k = 0; k < 3; k++) {
      expect(cameras[id].position[k]).toBeCloseTo(c.position[k], 3);
      expect(cameras[id].target[k]).toBeCloseTo(c.target[k], 3);
    }
  }
  expect(errors).toEqual([]);
});

test("a file changed since it was left opens fresh", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  await page.evaluate(() => {
    const e = (window as any).brickedStore.editor;
    const refs = e.doc.files[0].lines.filter((l: any) => l.kind === "ref");
    e.select([refs[0].id]);
    e.setHidden(String(refs[1].id), true);
  });
  const text = await page.evaluate(() => (window as any).brickedStore.editor.text as string);
  await close(page);
  expect((await kept(page))[0].state.hidden).toEqual(["1"]);

  // The same file, with a line added at the top: positions may mean other parts now.
  await page.evaluate((text) => {
    const changed = text.replace(/\n/, "\n0 // changed elsewhere\n");
    return (window as any).brickedStore.openFile({ path: null, name: "stepped.ldr", text: changed });
  }, text);
  const fresh = await page.evaluate(() => {
    const s = (window as any).brickedStore;
    return { selection: s.selection.length, hidden: s.editor.hiddenCount };
  });
  expect(fresh).toEqual({ selection: 0, hidden: 0 });

  // The unchanged text still finds it.
  await page.evaluate((text) => (window as any).brickedStore.openFile({ path: null, name: "stepped.ldr", text }), text);
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.hiddenCount)).toBe(1);
  expect(errors).toEqual([]);
});
