// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const editor = (page: Page, f: string) => page.evaluate(`((e) => ${f})(window.brickedStore.editor)`) as Promise<any>;
/** Where a point of the model is on screen. */
const onScreen = (page: Page, p: number[]) =>
  editor(page, `e.viewer.modelPointOnScreen(${p.join(", ")})`) as Promise<{ clientX: number; clientY: number }>;
/** The selected part's placement. */
const selected = (page: Page) => editor(page, `e.selectedRefs()[0].m`) as Promise<number[]>;

test("a minifig's parts dropped by its joints go into them: arm, hand, head, hair, hips and legs", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("973.dat", 4, ${box.x + box.width / 2}, ${box.y + box.height / 2})`);
  await editor(page, `e.viewer.frameModel()`);
  const [tx, ty, tz] = (await selected(page)).slice(9);
  /** Drops `part` with the pointer at a point of the model; its placement, relative to the torso. */
  const drop = async (part: string, p: number[]) => {
    const at = await onScreen(page, p);
    await editor(page, `e.addPartAt("${part}", 1, ${at.clientX}, ${at.clientY})`);
    const m = await selected(page);
    return [...m.slice(0, 9), m[9] - tx, m[10] - ty, m[11] - tz].map((v) => Math.round(v * 100) / 100);
  };
  // By the right shoulder: in it, tilted to the torso's slope.
  const arm = await drop("3818.dat", [tx - 18, ty + 9, tz]);
  expect(arm.slice(9)).toEqual([-15.55, 9, 0]);
  expect(arm.slice(0, 2)).toEqual([0.99, -0.17]);
  // By its wrist: on it, as the library's torso with arms and hands (76382) has it.
  const wrist = [tx - 23.69, ty + 26.77, tz - 9.9];
  expect((await drop("3820.dat", wrist)).slice(9)).toEqual([-23.69, 26.77, -9.9]);
  expect((await drop("3626c.dat", [tx, ty - 1, tz])).slice(9)).toEqual([0, -24, 0]);
  expect((await drop("3901.dat", [tx, ty - 23, tz - 4])).slice(9)).toEqual([0, -24, 0]);
  expect((await drop("3815b.dat", [tx, ty + 30, tz - 10])).slice(9)).toEqual([0, 32, 0]);
  expect((await drop("3817c.dat", [tx + 10, ty + 46, tz - 10])).slice(9)).toEqual([0, 44, 0]);
  expect(errors).toEqual([]);
});

test("what minifig.json adds: a hat, airtanks, a skirt and a long arm's hand go onto a figure; a clip plate goes onto a bar", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("973.dat", 4, ${box.x + box.width / 2}, ${box.y + box.height / 2})`);
  await editor(page, `e.viewer.frameModel()`);
  const [tx, ty, tz] = (await selected(page)).slice(9);
  /** Drops `part` with the pointer at a point of the model; its placement, relative to the torso. */
  const drop = async (part: string, p: number[]) => {
    const at = await onScreen(page, p);
    await editor(page, `e.addPartAt("${part}", 1, ${at.clientX}, ${at.clientY})`);
    const m = await selected(page);
    return [...m.slice(0, 9), m[9] - tx, m[10] - ty, m[11] - tz].map((v) => Math.round(v * 100) / 100);
  };
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  await drop("3626c.dat", [tx, ty - 1, tz]);
  // A captain's hat on the head; airtanks over the neck (at the torso's origin, as 979 has them); hips, a skirt over them.
  expect(await drop("12895.dat", [tx, ty - 23, tz - 4])).toEqual([...I, 0, -24, 0]);
  expect(await drop("3838.dat", [tx, ty + 4, tz + 10])).toEqual([...I, 0, 0, 0]);
  await drop("3815b.dat", [tx, ty + 30, tz - 10]);
  expect(await drop("24782.dat", [tx, ty + 36, tz - 12])).toEqual([...I, 0, 32, 0]);
  // A long arm at the right shoulder, a hand at its wrist: as the library's torso with long arms (87858) has them.
  expect((await drop("87774.dat", [tx - 18, ty + 9, tz])).slice(9)).toEqual([-15.55, 9, 0]);
  expect((await drop("3820.dat", [tx - 26.5, ty + 32, tz - 15.9])).slice(9)).toEqual([-26.53, 32.08, -15.9]);
  // A bar, and a plate with a clip dropped by it: the clip's middle (the plate's 0, 4, −20) on the bar's line, along it.
  await drop("30374.dat", [tx + 60, ty, tz]);
  const bar = await selected(page);
  for (const [dx, dy, dz] of [
    [0, 40, -4],
    [4, 30, 0],
  ]) {
    const at = await onScreen(page, [bar[9] + dx, bar[10] + dy, bar[11] + dz]);
    await editor(page, `e.addPartAt("60897.dat", 1, ${at.clientX}, ${at.clientY})`);
    const m = await selected(page);
    const clip = [0, 1, 2].map((i) => Math.round((m[3 * i + 1] * 4 - m[3 * i + 2] * 20 + m[9 + i] - bar[9 + i]) * 100) / 100 + 0);
    expect(clip).toEqual([0, dy, 0]);
    expect([m[1], m[4], m[7]].map((v) => Math.round(v))).toEqual([0, 1, 0]);
    await editor(page, `e.undo()`);
  }
  expect(errors).toEqual([]);
});

