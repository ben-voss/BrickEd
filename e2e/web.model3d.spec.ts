// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { readFile } from "node:fs/promises";
import { expect, test, type Download, type Page } from "@playwright/test";
import { command, openModel, openText } from "./helpers.ts";
import { NESTED } from "./models.ts";

/** What is drawn: copies shown, the distinct parts among them, and the model's bounds in LDraw space. */
const drawn = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const ps = e.exportSource().placements as { part: string }[];
    return { copies: ps.length, parts: new Set(ps.map((p) => p.part)).size };
  });

/** Runs a menu command and collects the downloads it makes. */
async function downloads(page: Page, name: string, count: number): Promise<Download[]> {
  const got: Download[] = [];
  const done = new Promise<void>((resolve) =>
    page.on("download", (d) => {
      got.push(d);
      if (got.length === count) resolve();
    }),
  );
  await command(page, name);
  await done;
  return got;
}

/** A GLB's JSON chunk. */
function glbJson(bytes: Buffer) {
  expect(bytes.toString("latin1", 0, 4)).toBe("glTF");
  expect(bytes.readUInt32LE(4)).toBe(2);
  expect(bytes.readUInt32LE(8)).toBe(bytes.length);
  const jsonLength = bytes.readUInt32LE(12);
  expect(bytes.toString("latin1", 16, 20)).toBe("JSON");
  return JSON.parse(bytes.toString("utf8", 20, 20 + jsonLength));
}

test("export as glTF binary: one node per copy, each part's mesh once per colour", async ({ page }) => {
  const errors = await openText(page, NESTED);
  const { copies, parts } = await drawn(page);
  const [file] = await downloads(page, "export-gltf", 1);
  expect(file.suggestedFilename()).toBe("nested.glb");
  const gltf = glbJson(await readFile((await file.path())!));

  expect(gltf.asset.version).toBe("2.0");
  // The root node (upright, in metres) holds a node per copy.
  const root = gltf.nodes[gltf.scenes[0].nodes[0]];
  expect(root.name).toBe("nested");
  expect(root.children).toHaveLength(copies);
  expect(root.matrix[0]).toBeCloseTo(0.0004);
  expect(root.matrix[5]).toBeCloseTo(-0.0004);
  // Geometry is written once per part: no more position accessors than parts.
  const positions = new Set(
    gltf.meshes.flatMap((m: { primitives: { attributes: { POSITION: number } }[] }) => m.primitives.map((p) => p.attributes.POSITION)),
  );
  expect(positions.size).toBe(parts);
  expect(gltf.meshes.length).toBeLessThan(copies);
  for (const m of gltf.meshes) for (const p of m.primitives) expect(p.attributes.NORMAL).toBeDefined();
  // Materials are LDraw colours by name; NESTED has a see-through brick.
  expect(gltf.materials.map((m: { name: string }) => m.name)).toContain("Red");
  expect(gltf.materials.some((m: { alphaMode?: string }) => m.alphaMode === "BLEND")).toBe(true);
  expect(errors).toEqual([]);
});

test("export as OBJ with its MTL; hidden parts are left out", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // Hide one part.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const ref = e.doc.files[0].lines.find((l: { kind: string }) => l.kind === "ref");
    e.select([ref.id]);
  });
  await command(page, "hide-selected");
  const { copies } = await drawn(page);
  const total = await page.evaluate(() => (window as any).brickedStore.editor.sync.placements.length); // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(copies).toBe(total - 1);

  const files = await downloads(page, "export-obj", 2);
  const byName = new Map(files.map((f) => [f.suggestedFilename(), f]));
  expect([...byName.keys()].sort()).toEqual(["pyramid4.mtl", "pyramid4.obj"]);
  const obj = await readFile((await byName.get("pyramid4.obj")!.path())!, "utf8");
  const mtl = await readFile((await byName.get("pyramid4.mtl")!.path())!, "utf8");

  expect(obj).toContain("mtllib pyramid4.mtl\n");
  expect(obj.match(/^o /gm)).toHaveLength(copies);
  // Every material used is defined, and every face refers to vertices that exist.
  const defined = new Set([...mtl.matchAll(/^newmtl (\S+)$/gm)].map((m) => m[1]));
  for (const [, name] of obj.matchAll(/^usemtl (\S+)$/gm)) expect(defined.has(name)).toBe(true);
  const vertices = obj.match(/^v /gm)!.length;
  const normals = obj.match(/^vn /gm)!.length;
  expect(normals).toBeLessThan(vertices / 10); // shared across the file
  let highest = 0,
    highestNormal = 0;
  for (const [, a, na, b, nb, c, nc] of obj.matchAll(/^f (\d+)\/\/(\d+) (\d+)\/\/(\d+) (\d+)\/\/(\d+)$/gm)) {
    highest = Math.max(highest, +a, +b, +c);
    highestNormal = Math.max(highestNormal, +na, +nb, +nc);
  }
  expect(highest).toBe(vertices);
  expect(highestNormal).toBe(normals);
  // Upright: the pyramid stands on y = 0 and goes up.
  const ys = [...obj.matchAll(/^v \S+ (\S+) \S+$/gm)].map((m) => Number(m[1]));
  expect(Math.max(...ys)).toBeGreaterThan(0.01);
  expect(Math.min(...ys)).toBeGreaterThan(-0.01);
  expect(errors).toEqual([]);
});
