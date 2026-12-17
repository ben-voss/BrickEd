// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { OrthographicCamera, Vector3, WebGLRenderer } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { PartModels } from "./PartModels";
import { PART_VIEW_DIR, PartStage } from "./PartStage";

/**
 * A large view of one library part that you can turn (drag), pan
 * (right-drag or shift-drag) and zoom (wheel).
 * Draws only when something changes.
 */
export class PartPreview {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private readonly stage: PartStage;
  private readonly camera = new OrthographicCamera();
  private readonly controls: OrbitControls;
  private readonly resizer: ResizeObserver;
  /** Half-height of the view when fitted to the part, kept on resize. */
  private half = 1;
  /** Showing the standard view, untouched: a resize fits the part again. */
  private fitted = false;
  private queued = false;
  private shown: { file: string; colour: number } | null = null;
  private request = 0;
  /** Called after each draw, and when a part has loaded (or failed to). */
  onChange: (state: { loading: boolean; missing: boolean }) => void = () => {};

  constructor(
    private readonly host: HTMLElement,
    private readonly models: PartModels,
  ) {
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setClearColor(0x000000, 0);
    this.canvas = this.renderer.domElement;
    this.canvas.style.display = "block";
    host.appendChild(this.canvas);
    this.stage = new PartStage(this.renderer);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = false;
    this.controls.zoomToCursor = true;
    this.controls.addEventListener("change", () => this.queueRender());
    this.controls.addEventListener("start", () => (this.fitted = false));
    this.canvas.addEventListener("dblclick", () => this.resetView());

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(host);
    this.resize();
  }

  /** Shows a part in a colour. Keeps the view when only the colour changes. */
  async show(file: string | null, colour: number) {
    const same = this.shown?.file === file;
    this.shown = file ? { file, colour } : null;
    const id = ++this.request;
    if (!file) {
      this.stage.show(null, undefined);
      this.onChange({ loading: false, missing: false });
      return this.queueRender();
    }
    if (this.models.get(file) === undefined) {
      this.onChange({ loading: true, missing: false });
      await this.models.load([file]);
      if (id !== this.request) return; // another part was picked meanwhile
    }
    const model = this.models.get(file) ?? null;
    this.stage.show(model, this.models.colour(colour));
    if (!same) this.resetView();
    this.onChange({ loading: false, missing: !model });
    this.queueRender();
  }

  /** Back to the standard view of the whole part. */
  resetView() {
    this.fit();
    this.controls.target.copy(this.stage.current ? this.stage.centre() : new Vector3());
    this.controls.update();
    this.fitted = true;
    this.queueRender();
  }

  dispose() {
    this.resizer.disconnect();
    this.controls.dispose();
    this.stage.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }

  private aspect() {
    const { clientWidth: w, clientHeight: h } = this.host;
    return w > 0 && h > 0 ? w / h : 1;
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    // The panel may still be settling when a part is first shown: an
    // untouched view fits the part to the new shape, a turned one keeps its
    // scale.
    if (this.fitted) this.fit();
    else {
      const a = this.aspect();
      Object.assign(this.camera, { left: -this.half * a, right: this.half * a, top: this.half, bottom: -this.half });
      this.camera.updateProjectionMatrix();
    }
    this.render();
  }

  private fit() {
    this.half = this.stage.fit(this.camera, PART_VIEW_DIR, this.aspect(), 1.15);
  }

  private queueRender() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      this.render();
    });
  }

  private render() {
    this.stage.render(this.renderer, this.camera);
  }
}
