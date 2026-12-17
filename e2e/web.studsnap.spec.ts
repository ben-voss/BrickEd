// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, state } from "./helpers.ts";

/**
 * A screen point on the top of a part, near its studs (skipping placement
 * `skip`, and any part `not`): the point, the part's key, and its studs'
 * positions (LDraw model space).
 */
function spotOnStuds(page: Page, opts: { skip?: string; not?: string[]; from?: number } = {}) {
  return page.evaluate(
    ({ skip, not, from }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const e = (window as any).brickedStore.editor;
      const rect = (document.querySelector(".viewport canvas") as HTMLCanvasElement).getBoundingClientRect();
      const apply = (m: number[], s: number[]) => [
        m[0] * s[9] + m[1] * s[10] + m[2] * s[11] + m[9],
        m[3] * s[9] + m[4] * s[10] + m[5] * s[11] + m[10],
        m[6] * s[9] + m[7] * s[10] + m[8] * s[11] + m[11],
      ];
      for (let fy = from ?? 0.3; fy < 0.8; fy += 0.02)
        for (let fx = 0.3; fx < 0.7; fx += 0.02) {
          const x = rect.x + rect.width * fx,
            y = rect.y + rect.height * fy;
          const hit = e.viewer.pick(x, y, skip ? (k: string) => k === skip : undefined);
          if (!hit || not?.includes(hit.key)) continue;
          const p = e.sync.placements.find((q: { key: string }) => q.key === hit.key);
          const studs = e.viewer.partStuds(p.part).map((s: number[]) => apply(p.m, s));
          const near = studs.some((s: number[]) => Math.hypot(s[0] - hit.point.x, s[1] - hit.point.y, s[2] - hit.point.z) < 12);
          if (near) return { x, y, key: hit.key as string, studs: studs as number[][] };
        }
      return null;
    },
    { skip: opts.skip, not: opts.not, from: opts.from },
  );
}

/** Whether a part with its underside `height` below its origin stands on one of these studs. */
const onAStud = (position: number[], studs: number[][], height: number) =>
  studs.some(
    (s) => Math.abs(s[0] - position[0]) < 1e-6 && Math.abs(s[1] - height - position[1]) < 1e-6 && Math.abs(s[2] - position[2]) < 1e-6,
  );

