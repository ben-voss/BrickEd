// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { Quaternion, Vector3, type Camera } from "three";

/**
 * The axis indicator in the top-right corner of each view: a 2x4 brick (drawn
 * by the Viewer, in the same corner) with the LDraw axes around it. Shows
 * either the axes (X, Y, Z: LDraw's, so +Y points down) or the sides (Top,
 * Front, Right...). Click an end to look at the model from that side.
 *
 * This is the DOM half: an SVG over the brick, updated when the camera turns.
 */

export type IndicatorMode = "axes" | "sides" | "off";

/** Size of the indicator square (CSS px) and its distance from the view's corner. */
export const INDICATOR_SIZE = 110;
export const INDICATOR_MARGIN = 6;

interface End {
  /** Direction in LDraw space. */
  ldraw: [number, number, number];
  axis: "X" | "Y" | "Z";
  positive: boolean;
  side: string;
  short: string;
}

// LDraw: +X right, -Y up, -Z towards the front (the side a part faces).
const ENDS: End[] = [
  { ldraw: [1, 0, 0], axis: "X", positive: true, side: "Right", short: "Right" },
  { ldraw: [-1, 0, 0], axis: "X", positive: false, side: "Left", short: "Left" },
  { ldraw: [0, 1, 0], axis: "Y", positive: true, side: "Bottom", short: "Bottom" },
  { ldraw: [0, -1, 0], axis: "Y", positive: false, side: "Top", short: "Top" },
  { ldraw: [0, 0, 1], axis: "Z", positive: true, side: "Back", short: "Back" },
  { ldraw: [0, 0, -1], axis: "Z", positive: false, side: "Front", short: "Front" },
];
const COLOUR = { X: "#e5534b", Y: "#4caf50", Z: "#3f8de0" };

/** LDraw direction -> three.js world (the model is turned 180° about X). */
export const toWorld = ([x, y, z]: readonly number[]) => new Vector3(x, -y, -z);

const SVG = "http://www.w3.org/2000/svg";

export class AxisIndicator {
  readonly element: HTMLDivElement;
  private readonly svg: SVGSVGElement;
  private mode: IndicatorMode = "axes";
  private readonly last = new Quaternion(NaN, 0, 0, 0);
  /** Clicked an end: look along -dir (from that side), dir in three.js world space. */
  onPick: (from: Vector3) => void = () => {};

  constructor() {
    this.element = document.createElement("div");
    this.element.className = "axis-indicator";
    Object.assign(this.element.style, {
      position: "absolute",
      top: `${INDICATOR_MARGIN}px`,
      right: `${INDICATOR_MARGIN}px`,
      width: `${INDICATOR_SIZE}px`,
      height: `${INDICATOR_SIZE}px`,
      pointerEvents: "none",
      userSelect: "none",
    });
    this.svg = document.createElementNS(SVG, "svg");
    this.svg.setAttribute("viewBox", `0 0 ${INDICATOR_SIZE} ${INDICATOR_SIZE}`);
    this.svg.setAttribute("width", String(INDICATOR_SIZE));
    this.svg.setAttribute("height", String(INDICATOR_SIZE));
    this.svg.style.overflow = "visible";
    this.element.appendChild(this.svg);
  }

  setMode(mode: IndicatorMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.element.style.display = mode === "off" ? "none" : "";
    this.last.set(NaN, 0, 0, 0);
  }

