// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { ColorDef } from "../types";

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexToLinear(hex: number): [number, number, number] {
  return [srgbToLinear(((hex >> 16) & 255) / 255), srgbToLinear(((hex >> 8) & 255) / 255), srgbToLinear((hex & 255) / 255)];
}

const FALLBACK: ColorDef = {
  code: -1,
  name: "Unknown",
  rgb: hexToLinear(0xff00ff),
  edge: hexToLinear(0x333333),
  alpha: 1,
  material: "plastic",
};

/** Parses `0 !COLOUR` lines from LDConfig.ldr. */
export function parseLDConfig(text: string): Map<number, ColorDef> {
  const colors = new Map<number, ColorDef>();
  const edgeRefs: [ColorDef, number][] = [];

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith("0 !COLOUR")) continue;
    const t = line.split(/\s+/);
    const def: ColorDef = {
      code: 0,
      name: t[2] ?? "",
      rgb: [0, 0, 0],
      edge: [0, 0, 0],
      alpha: 1,
      material: "plastic",
    };
    for (let i = 3; i < t.length; i++) {
      switch (t[i]) {
        case "CODE":
          def.code = Number(t[++i]);
          break;
        case "VALUE":
          def.rgb = hexToLinear(parseInt(t[++i].replace("#", ""), 16));
          break;
        case "EDGE": {
          const v = t[++i];
          if (v.startsWith("#")) def.edge = hexToLinear(parseInt(v.slice(1), 16));
          else edgeRefs.push([def, Number(v)]);
          break;
        }
        case "ALPHA":
          def.alpha = Number(t[++i]) / 255;
          break;
        case "CHROME":
          def.material = "chrome";
          break;
        case "METAL":
        case "MATTE_METALLIC":
          def.material = "metal";
          break;
        case "PEARLESCENT":
          def.material = "pearl";
          break;
        case "RUBBER":
          def.material = "rubber";
          break;
        case "MATERIAL":
          def.material = "other";
          i = t.length; // rest of line is material parameters
          break;
      }
    }
    colors.set(def.code, def);
  }
  for (const [def, ref] of edgeRefs) {
    def.edge = colors.get(ref)?.rgb ?? [0, 0, 0];
  }
  return colors;
}

/** Looks up a colour, including LDraw "direct colours" 0x2RRGGBB / 0x3RRGGBB. */
export function resolveColor(colors: Map<number, ColorDef>, code: number): ColorDef {
  const hit = colors.get(code);
  if (hit) return hit;
  const prefix = code >>> 24;
  if (prefix === 2 || prefix === 3) {
    const rgb = hexToLinear(code & 0xffffff);
    const def: ColorDef = {
      code,
      name: `Direct #${(code & 0xffffff).toString(16).padStart(6, "0")}`,
      rgb,
      edge: [rgb[0] * 0.3, rgb[1] * 0.3, rgb[2] * 0.3],
      alpha: prefix === 3 ? 0.5 : 1,
      material: "plastic",
    };
    colors.set(code, def);
    return def;
  }
  return FALLBACK;
}

/**
 * PBR finish for an LDraw colour: [metalness, roughness].
 * Used per instance (placement colour) and per vertex (fixed sub-part colours).
 */
export function finishOf(c: ColorDef): [number, number] {
  switch (c.material) {
    case "chrome":
      return [1, 0.1];
    case "metal":
      return [0.9, 0.32];
    case "pearl":
      return [0.45, 0.22];
    case "rubber":
      return [0, 0.85];
    default:
      return c.alpha < 1 ? [0, 0.06] : [0, 0.28];
  }
}
