// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

// Train track: pieces snap end to end, and a train motor on track rides along
// it when its wheels turn (Properties' Wheels, or Run), taking what is on it.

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
/** A point of a part's own space, placed as it is (`m`). */
const placedAt = (m: number[], p: number[]) => [0, 1, 2].map((r) => m[r * 3] * p[0] + m[r * 3 + 1] * p[1] + m[r * 3 + 2] * p[2] + m[9 + r]);

/** Drags the selected part with the mouse along points of the model (from the first). */
async function dragAlong(page: Page, ...points: number[][]) {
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
}

/** Pastes `lines` into an emptied model, framed; its parts. */
async function model(page: Page, lines: string[]) {
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  await editor(page, `e.paste(${JSON.stringify(lines.join("\n") + "\n")}, null)`);
  await editor(page, `e.viewer.frameModel()`);
  return parts(page);
}

test("a curve dragged by another goes end to end with it", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // Two quarter circles, nearly meeting: the second's end 6 short of the first's start.
  const [, second] = await model(page, [
    "1 4 -18 -8 23 1 0 0 0 1 0 0 0 1 53400c04.dat",
    "1 4 -824 -8 -777 0 0 -1 0 1 0 1 0 0 53400c04.dat",
  ]);
  await editor(page, `e.select([${second.id}])`);
  // By the middle of its arc, out and back: one grid step towards the first, and on onto it.
  const mid = placedAt(second.m, [565.69, -12, -234.31]);
  await dragAlong(page, mid, [mid[0] + 150, mid[1], mid[2]], [mid[0] + 20, mid[1], mid[2]]);
  const [first, moved] = await parts(page);
  expect(moved.m.slice(0, 9)).toEqual(second.m.slice(0, 9));
  // Its end (800, 0, -800 of its own) where the first starts.
  const end = placedAt(moved.m, [800, 0, -800]);
  end.forEach((v, k) => expect(v).toBeCloseTo(first.m[9 + k], 1));
  expect(await editor(page, `window.brickedStore.undoLabel`)).toBe("Move");
  expect(errors).toEqual([]);
});

test("a curve dragged before its track's ends are read still goes end to end, once they are", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const [, second] = await model(page, [
    "1 4 -18 -8 23 1 0 0 0 1 0 0 0 1 53400c04.dat",
    "1 4 -824 -8 -777 0 0 -1 0 1 0 1 0 0 53400c04.dat",
  ]);
  await editor(page, `e.select([${second.id}])`);
  // As on a busy machine: what the parts are made of not read yet, and slow to come.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.partInfos.clear();
    e.infoWaits.clear();
    const read = e.partTexts.bind(e);
    e.partTexts = async (names: string[]) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return read(names);
    };
  });
  const mid = placedAt(second.m, [565.69, -12, -234.31]);
  const [from, out, back] = await Promise.all(
    [mid, [mid[0] + 150, mid[1], mid[2]], [mid[0] + 20, mid[1], mid[2]]].map((p) => onScreen(page, p)),
  );
  await page.mouse.move(from.clientX, from.clientY);
  await page.mouse.down();
  await page.mouse.move(out.clientX, out.clientY, { steps: 10 });
  // The ends come in while it is held: the reads the drag started (of the pieces, and what they're made of) all done.
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.infoWaits.size)).toBeGreaterThan(0); // eslint-disable-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => Promise.all((window as any).brickedStore.editor.infoWaits.values())); // eslint-disable-line @typescript-eslint/no-explicit-any
  await page.mouse.move(back.clientX, back.clientY, { steps: 10 });
  await page.mouse.up();
  const [first, moved] = await parts(page);
  const end = placedAt(moved.m, [800, 0, -800]);
  end.forEach((v, k) => expect(v).toBeCloseTo(first.m[9 + k], 1));
  expect(errors).toEqual([]);
});

/** Two 9V straights along X from -160 to 480, a 9V train motor on the first facing +X, a 1 x 1 plate dropped on a stud of it. */
async function train(page: Page) {
  const [, , motor] = await model(page, [
    "1 7 0 -8 0 1 0 0 0 1 0 0 0 1 74746.dat",
    "1 7 320 -8 0 1 0 0 0 1 0 0 0 1 74746.dat",
    "1 0 0 -86 0 0 0 1 0 1 0 -1 0 0 2894c01.dat",
  ]);
  // (Paste lifts what it adds clear of what is there: where they went.)
  const stud = placedAt(motor.m, [10, 14, 80]);
  const at = await onScreen(page, stud);
  await editor(page, `e.addPartAt("3024.dat", 4, ${at.clientX}, ${at.clientY})`);
  const all = await parts(page);
  expect(all).toHaveLength(4);
  await editor(page, `e.select([${motor.id}])`);
  return all;
}

