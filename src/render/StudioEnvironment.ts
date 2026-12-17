// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { BackSide, BoxGeometry, Color, Float32BufferAttribute, Mesh, MeshBasicMaterial, Scene, SphereGeometry } from "three";

/**
 * A bright photo-studio environment for image-based lighting:
 * a gradient dome (light overhead, darker floor) plus softbox panels.
 *
 * Mirror-like finishes (chrome, metallic) only show what they reflect, so
 * they need bright, varied surroundings to read as metal. three.js'
 * RoomEnvironment is mostly mid-grey walls, which makes chrome look grey.
 * Render it once through PMREMGenerator.fromScene().
 */
export interface EnvironmentLook {
  top: Color;
  horizon: Color;
  floor: Color;
  /** softbox brightness multiplier */
  panels: number;
  /** extra warm panel in the direction of the sun (world space, normalised) */
  sun?: { direction: [number, number, number]; color: Color; size: number };
}

/** Sun direction (world, towards the sun) for each look; the camera starts at (0.9, 0.65, 1.1). */
export const EDITOR_SUN: [number, number, number] = [0.6, 1.4, 0.45];
/** Key light ~35° left of the default view and 45° up, so top and side faces read differently. */
export const REALISTIC_SUN: [number, number, number] = [0.1, 1.0, 1.0];

/** The editor's look: neutral, bright, even. */
export const EDITOR_LOOK: EnvironmentLook = {
  top: new Color(1.0, 1.0, 1.0),
  horizon: new Color(0.78, 0.8, 0.84),
  floor: new Color(0.28, 0.29, 0.31),
  panels: 1,
};

/**
 * The realistic look: late-afternoon light. Cool sky above, warm horizon,
 * a darker floor for contrast, and a bright warm area matching the sun so
 * glossy plastic shows the sun's highlight.
 */
export const REALISTIC_LOOK: EnvironmentLook = {
  top: new Color(0.6, 0.72, 0.92),
  horizon: new Color(1.25, 1.15, 1.0),
  floor: new Color(0.16, 0.15, 0.14),
  panels: 1.1,
  sun: { direction: REALISTIC_SUN, color: new Color(9, 7.6, 5.8), size: 9 },
};

export class StudioEnvironment extends Scene {
  constructor(look: EnvironmentLook = EDITOR_LOOK) {
    super();

    const dome = new SphereGeometry(50, 64, 32);
    const pos = dome.getAttribute("position");
    const colors: number[] = [];
    const { top, horizon, floor } = look;
    const c = new Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 50; // -1..1
      if (y >= 0) c.copy(horizon).lerp(top, Math.pow(y, 0.6));
      else c.copy(horizon).lerp(floor, Math.min(1, -y * 2.5));
      colors.push(c.r, c.g, c.b);
    }
    dome.setAttribute("color", new Float32BufferAttribute(colors, 3));
    this.add(new Mesh(dome, new MeshBasicMaterial({ side: BackSide, vertexColors: true })));

    // Softboxes: give chrome highlights and crisp reflections to read.
    const panel = (w: number, h: number, intensity: number, x: number, y: number, z: number, color?: Color) => {
      const k = intensity * look.panels;
      const m = new Mesh(new BoxGeometry(w, h, 0.1), new MeshBasicMaterial({ color: color ?? new Color(k, k, k) }));
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      this.add(m);
    };
    panel(30, 8, 4, 0, 40, 0); // overhead strip
    panel(14, 22, 3, -38, 12, 18); // key, front-left
    panel(10, 18, 2, 38, 10, 14); // fill, front-right
    panel(26, 6, 2.5, 0, 14, -38); // rim, behind
    if (look.sun) {
      const [x, y, z] = look.sun.direction;
      const l = Math.hypot(x, y, z) / 40;
      panel(look.sun.size, look.sun.size, 1, x / l, y / l, z / l, look.sun.color);
    }
  }
}
