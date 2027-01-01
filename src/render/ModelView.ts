// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { Matrix4, OrthographicCamera, PerspectiveCamera, Quaternion, Vector3 } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { AxisIndicator } from "./AxisIndicator";
import { ScreenSpaceReflections } from "./ScreenSpaceReflections";

/**
 * Where a view looks from when it is framed: the standard three-quarter view,
 * or straight down, from the right side, or from the front. Every view is a
 * full 3D view that you can turn; this is only where it starts (and goes back
 * to when the model is framed).
 */
export type ViewStart = "default" | "top" | "side" | "front";

/** Directions from the model to the camera, in three.js world space (+Y up). */
export const START_DIRECTIONS: Record<ViewStart, Vector3> = {
  default: new Vector3(0.9, 0.65, 1.1).normalize(),
  // A hair towards the front: straight down is the orbit's pole, and this keeps the front at the bottom of the screen.
  top: new Vector3(0, 1, 0.01).normalize(),
  side: new Vector3(1, 0, 0),
  front: new Vector3(0, 0, 1),
};

/**
 * Most frames drawn after a change: while something averaged over frames
 * settles (ambient occlusion in the editor style reaches its final 1/32
 * running average after about 28 frames). Otherwise the Viewer stops after one.
 */
const SETTLE_FRAMES = 60;
/** The perspective camera's vertical field of view, in degrees. */
const FOV = 40;
const TURN_MS = 300;
/** A drag the height of the view turns the model all the way round (as OrbitControls does). */
const SPIN_PER_HEIGHT = 2 * Math.PI;
const WORLD_UP = new Vector3(0, 1, 0);

/**
 * One 3D view of the Viewer's scene: its own camera, orbit controls,
 * screen-space pipeline (reflections, AO, depth of field, bloom), and the 2D
 * canvas the shared renderer's picture is copied into. See Viewer for how
 * views are drawn.
 */
export class ModelView {
  /** The element to put in the page: the canvas plus the axis indicator. */
  readonly host: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  /** The view's two cameras; `camera` is the one in use (see setOrthographic). */
  readonly perspectiveCamera = new PerspectiveCamera(FOV, 1, 1, 100000);
  readonly orthographicCamera = new OrthographicCamera(-1, 1, 1, -1, 1, 100000);
  readonly controls: OrbitControls;
  readonly ssr = new ScreenSpaceReflections();
  /** The pipeline for frames drawn smaller while the view moves (see lowPipeline), made when first needed. */
  private ssrLow: ScreenSpaceReflections | null = null;
  private lowSize = { width: 0, height: 0 };
  readonly indicator = new AxisIndicator();
  /** Size in CSS pixels, and of the drawing buffer. */
  width = 0;
  height = 0;
  pixelWidth = 0;
  pixelHeight = 0;
  /** Frames still to draw (a view draws only when something changed). */
  pending = SETTLE_FRAMES;
  /** The Viewer's change count when this view last caught up. */
  seen = -1;
  /** Whether it has been framed on the model yet. */
  framed = false;
  /** When it last drew for a change (performance.now()), and whether that picture was drawn smaller, for moving. */
  lastChange = -Infinity;
  lowShown = false;
  private changed = false;
  private turn: { from: Quaternion; to: Quaternion; distance: number; start: number } | null = null;
  /** Turning still to do (radians, about the screen's vertical and horizontal): done in the next frame. */
  private readonly spin = { x: 0, y: 0 };
  private dragging: { id: number; x: number; y: number } | null = null;
  private readonly resizer: ResizeObserver;
  private ortho = false;

  constructor(
    readonly id: string,
    public start: ViewStart,
    private readonly onResize: (view: ModelView) => void,
  ) {
    this.host = document.createElement("div");
    this.host.className = "viewport-host";
    this.host.dataset.view = id;
    Object.assign(this.host.style, { position: "relative", width: "100%", height: "100%", overflow: "hidden" });
    this.canvas = document.createElement("canvas");
    Object.assign(this.canvas.style, { display: "block", width: "100%", height: "100%", touchAction: "none" });
    this.context = this.canvas.getContext("2d", { alpha: false })!;
    this.host.append(this.canvas, this.indicator.element);

    this.perspectiveCamera.position.copy(START_DIRECTIONS[start]).multiplyScalar(400);
    this.controls = new OrbitControls(this.perspectiveCamera, this.canvas);
    // No damping: each frame shows the camera where the pointer has put it, and it stops when the
    // pointer does. (Damping eases out by a share a frame: the slower the frames, the longer it glides.)
    this.controls.enableDamping = false;
    // The wheel zooms toward the pointer, not the middle of the view: what is under it stays there (and the orbit centre moves with it).
    this.controls.zoomToCursor = true;
    this.controls.addEventListener("start", () => (this.turn = null));
    this.controls.addEventListener("change", () => this.wake());
    // Turning goes over the top (OrbitControls keeps +Y up, and stops at the poles): see onSpinStart.
    this.controls.enableRotate = false;
    this.canvas.addEventListener("pointerdown", this.onSpinStart);

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(this.host);
  }

