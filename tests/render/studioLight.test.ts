// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { Color, Vector3 } from "three";
import { REALISTIC_LOOK } from "@render/StudioEnvironment";
import { shBasis, studioIrradiance, studioRadiance } from "@render/studioLight";

/** The irradiance facing n, summed over the hemisphere by brute force (stratified, cosine-weighted). */
function bruteForce(n: Vector3, steps = 96): Vector3 {
  const radiance = studioRadiance(REALISTIC_LOOK);
  const t = Math.abs(n.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const u = t.cross(n).normalize();
  const w = n.clone().cross(u);
  const sum = new Vector3();
  const c = new Color();
  const d = new Vector3();
  for (let i = 0; i < steps; i++)
    for (let j = 0; j < steps; j++) {
      const r = Math.sqrt((i + 0.5) / steps);
      const phi = (2 * Math.PI * (j + 0.5)) / steps;
      const z = Math.sqrt(1 - r * r);
      d.copy(u)
        .multiplyScalar(r * Math.cos(phi))
        .addScaledVector(w, r * Math.sin(phi))
        .addScaledVector(n, z)
        .normalize();
      radiance(d, c);
      sum.x += c.r;
      sum.y += c.g;
      sum.z += c.b;
    }
  // Cosine-weighted: E = π × mean radiance.
  return sum.multiplyScalar(Math.PI / (steps * steps));
}

describe("studioIrradiance", () => {
  const sh = studioIrradiance(REALISTIC_LOOK);
  const at = (n: Vector3) => {
    const y = shBasis(n);
    const e = new Vector3();
    for (let k = 0; k < 9; k++) e.add(new Vector3(sh[k * 3], sh[k * 3 + 1], sh[k * 3 + 2]).multiplyScalar(y[k]));
    return e;
  };

  // Nine terms can't follow the light exactly: the error is a few per cent of the brightest (facing up).
  it("matches the light falling on a surface, facing any way, to within a few per cent", () => {
    const scale = bruteForce(new Vector3(0, 1, 0)).x;
    const normals = [
      [0, 1, 0],
      [0, -1, 0],
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0.5, 0.7, -0.5],
    ].map(([x, y, z]) => new Vector3(x, y, z).normalize());
    for (const n of normals) {
      const want = bruteForce(n);
      const got = at(n);
      expect(Math.abs(got.x - want.x) / scale).toBeLessThan(0.05);
      expect(Math.abs(got.y - want.y) / scale).toBeLessThan(0.05);
      expect(Math.abs(got.z - want.z) / scale).toBeLessThan(0.05);
    }
  });

  it("is lighter facing up than facing down", () => {
    expect(at(new Vector3(0, 1, 0)).length()).toBeGreaterThan(at(new Vector3(0, -1, 0)).length());
  });
});
