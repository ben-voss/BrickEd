// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

// The brick-grid volume (src/render/volume): built with the model, kept in step with edits, and
// drawn in place of the model when asked.
import { expect, test } from "@playwright/test";
import { openModel } from "./helpers.ts";

/** Plastic in the volume, in fine cells (the sum over its cells). */
const plastic = () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const v = (window as any).brickedStore.editor.viewer.volume.view.volume;
  let n = 0;
  for (const s of v.sum) n += s;
  return n;
};

test("the brick-grid volume follows the model, and can be shown in its place", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "editor");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const info = await page.evaluate(() => (window as any).brickedStore.editor.viewer.volumeInfo());
  expect(info.cell).toEqual([10, 4, 10]);
  // 30 bricks, one of them transparent (in, by how much light it stops: in glass, not sum).
  expect(info.copies).toBe(30);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const glass = await page.evaluate(() => (window as any).brickedStore.editor.viewer.volume.view.volume.glass.some((g: number) => g > 0));
  expect(glass).toBe(true);
  const before = await page.evaluate(plastic);
  expect(before).toBeGreaterThan(0);

  // Hiding a brick takes its plastic out; showing it again puts it back, exactly.
  const key = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const ref = e.doc.files[0].lines.find((l: { kind: string }) => l.kind === "ref");
    e.setHidden(String(ref.id), true);
    await e.sync.idle();
    return String(ref.id);
  });
  const hidden = await page.evaluate(plastic);
  expect(hidden).toBeLessThan(before);
  await page.evaluate(async (k) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    e.setHidden(k, false);
    await e.sync.idle();
  }, key);
  expect(await page.evaluate(plastic)).toBe(before);

  // Shown in place of the model, the volume covers about as much of the view as the model.
  const view = page.locator(".viewport-host").filter({ visible: true });
  const covered = async () => {
    const png = await view.screenshot();
    return page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      [c.width, c.height] = [img.width, img.height];
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const [r0, g0, b0] = [d[0], d[1], d[2]];
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r0) + Math.abs(d[i + 1] - g0) + Math.abs(d[i + 2] - b0) > 24) n++;
      return n;
    }, png.toString("base64"));
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => (window as any).brickedStore.editor.viewer.setAxisIndicator("off"));
  await page.waitForTimeout(800);
  const model = await covered();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => (window as any).brickedStore.editor.viewer.setVolumeView(true));
  await page.waitForTimeout(800);
  const volume = await covered();
  expect(volume / model).toBeGreaterThan(0.8);
  expect(volume / model).toBeLessThan(1.25);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => (window as any).brickedStore.editor.viewer.setVolumeView(false));
  expect(errors).toEqual([]);
});

test("the sky probes are traced again in the first frame after an edit", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const info = () => page.evaluate(() => (window as any).brickedStore.editor.viewer.probeInfo());
  await expect.poll(async () => (await info())?.traced ?? 0).toBeGreaterThan(0);
  const before = await info();
  expect(before.stride).toBe(1);
  const after = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const ref = e.doc.files[0].lines.find((l: { kind: string }) => l.kind === "ref");
    e.setHidden(String(ref.id), true);
    await e.sync.idle();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return e.viewer.probeInfo();
  });
  expect(after.traced).toBe(before.traced + 1);
  expect(errors).toEqual([]);
});

test("each part has its own occlusion in the realistic style, the same every time it is worked out", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  const read = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (window as any).brickedStore.editor.viewer;
      const entry = v.partOcclusion.get("3003.dat");
      const t = entry.field.target;
      const r = v.renderer;
      const out: number[] = [];
      for (let z = 0; z < t.depth; z++) {
        r.setRenderTarget(t, z);
        const buf = new Uint8Array(t.width * t.height * 4);
        r.readRenderTargetPixels(t, 0, 0, t.width, t.height, buf);
        out.push(...buf);
      }
      r.setRenderTarget(null);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const own = v.batches.every((b: any) => b.hasOwnMaterial);
      return { own, values: out };
    });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.viewer.partOcclusion.size)).toBeGreaterThan(0);
  const first = await read();
  expect(first.own).toBe(true);
  // Open sides (255) and sides the brick itself hides (its studs, its inside).
  expect(Math.max(...first.values)).toBe(255);
  expect(first.values.filter((x) => x < 128).length).toBeGreaterThan(0);

  // Worked out again from scratch: exactly the same.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    v.forgetPartOcclusion();
    v.invalidate();
  });
  await page.waitForTimeout(300);
  const again = await read();
  expect(again.values).toEqual(first.values);
  expect(errors).toEqual([]);
});

