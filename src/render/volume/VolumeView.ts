// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The brick-grid volume on the GPU (a 3D texture, a byte a cell: the share
 * of plastic), and a way to see it: a box over the volume whose shader
 * walks each pixel's ray from cell to cell and draws the first cell that is
 * more than half plastic as a little cube, lit from one side. Shown in place
 * of the model (Viewer.setVolumeView), to check the volume against it.
 */

import {
  BackSide,
  BoxGeometry,
  Data3DTexture,
  GLSL3,
  Matrix4,
  Mesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  NearestFilter,
  RGBAFormat,
  RedFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector3,
  type Camera,
  type WebGLRenderer,
} from "three";
import { GBUFFER_GLSL } from "../materials";
import type { BrickVolume } from "./BrickVolume";

export class VolumeView {
  readonly texture: Data3DTexture;
  /** Each cell's average colour (rgb, linear; see BrickVolume.colour). */
  readonly colourTexture: Data3DTexture;
  private readonly colourBytes: Uint8Array;
  /**
   * Each cell's share of plastic to red, green and blue light (rgb: glass
   * counts by its opacity to each) and to all (a), mipmapped as `texture`:
   * what the sky probes tint their light by (see BrickVolume.glassByte).
   * Made once the model has transparent parts; null till then.
   */
  glassTexture: Data3DTexture | null = null;
  private glassBytes: Uint8Array | null = null;
  /** Shows the volume (add it to the model's group: it is in model space). */
  readonly mesh: Mesh<BoxGeometry, ShaderMaterial>;
  private readonly bytes: Uint8Array;

