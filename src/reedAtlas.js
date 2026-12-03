/**
 * Painted bulrush strips. Each strip is a blade (or cattail stem / head) laid
 * out straight — tip at the top, base at the bottom — that Bulrushes wraps
 * along a bent centreline. They are painted per pixel with the lily pad
 * shader's recipe (warped streaks + blotches + light wash → posterised bands →
 * toned edge → brush grain) so the reeds share the pads' painterly look, but on
 * the CPU: the whole atlas is ~100k pixels and bakes once in a few ms.
 *
 * Shading is kept flat on purpose — no lit/shaded halves or rim falloff that
 * would read as a rounded 3D blade. Variation comes from mottling instead:
 * round blotches, dapples and speckled grain, like the rest of the pond.
 */

export const BULRUSH_TEXTURE = "proc_bulrush"

/** How strongly the baked mottling, speckles and grain show (0 = bare paint, 1 = full). */
export const GRAIN_OPACITY = 0.15

const STRIP_W = 32
const STRIP_H = 256
const GAP = 4
const ATLAS_W = 512
const ATLAS_H = 256


// Ported from Fling-Frog game/render/bulrushPainter.ts (TS types stripped).
const GREEN_A = { dark: "#2f5a2a", mid: "#4a7f32", light: "#6f9d3e", hi: "#a3c55a" }
const GREEN_B = { dark: "#2d5334", mid: "#3f7440", light: "#5f974a", hi: "#93bd62" }
const GREEN_C = { dark: "#294f40", mid: "#3a7454", light: "#5a9866", hi: "#8cba78" }
const TURNING = { dark: "#56652a", mid: "#86963a", light: "#b3b153", hi: "#dccf7a" }
const STRAW_A = { dark: "#76572c", mid: "#a4814a", light: "#c9a865", hi: "#ead391" }
const STRAW_B = { dark: "#664b29", mid: "#907042", light: "#b8955e", hi: "#d9c08a" }
const HEAD = { dark: "#361c0f", mid: "#552e17", light: "#774426", hi: "#9a643a" }
// The lava lake's burnt bank: charred grass, ash-grey stalks and dead-tree bark.
const CHAR_A = { dark: "#120e0c", mid: "#2a221d", light: "#4a3f37", hi: "#7a6c60" }
const CHAR_B = { dark: "#1a1614", mid: "#3a332e", light: "#625951", hi: "#958a7f" }
const ASH = { dark: "#4a4440", mid: "#78706a", light: "#a69d94", hi: "#d2cac0" }
const BARK = { dark: "#2a221e", mid: "#4e423a", light: "#77685c", hi: "#a08e7e" }
const EMBER = { dark: "#8a1a06", mid: "#e04a0c", light: "#ff8f1e", hi: "#ffdc72" }

const LEAF = {
  streaks: 0.4, blotch: 0.3, streakFreq: 9, levels: 5, edgeDark: 0.35, midrib: 0.03, grain: 0.16,
  mottle: 0.5, speckle: 0.5,
}

/** Strip order = atlas order. Bulrushes picks blades by these names. */
const STYLES = {
  greenA: { ...LEAF, ramp: GREEN_A, dry: STRAW_A, dryReach: 0.07 },
  greenB: { ...LEAF, ramp: GREEN_B, dry: STRAW_B, dryReach: 0.05 },
  greenC: { ...LEAF, ramp: GREEN_C, dry: STRAW_A, dryReach: 0.1 },
  turningA: { ...LEAF, ramp: GREEN_A, dry: TURNING, dryReach: 0.55 },
  turningB: { ...LEAF, ramp: TURNING, dry: STRAW_A, dryReach: 0.35 },
  strawA: { ...LEAF, ramp: STRAW_A, dry: STRAW_B, dryReach: 0.3, streaks: 0.55, mottle: 0.6 },
  strawB: { ...LEAF, ramp: STRAW_B, streaks: 0.55, blotch: 0.4, mottle: 0.65, speckle: 0.65 },
  stem: { ...LEAF, ramp: GREEN_A, streakFreq: 5, midrib: 0.08, spike: 0.14 },
  head: { ...LEAF, ramp: HEAD, streaks: 0.3, blotch: 0.5, streakFreq: 14, edgeDark: 0.4, midrib: 0, grain: 0.22,
    mottle: 0.6, speckle: 0.8 },
  // Scorched style. charA is still alight: ember tip, glowing root.
  charA: { ...LEAF, ramp: CHAR_A, dry: EMBER, dryReach: 0.1, underglow: 0.2, streaks: 0.5, mottle: 0.6 },
  charB: { ...LEAF, ramp: CHAR_B, dry: CHAR_A, dryReach: 0.4, streaks: 0.5 },
  ash: { ...LEAF, ramp: ASH, dry: CHAR_B, dryReach: 0.3, streaks: 0.55, mottle: 0.65, speckle: 0.65 },
  bark: { ...LEAF, ramp: BARK, streaks: 0.6, blotch: 0.4, streakFreq: 6, edgeDark: 0.5, midrib: 0, grain: 0.22,
    mottle: 0.6, speckle: 0.7, seams: 0.65 },
}