test("a train motor's wheels turned move it along the track, and the plate on it; at the track's end it stops; one undo step", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const start = await train(page);
  const [, , motor, plate] = start;
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("train")).toBeVisible();
  const wheels = panel.getByTestId("train-wheels");
  const shown = Number(await wheels.inputValue());
  // A turn: on by its wheels' round (radius 20), along X; the plate the same.
  await wheels.fill(String(shown + 360));
  await wheels.press("Enter");
  await wheels.press("Escape");
  const now = await parts(page);
  const by = 2 * Math.PI * 20;
  expect(now[2].m[9] - motor.m[9]).toBeCloseTo(by, 1);
  expect(now[2].m.slice(10)).toEqual(motor.m.slice(10));
  expect(now[2].m.slice(0, 9)).toEqual(motor.m.slice(0, 9));
  expect(now[3].m[9] - plate.m[9]).toBeCloseTo(by, 1);
  // The track stays.
  expect(now.slice(0, 2)).toEqual(start.slice(0, 2));
  await expect.poll(async () => Number(await wheels.inputValue())).toBeCloseTo(shown + 360, 0);
  expect(await editor(page, `window.brickedStore.undoLabel`)).toBe("Turn Wheels");
  await editor(page, `e.undo()`);
  expect(await parts(page)).toEqual(start);
  // Many turns: to the end of the second straight, its front axle (60 ahead) at 480, and no further.
  await wheels.fill(String(shown + 3600));
  await wheels.press("Enter");
  await wheels.press("Escape");
  expect((await parts(page))[2].m[9]).toBeCloseTo(420, 1);
  await expect(page.getByText("It stopped at the end of the track.")).toBeVisible();
  // Back with the slider, within a turn: by as much as it moves.
  await editor(page, `e.undo()`);
  const slider = panel.getByTestId("train-wheels-slider");
  const from = Number(await slider.inputValue());
  await slider.fill(String(Math.round(from) - 90));
  const back = (await parts(page))[2].m[9];
  expect(back - motor.m[9]).toBeCloseTo(((Math.round(from) - 90 - from) * Math.PI * 20) / 180, 0);
  expect(errors).toEqual([]);
});

test("Run drives a train motor along its track at its speed; Stop puts it back", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const start = await train(page);
  const panel = page.locator(".properties");
  const speed = panel.getByTestId("train-speed");
  await expect(speed).toHaveValue("300");
  await speed.fill("-60");
  await speed.press("Enter");
  await panel.getByTestId("train-run").click();
  await expect(panel.getByTestId("train-run")).toHaveText("Stop");
  // Backwards (-X), the plate with it.
  await expect.poll(async () => (await parts(page))[2].m[9], { timeout: 5000 }).toBeLessThan(start[2].m[9] - 20);
  const running = await parts(page);
  expect(running[3].m[9] - start[3].m[9]).toBeCloseTo(running[2].m[9] - start[2].m[9], 0);
  await panel.getByTestId("train-run").click();
  expect(await editor(page, `e.motorsRunning`)).toBe(false);
  expect(await parts(page)).toEqual(start);
  expect(errors).toEqual([]);
});

test("a train motor dragged over a track goes onto it, along it", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // A straight along Z; a motor beside it, across it, on the ground.
  const [track, motor] = await model(page, ["1 7 0 -8 0 0 0 1 0 1 0 -1 0 0 74746.dat", "1 0 200 -86 0 1 0 0 0 1 0 0 0 1 2894c01.dat"]);
  await editor(page, `e.select([${motor.id}])`);
  // By its end, not its middle (where the gizmo is).
  const grab = placedAt(motor.m, [20, 14, 85]);
  const over = placedAt(track.m, [40, -8, 0]);
  await dragAlong(page, grab, [over[0] + 60, grab[1], over[2] + 40], over);
  const [, on] = await parts(page);
  // On the rails (its wheels' contact, 62, below their tops: 16 above the track's origin), its Z along the track's X (+Z or -Z).
  expect(on.m[10]).toBeCloseTo(track.m[10] - 16 - 62, 1);
  expect(Math.abs(on.m[8])).toBeCloseTo(1, 2);
  expect(on.m[9]).toBeCloseTo(track.m[9], 1);
  expect(errors).toEqual([]);
});

