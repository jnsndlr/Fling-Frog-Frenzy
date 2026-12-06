import * as THREE from 'three';
import { fxSkip } from './fxQuality.js';

// LAVA FX — 3D effects for stone pads in the lava theme (both off in the marsh):
//  * Bubbles: molten domes swell up out of the lava around a pad while it is hot
//    (someone standing on it, or still cooling), then collapse. More and faster as it heats.
//  * Debris: when a pad burns through, its stone breaks into chunks that tip, drift apart
//    and sink into the lava, glowing hotter as they go under.
// One InstancedMesh each, fixed pools, no per-frame allocation.

const BUBBLES = 192;
const CHUNKS = 96;
const CHUNKS_PER_PAD = 8;
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const _e = new THREE.Euler();

export class LavaFx {
  constructor(pond, lilyPads) {
    this.pond = pond;
    this.pads = lilyPads;
    this.group = new THREE.Group();
    this.group.name = 'LavaFx';
    this.glow = { value: 1.2 };
    this.ember = { value: new THREE.Color('#ff6a1a') };

    // Bubbles: bright molten body with a darker cooling skin on top and a hot rim.
    const bMat = new THREE.MeshStandardMaterial({ color: '#3a0c04', roughness: 0.35, metalness: 0 });
    bMat.onBeforeCompile = (sh) => {
      sh.uniforms.uGlow = this.glow; sh.uniforms.uEmber = this.ember;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aLife;\nvarying float vLife;\nvarying float vUp;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLife = aLife; vUp = position.y;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uGlow;\nuniform vec3 uEmber;\nvarying float vLife;\nvarying float vUp;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float rim = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));
        float skin = smoothstep(0.5, 1.0, vUp) * smoothstep(0.3, 0.8, vLife);  // cooling cap as it swells
        vec3 hot = mix(uEmber, vec3(1.0, 0.75, 0.3), 0.1 + 0.3 * (1.0 - vUp));
        totalEmissiveRadiance += hot * uGlow * (1.0 - skin * 0.7) * (0.55 + rim * 0.9);`);
    };
    bMat.customProgramCacheKey = () => 'lava-bubble';
    const bGeo = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2); // dome
    this.bLife = new THREE.InstancedBufferAttribute(new Float32Array(BUBBLES), 1).setUsage(THREE.DynamicDrawUsage);
    bGeo.setAttribute('aLife', this.bLife);
    this.bubbles = new THREE.InstancedMesh(bGeo, bMat, BUBBLES);
    this.bubbles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bubbles.frustumCulled = false;
    this.bubbles.count = 0;
    this.group.add(this.bubbles);
    this.b = Array.from({ length: BUBBLES }, () => ({ t: 1, life: 1, x: 0, z: 0, size: 0, pad: -1, ox: 0, oz: 0 }));
    this.bNext = 0;
    this.spawnAcc = new Float32Array(1024);

    // Chunks: flattened rock wedges with glowing undersides/cracks.
    const cMat = new THREE.MeshStandardMaterial({ color: '#2e2226', roughness: 0.9, metalness: 0, flatShading: true });
    cMat.onBeforeCompile = (sh) => {
      sh.uniforms.uEmber = this.ember;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;\nvarying float vLow;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow; vLow = 1.0 - smoothstep(-0.6, 0.6, position.y);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uEmber;\nvarying float vGlow;\nvarying float vLow;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += uEmber * vGlow * (0.05 + vLow * vLow * 0.9);`);
    };
    cMat.customProgramCacheKey = () => 'lava-chunk';
    const cGeo = new THREE.DodecahedronGeometry(1, 0);
    this.cGlow = new THREE.InstancedBufferAttribute(new Float32Array(CHUNKS), 1).setUsage(THREE.DynamicDrawUsage);
    cGeo.setAttribute('aGlow', this.cGlow);
    this.chunks = new THREE.InstancedMesh(cGeo, cMat, CHUNKS);
    this.chunks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.chunks.frustumCulled = false;
    this.chunks.castShadow = true;
    this.chunks.count = 0;
    this.group.add(this.chunks);
    this.c = Array.from({ length: CHUNKS }, () => ({
      t: 9, x: 0, z: 0, y: 0, vx: 0, vz: 0, sx: 1, sy: 1, sz: 1, rx: 0, ry: 0, rz: 0, wx: 0, wz: 0, delay: 0,
    }));
    this.cNext = 0;
  }

  /** Throw chunks for a pad that just burnt through. */
  crumble(pad) {
    const r = pad.r, y0 = this.pond.waterLevel + 0.3; // rock boulders, mid-height of the stone pad
    for (let k = 0; k < CHUNKS_PER_PAD; k++) {
      const ch = this.c[this.cNext]; this.cNext = (this.cNext + 1) % CHUNKS;
      const a = k === 0 ? 0 : (k / (CHUNKS_PER_PAD - 1)) * Math.PI * 2 + Math.random() * 0.4;
      const d = k === 0 ? 0 : r * (k % 2 ? 0.7 : 0.45) + Math.random() * 0.1 * r;
      ch.x = pad.x + Math.cos(a) * d; ch.z = pad.z + Math.sin(a) * d; ch.y = y0;
      const sp = 0.25 + Math.random() * 0.5 + d * 0.3;
      ch.vx = Math.cos(a) * sp; ch.vz = Math.sin(a) * sp;
      const sz = r * (0.24 + Math.random() * 0.1);
      ch.sx = sz * (0.8 + Math.random() * 0.4); ch.sz = sz * (0.8 + Math.random() * 0.4); ch.sy = sz * (0.6 + Math.random() * 0.4);
      ch.rx = Math.random() * 6.28; ch.ry = Math.random() * 6.28; ch.rz = 0;
      ch.wx = (Math.random() - 0.5) * 2.4; ch.wz = (Math.random() - 0.5) * 2.4;
      ch.delay = Math.random() * 0.25 + (d / r) * 0.15; ch.t = -ch.delay;
    }
  }

  _spawnBubble(i, pad, heat) {
    if (fxSkip()) return;
    const bb = this.b[this.bNext]; this.bNext = (this.bNext + 1) % BUBBLES;
    const a = Math.random() * Math.PI * 2, d = pad.r * (1.02 + Math.random() * (0.25 + 0.25 * heat));
    bb.pad = i; bb.ox = Math.cos(a) * d; bb.oz = Math.sin(a) * d;
    bb.size = (0.08 + Math.random() * 0.14) * (0.7 + heat * 0.8) * Math.min(1.4, pad.r / 1.5 + 0.4);
    bb.life = 0.5 + Math.random() * 0.7 - heat * 0.2;
    bb.t = 0;
  }

  update(dt, theme) {
    const on = (theme.padStone > 0 || this.pads.anyStone) && theme.lavaMix > 0;
    this.glow.value = theme.bubbleGlow; this.ember.value.set(theme.emberColor);
    const pads = this.pads.pads;
    const wl = this.pond.waterLevel;

    // Bubbles
    if (on) {
      for (let i = 0; i < pads.length && i < this.spawnAcc.length; i++) {
        const p = pads[i];
        if (p.heat <= 0.01 || p.underTimer > 0) { this.spawnAcc[i] = 0; continue; }
        this.spawnAcc[i] += dt * (3 + 14 * p.heat * p.heat) * theme.padStone;
        while (this.spawnAcc[i] >= 1) { this.spawnAcc[i] -= 1; this._spawnBubble(i, p, p.heat); }
      }
    }
    let n = 0;
    for (const bb of this.b) {
      if (bb.t >= bb.life) continue;
      bb.t += dt;
      const k = bb.t / bb.life;
      if (k >= 1) continue;
      const p = pads[bb.pad];
      // swell slowly, then collapse fast (pop)
      const grow = k < 0.8 ? Math.sin(k / 0.8 * Math.PI / 2) : 1 - (k - 0.8) / 0.2;
      const s = bb.size * grow;
      _p.set(p.x + bb.ox, wl + 0.02 - s * 0.25, p.z + bb.oz);
      _s.set(s, s * (0.75 + 0.35 * k), s);
      _q.identity();
      this.bubbles.setMatrixAt(n, _m.compose(_p, _q, _s));
      this.bLife.setX(n, k);
      n++;
    }
    this.bubbles.count = n;
    this.bubbles.instanceMatrix.needsUpdate = true;
    this.bLife.needsUpdate = true;

    // Chunks
    n = 0;
    for (const ch of this.c) {
      if (ch.t >= 2.6) continue;
      ch.t += dt;
      if (ch.t < 0) { /* waiting: shown in place */ }
      else {
        const drag = Math.exp(-1.6 * dt);
        ch.vx *= drag; ch.vz *= drag;
        ch.x += ch.vx * dt; ch.z += ch.vz * dt;
        ch.rx += ch.wx * dt * Math.min(1, ch.t * 2); ch.rz += ch.wz * dt * Math.min(1, ch.t * 2);
        ch.y = wl + 0.3 - 0.08 * ch.t - 0.3 * ch.t * ch.t;
      }
      const t = Math.max(0, ch.t);
      _p.set(ch.x, ch.y, ch.z);
      _q.setFromEuler(_e.set(ch.rx, ch.ry, ch.rz));
      const fade = t > 2.2 ? 1 - (t - 2.2) / 0.4 : 1;
      _s.set(ch.sx * fade, ch.sy * fade, ch.sz * fade);
      this.chunks.setMatrixAt(n, _m.compose(_p, _q, _s));
      this.cGlow.setX(n, 0.6 + t * 0.5);
      n++;
    }
    this.chunks.count = n;
    this.chunks.instanceMatrix.needsUpdate = true;
    this.cGlow.needsUpdate = true;
  }
}