export const STRIP_NAMES = Object.keys(STYLES) 


/** Texture coordinates of each strip (tip = v0, base = v1), half-texel inset. */
export function stripUVs() {
  const out = {}
  STRIP_NAMES.forEach((name, i) => {
    const x = i * (STRIP_W + GAP)
    out[name] = {
      u0: (x + 0.5) / ATLAS_W, u1: (x + STRIP_W - 0.5) / ATLAS_W,
      v0: 0.5 / ATLAS_H, v1: (STRIP_H - 0.5) / ATLAS_H,
    }
  })
  return out
}

/** The soft ember dot that flickers on smouldering tips (a square cell after the strips). */
const GLOW_X = STRIP_NAMES.length * (STRIP_W + GAP)
const GLOW_SIZE = 32

export function glowUV() {
  return {
    u0: (GLOW_X + 0.5) / ATLAS_W, u1: (GLOW_X + GLOW_SIZE - 0.5) / ATLAS_W,
    v0: 0.5 / ATLAS_H, v1: (GLOW_SIZE - 0.5) / ATLAS_H,
  }
}

export function paintBulrushAtlas() {
  const canvas = document.createElement("canvas")
  canvas.width = ATLAS_W
  canvas.height = ATLAS_H
  const ctx = canvas.getContext("2d")
  const img = ctx.createImageData(ATLAS_W, ATLAS_H)
  STRIP_NAMES.forEach((name, i) => paintStrip(img, i * (STRIP_W + GAP), STYLES[name], i * 17.3 + 3))
  paintGlow(img)
  ctx.putImageData(img, 0, 0)
  return canvas
}

function paintGlow(img) {
  const hot = rampOf(EMBER)
  for (let py = 0; py < GLOW_SIZE; py++) {
    for (let px = 0; px < GLOW_SIZE; px++) {
      const r = Math.hypot(px + 0.5 - GLOW_SIZE / 2, py + 0.5 - GLOW_SIZE / 2) / (GLOW_SIZE / 2)
      const c = sampleRamp(hot, 1 - r * 0.9)
      const i = (py * ATLAS_W + GLOW_X + px) * 4
      img.data[i] = c[0]
      img.data[i + 1] = c[1]
      img.data[i + 2] = c[2]
      img.data[i + 3] = Math.round(255 * Math.max(0, 1 - r) ** 1.6)
    }
  }
}

