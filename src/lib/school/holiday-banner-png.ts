// Server-only greeting-card photo: renders a real PNG (1200x630) with no
// image dependencies. Gmail/phones cannot open SVG attachments or data-URI
// SVG images, so the holiday email must carry a PNG (CID-inline + attached).
import { deflateSync } from "node:zlib";
import type { HolidayOccasion } from "./holiday-wishes.ts";

// Compact 5x7 bitmap font (rows top-to-bottom, '#' = ink).
const FONT: Record<string, string[]> = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".####", "#....", "#....", "#....", "#....", "#....", ".####"],
  D: ["###..", "#..#.", "#...#", "#...#", "#...#", "#..#.", "###.."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  G: [".####", "#....", "#....", "#.###", "#...#", "#...#", ".###."],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "#####"],
  J: ["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
  Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
  X: ["#...#", ".#.#.", "..#..", "..#..", "..#..", ".#.#.", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
  a: [".....", ".....", ".####", "....#", ".####", "#...#", ".####"],
  b: ["#....", "#....", "####.", "#...#", "#...#", "#...#", "####."],
  c: [".....", ".....", ".####", "#....", "#....", "#....", ".####"],
  d: ["....#", "....#", ".####", "#...#", "#...#", "#...#", ".####"],
  e: [".....", ".....", ".###.", "#...#", "#####", "#....", ".###."],
  f: ["..##.", ".#...", ".#...", "####.", ".#...", ".#...", ".#..."],
  g: [".....", ".####", "#...#", "#...#", ".####", "....#", ".###."],
  h: ["#....", "#....", "####.", "#...#", "#...#", "#...#", "#...#"],
  i: ["..#..", ".....", ".##..", "..#..", "..#..", "..#..", ".###."],
  j: ["...#.", ".....", "..##.", "...#.", "...#.", "...#.", ".##.."],
  k: ["#....", "#....", "#..#.", "#.#..", "##...", "#.#..", "#..#."],
  l: [".##..", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
  m: [".....", ".....", "##.#.", "#.#.#", "#.#.#", "#...#", "#...#"],
  n: [".....", ".....", "####.", "#...#", "#...#", "#...#", "#...#"],
  o: [".....", ".....", ".###.", "#...#", "#...#", "#...#", ".###."],
  p: [".....", "####.", "#...#", "#...#", "####.", "#....", "#...."],
  q: [".....", ".####", "#...#", "#...#", ".####", "....#", "....#"],
  r: [".....", ".....", "#.##.", "##..#", "#....", "#....", "#...."],
  s: [".....", ".....", ".####", "#....", ".###.", "....#", "####."],
  t: [".#...", ".#...", "####.", ".#...", ".#...", ".#...", "..##."],
  u: [".....", ".....", "#...#", "#...#", "#...#", "#..##", ".##.#"],
  v: [".....", ".....", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
  w: [".....", ".....", "#...#", "#.#.#", "#.#.#", "#.#.#", ".#.#."],
  x: [".....", ".....", "#...#", ".#.#.", "..#..", ".#.#.", "#...#"],
  y: [".....", "#...#", "#...#", "#...#", ".####", "....#", ".###."],
  z: [".....", ".....", "#####", "...#.", "..#..", ".#...", "#####"],
  "0": [".###.", "#..##", "#.#.#", "##..#", "#...#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  "3": ["#####", "...#.", "..#..", "...#.", "....#", "#...#", ".###."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": ["..#..", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", "..#..", "..#..", "..#.."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".#..."],
  "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
  "'": ["..#..", "..#..", ".#...", ".....", ".....", ".....", "....."],
  ".": [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
  ",": [".....", ".....", ".....", ".....", ".##..", "..#..", ".#..."],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  "&": [".#...", "#.#..", "#.#..", ".#...", "#.#.#", "#..#.", ".##.#"],
  ":": [".....", ".##..", ".##..", ".....", ".##..", ".##..", "....."],
  "(": ["...#.", "..#..", ".#...", ".#...", ".#...", "..#..", "...#."],
  ")": [".#...", "..#..", "...#.", "...#.", "...#.", "..#..", ".#..."],
  "/": ["....#", "....#", "...#.", "..#..", ".#...", "#....", "#...."],
  "?": [".###.", "#...#", "....#", "..##.", "..#..", ".....", "..#.."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};

type RGB = [number, number, number];
const hex = (h: string): RGB => {
  const n = parseInt(h.replace("#", ""), 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [20, 83, 45];
};
const mix = (a: RGB, b: RGB, t: number): RGB => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

const SS = 3; // supersample factor, downscaled for smooth edges
const W = 1200, H = 630;

class Canvas {
  px: Uint8Array; w: number; h: number;
  constructor(w: number, h: number) { this.w = w; this.h = h; this.px = new Uint8Array(w * h * 3); }
  set(x: number, y: number, c: RGB, alpha = 1) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    if (alpha >= 1) { this.px[i] = c[0]; this.px[i + 1] = c[1]; this.px[i + 2] = c[2]; }
    else {
      this.px[i] = Math.round(this.px[i] + (c[0] - this.px[i]) * alpha);
      this.px[i + 1] = Math.round(this.px[i + 1] + (c[1] - this.px[i + 1]) * alpha);
      this.px[i + 2] = Math.round(this.px[i + 2] + (c[2] - this.px[i + 2]) * alpha);
    }
  }
  rect(x: number, y: number, w: number, h: number, c: RGB, alpha = 1) {
    for (let j = Math.max(0, y | 0); j < Math.min(this.h, y + h); j++)
      for (let i = Math.max(0, x | 0); i < Math.min(this.w, x + w); i++) this.set(i, j, c, alpha);
  }
  circle(cx: number, cy: number, r: number, c: RGB, alpha = 1) {
    for (let y = Math.max(0, cy - r | 0); y < Math.min(this.h, cy + r); y++)
      for (let x = Math.max(0, cx - r | 0); x < Math.min(this.w, cx + r); x++)
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) this.set(x, y, c, alpha);
  }
  triangle(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, c: RGB, alpha = 1) {
    const minX = Math.max(0, Math.min(x1, x2, x3) | 0), maxX = Math.min(this.w, Math.max(x1, x2, x3));
    const minY = Math.max(0, Math.min(y1, y2, y3) | 0), maxY = Math.min(this.h, Math.max(y1, y2, y3));
    const d = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3);
    if (!d) return;
    for (let y = minY; y < maxY; y++) for (let x = minX; x < maxX; x++) {
      const a = ((y2 - y3) * (x - x3) + (x3 - x2) * (y - y3)) / d;
      const b = ((y3 - y1) * (x - x3) + (x1 - x3) * (y - y3)) / d;
      if (a >= 0 && b >= 0 && a + b <= 1) this.set(x, y, c, alpha);
    }
  }
  text(str: string, cx: number, top: number, scale: number, c: RGB) {
    const advance = 6 * scale;
    let x = cx - (str.length * advance - scale) / 2;
    for (const ch of str) {
      const glyph = FONT[ch] ?? FONT["?"];
      for (let row = 0; row < 7; row++)
        for (let col = 0; col < 5; col++)
          if (glyph[row][col] === "#") this.rect(x + col * scale, top + row * scale, scale, scale, c);
      x += advance;
    }
  }
  downscale(f: number): Canvas {
    const out = new Canvas(this.w / f, this.h / f);
    for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) {
        const p = ((y * f + j) * this.w + x * f + i) * 3;
        r += this.px[p]; g += this.px[p + 1]; b += this.px[p + 2];
      }
      const n = f * f, o = (y * out.w + x) * 3;
      out.px[o] = Math.round(r / n); out.px[o + 1] = Math.round(g / n); out.px[o + 2] = Math.round(b / n);
    }
    return out;
  }
}

function motif(cv: Canvas, key: string, cx: number, cy: number, s: number) {
  const gold: RGB = [249, 199, 79], white: RGB = [255, 255, 255];
  if (key === "christmas" || key === "boxing-day") {
    // Christmas tree: layered triangles, trunk, star, baubles.
    cv.triangle(cx, cy - 95 * s, cx - 62 * s, cy - 10 * s, cx + 62 * s, cy - 10 * s, [22, 101, 52]);
    cv.triangle(cx, cy - 62 * s, cx - 82 * s, cy + 38 * s, cx + 82 * s, cy + 38 * s, [21, 128, 61]);
    cv.triangle(cx, cy - 24 * s, cx - 100 * s, cy + 82 * s, cx + 100 * s, cy + 82 * s, [22, 163, 74]);
    cv.rect(cx - 13 * s, cy + 82 * s, 26 * s, 30 * s, [120, 72, 20]);
    star(cv, cx, cy - 108 * s, 24 * s, gold);
    const baubles: Array<[number, number, RGB]> = [
      [-34, -34, [239, 68, 68]], [30, -18, gold], [-52, 22, gold],
      [48, 34, [239, 68, 68]], [0, 52, white], [-18, 66, [239, 68, 68]], [66, 66, gold],
    ];
    for (const [dx, dy, c] of baubles) cv.circle(cx + dx * s, cy + dy * s, 9 * s, c);
  } else if (key === "valentines" || key === "mothers-day-note") {
    // Heart via implicit curve.
    const r = 78 * s;
    for (let y = cy - r; y < cy + r; y++) for (let x = cx - r; x < cx + r; x++) {
      const nx = (x - cx) / (r * 0.92), ny = -(y - cy) / (r * 0.92) + 0.12;
      if ((nx * nx + ny * ny - 1) ** 3 - nx * nx * ny ** 3 <= 0) cv.set(x, y, [236, 72, 153]);
    }
  } else {
    star(cv, cx, cy, 82 * s, gold);
    cv.circle(cx, cy, 26 * s, white, 0.9);
  }
}
function star(cv: Canvas, cx: number, cy: number, r: number, c: RGB) {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / 5, rad = i % 2 ? r * 0.45 : r;
    pts.push([cx + rad * Math.cos(ang), cy + rad * Math.sin(ang)]);
  }
  for (let i = 1; i < 9; i++) cv.triangle(pts[0][0], pts[0][1], pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], c);
}

