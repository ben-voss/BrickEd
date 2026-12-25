// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

// Train couplings: a buffer beam goes onto studs by its tongue, two beams'
// magnets meet face to face, and a beam's coupling turns on its pin.

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const editor = (page: Page, f: string) => page.evaluate(`((e) => ${f})(window.brickedStore.editor)`) as Promise<any>;
/** Where a point of the model is on screen. */
const onScreen = (page: Page, p: number[]) =>
  editor(page, `e.viewer.modelPointOnScreen(${p.join(", ")})`) as Promise<{ clientX: number; clientY: number }>;
/** The model's parts, their placements to the hundredth. */
const parts = (page: Page) =>
  editor(
    page,
    `e.doc.files[0].lines.filter((l) => l.kind === "ref").map((r) => ({ id: r.id, file: r.file, m: r.m.map((v) => Math.round(v * 100) / 100 + 0) }))`,
  ) as Promise<{ id: number; file: string; m: number[] }[]>;

/** Pastes `lines` into an emptied model, framed; its parts. */
async function model(page: Page, lines: string[]) {
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  await editor(page, `e.viewer.frameModel()`);
  return parts(page);
}

test("a buffer beam dropped on a brick goes onto its studs by its tongue", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const [brick] = await model(page, ["1 4 0 -93 0 1 0 0 0 1 0 0 0 1 3010.dat"]);
  // By a stud of it (the second along).
  const at = await onScreen(page, [brick.m[9] + 10, brick.m[10] - 4, brick.m[11]]);
  await editor(page, `e.addPartAt("4022c01.dat", 1, ${at.clientX}, ${at.clientY})`);
  const [, beam] = await parts(page);
  expect(beam.file).toBe("4022c01.dat");
  // Its tongue's underside (8 below its top) on the brick's top, its studs in the tongue's sockets.
  expect(beam.m[10]).toBe(brick.m[10] - 8);
  expect(Math.abs(beam.m[9] - brick.m[9]) % 20).toBe(0);
  expect(Math.abs(beam.m[11] - brick.m[11]) % 10).toBe(0);
  expect(errors).toEqual([]);
});

test("a buffer beam dragged near another, facing it, meets it magnet to magnet", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // The second turned to face the first, its magnet 12 short of the first's.
  const [first, second] = await model(page, [
    "1 4 0 -141 0 1 0 0 0 1 0 0 0 1 4022c01.dat",
    "1 1 0 -141 -160 -1 0 0 0 1 0 0 0 -1 4022c01.dat",
  ]);
  await editor(page, `e.select([${second.id}])`);
  // (Once its pieces, and so its magnets, are read.)
  await expect.poll(() => editor(page, `e.connectorsFor("4022c01.dat").filter((c) => c.kind === "magnet").length`)).toBe(4);
  // By its beam, off its middle (the gizmo's there): out and back, ending 10 nearer.
  const grip = [second.m[9] - 40, second.m[10] + 20, second.m[11] + 40];
  const points = [grip, [grip[0], grip[1], grip[2] - 60], [grip[0], grip[1], grip[2] + 10]];
  const at = await Promise.all(points.map((p) => onScreen(page, p)));
  await page.mouse.move(at[0].clientX, at[0].clientY);
  await page.mouse.down();
  for (let k = 1; k < at.length; k++)
    for (let i = 1; i <= 10; i++)
      await page.mouse.move(
        at[k - 1].clientX + ((at[k].clientX - at[k - 1].clientX) * i) / 10,
        at[k - 1].clientY + ((at[k].clientY - at[k - 1].clientY) * i) / 10,
      );
  await page.mouse.up();
  const [, moved] = await parts(page);
  expect(moved.m.slice(0, 9)).toEqual(second.m.slice(0, 9));
  // Faces together: each 74 out from its beam's origin.
  expect(moved.m.slice(9)).toEqual([first.m[9], first.m[10], first.m[11] - 148]);
  expect(await editor(page, `window.brickedStore.undoLabel`)).toBe("Move");
  expect(errors).toEqual([]);
});

test("a buffer beam's coupling turns on its pin from Properties", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("4022c01.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("movement")).toContainText("degrees");
  const field = panel.getByTestId("movement-value");
  await field.fill("30");
  await field.press("Enter");
  await field.press("Escape");
  await expect.poll(() => editor(page, `e.selectedRefs()[0].file`)).toBe("4022c01-pose-1.ldr");
  // The coupling, turned 30 degrees about its pin (upright, through 0, -30 of the beam); the beam as it was.
  const pieces = (await editor(
    page,
    `e.doc.files.find((f) => f.key === "4022c01-pose-1.ldr").lines.filter((l) => l.kind === "ref").map((r) => [r.file, r.m.map((v) => Math.round(v * 1000) / 1000 + 0)])`,
  )) as [string, number[]][];
  const beam = pieces.find(([f]) => f === "4022.dat")![1];
  const coupling = pieces.find(([f]) => f === "4023c01.dat")![1];
  expect(beam).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  const [c, s] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)].map((v) => Math.round(v * 1000) / 1000);
  expect([coupling[0], coupling[4], coupling[8]]).toEqual([c, 1, c]);
  expect(Math.abs(coupling[2])).toBe(s);
  expect(coupling.slice(9)).toEqual([0, 16, -30]);
  expect(errors).toEqual([]);
});
