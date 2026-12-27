// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { NeutralToneMapping, PCFShadowMap, PMREMGenerator, WebGLRenderer, type Texture } from "three";
import { EDITOR_LOOK, REALISTIC_LOOK, StudioEnvironment } from "./StudioEnvironment";
import type { ModelView } from "./ModelView";
import type { RenderStyle } from "./Viewer";

/** What the hub asks of each Viewer every animation frame. */
export interface HubClient {
  frame(): void;
  /** The GPU context came back after being lost (as after sleep): GPU-made things are made again. */
  contextRestored(): void;
  /** Its views that are in the page, with a size. */
  shownViews(): ModelView[];
  /** Draw every view again next frame (one started or stopped being drawn directly). */
  redrawViews(): void;
  /** Draw one of its views now. */
  drawViewNow(view: ModelView): void;
  /** The renderer's pixel ratio changed: every view sized again, and drawn. */
  pixelRatioChanged(): void;
}

/**
 * The window's one WebGLRenderer, shared by every open document's Viewer: a
 * browser allows only a handful of WebGL contexts per page, and every view of
 * every document draws through this one. Each view copies its picture out of
 * the canvas into its own; but when only one view is shown in the window, the
 * canvas goes into that view, over its own, and is drawn straight to, saving
 * the copy (see direct). One animation loop asks each Viewer to draw what has
 * changed.
 */
class RenderHub {
  private r: WebGLRenderer | null = null;
  private envs: Record<RenderStyle, Texture> | null = null;
  private readonly clients = new Set<HubClient>();
  /** The view the canvas is in, drawn straight to, and its Viewer. */
  private shown: { client: HubClient; view: ModelView } | null = null;
  /**
   * Whether a view shown alone is drawn straight to. Off under test automation:
   * tests read a view's picture from its own canvas (a WebGL canvas can't be read once shown).
   */
  directDraw = !navigator.webdriver;
  /** The most device pixels drawn per CSS pixel (the Resolution setting). */
  private maxRatio = 2;

  get renderer(): WebGLRenderer {
    if (this.r) return this.r;
    const r = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    r.setPixelRatio(this.pixelRatio);
    r.toneMapping = NeutralToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;
    r.setSize(1, 1, false);
    r.info.autoReset = false; // several render() calls per frame
    r.setAnimationLoop(() => {
      this.chooseDirect();
      for (const c of this.clients) c.frame();
    });
    // A lost context (the computer slept, the GPU reset) comes back empty. three.js uploads
    // geometry and textures again by itself, but what was drawn on the GPU, the
    // environments, is gone: drawn again, and every Viewer told.
    r.domElement.addEventListener("webglcontextrestored", () => {
      this.envs?.editor.dispose();
      this.envs?.realistic.dispose();
      this.envs = null;
      for (const c of this.clients) c.contextRestored();
    });
    this.r = r;
    return r;
  }

  /** The pixel ratio drawn at: the display's, up to the Resolution setting's cap. */
  get pixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, this.maxRatio);
  }

  /** The Resolution setting: draws at most `cap` device pixels per CSS pixel, every view sized again for it. */
  setMaxPixelRatio(cap: number) {
    this.maxRatio = cap;
    const r = this.r;
    if (!r || r.getPixelRatio() === this.pixelRatio) return;
    r.setPixelRatio(this.pixelRatio);
    for (const c of this.clients) c.pixelRatioChanged();
  }

  /** The studio lighting of each renderer style, made once for every Viewer. */
  get environments(): Record<RenderStyle, Texture> {
    if (this.envs) return this.envs;
    const pmrem = new PMREMGenerator(this.renderer);
    this.envs = {
      editor: pmrem.fromScene(new StudioEnvironment(EDITOR_LOOK), 0.02).texture,
      realistic: pmrem.fromScene(new StudioEnvironment(REALISTIC_LOOK), 0.02).texture,
    };
    pmrem.dispose();
    return this.envs;
  }

  /** Whether `view` is drawn straight to the canvas (in the page over its own). */
  isDirect(view: ModelView): boolean {
    return this.shown?.view === view;
  }

  /**
   * Puts the canvas in the view drawn straight to, sized so that its picture,
   * `width` x `height` device pixels in the canvas's bottom-left corner (GL's
   * origin), covers the view: a smaller picture is scaled up.
   */
  present(view: ModelView, width: number, height: number) {
    const c = this.renderer.domElement;
    if (c.parentElement !== view.host) {
      view.canvas.after(c);
      Object.assign(c.style, { position: "absolute", left: "0", bottom: "0", pointerEvents: "none", transformOrigin: "0 100%" });
    }
    const pr = this.renderer.getPixelRatio();
    const w = `${c.width / pr}px`;
    const h = `${c.height / pr}px`;
    if (c.style.width !== w) c.style.width = w;
    if (c.style.height !== h) c.style.height = h;
    const scale =
      width === view.pixelWidth && height === view.pixelHeight ? "" : `scale(${view.pixelWidth / width}, ${view.pixelHeight / height})`;
    if (c.style.transform !== scale) c.style.transform = scale;
  }

  /** The canvas was drawn on for something else (a picture): the view drawn straight to is drawn again now, before the page shows it. */
  redrawDirect() {
    if (this.shown) this.shown.client.drawViewNow(this.shown.view);
  }

  /** One view shown in the window is drawn straight to; with more (or none), each copies. */
  private chooseDirect() {
    let next: { client: HubClient; view: ModelView } | null = null;
    let count = 0;
    if (this.directDraw) {
      for (const client of this.clients) {
        for (const view of client.shownViews()) {
          count++;
          next = { client, view };
        }
      }
    }
    if (count !== 1) next = null;
    if (next?.view === this.shown?.view) return;
    const was = this.shown;
    this.shown = next;
    if (!next) this.renderer.domElement.remove();
    // The view drawn straight to until now has an old picture in its own canvas; the new one draws in the canvas.
    was?.client.redrawViews();
    if (next && next.client !== was?.client) next.client.redrawViews();
  }

  add(c: HubClient) {
    this.clients.add(c);
  }

  remove(c: HubClient) {
    this.clients.delete(c);
    if (this.shown?.client === c) {
      this.shown = null;
      this.r?.domElement.remove();
    }
  }
}

export const renderHub = new RenderHub();