  /** The camera in use. */
  get camera(): PerspectiveCamera | OrthographicCamera {
    return this.ortho ? this.orthographicCamera : this.perspectiveCamera;
  }

  /** Whether the view is orthographic (no perspective: sizes don't shrink with distance). */
  get orthographic(): boolean {
    return this.ortho;
  }

  /**
   * Switches between perspective and orthographic, keeping what's in view:
   * the orthographic view shows as much as the perspective one does at the
   * orbit centre, and going back puts the perspective camera at the distance
   * that shows as much as the orthographic one did.
   */
  setOrthographic(on: boolean) {
    if (on === this.ortho) return;
    const p = this.perspectiveCamera;
    const o = this.orthographicCamera;
    const target = this.controls.target;
    const tan = Math.tan((FOV * Math.PI) / 360);
    if (on) {
      const half = Math.max(p.position.distanceTo(target) * tan, 1e-3);
      o.position.copy(p.position);
      o.quaternion.copy(p.quaternion);
      o.up.copy(p.up);
      Object.assign(o, { top: half, bottom: -half, zoom: 1, near: 1, far: p.far });
      this.ortho = true;
      this.fitAspect();
    } else {
      const dir = o.position.clone().sub(target).normalize();
      const distance = o.top / o.zoom / tan;
      p.position.copy(target).addScaledVector(dir, distance);
      p.quaternion.copy(o.quaternion);
      p.up.copy(o.up);
      p.near = Math.max(distance / 200, 0.5);
      p.far = Math.max(p.far, distance * 20);
      p.updateProjectionMatrix();
      this.ortho = false;
    }
    this.controls.object = this.camera;
    this.controls.update();
    this.wake();
  }

  /** Draw again for a while (the camera or the scene changed). */
  wake() {
    this.pending = SETTLE_FRAMES;
    this.changed = true;
  }

  /** Draw again for a while, though nothing changed (to sharpen, or settle). */
  settle() {
    this.pending = SETTLE_FRAMES;
  }

