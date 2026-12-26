// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import {
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  OrthographicCamera,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  Vector3,
  type WebGLRenderer,
} from "three";
import { finishOf } from "@core/ldraw/colors";
import type { ColorDef } from "@core/types";
import { EDITOR_LOOK, EDITOR_SUN, StudioEnvironment } from "../StudioEnvironment";
import type { PartModel } from "./PartModels";
import { withTexmaps } from "../texmaps";

/**
 * One part on its own, lit and drawn in the editor style (the viewport's
 * lighting, environment, tone mapping and finishes), with edge lines and the
 * conditional lines that are on the outline from the current view.
 * Each renderer that shows parts has its own stage.
 */

/** The viewport's default view direction (Viewer.frameModel), in three.js space (+Y up). */
export const PART_VIEW_DIR = new Vector3(0.9, 0.65, 1.1).normalize();

type Rgba = [number, number, number, number];

export class PartStage {
  readonly scene = new Scene();
  /** LDraw is -Y up: flipped 180° about X, as the viewport does. */
  private readonly root = new Group();
  private readonly opaque: MeshStandardMaterial;
  private readonly glass: MeshStandardMaterial;
  private readonly lineMaterial = new LineBasicMaterial({ vertexColors: true, transparent: true });
  private model: PartModel | null = null;
  private mesh: Mesh | null = null;
  private lines: LineSegments | null = null;
  /** Resolved colours of each conditional line's two vertices. */
  private condColours = new Float32Array(0);
  /** The camera the conditional lines were last chosen for. */
  private readonly linesFor = new Matrix4();

  constructor(renderer: WebGLRenderer) {
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = NeutralToneMapping;
    const environment = () => {
      const pmrem = new PMREMGenerator(renderer);
      this.scene.environment?.dispose();
      this.scene.environment = pmrem.fromScene(new StudioEnvironment(EDITOR_LOOK), 0.02).texture;
      pmrem.dispose();
    };
    environment();
    // Drawn on the GPU: drawn again when a lost context comes back.
    renderer.domElement.addEventListener("webglcontextrestored", environment);
    this.scene.environmentIntensity = 0.75;
    const sun = new DirectionalLight(0xffffff, 1.6);
    sun.position.set(...EDITOR_SUN);
    this.scene.add(sun);

    this.root.rotation.x = Math.PI;
    this.root.updateMatrixWorld();
    this.scene.add(this.root);

    const common = { vertexColors: true, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
    this.opaque = withTexmaps(new MeshStandardMaterial({ ...common, roughness: 0.28 }));
    this.glass = withTexmaps(new MeshStandardMaterial({ ...common, roughness: 0.1, transparent: true, depthWrite: false }));
  }

  get current(): PartModel | null {
    return this.model;
  }

  /** Shows a part (or nothing) in a colour. */
  show(model: PartModel | null, colour: ColorDef | undefined) {
    this.clear();
    this.model = model;
    if (!model) return;

    const rgba: Rgba = colour ? [...colour.rgb, colour.alpha] : [0.6, 0.6, 0.6, 1];
    const edge: Rgba = colour ? [...colour.edge, 1] : [0.2, 0.2, 0.2, 1];
    const resolve = (src: Float32Array) => {
      const out = new Float32Array(src.length);
      for (let i = 0; i < src.length; i += 4) {
        const a = src[i + 3];
        if (a >= 0) out.set(src.subarray(i, i + 4), i);
        else out.set(a < -1.5 ? edge : rgba, i);
      }
      return out;
    };

    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(model.positions, 3));
    g.setAttribute("normal", new BufferAttribute(model.normals, 3));
    g.setAttribute("color", new BufferAttribute(resolve(model.colours), 4));
    if (model.texcoords) g.setAttribute("vtex", new BufferAttribute(model.texcoords, 3));
    g.setIndex(new BufferAttribute(model.indices, 1));
    g.addGroup(0, model.solid, rgba[3] < 1 ? 1 : 0);
    g.addGroup(model.solid, Infinity, 1);
    const [metalness, roughness] = colour ? finishOf(colour) : [0, 0.28];
    this.opaque.metalness = this.glass.metalness = metalness;
    this.opaque.roughness = roughness;
    this.mesh = new Mesh(g, [this.opaque, this.glass]);

    // Lines: edges first, then room for every conditional line; render() picks which of those show.
    const nEdge = model.linePositions.length / 3;
    const nCond = model.cond.positions.length / 3;
    const lpos = new Float32Array((nEdge + nCond) * 3);
    const lcol = new Float32Array((nEdge + nCond) * 4);
    lpos.set(model.linePositions);
    lcol.set(resolve(model.lineColours));
    this.condColours = resolve(model.cond.colours);
    const lg = new BufferGeometry();
    lg.setAttribute("position", new BufferAttribute(lpos, 3));
    lg.setAttribute("color", new BufferAttribute(lcol, 4));
    lg.setDrawRange(0, nEdge);
    this.lines = new LineSegments(lg, this.lineMaterial);
    this.lines.renderOrder = 1;
    this.lines.frustumCulled = false;
    this.linesFor.identity().elements[0] = NaN; // never matches: choose lines on the first render

    this.root.add(this.mesh, this.lines);
  }