test("new and dragged parts go onto the studs under the pointer; ⌥ or the setting turns it off", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");

  // A 1 x 1 brick dropped on a part's top: on one of its studs, upright.
  const first = (await spotOnStuds(page))!;
  expect(first).not.toBeNull();
  await page.evaluate(([x, y]) => (window as any).brickedStore.editor.addPartAt("3005.dat", 4, x, y), [first.x, first.y]); // eslint-disable-line @typescript-eslint/no-explicit-any
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Add Part");
  const added = await state(page);
  expect(onAStud(added.position!, first.studs, 24)).toBe(true);
  expect(added.matrix).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const key: string = await page.evaluate(() => String((window as any).brickedStore.editor.selectedRefs()[0].id)); // eslint-disable-line @typescript-eslint/no-explicit-any

  // Where the new brick is on screen, off its gizmo: press there.
  const grab = await page.evaluate(
    ({ key }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (window as any).brickedStore.editor.viewer;
      const rect = (document.querySelector(".viewport canvas") as HTMLCanvasElement).getBoundingClientRect();
      for (let fy = 0.2; fy < 0.8; fy += 0.01)
        for (let fx = 0.2; fx < 0.8; fx += 0.01) {
          const x = rect.x + rect.width * fx,
            y = rect.y + rect.height * fy;
          if (v.pick(x, y)?.key === key && !v.gizmoAt(v.activeView, x, y)) return { x, y }; // (not on the gizmo)
        }
      return null;
    },
    { key },
  );
  expect(grab).not.toBeNull();

  // Dragged onto another part's top: on one of its studs.
  const target = (await spotOnStuds(page, { skip: key, not: [first.key], from: 0.45 }))!;
  expect(target).not.toBeNull();
  await page.mouse.move(grab!.x, grab!.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Move");
  const dragged = await state(page);
  expect(onAStud(dragged.position!, target.studs, 24)).toBe(true);
  expect(dragged.matrix).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  await command(page, "undo");
  await expect.poll(async () => (await state(page)).position).toEqual(added.position);

  // With ⌥ held, it moves as it would with stud snapping off: on the drag's plane, in grid steps.
  const dragTo = async (alt: boolean) => {
    await page.mouse.move(grab!.x, grab!.y);
    await page.mouse.down();
    if (alt) await page.keyboard.down("Alt");
    await page.mouse.move(target.x, target.y, { steps: 10 });
    await page.mouse.up();
    if (alt) await page.keyboard.up("Alt");
    await expect.poll(async () => (await state(page)).undoLabel).toBe("Move");
    const at = (await state(page)).position;
    await command(page, "undo");
    await expect.poll(async () => (await state(page)).position).toEqual(added.position);
    return at;
  };
  const slid = await dragTo(true);
  expect(slid).not.toEqual(added.position);
  const studsOption = () => page.getByRole("checkbox", { name: /on the studs under the pointer/ });
  await page.getByRole("button", { name: "Grid settings" }).click();
  await studsOption().uncheck();
  await page.keyboard.press("Escape");
  expect(await dragTo(false)).toEqual(slid);

  // And a drop lands on the grid, as before stud snapping (standing on the part's top).
  await page.evaluate(([x, y]) => (window as any).brickedStore.editor.addPartAt("3005.dat", 4, x, y), [first.x, first.y]); // eslint-disable-line @typescript-eslint/no-explicit-any
  await expect.poll(async () => (await state(page)).placements).toBe(added.placements! + 1);
  await page.getByRole("button", { name: "Grid settings" }).click();
  await studsOption().check();
  await page.keyboard.press("Escape");

  // Pasted with the pointer over a part's top: on its studs.
  const copied: string = await page.evaluate(() => (window as any).brickedStore.editor.copySelection()); // eslint-disable-line @typescript-eslint/no-explicit-any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(([t, x, y]) => (window as any).brickedStore.editor.paste(t, { clientX: x, clientY: y }), [
    copied,
    target.x,
    target.y,
  ] as const);
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Paste Part");
  expect(onAStud((await state(page)).position!, target.studs, 24)).toBe(true);
  expect(errors).toEqual([]);
});

test("a part's side studs take parts sideways (a brick with a stud on one side)", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const result = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    await e.sync.prepare(["87087.dat", "3024.dat"]);
    const studs: number[][] = e.viewer.partStuds("87087.dat");
    // Its top stud points up (-Y), its side stud along -Z (Y axis along +Z).
    const side = studs.find((s) => Math.abs(s[5] - 1) < 1e-6)!;
    // Placed at the origin, untouched: snap a 1 x 1 plate onto that side stud.
    const placing = e.placing("3024.dat", [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], [0, 8, 0]);
    const brick = e.sync.placements[0];
    const at = (m: number[], p: number[]) => [0, 1, 2].map((r) => m[r * 3] * p[0] + m[r * 3 + 1] * p[1] + m[r * 3 + 2] * p[2] + m[9 + r]);
    const studWorld = at(brick.m, side.slice(9));
    // Pretend the brick under the pointer is the 87087: stand in its studs for the first placement's part.
    const real = e.viewer.partStuds.bind(e.viewer);
    e.viewer.partStuds = (part: string) => (part === brick.part ? studs : real(part));
    const m = e.studSnap({ key: brick.key, point: { toArray: () => studWorld } }, placing);
    e.viewer.partStuds = real;
    return { count: studs.length, side: side.slice(9), m, studWorld };
  });
  expect(result.count).toBe(2);
  expect(result.side).toEqual([0, 10, -10]);
  // The plate's up (-Y) runs along the stud (-Z), and its underside sits on the stud.
  expect(result.m.slice(0, 9).filter((_: number, i: number) => i % 3 === 1)).toEqual([0, 0, 1]);
  const under = [0, 1, 2].map((r) => result.m[r * 3] * 0 + result.m[r * 3 + 1] * 8 + result.m[r * 3 + 2] * 0 + result.m[9 + r]);
  under.forEach((v: number, i: number) => expect(v).toBeCloseTo(result.studWorld[i], 6));
  expect(errors).toEqual([]);
});
