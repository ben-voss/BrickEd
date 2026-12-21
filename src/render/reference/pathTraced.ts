// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A path-traced reference picture of what a Viewer draws, to measure the
 * real-time renderer against. For development only (the web build's
 * window.brickedReference, see renderer/main.ts): it is never in a release.
 *
 * The scene is the Viewer's (ReferenceSnapshot): the same parts and copies,
 * the same sun (colour, strength, direction) and the same studio sky
 * (StudioEnvironment, as an equirectangular map), drawn from the same camera
 * by three-gpu-pathtracer, which follows light as physics does: every
 * bounce, every shadow, light through transparent parts. Materials are what
 * the plastic is, not what the real-time renderer does to look like it:
 *
 *   ABS (opaque parts)            a dielectric, n = 1.54: about 4.5% of light
 *                                 is reflected head on, the rest is diffuse
 *   polycarbonate (transparent)   n = 1.585, transmissive, tinted by its colour
 *   chrome, metal, pearl, rubber  metalness and roughness as finishOf gives
 *
 * The result comes back linear (HDR), and is tone mapped here exactly as
 * three.js does the real-time picture (NeutralToneMapping, exposure 1, sRGB),
 * so the two can be compared pixel for pixel.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  DirectionalLight,
  EquirectangularReflectionMapping,
  FloatType,
  Group,
  InstancedMesh,
  LinearFilter,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  NoToneMapping,
  Raycaster,
  RenderTarget,
  RGBAFormat,
  Scene,
  Vector3,
  WebGPURenderer,
  type Mesh,
} from "three/webgpu";
import { WebGPUPathTracer } from "three-gpu-pathtracer/webgpu";
import { finishOf } from "@core/ldraw/colors";
import type { ColorDef, MeshData } from "@core/types";
import { EDITOR_LOOK, REALISTIC_LOOK, StudioEnvironment, type EnvironmentLook } from "../StudioEnvironment";
import type { ReferenceSnapshot } from "../Viewer";

/** Refractive index of ABS, the opaque bricks' plastic. */
export const IOR_ABS = 1.54;
/** Refractive index of polycarbonate, the transparent parts' plastic. */
export const IOR_PC = 1.585;
/** The sky map's size (equirectangular, 2:1). */
const SKY_WIDTH = 1024;

export interface ReferenceOptions {
  /** Samples per pixel. */
  samples: number;
  /** Most bounces a path makes. */
  bounces?: number;
  /** Called now and then with the samples per pixel so far. */
  onProgress?: (samples: number) => void;
}

export interface ReferenceImage {
  width: number;
  height: number;
  /** Linear RGBA, top row first. */
  linear: Float32Array;
  /** Tone mapped sRGB, as the real-time renderer outputs, top row first. */
  rgba: Uint8ClampedArray;
  /** Wall-clock time taken, ms. */
  ms: number;
}

/** Path traces `snap` at `width` x `height` (the snapshot's camera must be shaped for it). */
export async function pathTrace(snap: ReferenceSnapshot, width: number, height: number, opts: ReferenceOptions): Promise<ReferenceImage> {
  const t0 = performance.now();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  await renderer.init();
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.toneMapping = NoToneMapping;

  const scene = referenceScene(snap);
  const camera = snap.camera.clone();
  const tracer = new WebGPUPathTracer(renderer);
  const target = new RenderTarget(width, height, { type: FloatType, format: RGBAFormat });
  try {
    tracer.renderToCanvas = false;
    tracer.synchronizeRenderSize = false;
    tracer.setSize(width, height);
    tracer.maxSamples = opts.samples;
    tracer.maxBounces = opts.bounces ?? 8;
    tracer.minSamples = 1;
    tracer.fadeDuration = 0;
    tracer.renderDelay = 0;
    tracer.dynamicLowRes = false;
    await tracer.setScene(scene, camera);
    let last = 0;
    while (!tracer.complete) {
      tracer.renderSample();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (opts.onProgress && performance.now() - last > 1000) {
        last = performance.now();
        opts.onProgress((await tracer.getSampleCountsAsync()).avg);
      }
    }
    tracer.renderTo(target, { output: "accumulated" });
    const linear = new Float32Array((await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height)) as ArrayLike<number>);
    return { width, height, linear, rgba: toneMap(linear), ms: performance.now() - t0 };
  } finally {
    target.dispose();
    tracer.dispose();
    renderer.dispose();
    scene.traverse((o) => (o as Mesh).geometry?.dispose());
  }
}

