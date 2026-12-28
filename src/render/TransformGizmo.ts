// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import {
  ConeGeometry,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  type Object3D,
  MeshBasicMaterial,
  Quaternion,
  Raycaster,
  TorusGeometry,
  Vector3,
  type OrthographicCamera,
  type PerspectiveCamera,
} from "three";

/** A handle of the gizmo: an arrow to move along an axis, or a ring to turn about it. Axis 0, 1, 2 is the frame's x, y, z. */
export interface GizmoHandle {
  kind: "move" | "rotate";
  axis: 0 | 1 | 2;
}

/**
 * Where the gizmo sits, in LDraw model space: its centre, and the frame its
 * axes follow (the first nine numbers of an LDraw matrix, row major: the
 * frame's x axis is the first column). The frame may mirror, scale or skew
 * (a submodel's placement): the gizmo's arrows point along its axes, kept
 * square to each other and the same length.
 */
export interface GizmoPlacement {
  origin: Vector3;
  basis: readonly number[];
}

/** Ring radius on screen, in CSS pixels. The arrows reach a little further. */
const RADIUS_PX = 64;
const ARROW_LENGTH = 1.45;
const COLOURS = [0xe5484d, 0x30a46c, 0x3e7bfa];
const HOVER = 0xffb224;
/**
 * An arrow seen within about 14° of end on, or a ring within about 7° of
 * edge on, is hidden and can't be grabbed: dragging it would jump about.
 */
const END_ON = 0.97;
const EDGE_ON = 0.12;

/**
 * Move arrows and rotation rings drawn over the selection. It lives in the
 * Viewer's overlay (LDraw space), is drawn on top of the model, and keeps the
 * same size on screen in every view (see `fitTo`). The Viewer turns pointer
 * drags on it into values with `dragValue`; what they do is up to the Editor.
 *
 * Each arrow points the way that reads naturally (x right, y up, z towards
 * the front: LDraw's +X, -Y and -Z), but its value is along the frame's own
 * +x, +y or +z.
 */
export class TransformGizmo {
  readonly root = new Group();
  private placement: GizmoPlacement | null = null;
  private readonly visibleParts: { handle: GizmoHandle; material: MeshBasicMaterial }[] = [];
  private readonly pickMeshes: Mesh[] = [];
  /** Each handle's drawn and pick meshes, by "move0", "rotate2"... */
  private readonly handleObjects = new Map<string, Object3D[]>();
  /** Handles hidden for the view last fitted to (seen end on or edge on). */
  private readonly offHandles = new Set<string>();
  private hovered: GizmoHandle | null = null;
  private active: GizmoHandle | null = null;

