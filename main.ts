// The World in One Day - Saturday 5 December 2026.
// A program that draws one newspaper front page (1024x1024 PNG) to
// /output/entry.png. Pure Node standard library, no network, fully
// deterministic: the same bytes on every run.
//
// The page is a front page of "The Saturday Globe": one lead story about
// the F-16 down in the Strait of Hormuz, two middle stories (Gambia votes,
// Tianwen-2 samples an asteroid), three short stories below (Reko Diq
// siege, US jobs, Hadjar's first F1 pole), and a source footer.
//
// Text is rendered from bitmap glyphs rasterised from system Noto Sans
// (see tools/mkfont.py -> tools/glyphs.json). Pictures are flat vector
// shapes drawn straight onto the pixel buffer.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// PNG writer (RGB, 8 bit, no interlace)
// ---------------------------------------------------------------------------

const CRC_TABLE: number[] = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePng(width: number, height: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // filter: none
    Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(
      raw,
      y * (1 + width * 3) + 1,
    );
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Canvas: a plain RGB pixel buffer with small drawing helpers
// ---------------------------------------------------------------------------

type RGB = [number, number, number];

const W = 1024;
const H = 1024;

const PAPER: RGB = [248, 243, 230];
const INK: RGB = [22, 40, 63];
const RED: RGB = [176, 42, 32];
const NAVY: RGB = [31, 78, 121];
const SKY: RGB = [188, 214, 232];
const SEA: RGB = [31, 78, 121];
const GOLD: RGB = [200, 155, 60];
const WHITE: RGB = [255, 255, 255];
const GREY: RGB = [120, 124, 128];
const SAND: RGB = [214, 196, 160];
const GREEN: RGB = [46, 125, 72];

class Canvas {
  buf = new Uint8Array(W * H * 3);

  constructor() {
    this.fillRect(0, 0, W, H, PAPER);
  }

  set(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 3;
    this.buf[i] = c[0];
    this.buf[i + 1] = c[1];
    this.buf[i + 2] = c[2];
  }

  fillRect(x: number, y: number, w: number, h: number, c: RGB): void {
    const x0 = Math.max(0, x);
    const y0 = Math.max(0, y);
    const x1 = Math.min(W, x + w);
    const y1 = Math.min(H, y + h);
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        const i = (yy * W + xx) * 3;
        this.buf[i] = c[0];
        this.buf[i + 1] = c[1];
        this.buf[i + 2] = c[2];
      }
    }
  }

  hline(x: number, y: number, w: number, c: RGB, t = 1): void {
    this.fillRect(x, y, w, t, c);
  }

  vline(x: number, y: number, h: number, c: RGB, t = 1): void {
    this.fillRect(x, y, t, h, c);
  }

  line(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0;
    let y = y0;
    for (;;) {
      this.set(x, y, c);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
  }

  disc(cx: number, cy: number, r: number, c: RGB): void {
    for (let y = -r; y <= r; y++) {
      for (let x = -r; x <= r; x++) {
        if (x * x + y * y <= r * r) this.set(cx + x, cy + y, c);
      }
    }
  }

  // Filled polygon from a list of [x, y] corners (scanline fill).
  poly(points: Array<[number, number]>, c: RGB): void {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of points) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    for (let y = Math.max(0, minY); y <= Math.min(H - 1, maxY); y++) {
      const xs: number[] = [];
      for (let i = 0; i < points.length; i++) {
        const [x0, y0] = points[i];
        const [x1, y1] = points[(i + 1) % points.length];
        if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
          xs.push(Math.round(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0)));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.max(0, xs[k]); x <= Math.min(W - 1, xs[k + 1]); x++) {
          this.set(x, y, c);
        }
      }
    }
  }

  // Outlined rectangle (1px border).
  frame(x: number, y: number, w: number, h: number, c: RGB): void {
    this.hline(x, y, w, c);
    this.hline(x, y + h - 1, w, c);
    this.vline(x, y, h, c);
    this.vline(x + w - 1, y, h, c);
  }
}

// ---------------------------------------------------------------------------
// Bitmap text (glyphs from tools/glyphs.json)
// ---------------------------------------------------------------------------