/** Lights the sun is made of: one, or for a sun with a size, SUN_LIGHTS spread evenly over its disc. */
const SUN_LIGHTS = 64;

/**
 * The sun: the path tracer's directional light is a point (sharp shadows),
 * so a sun with a size is many of them, spread evenly over its disc (a
 * Vogel spiral) and sharing its light. Each sample picks one, so the
 * picture converges to the disc's soft shadows.
 */
function sunDisc(sun: ReferenceSnapshot["sun"]): DirectionalLight[] {
  const n = sun.radius > 0 ? SUN_LIGHTS : 1;
  const axis = sun.position.clone().sub(sun.target);
  const distance = axis.length();
  axis.normalize();
  const side = new Vector3(0, 1, 0).cross(axis);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize();
  const up = axis.clone().cross(side);
  const out: DirectionalLight[] = [];
  for (let i = 0; i < n; i++) {
    const r = Math.tan(sun.radius) * Math.sqrt((i + 0.5) / n);
    const a = i * 2.399963229728653;
    const dir = axis
      .clone()
      .addScaledVector(side, r * Math.cos(a))
      .addScaledVector(up, r * Math.sin(a))
      .normalize();
    const light = new DirectionalLight(sun.color, sun.intensity / n);
    light.target.position.copy(sun.target);
    light.position.copy(sun.target).addScaledVector(dir, distance);
    out.push(light);
  }
  return out;
}

/** The snapshot as a plain three.js scene: one InstancedMesh per part and colour, the sun, and the sky. */
export function referenceScene(snap: ReferenceSnapshot): Scene {
  const scene = new Scene();
  scene.background = snap.background.clone();
  scene.environment = skyMap(snap.style === "realistic" ? REALISTIC_LOOK : EDITOR_LOOK);
  scene.environmentIntensity = snap.environmentIntensity;

  for (const sun of sunDisc(snap.sun)) scene.add(sun, sun.target);

  const root = new Group();
  root.matrixAutoUpdate = false;
  root.matrix.copy(snap.root);
  scene.add(root);
  const materials = new Map<string, MeshPhysicalMaterial>();
  const materialOf = (c: ColorDef) => {
    const key = `${c.code}`;
    let m = materials.get(key);
    if (!m) materials.set(key, (m = plasticMaterial(c)));
    return m;
  };

  for (const { data, placements } of snap.parts) {
    const mesh: MeshData = data.logo ?? data;
    if (placements.length === 0 || mesh.indices.length === 0) continue;
    // Copies by colour: a part's own-coloured faces keep theirs, the rest take the copy's.
    const byColour = new Map<number, number[]>();
    placements.forEach((p, i) => {
      const list = byColour.get(p.color);
      if (list) list.push(i);
      else byColour.set(p.color, [i]);
    });
    for (const [code, copies] of byColour) {
      const c = snap.colorOf(code);
      const add = (start: number, count: number, colour: ColorDef) => {
        if (count === 0) return;
        const g = geometryOf(mesh, start, count, c);
        const im = new InstancedMesh(g, materialOf(colour), copies.length);
        copies.forEach((i, k) => im.setMatrixAt(k, placements[i].matrix));
        im.instanceMatrix.needsUpdate = true;
        root.add(im);
      };
      // A transparent copy is transparent all over; otherwise its glass (fixed transparent faces) is apart.
      if (c.alpha < 1) add(0, mesh.indices.length, c);
      else {
        add(0, mesh.solidIndexCount, c);
        add(mesh.solidIndexCount, mesh.indices.length - mesh.solidIndexCount, glassColour(mesh, snap.colorOf));
      }
    }
  }
  scene.updateMatrixWorld(true);
  return scene;
}

/** The plastic (or metal) a colour is made of: see the module comment. */
export function plasticMaterial(c: ColorDef): MeshPhysicalMaterial {
  const [metalness, roughness] = finishOf(c);
  const m = new MeshPhysicalMaterial({ vertexColors: true, metalness, roughness, ior: IOR_ABS });
  if (c.alpha < 1) {
    m.ior = IOR_PC;
    m.transmission = 1;
    m.thickness = 0;
  }
  return m;
}