test("light bounced between parts is worked out, the same every time, and again after an edit", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  // The +x side's gathered light at every probe (half floats), and how often the probes were traced.
  const read = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (window as any).brickedStore.editor.viewer;
      const light = v.bounce?.light;
      if (!light) return null;
      const t = light.current.gathered;
      const r = v.renderer;
      const out: number[] = [];
      for (let z = 0; z < t.depth; z++) {
        r.setRenderTarget(t, z);
        const buf = new Uint16Array(t.width * t.height * 4);
        r.readRenderTargetPixels(t, 0, 0, t.width, t.height, buf);
        out.push(...buf);
      }
      r.setRenderTarget(null);
      return { traced: v.probeInfo().traced, values: out };
    });
  await expect.poll(async () => (await read())?.values.length ?? 0).toBeGreaterThan(0);
  const first = (await read())!;
  // Some probes see lit parts or ground (a half float's bits are nonzero exactly when it is).
  expect(first.values.some((x, i) => i % 4 !== 3 && x !== 0)).toBe(true);

  // Worked out again with nothing changed: exactly the same.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    v.bounce.key = "";
    v.probesDirty = true;
    v.invalidate();
  });
  await expect.poll(async () => (await read())!.traced).toBeGreaterThan(first.traced);
  expect((await read())!.values).toEqual(first.values);

  // A part hidden: different light, in the first frame after the edit.
  const traced = (await read())!.traced;
  await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const ref = e.doc.files[0].lines.find((l: { kind: string }) => l.kind === "ref");
    e.setHidden(String(ref.id), true);
    await e.sync.idle();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  const edited = (await read())!;
  expect(edited.traced).toBe(traced + 1);
  expect(edited.values).not.toEqual(first.values);
  expect(errors).toEqual([]);
});

test("as the light turns with the view, bounced light is worked out over frames, and ends as if worked out at once", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  await page.waitForFunction(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => ((window as any).brickedStore.editor.viewer.probeInfo()?.traced ?? 0) > 0,
  );
  const result = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    const view = v.activeView;
    v.setLightFollowsView(true);
    v.setBounceUpdates("spread");
    v.setMotionResolution(false); // drawn frame after frame: compared at full size
    const draw = () => {
      v.invalidate();
      v.frame();
    };
    draw();
    const worked = v.bounceInfo().ms;
    // The view turns: the light with it.
    const turn = () => {
      view.camera.position.applyAxisAngle(view.camera.up, 0.1);
      view.camera.lookAt(view.controls.target);
      view.camera.updateMatrixWorld();
      draw();
    };
    turn();
    const spreading = v.bounce.light.spreading;
    const notAtOnce = v.bounceInfo().ms === worked;
    for (let i = 0; i < 5; i++) turn();
    let frames = 0;
    while ((v.bounce.light.spreading || v.bounce.light.blending) && frames < 200) {
      v.frame();
      frames++;
    }
    draw();
    const spread = view.context.canvas.toDataURL();
    // The same view, the bounced light worked out at once.
    v.setBounceUpdates("full");
    draw();
    const full = view.context.canvas.toDataURL();
    return { spreading, notAtOnce, frames, same: spread === full };
  });
  expect(result.spreading).toBe(true);
  expect(result.notAtOnce).toBe(true);
  expect(result.frames).toBeGreaterThan(0);
  expect(result.frames).toBeLessThan(200);
  expect(result.same).toBe(true);
  expect(errors).toEqual([]);
});

test("with several views and the light following each, bounced light settles and the views stop drawing", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const v = w.brickedStore.editor.viewer;
    v.setLightFollowsView(true);
    v.setBounceUpdates("spread");
    w.brickedStore.setPreset("top-side");
  });
  const state = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (window as any).brickedStore.editor.viewer;
      const l = v.bounce?.light;
      return { views: v.views.size as number, busy: !l || l.spreading || l.blending, frames: v.framesDrawn as number };
    });
  await expect.poll(async () => (await state()).views).toBe(3);
  await expect.poll(async () => (await state()).busy, { timeout: 10000 }).toBe(false);
  // (The last frame of the blend, and the views framed on the model, draw once more.)
  await page.waitForTimeout(300);
  const settled = (await state()).frames;
  await page.waitForTimeout(1000);
  expect(await state()).toEqual({ views: 3, busy: false, frames: settled });
  expect(errors).toEqual([]);
});