test("a bogie dropped on a track goes onto it, along it, its wheels on the rails", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const [track] = await model(page, ["1 7 0 -8 0 0 0 1 0 1 0 -1 0 0 74746.dat"]);
  const over = await onScreen(page, placedAt(track.m, [40, -16, 0]));
  await editor(page, `e.addPartAt("2878c01.dat", 4, ${over.clientX}, ${over.clientY})`);
  const [, bogie] = await parts(page);
  // Its wheels' contact (54.5) on the rails' tops (16 above the track's origin); its axle across the track (Z along it).
  expect(bogie.m[10]).toBeCloseTo(track.m[10] - 16 - 54.5, 1);
  expect(Math.abs(bogie.m[8])).toBeCloseTo(1, 2);
  expect(bogie.m[9]).toBeCloseTo(track.m[9], 1);
  expect(errors).toEqual([]);
});

test("a train base dragged over a track goes onto it, along it", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // A straight along Z; a 6 x 12 base with wheels beside it, across it, on the ground.
  const [track, base] = await model(page, ["1 7 0 -8 0 0 0 1 0 1 0 -1 0 0 74746.dat", "1 4 260 -70 0 0 0 1 0 1 0 -1 0 0 270c01.dat"]);
  await editor(page, `e.select([${base.id}])`);
  // By its end, not its middle (where the gizmo is).
  const grab = placedAt(base.m, [20, -4, 120]);
  const over = placedAt(track.m, [40, -8, 0]);
  await dragAlong(page, grab, [over[0] + 60, grab[1], over[2] + 40], over);
  const [, on] = await parts(page);
  // Its wheels' contact (62) on the rails' tops, its Z along the track.
  expect(on.m[10]).toBeCloseTo(track.m[10] - 16 - 62, 1);
  expect(Math.abs(on.m[8])).toBeCloseTo(1, 2);
  expect(on.m[9]).toBeCloseTo(track.m[9], 1);
  expect(errors).toEqual([]);
});

test("a train's wheels turned take its wagons: coupled by magnets, with what they stand on, down to their bogies", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // A 9V motor facing +X with a brick on it and two plates and a buffer beam behind; a second beam coupled to that
  // one by their magnets, standing on a 2 x 6 brick down in a bogie's well.
  const start = await model(page, [
    "1 4 -173 -8 -9 1 0 0 0 1 0 0 0 1 53401.dat",
    "1 4 -493 -8 -9 1 0 0 0 1 0 0 0 1 53401.dat",
    "1 4 -142.644 -86 -9 0 0 1 0 1 0 -1 0 0 2894c01.dat",
    "1 4 -52.644 -94 -9 0 0 1 0 1 0 -1 0 0 3010.dat",
    "1 4 -232.644 -78 -9 0 0 1 0 1 0 -1 0 0 3710.dat",
    "1 4 -232.644 -86 -9 0 0 1 0 1 0 -1 0 0 3710.dat",
    "1 4 -222.644 -94 -9 0 0 1 0 1 0 -1 0 0 4022c01.dat",
    "1 4 -370.644 -94 -9 0 0 -1 0 1 0 1 0 0 4022c01.dat",
    "1 4 -410.644 -86 -9 1 0 0 0 1 0 0 0 1 2456.dat",
    "1 4 -440.644 -78 -9 0 0 1 0 1 0 -1 0 0 2878c01.dat",
  ]);
  // (Once the beams' pieces, and so their magnets, are read.)
  await expect.poll(() => editor(page, `e.connectorsFor("4022c01.dat").filter((c) => c.kind === "magnet").length`)).toBe(4);
  await editor(page, `e.select([${start[2].id}])`);
  const wheels = page.locator(".properties").getByTestId("train-wheels");
  const shown = Number(await wheels.inputValue());
  // A turn back: all of it 2 pi 20 along -X; the track stays.
  await wheels.fill(String(shown - 360));
  await wheels.press("Enter");
  await wheels.press("Escape");
  const now = await parts(page);
  expect(now.slice(0, 2)).toEqual(start.slice(0, 2));
  for (let i = 2; i < start.length; i++) {
    expect(now[i].m[9] - start[i].m[9], start[i].file).toBeCloseTo(-2 * Math.PI * 20, 1);
    expect(now[i].m.slice(10), start[i].file).toEqual(start[i].m.slice(10));
  }
  expect(errors).toEqual([]);
});

