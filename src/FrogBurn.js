import * as THREE from 'three';

// FROG BURN — the lava death. A frog that lands in lava (or whose stone pad burns
// through) catches fire instead of drowning: it flashes hot, glows red, chars to black
// under a column of flame, embers and smoke, shrinks into the lava and is gone. The
// water drown flow still runs underneath (cough-up at COUGH_TIME, respawn after), so
// only the look changes. Off in the marsh (theme.lavaMix ≤ 0.5).
//
// Char: each frog's materials are cloned once and get a per-frog uniform pair.
// Particles: two InstancedMeshes of camera-facing quads (additive fire, normal-blend
// smoke), fixed pools, no per-frame allocation.

export const BURN_SECS = 1.5;      // contact → charred black
const GONE_AT = 2.0;               // s: shrunk into the lava, hidden (respawn at 2.5 s)
const FIRE = 320, SMOKE = 96;

const FLASH = new THREE.Color(2.3, 1.45, 0.5), GLOW = new THREE.Color(1.25, 0.3, 0.08), CHAR = new THREE.Color(0.07, 0.05, 0.045);
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();

const CHAR_GLSL_DECL = 'uniform vec3 uBurnTint;\nuniform float uBurnK;\nuniform float uBurnGlow;';
const CHAR_GLSL = `
{
  float luma = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
  diffuseColor.rgb = mix(diffuseColor.rgb, uBurnTint * (0.35 + luma), uBurnK);
}`;
const GLOW_GLSL = `
totalEmissiveRadiance += uBurnTint * uBurnGlow;`;

export const BILLBOARD_VS = `
attribute float aAge;
attribute float aSeed;
varying float vAge;
varying float vSeed;
varying vec2 vUv;
void main() {
  vAge = aAge; vSeed = aSeed; vUv = uv;
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float size = length(instanceMatrix[0].xyz);
  mv.xy += position.xy * size;
  gl_Position = projectionMatrix * mv;
}`;

export const BURN_NOISE = `
float bHash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float bNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(bHash(i), bHash(i + vec2(1, 0)), u.x), mix(bHash(i + vec2(0, 1)), bHash(i + vec2(1, 1)), u.x), u.y);
}`;

// Flame tongue: a soft teardrop eaten at the edges by noise scrolling upward; white-yellow
// core → orange → deep red → sooty as it ages. Embers (aSeed < 0) are small hot dots.
export const FIRE_FS = `
uniform float uTime;
varying float vAge;
varying float vSeed;
varying vec2 vUv;
${BURN_NOISE}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  if (vSeed < 0.0) {
    float d = length(p);
    float a = smoothstep(1.0, 0.0, d) * (1.0 - vAge);
    gl_FragColor = vec4(vec3(1.0, 0.55, 0.15) * a * 2.2, 1.0);
    return;
  }
  vec2 q = vec2(p.x * (1.15 + p.y * 0.35), p.y);              // narrower toward the tip
  float n = bNoise(vec2(p.x * 2.6 + vSeed * 17.0, p.y * 2.2 - uTime * 3.5 - vSeed * 9.0));
  n += 0.5 * bNoise(vec2(p.x * 5.5 - vSeed * 5.0, p.y * 4.5 - uTime * 6.0));
  float d = length(q + vec2(0.0, 0.25)) + (n - 0.75) * 0.55;
  float body = smoothstep(0.95, 0.35, d);
  float core = smoothstep(0.55, 0.0, d);
  float heat = (1.0 - vAge) * (0.45 + 0.55 * core);
  vec3 col = mix(vec3(0.35, 0.04, 0.01), vec3(1.0, 0.38, 0.06), smoothstep(0.05, 0.4, heat));
  col = mix(col, vec3(1.0, 0.85, 0.45), smoothstep(0.45, 0.85, heat));
  float a = body * (1.0 - vAge * vAge);
  gl_FragColor = vec4(col * a * 2.2, 1.0);
}`;

const SMOKE_FS = `
uniform float uTime;
varying float vAge;
varying float vSeed;
varying vec2 vUv;
${BURN_NOISE}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float n = bNoise(p * 2.2 + vec2(vSeed * 13.0, -uTime * 0.6)) + 0.5 * bNoise(p * 4.7 - vSeed * 7.0);
  float d = length(p) + (n - 0.75) * 0.45;
  float a = smoothstep(1.0, 0.2, d) * smoothstep(0.0, 0.12, vAge) * (1.0 - vAge) * 0.8;
  gl_FragColor = vec4(vec3(0.07, 0.055, 0.05), a);
}`;