test("an arm's shoulder turns from Properties, its hand with it, in one undo step; a pose sets the figure's joints", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("973.dat", 4, ${box.x + box.width / 2}, ${box.y + box.height / 2})`);
  await editor(page, `e.viewer.frameModel()`);
  const [tx, ty, tz] = (await selected(page)).slice(9);
  for (const [part, p] of [
    ["3818.dat", [tx - 18, ty + 9, tz]],
    ["3820.dat", [tx - 23.69, ty + 26.77, tz - 9.9]],
  ] as const) {
    const at = await onScreen(page, [...p]);
    await editor(page, `e.addPartAt("${part}", 1, ${at.clientX}, ${at.clientY})`);
  }
  const refs = (await editor(page, `e.doc.files[0].lines.filter((l) => l.kind === "ref").map((r) => r.id)`)) as number[];
  const hand = () => editor(page, `e.doc.files[0].lines.filter((l) => l.kind === "ref")[2].m.slice(9)`) as Promise<number[]>;
  const before = await hand();
  await editor(page, `e.select([${refs[1]}])`);
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("joints")).toContainText("Right Shoulder");
  await expect(panel.getByTestId("joints")).toContainText("Right Wrist");
  const field = panel.getByTestId("joint-value-0");
  await field.fill("-90");
  await field.press("Enter");
  await expect(field).toHaveValue("-90");
  // The hand went round with the arm: up, level with the shoulder.
  const after = await hand();
  expect(after[1]).toBeLessThan(before[1] - 20);
  expect(await page.evaluate(() => (window as unknown as { brickedStore: { undoLabel: string } }).brickedStore.undoLabel)).toBe(
    "Turn Joint",
  );
  await editor(page, `e.undo()`);
  await expect.poll(hand).toEqual(before);

  // The whole figure posed from any part of it: the torso selected, Arms Forward.
  await editor(page, `e.select([${refs[0]}])`);
  await panel.getByTestId("pose-Arms-Forward").click();
  await expect.poll(() => editor(page, `e.history.undoLabel`)).toBe("Pose Minifig");
  await editor(page, `e.select([${refs[1]}])`);
  await expect(panel.getByTestId("joint-value-0")).toHaveValue("-45");
  expect((await hand())[2]).toBeLessThan(before[2] - 5); // out in front
  expect(errors).toEqual([]);
});

test("a minifig standing on a plate: a drag of the plate leaves it, unless ⇧ is held (then the whole figure comes); turning it with ⇧ too", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("3020.dat", 4, ${box.x + box.width / 2}, ${box.y + box.height / 2})`);
  await editor(page, `e.viewer.frameModel()`);
  const [px, py, pz] = (await selected(page)).slice(9);
  // Hips and legs dropped on its studs, a torso on their waist.
  let at = await onScreen(page, [px + 10, py - 4, pz]);
  await editor(page, `e.addPartAt("3815c01.dat", 1, ${at.clientX}, ${at.clientY})`);
  const hips = await selected(page);
  at = await onScreen(page, [hips[9], hips[10] - 2, hips[11] - 4]);
  await editor(page, `e.addPartAt("973.dat", 1, ${at.clientX}, ${at.clientY})`);
  const torso = await selected(page);
  expect(torso.slice(9)).toEqual([hips[9], hips[10] - 32, hips[11]]);
  const ids = (await editor(page, `e.resolved().file.lines.filter((l) => l.kind === "ref").map((l) => l.id)`)) as number[];
  const places = () =>
    editor(page, `e.resolved().file.lines.filter((l) => l.kind === "ref").map((l) => l.m.slice(9))`) as Promise<number[][]>;
  /** Drags the plate by its free end, a little to the right, with or without ⇧ held part way. */
  const drag = async (shift: boolean) => {
    await editor(page, `e.select([${ids[0]}])`);
    const from = await onScreen(page, [px - 30, py, pz]);
    await page.mouse.move(from.clientX, from.clientY);
    await page.mouse.down();
    await page.mouse.move(from.clientX + 100, from.clientY, { steps: 4 });
    if (shift) await page.keyboard.down("Shift");
    await page.mouse.move(from.clientX + 300, from.clientY, { steps: 4 });
    await page.mouse.up();
    if (shift) await page.keyboard.up("Shift");
  };
  const was = await places();
  await drag(false);
  let now = await places();
  expect(now[0]).not.toEqual(was[0]);
  expect(now.slice(1)).toEqual(was.slice(1));
  await editor(page, `e.undo()`);
  await drag(true);
  now = await places();
  const d = now[0].map((v, k) => v - was[0][k]);
  expect(d.some((v) => v !== 0)).toBe(true);
  now.slice(1).forEach((p, i) => expect(p).toEqual(was[i + 1].map((v, k) => v + d[k])));
  // The gizmo's Y ring, a quarter turn with ⇧ held: the figure turns with the plate, still standing where it was on it.
  await editor(page, `e.undo()`);
  await editor(page, `e.select([${ids[0]}])`);
  const ring: { clientX: number; clientY: number }[] = [];
  for (let a = 45; a <= 135; a += 15)
    ring.push(await editor(page, `e.viewer.gizmoPointOnScreen(${Math.cos((a * Math.PI) / 180)}, 0, ${Math.sin((a * Math.PI) / 180)})`));
  await page.keyboard.down("Shift");
  await page.mouse.move(ring[0].clientX, ring[0].clientY);
  await page.mouse.down();
  for (const p of ring.slice(1)) await page.mouse.move(p.clientX, p.clientY, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  const ms = (await editor(page, `e.resolved().file.lines.filter((l) => l.kind === "ref").map((l) => l.m)`)) as number[][];
  expect(Math.abs(ms[0][0])).toBeLessThan(1e-9); // the plate turned
  for (const m of ms.slice(1)) {
    m.slice(0, 9).forEach((v, k) => expect(v).toBeCloseTo(ms[0][k], 9)); // as the plate is
    // As far from the plate as before.
    const before = was[ms.indexOf(m)].map((v, k) => v - was[0][k]);
    const after = m.slice(9).map((v, k) => v - ms[0][9 + k]);
    expect(Math.hypot(...after)).toBeCloseTo(Math.hypot(...before), 6);
  }
  // C (Select Connected) on the plate: the figure standing on it too.
  await editor(page, `e.select([${ids[0]}])`);
  await page.locator(".viewport canvas").first().hover();
  await page.keyboard.press("c");
  await expect.poll(() => editor(page, `e.selection.size`)).toBe(3);
  expect(errors).toEqual([]);
});