  constructor() {
    this.root.visible = false;
    this.root.renderOrder = 1000;
    const hidden = new MeshBasicMaterial({ visible: false });
    for (const axis of [0, 1, 2] as const) {
      // Built along +Y, then turned onto the axis (the drawn direction: +X, -Y, -Z in LDraw).
      const turn = new Quaternion().setFromUnitVectors(
        new Vector3(0, 1, 0),
        [new Vector3(1, 0, 0), new Vector3(0, -1, 0), new Vector3(0, 0, -1)][axis],
      );

      const move: GizmoHandle = { kind: "move", axis };
      const arrow = new Group();
      const mat = this.material(axis);
      // The shaft runs from just outside the centre to the tip's base; the tip ends at ARROW_LENGTH.
      const shaft = new Mesh(new CylinderGeometry(0.022, 0.022, ARROW_LENGTH - 0.45, 8), mat);
      shaft.position.y = (0.25 + ARROW_LENGTH - 0.2) / 2;
      const tip = new Mesh(new ConeGeometry(0.075, 0.26, 16), mat);
      tip.position.y = ARROW_LENGTH - 0.13;
      const pick = new Mesh(new CylinderGeometry(0.12, 0.12, ARROW_LENGTH - 0.2, 6), hidden);
      pick.position.y = 0.2 + (ARROW_LENGTH - 0.2) / 2;
      pick.userData.handle = move;
      arrow.add(shaft, tip, pick);
      arrow.quaternion.copy(turn);
      this.root.add(arrow);
      this.visibleParts.push({ handle: move, material: mat });
      this.pickMeshes.push(pick);
      this.handleObjects.set(`move${axis}`, [arrow]);

      // A torus lies in its XY plane (normal +Z): turn its normal onto the axis.
      const rotate: GizmoHandle = { kind: "rotate", axis };
      const ringTurn = new Quaternion().setFromUnitVectors(
        new Vector3(0, 0, 1),
        [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)][axis],
      );
      const ringMat = this.material(axis);
      const ring = new Mesh(new TorusGeometry(1, 0.018, 6, 96), ringMat);
      const ringPick = new Mesh(new TorusGeometry(1, 0.09, 6, 48), hidden);
      ringPick.userData.handle = rotate;
      ring.quaternion.copy(ringTurn);
      ringPick.quaternion.copy(ringTurn);
      this.root.add(ring, ringPick);
      this.visibleParts.push({ handle: rotate, material: ringMat });
      this.pickMeshes.push(ringPick);
      this.handleObjects.set(`rotate${axis}`, [ring, ringPick]);
    }
    for (const o of this.root.children) o.traverse((c) => (c.renderOrder = 1000));
  }

  private material(axis: number) {
    return new MeshBasicMaterial({
      color: COLOURS[axis],
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: 0.95,
      toneMapped: false,
    });
  }

  /** Shows the gizmo at a placement, or hides it (null). */
  set(p: GizmoPlacement | null) {
    this.placement = p;
    this.root.visible = p !== null;
    if (!p) return;
    this.root.position.copy(p.origin);
    // A rotation from the frame's axes: x as it is, y made square to it, z square to both
    // (on the side the frame's z is, so a mirrored frame draws with its x arrow turned round: see fitTo).
    const x = this.axis(0);
    const y = this.axis(1);
    y.sub(x.clone().multiplyScalar(y.dot(x))).normalize();
    const z = new Vector3().crossVectors(x, y);
    this.hand = z.dot(this.axis(2)) < 0 ? -1 : 1;
    // Mirrored: the rotation's x is the frame's x turned round, and the root's scale turns it back.
    if (this.hand < 0) x.negate();
    z.crossVectors(x, y);
    this.root.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
    this.root.scale.x = this.hand * Math.abs(this.root.scale.x);
  }

  /** -1 when the frame mirrors: the root is scaled by -1 along its x. */
  private hand: 1 | -1 = 1;

  get shown(): GizmoPlacement | null {
    return this.placement;
  }

  /** The frame's axis `i` in LDraw model space. */
  axis(i: number): Vector3 {
    const b = this.placement!.basis;
    return new Vector3(b[i], b[3 + i], b[6 + i]).normalize();
  }

  /**
   * Scales it to RADIUS_PX on screen for a camera and a view `heightPx` CSS
   * pixels tall. `toWorld` maps LDraw model space to world space (the
   * overlay's transform).
   */
  fitTo(camera: PerspectiveCamera | OrthographicCamera, heightPx: number, toWorld: Matrix4) {
    if (!this.placement || heightPx <= 0) return;
    this.hideEdgeOn(camera, toWorld);
    let worldPerPx: number;
    if ((camera as OrthographicCamera).isOrthographicCamera) {
      const o = camera as OrthographicCamera;
      worldPerPx = (o.top - o.bottom) / o.zoom / heightPx;
    } else {
      const p = camera as PerspectiveCamera;
      const at = this.placement.origin.clone().applyMatrix4(toWorld);
      worldPerPx = (2 * at.distanceTo(p.position) * Math.tan((p.fov * Math.PI) / 360)) / heightPx;
    }
    this.root.scale.set(this.hand * RADIUS_PX * worldPerPx, RADIUS_PX * worldPerPx, RADIUS_PX * worldPerPx);
  }

  /** Hides the arrows this camera sees end on and the rings it sees edge on. */
  private hideEdgeOn(camera: PerspectiveCamera | OrthographicCamera, toWorld: Matrix4) {
    const at = this.placement!.origin.clone().applyMatrix4(toWorld);
    const view = (camera as OrthographicCamera).isOrthographicCamera
      ? camera.getWorldDirection(new Vector3())
      : at.sub(camera.position).normalize();
    // To LDraw model space.
    view.transformDirection(toWorld.clone().invert());
    this.offHandles.clear();
    for (const axis of [0, 1, 2] as const) {
      const d = Math.abs(this.axis(axis).dot(view));
      if (d > END_ON) this.offHandles.add(`move${axis}`);
      if (d < EDGE_ON) this.offHandles.add(`rotate${axis}`);
    }
    for (const [key, objects] of this.handleObjects) for (const o of objects) o.visible = !this.offHandles.has(key);
  }

  /** The handle under a ray (after `fitTo` for that view), if any. */
  hit(ray: Raycaster): GizmoHandle | null {
    if (!this.placement) return null;
    this.root.updateWorldMatrix(true, true);
    // (The raycaster doesn't skip hidden objects.)
    const shown = this.pickMeshes.filter((m) => {
      const h = m.userData.handle as GizmoHandle;
      return !this.offHandles.has(`${h.kind}${h.axis}`);
    });
    const hits = ray.intersectObjects(shown, false);
    // Prefer an arrow over a ring where they cross.
    const best = hits.find((h) => (h.object.userData.handle as GizmoHandle).kind === "move") ?? hits[0];
    return best ? (best.object.userData.handle as GizmoHandle) : null;
  }

  /** Highlights a handle (hovered, or being dragged). True if what is drawn changed. */
  highlight(hovered: GizmoHandle | null, active: GizmoHandle | null = this.active): boolean {
    const same = (a: GizmoHandle | null, b: GizmoHandle | null) => a?.kind === b?.kind && a?.axis === b?.axis;
    if (same(hovered, this.hovered) && same(active, this.active)) return false;
    this.hovered = hovered;
    this.active = active;
    const lit = active ?? hovered;
    for (const p of this.visibleParts) {
      const on = same(p.handle, lit);
      p.material.color.setHex(on ? HOVER : COLOURS[p.handle.axis]);
      // While dragging, the other handles fade.
      p.material.opacity = active && !on ? 0.25 : 0.95;
    }
    return true;
  }

  dispose() {
    this.root.traverse((o) => {
      if (o instanceof Mesh) {
        o.geometry.dispose();
        (o.material as MeshBasicMaterial).dispose();
      }
    });
  }
}