type Glyph = [number, number, number, number, string]; // advance, top, w, h, bits64
type GlyphSet = Record<string, Glyph>;

const GLYPHS = JSON.parse(
  readFileSync(new URL("./tools/glyphs.json", import.meta.url), "utf8"),
) as Record<string, Record<string, GlyphSet>>;

function glyphSet(weight: "regular" | "bold", size: number): GlyphSet {
  return GLYPHS[weight][String(size)];
}

function textWidth(text: string, weight: "regular" | "bold", size: number): number {
  const set = glyphSet(weight, size);
  let w = 0;
  for (const ch of text) {
    const g = set[ch];
    if (g) w += g[0];
  }
  return w;
}

function drawText(
  cv: Canvas,
  x: number,
  baseline: number,
  text: string,
  weight: "regular" | "bold",
  size: number,
  color: RGB,
): number {
  const set = glyphSet(weight, size);
  let cx = x;
  for (const ch of text) {
    const g = set[ch];
    if (!g) continue;
    const [advance, top, w, h, bits64] = g;
    if (w > 0 && h > 0) {
      const bytes = Buffer.from(bits64, "base64");
      const rowBytes = Math.ceil(w / 8);
      for (let gy = 0; gy < h; gy++) {
        for (let gx = 0; gx < w; gx++) {
          const byte = bytes[gy * rowBytes + Math.floor(gx / 8)];
          if (byte & (0x80 >> (gx % 8))) cv.set(cx + gx, baseline + top + gy, color);
        }
      }
    }
    cx += advance;
  }
  return cx - x;
}

function drawTextCentred(
  cv: Canvas,
  cx: number,
  baseline: number,
  text: string,
  weight: "regular" | "bold",
  size: number,
  color: RGB,
): void {
  drawText(cv, cx - Math.floor(textWidth(text, weight, size) / 2), baseline, text, weight, size, color);
}

