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

test("a brick pointed into a train bogie's well goes down onto the well's studs, not its rim's or its sides'", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const result = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.selectAll();
    e.deleteSelection();
    await e.paste("1 4 0 -64 0 1 0 0 0 1 0 0 0 1 2878c01.dat\n", null);
    await e.sync.prepare(["2878c01.dat", "2456.dat", "3004.dat"]);
    const bogie = e.sync.placements.find((p: { part: string }) => p.part === "2878c01.dat");
    const [x, y, z] = bogie.m.slice(9);
    // At one of the four studs 16 down the well (x ±10, z ±20 of the bogie's own).
    const pointer = { key: bogie.key, point: { toArray: () => [x + 10, y + 16, z + 20] } };
    const place = (part: string, m: number[]) => {
      const box = e.viewer.partBounds(part);
      return e
        .studSnap(pointer, e.placing(part, m, [0, box.max.y, 0]))
        ?.slice(9)
        .map((v: number, k: number) => v - [x, y, z][k]);
    };
    return {
      wellStuds: e.viewer.partStuds("2878c01.dat").filter((s: number[]) => s[10] === 16).length,
      // A 2 x 6 brick along the well; a 1 x 2 across it.
      long: place("2456.dat", [0, 0, 1, 0, 1, 0, -1, 0, 0, 0, 0, 0]),
      short: place("3004.dat", [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    };
  });
  expect(result.wellStuds).toBe(4);
  // Their undersides (24 below their tops) on the well's studs: across its middle, along it on a pair of them.
  expect(result.long.slice(0, 2)).toEqual([0, -8]);
  expect(Math.abs(result.long[2])).toBe(10);
  expect(result.short).toEqual([0, -8, 20]);
  expect(errors).toEqual([]);
});

test("a plate with a towball under it goes onto the studs by its tubes, the towball hanging past them", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const result = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.selectAll();
    e.deleteSelection();
    await e.paste("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3020.dat\n", null);
    await e.sync.prepare(["3020.dat", "3731.dat"]);
    const plate = e.sync.placements.find((p: { part: string }) => p.part === "3020.dat");
    const [x, y, z] = plate.m.slice(9);
    // On the plate's top, by its studs at x ±10, z 10 and 30.
    const pointer = { key: plate.key, point: { toArray: () => [x, y, z + 20] } };
    const box = e.viewer.partBounds("3731.dat");
    return {
      hangs: box.max.y,
      at: e
        .studSnap(pointer, e.placing("3731.dat", [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], [0, 8, 0]))
        ?.slice(9)
        .map((v: number, k: number) => v - [x, y, z][k]),
    };
  });
  // The towball reaches 4 below the plate's underside; the plate sits a plate's height up, on the studs.
  expect(result.hangs).toBeGreaterThan(8);
  expect(result.at).toEqual([0, -8, 20]);
  expect(errors).toEqual([]);
});

test("a Duplo brick goes onto a Duplo brick's studs, a Duplo stud at a time; onto ordinary studs over four of them", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const result = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.selectAll();
    e.deleteSelection();
    // A Duplo 2 x 4 and, well away from it, a 4 x 4 plate.
    await e.paste("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3011.dat\n1 1 200 0 0 1 0 0 0 1 0 0 0 1 3031.dat\n", null);
    await e.sync.prepare(["3011.dat", "3031.dat", "3437.dat"]);
    const [duplo, plate] = ["3011.dat", "3031.dat"].map((n) => e.sync.placements.find((p: { part: string }) => p.part === n));
    const onto = (base: { key: string; m: number[] }, dx: number, dz: number) => {
      const [x, y, z] = base.m.slice(9);
      const pointer = { key: base.key, point: { toArray: () => [x + dx, y, z + dz] } };
      return e
        .studSnap(pointer, e.placing("3437.dat", [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], [0, 48, 0]))
        ?.slice(9)
        .map((v: number, k: number) => v - [x, y, z][k]);
    };
    // On the Duplo brick, pointed near its middle and then near one end; on the plate, near its middle.
    return { middle: onto(duplo, 3, 2), end: onto(duplo, 37, 0), plate: onto(plate, 3, 2) };
  });
  // Its underside (48 below its top) on the Duplo studs, a Duplo stud (40) at a time; on the plate, over four studs.
  expect(result.middle).toEqual([0, -48, 0]);
  expect(result.end).toEqual([40, -48, 0]);
  expect(result.plate).toEqual([0, -48, 0]);
  expect(errors).toEqual([]);
});