/** A part's triangles [start, start + count) with its colours resolved for a copy in colour `c`. */
function geometryOf(mesh: MeshData, start: number, count: number, c: ColorDef): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(mesh.positions, 3));
  g.setAttribute("normal", new BufferAttribute(mesh.normals, 3));
  const n = mesh.positions.length / 3;
  const rgb = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const own = mesh.colors[i * 4 + 3] >= 0;
    for (let k = 0; k < 3; k++) rgb[i * 3 + k] = own ? mesh.colors[i * 4 + k] : c.rgb[k];
  }
  g.setAttribute("color", new BufferAttribute(rgb, 3));
  g.setIndex(new BufferAttribute(mesh.indices.slice(start, start + count), 1));
  return g;
}

/** The colour of a part's glass faces (they share one, as LDraw parts do in practice). */
function glassColour(mesh: MeshData, colorOf: (code: number) => ColorDef): ColorDef {
  const v = mesh.indices[mesh.solidIndexCount];
  if (v === undefined) return colorOf(47);
  const rgb: [number, number, number] = [mesh.colors[v * 4], mesh.colors[v * 4 + 1], mesh.colors[v * 4 + 2]];
  return { ...colorOf(47), rgb, alpha: Math.max(0, Math.min(0.99, mesh.colors[v * 4 + 3])) };
}

/**
 * The studio sky as an equirectangular map (three.js's layout: u from
 * atan(z, x), v from y, bottom row first): the dome's gradient worked out as
 * StudioEnvironment colours it, and its panels found by casting a ray at them.
 */
export function skyMap(look: EnvironmentLook): DataTexture {
  const studio = new StudioEnvironment(look);
  const panels = studio.children.slice(1) as Mesh[]; // [0] is the dome
  studio.updateMatrixWorld(true);
  const w = SKY_WIDTH;
  const h = w / 2;
  const data = new Float32Array(w * h * 4);
  const ray = new Raycaster();
  const origin = new Vector3();
  const dir = new Vector3();
  const c = new Color();
  for (let j = 0; j < h; j++) {
    const lat = ((j + 0.5) / h - 0.5) * Math.PI;
    for (let i = 0; i < w; i++) {
      const phi = ((i + 0.5) / w - 0.5) * 2 * Math.PI;
      dir.set(Math.cos(phi) * Math.cos(lat), Math.sin(lat), Math.sin(phi) * Math.cos(lat));
      ray.set(origin, dir);
      const hit = ray.intersectObjects(panels, false)[0];
      if (hit) c.copy((hit.object as Mesh<BufferGeometry, MeshBasicMaterial>).material.color);
      else domeColour(look, dir.y, c);
      const o = (j * w + i) * 4;
      data[o] = c.r;
      data[o + 1] = c.g;
      data[o + 2] = c.b;
      data[o + 3] = 1;
    }
  }
  const t = new DataTexture(data, w, h, RGBAFormat, FloatType);
  t.mapping = EquirectangularReflectionMapping;
  t.magFilter = t.minFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** The dome's colour at height y (-1..1), as StudioEnvironment colours its vertices. */
function domeColour(look: EnvironmentLook, y: number, out: Color): Color {
  if (y >= 0) return out.copy(look.horizon).lerp(look.top, Math.pow(y, 0.6));
  return out.copy(look.horizon).lerp(look.floor, Math.min(1, -y * 2.5));
}

/** three.js's NeutralToneMapping (Khronos PBR Neutral), exposure 1, then sRGB: linear RGBA to 8-bit. */
export function toneMap(linear: Float32Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(linear.length);
  const start = 0.8 - 0.04;
  const desaturation = 0.15;
  const v = [0, 0, 0];
  for (let i = 0; i < linear.length; i += 4) {
    v[0] = linear[i];
    v[1] = linear[i + 1];
    v[2] = linear[i + 2];
    const x = Math.min(v[0], v[1], v[2]);
    const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    for (let k = 0; k < 3; k++) v[k] -= offset;
    const peak = Math.max(v[0], v[1], v[2]);
    if (peak >= start) {
      const d = 1 - start;
      const newPeak = 1 - (d * d) / (peak + d - start);
      for (let k = 0; k < 3; k++) v[k] *= newPeak / peak;
      const g = 1 - 1 / (desaturation * (peak - newPeak) + 1);
      for (let k = 0; k < 3; k++) v[k] = v[k] * (1 - g) + newPeak * g;
    }
    for (let k = 0; k < 3; k++) out[i + k] = Math.round(255 * linearToSrgb(v[k]));
    out[i + 3] = 255;
  }
  return out;
}

function linearToSrgb(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}