  /** Redraws for the camera's orientation (a no-op if it hasn't turned). */
  update(camera: Camera) {
    if (this.mode === "off" || camera.quaternion.equals(this.last)) return;
    this.last.copy(camera.quaternion);
    const inv = camera.quaternion.clone().invert();
    const c = INDICATOR_SIZE / 2;
    const R = INDICATOR_SIZE * 0.36;

    const placed = ENDS.map((e) => {
      const v = toWorld(e.ldraw).applyQuaternion(inv); // view space: x right, y up, z towards the viewer
      // Looking (almost) straight along this axis: the end facing you becomes
      // a caption in the corner, and the one behind it is left out, rather
      // than both sitting on top of the brick.
      const along = Math.hypot(v.x, v.y) < 0.35;
      return { e, x: c + v.x * R, y: c - v.y * R, depth: v.z, caption: along && v.z > 0, hidden: along && v.z < 0 };
    }).sort((a, b) => a.depth - b.depth); // far ends first, so near ones draw on top

    this.svg.replaceChildren();
    for (const { e, x: ex, y: ey, depth, caption, hidden } of placed) {
      if (hidden) continue;
      // The caption goes in the bottom-left corner: looking along an axis, the other ends are on the cross.
      const x = caption ? 12 : ex;
      const y = caption ? INDICATOR_SIZE - 9 : ey;
      const colour = COLOUR[e.axis];
      const behind = depth < -0.25;
      const g = document.createElementNS(SVG, "g");
      g.setAttribute("class", `end ${e.positive ? "positive" : "negative"}`);
      g.setAttribute("data-side", e.side.toLowerCase());
      g.style.cursor = "pointer";
      g.style.pointerEvents = "auto";
      g.setAttribute("opacity", behind ? "0.45" : "1");
      const title = document.createElementNS(SVG, "title");
      title.textContent = `${e.side} (${e.positive ? "+" : "−"}${e.axis}) · click to look from here`;
      g.appendChild(title);

      if (e.positive && this.mode === "axes" && !caption) {
        // A stem from the brick's edge outwards, then the labelled end.
        const dx = x - c,
          dy = y - c;
        const line = document.createElementNS(SVG, "line");
        line.setAttribute("x1", String(c + dx * 0.55));
        line.setAttribute("y1", String(c + dy * 0.55));
        line.setAttribute("x2", String(x));
        line.setAttribute("y2", String(y));
        line.setAttribute("stroke", colour);
        line.setAttribute("stroke-width", "2.5");
        line.setAttribute("stroke-linecap", "round");
        line.style.pointerEvents = "none";
        g.appendChild(line);
      }

      if (this.mode === "axes") {
        const dot = document.createElementNS(SVG, "circle");
        dot.setAttribute("cx", String(x));
        dot.setAttribute("cy", String(y));
        dot.setAttribute("r", e.positive ? "8.5" : "5.5");
        dot.setAttribute("fill", e.positive ? colour : "rgba(30, 36, 48, 0.85)");
        dot.setAttribute("stroke", colour);
        dot.setAttribute("stroke-width", e.positive ? "0" : "2");
        g.appendChild(dot);
        if (e.positive) g.appendChild(label(x, y, e.axis, "#fff", 11, true));
      } else {
        const w = e.short.length * 5.4 + 8;
        // Kept inside the square (the view clips what's outside it).
        const px = Math.min(Math.max(x, w / 2 + 1), INDICATOR_SIZE - w / 2 - 1);
        const text = label(px, y, e.short, "#fff", 9.5, true);
        const pill = document.createElementNS(SVG, "rect");
        pill.setAttribute("x", String(px - w / 2));
        pill.setAttribute("y", String(y - 7.5));
        pill.setAttribute("width", String(w));
        pill.setAttribute("height", "15");
        pill.setAttribute("rx", "7.5");
        pill.setAttribute("fill", colour);
        g.append(pill, text);
      }
      g.addEventListener("pointerdown", (ev) => ev.stopPropagation());
      g.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.onPick(toWorld(e.ldraw));
      });
      this.svg.appendChild(g);
    }
  }
}

function label(x: number, y: number, text: string, fill: string, size: number, bold: boolean) {
  const t = document.createElementNS(SVG, "text");
  t.setAttribute("x", String(x));
  t.setAttribute("y", String(y));
  t.setAttribute("fill", fill);
  t.setAttribute("font-size", String(size));
  t.setAttribute("font-family", "system-ui, sans-serif");
  if (bold) t.setAttribute("font-weight", "600");
  t.setAttribute("text-anchor", "middle");
  t.setAttribute("dominant-baseline", "central");
  t.style.pointerEvents = "none";
  t.textContent = text;
  return t;
}