test("a long brick held by its end goes into a bogie's well once it is over it, the pointer off the bogie", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const result = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.selectAll();
    e.deleteSelection();
    // A bogie turned so its well runs along X; a 2 x 6 brick along X beside it.
    await e.paste("1 4 0 -64 0 0 0 1 0 1 0 -1 0 0 2878c01.dat\n1 1 0 -64 150 1 0 0 0 1 0 0 0 1 2456.dat\n", null);
    await e.sync.prepare(["2878c01.dat", "2456.dat"]);
    const refs = e.doc.files[0].lines.filter((l: { kind: string }) => l.kind === "ref");
    const [bogie, brick] = refs.map((r: { m: number[] }) => r.m.slice(9));
    e.select([refs[1].id]);
    const V = e.viewer.active.camera.position.constructor;
    // Seen from straight above: the pointer's ray at x, z.
    const ray = (x: number, z: number) => ({ origin: new V(x, -1000, z), direction: new V(0, 1, 0) });
    const listener = e.viewer.partDragListener;
    // Held near its end (57 along from its middle, off the gizmo), and brought over the bogie: its middle over the
    // middle of the well, the pointer past the bogie's end.
    const key = e.sync.placements.find((p: { part: string }) => p.part === "2456.dat").key;
    listener.start(new V(brick[0] + 57, brick[1], brick[2] + 17), ray(brick[0] + 57, brick[2] + 17), key);
    listener.drag(ray(bogie[0] + 57, bogie[2] + 60), false, false);
    listener.drag(ray(bogie[0] + 57, bogie[2] + 17), false, false);
    const over = e.viewer.pickAlong(ray(bogie[0] + 57, bogie[2] + 17), () => false);
    listener.end(true);
    const moved = e.doc.files[0].lines.filter((l: { kind: string }) => l.kind === "ref")[1].m.slice(9);
    return { offBogie: over === null || over.key === key, at: moved.map((v: number, k: number) => v - bogie[k]) };
  });
  // (Nothing of the bogie under the pointer.)
  expect(result.offBogie).toBe(true);
  // On the well's four studs (16 down, the brick's underside 24 below its top): across the well's middle, half a stud along.
  expect(result.at.slice(1)).toEqual([-8, 0]);
  expect(Math.abs(result.at[0])).toBe(10);
  expect(errors).toEqual([]);
});

test("a part dropped on another's underside goes under it, its studs up in the sockets", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // A 2 x 4 brick on its own, high up, seen from below: where it went (LDraw model space).
  const [bx, by, bz] = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.selectAll();
    e.deleteSelection();
    await e.paste("1 1 0 -200 0 1 0 0 0 1 0 0 0 1 3001.dat\n", null);
    e.select([]);
    await e.sync.idle();
    const m: number[] = e.sync.placements[0].m;
    const view = e.viewer.activeView;
    // three.js's world is LDraw's turned over.
    view.controls.target.set(m[9], -m[10], -m[11]);
    view.camera.position.set(m[9] + 120, -m[10] - 140, -m[11] + 160);
    view.controls.update();
    for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r));
    return [m[9], m[10], m[11]];
  });
  // A point on its underside (24 below its top), near its middle.
  const spot = await page.evaluate(
    ([bx, by, bz]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const e = (window as any).brickedStore.editor;
      const rect = (document.querySelector(".viewport canvas") as HTMLCanvasElement).getBoundingClientRect();
      for (let fy = 0.2; fy < 0.8; fy += 0.01)
        for (let fx = 0.2; fx < 0.8; fx += 0.01) {
          const x = rect.x + rect.width * fx,
            y = rect.y + rect.height * fy;
          const hit = e.viewer.pick(x, y);
          if (hit && Math.abs(hit.point.y - (by + 24)) < 0.5 && Math.abs(hit.point.x - bx) < 25 && Math.abs(hit.point.z - bz) < 5)
            return { x, y };
        }
      return null;
    },
    [bx, by, bz],
  );
  expect(spot).not.toBeNull();
  await page.evaluate(([x, y]) => (window as any).brickedStore.editor.addPartAt("3005.dat", 4, x, y), [spot!.x, spot!.y]); // eslint-disable-line @typescript-eslint/no-explicit-any
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Add Part");
  const added = await state(page);
  // Its top (its origin, where its stud stands) at the 2 x 4's underside, on one of its sockets, upright.
  const [x, y, z] = added.position!;
  expect(y).toBeCloseTo(by + 24, 6);
  expect([-30, -10, 10, 30]).toContain(Math.round(x - bx));
  expect([-10, 10]).toContain(Math.round(z - bz));
  expect(added.matrix).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  expect(errors).toEqual([]);
});

