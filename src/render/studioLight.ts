// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The studio's light (StudioEnvironment: the dome, its softbox panels and
 * the warm patch where the sun is) as numbers: the radiance seen in any
 * direction, and the light falling on a surface facing any way (its
 * irradiance), as nine spherical-harmonic coefficients a colour (Ramamoorthi
 * and Hanrahan, "An efficient representation for irradiance environment
 * maps", 2001: the irradiance is smooth, and nine terms hold it to within a
 * few per cent). Used where the renderer needs the studio's light away from
 * the surfaces three.js lights with it: on the brick-grid cells that bounce
 * light (BounceLight), and in the path-traced reference's sky.
 */

import { BufferGeometry, Color, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { StudioEnvironment, type EnvironmentLook } from "./StudioEnvironment";

/** The studio's radiance towards `dir` (studio space, normalised), into `out`. */
export function studioRadiance(look: EnvironmentLook): (dir: Vector3, out: Color) => Color {
  const studio = new StudioEnvironment(look);
  const panels = studio.children.slice(1) as Mesh[]; // [0] is the dome
  studio.updateMatrixWorld(true);
  const ray = new Raycaster();
  const origin = new Vector3();
  return (dir, out) => {
    ray.set(origin, dir);
    const hit = ray.intersectObjects(panels, false)[0];
    if (hit) return out.copy((hit.object as Mesh<BufferGeometry, MeshBasicMaterial>).material.color);
    return domeColour(look, dir.y, out);
  };
}

/** The dome's colour at height y (-1..1), as StudioEnvironment colours its vertices. */
export function domeColour(look: EnvironmentLook, y: number, out: Color): Color {
  if (y >= 0) return out.copy(look.horizon).lerp(look.top, Math.pow(y, 0.6));
  return out.copy(look.horizon).lerp(look.floor, Math.min(1, -y * 2.5));
}

/** The nine real spherical harmonics (bands 0 to 2) at unit direction d. */
export function shBasis(d: Vector3): number[] {
  const { x, y, z } = d;
  return [
    0.282095,
    0.488603 * y,
    0.488603 * z,
    0.488603 * x,
    1.092548 * x * y,
    1.092548 * y * z,
    0.315392 * (3 * z * z - 1),
    1.092548 * x * z,
    0.546274 * (x * x - y * y),
  ];
}

/** Each band's share of radiance that reaches irradiance: the clamped cosine's own coefficients. */
const BAND = [
  Math.PI,
  (2 * Math.PI) / 3,
  (2 * Math.PI) / 3,
  (2 * Math.PI) / 3,
  Math.PI / 4,
  Math.PI / 4,
  Math.PI / 4,
  Math.PI / 4,
  Math.PI / 4,
];

/**
 * The studio's irradiance as nine RGB coefficients (27 numbers): the light
 * falling on a surface facing n (studio space) is Σ c_i Y_i(n) (see
 * SH_IRRADIANCE_GLSL), before the scene's environment intensity.
 */
export function studioIrradiance(look: EnvironmentLook, samples = 8192): Float32Array {
  const radiance = studioRadiance(look);
  const out = new Float32Array(27);
  const d = new Vector3();
  const c = new Color();
  for (let i = 0; i < samples; i++) {
    // Evenly over the sphere (spherical Fibonacci).
    const y = 1 - (2 * (i + 0.5)) / samples;
    const h = Math.sqrt(1 - y * y);
    const phi = i * 2.399963229728653;
    d.set(h * Math.cos(phi), y, h * Math.sin(phi));
    radiance(d, c);
    const basis = shBasis(d);
    for (let k = 0; k < 9; k++) {
      const w = (basis[k] * 4 * Math.PI) / samples;
      out[k * 3] += c.r * w;
      out[k * 3 + 1] += c.g * w;
      out[k * 3 + 2] += c.b * w;
    }
  }
  for (let k = 0; k < 9; k++) for (let a = 0; a < 3; a++) out[k * 3 + a] *= BAND[k];
  return out;
}

/** shIrradiance(n): the irradiance from coefficients uShIrradiance (as studioIrradiance's, nine vec3s) at unit n. */
export const SH_IRRADIANCE_GLSL = /* glsl */ `
uniform vec3 uShIrradiance[9];
vec3 shIrradiance(vec3 n) {
  vec3 e = uShIrradiance[0] * 0.282095
    + uShIrradiance[1] * (0.488603 * n.y)
    + uShIrradiance[2] * (0.488603 * n.z)
    + uShIrradiance[3] * (0.488603 * n.x)
    + uShIrradiance[4] * (1.092548 * n.x * n.y)
    + uShIrradiance[5] * (1.092548 * n.y * n.z)
    + uShIrradiance[6] * (0.315392 * (3.0 * n.z * n.z - 1.0))
    + uShIrradiance[7] * (1.092548 * n.x * n.z)
    + uShIrradiance[8] * (0.546274 * (n.x * n.x - n.y * n.y));
  return max(e, vec3(0.0));
}`;
