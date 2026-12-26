// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Writes the example models for printed parts, one for each way a part gets
 * its picture:
 *
 *   examples/texmaps-library.ldr  the LDraw library's printed parts (texmaps whose
 *                                 images are in the library): a minifig, tiles, a
 *                                 sticker, a globe, a dish
 *   examples/texmaps-own.mpd      the model's own printed parts, its images embedded
 *                                 in it (0 !DATA): each texmap method (planar,
 *                                 cylindrical all the way round, spherical), NEXT,
 *                                 one texmap inside another, a fallback
 *   examples/texmaps-studio.io    a BrickLink Studio file whose custom parts carry
 *                                 Studio's textures (PE_TEX_INFO, u and v per corner)
 *
 * The images are drawn here (shapes and colours only), so they are this
 * project's, under its licence. Run: node build/examples/makeTextureExamples.ts
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createServer } from "vite";
import { aliases } from "../aliases.ts";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, "examples");

// ---- Pictures: an RGBA raster, a few shapes, and a PNG encoder ----

type Rgba = [number, number, number, number];
const hex = (h: string, a = 255): Rgba => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), a];
const CLEAR: Rgba = [0, 0, 0, 0];
const WHITE = hex("#ffffff");
const RED = hex("#c91a09");
const YELLOW = hex("#f2cd37");
const BLUE = hex("#0055bf");
const GREEN = hex("#237841");
const ORANGE = hex("#fe8a18");
const TEAL = hex("#069d9f");
const DARK = hex("#1b2a34");

class Picture {
  readonly data: Uint8Array;
  readonly w: number;
  readonly h: number;
  constructor(w: number, h: number, fill: Rgba = CLEAR) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h * 4);
    this.fill(() => fill);
  }
  /** Sets each pixel whose centre `colour` gives a colour for (null: leave it). */
  fill(colour: (x: number, y: number) => Rgba | null) {
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        const c = colour(x + 0.5, y + 0.5);
        if (c) this.data.set(c, (y * this.w + x) * 4);
      }
  }
  rect(x0: number, y0: number, x1: number, y1: number, c: Rgba) {
    this.fill((x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? c : null));
  }
  disc(cx: number, cy: number, r: number, c: Rgba) {
    this.fill((x, y) => ((x - cx) ** 2 + (y - cy) ** 2 <= r * r ? c : null));
  }
  /** A filled polygon (even-odd). */
  polygon(points: [number, number][], c: Rgba) {
    this.fill((x, y) => {
      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i],
          [xj, yj] = points[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside ? c : null;
    });
  }
  /** An arrow pointing up, `s` tall, centred at (cx, cy): which way is the picture's top. */
  arrow(cx: number, cy: number, s: number, c: Rgba) {
    const h = s / 2;
    this.polygon(
      [
        [cx, cy - h],
        [cx + h * 0.7, cy - h * 0.1],
        [cx + h * 0.25, cy - h * 0.1],
        [cx + h * 0.25, cy + h],
        [cx - h * 0.25, cy + h],
        [cx - h * 0.25, cy - h * 0.1],
        [cx - h * 0.7, cy - h * 0.1],
      ],
      c,
    );
  }
  png(): Buffer {
    const crc = (b: Buffer) => zlib.crc32(b) >>> 0;
    const chunk = (type: string, body: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(body.length);
      const tb = Buffer.concat([Buffer.from(type, "ascii"), body]);
      const c = Buffer.alloc(4);
      c.writeUInt32BE(crc(tb));
      return Buffer.concat([len, tb, c]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(this.w, 0);
    ihdr.writeUInt32BE(this.h, 4);
    ihdr.set([8, 6, 0, 0, 0], 8); // 8 bits, RGBA
    const raw = Buffer.alloc((this.w * 4 + 1) * this.h);
    for (let y = 0; y < this.h; y++) raw.set(this.data.subarray(y * this.w * 4, (y + 1) * this.w * 4), y * (this.w * 4 + 1) + 1);
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
      chunk("IEND", Buffer.alloc(0)),
    ]);
  }
}

/** Four coloured quarters in a rounded square, clear around it, an arrow up and a dot at the top-left: which way round it is. */
function compass(): Picture {
  const p = new Picture(256, 256);
  const [a, b, r] = [16, 240, 28];
  p.fill((x, y) => {
    const qx = Math.max(a + r - x, 0, x - (b - r)),
      qy = Math.max(a + r - y, 0, y - (b - r));
    if (x < a || x > b || y < a || y > b || qx * qx + qy * qy > r * r) return null;
    return x < 128 ? (y < 128 ? RED : BLUE) : y < 128 ? YELLOW : GREEN;
  });
  p.arrow(128, 128, 150, WHITE);
  p.disc(52, 52, 14, WHITE);
  return p;
}