test("a part dropped on a tile's top doesn't go under it: the sockets are taken only from below", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const top = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.selectAll();
    e.deleteSelection();
    await e.paste("1 1 0 0 0 1 0 0 0 1 0 0 0 1 3068b.dat\n", null);
    e.select([]);
    await e.sync.idle();
    e.viewer.frameModel();
    for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r));
    return e.sync.placements[0].m[10] as number;
  });
  const spot = await page.evaluate((top) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const rect = (document.querySelector(".viewport canvas") as HTMLCanvasElement).getBoundingClientRect();
    for (let fy = 0.2; fy < 0.8; fy += 0.01)
      for (let fx = 0.2; fx < 0.8; fx += 0.01) {
        const x = rect.x + rect.width * fx,
          y = rect.y + rect.height * fy;
        const hit = e.viewer.pick(x, y);
        if (hit && Math.abs(hit.point.y - top) < 0.5) return { x, y };
      }
    return null;
  }, top);
  expect(spot).not.toBeNull();
  await page.evaluate(([x, y]) => (window as any).brickedStore.editor.addPartAt("3005.dat", 4, x, y), [spot!.x, spot!.y]); // eslint-disable-line @typescript-eslint/no-explicit-any
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Add Part");
  // On (or above) the tile, not hanging under it (its top would be at the tile's underside, 8 below).
  expect((await state(page)).position![1]).toBeLessThan(top);
  expect(errors).toEqual([]);
});

test("a 1 x 2 plate pointed at a round 1 x 1's open stud goes centred on it, its peg in the stud; on a solid stud, by a socket", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const result = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.selectAll();
    e.deleteSelection();
    // A round 1 x 1 plate with an open stud, a round 1 x 1 brick with one, and a round 1 x 1 plate with a solid one.
    await e.paste(
      [
        "1 1 0 0 0 1 0 0 0 1 0 0 0 1 85861.dat",
        "1 1 100 0 0 1 0 0 0 1 0 0 0 1 3062b.dat",
        "1 1 200 0 0 1 0 0 0 1 0 0 0 1 4073.dat",
        "",
      ].join("\n"),
      null,
    );
    await e.sync.prepare(["85861.dat", "3062b.dat", "4073.dat", "3023b.dat"]);
    const on = (part: string) => {
      const round = e.sync.placements.find((p: { part: string }) => p.part === part);
      const [x, y, z] = round.m.slice(9);
      // At the middle of its stud's top, 4 above its own.
      const pointer = { key: round.key, point: { toArray: () => [x, y - 4, z] } };
      const box = e.viewer.partBounds("3023b.dat");
      return e
        .studSnap(pointer, e.placing("3023b.dat", [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], [0, box.max.y, 0]))
        ?.slice(9)
        .map((v: number, k: number) => v - [x, y, z][k]);
    };
    const found = { plate: on("85861.dat"), brick: on("3062b.dat"), solid: on("4073.dat") };
    // Put there, a 1 x 2 plate is joined to the round plate by its peg: Select Connected takes both.
    e.selectAll();
    e.deleteSelection();
    const [dx, dy, dz] = found.plate;
    await e.paste(`1 1 0 0 0 1 0 0 0 1 0 0 0 1 85861.dat\n1 4 ${dx} ${dy} ${dz} 1 0 0 0 1 0 0 0 1 3023b.dat\n`, null);
    const ids = (part: string) => e.doc.files[0].lines.filter((l: { file?: string }) => l.file === part).map((l: { id: number }) => l.id);
    e.select(ids("85861.dat"));
    e.selectConnected();
    return { ...found, connected: [...e.selection].sort(), expected: [...ids("85861.dat"), ...ids("3023b.dat")].sort() };
  });
  expect(result.connected).toEqual(result.expected);
  // Its underside on the round part's top (8 up for a plate, as the brick's origin is its top too).
  expect(result.plate).toEqual([0, -8, 0]);
  expect(result.brick).toEqual([0, -8, 0]);
  expect(result.solid.slice(1)).toEqual([-8, 0]);
  expect(Math.abs(result.solid[0])).toBe(10);
  expect(errors).toEqual([]);
});