  constructor(readonly volume: BrickVolume) {
    const [nx, ny, nz] = volume.dims;
    this.bytes = volume.bytes();
    this.texture = new Data3DTexture(this.bytes, nx, ny, nz);
    this.texture.format = RedFormat;
    this.texture.type = UnsignedByteType;
    // Read through its mipmaps (the sky probes, the soft sun): wider cones read coarser levels.
    this.texture.minFilter = LinearMipmapLinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.generateMipmaps = true;
    this.texture.unpackAlignment = 1;
    this.texture.needsUpdate = true;
    this.colourBytes = volume.colourBytes();
    this.colourTexture = new Data3DTexture(this.colourBytes, nx, ny, nz);
    this.colourTexture.format = RGBAFormat;
    this.colourTexture.type = UnsignedByteType;
    this.colourTexture.minFilter = this.colourTexture.magFilter = NearestFilter;
    this.colourTexture.needsUpdate = true;
    this.makeGlass();
    volume.takeDirty();

    // A unit cube from (0, 0, 0) to (1, 1, 1), stretched over the volume.
    const geometry = new BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5);
    const material = new ShaderMaterial({
      glslVersion: GLSL3,
      side: BackSide,
      uniforms: {
        tVolume: { value: this.texture },
        uDims: { value: new Vector3(nx, ny, nz) },
        uEye: { value: new Vector3() },
        uOrthoDir: { value: new Vector3() },
        uOrtho: { value: 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.scale.set(nx * volume.cell[0], ny * volume.cell[1], nz * volume.cell[2]);
    this.mesh.position.set(...volume.origin);
    const inverse = new Matrix4();
    this.mesh.onBeforeRender = (_r, _s, camera: Camera) => {
      inverse.copy(this.mesh.matrixWorld).invert();
      const u = material.uniforms;
      u.uEye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse);
      const ortho = (camera as { isOrthographicCamera?: boolean }).isOrthographicCamera === true;
      u.uOrtho.value = ortho ? 1 : 0;
      if (ortho) u.uOrthoDir.value.set(0, 0, -1).transformDirection(camera.matrixWorld).transformDirection(inverse);
    };
  }

  /** The glass texture, from every cell, if the model has transparent parts and there is none yet. */
  private makeGlass(): boolean {
    const v = this.volume;
    if (this.glassTexture || v.glassCopies <= 0) return false;
    const [nx, ny, nz] = v.dims;
    const bytes = new Uint8Array(v.sum.length * 4);
    for (let i = 0; i < v.sum.length; i++) v.glassByte(i, bytes);
    const t = new Data3DTexture(bytes, nx, ny, nz);
    t.format = RGBAFormat;
    t.type = UnsignedByteType;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    this.glassBytes = bytes;
    this.glassTexture = t;
    return true;
  }

  /**
   * Copies the cells changed since the last call to the GPU. Returns the
   * model-space box they are in, or null if none had. With `renderer`, only the box of changed cells is sent (three
   * sends a whole 3D texture on each change: a model's worth of cells for
   * one part moved).
   */
  update(renderer?: WebGLRenderer): { lo: number[]; hi: number[] } | null {
    const d = this.volume.takeDirty();
    if (!d) return null;
    const made = this.makeGlass();
    const glass = made ? null : this.glassBytes;
    const [nx, ny] = this.volume.dims;
    for (let z = d.min[2]; z <= d.max[2]; z++)
      for (let y = d.min[1]; y <= d.max[1]; y++)
        for (let x = d.min[0]; x <= d.max[0]; x++) {
          const i = x + nx * (y + ny * z);
          this.bytes[i] = Math.round(this.volume.share(i) * 255);
          this.volume.colourByte(i, this.colourBytes);
          if (glass) this.volume.glassByte(i, glass);
        }
    const send = (t: Data3DTexture) => {
      if (!renderer || !uploadBox(renderer, t, d.min, d.max)) t.needsUpdate = true;
    };
    send(this.texture);
    if (glass) send(this.glassTexture!);
    send(this.colourTexture);
    const { origin, cell } = this.volume;
    return {
      lo: [0, 1, 2].map((a) => origin[a] + d.min[a] * cell[a]),
      hi: [0, 1, 2].map((a) => origin[a] + (d.max[a] + 1) * cell[a]),
    };
  }

  dispose() {
    this.texture.dispose();
    this.colourTexture.dispose();
    this.glassTexture?.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/**
 * Sends cells `min`..`max` (inclusive) of a byte 3D texture already on the
 * GPU, and makes its mipmaps again if it has them. False, sending nothing, if
 * it isn't there yet or a whole upload is already due: set needsUpdate then.
 */
function uploadBox(renderer: WebGLRenderer, t: Data3DTexture, min: readonly number[], max: readonly number[]): boolean {
  const props = renderer.properties.get(t) as { __webglTexture?: WebGLTexture; __version?: number };
  if (!props.__webglTexture || props.__version !== t.version) return false;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const { width, height } = t.image;
  const channels = t.format === RGBAFormat ? 4 : 1;
  renderer.state.bindTexture(gl.TEXTURE_3D, props.__webglTexture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH, width);
  gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, height);
  gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, min[0]);
  gl.pixelStorei(gl.UNPACK_SKIP_ROWS, min[1]);
  gl.pixelStorei(gl.UNPACK_SKIP_IMAGES, min[2]);
  gl.texSubImage3D(
    gl.TEXTURE_3D,
    0,
    min[0],
    min[1],
    min[2],
    max[0] - min[0] + 1,
    max[1] - min[1] + 1,
    max[2] - min[2] + 1,
    channels === 4 ? gl.RGBA : gl.RED,
    gl.UNSIGNED_BYTE,
    t.image.data as Uint8Array,
  );
  for (const p of [gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_IMAGES])
    gl.pixelStorei(p, 0);
  if (t.generateMipmaps) gl.generateMipmap(gl.TEXTURE_3D);
  return true;
}

const VERTEX = /* glsl */ `
out vec3 vLocal;
void main() {
  vLocal = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Walks the ray through the cells (Amanatides & Woo), from where it enters the
// volume (or the eye, if inside) to where it leaves, and stops at the first
// cell over half full. Depth is written at the cube's face, so overlays sit right.
const FRAGMENT = /* glsl */ `
precision highp float;
precision highp sampler3D;
${GBUFFER_GLSL}
layout(location = 0) out highp vec4 fragColour;
uniform mat4 projectionMatrix;
uniform mat4 modelViewMatrix;
uniform sampler3D tVolume;
uniform vec3 uDims;
uniform vec3 uEye;
uniform vec3 uOrthoDir;
uniform float uOrtho;
in vec3 vLocal;

void main() {
  gInfo = vec4(0.0, 0.0, 0.0, 1.0);
  gAlbedo = vec4(0.0, 0.0, 0.0, 1.0);
  gEnvSpec = vec4(0.0, 0.0, 0.0, 1.0);
  vec3 dir = uOrtho > 0.5 ? normalize(uOrthoDir) : normalize(vLocal - uEye);
  vec3 eye = uOrtho > 0.5 ? vLocal - dir * 4.0 : uEye;
  // Where the ray enters the unit cube (or the eye, inside it); vLocal is where it leaves.
  vec3 inv = 1.0 / dir;
  vec3 t0 = (vec3(0.0) - eye) * inv;
  vec3 t1 = (vec3(1.0) - eye) * inv;
  float tIn = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), max(min(t0.z, t1.z), 0.0));
  vec3 p = (eye + dir * tIn) * uDims;  // in cells
  vec3 d = dir * uDims;
  ivec3 cell = ivec3(clamp(floor(p), vec3(0.0), uDims - 1.0));
  ivec3 step = ivec3(sign(d));
  vec3 delta = abs(1.0 / d);
  vec3 next = (vec3(cell) + max(vec3(step), 0.0) - p) / d;
  next = max(next, 0.0);
  int axis = -1;
  ivec3 dims = ivec3(uDims);
  int steps = dims.x + dims.y + dims.z;
  for (int i = 0; i < 4096; i++) {
    if (i >= steps) break;
    if (any(lessThan(cell, ivec3(0))) || any(greaterThanEqual(cell, dims))) break;
    float f = texelFetch(tVolume, cell, 0).r;
    if (f > 0.5) {
      vec3 n = vec3(0.0);
      if (axis >= 0) n[axis] = -float(step[axis]);
      else n = -dir;
      // Model space is LDraw's: -y is up. Light from above and the front left.
      vec3 light = normalize(vec3(-0.4, -1.0, 0.6));
      float shade = 0.35 + 0.65 * max(dot(n, light), 0.0);
      // Cells partly full (studs, edges of parts off the grid) in blue, full ones in sand.
      vec3 colour = mix(vec3(0.35, 0.55, 0.95), vec3(0.95, 0.8, 0.55), smoothstep(0.5, 1.0, f));
      fragColour = vec4(colour * shade, 1.0);
      // Depth at the cell face the ray came in through.
      float t = axis >= 0 ? (next[axis] - delta[axis]) : 0.0;
      vec3 hit = (p + d * max(t, 0.0)) / uDims;
      vec4 clip = projectionMatrix * modelViewMatrix * vec4(hit, 1.0);
      gl_FragDepth = clamp(0.5 * clip.z / clip.w + 0.5, 0.0, 1.0);
      return;
    }
    if (next.x < next.y && next.x < next.z) { cell.x += step.x; next.x += delta.x; axis = 0; }
    else if (next.y < next.z) { cell.y += step.y; next.y += delta.y; axis = 1; }
    else { cell.z += step.z; next.z += delta.z; axis = 2; }
  }
  discard;
}`;