export class FrogBurn {
  constructor(scene, waterLevel) {
    this.waterLevel = waterLevel;
    this.lava = false;
    this.zone = null; // optional { lavaAt(x, z) } while the pond is part lava (Eruption)
    this.time = { value: 0 };
    this.frogs = [];
    const quad = new THREE.PlaneGeometry(1, 1);

    const mk = (count, fs, additive) => {
      const geo = quad.clone();
      const age = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
      const seed = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aAge', age); geo.setAttribute('aSeed', seed);
      const mat = new THREE.ShaderMaterial({
        vertexShader: BILLBOARD_VS, fragmentShader: fs, uniforms: { uTime: this.time },
        transparent: true, depthWrite: false,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      const mesh = new THREE.InstancedMesh(geo, mat, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.renderOrder = additive ? 12 : 11;
      scene.add(mesh);
      const pool = Array.from({ length: count }, () => ({ t: 1, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, grow: 0, seed: 0 }));
      return { mesh, age, seed, pool, next: 0 };
    };
    this.fire = mk(FIRE, FIRE_FS, true);
    this.smoke = mk(SMOKE, SMOKE_FS, false);
  }

  /** Give a frog its own char-able materials. `st` is the frog's state, `root` its rig. */
  attach(st, root) {
    const u = { uBurnTint: { value: new THREE.Color() }, uBurnK: { value: 0 }, uBurnGlow: { value: 0 } };
    const cache = new Map();
    root.traverse(o => {
      if (!o.isMesh) return;
      const one = m => {
        let c = cache.get(m);
        if (!c) {
          c = m.clone();
          const prev = c.onBeforeCompile;
          c.onBeforeCompile = (sh, r) => {
            prev?.call(c, sh, r);
            Object.assign(sh.uniforms, u);
            sh.fragmentShader = sh.fragmentShader
              .replace('#include <common>', `#include <common>\n${CHAR_GLSL_DECL}`)
              .replace('#include <color_fragment>', `#include <color_fragment>\n${CHAR_GLSL}`)
              .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${GLOW_GLSL}`);
          };
          const key = c.customProgramCacheKey?.bind(c);
          c.customProgramCacheKey = () => (key ? key() : '') + '|frogburn';
          cache.set(m, c);
        }
        return c;
      };
      o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
    });
    st.burnU = u;
    st.burnRoot = root;
    st.burning = false;
    st.burnScale = 1;
    this.frogs.push(st);
  }

  /** The frog hit the lava: light it up. */
  start(st) {
    if (!st.burnU || st.burning) return;
    st.burning = true;
    st.burnT = 0;
    st.burnScale = 1;
    st.burnAcc = 0;
    for (let i = 0; i < 14; i++) this._ember(st, 3.5);
    for (let i = 0; i < 6; i++) this._flame(st, 1.3);
  }

  /** Back to an unburnt frog (respawn). Particles already aloft live out their time. */
  reset(st) {
    if (!st.burnU) return;
    st.burning = false;
    st.burnScale = 1;
    st.burnU.uBurnK.value = 0;
    st.burnU.uBurnGlow.value = 0;
  }

  _spawn(fx) {
    const p = fx.pool[fx.next]; fx.next = (fx.next + 1) % fx.pool.length;
    return p;
  }
  _flame(st, k = 1) {
    const p = this._spawn(this.fire), s = st.burnScale * (st.fc?.size ?? 1);
    const a = Math.random() * 6.283, r = Math.random() * 0.22 * s;
    p.x = st.pos.x + Math.cos(a) * r; p.z = st.pos.z + Math.sin(a) * r; p.y = st.pos.y + 0.05 + Math.random() * 0.2 * s;
    p.vx = (Math.random() - 0.5) * 0.4; p.vz = (Math.random() - 0.5) * 0.4; p.vy = 1.1 + Math.random() * 1.1;
    p.size = (0.6 + Math.random() * 0.5) * k * Math.max(0.5, s); p.grow = -0.35;
    p.life = 0.35 + Math.random() * 0.35; p.t = 0; p.seed = Math.random();
  }
  _ember(st, speed = 1.5) {
    const p = this._spawn(this.fire);
    const a = Math.random() * 6.283;
    p.x = st.pos.x; p.z = st.pos.z; p.y = st.pos.y + 0.15;
    const h = Math.random() * speed;
    p.vx = Math.cos(a) * h * 0.6; p.vz = Math.sin(a) * h * 0.6; p.vy = 1.5 + Math.random() * speed;
    p.size = 0.09 + Math.random() * 0.08; p.grow = 0;
    p.life = 0.7 + Math.random() * 0.8; p.t = 0; p.seed = -1;
  }
  _puff(st, k = 1) {
    const p = this._spawn(this.smoke), s = st.burnScale * (st.fc?.size ?? 1);
    p.x = st.pos.x + (Math.random() - 0.5) * 0.3; p.z = st.pos.z + (Math.random() - 0.5) * 0.3; p.y = st.pos.y + 0.3 * s + 0.2;
    p.vx = (Math.random() - 0.5) * 0.3; p.vz = (Math.random() - 0.5) * 0.3; p.vy = 0.7 + Math.random() * 0.5;
    p.size = (0.7 + Math.random() * 0.4) * k; p.grow = 1.2;
    p.life = 1.1 + Math.random() * 0.7; p.t = 0; p.seed = Math.random();
  }

  /** Does a frog landing at (x, z) burn (lava) rather than drown? */
  lavaAt(x, z) { return this.zone ? this.zone.lavaAt(x, z) : this.lava; }

  /** Per frame: lava on/off from the theme, advance every burning frog, then the particles. */
  update(dt, theme, time) {
    this.lava = theme.lavaMix > 0.5;
    this.time.value = time;
    for (const st of this.frogs) {
      if (!st.burning) continue;
      st.burnT += dt;
      const t = st.burnT, p = Math.min(1, t / BURN_SECS);
      // Flash on contact, glow red, then char.
      const u = st.burnU;
      if (p < 0.12) u.uBurnTint.value.copy(FLASH);
      else if (p < 0.45) u.uBurnTint.value.lerpColors(FLASH, GLOW, (p - 0.12) / 0.33);
      else u.uBurnTint.value.lerpColors(GLOW, CHAR, Math.min(1, (p - 0.45) / 0.4));
      u.uBurnK.value = Math.min(1, 0.55 + p * 1.5);
      u.uBurnGlow.value = p < 0.45 ? 0.6 : Math.max(0, 0.6 - (p - 0.45) * 1.2);
      // Shrinks into the lava once charred, then gone in a last puff.
      const k = Math.max(0, (t - BURN_SECS * 0.7) / (GONE_AT - BURN_SECS * 0.7));
      st.burnScale = Math.max(0.05, 1 - k * k * 0.9);
      if (t >= GONE_AT && st.burnRoot.visible) {
        st.burnRoot.visible = false;
        for (let i = 0; i < 4; i++) this._puff(st, 1.3);
        for (let i = 0; i < 10; i++) this._ember(st, 2.5);
      }
      if (t < GONE_AT) {
        st.burnAcc += dt;
        while (st.burnAcc > 0.022) {
          st.burnAcc -= 0.022;
          this._flame(st, t < 0.25 ? 1.3 : 1);
          if (Math.random() < 0.3) this._ember(st);
          if (t > 0.35 && Math.random() < 0.14) this._puff(st);
        }
      }
    }
    this._step(this.fire, dt, 0.4);
    this._step(this.smoke, dt, 0.15);
  }

  _step(fx, dt, rise) {
    let n = 0;
    for (const p of fx.pool) {
      if (p.t >= p.life) continue;
      p.t += dt;
      if (p.t >= p.life) continue;
      const drag = Math.exp(-1.8 * dt);
      p.vx *= drag; p.vz *= drag;
      p.vy += (p.seed < 0 ? -2.2 : rise) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const a = p.t / p.life;
      const sz = Math.max(0.01, p.size * (1 + p.grow * a));
      _p.set(p.x, p.y, p.z); _s.set(sz, sz, sz);
      fx.mesh.setMatrixAt(n, _m.compose(_p, _q, _s));
      fx.age.setX(n, a); fx.seed.setX(n, p.seed);
      n++;
    }
    fx.mesh.count = n;
    fx.mesh.instanceMatrix.needsUpdate = true;
    fx.age.needsUpdate = true; fx.seed.needsUpdate = true;
  }
}
