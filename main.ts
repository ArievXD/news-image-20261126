// news-image-20261126 — "THE WORLD IN ONE DAY"
// A one-day newspaper infographic for Thursday, 26 November 2026.
// Renders a 1024x1024 RGB PNG (entry.png) with Node 22 stdlib only.
// No network at render time. Deterministic: same input always yields the
// same bytes.
//
// ARCHITECTURE (built from scratch for this entry):
// - Filled-outline polygon font: every glyph is a set of closed outline
//   contours (octagons, rectangles, diamonds, and hand-traced polygons),
//   rasterised with a nonzero-winding scanline filler. Nothing here is a
//   stroke list, a dot matrix, or an em-grid path engine.
// - The font is drawn onto a 2x supersampled RGB canvas, then box-downsampled
//   to 1024x1024, which gives smooth stems and curves.
// - PNG is encoded by hand: CRC32 table, per-scanline filter choice
//   (None vs Up, picked by the smaller absolute byte sum), zlib deflate.
//
// The world in one day: Cairo tanker blast (lead), US tariffs, Ras Tanura,
// Shenzhou-24 / Tiangong, Savasleyka. See RESEARCH.md for sources.

import { writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || HERE;

// ---------------------------------------------------------------------------
// CRC32 (IEEE) and PNG encoding
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

// rgb: Uint8Array of w*h*3. Returns a complete PNG buffer.
function encodePng(rgb, w, h) {
  const stride = w * 3;
  const raw = Buffer.alloc((stride + 1) * h);
  const prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const row = rgb.subarray(y * stride, (y + 1) * stride);
    // Filter 0 (None): the raw row. Filter 2 (Up): row minus previous row.
    let sumNone = 0;
    let sumUp = 0;
    for (let i = 0; i < stride; i++) {
      const b0 = row[i];
      const s0 = b0 >= 128 ? b0 - 256 : b0;
      sumNone += s0 < 0 ? -s0 : s0;
      const d = (b0 - prev[i]) & 0xff;
      const sd = d >= 128 ? d - 256 : d;
      sumUp += sd < 0 ? -sd : sd;
    }
    const off = y * (stride + 1);
    if (sumUp < sumNone) {
      raw[off] = 2;
      for (let i = 0; i < stride; i++) raw[off + 1 + i] = (row[i] - prev[i]) & 0xff;
    } else {
      raw[off] = 0;
      raw.set(row, off + 1);
    }
    prev.set(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type 2 = RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Canvas: 2x supersampled RGB buffer, box-downsampled to 1024x1024.
// ---------------------------------------------------------------------------
const SS = 2; // supersample factor
const W = 1024;
const H = 1024;
const BW = W * SS;
const BH = H * SS;
const canvas = new Uint8ClampedArray(BW * BH * 3);

const PAPER = [248, 244, 233];
const INK = [24, 24, 24];
const RED = [178, 34, 27];
const NAVY = [31, 42, 68];
const WHITE = [255, 255, 255];
const GREY = [110, 104, 92];

function fillCanvas(rgb) {
  for (let i = 0; i < BW * BH; i++) {
    canvas[i * 3] = rgb[0];
    canvas[i * 3 + 1] = rgb[1];
    canvas[i * 3 + 2] = rgb[2];
  }
}

// Axis-aligned filled rectangle. Coordinates are in 1024-space.
function fillRect(x, y, w, h, rgb) {
  const x0 = Math.max(0, Math.round(x * SS));
  const y0 = Math.max(0, Math.round(y * SS));
  const x1 = Math.min(BW, Math.round((x + w) * SS));
  const y1 = Math.min(BH, Math.round((y + h) * SS));
  for (let yy = y0; yy < y1; yy++) {
    let p = (yy * BW + x0) * 3;
    for (let xx = x0; xx < x1; xx++) {
      canvas[p] = rgb[0];
      canvas[p + 1] = rgb[1];
      canvas[p + 2] = rgb[2];
      p += 3;
    }
  }
}

function hrule(x, y, w, thick, rgb) {
  fillRect(x, y, w, thick, rgb);
}

// Box-downsample the 2x canvas to a 1024x1024 RGB buffer.
function downsample() {
  const out = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const p = ((y * SS + dy) * BW + (x * SS + dx)) * 3;
          r += canvas[p];
          g += canvas[p + 1];
          b += canvas[p + 2];
        }
      }
      const n = SS * SS;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Filled-outline polygon font.
// Coordinates are in font units: em = 100, baseline y = 0, cap height 70,
// x-height 48, descender -26. y points UP in font space.
// A contour is an array of [x, y] points (a closed polygon), or a hole
// object { h: 1, p: [...] }. Holes are marked explicitly; winding is
// normalised at load time so overlapping solids union and holes cut.
// ---------------------------------------------------------------------------
function oct(x0, y0, x1, y1) {
  const c = Math.max(2, Math.min(7, Math.floor(Math.min(x1 - x0, y1 - y0) / 4)));
  return [
    [x0 + c, y1],
    [x1 - c, y1],
    [x1, y1 - c],
    [x1, y0 + c],
    [x1 - c, y0],
    [x0 + c, y0],
    [x0, y0 + c],
    [x0, y1 - c],
  ];
}
function hole(pts) {
  return { h: 1, p: pts };
}
function octH(x0, y0, x1, y1) {
  return hole(oct(x0, y0, x1, y1));
}
function rct(x0, y0, x1, y1) {
  return [
    [x0, y1],
    [x1, y1],
    [x1, y0],
    [x0, y0],
  ];
}
function dia(cx, cy, r) {
  return [
    [cx, cy + r],
    [cx + r, cy],
    [cx, cy - r],
    [cx - r, cy],
  ];
}

// Build a filled outline from a centreline polyline (y up) with a constant
// half stroke width. Used for the spiral glyphs (S, s, 6) whose hand-traced
// single contours pinch at the middle. Returns one closed polygon: the
// left offset chain followed by the reversed right offset chain.
function strokeOutline(spine, half) {
  const left = [];
  const right = [];
  for (let i = 0; i < spine.length; i++) {
    const [x, y] = spine[i];
    const [px, py] = spine[Math.max(0, i - 1)];
    const [nx, ny] = spine[Math.min(spine.length - 1, i + 1)];
    let dx = nx - px;
    let dy = ny - py;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const ox = -dy * half;
    const oy = dx * half;
    left.push([x + ox, y + oy]);
    right.push([x - ox, y - oy]);
  }
  return [...left, ...right.reverse()];
}

const FONT = {
  A: { w: 78, c: [[[2, 0], [28, 70], [50, 70], [76, 0], [64, 0], [57, 20], [21, 20], [14, 0]], hole([[31, 32], [47, 32], [39, 58]])] },
  B: { w: 64, c: [[[6, 0], [6, 70], [40, 70], [58, 62], [58, 46], [50, 38], [58, 30], [58, 8], [40, 0]], octH(17, 42, 47, 59), octH(17, 11, 47, 31)] },
  C: { w: 62, c: [[[58, 62], [48, 70], [26, 70], [10, 58], [6, 36], [10, 14], [26, 0], [48, 0], [58, 8], [58, 18], [46, 18], [38, 12], [26, 12], [18, 20], [16, 36], [18, 52], [26, 60], [38, 64], [46, 58], [58, 52]]] },
  D: { w: 66, c: [[[6, 0], [6, 70], [38, 70], [58, 58], [62, 36], [58, 14], [38, 0]], octH(17, 11, 51, 59)] },
  E: { w: 62, c: [[[6, 0], [6, 70], [56, 70], [56, 59], [17, 59], [17, 41], [48, 41], [48, 30], [17, 30], [17, 11], [58, 11], [58, 0]]] },
  F: { w: 58, c: [[[6, 0], [6, 70], [56, 70], [56, 59], [17, 59], [17, 41], [48, 41], [48, 30], [17, 30], [17, 0]]] },
  G: { w: 64, c: [[[58, 62], [48, 70], [26, 70], [10, 58], [6, 36], [10, 14], [26, 0], [48, 0], [58, 8], [58, 34], [38, 34], [38, 24], [48, 24], [46, 18], [38, 12], [26, 12], [18, 20], [16, 36], [18, 52], [26, 60], [38, 64], [46, 58], [58, 52]]] },
  H: { w: 62, c: [[[6, 0], [6, 70], [17, 70], [17, 41], [45, 41], [45, 70], [56, 70], [56, 0], [45, 0], [45, 30], [17, 30], [17, 0]]] },
  I: { w: 23, c: [rct(6, 0, 17, 70)] },
  J: { w: 62, c: [[[58, 70], [58, 20], [54, 8], [40, 0], [22, 0], [14, 6], [14, 16], [24, 16], [28, 11], [38, 11], [44, 16], [47, 24], [47, 70]]] },
  K: { w: 60, c: [[[6, 0], [6, 70], [17, 70], [17, 40], [40, 70], [53, 70], [28, 36], [54, 0], [41, 0], [17, 28], [17, 0]]] },
  L: { w: 60, c: [[[6, 0], [6, 70], [17, 70], [17, 11], [56, 11], [56, 0]]] },
  M: { w: 78, c: [[[6, 0], [6, 70], [20, 70], [39, 22], [58, 70], [72, 70], [72, 0], [61, 0], [61, 48], [46, 12], [32, 48], [17, 48], [17, 0]]] },
  N: { w: 78, c: [[[6, 0], [6, 70], [20, 70], [61, 16], [61, 70], [72, 70], [72, 0], [58, 0], [17, 54], [17, 0]]] },
  O: { w: 78, c: [oct(6, 0, 72, 70), octH(17, 11, 61, 59)] },
  P: { w: 62, c: [[[6, 0], [6, 70], [40, 70], [58, 60], [58, 44], [40, 34], [17, 34], [17, 0]], octH(17, 45, 47, 59)] },
  Q: { w: 78, c: [oct(6, 0, 72, 70), octH(17, 11, 61, 59), [[62, 14], [78, -2], [74, -4], [56, 10]]] },
  R: { w: 64, c: [[[6, 0], [6, 70], [40, 70], [58, 60], [58, 44], [40, 34], [17, 34], [17, 0]], octH(17, 45, 47, 59), [[28, 34], [42, 34], [58, 0], [46, 0], [28, 24]]] },
  S: { w: 62, c: [strokeOutline([[48, 59], [36, 64], [22, 64], [12, 57], [7, 46], [11, 35], [22, 30], [36, 26], [49, 21], [55, 13], [51, 7], [40, 6], [25, 6], [13, 11], [9, 18]], 5)] },
  T: { w: 68, c: [[[6, 59], [6, 70], [62, 70], [62, 59], [40, 59], [40, 0], [28, 0], [28, 59]]] },
  U: { w: 68, c: [[[6, 70], [6, 14], [12, 4], [24, 0], [44, 0], [56, 4], [62, 14], [62, 70], [51, 70], [51, 16], [46, 11], [22, 11], [17, 16], [17, 70]]] },
  V: { w: 80, c: [[[2, 70], [14, 70], [34, 16], [54, 16], [66, 70], [78, 70], [44, 0], [24, 0]]] },
  W: { w: 88, c: [[[2, 70], [14, 70], [30, 0], [18, 0]], [[30, 0], [42, 0], [56, 44], [44, 44]], [[44, 44], [56, 44], [70, 0], [58, 0]], [[58, 0], [70, 0], [86, 70], [74, 70]]] },
  X: { w: 78, c: [[[6, 70], [20, 70], [39, 38], [58, 70], [72, 70], [46, 30], [72, 0], [58, 0], [39, 32], [20, 0], [6, 0], [32, 38]]] },
  Y: { w: 68, c: [[[6, 70], [20, 70], [34, 40], [48, 70], [62, 70], [39, 28], [39, 0], [28, 0], [28, 28]]] },
  Z: { w: 68, c: [[[6, 59], [6, 70], [62, 70], [62, 64], [20, 11], [62, 11], [62, 0], [6, 0], [6, 6], [48, 59]]] },
  a: { w: 48, c: [oct(6, 2, 44, 48), octH(16, 12, 33, 38), rct(34, 0, 44, 48)] },
  b: { w: 56, c: [rct(6, 0, 16, 70), oct(16, 2, 52, 48), octH(26, 12, 42, 38)] },
  c: { w: 50, c: [[[46, 42], [38, 48], [22, 48], [10, 40], [6, 26], [10, 12], [22, 0], [38, 0], [46, 6], [46, 14], [36, 14], [30, 8], [22, 8], [15, 14], [13, 26], [15, 38], [22, 44], [30, 46], [36, 42], [46, 36]]] },
  d: { w: 48, c: [oct(6, 2, 42, 48), octH(16, 12, 32, 38), rct(32, 0, 42, 70)] },
  e: { w: 50, c: [[[44, 26], [40, 44], [30, 48], [16, 48], [8, 40], [6, 26], [6, 22], [10, 10], [22, 0], [36, 0], [46, 6], [46, 14], [36, 14], [28, 9], [18, 9], [14, 14], [13, 22]], octH(16, 30, 36, 40)] },
  f: { w: 44, c: [[[40, 70], [30, 70], [22, 64], [20, 56], [20, 48], [10, 48], [10, 38], [20, 38], [20, 0], [30, 0], [30, 38], [40, 38], [40, 48], [30, 48], [30, 54], [32, 60], [36, 60]]] },
  g: { w: 48, c: [oct(6, 2, 44, 48), octH(16, 12, 34, 38), rct(34, -26, 44, 48), [[34, -26], [44, -26], [44, -16], [18, -16], [18, -4], [8, -4], [8, -26]]] },
  h: { w: 48, c: [rct(6, 0, 16, 70), [[16, 48], [28, 48], [40, 40], [44, 28], [44, 0], [34, 0], [34, 26], [30, 36], [22, 38], [16, 36]]] },
  i: { w: 22, c: [rct(6, 0, 16, 48), dia(11, 60, 6)] },
  j: { w: 48, c: [[[44, 48], [44, 6], [40, -18], [30, -26], [18, -26], [12, -20], [12, -12], [20, -12], [24, -16], [32, -16], [34, -8], [34, 48]], dia(39, 60, 6)] },
  k: { w: 46, c: [rct(6, 0, 16, 70), [[16, 28], [30, 48], [42, 48], [24, 26], [42, 0], [30, 0], [16, 20]]] },
  l: { w: 22, c: [rct(6, 0, 16, 70)] },
  m: { w: 60, c: [rct(6, 0, 16, 48), [[16, 48], [26, 48], [34, 42], [36, 30], [36, 0], [26, 0], [26, 28], [22, 36], [16, 36]], [[36, 48], [46, 48], [54, 42], [56, 30], [56, 0], [46, 0], [46, 28], [42, 36], [36, 36]]] },
  n: { w: 48, c: [rct(6, 0, 16, 48), [[16, 48], [28, 48], [40, 40], [44, 28], [44, 0], [34, 0], [34, 26], [30, 36], [22, 38], [16, 36]]] },
  o: { w: 56, c: [oct(6, 2, 50, 48), octH(16, 12, 40, 38)] },
  p: { w: 48, c: [oct(6, 2, 44, 48), octH(16, 12, 34, 38), rct(6, -26, 16, 48)] },
  q: { w: 48, c: [oct(6, -26, 44, 20), octH(16, -16, 34, 10), rct(34, -26, 44, 48)] },
  r: { w: 44, c: [rct(6, 0, 16, 48), [[16, 48], [28, 48], [38, 42], [40, 34], [40, 26], [30, 26], [30, 36], [24, 38], [16, 36]]] },
  s: { w: 46, c: [strokeOutline([[33, 42], [25, 46], [15, 46], [8, 41], [5, 34], [9, 25], [17, 21], [26, 19], [35, 15], [39, 10], [36, 6], [27, 5], [17, 5], [9, 8], [6, 14]], 4.5)] },
  t: { w: 48, c: [rct(20, 0, 30, 62), rct(10, 38, 44, 48), rct(30, 0, 42, 10)] },
  u: { w: 50, c: [[[6, 48], [6, 10], [10, 4], [20, 0], [32, 0], [40, 4], [44, 10], [44, 48], [34, 48], [34, 12], [30, 9], [20, 9], [16, 12], [16, 48]]] },
  v: { w: 52, c: [[[2, 48], [12, 48], [24, 14], [36, 14], [48, 48], [38, 48], [30, 0], [20, 0]]] },
  w: { w: 66, c: [[[2, 48], [12, 48], [22, 0], [12, 0]], [[22, 0], [32, 0], [42, 34], [32, 34]], [[32, 34], [42, 34], [52, 0], [42, 0]], [[42, 0], [52, 0], [62, 48], [52, 48]]] },
  x: { w: 50, c: [[[6, 48], [16, 48], [25, 28], [34, 48], [44, 48], [29, 22], [44, 0], [34, 0], [25, 20], [16, 0], [6, 0], [21, 24]]] },
  y: { w: 52, c: [[[2, 48], [12, 48], [24, 14], [36, 14], [48, 48], [38, 48], [30, 4], [26, -26], [16, -26], [22, -10], [20, 0]]] },
  z: { w: 50, c: [[[6, 40], [6, 48], [44, 48], [44, 42], [16, 8], [44, 8], [44, 0], [6, 0], [6, 6], [34, 40]]] },
  0: { w: 64, c: [oct(6, 0, 58, 70), octH(17, 11, 47, 59)] },
  1: { w: 50, c: [rct(34, 0, 46, 70), [[34, 70], [20, 58], [20, 48], [34, 58]]] },
  2: { w: 56, c: [[[8, 48], [10, 60], [20, 70], [40, 70], [50, 62], [48, 46], [40, 40], [40, 54], [34, 60], [24, 60], [16, 54], [14, 46]], [[48, 50], [16, 8], [24, 0], [54, 38]], rct(8, 0, 48, 11)] },
  3: { w: 60, c: [[[14, 70], [44, 70], [56, 60], [56, 46], [48, 38], [56, 30], [56, 8], [44, 0], [14, 0], [14, 11], [36, 11], [44, 16], [44, 26], [38, 32], [20, 32], [20, 42], [38, 42], [44, 48], [44, 56], [36, 60], [14, 60]]] },
  4: { w: 62, c: [rct(32, 0, 44, 70), rct(6, 28, 56, 40), [[32, 70], [44, 70], [18, 40], [6, 40]]] },
  5: { w: 62, c: [rct(8, 59, 56, 70), rct(8, 40, 18, 59), [[18, 40], [44, 40], [56, 32], [56, 12], [46, 2], [20, 2], [10, 10], [10, 20], [20, 20], [26, 12], [38, 12], [44, 17], [44, 26], [38, 31], [18, 31]]] },
  6: { w: 58, c: [oct(6, 2, 52, 48), octH(16, 12, 42, 38), strokeOutline([[45, 66], [38, 63], [30, 58], [22, 52], [15, 47]], 6)] },
  7: { w: 62, c: [[[6, 59], [6, 70], [56, 70], [56, 62], [24, 0], [12, 0]]] },
  8: { w: 58, c: [[[28, 70], [44, 70], [56, 60], [56, 48], [48, 38], [56, 28], [56, 10], [44, 0], [12, 0], [0, 10], [0, 28], [8, 38], [0, 48], [0, 60], [12, 70]], octH(14, 44, 42, 60), octH(14, 10, 42, 28)] },
  9: { w: 58, c: [oct(6, 22, 52, 70), octH(16, 32, 42, 60), [[40, 22], [52, 22], [52, 4], [46, 0], [36, 0], [40, 6], [40, 12]]] },
  " ": { w: 28, c: [] },
  ".": { w: 22, c: [dia(11, 6, 6)] },
  ",": { w: 22, c: [[[5, 6], [17, 6], [17, 0], [14, -16], [8, -16], [10, -8], [5, -2]]] },
  ":": { w: 22, c: [dia(11, 44, 6), dia(11, 14, 6)] },
  ";": { w: 22, c: [dia(11, 44, 6), [[5, 6], [17, 6], [17, 0], [14, -16], [8, -16], [10, -8], [5, -2]]] },
  "'": { w: 26, c: [[[14, 70], [20, 70], [12, 48], [6, 48]]] },
  '"': { w: 40, c: [[[10, 70], [16, 70], [8, 48], [2, 48]], [[30, 70], [36, 70], [28, 48], [22, 48]]] },
  "!": { w: 22, c: [rct(6, 28, 16, 70), dia(11, 12, 6)] },
  "?": { w: 52, c: [[[20, 70], [38, 70], [48, 62], [48, 52], [44, 44], [34, 38], [34, 28], [24, 28], [24, 36], [34, 40], [38, 44], [38, 52], [36, 58], [30, 60], [20, 60], [16, 64], [16, 68]], dia(29, 12, 6)] },
  "-": { w: 52, c: [rct(6, 30, 46, 40)] },
  "—": { w: 68, c: [rct(4, 30, 64, 40)] },
  "–": { w: 62, c: [rct(6, 30, 56, 40)] },
  "(": { w: 44, c: [[[40, 70], [30, 70], [18, 58], [14, 36], [18, 14], [30, 2], [40, 2], [30, 10], [24, 16], [22, 36], [24, 56], [30, 62]]] },
  ")": { w: 44, c: [[[6, 70], [16, 70], [28, 58], [32, 36], [28, 14], [16, 2], [6, 2], [16, 10], [22, 16], [24, 36], [22, 56], [16, 62]]] },
  "/": { w: 54, c: [[[34, 70], [42, 70], [20, 0], [12, 0]]] },
  "%": { w: 56, c: [oct(4, 44, 26, 70), octH(10, 50, 20, 64), oct(28, 0, 50, 26), octH(34, 6, 44, 20), [[40, 70], [48, 70], [14, 0], [6, 0]]] },
  $: { w: 62, c: [strokeOutline([[48, 59], [36, 64], [22, 64], [12, 57], [7, 46], [11, 35], [22, 30], [36, 26], [49, 21], [55, 13], [51, 7], [40, 6], [25, 6], [13, 11], [9, 18]], 6), rct(26, -6, 32, 76)] },
  "+": { w: 52, c: [rct(6, 30, 46, 40), rct(18, 18, 28, 52)] },
  "=": { w: 52, c: [rct(6, 26, 46, 34), rct(6, 44, 46, 52)] },
  "•": { w: 22, c: [dia(11, 30, 7)] },
  "°": { w: 28, c: [oct(6, 56, 22, 70), octH(10, 60, 18, 66)] },
};

// ---------------------------------------------------------------------------
// Winding normalisation + glyph rasteriser (nonzero rule).
// Every solid contour is forced to the same winding as the glyph's first
// contour; every hole is forced to the opposite winding. That makes
// overlapping solids union and holes cut, whatever order the points were
// written in.
// ---------------------------------------------------------------------------
function contourPoints(ct) {
  return Array.isArray(ct) ? ct : ct.p;
}
function contourIsHole(ct) {
  return !Array.isArray(ct) && !!ct.h;
}
function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

// Precompute each glyph's edges in font units, with normalised winding.
// Edge: [x1, y1, x2, y2], y up.
const EDGES = {};
const BBOX = {};
for (const ch of Object.keys(FONT)) {
  const g = FONT[ch];
  const edges = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const baseSign = g.c.length ? Math.sign(signedArea(contourPoints(g.c[0]))) || 1 : 1;
  for (const ct of g.c) {
    let pts = contourPoints(ct);
    const want = contourIsHole(ct) ? -baseSign : baseSign;
    if (Math.sign(signedArea(pts)) !== want) pts = [...pts].reverse();
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      if (x1 === x2 && y1 === y2) continue;
      edges.push([x1, y1, x2, y2]);
      minX = Math.min(minX, x1, x2);
      minY = Math.min(minY, y1, y2);
      maxX = Math.max(maxX, x1, x2);
      maxY = Math.max(maxY, y1, y2);
    }
  }
  EDGES[ch] = edges;
  BBOX[ch] = edges.length ? [minX, minY, maxX, maxY] : [0, 0, 0, 0];
}

function glyphOf(ch) {
  return FONT[ch] || FONT["?"];
}

// Draw one glyph. ox = left edge in 1024-space, oy = baseline in 1024-space,
// size = em size in 1024-space px. rgb = [r, g, b].
function drawGlyph(ch, ox, oy, size, rgb) {
  const edges = EDGES[ch] || EDGES["?"];
  if (!edges.length) return;
  const s = (size / 100) * SS; // buffer px per font unit
  const bx = ox * SS;
  const by = oy * SS; // baseline in buffer coords (y down)
  const [minX, minY, maxX, maxY] = BBOX[ch] || BBOX["?"];
  const row0 = Math.max(0, Math.floor(by - maxY * s));
  const row1 = Math.min(BH - 1, Math.ceil(by - minY * s));
  // Buffer-space edges, y down: Y = by - y*s. Direction flips with the flip.
  const bedges = [];
  for (const [x1, y1, x2, y2] of edges) {
    const X1 = bx + x1 * s;
    const Y1 = by - y1 * s;
    const X2 = bx + x2 * s;
    const Y2 = by - y2 * s;
    if (Y1 === Y2) continue; // horizontal edges never cross a scanline centre
    bedges.push([X1, Y1, X2, Y2, Y2 > Y1 ? 1 : -1]);
  }
  for (let r = row0; r <= row1; r++) {
    const cy = r + 0.5;
    const xs = [];
    for (const [X1, Y1, X2, Y2, dir] of bedges) {
      if ((Y1 <= cy && cy < Y2) || (Y2 <= cy && cy < Y1)) {
        xs.push([X1 + ((cy - Y1) * (X2 - X1)) / (Y2 - Y1), dir]);
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a[0] - b[0]);
    let winding = 0;
    for (let i = 0; i + 1 < xs.length; i++) {
      winding += xs[i][1];
      if (winding !== 0) {
        const xa = Math.max(0, Math.ceil(xs[i][0]));
        const xb = Math.min(BW, Math.ceil(xs[i + 1][0]));
        let p = (r * BW + xa) * 3;
        for (let xx = xa; xx < xb; xx++) {
          canvas[p] = rgb[0];
          canvas[p + 1] = rgb[1];
          canvas[p + 2] = rgb[2];
          p += 3;
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Text engine
// ---------------------------------------------------------------------------
function textWidth(str, size, tracking = 0) {
  let w = 0;
  for (const ch of str) w += glyphOf(ch).w * (size / 100) + tracking;
  return str.length ? w - tracking : 0;
}

function drawText(x, y, str, size, rgb, tracking = 0) {
  let cx = x;
  for (const ch of str) {
    drawGlyph(ch, cx, y, size, rgb);
    cx += glyphOf(ch).w * (size / 100) + tracking;
  }
  return cx;
}

function drawCentered(cx, y, str, size, rgb, tracking = 0) {
  drawText(cx - textWidth(str, size, tracking) / 2, y, str, size, rgb, tracking);
}

function wrapText(str, size, maxW, tracking = 0) {
  const words = str.split(" ");
  const lines = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (textWidth(t, size, tracking) <= maxW || !cur) {
      cur = t;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------------------
// Page layout — "THE WORLD IN ONE DAY", 1024x1024, margin 46.
// Content is laid out top-down with a y cursor; every section advances it.
// ---------------------------------------------------------------------------
const MX = 46;
const CW = W - 2 * MX;
const CX = W / 2;

const STORIES = [
  {
    kicker: "TRADE",
    head: "US HITS 14 PARTNERS WITH NEW TARIFFS",
    body: "Washington proposed duties on 14 partners after an eight-month probe into excess factory capacity. China faces 20%, rising to 40% if the trade truce fails; the EU faces 15%.",
  },
  {
    kicker: "GULF",
    head: "SMOKE OVER RAS TANURA AFTER HOUTHI CLAIM",
    body: "Yemen's Houthis said they struck Saudi Arabia's biggest refinery. Satellite images showed a huge plume of black smoke; the coalition said it shot down four drones and Brent rose above $93.",
  },
  {
    kicker: "SPACE",
    head: "FIRST PAKISTANI ASTRONAUT REACHES TIANGONG",
    body: "Shenzhou-24 launched on Wednesday and docked hours later. Muhammad Zeeshan Ali, 40, is the first Pakistani in orbit and the first foreign astronaut aboard Tiangong.",
  },
  {
    kicker: "WAR",
    head: "KYIV SAYS FIVE RUSSIAN JETS HIT AT SAVASLEYKA",
    body: "Ukraine said three MiG-31s and two Su-34s were hit at Savasleyka air base, east of Moscow, in strikes on 24 November and overnight into Wednesday. Kyiv said the damage was still being assessed.",
  },
];

const ALSO = [
  ["CHESS", "Gukesh and Sindarov drew game two in 20 moves; the title match is level at 1-1."],
  ["BANGLADESH", "Garment pay rises 36%, but unions say it is too little and blocked highways."],
  ["INDONESIA", "At least 13 dead and 13 still trapped after a flood at a West Java gold mine."],
];

const DEK =
  "A fuel tanker overturned and exploded on the Ring Road in Warraq on Wednesday evening, engulfing dozens of cars in flames.";

function render() {
  fillCanvas(PAPER);
  let y = 36;

  // Top rule + nameplate.
  hrule(MX, y, CW, 2, INK);
  y += 5;
  drawCentered(CX, y + 52, "THE WORLD IN ONE DAY", 54, INK, 1);
  y += 60;

  // Date line.
  drawText(MX, y + 20, "VOL. I — No. 331", 16, GREY);
  drawCentered(CX, y + 20, "THURSDAY, 26 NOVEMBER 2026", 21, INK, 1);
  const rightLabel = "ONE DAY, ONE PAGE";
  drawText(W - MX - textWidth(rightLabel, 16), y + 20, rightLabel, 16, GREY);
  y += 28;

  // Double rule.
  hrule(MX, y, CW, 5, INK);
  y += 7;
  hrule(MX, y, CW, 2, INK);
  y += 10;

  // Kicker.
  drawCentered(CX, y + 19, "CAIRO — RING ROAD DISASTER", 20, RED, 3);
  y += 28;

  // Lead headline, two lines.
  drawCentered(CX, y + 58, "TANKER BLAST KILLS 31", 60, INK);
  y += 64;
  drawCentered(CX, y + 58, "ON CAIRO RING ROAD", 60, INK);
  y += 68;

  // Dek, centred.
  const dekLines = wrapText(DEK, 23, CW);
  for (const ln of dekLines) {
    drawCentered(CX, y + 23, ln, 23, INK);
    y += 29;
  }
  y += 8;

  // Stat band.
  const bandY = y;
  fillRect(MX, bandY, CW, 74, NAVY);
  const stats = [
    ["31", "KILLED"],
    ["21", "INJURED"],
    ["27", "VEHICLES BURNED"],
    ["39", "AMBULANCES SENT"],
  ];
  const cellW = CW / 4;
  for (let i = 0; i < 4; i++) {
    const cx = MX + cellW * (i + 0.5);
    drawCentered(cx, bandY + 38, stats[i][0], 38, WHITE);
    drawCentered(cx, bandY + 62, stats[i][1], 15, WHITE, 1);
    if (i > 0) fillRect(MX + cellW * i - 1, bandY + 12, 1, 50, PAPER);
  }
  y = bandY + 74 + 10;
  hrule(MX, y, CW, 2, INK);
  y += 14;

  // Support stories: kicker + headline on one line, body below.
  for (const s of STORIES) {
    let cx = drawText(MX, y + 26, s.kicker + " — ", 26, RED);
    drawText(cx, y + 26, s.head, 26, INK);
    y += 32;
    const lines = wrapText(s.body, 20, CW);
    for (const ln of lines) {
      drawText(MX, y + 20, ln, 20, INK);
      y += 25;
    }
    y += 10;
  }

  // Also today.
  drawText(MX, y + 18, "ALSO TODAY", 17, RED, 2);
  y += 24;
  for (const [label, text] of ALSO) {
    let cx = drawText(MX, y + 19, "• ", 19, RED);
    cx = drawText(cx, y + 19, label + " — ", 19, RED);
    drawText(cx, y + 19, text, 19, INK);
    y += 22;
  }
  y += 6;

  // Footer.
  hrule(MX, y, CW, 2, INK);
  y += 6;
  drawCentered(CX, y + 16, "THE WORLD IN ONE DAY — THURSDAY, 26 NOVEMBER 2026", 15, GREY);
  y += 22;

  return y;
}

function main() {
  const endY = render();
  if (endY > 1000) throw new Error("layout overflow: final y = " + endY);
  const rgb = downsample();
  const png = encodePng(rgb, W, H);
  writeFileSync(join(OUT_DIR, "entry.png"), png);
  console.log("entry.png written: " + png.length + " bytes, final y = " + endY);
}

main();
