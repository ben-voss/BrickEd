// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { NeutralToneMapping, PCFShadowMap, PMREMGenerator, WebGLRenderer, type Texture } from "three";
import { EDITOR_LOOK, REALISTIC_LOOK, StudioEnvironment } from "./StudioEnvironment";
import type { RenderStyle } from "./Viewer";

/** What the hub asks of each Viewer every animation frame. */
export interface HubClient {
  frame(): void;
  /** The GPU context came back after being lost (as after sleep): GPU-made things are made again. */
  contextRestored(): void;
}

/**
 * The window's one WebGLRenderer, shared by every open document's Viewer: a
 * browser allows only a handful of WebGL contexts per page, and every view of
 * every document draws through this one. Its canvas is never in the page:
 * each view copies its picture out of it. One animation loop asks each Viewer
 * to draw what has changed.
 */
class RenderHub {
  private r: WebGLRenderer | null = null;
  private envs: Record<RenderStyle, Texture> | null = null;
  private readonly clients = new Set<HubClient>();

  get renderer(): WebGLRenderer {
    if (this.r) return this.r;
    const r = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.toneMapping = NeutralToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;
    r.setSize(1, 1, false);
    r.info.autoReset = false; // several render() calls per frame
    r.setAnimationLoop(() => {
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

  add(c: HubClient) {
    this.clients.add(c);
  }

  remove(c: HubClient) {
    this.clients.delete(c);
  }
}

export const renderHub = new RenderHub();