  /** Whether it was woken since last asked. */
  takeChange(): boolean {
    const changed = this.changed;
    this.changed = false;
    return changed;
  }

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.fitAspect();
    this.onResize(this);
    this.wake();
  }

  /** Matches both cameras to the view's shape. */
  private fitAspect() {
    const aspect = this.width / Math.max(this.height, 1);
    this.perspectiveCamera.aspect = aspect;
    this.perspectiveCamera.updateProjectionMatrix();
    const o = this.orthographicCamera;
    o.left = -o.top * aspect;
    o.right = o.top * aspect;
    o.updateProjectionMatrix();
  }

  /**
   * Frames the orthographic camera: half the height it shows (at zoom 1).
   * The width follows from the view's shape.
   */
  setOrthographicHeight(half: number) {
    const o = this.orthographicCamera;
    o.top = half;
    o.bottom = -half;
    o.zoom = 1;
    this.fitAspect();
  }

  /** Sizes the canvas and pipeline for a device pixel ratio (called by the Viewer). True if the size changed (which clears the canvas). */
  setPixelSize(pixelWidth: number, pixelHeight: number): boolean {
    if (pixelWidth === this.pixelWidth && pixelHeight === this.pixelHeight) return false;
    this.pixelWidth = pixelWidth;
    this.pixelHeight = pixelHeight;
    this.canvas.width = Math.max(pixelWidth, 1);
    this.canvas.height = Math.max(pixelHeight, 1);
    this.ssr.setSize(Math.max(pixelWidth, 1), Math.max(pixelHeight, 1));
    return true;
  }

  /** Clears both pipelines' reflection history (the picture changed under them). */
  resetHistory() {
    this.ssr.resetHistory();
    this.ssrLow?.resetHistory();
  }

  /** The pipeline for a picture `width` x `height` drawn while the view moves: its own, so neither is resized back and forth. */
  lowPipeline(width: number, height: number): ScreenSpaceReflections {
    const ssr = (this.ssrLow ??= new ScreenSpaceReflections());
    if (width !== this.lowSize.width || height !== this.lowSize.height) {
      this.lowSize = { width, height };
      ssr.setSize(width, height);
    }
    return ssr;
  }

  /**
   * A plain left drag (no modifier: those pan) turns the view about the orbit
   * centre: across, about the world's vertical (see applySpin); up and down,
   * about the screen's horizontal, with no stop at the top or bottom. The
   * camera's up turns with it, so the model can go over the top and upside
   * down, but never leans sideways. Other drags turn the controls off first
   * (the gizmo, box select): those don't turn.
   */
  private readonly onSpinStart = (e: PointerEvent) => {
    if (!this.controls.enabled || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (this.dragging) {
      // A second finger: pinching and panning are the controls'.
      this.endSpin();
      return;
    }
    this.turn = null;
    this.dragging = { id: e.pointerId, x: e.clientX, y: e.clientY };
    window.addEventListener("pointermove", this.onSpin);
    window.addEventListener("pointerup", this.onSpinEnd);
    window.addEventListener("pointercancel", this.onSpinEnd);
  };

  private readonly onSpin = (e: PointerEvent) => {
    const d = this.dragging;
    if (!d || e.pointerId !== d.id) return;
    if (!this.controls.enabled) return this.endSpin();
    const h = Math.max(this.canvas.clientHeight, 1);
    this.spin.x += (SPIN_PER_HEIGHT * (e.clientX - d.x)) / h;
    this.spin.y += (SPIN_PER_HEIGHT * (e.clientY - d.y)) / h;
    d.x = e.clientX;
    d.y = e.clientY;
    this.wake();
  };

  private readonly onSpinEnd = (e: PointerEvent) => {
    if (this.dragging && e.pointerId === this.dragging.id) this.endSpin();
  };

  private endSpin() {
    this.dragging = null;
    window.removeEventListener("pointermove", this.onSpin);
    window.removeEventListener("pointerup", this.onSpinEnd);
    window.removeEventListener("pointercancel", this.onSpinEnd);
  }

  /** Turns the camera about the orbit centre by the spin since the last frame. True if it turned. */
  private applySpin(): boolean {
    const ax = this.spin.x;
    const ay = this.spin.y;
    this.spin.x = this.spin.y = 0;
    if (ax === 0 && ay === 0) return false;
    const cam = this.camera;
    // Across: about the world's vertical, upwards while the view is the right way up and downwards once
    // it's over the top (so the model still follows the pointer). Up and down: about the screen's
    // horizontal, which stays level. The camera turns the other way to the model.
    const upright = new Vector3(0, 1, 0).applyQuaternion(cam.quaternion).y >= 0;
    const vertical = new Vector3(0, upright ? 1 : -1, 0);
    const right = new Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const q = new Quaternion().setFromAxisAngle(vertical, -ax).multiply(new Quaternion().setFromAxisAngle(right, -ay));
    const target = this.controls.target;
    cam.position.sub(target).applyQuaternion(q).add(target);
    cam.quaternion.premultiply(q).normalize();
    cam.up.copy(WORLD_UP).applyQuaternion(cam.quaternion);
    return true;
  }

  /** The direction from the orbit centre to the camera. */
  direction(): Vector3 {
    return this.camera.position.clone().sub(this.controls.target).normalize();
  }

  /**
   * Turns smoothly to look at the orbit centre from `from` (a direction in
   * world space), keeping the distance, and the right way up (+Y up, or `up`).
   */
  turnTo(from: Vector3, up: Vector3 = WORLD_UP) {
    const b = from.clone().normalize();
    // Straight up or down: lean a hair towards the front, as the top view does, so the front is at the bottom.
    if (up === WORLD_UP && Math.abs(b.y) > 0.9999) b.set(0, Math.sign(b.y), 0.01).normalize();
    const to = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(b, new Vector3(), up));
    const distance = this.camera.position.distanceTo(this.controls.target);
    this.spin.x = this.spin.y = 0;
    this.turn = { from: this.camera.quaternion.clone(), to, distance, start: performance.now() };
    this.wake();
  }

  /** Advances a turn in progress, and the spin. True if the camera moved. */
  update(now: number): boolean {
    if (this.turn) {
      const t = Math.min((now - this.turn.start) / TURN_MS, 1);
      const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const cam = this.camera;
      cam.quaternion.slerpQuaternions(this.turn.from, this.turn.to, eased);
      cam.up.copy(WORLD_UP).applyQuaternion(cam.quaternion);
      cam.position.set(0, 0, this.turn.distance).applyQuaternion(cam.quaternion).add(this.controls.target);
      if (t >= 1) this.turn = null;
      this.controls.update();
      this.wake();
      return true;
    }
    const spun = this.applySpin();
    if (spun) this.wake();
    return this.controls.update() || spun;
  }

  dispose() {
    this.endSpin();
    this.canvas.removeEventListener("pointerdown", this.onSpinStart);
    this.resizer.disconnect();
    this.controls.dispose();
    this.ssr.dispose();
    this.ssrLow?.dispose();
    this.host.remove();
  }
}
