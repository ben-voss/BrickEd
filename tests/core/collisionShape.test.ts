// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseLDraw, type LDrawFile } from "../../src/core/ldraw/parse";
import { parseLDConfig } from "../../src/core/ldraw/colors";
import { buildPartGeometry } from "../../src/worker/geometry";
import { collisionBoxes } from "../../src/worker/collisionShape";
import { collide, isJoint, type Solid } from "../../src/core/ldraw/collision";
import { testLibraryDir } from "../../build/devPaths.ts";

const LIBRARY = testLibraryDir;

/** The collision boxes of library parts, built as the geometry worker builds them. */
async function shapes(names: string[]): Promise<Map<string, Float32Array>> {
  const s = new LibraryService(LIBRARY);
  const files = new Map<string, LDrawFile | null>();
  let pending = new Set(names);
  while (pending.size) {
    const batch = [...pending];
    pending = new Set();
    const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names: batch }));
    const got = JSON.parse(r!.body).files as Record<string, { kind: string; text: string } | null>;
    for (const n of batch) {
      const e = got[n];
      const f = e ? parseLDraw(e.text, n)[0] : undefined;
      if (f) {
        f.name = n;
        if (f.kind === "unknown") f.kind = "part";
      }
      files.set(n, f ?? null);
      f?.refs.forEach((x) => files.has(x) || pending.add(x));
    }
  }
  const colors = parseLDConfig((await s.ldconfig()) ?? "");
  const out = new Map<string, Float32Array>();
  for (const n of names) {
    const g = buildPartGeometry(
      files.get(n)!,
      (x) => files.get(x),
      colors,
      new Set(),
      () => 0,
    );
    out.set(n, g.collision);
  }
  return out;
}

const bounds = (b: Float32Array) => {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < b.length; i += 6)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], b[i + k]);
      hi[k] = Math.max(hi[k], b[i + 3 + k]);
    }
  return { lo, hi };
};

const solid = (boxes: Float32Array, x = 0, y = 0, z = 0): Solid => {
  const { lo, hi } = bounds(boxes);
  return { body: { min: lo as Solid["body"]["min"], max: hi as Solid["body"]["max"], boxes }, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, x, y, z] };
};

describe("collision boxes from triangles", () => {
  it("are empty for no triangles", () => {
    expect(collisionBoxes([], 0, new Uint8Array(0), []).length).toBe(0);
  });

  it("mark only the cells on the material's side of a face on a cell boundary", () => {
    // A square at y = 0, not certified, in a part whose middle is below it (+Y).
    const tri = [0, 0, 0, 4, 0, 0, 4, 0, 4, 0, 0, 0, 4, 0, 4, 0, 0, 4, 0, 8, 0, 0, 8, 0.0001, 0.0001, 8, 0];
    const b = collisionBoxes(tri, 3, new Uint8Array(3), [0, 0, 0]);
    const { lo } = bounds(b);
    expect(lo[1]).toBe(0);
  });
});

describe("isJoint", () => {
  it("knows pins, axles and clips, and not studs or bodies", () => {
    for (const n of ["connect.dat", "confric5.dat", "axle.dat", "axlehol8.dat", "48\\connhole.dat", "clip3.dat", "joint8ball.dat"])
      expect(isJoint(n)).toBe(true);
    for (const n of ["stud.dat", "box5.dat", "3001.dat", "s\\3001s01.dat", "cylo.dat"]) expect(isJoint(n)).toBe(false);
  });
});

describe.runIf(LibraryService.isLibrary(LIBRARY))("part shapes", () => {
  it("keep a brick inside its bounds, hollow underneath", async () => {
    const b = (await shapes(["3001.dat"])).get("3001.dat")!;
    expect(b.length).toBeGreaterThan(0);
    const { lo, hi } = bounds(b);
    // 3001: x -40..40, y 0..24 (studs above, left out), z -20..20.
    expect(lo).toEqual([-40, 0, -20]);
    expect(hi).toEqual([40, 24, 20]);
    // A 1 x 1 plate tucked into its underside (between the tubes) fits; one level with its walls doesn't.
    const plate = (await shapes(["3024.dat"])).get("3024.dat")!;
    expect(collide(solid(b), solid(plate, 30, 16, 10))).toBe(true); // in the wall corner
    expect(collide(solid(b), solid(plate, 0, 30, 0))).toBe(false); // below it
    // Bricks stacked, side by side and end to end touch without colliding; half a stud over, they do.
    expect(collide(solid(b), solid(b, 0, -24, 0))).toBe(false);
    expect(collide(solid(b), solid(b, 0, 0, 40))).toBe(false);
    expect(collide(solid(b), solid(b, 80, 0, 0))).toBe(false);
    expect(collide(solid(b), solid(b, 70, 0, 0))).toBe(true);
    expect(collide(solid(b), solid(b, 20, -24, 10))).toBe(false); // on its studs, offset
  });

  it("let a part sit in an arch's opening and in front of a slope", async () => {
    const s = await shapes(["3659.dat", "3039.dat", "3024.dat"]);
    const arch = s.get("3659.dat")!; // 1 x 4 x 1 arch: legs a stud wide, the opening (x -20..20) up to y 10
    const plate = s.get("3024.dat")!; // 1 x 1 plate, y 0..8 below its studs
    expect(collide(solid(arch), solid(plate, 0, 16, 0))).toBe(false); // in the opening
    expect(collide(solid(arch), solid(plate, 30, 16, 0))).toBe(true); // in a leg
    expect(collide(solid(arch), solid(plate, 0, 4, 0))).toBe(true); // up in the arch's top
    // 2 x 2 slope 45°: the low side at z -30 (a 4 LDU lip at y 20..24), up to the flat top (y 0) at z -12.
    const slope = s.get("3039.dat")!;
    expect(collide(solid(slope), solid(plate, 0, 16, -20))).toBe(true); // in it
    expect(collide(solid(slope), solid(plate, 0, 0, -30))).toBe(false); // over the slope, by the low side
  });

  it("leave pins out", async () => {
    const pin = (await shapes(["3673.dat"])).get("3673.dat")!; // Technic pin
    expect(pin.length).toBe(0);
  });
});