function paintStrip(img, x0, s, seed) {
  const ramp = rampOf(s.ramp)
  const dry = s.dry ? rampOf(s.dry) : null
  const spike = rampOf(STRAW_A)
  const ember = rampOf(EMBER)
  const edgePx = 1.4 / STRIP_W
  for (let py = 0; py < STRIP_H; py++) {
    const y = py / (STRIP_H - 1)          // 0 = tip, 1 = base
    for (let px = 0; px < STRIP_W; px++) {
      const u = (px + 0.5) / STRIP_W      // 0 = lit (left) edge, 1 = shaded edge
      // Warp the paint field so strokes wander like wet brushwork.
      const wu = u + (fbm(u * 3, y * 4, seed + 1) - 0.5) * 0.25
      const wy = y + (fbm(u * 3 + 5, y * 4, seed + 2) - 0.5) * 0.05
      // Veins: tight across the blade, long along it.
      const st = fbm(wu * s.streakFreq, wy * 1.6, seed + 3) - 0.5
      const bl = fbm(wu * 2.5, wy * 7, seed + 4) - 0.5
      // Mottling: the strip is 8× taller than wide and lands on screen at
      // roughly that ratio, so ×8 along y keeps these blotches round.
      const mo = (fbm(u * 1.6, y * 13, seed + 8) - 0.5) + (noise(u * 4, y * 32, seed + 9) - 0.5) * 0.6
      const shade = (v) => {
        let c = sampleRamp(ramp, v)
        if (dry && s.dryReach) {
          // Ragged dry tip: the boundary wanders with the paint.
          const reach = s.dryReach * (1 + (bl + st + mo * 0.5) * 0.7)
          const d = 1 - smooth(reach * 0.55, reach, y)
          if (d > 0) c = mix(c, sampleRamp(dry, v), d)
        }
        if (s.spike && y < s.spike) c = mix(c, sampleRamp(spike, v), 1 - smooth(s.spike * 0.8, s.spike, y))
        if (s.underglow) c = mix(c, sampleRamp(ember, v * 0.8), 0.75 * smooth(1 - s.underglow * (1 + bl), 1, y))
        if (s.seams) {
          // Thin glowing seams along the grain, in patches, hotter toward the root.
          const seam = 1 - smooth(0.012, 0.035, Math.abs(st))
          const patch = smooth(0.5 - s.seams * 0.3, 0.5, fbm(u * 1.3, y * 9, seed + 12))
          c = mix(c, sampleRamp(ember, 0.35 + v * 0.6), seam * patch * (0.45 + 0.55 * y))
        }
        // A thin inked outline rather than a rounded falloff into the rim.
        const rim = Math.min(u, 1 - u)
        const edge = 1 - smooth(0.02, 0.1, rim)
        return mix(c, [c[0] * 0.6, c[1] * 0.64, c[2] * 0.62], edge * s.edgeDark)
      }
      // Flat light: only a whisper of side light and a slightly darker foot.
      const lit = (0.5 - u) * 0.06 + s.midrib * Math.exp(-(((u - 0.42) / 0.07) ** 2)) - 0.12 * y ** 3
      const base = 0.5 + st * s.streaks * 2 + bl * s.blotch * 2 + lit
      // Paint each pixel twice — bare, and with the mottling/speckles/grain —
      // then fade the textured one over the bare one by GRAIN_OPACITY.
      const plain = shade(posterize(clamp01(base), s.levels, 0.14))
      const textured = shade(posterize(clamp01(base + mo * s.mottle * 1.4), s.levels, 0.14))
      // Speckles: sparse flecks, a few texels across so they survive minification.
      const cell = hash(Math.floor(u * 6), Math.floor(y * 110), seed + 10)
      const fleck = cell > 0.93 ? -1 : cell < 0.04 ? 0.7 : 0
      // Grain: short strokes along the blade plus a fine isotropic tooth.
      const g = (noise(u * 30, y * 110, seed + 6) - 0.5) + (noise(u * 14, y * 110, seed + 7) - 0.5) * 0.8
      const k = 1 + g * s.grain + fleck * 0.18 * s.speckle
      const c = mix(plain, [textured[0] * k, textured[1] * k, textured[2] * k], GRAIN_OPACITY)
      const a = smooth(0, edgePx, u) * smooth(0, edgePx, 1 - u)
      const i = (py * ATLAS_W + x0 + px) * 4
      img.data[i] = clamp255(c[0] * k)
      img.data[i + 1] = clamp255(c[1] * k)
      img.data[i + 2] = clamp255(c[2] * k)
      img.data[i + 3] = Math.round(a * 255)
    }
  }
}

// ── Paint helpers (mirrors lilyPad.frag) ────────────────────────────────────

function posterize(v, levels, soft) {
  const f = v * levels
  const band = Math.floor(f)
  return (band + smooth(0.5 - soft, 0.5 + soft, f - band)) / levels
}

const rampOf = (r) => [hex(r.dark), hex(r.mid), hex(r.light), hex(r.hi)]

function sampleRamp(r, v) {
  let c = mix(r[0], r[1], smooth(0, 0.36, v))
  c = mix(c, r[2], smooth(0.36, 0.7, v))
  return mix(c, r[3], smooth(0.7, 1, v))
}

function hex(h) {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const mix = (a, b, t) =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const clamp01 = (v) => Math.min(0.999, Math.max(0, v))
const clamp255 = (v) => Math.min(255, Math.max(0, Math.round(v)))
function smooth(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

function hash(x, y, s) {
  const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453
  return h - Math.floor(h)
}

function noise(x, y, s) {
  const ix = Math.floor(x), iy = Math.floor(y)
  const fx = x - ix, fy = y - iy
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy)
  const a = hash(ix, iy, s), b = hash(ix + 1, iy, s)
  const c = hash(ix, iy + 1, s), d = hash(ix + 1, iy + 1, s)
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
}

function fbm(x, y, s) {
  return 0.5 * noise(x, y, s) + 0.3 * noise(x * 2.03, y * 2.03, s + 11) + 0.2 * noise(x * 4.1, y * 4.1, s + 23)
}