/** Bands of colour all the way round, clear along the top and bottom, an arrow up at the front (the middle) and a dot just right of it. */
function bands(): Picture {
  const p = new Picture(512, 256);
  const colours = [RED, ORANGE, YELLOW, GREEN, TEAL, BLUE, DARK, WHITE];
  p.fill((x, y) => (y < 28 || y >= 228 ? null : colours[Math.floor(x / 64)]));
  p.arrow(256, 128, 130, WHITE);
  p.arrow(256, 128, 110, DARK);
  p.disc(300, 70, 12, RED);
  return p;
}

/** Lines of latitude and longitude on blue, a red disc up top and a yellow one in the middle (the front). */
function globe(): Picture {
  const p = new Picture(256, 256, BLUE);
  p.fill((x, y) => (x % 32 < 3 || y % 32 < 3 ? WHITE : null));
  p.disc(128, 36, 18, RED);
  p.disc(128, 128, 22, YELLOW);
  return p;
}

/** A yellow five-pointed star, outlined, on clear. */
function star(): Picture {
  const p = new Picture(128, 128);
  const pts = (r1: number, r2: number) =>
    Array.from({ length: 10 }, (_, i): [number, number] => {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? r2 : r1;
      return [64 + Math.cos(a) * r, 66 + Math.sin(a) * r];
    });
  p.polygon(pts(60, 26), DARK);
  p.polygon(pts(50, 21), YELLOW);
  return p;
}

/** For the Studio brick's front: orange and teal halves, an arrow up, a red dot at the top-left. */
function badge(): Picture {
  const p = new Picture(320, 192);
  p.fill((x) => (x < 160 ? ORANGE : TEAL));
  p.arrow(160, 96, 130, WHITE);
  p.disc(28, 28, 14, RED);
  return p;
}

// ---- LDraw text ----

const HEADER = (name: string, title: string) => [
  `0 ${title}`,
  `0 Name: ${name}`,
  "0 Author: BrickEd",
  "0 !LICENSE Licensed under the MIT License",
  "0 // Copyright (c) 2021-2026 Ben Voß",
  "0 // Licensed under the MIT License. See LICENCE in the project root.",
  "0 // SPDX-License-Identifier: MIT",
];

const at = (colour: number, x: number, y: number, z: number, part: string, m = "1 0 0 0 1 0 0 0 1") =>
  `1 ${colour} ${x} ${y} ${z} ${m} ${part}`;
/** A half turn about Y. */
const HALF_Y = "-1 0 0 0 1 0 0 0 -1";

/** A standing minifig whose feet are at (x, y, z) (y the top of what it stands on). */
function minifig(x: number, y: number, z: number, parts: { head: string; torso: string; hips: string }, colours: number[]) {
  const t = y - 72; // the torso's top: hips 32 below it, legs 40 below that
  const [torso, arms, hands, hips, head] = colours;
  return [
    at(torso, x, t, z, parts.torso),
    at(arms, x - 15.552, t + 9, z, "3818.dat", "0.985 -0.17 0 0.17 0.985 0 0 0 1"),
    at(arms, x + 15.552, t + 9, z, "3819.dat", "0.985 0.17 0 -0.17 0.985 0 0 0 1"),
    at(hands, x - 23.6, t + 25.1, z - 10, "3820.dat", "1 0 0 0 0.735 0.678 0 -0.678 0.735"),
    at(hands, x + 23.6, t + 25.1, z - 10, "3820.dat", "1 0 0 0 0.735 0.678 0 -0.678 0.735"),
    at(hips, x, t + 32, z, parts.hips),
    at(head, x, t - 24, z, parts.head),
  ];
}

function libraryModel(): string {
  const name = "texmaps-library.ldr";
  return [
    ...HEADER(name, "Printed Parts from the Library"),
    "0 // Parts printed with LDraw texmaps whose images are in the library's parts/textures/.",
    at(71, 0, 0, 0, "91405.dat"),
    // A minifig: her face and her jumpsuit.
    ...minifig(-120, 0, -70, { head: "3626cpx0.dat", torso: "973p5a.dat", hips: "3815c01.dat" }, [25, 25, 14, 25, 14]),
    // A printed 2 x 4 tile on a brick.
    at(4, -40, -24, -80, "3001.dat"),
    at(15, -40, -32, -80, "87079pxf.dat"),
    // A clock sticker on a 6 x 6 tile.
    at(15, 100, -8, -100, "10202.dat"),
    at(15, 100, -8, -100, "004589a.dat"),
    // A globe: the two halves of the earth on a round brick.
    at(1, -80, -24, 80, "3941.dat"),
    at(15, -80, -24, 80, "61287p01.dat"),
    at(15, -80, -24, 80, "61287p02.dat", HALF_Y),
    // A printed dish, and a printed round tile on a round brick.
    at(15, 20, -16, 80, "3960p0b.dat"),
    at(14, 100, -24, 60, "3941.dat"),
    at(15, 100, -32, 60, "4150psc.dat"),
    // A second face, on a round 1 x 1 brick.
    at(4, 110, -24, 110, "3062b.dat"),
    at(14, 110, -48, 110, "3626cpx3.dat"),
    "",
  ].join("\r\n");
}

