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
 *   resources/icon-mark.svg   the brick and the corners alone, without the tile: beside the name in the toolbar
 *
 * and the icons of the files BrickEd opens (electron-builder.yml's
 * fileAssociations), the app icon on a page above the file's type:
 *
 *   resources/file-ldr.{svg,icns,ico}   LDraw models
 *   resources/file-mpd.{svg,icns,ico}   LDraw multi-part models
 *   resources/file-io.{svg,icns,ico}    BrickLink Studio models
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
import { chromium, type Page } from "@playwright/test";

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

/**
 * The brick and its selection corners without the tile, cropped to the corners: for beside the app's
 * name, on the app's own dark toolbar.
 */
function markSvg(): string {
  const full = svg();
  const defs = full.slice(full.indexOf("<defs>"), full.indexOf("</defs>") + 7);
  const brick = full.slice(full.indexOf('<g stroke-linejoin="round">'), full.lastIndexOf("</svg>"));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="192 190 640 640" width="640" height="640">
  <title>BrickEd</title>
  ${defs}
  ${brick.trim()}
</svg>
`;
}

/** The file types with icons of their own (electron-builder.yml's fileAssociations), by extension: their labels. */
const FILE_TYPES = { ldr: "LDR", mpd: "MPD", io: "IO" };

/** A page with its top-right corner folded over (1024 x 1024), and the fold. */
const PAGE = "M234 50 H634 L834 250 V930 a44 44 0 0 1 -44 44 H234 a44 44 0 0 1 -44 -44 V94 a44 44 0 0 1 44 -44 Z";
const FOLD = "M634 50 V210 a40 40 0 0 0 40 40 H834 Z";

/**
 * A file's icon: a white page, the app icon on it, and below that the file's type on a band of the
 * icons' teal, so the file is plainly BrickEd's and plainly which kind.
 */
function fileSvg(label: string): string {
  const app = svg()
    .replace(/^<svg[^>]*>\s*<title>[^<]*<\/title>/, "")
    .replace(/<\/svg>\s*$/, "");
  // The app icon, 0.56 of its size, above the middle.
  const size = 1024 * 0.56;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <title>BrickEd ${label} file</title>
  <defs>
    <filter id="pageShadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#000" flood-opacity="0.28"/>
    </filter>
    <linearGradient id="foldShade" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#c9cfda"/>
    </linearGradient>
  </defs>
  <path d="${PAGE}" fill="#f7f8fa" stroke="#c3c9d4" stroke-width="14" stroke-linejoin="round" filter="url(#pageShadow)"/>
  <path d="${FOLD}" fill="url(#foldShade)" stroke="#c3c9d4" stroke-width="14" stroke-linejoin="round"/>
  <svg x="${(512 - size / 2).toFixed(1)}" y="${(450 - size / 2).toFixed(1)}" width="${size.toFixed(1)}" height="${size.toFixed(1)}" viewBox="0 0 1024 1024">${app}</svg>
  <rect x="250" y="740" width="524" height="150" rx="28" fill="${COLOURS.accent}"/>
  <text x="512" y="846" font-family="Helvetica, Arial, sans-serif" font-weight="800" font-size="110" fill="#ffffff" text-anchor="middle" letter-spacing="8">${label}</text>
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

/** Writes a drawing as resources/<name>.svg, .ico and (on a Mac) .icns, and returns its PNGs by size. */
async function writeIcon(page: Page, name: string, drawing: string): Promise<Map<number, Buffer>> {
  fs.writeFileSync(path.join(out, `${name}.svg`), drawing);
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
  fs.writeFileSync(path.join(out, `${name}.ico`), ico([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, data: png.get(size)! }))));
  if (process.platform === "darwin") {
    const set = fs.mkdtempSync(path.join(os.tmpdir(), "bricked-icon-")) + `/${name}.iconset`;
    fs.mkdirSync(set);
    for (const s of [16, 32, 128, 256, 512]) {
      fs.writeFileSync(path.join(set, `icon_${s}x${s}.png`), png.get(s)!);
      fs.writeFileSync(path.join(set, `icon_${s}x${s}@2x.png`), png.get(s * 2)!);
    }
    execFileSync("iconutil", ["-c", "icns", set, "-o", path.join(out, `${name}.icns`)]);
  }
  return png;
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  // The same licence header as every source file (the drawings are committed).
  const header = `<!--\n  ${LICENCE_HEADER.join("\n  ")}\n-->\n`;
  const drawing = header + svg();
  fs.mkdirSync(path.join(root, "src/renderer/public"), { recursive: true });
  fs.writeFileSync(path.join(root, "src/renderer/public/icon.svg"), drawing);
  fs.writeFileSync(path.join(out, "icon-mark.svg"), header + markSvg());

  const browser = await chromium.launch({ channel: "chrome" }); // the installed Chrome, as the tests use
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const png = await writeIcon(page, "icon", drawing);
  fs.writeFileSync(path.join(out, "icon.png"), png.get(1024)!);
  for (const [ext, label] of Object.entries(FILE_TYPES)) await writeIcon(page, `file-${ext}`, header + fileSvg(label));
  await browser.close();

  if (process.platform !== "darwin") console.log("Not on a Mac: the .icns files were left as they were.");
  const kinds = `{svg,ico${process.platform === "darwin" ? ",icns" : ""}}`;
  console.log(
    `Wrote ${path.relative(root, out)}/icon.${kinds}, icon.png, icon-mark.svg and file-{${Object.keys(FILE_TYPES).join(",")}}.${kinds}`,
  );
}

await main();
