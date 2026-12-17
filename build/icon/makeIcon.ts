// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Draws BrickEd's app icon and writes it in every form the app needs:
 *
 *   resources/icon.svg    the drawing
 *   src/renderer/public/icon.svg   the same, as the page's favicon
 *   resources/icon.png    1024 px, for Linux windows and the Mac dock in development
 *   resources/icon.icns   macOS (made with iconutil, so on a Mac only)
 *   resources/icon.ico    Windows: 16–256 px, PNG-compressed
 *
 * Run: node build/icon/makeIcon.ts
 *
 * The drawing: a 2×2 brick in isometric view, on the app's dark panel colour
 * with a faint isometric grid, held in the teal selection corners the editor
 * uses. The brick is computed from LDraw sizes (20 LDU a stud, 24 a brick's
 * height, studs 12 across and 4 high), so it stays true if the scale changes.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "@playwright/test";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, "resources");

// ---- Isometric projection: LDraw-ish units to icon pixels ----
const S = 7.4; // pixels per LDU
const C30 = Math.cos(Math.PI / 6);
const ORIGIN = { x: 512, y: 456 }; // where the brick's top centre lands
/** x right-down, z left-down, y up (LDU, from the brick's top centre). */
const p = (x: number, y: number, z: number) => ({ x: ORIGIN.x + (x - z) * C30 * S, y: ORIGIN.y + (x + z) * 0.5 * S - y * S });
const pt = (q: { x: number; y: number }) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`;
const poly = (pts: { x: number; y: number }[], fill: string, extra = "") =>
  `<polygon points="${pts.map(pt).join(" ")}" fill="${fill}" ${extra}/>`;

const W = 20; // half the brick's width (2 studs)
const H = 24; // brick height
const R = 6; // stud radius
const SH = 4.5; // stud height (a touch over 4, to read at small sizes)
// A horizontal circle in this projection: an upright ellipse.
const RX = R * Math.SQRT2 * C30 * S;
const RY = R * Math.SQRT2 * 0.5 * S;

const COLOURS = {
  top: "#f47a45",
  left: "#d8552c",
  right: "#a93d1f",
  studTop: "#f8925f",
  studSideA: "#e0602f",
  studSideB: "#b5431f",
  edge: "rgba(255,240,230,0.55)",
  accent: "#47a6a8",
  bgTop: "#2a3245",
  bgBottom: "#171b26",
};

function stud(cx: number, cz: number) {
  const top = p(cx, SH, cz);
  const base = p(cx, 0, cz);
  // The side: the base ellipse's near half, up to the top ellipse.
  const side = `M ${(top.x - RX).toFixed(1)} ${top.y.toFixed(1)} L ${(base.x - RX).toFixed(1)} ${base.y.toFixed(1)} A ${RX.toFixed(1)} ${RY.toFixed(1)} 0 0 0 ${(base.x + RX).toFixed(1)} ${base.y.toFixed(1)} L ${(top.x + RX).toFixed(1)} ${top.y.toFixed(1)} Z`;
  return [
    `<path d="${side}" fill="url(#studSide)"/>`,
    `<ellipse cx="${top.x.toFixed(1)}" cy="${top.y.toFixed(1)}" rx="${RX.toFixed(1)}" ry="${RY.toFixed(1)}" fill="${COLOURS.studTop}"/>`,
    // A highlight on the far rim of the stud's top.
    `<path d="M ${(top.x - RX * 0.78).toFixed(1)} ${(top.y - RY * 0.2).toFixed(1)} A ${RX.toFixed(1)} ${RY.toFixed(1)} 0 0 1 ${(top.x + RX * 0.55).toFixed(1)} ${(top.y - RY * 0.82).toFixed(1)}" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="7" stroke-linecap="round"/>`,
  ].join("\n    ");
}

function svg(): string {
  const t = [p(-W, 0, -W), p(W, 0, -W), p(W, 0, W), p(-W, 0, W)];
  const b = [p(-W, -H, -W), p(W, -H, -W), p(W, -H, W), p(-W, -H, W)];
  // Seen from above the front corner (+x, +z): the left face is along +z, the right along +x.
  const left = [t[3], t[2], b[2], b[3]];
  const right = [t[2], t[1], b[1], b[2]];
  // Studs, back to front.
  const studs = [
    [-10, -10],
    [10, -10],
    [-10, 10],
    [10, 10],
  ]
    .sort((a, c) => a[0] + a[1] - (c[0] + c[1]))
    .map(([x, z]) => stud(x, z));

  // The selection corners, around the brick's bounds on screen.
  const minX = b[3].x - 34;
  const maxX = b[1].x + 34;
  const minY = p(-W, SH, -W).y - RY - 40;
  const maxY = b[2].y + 34;
  const L = 74;
  const corner = (x: number, y: number, dx: number, dy: number) => `M ${x} ${y + dy * L} L ${x} ${y} L ${x + dx * L} ${y}`;
  const corners = [corner(minX, minY, 1, 1), corner(maxX, minY, -1, 1), corner(minX, maxY, 1, -1), corner(maxX, maxY, -1, -1)].join(" ");

  // A faint isometric grid on the panel (the editor's ground).
  const grid: string[] = [];
  for (let i = -16; i <= 16; i++) {
    const a = p(i * 20, -H, -400);
    const c = p(i * 20, -H, 400);
    const d = p(-400, -H, i * 20);
    const e = p(400, -H, i * 20);
    grid.push(`M ${pt(a)} L ${pt(c)}`, `M ${pt(d)} L ${pt(e)}`);
  }
  const floor = p(0, -H, 0);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <title>BrickEd</title>
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${COLOURS.bgTop}"/>
      <stop offset="1" stop-color="${COLOURS.bgBottom}"/>
    </linearGradient>
    <linearGradient id="studSide" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="${COLOURS.studSideA}"/>
      <stop offset="1" stop-color="${COLOURS.studSideB}"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.42" r="0.6">
      <stop offset="0" stop-color="#47a6a8" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#47a6a8" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="tile"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath>
    <filter id="shadow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="22"/></filter>
    <filter id="tileShadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity="0.35"/>
    </filter>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#bg)" filter="url(#tileShadow)"/>
  <g clip-path="url(#tile)">
    <rect x="100" y="100" width="824" height="824" fill="url(#glow)"/>
    <path d="${grid.join(" ")}" stroke="#8fb3c9" stroke-opacity="0.09" stroke-width="3" fill="none"/>
    <ellipse cx="${floor.x.toFixed(1)}" cy="${(floor.y + 6).toFixed(1)}" rx="${(W * 2 * C30 * S * 0.95).toFixed(1)}" ry="${(W * S * 0.75).toFixed(1)}" fill="#000" opacity="0.45" filter="url(#shadow)"/>
  </g>
  <rect x="100.5" y="100.5" width="823" height="823" rx="185" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="3"/>
  <g stroke-linejoin="round">
    ${poly(left, COLOURS.left)}
    ${poly(right, COLOURS.right)}
    ${poly(t, COLOURS.top)}
    <path d="M ${pt(t[3])} L ${pt(t[2])} L ${pt(t[1])} M ${pt(t[2])} L ${pt(b[2])}" stroke="${COLOURS.edge}" stroke-width="5" fill="none" stroke-linecap="round"/>
    ${studs.join("\n    ")}
  </g>
  <path d="${corners}" fill="none" stroke="${COLOURS.accent}" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;
}

/** A Windows .ico holding PNGs (Vista and later read PNG entries). */
function ico(pngs: { size: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6 + 16 * pngs.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, e); // 0 means 256
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt8(0, e + 2); // no palette
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4); // planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...pngs.map((x) => x.data)]);
}

const LICENCE_HEADER = [
  "Copyright (c) 2021-2026 Ben Voß",
  "Licensed under the MIT License. See LICENCE in the project root.",
  "SPDX-License-Identifier: MIT",
];

async function main() {
  fs.mkdirSync(out, { recursive: true });
  // The same licence header as every source file (the drawing is committed).
  const drawing = `<!--\n  ${LICENCE_HEADER.join("\n  ")}\n-->\n${svg()}`;
  fs.writeFileSync(path.join(out, "icon.svg"), drawing);
  fs.mkdirSync(path.join(root, "src/renderer/public"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/renderer/public/icon.svg"), drawing);

  const browser = await chromium.launch({ channel: "chrome" }); // the installed Chrome, as the tests use
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const render = async (size: number) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${drawing}`,
    );
    return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  };
  const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
  const png = new Map<number, Buffer>();
  for (const s of sizes) png.set(s, await render(s));
  await browser.close();

  fs.writeFileSync(path.join(out, "icon.png"), png.get(1024)!);
  fs.writeFileSync(path.join(out, "icon.ico"), ico([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, data: png.get(size)! }))));

  if (process.platform === "darwin") {
    const set = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-icon-")) + "/icon.iconset";
    fs.mkdirSync(set);
    for (const s of [16, 32, 128, 256, 512]) {
      fs.writeFileSync(path.join(set, `icon_${s}x${s}.png`), png.get(s)!);
      fs.writeFileSync(path.join(set, `icon_${s}x${s}@2x.png`), png.get(s * 2)!);
    }
    execFileSync("iconutil", ["-c", "icns", set, "-o", path.join(out, "icon.icns")]);
  } else console.log("Not on a Mac: icon.icns left as it was.");
  console.log(`Wrote ${path.relative(root, out)}/icon.{svg,png,ico${process.platform === "darwin" ? ",icns" : ""}}`);
}

await main();
