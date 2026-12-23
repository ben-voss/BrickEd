// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { Matrix4, Vector3 } from "three";
import { bendsOf, type PieceRange } from "../../src/render/bend";

/** A piece (Y 0..1, radius 1 across) stretched from a to b, its X across in the plane of the bend. */
function piece(a: Vector3, b: Vector3, flip = false): Matrix4 {
  const y = b.clone().sub(a);
  const z = new Vector3(0, 0, 1);
  const x = y.clone().normalize().cross(z).normalize();
  const m = new Matrix4().makeBasis(x, y, z).setPosition(a);
  if (!flip) return m;
  // Y the other way: from b to a, X turned with it (a proper rotation).
  return new Matrix4().makeBasis(x.clone().negate(), y.clone().negate(), z).setPosition(b);
}

const RANGE: PieceRange = { lo: 0, hi: 1, cx: 0, cz: 0 };

/** Where a bent copy puts part-space point p, as the shader does: lo + w (hi − lo), w along Y. */
function placed(m: Matrix4, bent: ReturnType<typeof bendsOf>[number], p: Vector3): Vector3 {
  if (!bent) return p.clone().applyMatrix4(m);
  const w = Math.min(1, Math.max(0, (p.y - RANGE.lo) / (RANGE.hi - RANGE.lo)));
  const e = bent.lo.elements.map((v, k) => v + w * (bent.hi.elements[k] - v));
  return p.clone().applyMatrix4(new Matrix4().fromArray(e));
}

describe("bending stretched pieces", () => {
  for (const flip of [false, true])
    it(`two pieces meeting at an angle${flip ? " (each running backwards)" : ""} share their cross-section where they meet`, () => {
      const a = new Vector3(0, 0, 0);
      const j = new Vector3(4, 0, 0);
      const b = new Vector3(4 + 4 * Math.cos(0.4), 4 * Math.sin(0.4), 0);
      const ms = [piece(a, j, flip), piece(j, b, flip)];
      const bent = bendsOf(ms, RANGE);
      expect(bent.map((x) => x?.first)).toEqual([0, 0]);
      // Round the joint: each piece's end there (y 1 of the first, 0 of the second; the other way flipped).
      for (let k = 0; k < 8; k++) {
        const t = (k / 8) * 2 * Math.PI;
        const [ya, yb] = flip ? [0, 1] : [1, 0];
        const pa = placed(ms[0], bent[0], new Vector3(Math.cos(t), ya, Math.sin(t)));
        const pb = placed(ms[1], bent[1], new Vector3(Math.cos(t), yb, Math.sin(t)));
        expect(pa.distanceTo(pb)).toBeLessThan(1e-9);
        // Square to the bisector of the two pieces' directions.
        const bis = j.clone().sub(a).normalize().add(b.clone().sub(j).normalize()).normalize();
        expect(Math.abs(pa.clone().sub(j).dot(bis))).toBeLessThan(1e-9);
      }
      // The far ends are left as they were.
      const far = flip ? 1 : 0;
      expect(placed(ms[0], bent[0], new Vector3(1, far, 0)).distanceTo(new Vector3(1, far, 0).applyMatrix4(ms[0]))).toBeLessThan(1e-9);
    });

  it("sheared pieces (their X not square to their Y) share their cross-section where they meet too", () => {
    const j = new Vector3(4, 0, 0);
    const shear = (m: Matrix4, k: number) => {
      const x = new Vector3();
      const y = new Vector3();
      const z = new Vector3();
      m.extractBasis(x, y, z);
      return m
        .clone()
        .makeBasis(x.clone().addScaledVector(y.clone().normalize(), k), y, z)
        .setPosition(new Vector3().setFromMatrixPosition(m));
    };
    const ms = [shear(piece(new Vector3(0, 0, 0), j), 0.3), shear(piece(j, new Vector3(7, 2.5, 0)), -0.2)];
    const bent = bendsOf(ms, RANGE);
    expect(bent.every((x) => x)).toBe(true);
    for (let k = 0; k < 8; k++) {
      const t = (k / 8) * 2 * Math.PI;
      const pa = placed(ms[0], bent[0], new Vector3(Math.cos(t), 1, Math.sin(t)));
      const pb = placed(ms[1], bent[1], new Vector3(Math.cos(t), 0, Math.sin(t)));
      expect(pa.distanceTo(pb)).toBeLessThan(1e-9);
    }
  });

  it("leaves pieces not stretched, or not meeting, as they are", () => {
    const a = new Vector3(0, 0, 0);
    const j = new Vector3(1, 0, 0);
    // Unit length: not stretched.
    expect(bendsOf([piece(a, j), piece(j, new Vector3(2, 0.2, 0))], RANGE)).toEqual([null, null]);
    // Placed out of order, a run is still one: each knows its first.
    const p0 = new Vector3(0, 0, 0);
    const p1 = new Vector3(4, 0, 0);
    const p2 = new Vector3(8, 1, 0);
    const p3 = new Vector3(12, 3, 0);
    expect(bendsOf([piece(p2, p3), piece(p0, p1), piece(p1, p2)], RANGE).map((x) => x?.first)).toEqual([0, 0, 0]);
    // Apart.
    expect(bendsOf([piece(a, new Vector3(4, 0, 0)), piece(new Vector3(5, 0, 0), new Vector3(9, 1, 0))], RANGE)).toEqual([null, null]);
  });
});