// --- PNG encoding (IHDR/IDAT/IEND, filter 0, zlib deflate) ---
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(cv: Canvas): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(cv.w, 0); ihdr.writeUInt32BE(cv.h, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const raw = Buffer.alloc(cv.h * (1 + cv.w * 3));
  for (let y = 0; y < cv.h; y++) {
    raw[y * (1 + cv.w * 3)] = 0;
    raw.set(cv.px.subarray(y * cv.w * 3, (y + 1) * cv.w * 3), y * (1 + cv.w * 3) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Greeting-card photo as PNG bytes (1200x630), safe to attach/inline in email. */
export function bannerPng(o: HolidayOccasion, school = "MUKUYU JUNIOR SECONDARY SCHOOL", motto = "Hard Work Pays"): Buffer {
  const cv = new Canvas(W * SS, H * SS);
  const c1 = hex(o.colors[0]), c2 = hex(o.colors[1]);
  for (let y = 0; y < cv.h; y++) for (let x = 0; x < cv.w; x++)
    cv.set(x, y, mix(c1, c2, (x / cv.w + y / cv.h) / 2));
  // Soft decorative circles + deterministic sparkle dots.
  cv.circle(1050 * SS, 90 * SS, 160 * SS, [255, 255, 255], 0.14);
  cv.circle(120 * SS, 560 * SS, 190 * SS, [255, 255, 255], 0.12);
  let seed = 42;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 90; i++)
    cv.circle(rand() * cv.w, rand() * cv.h, (2 + rand() * 3) * SS, [255, 247, 214], 0.55);
  // Gold double border.
  const gold: RGB = [201, 162, 39];
  for (const inset of [18, 28]) {
    const t = 3 * SS, a = inset * SS;
    cv.rect(a, a, cv.w - 2 * a, t, gold, 0.9);
    cv.rect(a, cv.h - a - t, cv.w - 2 * a, t, gold, 0.9);
    cv.rect(a, a, t, cv.h - 2 * a, gold, 0.9);
    cv.rect(cv.w - a - t, a, t, cv.h - 2 * a, gold, 0.9);
  }
  motif(cv, o.key, (W / 2) * SS, 168 * SS, SS);
  const fit = (str: string, maxScale: number) =>
    Math.max(3, Math.min(maxScale, Math.floor((1040 * SS) / (Math.max(1, str.length) * 6))));
  const headline = o.headline;
  const hs = fit(headline, 13 * SS);
  cv.text(headline, (W / 2) * SS + 2 * SS, 318 * SS + 2 * SS, hs, [0, 0, 0]); // shadow
  cv.text(headline, (W / 2) * SS, 318 * SS, hs, [255, 255, 255]);
  cv.text(school, (W / 2) * SS, 448 * SS, fit(school, 6 * SS), [255, 247, 214]);
  cv.text(motto || "Hard Work Pays", (W / 2) * SS, 522 * SS, fit(motto || "Hard Work Pays", 5 * SS), [255, 255, 255]);
  return encodePng(cv.downscale(SS));
}
