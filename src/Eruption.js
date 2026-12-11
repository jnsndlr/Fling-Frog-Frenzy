import * as THREE from 'three';
import { fxSkip } from './fxQuality.js';
import { BILLBOARD_VS, FIRE_FS, BURN_NOISE } from './FrogBurn.js';

// ERUPTION — the marsh heating up over the 3-round match, and boiling over into lava only when
// the slot rolls the Eruption twist (Modifiers.js, `lava`):
//   Round 1: plain pond.
//   Round 2: the water starts boiling at 0:45 (party modes: 2:00). Steam, bubbles round ridden pads. No lava.
//   Round 3: starts boiling. Without the twist that's all (a hot, boiling final round).
//            With it: 30 s in (party modes: 5 s), a vent opens every 5 s (6 in all) with a screen shake,
//            each pouring lava that spreads from it; a fire sweeps round the shore and burns
//            the reeds. 30 s after the first vent the whole pond is lava (exactly the tuned lava theme) and stays so.
// Leaves the lava front reaches go up in flames after 1.5 s and a stone pad grows back.
// The water shader reads the vent circles from eruptUniforms; lavaAt() mirrors that mask on
// the CPU so frogs burn or drown by where they land. Fixed particle pools, no per-frame allocation.

export const ERUPT = {
  boilAt: { 2: 45, 3: 0 },  // round -> seconds into the round when the water starts boiling
  boilFade: 4,              // s for the boil to build up
  ventStart: 30,            // round 3: first vent this many seconds in
  ventEvery: 5,
  vents: 6,
  transition: 30,           // s from the first vent until the pond is all lava
  ventSpeed: 3.2,           // m/s the lava spreads out from a vent
  ventR0: 2.5,              // m of lava the moment a vent opens
  floodFrom: 0.7,           // transition progress where the remaining water floods over
  burnDelay: 1.5,           // s of lava under a leaf before it goes up in flames
  ventShake: 0.55,          // camera shake when a vent opens (m)
  skyBoil: 0.12,            // how far the sky warms while only boiling (0..1 of the marsh->lava path)
};
export const MAX_VENTS = 6;
// Classic's rounds are 90 s; the party modes' longer single rounds keep their own clock.
const ERUPT_TIMING = { classic: { boil: 45, vent: 30 }, party: { boil: 120, vent: 5 } };
export function setEruptionTiming(classic) {
  const t = ERUPT_TIMING[classic ? 'classic' : 'party'];
  ERUPT.boilAt[2] = t.boil; ERUPT.ventStart = t.vent;
}

/** Shared by the water, bank and reed shaders. */
export const eruptUniforms = {
  uVents: { value: Array.from({ length: MAX_VENTS }, () => new THREE.Vector4()) }, // x, z, radius (0 = off)
  uVentOn: { value: 0 },  // 1 while the vents drive the lava mask (else uLavaMix does)
  uFlood: { value: 0 },   // 0..1 final flood of the water left between the vents
  uBoil: { value: 0 },    // 0..1 boiling water
  uSweep: { value: new THREE.Vector3() }, // (progress 0..1, on, start angle): shore fire sweep
};

// GLSL lava mask + boil bubbles, included in the water shader (Pond.js). eHash/eNoise are
// mirrored in JS below so lavaAt() agrees with what is drawn.
export const ERUPT_GLSL = /* glsl */ `
uniform vec4 uVents[${MAX_VENTS}];
uniform float uVentOn, uFlood, uBoil;
float gLM = 0.0; // this fragment's lava cover (0 water .. 1 lava)
float eHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float eNoise(vec2 p){
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(eHash(i), eHash(i + vec2(1.0, 0.0)), u.x), mix(eHash(i + vec2(0.0, 1.0)), eHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float lavaMask(vec2 w, float lavaMix){
  if (uVentOn < 0.5) return lavaMix;
  float n = eNoise(w * 0.06) * 0.65 + eNoise(w * 0.23) * 0.35;
  float m = 0.0;
  for (int i = 0; i < ${MAX_VENTS}; i++) {
    vec4 v = uVents[i];
    if (v.z <= 0.0) continue;
    float R = v.z * (0.78 + 0.44 * n);
    m = max(m, smoothstep(R, R - 1.4, length(w - v.xy)));
  }
  float th = 1.1 - uFlood * 1.25;
  m = max(m, smoothstep(th, th + 0.05, n));
  return m;
}
// Rolling boil: a domain-warped heave that churns and drifts, domes pushing up with
// foamy seams between them. Returns (heave 0..1, foam 0..1).
vec2 boilRoll(vec2 w, float t){
  t *= 1.8;
  vec2 q = w * 0.35;
  vec2 warp = vec2(eNoise(q + vec2(t * 0.35, -t * 0.2)), eNoise(q * 1.3 + vec2(-t * 0.3, t * 0.25) + 5.2)) - 0.5;
  vec2 p = w * 0.9 + warp * 3.0;
  float h = eNoise(p + vec2(0.0, t * 0.9)) * 0.6 + eNoise(p * 1.9 - vec2(t * 1.1, 0.0) + 3.7) * 0.4;
  float crest = smoothstep(0.62, 0.8, h);
  float seam = smoothstep(0.1, 0.0, abs(h - 0.45)) * eNoise(p * 0.7 + t * 0.4);
  return vec2(h, crest * 0.6 + seam * 0.35);
}`;

