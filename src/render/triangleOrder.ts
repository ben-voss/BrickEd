// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { BufferAttribute, DynamicDrawUsage, Matrix4, Vector3, type BufferGeometry, type Camera } from "three";

/**
 * Back-to-front order of the triangles within a transparent part.
 *
 * Transparent surfaces don't write depth, so the order they are drawn in
 * decides what covers what. Parts are sorted against each other, but within
 * a part the triangles were drawn as the file lists them: seen from below, a
 * clear brick's centre pin was drawn after the brick's rim in front of it,
 * and so over it, lighter than the rim, as if it were in front.
 *
 * The order depends on where the part is seen from. It is worked out for a
 * fixed set of directions (ORDER_DIRECTIONS, spread evenly over the sphere,
 * about 18 degrees apart), by each triangle's centre along the direction,
 * once per direction it is seen from and kept, and the part is drawn in the
 * order of the direction nearest the one it is seen from. The order goes into
 * the geometry's own index buffer, rewritten only when that direction changes.
 */
export const ORDER_DIRECTIONS = 128;

const DIRECTIONS = (() => {
  // A Fibonacci sphere: evenly spread unit vectors.
  const d = new Float32Array(ORDER_DIRECTIONS * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < ORDER_DIRECTIONS; i++) {
    const y = 1 - (2 * (i + 0.5)) / ORDER_DIRECTIONS;
    const r = Math.sqrt(1 - y * y);
    d[i * 3] = Math.cos(golden * i) * r;
    d[i * 3 + 1] = y;
    d[i * 3 + 2] = Math.sin(golden * i) * r;
  }
  return d;
})();

/** The fixed direction nearest (x, y, z) (needn't be unit length). */
export function nearestDirection(x: number, y: number, z: number): number {
  let best = 0;
  let bestDot = -Infinity;
  for (let k = 0; k < ORDER_DIRECTIONS; k++) {
    const d = DIRECTIONS[k * 3] * x + DIRECTIONS[k * 3 + 1] * y + DIRECTIONS[k * 3 + 2] * z;
    if (d > bestDot) {
      bestDot = d;
      best = k;
    }
  }
  return best;
}

type IndexArray = Uint16Array | Uint32Array;

export class TriangleOrder {
  /** The geometry's own index: its draw range's triangles, in the current order. */
  readonly index: BufferAttribute;
  private readonly triangles: IndexArray;
  private readonly centres: Float32Array;
  private readonly sorted = new Map<number, IndexArray>();
  private current = -1;
  private readonly centre = new Vector3();

  /** Takes over `geometry`'s index (its draw range of it). */
  constructor(geometry: BufferGeometry) {
    const position = geometry.getAttribute("position");
    const source = geometry.index;
    const start = geometry.drawRange.start;
    const end = source
      ? Math.min(source.count, start + geometry.drawRange.count)
      : Math.min(position.count, start + geometry.drawRange.count);
    const n = Math.floor((end - start) / 3) * 3;
    const triangles: IndexArray = position.count > 65535 ? new Uint32Array(n) : new Uint16Array(n);
    for (let i = 0; i < n; i++) triangles[i] = source ? source.getX(start + i) : start + i;
    this.triangles = triangles;
    this.centres = new Float32Array(n);
    for (let t = 0; t < n / 3; t++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let v = 0; v < 3; v++) s += position.getComponent(triangles[t * 3 + v], c);
        this.centres[t * 3 + c] = s / 3;
      }
    }
    this.index = new BufferAttribute(triangles.slice(), 1).setUsage(DynamicDrawUsage);
    geometry.setIndex(this.index);
    geometry.setDrawRange(0, n);
    // Two groups over the same triangles, for a transparent material that draws in two
    // passes (createRealisticTransparentMaterial); a single material ignores them.
    geometry.clearGroups();
    geometry.addGroup(0, n, 0);
    geometry.addGroup(0, n, 1);
    if (geometry.boundingSphere) this.centre.copy(geometry.boundingSphere.center);
  }

  /** Orders the triangles back to front as seen from `eye` (in the part's own space). */
  seenFrom(eye: Vector3) {
    const k = nearestDirection(eye.x - this.centre.x, eye.y - this.centre.y, eye.z - this.centre.z);
    if (k === this.current) return;
    this.current = k;
    (this.index.array as IndexArray).set(this.sortedFor(k));
    this.index.needsUpdate = true;
  }

  private sortedFor(k: number): IndexArray {
    let s = this.sorted.get(k);
    if (s) return s;
    const [dx, dy, dz] = [DIRECTIONS[k * 3], DIRECTIONS[k * 3 + 1], DIRECTIONS[k * 3 + 2]];
    const c = this.centres;
    const count = c.length / 3;
    const along = new Float32Array(count);
    for (let t = 0; t < count; t++) along[t] = c[t * 3] * dx + c[t * 3 + 1] * dy + c[t * 3 + 2] * dz;
    const order = Array.from({ length: count }, (_, t) => t).sort((a, b) => along[a] - along[b]); // farthest first
    s = this.triangles.slice();
    order.forEach((t, i) => s!.set(this.triangles.subarray(t * 3, t * 3 + 3), i * 3));
    this.sorted.set(k, s);
    return s;
  }
}

const inverse = new Matrix4();
const back = new Vector3();

/**
 * Where the camera is, in the space of an object whose world matrix is `world`.
 * An orthographic camera is taken as far away along its view (its direction is what counts).
 */
export function eyeIn(world: Matrix4, camera: Camera, out: Vector3): Vector3 {
  out.setFromMatrixPosition(camera.matrixWorld);
  if ((camera as Camera & { isOrthographicCamera?: boolean }).isOrthographicCamera) {
    back.setFromMatrixColumn(camera.matrixWorld, 2).normalize();
    out.addScaledVector(back, 1e5);
  }
  return out.applyMatrix4(inverse.copy(world).invert());
}
