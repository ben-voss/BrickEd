// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * LDraw transforms as flat arrays: [a b c d e f g h i x y z], a 3x3
 * row-major rotation then the translation, as in type-1 lines.
 */

export const IDENTITY: readonly number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

/** parent x child: the child's transform placed inside the parent's. */
export function compose(p: readonly number[], c: readonly number[]): number[] {
  return [
    p[0] * c[0] + p[1] * c[3] + p[2] * c[6],
    p[0] * c[1] + p[1] * c[4] + p[2] * c[7],
    p[0] * c[2] + p[1] * c[5] + p[2] * c[8],
    p[3] * c[0] + p[4] * c[3] + p[5] * c[6],
    p[3] * c[1] + p[4] * c[4] + p[5] * c[7],
    p[3] * c[2] + p[4] * c[5] + p[5] * c[8],
    p[6] * c[0] + p[7] * c[3] + p[8] * c[6],
    p[6] * c[1] + p[7] * c[4] + p[8] * c[7],
    p[6] * c[2] + p[7] * c[5] + p[8] * c[8],
    p[0] * c[9] + p[1] * c[10] + p[2] * c[11] + p[9],
    p[3] * c[9] + p[4] * c[10] + p[5] * c[11] + p[10],
    p[6] * c[9] + p[7] * c[10] + p[8] * c[11] + p[11],
  ];
}

/** Into three.js Matrix4.elements order (4x4 column-major). */
export function toColumnMajor(m: readonly number[], out: Float32Array | number[] = new Float32Array(16), offset = 0) {
  const v = [m[0], m[3], m[6], 0, m[1], m[4], m[7], 0, m[2], m[5], m[8], 0, m[9], m[10], m[11], 1];
  for (let i = 0; i < 16; i++) out[offset + i] = v[i];
  return out;
}

/** From three.js Matrix4.elements order. */
export function fromColumnMajor(e: ArrayLike<number>): number[] {
  return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10], e[12], e[13], e[14]];
}

export function translated(m: readonly number[], dx: number, dy: number, dz: number): number[] {
  const out = m.slice();
  out[9] += dx;
  out[10] += dy;
  out[11] += dz;
  return out;
}

/** A point through a transform. */
export function transformPoint(m: readonly number[], p: readonly number[]): [number, number, number] {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[9],
    m[3] * p[0] + m[4] * p[1] + m[5] * p[2] + m[10],
    m[6] * p[0] + m[7] * p[1] + m[8] * p[2] + m[11],
  ];
}

/** The determinant of the 3x3 part: negative for a mirror, 1 for a rotation, 0 for a placement that flattens. */
export function det3(m: readonly number[]): number {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

/** Whether a placement flattens (its 3x3 part has no inverse): nothing in it can be placed by a point in the model. */
export const flattens = (m: readonly number[]) => Math.abs(det3(m)) < 1e-9;

/** The inverse transform (any invertible 3x3, not only rotations); the identity for a singular one. */
export function inverse(m: readonly number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h,
    B = f * g - d * i,
    C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return IDENTITY.slice();
  const k = 1 / det;
  const r = [
    A * k,
    (c * h - b * i) * k,
    (b * f - c * e) * k,
    B * k,
    (a * i - c * g) * k,
    (c * d - a * f) * k,
    C * k,
    (b * g - a * h) * k,
    (a * e - b * d) * k,
  ];
  const t = [m[9], m[10], m[11]];
  return [
    ...r,
    -(r[0] * t[0] + r[1] * t[1] + r[2] * t[2]),
    -(r[3] * t[0] + r[4] * t[1] + r[5] * t[2]),
    -(r[6] * t[0] + r[7] * t[1] + r[8] * t[2]),
  ];
}