function eHash(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function eNoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = eHash(ix, iy), b = eHash(ix + 1, iy), c = eHash(ix, iy + 1), d = eHash(ix + 1, iy + 1);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

const STEAM_FS = `
uniform float uTime;
varying float vAge;
varying float vSeed;
varying vec2 vUv;
${BURN_NOISE}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  if (vSeed > 0.0) {
    // Steam: thin wavering strands that curl and fray as they rise.
    float up = p.y * 0.5 + 0.5;
    float wob = (bNoise(vec2(p.y * 1.6 - uTime * 0.7, vSeed * 9.0)) - 0.5) * (0.4 + up * 1.2);
    float x = p.x + wob;
    float n = bNoise(vec2(x * 4.0 + vSeed * 5.0, p.y * 1.5 - uTime * 0.9));
    float strand = smoothstep(0.3, 0.0, abs(x) * (1.0 + n));
    float fray = smoothstep(0.25, 0.65, bNoise(vec2(x * 7.0, p.y * 3.0 - uTime * 1.3) + vSeed * 3.0));
    float a = strand * mix(1.0, fray, up) * smoothstep(1.0, 0.5, abs(p.y)) * smoothstep(0.0, 0.2, vAge) * (1.0 - vAge) * 0.26;
    gl_FragColor = vec4(0.93, 0.95, 0.96, a);
    return;
  }
  float n = bNoise(p * 2.0 + vec2(vSeed * 13.0, -uTime * 0.5)) + 0.5 * bNoise(p * 4.3 - vSeed * 7.0);
  float d = length(p) + (n - 0.75) * 0.5;
  float a = smoothstep(1.0, 0.15, d) * smoothstep(0.0, 0.18, vAge) * (1.0 - vAge) * 0.7;
  gl_FragColor = vec4(0.08, 0.065, 0.06, a);
}`;

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();

/** Camera-facing quad particles (same look as FrogBurn's), fixed pool. */
const _scratch = { t: 1, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, grow: 0, seed: 0, g: 0 };
class Pool {
  constructor(group, count, fs, additive, time, order) {
    const geo = new THREE.PlaneGeometry(1, 1);
    this.age = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
    this.seed = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAge', this.age); geo.setAttribute('aSeed', this.seed);
    const mat = new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_VS, fragmentShader: fs, uniforms: { uTime: time },
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = order;
    group.add(this.mesh);
    this.pool = Array.from({ length: count }, () => ({ t: 1, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, grow: 0, seed: 0, g: 0 }));
    this.next = 0;
    this.live = 0;
  }
  spawn(x, y, z, size, life) {
    if (fxSkip()) return _scratch; // over the graphics budget: callers still set fields on it
    const p = this.pool[this.next]; this.next = (this.next + 1) % this.pool.length;
    p.x = x; p.y = y; p.z = z; p.vx = p.vy = p.vz = 0; p.size = size; p.life = life; p.t = 0;
    p.grow = 0; p.seed = 0.01 + Math.random(); p.g = 0;
    this.live = Math.max(this.live, 1);
    return p;
  }
  step(dt) {
    let n = 0;
    if (!this.live) { this.mesh.count = 0; return; }
    for (const p of this.pool) {
      if (p.t >= p.life) continue;
      p.t += dt;
      if (p.t >= p.life) continue;
      const drag = Math.exp(-1.2 * dt);
      p.vx *= drag; p.vz *= drag;
      p.vy += p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const a = p.t / p.life, sz = Math.max(0.01, p.size * (1 + p.grow * a));
      _p.set(p.x, p.y, p.z); _s.set(sz, sz, sz);
      this.mesh.setMatrixAt(n, _m.compose(_p, _q, _s));
      this.age.setX(n, a); this.seed.setX(n, p.seed);
      n++;
    }
    this.live = n;
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.age.needsUpdate = true; this.seed.needsUpdate = true;
  }
}

export class Eruption {
  constructor(pond, lilyPads) {
    this.pond = pond;
    this.pads = lilyPads;
    this.group = new THREE.Group();
    this.group.name = 'Eruption';
    this.time = { value: 0 };
    this.fire = new Pool(this.group, 900, FIRE_FS, true, this.time, 12);
    this.steam = new Pool(this.group, 420, STEAM_FS, false, this.time, 11);
    this.vents = Array.from({ length: MAX_VENTS }, () => ({ x: 0, z: 0, at: 0, open: false, r: 0, spout: 0 }));
    this.burning = []; // { i, t } leaves on fire (reused objects)
    for (let k = 0; k < 48; k++) this.burning.push({ i: -1, t: 9 });
    this.onVent = null; // (vent) => {} — main.js shakes the camera
    this.lava = false;  // the Eruption twist: round 3 opens vents and turns to lava
    this.reset(1);
  }

  /** New round: clear everything and pick this round's vents. */
  reset(round) {
    this.round = round;
    this.boil = 0;      // 0..1 boiling water
    this.p = 0;         // 0..1 round-3 transition (first vent .. all lava)
    this.done = false;  // transition finished: the plain lava theme takes over
    this.ventOn = false;
    this.flood = 0;
    this.sweepA = 0;
    for (const b of this.burning) b.i = -1;
    const U = eruptUniforms;
    U.uVentOn.value = 0; U.uFlood.value = 0; U.uBoil.value = 0; U.uSweep.value.set(0, 0, 0);
    for (const v of U.uVents.value) v.set(0, 0, 0, 0);
    // Random vents, spread apart, inside the pond.
    const R = this.pond.radius;
    for (let i = 0; i < MAX_VENTS; i++) {
      const v = this.vents[i];
      v.open = false; v.r = 0; v.spout = 0;
      v.at = ERUPT.ventStart + i * ERUPT.ventEvery;
      for (let tries = 0; tries < 40; tries++) {
        const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * 0.7;
        const rr = this.pond.radiusAt(a) * d;
        v.x = Math.cos(a) * rr; v.z = Math.sin(a) * rr;
        let ok = true;
        for (let j = 0; j < i; j++) if (Math.hypot(v.x - this.vents[j].x, v.z - this.vents[j].z) < R * 0.35 - tries) { ok = false; break; }
        if (ok) break;
      }
    }
    this.sweepA = Math.atan2(this.vents[0].z, this.vents[0].x);
  }

  /** True when this round changes the look at all (main.js then drives the theme). */
  get driving() { return ERUPT.boilAt[this.round] !== undefined; }

  /** Is (x, z) lava right now? Mirrors lavaMask() in the water shader. */
  lavaAt(x, z) {
    if (this.done) return true;
    if (!this.ventOn) return false;
    const n = eNoise(x * 0.06, z * 0.06) * 0.65 + eNoise(x * 0.23, z * 0.23) * 0.35;
    for (const v of this.vents) {
      if (!v.open) continue;
      const R = v.r * (0.78 + 0.44 * n) - 0.7;
      if ((x - v.x) ** 2 + (z - v.z) ** 2 < R * R) return true;
    }
    return n > 1.1 - this.flood * 1.25 + 0.025;
  }

  /** Per frame. `elapsed` = seconds into the round; `cam` = camera position. */
  update(dt, elapsed, cam, time) {
    this.time.value = time;
    const E = ERUPT, U = eruptUniforms, wl = this.pond.waterLevel;
    const boilAt = E.boilAt[this.round];
    if (boilAt !== undefined) {
      const target = elapsed >= boilAt ? 1 : 0;
      this.boil = target > this.boil ? Math.min(1, this.boil + dt / E.boilFade) : target;
      if (this.round === 3 && elapsed >= boilAt) this.boil = Math.max(this.boil, 0.6); // round 3 starts on the boil
    }
    if (this.round >= 3 && this.lava && !this.done) {
      this.p = Math.min(1, Math.max(0, (elapsed - E.ventStart) / E.transition));
      for (let i = 0; i < MAX_VENTS && i < E.vents; i++) {
        const v = this.vents[i];
        if (!v.open && elapsed >= v.at) {
          v.open = true; v.spout = 2.6; this.ventOn = true;
          this._ventBurst(v);
          this.onVent?.(v);
        }
        if (v.open) v.r = E.ventR0 + E.ventSpeed * (elapsed - v.at);
        U.uVents.value[i].set(v.x, v.z, v.open ? v.r : 0, 0);
      }
      this.flood = Math.max(0, (this.p - E.floodFrom) / (1 - E.floodFrom));
      U.uVentOn.value = this.ventOn ? 1 : 0;
      U.uFlood.value = this.flood;
      U.uSweep.value.set(this.p, this.p > 0 ? 1 : 0, this.sweepA);
      if (this.p >= 1) {
        this.done = true; this.ventOn = false;
        U.uVentOn.value = 0; U.uSweep.value.set(0, 0, 0);
        for (const v of U.uVents.value) v.set(0, 0, 0, 0);
      }
    }
    const steamK = this.boil * (1 - this.p);
    U.uBoil.value = steamK;

    // Leaves under the lava front: smoulder, then go up in flames.
    if (this.ventOn) {
      const pads = this.pads.pads;
      for (let i = 0; i < pads.length; i++) {
        const pad = pads[i];
        if (pad.stone > 0 || pad.swallowed) continue;
        if (!this.lavaAt(pad.x, pad.z)) { pad.lavaT = 0; continue; }
        pad.lavaT += dt;
        if (Math.random() < dt * 6) {
          const a = Math.random() * 6.283, s = this.steam.spawn(pad.x + Math.cos(a) * pad.r, wl + 0.15, pad.z + Math.sin(a) * pad.r, 0.6 + pad.r * 0.4, 1.4);
          s.seed = -s.seed; s.vy = 0.9; s.grow = 1.5;
        }
        if (pad.lavaT >= E.burnDelay) {
          this.pads.burnPad(i);
          const slot = this.burning.find(b => b.i < 0);
          if (slot) { slot.i = i; slot.t = 0; }
        }
      }
    }
    for (const b of this.burning) {
      if (b.i < 0) continue;
      b.t += dt;
      const pad = this.pads.pads[b.i];
      if (!pad || b.t > 1.3) { b.i = -1; continue; }
      const k = b.t < 0.25 ? 3 : 1;
      for (let n = 0, c = Math.ceil(dt * 70 * k); n < c; n++) {
        const a = Math.random() * 6.283, d = Math.sqrt(Math.random()) * pad.r;
        const f = this.fire.spawn(pad.x + Math.cos(a) * d, wl + 0.2, pad.z + Math.sin(a) * d, (0.5 + Math.random() * 0.6) * (0.6 + pad.r * 0.5), 0.6 + Math.random() * 0.5);
        f.vy = 1.6 + Math.random() * 1.8; f.g = 0.4; f.grow = -0.3;
      }
      if (Math.random() < dt * 10) {
        const s = this.steam.spawn(pad.x, wl + 0.8, pad.z, 1 + pad.r * 0.6, 2.2);
        s.seed = -s.seed; s.vy = 1.4; s.grow = 1.6;
      }
    }

    // Vent fountains: molten blobs and fire for a couple of seconds after opening.
    for (const v of this.vents) {
      if (v.spout <= 0) continue;
      v.spout -= dt;
      for (let n = 0, c = Math.ceil(dt * 60); n < c; n++) this._blob(v, 1);
    }
    // Steam off the boiling water near the camera, thicker along the lava fronts.
    if (steamK > 0 && cam) {
      for (let n = 0, c = Math.floor(dt * 34 * steamK + Math.random()); n < c; n++) {
        const a = Math.random() * 6.283, d = 6 + Math.random() * 45;
        const x = cam.x + Math.cos(a) * d, z = cam.z + Math.sin(a) * d;
        if (Math.hypot(x, z) > this.pond.radiusAt(Math.atan2(z, x)) - 2 || this.lavaAt(x, z)) continue;
        const s = this.steam.spawn(x, wl + 0.3, z, 0.9 + Math.random() * 0.9, 2.5 + Math.random() * 1.5);
        s.vy = 0.7 + Math.random() * 0.6; s.vx = 0.2; s.grow = 0.8;
      }
      if (this.ventOn) for (const v of this.vents) {
        if (!v.open) continue;
        for (let n = 0, c = Math.floor(dt * 14 + Math.random()); n < c; n++) {
          const a = Math.random() * 6.283, x = v.x + Math.cos(a) * v.r * 0.95, z = v.z + Math.sin(a) * v.r * 0.95;
          if ((x - cam.x) ** 2 + (z - cam.z) ** 2 > 70 * 70) continue;
          const s = this.steam.spawn(x, wl + 0.1, z, 2 + Math.random() * 2, 2.5 + Math.random());
          s.vy = 1.0 + Math.random() * 0.8; s.grow = 1.5;
        }
      }
    }
    // Shore fire: two fronts run round the bank from the first vent's side, meeting opposite.
    if (this.round >= 3 && this.p > 0 && this.p < 1) {
      for (let side = -1; side <= 1; side += 2) {
        const a = this.sweepA + side * this.p * Math.PI;
        for (let n = 0, c = Math.ceil(dt * 70); n < c; n++) this._shoreFlame(a + side * (Math.random() * 0.03 - 0.015), 1);
        if (Math.random() < dt * 9) this._shoreSmoke(a);
      }
      // Embers linger behind the fronts.
      for (let n = 0, c = Math.floor(dt * 30 + Math.random()); n < c; n++) {
        const a = this.sweepA + (Math.random() * 2 - 1) * this.p * Math.PI;
        this._shoreFlame(a, 0.45);
      }
    }
    this._stoneFlames(dt);
    this.fire.step(dt);
    this.steam.step(dt);
  }

  /** Heating stone pads catch fire: flames lick off the rock top, thicker and taller as it nears burning through. */
  _stoneFlames(dt) {
    const pads = this.pads.pads, uStone = this.pads.material.userData.paintUniforms.uPadStone.value;
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (pad.heat < 0.15 || pad.underTimer > 0 || pad.swallowed) continue;
      const stone = Math.max(uStone, pad.stone);
      if (stone <= 0) continue;
      const k = (pad.heat - 0.15) / 0.85, top = this.pads.surfaceAt(i, pad.x, pad.z);
      for (let n = 0, c = Math.floor(dt * (6 + 60 * k * k) * stone + Math.random()); n < c; n++) {
        const a = Math.random() * 6.283, d = (0.35 + 0.65 * Math.sqrt(Math.random())) * pad.r * 0.95;
        const f = this.fire.spawn(pad.x + Math.cos(a) * d, top - 0.1, pad.z + Math.sin(a) * d,
          (0.25 + Math.random() * 0.35) * (0.5 + k) * (0.6 + pad.r * 0.4), 0.4 + Math.random() * 0.3 + k * 0.3);
        f.vy = 0.8 + Math.random() * 1.2 + k * 1.4; f.g = 0.3; f.grow = -0.35;
        f.vx = Math.cos(a) * 0.15; f.vz = Math.sin(a) * 0.15;
      }
    }
  }

  _ventBurst(v) {
    const wl = this.pond.waterLevel;
    for (let n = 0; n < 70; n++) this._blob(v, 2);
    for (let n = 0; n < 18; n++) {
      const a = Math.random() * 6.283, d = Math.random() * 3;
      const s = this.steam.spawn(v.x + Math.cos(a) * d, wl + 0.5, v.z + Math.sin(a) * d, 3 + Math.random() * 3, 3 + Math.random() * 1.5);
      s.vy = 2 + Math.random() * 2; s.vx = Math.cos(a) * 1.5; s.vz = Math.sin(a) * 1.5; s.grow = 1.6;
    }
  }

  _blob(v, k) {
    const wl = this.pond.waterLevel, a = Math.random() * 6.283, sp = Math.random() * 3 * k;
    const f = this.fire.spawn(v.x + Math.cos(a) * 0.8, wl + 0.3, v.z + Math.sin(a) * 0.8, (0.8 + Math.random() * 1.4) * (k > 1 ? 1.4 : 1), 0.9 + Math.random() * 0.8);
    f.vx = Math.cos(a) * sp; f.vz = Math.sin(a) * sp; f.vy = 5 + Math.random() * 7 * k; f.g = -9; f.grow = -0.4;
    if (Math.random() < 0.35) f.seed = -f.seed; // hot droplets
  }

  _shoreFlame(a, k) {
    const r = this.pond.radiusAt(a) + (Math.random() * 12 - 2), x = Math.cos(a) * r, z = Math.sin(a) * r;
    const y = (this.pond.groundAt?.(x, z) ?? this.pond.waterLevel) + 0.3;
    const f = this.fire.spawn(x, y, z, (1.6 + Math.random() * 2.4) * k, 0.7 + Math.random() * 0.7);
    f.vy = 1.5 + Math.random() * 2; f.g = 0.6; f.grow = -0.2;
    if (k < 1 && Math.random() < 0.5) { f.seed = -f.seed; f.size = 0.25; f.vy = 2 + Math.random() * 2; f.g = -1; }
  }

  _shoreSmoke(a) {
    const r = this.pond.radiusAt(a) + Math.random() * 8, x = Math.cos(a) * r, z = Math.sin(a) * r;
    const y = (this.pond.groundAt?.(x, z) ?? this.pond.waterLevel) + 2;
    const s = this.steam.spawn(x, y, z, 4 + Math.random() * 3, 3.5 + Math.random() * 1.5);
    s.seed = -s.seed; s.vy = 2 + Math.random(); s.grow = 1.8;
  }
}