  /** Centre of the part, in world space. */
  centre(): Vector3 {
    return this.model ? this.model.box.getCenter(new Vector3()).applyMatrix4(this.root.matrixWorld) : new Vector3();
  }

  /**
   * Points an orthographic camera at the part along `dir` and fits the
   * frustum to the part's outline from there, for a view `aspect` wide.
   * Returns the half-height of the fitted view.
   */
  fit(camera: OrthographicCamera, dir = PART_VIEW_DIR, aspect = 1, margin = 1.08): number {
    const m = this.model;
    const centre = this.centre();
    const radius = m ? Math.max(m.box.getSize(new Vector3()).length() / 2, 1) : 10;
    camera.position.copy(centre).addScaledVector(dir, radius * 4);
    camera.up.set(0, 1, 0);
    camera.lookAt(centre);
    camera.near = radius * 0.5;
    camera.far = radius * 8;
    camera.zoom = 1;
    camera.updateMatrixWorld();

    let ex = 1,
      ey = 1;
    if (m) {
      const toView = new Matrix4().multiplyMatrices(camera.matrixWorldInverse, this.root.matrixWorld);
      const p = new Vector3();
      for (let i = 0; i < m.positions.length; i += 3) {
        p.fromArray(m.positions, i).applyMatrix4(toView);
        ex = Math.max(ex, Math.abs(p.x));
        ey = Math.max(ey, Math.abs(p.y));
      }
    }
    const half = Math.max(ey, ex / aspect) * margin;
    Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
    camera.updateProjectionMatrix();
    return half;
  }

  render(renderer: WebGLRenderer, camera: OrthographicCamera) {
    this.chooseConditionalLines(camera);
    renderer.render(this.scene, camera);
  }

  dispose() {
    this.clear();
    this.opaque.dispose();
    this.glass.dispose();
    this.lineMaterial.dispose();
    this.scene.environment?.dispose();
  }

  private clear() {
    if (this.mesh) {
      this.root.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
    if (this.lines) {
      this.root.remove(this.lines);
      this.lines.geometry.dispose();
      this.lines = null;
    }
    this.model = null;
  }

  /**
   * LDraw conditional lines show only where both control points lie on the
   * same side of the line on screen: on the outline of a curved surface
   * (https://www.ldraw.org/article/218.html). Chosen here on the CPU, and
   * only when the view has changed.
   */
  private chooseConditionalLines(camera: OrthographicCamera) {
    const m = this.model;
    if (!m || !this.lines) return;
    camera.updateMatrixWorld();
    const toView = new Matrix4().multiplyMatrices(camera.matrixWorldInverse, this.root.matrixWorld);
    if (toView.equals(this.linesFor)) return;
    this.linesFor.copy(toView);

    const g = this.lines.geometry;
    const pos = g.getAttribute("position") as BufferAttribute;
    const col = g.getAttribute("color") as BufferAttribute;
    const nEdge = m.linePositions.length / 3;
    const cp = m.cond.positions;
    const a = new Vector3(),
      d = new Vector3(),
      q1 = new Vector3(),
      q2 = new Vector3();
    let o = nEdge;
    for (let i = 0; i < cp.length / 6; i++) {
      a.fromArray(cp, i * 6).applyMatrix4(toView);
      d.fromArray(cp, i * 6 + 3)
        .applyMatrix4(toView)
        .sub(a);
      q1.fromArray(m.cond.control1, i * 6)
        .applyMatrix4(toView)
        .sub(a);
      q2.fromArray(m.cond.control2, i * 6)
        .applyMatrix4(toView)
        .sub(a);
      if ((d.x * q1.y - d.y * q1.x) * (d.x * q2.y - d.y * q2.x) <= 0) continue;
      (pos.array as Float32Array).set(cp.subarray(i * 6, i * 6 + 6), o * 3);
      (col.array as Float32Array).set(this.condColours.subarray(i * 8, i * 8 + 8), o * 4);
      o += 2;
    }
    g.setDrawRange(0, o);
    pos.needsUpdate = col.needsUpdate = true;
  }
}