/** A `0 !DATA` block: a PNG, base64, 76 characters a line. */
const dataBlock = (name: string, png: Buffer) => [
  `0 !DATA ${name}`,
  ...png
    .toString("base64")
    .match(/.{1,76}/g)!
    .map((l) => `0 !: ${l}`),
];

/** An embedded part: its header, then its lines. */
const part = (name: string, title: string, lines: string[], certified = true) => [
  `0 FILE ${name}`,
  ...HEADER(name, title),
  "0 !LDRAW_ORG Unofficial_Part",
  certified ? "0 BFC CERTIFY CCW" : "0 BFC NOCERTIFY",
  ...lines,
  "0 NOFILE",
];

function ownModel(): string {
  const name = "texmaps-own.mpd";
  const body = (file: string) => at(16, 0, 0, 0, file);
  return [
    `0 FILE ${name}`,
    ...HEADER(name, "Printed Parts with Their Own Images"),
    "0 // The model's own printed parts, their images embedded in it (0 !DATA, at the end).",
    at(72, 0, 0, 0, "91405.dat"),
    at(15, -100, -8, -100, "bricked-printed-tile.dat"),
    at(1, -20, -24, -100, "3001.dat"),
    at(15, -20, -32, -100, "bricked-nested-tile.dat"),
    at(4, 80, -24, -100, "bricked-printed-round.dat"),
    at(4, 80, -48, -100, "bricked-printed-round.dat"),
    at(15, -80, -16, 60, "bricked-printed-dish.dat"),
    at(0, 60, -8, 60, "bricked-next-tiles.dat"),
    "0 NOFILE",
    // PLANAR: P1 the image's top-left (at the back, so it reads from the front), P2 top-right, P3 bottom-left.
    ...part("bricked-printed-tile.dat", "Tile 2 x 2 with Compass Pattern", [
      "0 !TEXMAP START PLANAR -20 0 20 20 0 20 -20 0 -20 bricked-compass.png",
      `0 !: ${body("3068b.dat")}`,
      "0 !TEXMAP FALLBACK",
      body("3068b.dat"),
      "0 !TEXMAP END",
    ]),
    // A texmap inside another: the star over the compass, the compass again after it.
    ...part(
      "bricked-nested-tile.dat",
      "Tile 2 x 4 with Compass and Star Pattern",
      [
        "0 !TEXMAP START PLANAR -40 0 20 40 0 20 -40 0 -20 bricked-compass.png",
        "0 !: 4 16 -40 0 -20 -40 0 20 -20 0 20 -20 0 -20",
        "0 !TEXMAP START PLANAR -20 0 20 20 0 20 -20 0 -20 bricked-star.png",
        "0 !: 4 16 -20 0 -20 -20 0 20 20 0 20 20 0 -20",
        "0 !TEXMAP END",
        "0 !: 4 16 20 0 -20 20 0 20 40 0 20 40 0 -20",
        "0 !TEXMAP FALLBACK",
        "4 16 -40 0 -20 -40 0 20 40 0 20 40 0 -20",
        "0 !TEXMAP END",
        // (The tile's sides and underside, untextured.)
        "4 16 -40 8 -20 40 8 -20 40 8 20 -40 8 20",
        "4 16 -40 0 -20 40 0 -20 40 8 -20 -40 8 -20",
        "4 16 40 0 20 -40 0 20 -40 8 20 40 8 20",
        "4 16 -40 0 20 -40 0 -20 -40 8 -20 -40 8 20",
        "4 16 40 0 -20 40 0 20 40 8 20 40 8 -20",
      ],
      false,
    ),
    // CYLINDRICAL all the way round (360): P1 the bottom's middle, P2 the top's, P3 where the image's middle meets the bottom (the front).
    ...part("bricked-printed-round.dat", "Brick 2 x 2 Round with Bands Pattern", [
      "0 !TEXMAP START CYLINDRICAL 0 24 0 0 0 0 0 24 -20 360 bricked-bands.png",
      `0 !: ${body("3941.dat")}`,
      "0 !TEXMAP FALLBACK",
      body("3941.dat"),
      "0 !TEXMAP END",
    ]),
    // SPHERICAL: P1 the sphere's middle (below the dome), P2 the dome's top (the image's middle), P3 making the plane across it.
    ...part("bricked-printed-dish.dat", "Dish 4 x 4 Inverted with Globe Pattern", [
      "0 !TEXMAP START SPHERICAL 0 60 0 0 0 0 20 60 0 100 100 bricked-globe.png",
      `0 !: ${body("3960.dat")}`,
      "0 !TEXMAP FALLBACK",
      body("3960.dat"),
      "0 !TEXMAP END",
    ]),
    // NEXT: only the next line is printed (the first of two 1 x 2 tiles).
    ...part("bricked-next-tiles.dat", "Two Tiles 1 x 2, One with Star Pattern", [
      "0 !TEXMAP NEXT PLANAR -20 0 0 20 0 0 -20 0 -20 bricked-star.png",
      at(1, 0, 0, -10, "3069b.dat"),
      at(1, 0, 0, 10, "3069b.dat"),
    ]),
    ...dataBlock("bricked-compass.png", compass().png()),
    ...dataBlock("bricked-bands.png", bands().png()),
    ...dataBlock("bricked-globe.png", globe().png()),
    ...dataBlock("bricked-star.png", star().png()),
    "",
  ].join("\r\n");
}

