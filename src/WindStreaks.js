import * as THREE from 'three';
import { FX } from './fxQuality.js';

// ==============================================================================
// WIND STREAKS — ported from Fling Frog (game/render/WindStreaks.ts): thin tapered air lines
// that draw themselves in along the wind, travel and drain away, some tying a little loop on
// the way. A few drift by in a lull; as a gust builds they pour in, longer, faster and brighter.
// All of them are one mesh of flat ribbons in the air around the camera target.
// ==============================================================================
export const STREAKS = {
  max: 56,
  rate: [2, 16],       // streaks/s in a lull, at a full gust
  box: 24,             // m, half-size of the area round the camera target
  height: [0.5, 4.5],  // m above the water
};
const SAMPLES = 16;
const rnd = (a, b) => a + Math.random() * (b - a);
const _pt = { x: 0, z: 0 };

export class WindStreaks {
  constructor(scene, waterLevel) {
    this.water = waterLevel;
    this.streaks = [];
    this.debt = 0;
    const verts = STREAKS.max * SAMPLES * 2;
    this.pos = new Float32Array(verts * 3);
    this.col = new Float32Array(verts * 4);
    const idx = [];
    for (let s = 0; s < STREAKS.max; s++) for (let i = 0; i < SAMPLES - 1; i++) {
      const a = (s * SAMPLES + i) * 2;
      idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(idx);
    g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.tint = new THREE.Color('#f4fbff');
    scene.add(this.mesh);
  }

  /** Over ice the air is white on white, so the lines turn a deeper blue. */
  setIce(on) { this.tint.set(on ? '#4f8fc9' : '#f4fbff'); }

  /**
   * `wind` = crosswind now (m/s, x/z), `lead` = the wind a moment from now (so a gust shows
   * before it pushes), `mean` = the sky's mean wind speed (0 = calm: no new lines).
   */
  update(dt, center, wind, lead, mean) {
    const v = Math.hypot(wind.x, wind.z);
    if (mean > 0 && v > 0) {
      // Sky.windAt runs from 0.55× the mean (lull) to 1.45× (full gust).
      const level = (s) => THREE.MathUtils.clamp((s / mean - 0.55) / 0.9, 0, 1);
      const gust = Math.max(level(v), 0.7 * level(Math.hypot(lead.x, lead.z)));
      const [lo, hi] = STREAKS.rate;
      this.debt = Math.min(4, this.debt + (lo + (hi - lo) * gust) * FX.k * dt);
      while (this.debt >= 1) {
        this.debt -= 1;
        if (this.streaks.length < STREAKS.max) this._spawn(center, wind.x / v, wind.z / v, v, gust);
      }
    }
    for (let i = this.streaks.length - 1; i >= 0; i--) {
      const s = this.streaks[i];
      s.age += dt;
      if (s.age * s.speed - s.len > s.path + s.loop) this.streaks.splice(i, 1);
    }
    this._draw();
  }

  clear() { this.streaks.length = 0; this.debt = 0; this.mesh.geometry.setDrawRange(0, 0); }

  _spawn(center, dx, dz, v, gust) {
    const speed = 5 + v * 2.4;
    const path = speed * rnd(1.0, 1.8);
    const curlR = rnd(0.4, 0.8);
    const curl = Math.random() < (gust > 0.4 ? 0.5 : 0.25);
    const x = center.x + rnd(-STREAKS.box, STREAKS.box), z = center.z + rnd(-STREAKS.box, STREAKS.box);
    this.streaks.push({
      // Start upwind so the line crosses the spot it was aimed at.
      x: x - dx * path * 0.45, z: z - dz * path * 0.45, y: this.water + rnd(...STREAKS.height),
      dx, dz, speed, path,
      len: rnd(2.5, 5.5) + 3.5 * gust,
      age: 0,
      amp: rnd(0.25, 0.6), freq: rnd(0.55, 1.0), phase: rnd(0, Math.PI * 2),
      curlAt: curl ? path * rnd(0.35, 0.65) : -1, curlR, curlDir: Math.random() < 0.5 ? -1 : 1,
      loop: curl ? Math.PI * 2 * curlR : 0,
      width: rnd(0.09, 0.16) + 0.08 * gust,
      alpha: rnd(0.34, 0.5) + 0.3 * gust,
    });
  }

  /** Point `d` m along a streak's path (loop included). */
  _at(s, d) {
    if (s.loop > 0 && d > s.curlAt) {
      if (d < s.curlAt + s.loop) {
        this._base(s, s.curlAt);
        const th = (d - s.curlAt) / s.curlR, r = s.curlR, k = s.curlDir;
        const px = -s.dz * k, pz = s.dx * k;
        // Circle tangent to the path at the loop's start, bulging to one side.
        _pt.x += px * r - px * r * Math.cos(th) + s.dx * r * Math.sin(th);
        _pt.z += pz * r - pz * r * Math.cos(th) + s.dz * r * Math.sin(th);
        return _pt;
      }
      d -= s.loop;
    }
    return this._base(s, d);
  }

  _base(s, d) {
    const w = s.amp * Math.sin(d * s.freq + s.phase);
    _pt.x = s.x + s.dx * d - s.dz * w;
    _pt.z = s.z + s.dz * d + s.dx * w;
    return _pt;
  }

  _draw() {
    const P = this.pos, C = this.col, { r, g, b } = this.tint;
    const cx = _cx, cz = _cz;
    let n = 0;
    for (const s of this.streaks) {
      const total = s.path + s.loop;
      const head = Math.min(total, s.age * s.speed);
      const tail = Math.max(0, s.age * s.speed - s.len);
      const shown = head - tail;
      if (shown < 0.2) continue;
      for (let i = 0; i < SAMPLES; i++) {
        const p = this._at(s, tail + shown * i / (SAMPLES - 1));
        cx[i] = p.x; cz[i] = p.z;
      }
      // Fades in as it draws on, out as it drains off the end.
      const alpha = s.alpha * Math.min(1, shown / (s.len * 0.6));
      for (let i = 0; i < SAMPLES; i++) {
        const a = Math.max(0, i - 1), e = Math.min(SAMPLES - 1, i + 1);
        let nx = -(cz[e] - cz[a]), nz = cx[e] - cx[a];
        const nl = Math.hypot(nx, nz) || 1;
        // Thin tail, fuller just behind the head, pointed tip.
        const half = 0.5 * s.width * Math.sin(Math.PI * Math.pow(i / (SAMPLES - 1), 0.7)) / nl;
        const v = (n * SAMPLES + i) * 2;
        for (let side = 0; side < 2; side++) {
          const k = side ? -half : half, o = v + side;
          P[o * 3] = cx[i] + nx * k; P[o * 3 + 1] = s.y; P[o * 3 + 2] = cz[i] + nz * k;
          C[o * 4] = r; C[o * 4 + 1] = g; C[o * 4 + 2] = b; C[o * 4 + 3] = alpha;
        }
      }
      n++;
    }
    const geo = this.mesh.geometry;
    geo.setDrawRange(0, n * (SAMPLES - 1) * 6);
    if (!n) return;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
  }
}

const _cx = new Float32Array(SAMPLES), _cz = new Float32Array(SAMPLES);