test("hips and legs dropped anywhere on a torso (its chest too) go onto its waist", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("973.dat", 4, ${box.x + box.width / 2}, ${box.y + box.height / 2})`);
  await editor(page, `e.viewer.frameModel()`);
  const [tx, ty, tz] = (await selected(page)).slice(9);
  for (const p of [
    [0, 5, -10],
    [0, 14, -10],
    [8, 28, -10],
  ]) {
    const at = await onScreen(page, [tx + p[0], ty + p[1], tz + p[2]]);
    await editor(page, `e.addPartAt("3815c01.dat", 1, ${at.clientX}, ${at.clientY})`);
    expect((await selected(page)).slice(9)).toEqual([tx, ty + 32, tz]);
    await editor(page, `e.undo()`);
  }
  // The hips (just dropped), ⇧-dragged by their front: the torso comes too, the figure in one piece.
  let at = await onScreen(page, [tx, ty + 14, tz - 10]);
  await editor(page, `e.addPartAt("3815c01.dat", 1, ${at.clientX}, ${at.clientY})`);
  const refs = () =>
    editor(page, `e.resolved().file.lines.filter((l) => l.kind === "ref").map((l) => l.m.slice(9))`) as Promise<number[][]>;
  const was = await refs();
  at = await onScreen(page, [tx + 6, ty + 32 + 6, tz - 10]);
  expect(await editor(page, `e.viewer.pick(${at.clientX}, ${at.clientY})?.key`)).toBe(String(await editor(page, `e.selectedRefs()[0].id`)));
  await page.mouse.move(at.clientX, at.clientY);
  await page.mouse.down();
  await page.keyboard.down("Shift");
  await page.mouse.move(at.clientX + 300, at.clientY, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  const now = await refs();
  const d = now[1].map((v, k) => v - was[1][k]);
  expect(d.some((v) => v !== 0)).toBe(true);
  expect(now[0]).toEqual(was[0].map((v, k) => v + d[k]));
  expect(errors).toEqual([]);
});

/** The edited file's parts: id, file and placement (rounded to the hundredth). */
const parts = (page: Page) =>
  editor(
    page,
    `e.doc.files[0].lines.filter((l) => l.kind === "ref").map((r) => ({ id: r.id, file: r.file, m: r.m.map((v) => Math.round(v * 100) / 100 + 0) }))`,
  ) as Promise<{ id: number; file: string; m: number[] }[]>;

/** Drags the selected part from one point of the model to another, with the mouse. */
async function dragBetween(page: Page, from: number[], to: number[]) {
  const a = await onScreen(page, from);
  const b = await onScreen(page, to);
  await page.mouse.move(a.clientX, a.clientY);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++)
    await page.mouse.move(a.clientX + ((b.clientX - a.clientX) * i) / 10, a.clientY + ((b.clientY - a.clientY) * i) / 10);
  await page.mouse.up();
}

test("a Technic pin dragged into a beam's hole; another beam dragged onto it, the way up it was, turns about it", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  // A pin lying beside two beams.
  const lines = [
    "1 4 -12 -34 -8 0 -1 0 1 0 0 0 0 1 61332.dat",
    "1 4 -14 -10 13 1 0 0 0 1 0 0 0 1 32523.dat",
    "1 4 -64 -10 20 1 0 0 0 1 0 0 0 1 32523.dat",
  ];
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  await editor(page, `e.viewer.frameModel()`);
  const start = await parts(page);
  const beam = start[1];
  let [pin, , other] = start;
  // The pin by its middle to the first beam's middle hole: half in it, standing up out of it.
  await editor(page, `e.select([${pin.id}])`);
  await dragBetween(page, pin.m.slice(9), [beam.m[9], beam.m[10] - 10, beam.m[11]]);
  [pin] = await parts(page);
  expect(pin.m.slice(9)).toEqual([beam.m[9], beam.m[10] - 10, beam.m[11]]);
  expect(Math.abs(pin.m[3])).toBe(1); // (its X, along it, upright)
  // The other beam, by its top, to the pin's top half: onto it, not turned over.
  await editor(page, `e.select([${other.id}])`);
  await dragBetween(page, [other.m[9], other.m[10] - 10, other.m[11] + 10], [pin.m[9] + 6, pin.m[10] - 12, pin.m[11]]);
  [, , other] = await parts(page);
  expect(other.m).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, beam.m[9], beam.m[10] - 20, beam.m[11]]);
  // Turned about the pin from Properties: it alone, about its middle hole.
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("joints")).toContainText("Pin");
  const field = panel.getByTestId("joint-value-0");
  const was = Number(await field.inputValue());
  await field.fill(String(was + 90));
  await field.press("Enter");
  const after = await parts(page);
  expect(after[2].m.slice(9)).toEqual(other.m.slice(9));
  // (A quarter turn about Y: its X across to Z, its Y as it was.)
  expect([after[2].m[0], Math.abs(after[2].m[2]), after[2].m[4]]).toEqual([0, 1, 1]);
  expect(after.slice(0, 2)).toEqual([pin, beam]);
  expect(errors).toEqual([]);
});

test("a Technic brick turning on a pin takes the plate on its studs round with it", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  // Two 1 x 2 Technic bricks face to face on a pin through their holes, a plate on the second's studs.
  const lines = [
    "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3700.dat",
    "1 1 0 10 10 0 0 -1 0 1 0 1 0 0 3673.dat",
    "1 4 0 0 20 1 0 0 0 1 0 0 0 1 3700.dat",
    "1 14 0 -8 20 1 0 0 0 1 0 0 0 1 3023.dat",
  ];
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  await editor(page, `e.viewer.frameModel()`);
  const before = await parts(page);
  await editor(page, `e.select([${before[2].id}])`);
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("joints")).toContainText("Pin");
  const field = panel.getByTestId("joint-value-0");
  await field.fill(String(Number(await field.inputValue()) + 90));
  await field.press("Enter");
  const after = await parts(page);
  // The brick and its plate went round the pin (along Z), a quarter turn; the first brick and the pin stayed.
  expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
  for (const k of [2, 3]) {
    expect(Math.abs(after[k].m[1])).toBe(1);
    expect(after[k].m[11]).toBe(before[k].m[11]);
  }
  const axis = [before[1].m[9], before[1].m[10]];
  const off = (m: number[]) => Math.hypot(m[9] - axis[0], m[10] - axis[1]);
  expect(off(after[3].m)).toBeCloseTo(off(before[3].m), 5);
  expect(after[3].m.slice(9)).not.toEqual(before[3].m.slice(9));
  expect(errors).toEqual([]);
});

test("an axle dragged into a beam's hole goes along it; a gear held on it turns it, the beam staying", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const lines = ["1 4 0 0 0 1 0 0 0 1 0 0 0 1 32523.dat", "1 0 0 -30 70 1 0 0 0 1 0 0 0 1 3705.dat"];
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  await editor(page, `e.viewer.frameModel()`);
  const [beam, axle] = await parts(page);
  // The axle, by a point near one end (off its gizmo), to the beam's middle hole: stood up in it.
  await editor(page, `e.select([${axle.id}])`);
  await dragBetween(page, [axle.m[9] + 30, axle.m[10], axle.m[11]], [beam.m[9], beam.m[10] - 10, beam.m[11]]);
  const [, put] = await parts(page);
  expect([put.m[9], put.m[11]]).toEqual([beam.m[9], beam.m[11]]);
  expect(Math.abs(put.m[3])).toBe(1); // (its X, along it, upright)
  await expect(page.locator(".properties").getByTestId("joints")).toContainText("Axle");

  // A gear on an axle through the beam, below it: selected, its axle's joint in the beam turns the axle and it.
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const built = [
    "1 4 0 0 0 1 0 0 0 1 0 0 0 1 32523.dat",
    "1 0 0 10 0 0 1 0 -1 0 0 0 0 1 3705.dat",
    "1 14 0 30 0 1 0 0 0 0 -1 0 1 0 3647.dat",
  ];
  await editor(page, `e.paste(${JSON.stringify(built.join("\n") + "\n")}, null)`);
  const before = await parts(page);
  await editor(page, `e.select([${before[2].id}])`);
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("joints")).toContainText("Axle");
  const field = panel.getByTestId("joint-value-0");
  await field.fill(String(Number(await field.inputValue()) + 90));
  await field.press("Enter");
  const after = await parts(page);
  expect(after[0]).toEqual(before[0]);
  for (const k of [1, 2]) {
    // A quarter turn about the hole's line (the model's Y): where they were, their rows for Y as they were, for X square to before.
    expect(after[k].m.slice(9)).toEqual(before[k].m.slice(9));
    expect(after[k].m.slice(3, 6)).toEqual(before[k].m.slice(3, 6));
    expect(Math.abs(after[k].m[0] * before[k].m[0] + after[k].m[1] * before[k].m[1] + after[k].m[2] * before[k].m[2])).toBe(0);
  }
  expect(errors).toEqual([]);
});

test("gears dragged onto axles go on them: one whose hole is drawn as teeth, one whose hole is drawn by hand", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const lines = [
    "1 4 -179 -10 55 1 0 0 0 1 0 0 0 1 3705.dat",
    "1 4 -183 -10 155 1 0 0 0 1 0 0 0 1 3705.dat",
    "1 4 -185 -10 115 0 -1 0 1 0 0 0 0 1 32524.dat",
    "1 4 -158 -10 54 0 0 -1 0 1 0 1 0 0 4019.dat",
    "1 4 -150 -8 156 0 0 -1 0 1 0 1 0 0 3648b.dat",
  ];
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  await editor(page, `e.viewer.frameModel()`);
  for (const [gear, axle, rim] of [
    [3, 0, 14],
    [4, 1, 22],
  ]) {
    const all = await parts(page);
    const [g, a] = [all[gear], all[axle]];
    await editor(page, `e.select([${g.id}])`);
    // Grabbed by a point of its face clear of the gizmo.
    const grab = (await editor(
      page,
      `(() => {
        for (let r = ${rim}; r >= 4; r -= 2) for (let k = 0; k < 24; k++) {
          const t = (k / 24) * Math.PI * 2;
          const s = e.viewer.modelPointOnScreen(${g.m[9]}, ${g.m[10]} + r * Math.cos(t), ${g.m[11]} + r * Math.sin(t));
          if (e.viewer.gizmoAt(e.viewer.active, s.clientX, s.clientY)) continue;
          const hit = e.viewer.pick(s.clientX, s.clientY);
          if (hit && String(hit.key).endsWith("${g.id}")) return s;
        }
        return null;
      })()`,
    )) as { clientX: number; clientY: number };
    expect(grab).not.toBeNull();
    const to = await onScreen(page, [a.m[9] + 20, a.m[10], a.m[11] + 5]);
    await page.mouse.move(grab.clientX, grab.clientY);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++)
      await page.mouse.move(grab.clientX + ((to.clientX - grab.clientX) * i) / 12, grab.clientY + ((to.clientY - grab.clientY) * i) / 12);
    await page.mouse.up();
    // On the axle's line, square to it.
    const on = (await parts(page))[gear].m;
    expect([on[10], on[11]]).toEqual([a.m[10], a.m[11]]);
    expect(Math.abs(on[2])).toBe(1);
  }
  // A gear on its axle dragged off again: it alone (not the axle, and the beam and all it holds).
  const before = await parts(page);
  const g = before[3];
  const grab = (await editor(
    page,
    `(() => {
      for (let r = 14; r >= 4; r -= 2) for (let k = 0; k < 24; k++) {
        const t = (k / 24) * Math.PI * 2;
        const s = e.viewer.modelPointOnScreen(${g.m[9]}, ${g.m[10]} + r * Math.cos(t), ${g.m[11]} + r * Math.sin(t));
        if (e.viewer.gizmoAt(e.viewer.active, s.clientX, s.clientY)) continue;
        const hit = e.viewer.pick(s.clientX, s.clientY);
        if (hit && String(hit.key).endsWith("${g.id}")) return s;
      }
      return null;
    })()`,
  )) as { clientX: number; clientY: number };
  await editor(page, `e.select([${g.id}])`);
  await page.mouse.move(grab.clientX, grab.clientY);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(grab.clientX - 20 * i, grab.clientY - 12 * i);
  await page.mouse.up();
  const after = await parts(page);
  expect(after[3].m).not.toEqual(before[3].m);
  expect(after.filter((_, k) => k !== 3)).toEqual(before.filter((_, k) => k !== 3));
  expect(errors).toEqual([]);
});

test("turning a gear turns the gear it meshes with the other way, and its axle; a gear that doesn't mesh stays", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  // A 7L beam with three axles across it, two 16 tooth gears side by side (1 stud apart: meshing) and a 24 tooth one.
  const lines = [
    "1 4 -158 -10 48 1 0 0 0 1 0 0 0 1 3705.dat",
    "1 4 -162 -10 148 1 0 0 0 1 0 0 0 1 3705.dat",
    "1 4 -164 -10 108 0 -1 0 1 0 0 0 0 1 32524.dat",
    "1 4 -134 -10 48 0 0 -1 0 1 0 1 0 0 4019.dat",
    "1 4 -137.625 -10 148 0 0 -1 0 1 0 1 0 0 3648b.dat",
    "1 4 -158 -10 88 1 0 0 0 1 0 0 0 1 3705.dat",
    "1 4 -134 -10 88 0 0 -1 0 1 0 1 0 0 4019.dat",
  ];
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  const before = await parts(page);
  await editor(page, `e.select([${before[3].id}])`);
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("joints")).toContainText("Axle");
  const field = panel.getByTestId("joint-value-0");
  await field.fill(String(Number(await field.inputValue()) + 30));
  await field.press("Enter");
  const after = await parts(page);
  /** A part's turn about the axles' line (X), degrees. */
  const about = (m: number[]) => (Math.atan2(m[7], m[4]) * 180) / Math.PI;
  const turned = (k: number) => Math.round(((about(after[k].m) - about(before[k].m) + 540) % 360) - 180);
  const t = turned(3);
  expect(Math.abs(t)).toBe(30);
  expect([turned(0), turned(5), turned(6)]).toEqual([t, -t, -t]);
  for (const k of [1, 2, 4]) expect(after[k]).toEqual(before[k]);
  for (const k of [0, 3, 5, 6]) expect(after[k].m.slice(9)).toEqual(before[k].m.slice(9));
  expect(errors).toEqual([]);
});

test("an axle with a gear on it, in nothing, spins on its own line, turning the gear it meshes with", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  // An axle along X with a 16 tooth gear on it; another 16 tooth gear on its own axle beside it, the same way, 40 away.
  const lines = [
    "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3705.dat",
    "1 1 20 0 0 0 0 1 0 1 0 -1 0 0 4019.dat",
    "1 4 0 0 40 1 0 0 0 1 0 0 0 1 3705.dat",
    "1 1 20 0 40 0 0 1 0 1 0 -1 0 0 4019.dat",
  ];
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  await editor(page, `e.viewer.frameModel()`);
  const start = await parts(page);
  await editor(page, `e.select([${start[1].id}])`);
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("joints")).toContainText("Spin");
  const field = panel.getByTestId("joint-value-0");
  await field.fill(String(Number(await field.inputValue()) + 90));
  await field.press("Enter");
  const after = await parts(page);
  // The axle and its gear a quarter turn about X, where they were; the other pair the other way.
  for (const k of [0, 1]) expect(after[k].m.slice(9)).toEqual(start[k].m.slice(9));
  expect(after[0].m.slice(0, 9)).not.toEqual(start[0].m.slice(0, 9));
  expect(Math.abs(after[0].m[4])).toBeCloseTo(0);
  expect(Math.abs(after[2].m[4])).toBeCloseTo(0);
  expect(after[2].m[5]).toBeCloseTo(-after[0].m[5]);
  // One undo step puts both back.
  await editor(page, `e.undo()`);
  expect(await parts(page)).toEqual(start);
  expect(errors).toEqual([]);
});

test("a motor runs at the speed set for it, turning the axle in it and what that holds; Stop puts them back", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  // A Power Functions M motor (its output along Z), an axle through its output, a gear on the axle.
  const lines = [
    "1 71 0 0 0 1 0 0 0 1 0 0 0 1 58120.dat",
    "1 4 0 0 30 0 0 -1 0 1 0 1 0 0 3705.dat",
    "1 1 0 0 60 1 0 0 0 1 0 0 0 1 4019.dat",
  ];
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  await editor(page, `e.viewer.frameModel()`);
  const start = await parts(page);
  await editor(page, `e.select([${start[0].id}])`);
  const panel = page.locator(".properties");
  const speed = panel.getByTestId("motor-speed");
  await expect(speed).toHaveValue("405");
  await speed.fill("60");
  await speed.press("Enter");
  expect(await editor(page, `e.motorSpeed(${start[0].id})`)).toBe(60);
  await panel.getByTestId("motor-run").click();
  await expect(panel.getByTestId("motor-run")).toHaveText("Stop");
  // A turn a second: after a while the gear has turned about the output's line, staying on it; the motor hasn't moved.
  await expect.poll(async () => (await parts(page))[2].m[0], { timeout: 5000 }).toBeLessThan(0.9);
  const turning = await parts(page);
  expect(turning[0]).toEqual(start[0]);
  expect(turning[2].m.slice(9)).toEqual(start[2].m.slice(9));
  expect(turning[2].m[8]).toBeCloseTo(1);
  // Something else selected: still running, a Stop for it; that puts it all back, and nothing to undo.
  await editor(page, `e.select([])`);
  await panel.getByTestId("motors-stop").click();
  expect(await editor(page, `e.motorsRunning`)).toBe(false);
  expect(await parts(page)).toEqual(start);
  // (Its one undo step: the paste.)
  await editor(page, `e.undo()`);
  expect(await parts(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("a motor dragged leaves the axle in it and the gear on that; with ⇧ held they go with it", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const lines = [
    "1 71 0 0 0 1 0 0 0 1 0 0 0 1 58120.dat",
    "1 4 0 0 30 0 0 -1 0 1 0 1 0 0 3705.dat",
    "1 1 0 0 60 1 0 0 0 1 0 0 0 1 4019.dat",
  ];
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  await editor(page, `e.viewer.frameModel()`);
  const start = await parts(page);
  const [motor] = start;
  await editor(page, `e.select([${motor.id}])`);
  // Held by the top of its body, clear of the gear.
  const at = [motor.m[9], motor.m[10] - 29, motor.m[11] + 100];
  const away = [at[0] - 120, at[1], at[2]];
  // A plain drag: the motor alone moves.
  await dragBetween(page, at, away);
  let now = await parts(page);
  expect(now[0].m[9]).not.toBe(motor.m[9]);
  expect(now.slice(1)).toEqual(start.slice(1));
  await editor(page, `e.undo()`);
  expect(await parts(page)).toEqual(start);
  // With ⇧ held: the axle and the gear go the same way with it.
  await editor(page, `e.select([${motor.id}])`);
  const a = await onScreen(page, at);
  const b = await onScreen(page, away);
  await page.mouse.move(a.clientX, a.clientY);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) {
    if (i === 2) await page.keyboard.down("Shift");
    await page.mouse.move(a.clientX + ((b.clientX - a.clientX) * i) / 10, a.clientY + ((b.clientY - a.clientY) * i) / 10);
  }
  await page.mouse.up();
  await page.keyboard.up("Shift");
  now = await parts(page);
  const d = now[0].m.slice(9).map((v, k) => v - motor.m[9 + k]);
  expect(Math.hypot(...d)).toBeGreaterThan(10);
  for (const i of [1, 2]) now[i].m.slice(9).forEach((v, k) => expect(v - start[i].m[9 + k]).toBeCloseTo(d[k], 3));
  expect(errors).toEqual([]);
});

test("a gear snapping to an axle doesn't go into another gear: further along it, clear", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  // Two axles along X, 20 apart; a 16 tooth gear (radius 20) on the first, at X 20.
  const lines = ["1 4 0 0 0 1 0 0 0 1 0 0 0 1 3705.dat", "1 1 20 0 0 0 0 1 0 1 0 -1 0 0 4019.dat", "1 4 0 0 20 1 0 0 0 1 0 0 0 1 3705.dat"];
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  await editor(page, `e.viewer.frameModel()`);
  // Another dropped on the second axle beside the first: onto the axle, but where the two are clear of each other.
  const [, gear, axle] = await parts(page);
  const at = await onScreen(page, [gear.m[9], axle.m[10], axle.m[11]]);
  await editor(page, `e.addPartAt("4019.dat", 2, ${at.clientX}, ${at.clientY})`);
  const all = await parts(page);
  expect(all).toHaveLength(4);
  const dropped = all[3].m;
  expect(dropped.slice(10, 12)).toEqual(axle.m.slice(10, 12));
  expect(Math.abs(dropped[9] - gear.m[9])).toBeGreaterThan(6);
  expect(errors).toEqual([]);
});

test("a motor turning a gear that turns another at a ratio keeps turning it on, round after round, never back", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  // A motor (its output along Z), an axle in it with a 16 tooth gear; a 24 tooth gear meshing with that, 50 away.
  const lines = [
    "1 71 0 0 0 1 0 0 0 1 0 0 0 1 58120.dat",
    "1 4 0 0 30 0 0 -1 0 1 0 1 0 0 3705.dat",
    "1 1 0 0 60 1 0 0 0 1 0 0 0 1 4019.dat",
    "1 14 50 0 60 1 0 0 0 1 0 0 0 1 3648b.dat",
  ];
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  const start = await parts(page);
  await editor(page, `e.select([${start[0].id}])`);
  // Half a turn a second: the motor's axle round every two seconds, the big gear two thirds as fast (120° a second).
  await editor(page, `e.setMotorSpeed(30)`);
  expect(await editor(page, `e.runMotors()`)).toBe(true);
  const angles: number[] = [];
  for (let k = 0; k < 60; k++) {
    const m = await editor(page, `e.doc.files[0].lines.filter((l) => l.kind === "ref")[3].m`);
    angles.push((Math.atan2(m[3], m[0]) * 180) / Math.PI);
    await page.waitForTimeout(40);
  }
  await editor(page, `e.stopMotors()`);
  // Each step small, and the way they all go (a jump back of 240° as the motor's turn came round, seen as 120° on, would show), past a turn of the motor.
  const steps = angles.slice(1).map((a, k) => ((a - angles[k] + 540) % 360) - 180);
  const total = steps.reduce((s, d) => s + d, 0);
  expect(steps.every((d) => d * Math.sign(total) >= -1 && Math.abs(d) < 60)).toBe(true);
  expect(Math.abs(total)).toBeGreaterThan(240);
  expect(await parts(page)).toEqual(start);
  expect(errors).toEqual([]);
});

test("a joint that goes right round: turned to -180 it says -180; typed past 180 it goes on round", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const lines = ["1 4 0 0 0 1 0 0 0 1 0 0 0 1 3705.dat", "1 1 20 0 0 0 0 1 0 1 0 -1 0 0 4019.dat"];
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  const start = await parts(page);
  await editor(page, `e.select([${start[1].id}])`);
  const value = () => editor(page, `e.jointProperties()[0].value`) as Promise<number>;
  expect(await value()).toBe(0);
  // Down to -180 by the slider, a step at a time: it says -180 (not 180, at the other end).
  for (const a of [-60, -120, -179, -180]) await editor(page, `e.previewJoint(${a}, 0)`);
  await editor(page, `e.endJoint(true)`);
  expect(await value()).toBe(-180);
  // Typed 170, then 250: on round by 80, to -110 (not stopped at 180).
  await editor(page, `e.setJoint(170, 0)`);
  const at170 = (await parts(page))[1].m;
  await editor(page, `e.setJoint(250, 0)`);
  expect(await value()).toBe(-110);
  const at250 = (await parts(page))[1].m;
  expect(at250).not.toEqual(at170);
  expect(errors).toEqual([]);
});

test("a click hinge's dual finger dropped by a single finger goes onto it in line; it turns in its clicks, a quarter turn at most", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  // A 1 x 2 hinge plate with a single finger on its end; its pivot 30 along it, 2 down.
  await editor(page, `e.paste("1 4 0 0 0 1 0 0 0 1 0 0 0 1 44301a.dat\\n", null)`);
  await editor(page, `e.viewer.frameModel()`);
  const [finger] = await parts(page);
  const pivot = [finger.m[9] + 30, finger.m[10] + 2, finger.m[11]];
  // The plate with the dual finger dropped by it: turned to face it, its fingers either side of the single one.
  const at = await onScreen(page, [pivot[0] + 4, pivot[1] - 4, pivot[2]]);
  await editor(page, `e.addPartAt("44302a.dat", 1, ${at.clientX}, ${at.clientY})`);
  const [, fork] = await parts(page);
  expect(fork.m).toEqual([-1, 0, 0, 0, 1, 0, 0, 0, -1, finger.m[9] + 60, finger.m[10], finger.m[11]]);
  // Turned from Properties: by the clicks (22.5°), no further than a quarter turn.
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("joints")).toContainText("Hinge");
  const value = () => editor(page, `e.jointProperties()[0].value`) as Promise<number>;
  expect(await value()).toBe(0);
  // (Between clicks: the nearest.)
  await editor(page, `e.setJoint(30, 0)`);
  expect(Math.abs(await value())).toBe(22.5);
  await editor(page, `e.setJoint(45, 0)`);
  expect(Math.abs(await value())).toBe(45);
  await editor(page, `e.setJoint(${(await value()) * 4}, 0)`);
  expect(Math.abs(await value())).toBe(90);
  // Whichever plate turned, it turned about the pivot: both still on it, the two at right angles.
  const [a, b] = await parts(page);
  const pivotOf = (m: number[], p: number[]) =>
    [0, 1, 2].map((i) => Math.round(m[3 * i] * p[0] + m[3 * i + 1] * p[1] + m[3 * i + 2] * p[2] + m[9 + i]));
  expect(pivotOf(a.m, [30, 2, 0])).toEqual(pivot);
  expect(pivotOf(b.m, [30, 2, 0])).toEqual(pivot);
  expect(Math.abs(a.m[0] * b.m[0] + a.m[3] * b.m[3] + a.m[6] * b.m[6])).toBeLessThan(1e-6);
  expect(errors).toEqual([]);
});

test("a dual finger dropped by a single finger upside down stays the right way up, joined to it, and turns there", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  // The finger's plate upside down (turned over about its length), its pivot (30, 2, 0) 30 along it, 2 up.
  await editor(page, `e.paste("1 4 0 0 0 1 0 0 0 -1 0 0 0 -1 44301a.dat\\n", null)`);
  await editor(page, `e.viewer.frameModel()`);
  const [finger] = await parts(page);
  const pivot = [finger.m[9] + 30, finger.m[10] - 2, finger.m[11]];
  const at = await onScreen(page, [pivot[0] + 4, pivot[1] - 4, pivot[2]]);
  // (Stud snapping off: on, pointing at the finger's plate's underside, turned up, puts the fork onto it upside down.)
  await editor(page, `(e.grid.studs = false, e.addPartAt("44302a.dat", 1, ${at.clientX}, ${at.clientY}))`);
  const [, fork] = await parts(page);
  // Facing it, the way up it was dropped (its pivot 2 down from its top, so 4 below the finger's plate's).
  expect(fork.m).toEqual([-1, 0, 0, 0, 1, 0, 0, 0, -1, finger.m[9] + 60, finger.m[10] - 4, finger.m[11]]);
  const joints = () => editor(page, `e.jointProperties()`) as Promise<{ name: string; value: number }[] | null>;
  expect((await joints())?.map((j) => [j.name, j.value])).toEqual([["Hinge", 0]]);
  await editor(page, `e.setJoint(45, 0)`);
  expect(Math.abs((await joints())![0].value)).toBe(45);
  expect(errors).toEqual([]);
});

test("an articulated hinge plate's female half dropped by the male's knuckles goes onto them, in line, and turns there", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  await editor(page, `e.paste("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3639.dat\\n", null)`);
  await editor(page, `e.viewer.frameModel()`);
  const [male] = await parts(page);
  // Its knuckles' axis: upright, 60 out from its middle along -Z.
  const pivot = [male.m[9], male.m[10] + 4, male.m[11] - 60];
  const at = await onScreen(page, [pivot[0], pivot[1] - 20, pivot[2]]);
  await editor(page, `e.addPartAt("3640.dat", 1, ${at.clientX}, ${at.clientY})`);
  const [, female] = await parts(page);
  // Turned to face it, the knuckles on one line.
  expect(female.m).toEqual([-1, 0, 0, 0, 1, 0, 0, 0, -1, male.m[9], male.m[10], male.m[11] - 120]);
  const joints = () => editor(page, `e.jointProperties()`) as Promise<{ name: string; value: number }[] | null>;
  expect((await joints())?.map((j) => [j.name, j.value])).toEqual([["Swivel", 0]]);
  await editor(page, `e.setJoint(45, 0)`);
  expect(Math.abs((await joints())![0].value)).toBe(45);
  expect(errors).toEqual([]);
});

test("a swivel plate's top dropped by its base goes on as the shortcut has it, in line, and swivels to a right angle", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  await editor(page, `e.paste("1 4 0 0 0 1 0 0 0 1 0 0 0 1 2429.dat\\n", null)`);
  await editor(page, `e.viewer.frameModel()`);
  const [base] = await parts(page);
  // (By its pivot, on the base's round end.)
  const at = await onScreen(page, [base.m[9] - 3, base.m[10], base.m[11] + 3]);
  await editor(page, `e.addPartAt("2430.dat", 1, ${at.clientX}, ${at.clientY})`);
  const [, top] = await parts(page);
  expect(top.m).toEqual(base.m);
  const joints = () => editor(page, `e.jointProperties()`) as Promise<{ name: string; value: number }[] | null>;
  expect((await joints())?.map((j) => [j.name, j.value])).toEqual([["Swivel", -90]]);
  // At 0: the top turned a quarter turn about the pivot (the base's corner), along -Z, square to the base.
  await editor(page, `e.setJoint(0, 0)`);
  const [, turned] = await parts(page);
  expect(turned.m).toEqual([0, 0, 1, 0, 1, 0, -1, 0, 0, base.m[9], base.m[10], base.m[11]]);
  expect(errors).toEqual([]);
});

test("a hinge plate dropped by a female one's knuckles goes onto them facing her, a plate higher, and folds up", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  await editor(page, `e.paste("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3597.dat\\n", null)`);
  await editor(page, `e.viewer.frameModel()`);
  const [female] = await parts(page);
  // Her knuckles' axis: along X, 4 above her top, 24 out from her middle along -Z.
  const pivot = [female.m[9], female.m[10] - 4, female.m[11] - 24];
  const at = await onScreen(page, [pivot[0] + 8, pivot[1] - 4, pivot[2]]);
  await editor(page, `e.addPartAt("3315.dat", 1, ${at.clientX}, ${at.clientY})`);
  const [, male] = await parts(page);
  expect(male.m).toEqual([-1, 0, 0, 0, 1, 0, 0, 0, -1, female.m[9], female.m[10] - 8, female.m[11] - 80]);
  const joints = () => editor(page, `e.jointProperties()`) as Promise<{ name: string; value: number; min: number; max: number }[] | null>;
  expect((await joints())?.map((j) => [j.name, j.value, j.min, j.max])).toEqual([["Swivel", 0, 0, 150]]);
  // Folded up a quarter turn: standing on her knuckles, its far end above them.
  await editor(page, `e.setJoint(90, 0)`);
  const [, up] = await parts(page);
  expect(up.m.slice(0, 9)).toEqual([-1, 0, 0, 0, 0, -1, 0, -1, 0]);
  expect(errors).toEqual([]);
});

test("an excavator bucket dropped by a digger bucket holder's knuckles hangs on them, upright, and swings there", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  await editor(page, `e.paste("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3315.dat\\n", null)`);
  await editor(page, `e.viewer.frameModel()`);
  const [holder] = await parts(page);
  // Its knuckles' axis: along X, through the middle of its plate, 56 out from its middle along -Z.
  const pivot = [holder.m[9], holder.m[10] + 4, holder.m[11] - 56];
  const at = await onScreen(page, [pivot[0] + 8, pivot[1] - 4, pivot[2]]);
  await editor(page, `e.addPartAt("3433.dat", 1, ${at.clientX}, ${at.clientY})`);
  const [, bucket] = await parts(page);
  // Turned a quarter turn about Y, its hinge (along its Z) on the knuckles (along X), its scoop beyond them.
  expect(bucket.m).toEqual([0, 0, 1, 0, 1, 0, -1, 0, 0, holder.m[9], holder.m[10] - 10, holder.m[11] - 80]);
  const joints = () => editor(page, `e.jointProperties()`) as Promise<{ name: string; value: number }[] | null>;
  expect((await joints())?.map((j) => [j.name, j.value])).toEqual([["Swivel", 0]]);
  await editor(page, `e.setJoint(45, 0)`);
  expect(Math.abs((await joints())![0].value)).toBe(45);
  expect(errors).toEqual([]);
});

test("a female hinge plate dropped by a digger bucket holder upside down stays the right way up, joined to it", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  // The holder turned over about its length: its knuckles (0, 4, -56) at (0, -4, 56) from its origin.
  await editor(page, `e.paste("1 4 0 0 0 1 0 0 0 -1 0 0 0 -1 3315.dat\\n", null)`);
  await editor(page, `e.viewer.frameModel()`);
  const [holder] = await parts(page);
  const pivot = [holder.m[9], holder.m[10] - 4, holder.m[11] + 56];
  const at = await onScreen(page, [pivot[0] + 8, pivot[1] - 4, pivot[2]]);
  // (Stud snapping off: on, pointing at the holder's underside, turned up, puts her onto it upside down.)
  await editor(page, `(e.grid.studs = false, e.addPartAt("3597.dat", 1, ${at.clientX}, ${at.clientY}))`);
  const [, female] = await parts(page);
  // The way up she was dropped, her knuckles (0, -4, -24) on its.
  expect(female.m.slice(0, 9)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  expect([female.m[9], female.m[10] - 4, female.m[11] - 24]).toEqual(pivot);
  const joints = () => editor(page, `e.jointProperties()`) as Promise<{ name: string; value: number; min: number; max: number }[] | null>;
  expect((await joints())?.map((j) => [j.name, j.value, j.min, j.max])).toEqual([["Swivel", 0, -150, 0]]);
  expect(errors).toEqual([]);
});
