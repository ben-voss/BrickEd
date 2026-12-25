// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { hiResName, lowResName } from "../../src/worker/geometry";
import { unpackPorts } from "../../src/core/ldraw/ports";
import { geometriesOf } from "./libraryPorts";

describe("curves at full detail", async () => {
  it("a curved primitive's 48-segment version; not for others", () => {
    expect(hiResName("4-4cyli.dat")).toBe("48/4-4cyli.dat");
    expect(hiResName("1-4edge.dat")).toBe("48/1-4edge.dat");
    expect(hiResName("4-4ring3.dat")).toBe("48/4-4ring3.dat");
    expect(hiResName("3-16cylo.dat")).toBe("48/3-16cylo.dat");
    for (const n of ["stud.dat", "peghole.dat", "box5.dat", "48/4-4cyli.dat", "rect3.dat"]) expect(hiResName(n), n).toBeNull();
    expect(lowResName("4-4cyli.dat")).toBe("8/4-4cyli.dat");
  });

  const geometry = await geometriesOf(["32523.dat"]);

  it("a beam's rounded end: 48 corners round, not 16 (24 across its half circle, and both ends)", () => {
    const g = geometry.get("32523.dat")!;
    const p = g.positions;
    // Around each hole's axis, the angles of the points at the beam's outer radius (9: it is 18 wide).
    const angles = unpackPorts(g.ports)
      .filter((port) => port.kind === "pinHole")
      .map((port) => {
        const [ax, ay, az] = [port.m[1], port.m[4], port.m[7]];
        const [ox, oy, oz] = [port.m[9], port.m[10], port.m[11]];
        const seen = new Set<number>();
        for (let i = 0; i < p.length; i += 3) {
          const d = [p[i] - ox, p[i + 1] - oy, p[i + 2] - oz];
          const t = d[0] * ax + d[1] * ay + d[2] * az;
          const r = [d[0] - t * ax, d[1] - t * ay, d[2] - t * az];
          if (Math.abs(Math.hypot(r[0], r[1], r[2]) - 9) > 0.01) continue;
          // (Measured in the plane square to the axis: the beam's own X and Z, its holes upright.)
          seen.add(Math.round((Math.atan2(r[2], r[0]) * 180) / Math.PI / 7.5));
        }
        return seen.size;
      });
    // The two end holes have a half circle each, of 25 points at 7.5° (16 segments: 9 at 22.5°).
    expect(angles.filter((n) => n >= 25).length).toBeGreaterThanOrEqual(2);
  });
});
