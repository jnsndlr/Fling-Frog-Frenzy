import * as THREE from 'three';

// ==============================================================================
// Painted bank grass, after Fling-Frog's groundPainter.ts: warped blotch-noise
// moss posterised into four flat bands, a dry-patch tone, then a sward of short
// fanned grass tufts stamped over it. Baked once into a seamless tile (all
// noise is periodic, tufts wrap across the edges) and repeated over the bank.
// ==============================================================================

const SIZE = 512;
const MOSS = [0x2f4520, 0x3a5327, 0x46612d, 0x537034];
const DRY = [0x444628, 0x55552f, 0x676539, 0x7a7642];
const GRASS_GREEN = ['#3d5a27', '#4b6c2e', '#5a7e35', '#6b913e', '#83a74b'];
const GRASS_DRY = ['#5f6034', '#77733f', '#8f864d', '#a39659'];
const rgb = h => [(h >> 16) & 255, (h >> 8) & 255, h & 255];

function hash(ix, iy, s) {
  const h = Math.sin(ix * 127.1 + iy * 311.7 + s * 74.7) * 43758.5453;
  return h - Math.floor(h);
}
/** Value noise that tiles every `p` lattice cells. */
function pnoise(x, y, p, s) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const w = i => ((i % p) + p) % p;
  const a = hash(w(ix), w(iy), s), b = hash(w(ix + 1), w(iy), s);
  const c = hash(w(ix), w(iy + 1), s), d = hash(w(ix + 1), w(iy + 1), s);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function pfbm(u, v, p, s) {
  return 0.5 * pnoise(u * p, v * p, p, s) + 0.3 * pnoise(u * p * 2, v * p * 2, p * 2, s + 11)
    + 0.2 * pnoise(u * p * 4, v * p * 4, p * 4, s + 23);
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function paintTuft(g, x, y, palette, tone, span, rand, scale) {
  const count = 4 + Math.floor(rand() * 4);
  const blades = Array.from({ length: count }, () => ({ order: rand(), spread: rand() * 2 - 1 }))
    .sort((a, b) => a.order - b.order);
  for (const { order, spread } of blades) {
    const lean = spread * 0.55 + (rand() - 0.5) * 0.3;
    const h = scale * (0.45 + 0.5 * rand()), w = scale * (0.09 + rand() * 0.06);
    const bx0 = x + spread * scale * 0.17;
    const sx = Math.sin(lean), cy = Math.cos(lean);
    const tx = bx0 + sx * h, ty = y - cy * h, bx = bx0 + sx * h * 0.95, by = y - cy * h * 0.45;
    g.fillStyle = palette[tone + Math.min(span - 1, Math.floor(order * span))];
    g.beginPath();
    g.moveTo(bx0 - w / 2, y);
    g.quadraticCurveTo(bx - w * 0.3, by, tx, ty);
    g.quadraticCurveTo(bx + w * 0.3, by, bx0 + w / 2, y);
    g.closePath();
    g.fill();
  }
}

let _tex = null;
export function bankGrassTexture() {
  if (_tex) return _tex;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const g = canvas.getContext('2d');
  const img = g.createImageData(SIZE, SIZE);
  const moss = MOSS.map(rgb), dryR = DRY.map(rgb);
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    const u = i / SIZE, v = j / SIZE;
    const warp = pfbm(u, v, 2, 11);
    const blotch = pfbm(u + 0.12 * warp, v - 0.1 * warp, 4, 23);
    const mottle = pnoise(u * 14, v * 14, 14, 37);
    const level = Math.min(3.999, Math.max(0, (blotch * 0.72 + mottle * 0.28 - 0.18) * 6.2));
    const band = Math.floor(level), next = Math.min(3, band + 1);
    const edge = band === next ? 0 : smooth(0.8, 1, level - band);
    const dry = 0.7 * smooth(-0.06, 0.16, pfbm(u, v, 1, 41) - 0.55);
    const o = (j * SIZE + i) * 4;
    for (let c = 0; c < 3; c++) {
      const m = moss[band][c] + (moss[next][c] - moss[band][c]) * edge;
      const d = dryR[band][c] + (dryR[next][c] - dryR[band][c]) * edge;
      img.data[o + c] = m + (d - m) * dry;
    }
    img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // Sward: jittered grid of tufts, drawn row by row; each stamped 9× so it wraps.
  const rand = mulberry32(0x7e1d), CELL = 16, n = SIZE / CELL;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (rand() < 0.12) continue;
    const x = (c + rand()) * CELL, y = (r + rand()) * CELL;
    const dryHere = pfbm(x / SIZE, y / SIZE, 1, 41) > 0.6;
    const pal = dryHere ? GRASS_DRY : GRASS_GREEN, span = pal.length - 2;
    const tone = Math.floor(rand() * 3), scale = 18 + rand() * 12, seed = rand() * 1e9;
    for (const ox of [-SIZE, 0, SIZE]) for (const oy of [-SIZE, 0, SIZE]) {
      if (x + ox < -40 || x + ox > SIZE + 40 || y + oy < -10 || y + oy > SIZE + 40) continue;
      paintTuft(g, x + ox, y + oy, pal, tone, span, mulberry32(seed), scale);
    }
  }
  _tex = new THREE.CanvasTexture(canvas);
  _tex.colorSpace = THREE.SRGBColorSpace;
  _tex.wrapS = _tex.wrapT = THREE.RepeatWrapping;
  _tex.anisotropy = 8;
  return _tex;
}