test("round a curve a wagon follows on its bogie, its couplings turning on their pins, the magnets still together; one undo step", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  // Two 9V straights along X and a curve on from their far end; on them a motor facing +X and, coupled behind
  // by two buffer beams' magnets, a wagon: a 2 x 6 brick down in a bogie.
  const start = await model(page, [
    "1 4 -173 -8 -9 1 0 0 0 1 0 0 0 1 53401.dat",
    "1 4 -493 -8 -9 1 0 0 0 1 0 0 0 1 53401.dat",
    "1 4 -809.072 -8 -24.371 0.980785 0 -0.19509 0 1 0 0.19509 0 0.980785 53400.dat",
    "1 4 -142.644 -86 -9 0 0 1 0 1 0 -1 0 0 2894c01.dat",
    "1 4 -232.644 -78 -9 0 0 1 0 1 0 -1 0 0 3710.dat",
    "1 4 -232.644 -86 -9 0 0 1 0 1 0 -1 0 0 3710.dat",
    "1 4 -222.644 -94 -9 0 0 1 0 1 0 -1 0 0 4022c01.dat",
    "1 4 -370.644 -94 -9 0 0 -1 0 1 0 1 0 0 4022c01.dat",
    "1 4 -410.644 -86 -9 1 0 0 0 1 0 0 0 1 2456.dat",
    "1 4 -440.644 -78 -9 0 0 1 0 1 0 -1 0 0 2878c01.dat",
  ]);
  // (Once the beams' pieces, so their magnets, and their couplings' movement are read.)
  await expect.poll(() => editor(page, `e.connectorsFor("4022c01.dat").filter((c) => c.kind === "magnet").length`)).toBe(4);
  const motor = start[3];
  await editor(page, `e.select([${motor.id}])`);
  await editor(page, `e.selectionProperties()`);
  await expect.poll(() => editor(page, `e.movements.get("4022c01.dat") !== undefined`)).toBe(true);
  const wheels = page.locator(".properties").getByTestId("train-wheels");
  const shown = Number(await wheels.inputValue());
  // Three and a half turns back: the bogie onto the curve.
  await wheels.fill(String(shown - 1260));
  await wheels.press("Enter");
  await wheels.press("Escape");
  const now = await parts(page);
  const yaw = (m: number[]) => (Math.atan2(-m[6], m[0]) * 180) / Math.PI;
  const [beamA, beamB, brick, bogie] = now.slice(6);
  // The wagon turned with the curve, the motor still straight; the bogie with it.
  expect(yaw(now[3].m)).toBeCloseTo(90, 3);
  expect(Math.abs(yaw(brick.m))).toBeGreaterThan(3);
  expect(yaw(bogie.m) - 90).toBeCloseTo(yaw(brick.m), 3);
  // Each beam's coupling turned on its pin: each its own pose subfile; their magnets face to face still.
  expect(beamA.file).not.toBe("4022c01.dat");
  expect(beamB.file).not.toBe("4022c01.dat");
  expect(beamA.file).not.toBe(beamB.file);
  const faces = (await editor(
    page,
    `e.doc.files[0].lines.filter((l) => l.kind === "ref" && /^4022c01/.test(l.file)).map((r) => e.connectorsFor(r.file).filter((c) => c.kind === "magnet" && c.role === "peg").map((c) => [0, 1, 2].map((k) => r.m[k * 3] * c.m[9] + r.m[k * 3 + 1] * c.m[10] + r.m[k * 3 + 2] * c.m[11] + r.m[9 + k])))`,
  )) as number[][][];
  const nearest = Math.min(...faces[0].flatMap((a) => faces[1].map((b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]))));
  expect(nearest).toBeLessThan(0.1);
  expect(await editor(page, `window.brickedStore.undoLabel`)).toBe("Turn Wheels");
  await editor(page, `e.undo()`);
  expect(await parts(page)).toEqual(start);
  expect(await editor(page, `e.doc.files.map((f) => f.key)`)).toHaveLength(1);
  expect(errors).toEqual([]);
});