/**
 * A Studio custom part as Studio writes one: the library brick's body, and
 * its front's two triangles with u and v per corner (v from the image's
 * bottom), the image on PE_TEX_INFO.
 */
function studioPart(name: string, title: string, picture: Picture, width: number, body: string): string {
  const w = width / 2;
  return [
    `0 FILE ${name}`,
    `0 ${title}`,
    `0 Name:  ${name}`,
    "0 Author:  BrickEd",
    "0 CustomBrick",
    "0 // Copyright (c) 2021-2026 Ben Voß",
    "0 // Licensed under the MIT License. See LICENCE in the project root.",
    "0 // SPDX-License-Identifier: MIT",
    "0 PE_TEX_PATH -1",
    `0 PE_TEX_INFO ${picture.png().toString("base64")}`,
    at(16, 0, 0, 0, body),
    `3 16 ${-w} 0 -10 ${-w} 24 -10 ${w} 24 -10 0 1 0 0 1 0`,
    `3 16 ${-w} 0 -10 ${w} 24 -10 ${w} 0 -10 0 1 1 0 1 1`,
    "0 NOFILE",
    "",
  ].join("\r\n");
}

async function studioModel(load: (file: string) => Promise<Record<string, unknown>>): Promise<Uint8Array> {
  const { parseDocument } = (await load("src/core/document/io.ts")) as typeof import("../../src/core/document/io");
  const { writeStudio } = (await load("src/core/studio/studio.ts")) as typeof import("../../src/core/studio/studio");
  const name = "texmaps-studio.ldr";
  const model = [
    `0 FILE ${name}`,
    ...HEADER(name, "Studio Custom Parts with Textures"),
    at(15, 0, 0, 0, "3020.dat"),
    at(15, -20, -24, -10, "bricked-studio-1x2.dat"),
    at(15, 20, -24, -10, "bricked-studio-1x2.dat"),
    at(15, 10, -48, -10, "bricked-studio-1x1.dat"),
    "0 NOFILE",
    // (Each a brick's body from the library, s/3004s01.dat or s/3005s01.dat: the brick but its front, which the printed triangles are.)
    studioPart("bricked-studio-1x2.dat", "Brick 1 x 2 with Badge", badge(), 40, "s/3004s01.dat"),
    studioPart("bricked-studio-1x1.dat", "Brick 1 x 1 with Star", star(), 20, "s/3005s01.dat"),
  ].join("\r\n");
  const doc = parseDocument(model, name);
  // (The encryption's random bytes from a fixed seed, so the file comes out the same each time.)
  let seed = 0x2026;
  const random = (bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length; i++) bytes[i] = (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 24;
  };
  return writeStudio(doc, { totalParts: 4, date: new Date(2026, 0, 1), random });
}

const server = await createServer({
  root,
  configFile: false,
  resolve: { alias: aliases },
  server: { middlewareMode: true },
  appType: "custom",
  logLevel: "error",
});
try {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "texmaps-library.ldr"), libraryModel());
  fs.writeFileSync(path.join(out, "texmaps-own.mpd"), ownModel());
  fs.writeFileSync(path.join(out, "texmaps-studio.io"), await studioModel((f) => server.ssrLoadModule(`/${f}`)));
  console.log(`Wrote texmaps-library.ldr, texmaps-own.mpd and texmaps-studio.io to ${path.relative(root, out)}/`);
} finally {
  await server.close();
}