/**
 * The value of a drag on a handle, from rays in LDraw model space: the
 * distance moved along the axis (LDraw units), or the angle turned about it
 * (degrees, right-handed about the axis), since `start`. Null where the ray
 * can't say (looking straight along an arrow, or edge-on at a ring).
 */
export class GizmoDrag {
  private readonly startValue: number | null;
  private turned = 0;
  private lastVector: Vector3 | null = null;

  constructor(
    readonly handle: GizmoHandle,
    private readonly origin: Vector3,
    private readonly axis: Vector3,
    start: { origin: Vector3; direction: Vector3 },
  ) {
    if (handle.kind === "move") this.startValue = this.along(start);
    else {
      this.lastVector = this.inPlane(start);
      this.startValue = this.lastVector ? 0 : null;
    }
  }

  get valid() {
    return this.startValue !== null;
  }

  /** Where the ray passes closest to the axis line, as a distance along it from the origin. */
  private along(ray: { origin: Vector3; direction: Vector3 }): number | null {
    const d = ray.direction.clone().normalize();
    const b = this.axis.dot(d);
    const denom = 1 - b * b;
    if (denom < 1e-3) return null; // looking along the axis
    const w0 = this.origin.clone().sub(ray.origin);
    return (b * d.dot(w0) - this.axis.dot(w0)) / denom;
  }

  /** Where the ray meets the ring's plane, from the origin. */
  private inPlane(ray: { origin: Vector3; direction: Vector3 }): Vector3 | null {
    const d = ray.direction.clone().normalize();
    const den = d.dot(this.axis);
    if (Math.abs(den) < 0.02) return null; // edge-on
    const t = this.origin.clone().sub(ray.origin).dot(this.axis) / den;
    if (t <= 0) return null;
    return ray.origin.clone().addScaledVector(d, t).sub(this.origin);
  }

  value(ray: { origin: Vector3; direction: Vector3 }): number | null {
    if (this.startValue === null) return null;
    if (this.handle.kind === "move") {
      const s = this.along(ray);
      return s === null ? null : s - this.startValue;
    }
    const v = this.inPlane(ray);
    if (!v || v.lengthSq() < 1e-9 || !this.lastVector) return null;
    // Add up small steps, so turning past half a turn keeps counting.
    const cross = new Vector3().crossVectors(this.lastVector, v);
    this.turned += Math.atan2(cross.dot(this.axis), this.lastVector.dot(v));
    this.lastVector = v;
    return (this.turned * 180) / Math.PI;
  }
}