// Greedy word wrap; returns the lines.
function wrap(text: string, weight: "regular" | "bold", size: number, maxW: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    const trial = cur ? cur + " " + word : word;
    if (textWidth(trial, weight, size) <= maxW || !cur) {
      cur = trial;
    } else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawPara(
  cv: Canvas,
  x: number,
  firstBaseline: number,
  text: string,
  weight: "regular" | "bold",
  size: number,
  maxW: number,
  leading: number,
  color: RGB,
): void {
  const lines = wrap(text, weight, size, maxW);
  lines.forEach((line, i) => {
    drawText(cv, x, firstBaseline + i * leading, line, weight, size, color);
  });
}

// ---------------------------------------------------------------------------
// Page layout
// ---------------------------------------------------------------------------

const M = 40; // side margin
const CW = W - 2 * M; // 944 content width

function rule(cv: Canvas, y: number, thick: number): void {
  cv.hline(M, y, CW, INK, thick);
}

function kicker(cv: Canvas, x: number, baseline: number, text: string): void {
  drawText(cv, x, baseline, text, "bold", 15, RED);
}

function draw(): Canvas {
  const cv = new Canvas();

  // --- masthead ------------------------------------------------------------
  cv.hline(M, 30, CW, INK, 2);
  drawTextCentred(cv, W / 2, 106, "THE SATURDAY GLOBE", "bold", 64, INK);
  drawText(cv, M, 134, "VOL. I - No. 339", "bold", 15, INK);
  const price = "PRICE: ONE IMAGE";
  drawText(cv, W - M - textWidth(price, "bold", 15), 134, price, "bold", 15, INK);
  cv.hline(M, 144, CW, INK, 3);
  cv.hline(M, 150, CW, INK, 1);
  drawTextCentred(
    cv,
    W / 2,
    180,
    "SATURDAY, 5 DECEMBER 2026 - THE DAY IN FIVE STORIES",
    "bold",
    22,
    INK,
  );
  rule(cv, 194, 1);

  // --- lead story: F-16 down in the Strait of Hormuz ------------------------
  kicker(cv, M, 232, "LEAD - STRAIT OF HORMUZ");
  drawText(cv, M, 278, "JET DOWN IN THE GULF", "bold", 36, INK);
  drawText(cv, M, 310, "F-16 crashes near Iran; pilot rescued by drone boat", "bold", 22, NAVY);

  // Illustration panel: sky, sun, sea, diving jet, rescue boat.
  const px = M;
  const py = 326;
  const pw = 560;
  const ph = 174;
  cv.fillRect(px, py, pw, 94, SKY);
  cv.fillRect(px, py + 94, pw, ph - 94, SEA);
  cv.disc(px + 470, py + 42, 26, GOLD); // sun
  cv.disc(px + 470, py + 42, 20, [226, 178, 90]);
  // diving jet, side profile: nose right, swept wing, tail fin
  cv.poly(
    [
      [px + 118, py + 52],
      [px + 288, py + 70],
      [px + 292, py + 78],
      [px + 122, py + 62],
    ],
    INK,
  ); // fuselage
  cv.poly(
    [
      [px + 176, py + 60],
      [px + 216, py + 92],
      [px + 238, py + 92],
      [px + 204, py + 58],
    ],
    INK,
  ); // wing
  cv.poly(
    [
      [px + 132, py + 54],
      [px + 122, py + 28],
      [px + 142, py + 52],
    ],
    INK,
  ); // tail fin
  // waves
  for (let i = 0; i < 5; i++) {
    const wy = py + 108 + i * 14;
    for (let x = px + 8; x < px + pw - 40; x += 46) {
      cv.line(x, wy, x + 22, wy - 5, WHITE);
      cv.line(x + 22, wy - 5, x + 30, wy, WHITE);
    }
  }
  // rescue boat: hull + mast + flag
  cv.poly(
    [
      [px + 350, py + 138],
      [px + 470, py + 138],
      [px + 452, py + 162],
      [px + 368, py + 162],
    ],
    WHITE,
  );
  cv.vline(px + 410, py + 104, 36, WHITE, 3);
  cv.poly(
    [
      [px + 413, py + 104],
      [px + 448, py + 112],
      [px + 413, py + 120],
    ],
    RED,
  );
  // solid band behind the caption so no wave line strikes through it
  cv.fillRect(px, py + 150, 340, 24, SEA);
  drawText(cv, px + 12, py + 166, "The Strait of Hormuz, Saturday.", "regular", 15, WHITE);

  // Deck text, right of the illustration.
  drawPara(
    cv,
    624,
    352,
    "A US F-16 went down in the Strait of Hormuz on Saturday. Its pilot was rescued by a drone boat. Iran said another American jet shot it down; Washington has not said what brought the jet down.",
    "regular",
    18,
    360,
    26,
    INK,
  );
  rule(cv, 516, 1);

  // --- middle row: two stories ---------------------------------------------
  // Left: Gambia votes.
  kicker(cv, M, 560, "AFRICA - BANJUL");
  drawText(cv, M, 596, "GAMBIA VOTES", "bold", 28, INK);
  drawPara(
    cv,
    M,
    628,
    "Gambians voted for president as Adama Barrow seeks a third term, after protests over jobs and risky boat journeys to Europe.",
    "regular",
    18,
    460,
    26,
    INK,
  );
  // ballot-box strip
  const by = 694;
  cv.fillRect(M, by, 460, 56, SAND);
  cv.fillRect(M + 24, by + 14, 74, 34, NAVY); // box
  cv.fillRect(M + 40, by + 10, 42, 8, WHITE); // ballot paper, sunk into the slot
  cv.line(M + 46, by + 16, M + 54, by + 20, RED);
  cv.line(M + 54, by + 20, M + 70, by + 12, RED);
  cv.fillRect(M + 24, by + 14, 74, 4, INK); // slot
  drawText(cv, M + 120, by + 34, "Ballots counted at dusk", "regular", 15, INK);

  // Right: Tianwen-2 samples an asteroid.
  const rx = 524;
  kicker(cv, rx, 560, "SPACE - DEEP SPACE");
  drawText(cv, rx, 596, "ASTEROID, SAMPLED", "bold", 28, INK);
  drawPara(
    cv,
    rx,
    628,
    "China's Tianwen-2 collected samples from asteroid Kamo'oalewa, the smallest body ever sampled. The material is due back on Earth in 2027.",
    "regular",
    18,
    460,
    26,
    INK,
  );
  // space strip
  cv.fillRect(rx, by, 460, 56, INK);
  for (const [sx, sy] of [
    [rx + 30, by + 10],
    [rx + 90, by + 40],
    [rx + 200, by + 14],
    [rx + 320, by + 44],
    [rx + 420, by + 12],
  ] as Array<[number, number]>) {
    cv.disc(sx, sy, 2, WHITE);
  }
  cv.disc(rx + 60, by + 28, 16, GREY); // asteroid
  cv.disc(rx + 54, by + 22, 4, [90, 94, 98]);
  cv.disc(rx + 66, by + 34, 3, [90, 94, 98]);
  cv.fillRect(rx + 130, by + 20, 26, 14, GOLD); // probe body
  cv.fillRect(rx + 104, by + 16, 24, 4, GOLD); // panel
  cv.fillRect(rx + 104, by + 34, 24, 4, GOLD); // panel
  cv.line(rx + 156, by + 27, rx + 176, by + 27, GOLD);
  drawText(cv, rx + 200, by + 34, "Tianwen-2 at Kamo'oalewa", "regular", 15, WHITE);

  rule(cv, 772, 1);

  // --- bottom row: three short stories --------------------------------------
  const cols: Array<{
    x: number;
    kick: string;
    head: string;
    body: string;
    icon: (x: number, y: number) => void;
  }> = [
    {
      x: M,
      kick: "ASIA - PAKISTAN",
      head: "SIEGE IN BALOCHISTAN",
      body: "Gunmen killed eight and seized hostages at Pakistan's Reko Diq mine; two Australians among them.",
      icon: (x, y) => {
        cv.poly(
          [
            [x, y + 36],
            [x + 26, y + 6],
            [x + 52, y + 36],
          ],
          [110, 96, 78],
        );
        cv.poly(
          [
            [x + 34, y + 36],
            [x + 62, y + 14],
            [x + 90, y + 36],
          ],
          [140, 126, 106],
        );
        cv.disc(x + 26, y + 6, 3, WHITE);
      },
    },
    {
      x: 363,
      kick: "ECONOMY - WASHINGTON",
      head: "JOBS FLAT IN AMERICA",
      body: "US employers shed 6,000 jobs in November; the jobless rate eased to 4.0%.",
      icon: (x, y) => {
        const bars: Array<[number, number]> = [
          [0, 18],
          [22, 26],
          [44, 12],
          [66, 30],
        ];
        for (const [dx, h] of bars) {
          cv.fillRect(x + dx, y + 36 - h, 16, h, NAVY);
        }
        cv.line(x, y + 36, x + 88, y + 36, INK);
        cv.line(x + 66, y + 2, x + 88, y + 10, RED);
        cv.line(x + 88, y + 10, x + 82, y + 10, RED);
        cv.line(x + 88, y + 10, x + 88, y + 16, RED);
      },
    },
    {
      x: 686,
      kick: "SPORT - ABU DHABI",
      head: "HADJAR ON POLE",
      body: "Isack Hadjar took his first Formula One pole at the season-ending Abu Dhabi Grand Prix.",
      icon: (x, y) => {
        cv.vline(x, y, 36, INK, 2);
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 4; c++) {
            if ((r + c) % 2 === 0) cv.fillRect(x + 4 + c * 10, y + r * 11, 10, 11, INK);
          }
        }
        cv.frame(x + 4, y, 40, 33, INK);
      },
    },
  ];

  for (const col of cols) {
    col.icon(col.x, 788);
    kicker(cv, col.x, 850, col.kick);
    drawText(cv, col.x, 878, col.head, "bold", 22, INK);
    drawPara(cv, col.x, 906, col.body, "regular", 15, 298, 22, INK);
  }

  // --- footer ----------------------------------------------------------------
  rule(cv, 968, 1);
  drawTextCentred(
    cv,
    W / 2,
    994,
    "Sources: Reuters, AP, AFP | All events 5 December 2026 | Entered on make.fun - make.fun/r/0ene8b3q",
    "regular",
    15,
    INK,
  );

  return cv;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
mkdirSync(outDir, { recursive: true });
const png = encodePng(W, H, draw().buf);
const outPath = join(outDir, "entry.png");
writeFileSync(outPath, png);
console.error(`wrote ${outPath}: ${png.length} bytes, ${W}x${H}`);
