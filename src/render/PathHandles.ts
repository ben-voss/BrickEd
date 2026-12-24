// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import {
  BufferGeometry,
  Group,
  Line,
  LineBasicMaterial,
  type Matrix4,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  Vector3,
  type OrthographicCamera,
  type PerspectiveCamera,
} from "three";

/** A handle's radius on screen, in CSS pixels. */
const RADIUS_PX = 6;
/** How near (CSS pixels) a press must be to a handle to take it. */
export const HANDLE_REACH_PX = 10;
const COLOUR = 0xffffff;
const SELECTED = 0xffb224;
const OUTLINE = 0x1f2933;
/** The curve, and everything when the part is too short for its path. */
const CURVE = 0xffb224;
const WARN = 0xe5484d;

/**
 * The points of a flexible part's path, drawn over the model (in the
 * Viewer's overlay, LDraw space) as dots of the same size on screen in every
 * view, with the curve through them as a thin line: click one to edit it
 * with the gizmo, or drag it. The one being edited is highlighted. When the
 * part is too short for its path, the curve and dots are red.
 */
/** The handles' group's render order: above the transform gizmo's (TransformGizmo: 1000). */
export const HANDLES_ORDER = 1001;

export class PathHandles {
  readonly root = new Group();
  private points: Vector3[] = [];
  private selected: number | null = null;
  private curve: Vector3[] = [];
  private warn = false;
  private readonly dots: { dot: Mesh; ring: Mesh }[] = [];
  private readonly geometry = new SphereGeometry(1, 16, 12);
  private readonly fill = new MeshBasicMaterial({
    color: COLOUR,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    toneMapped: false,
  });
  private readonly fillSelected = new MeshBasicMaterial({
    color: SELECTED,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    toneMapped: false,
  });
  private readonly outline = new MeshBasicMaterial({
    color: OUTLINE,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    toneMapped: false,
  });
  private readonly line = new Line(
    new BufferGeometry(),
    new LineBasicMaterial({ color: CURVE, depthTest: false, depthWrite: false, transparent: true, opacity: 0.8, toneMapped: false }),
  );

  constructor() {
    this.root.visible = false;
    // Over the transform gizmo (its group's 1000): three sorts by the nearest group's order first, then each object's.
    this.root.renderOrder = HANDLES_ORDER;
    this.line.renderOrder = 998;
    this.root.add(this.line);
  }

  /**
   * Shows handles at `points` (LDraw model space), `selected` highlighted,
   * and the polyline `curve`, red with `warn`; or none (null). True if what
   * is drawn changed.
   */
  set(points: readonly Vector3[] | null, selected: number | null, curve: readonly Vector3[] = [], warn = false): boolean {
    const next = points ?? [];
    const line = points ? curve : [];
    const same =
      next.length === this.points.length &&
      next.every((p, i) => p.equals(this.points[i])) &&
      selected === this.selected &&
      warn === this.warn &&
      line.length === this.curve.length &&
      line.every((p, i) => p.equals(this.curve[i]));
    if (same) return false;
    this.points = next.map((p) => p.clone());
    this.curve = line.map((p) => p.clone());
    this.selected = selected;
    this.warn = warn;
    (this.line.material as LineBasicMaterial).color.setHex(warn ? WARN : CURVE);
    this.fill.color.setHex(warn ? WARN : COLOUR);
    this.root.visible = next.length > 0;
    while (this.dots.length < next.length) {
      const ring = new Mesh(this.geometry, this.outline);
      const dot = new Mesh(this.geometry, this.fill);
      // Over the line, the dot over its ring (all over the gizmo, as they are picked before it: see Viewer).
      ring.renderOrder = 1001;
      dot.renderOrder = 1001.5;
      this.root.add(ring, dot);
      this.dots.push({ dot, ring });
    }
    this.dots.forEach(({ dot, ring }, i) => {
      const on = i < next.length;
      dot.visible = ring.visible = on;
      if (!on) return;
      dot.position.copy(next[i]);
      ring.position.copy(next[i]);
      dot.material = i === selected ? this.fillSelected : this.fill;
    });
    this.line.geometry.dispose();
    this.line.geometry = new BufferGeometry().setFromPoints(this.curve.length ? this.curve : this.points);
    return true;
  }

  get shown(): readonly Vector3[] {
    return this.points;
  }

  /** The handle highlighted (a path point being edited: the gizmo is on it), or null. */
  get highlighted(): number | null {
    return this.selected;
  }

  /** Sizes the dots to RADIUS_PX on screen for a camera and a view `heightPx` CSS pixels tall. */
  fitTo(camera: PerspectiveCamera | OrthographicCamera, heightPx: number, toWorld: Matrix4) {
    if (this.points.length === 0 || heightPx <= 0) return;
    this.points.forEach((p, i) => {
      let worldPerPx: number;
      if ((camera as OrthographicCamera).isOrthographicCamera) {
        const o = camera as OrthographicCamera;
        worldPerPx = (o.top - o.bottom) / o.zoom / heightPx;
      } else {
        const c = camera as PerspectiveCamera;
        const at = p.clone().applyMatrix4(toWorld);
        worldPerPx = (2 * at.distanceTo(c.position) * Math.tan((c.fov * Math.PI) / 360)) / heightPx;
      }
      const { dot, ring } = this.dots[i];
      dot.scale.setScalar(RADIUS_PX * worldPerPx);
      ring.scale.setScalar((RADIUS_PX + 1.5) * worldPerPx);
    });
  }

  dispose() {
    this.geometry.dispose();
    this.fill.dispose();
    this.fillSelected.dispose();
    this.outline.dispose();
    this.line.geometry.dispose();
    (this.line.material as LineBasicMaterial).dispose();
  }
}
