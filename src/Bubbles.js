import * as THREE from 'three';
import { fxSkip } from './fxQuality.js';

// BUBBLES — the bass's warning: the water around a pad starts to boil. Bubbles well up
// in a ring around the pad rim, swell at the surface and pop (with a tiny ripple).
// boil(x, z, radius, seconds) ramps the rate up over `seconds`; stop() ends it.

const BOIL_COUNT = 320;
const BREATH_COUNT = 48;
const SIMMER_COUNT = 280; // sporadic bubbles across boiling water (round 2+)
const PAD_COUNT = 360;    // boiling ring round ridden pads (round 2+)
const MAX = BOIL_COUNT + BREATH_COUNT + SIMMER_COUNT + PAD_COUNT;

export class Bubbles {
  constructor(pond) {
    this.pond = pond;
    this.group = new THREE.Group();
    this.group.name = 'Bubbles';
    // Soap-film look: nearly clear in the middle, a bright rim at grazing angles and a sharp
    // specular glint. Diffuse is a dim water tint so the body never reads as a white ball.
    const mat = new THREE.MeshStandardMaterial({
      color: '#5f8f8c', roughness: 0.04, metalness: 0.0, transparent: true, depthWrite: false,
      emissive: '#000000',
    });
    mat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        float rim = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));
        float rimK = pow(rim, 2.2);
        gl_FragColor.rgb += vec3(0.75, 0.92, 0.95) * rimK * 0.55;
        // White crescent shine on the upper-left edge (view space), plus a small hot spot.
        vec3 nV = normalize(normal);
        float side = max(dot(nV, normalize(vec3(-0.6, 0.7, 0.25))), 0.0);
        float crescent = smoothstep(0.55, 0.9, rim) * pow(side, 1.5);
        float spot = pow(max(dot(nV, normalize(vec3(-0.35, 0.45, 0.82))), 0.0), 60.0);
        float shine = clamp(crescent * 1.2 + spot, 0.0, 1.0);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), shine);
        float lum = dot(gl_FragColor.rgb, vec3(0.333));
        gl_FragColor.a = clamp(0.06 + rimK * 0.7 + smoothstep(0.85, 1.4, lum) * 0.8 + shine * 0.9, 0.0, 0.97);`,
      );
    };
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 6), mat, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.group.add(this.mesh);
    this.b = Array.from({ length: MAX }, () => ({ alive: false, x: 0, z: 0, age: 0, life: 0, size: 0 }));
    this._next = 0;
    this._nextBreath = 0;
    this._nextSimmer = 0;
    this._simAcc = 0;
    this._nextPad = 0;
    this._padAcc = 0;
    this._breathDelay = 0;
    this.src = null;
    this._acc = 0;
    this._m = new THREE.Matrix4();
  }

  boil(x, z, r, seconds) { this.src = { x, z, r, t: 0, dur: seconds }; }
  stop() { this.src = null; }

  exhale(dt, mouth) {
    if (!mouth || mouth.y >= this.pond.waterLevel + this.pond.swellAt(mouth.x, mouth.z)) {
      this._breathDelay = 0;
      return;
    }
    this._breathDelay -= dt;
    if (this._breathDelay > 0) return;
    this._breathDelay += 0.1 + Math.random() * 0.16;
    const b = this.b[BOIL_COUNT + this._nextBreath];
    this._nextBreath = (this._nextBreath + 1) % BREATH_COUNT;
    Object.assign(b, {
      alive: true, x: mouth.x, y: mouth.y, z: mouth.z, age: 0,
      size: 0.04 + Math.random() * 0.065, speed: 0.85 + Math.random() * 0.45,
      phase: Math.random() * Math.PI * 2,
    });
  }

  /** Boiling pond: sporadic clusters of warning-style bubbles around the camera.
   *  k = 0..1 boil strength; skip(x, z) true where no bubble may rise (lava). */
  simmer(dt, k, cam, pads, skip) {
    if (k <= 0) return;
    this._simAcc += dt * 40 * k;
    while (this._simAcc >= 1) {
      this._simAcc -= 1;
      const a = Math.random() * Math.PI * 2, d = 3 + Math.random() * 28;
      const cx = cam.x + Math.cos(a) * d, cz = cam.z + Math.sin(a) * d;
      if (Math.hypot(cx, cz) > this.pond.radiusAt(Math.atan2(cz, cx)) - 1.5 || skip(cx, cz)) continue;
      let onPad = false;
      for (const p of pads) if ((p.x - cx) ** 2 + (p.z - cz) ** 2 < (p.r + 0.2) ** 2) { onPad = true; break; }
      if (onPad) continue;
      const n = 1 + Math.floor(Math.random() * Math.random() * 5);
      for (let j = 0; j < n; j++) {
        if (fxSkip()) continue;
        const b = this.b[BOIL_COUNT + BREATH_COUNT + this._nextSimmer];
        this._nextSimmer = (this._nextSimmer + 1) % SIMMER_COUNT;
        const r = j ? 0.15 + Math.random() * 0.4 : 0, t = Math.random() * 6.283;
        b.alive = true; b.x = cx + Math.cos(t) * r; b.z = cz + Math.sin(t) * r; b.age = -j * 0.07 * Math.random();
        b.life = 0.25 + Math.random() * 0.3; b.size = (j ? 0.14 : 0.25) + Math.random() * 0.4 * k;
        if (!j) this.pond.addRipple(cx, cz, 0.05 + 0.05 * k);
      }
    }
    // Ridden pads: the water round the rim boils, like the bass warning.
    this._padAcc += dt * 420 * k;
    while (this._padAcc >= 1) {
      this._padAcc -= 1;
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (!(p.load > 0) || p.swallowed || p.underTimer > 0 || skip(p.x, p.z) || fxSkip()) continue;
        const a = Math.random() * Math.PI * 2, r = p.r * (p.shrink ?? 1) * (0.95 + Math.random() * 0.4);
        const b = this.b[BOIL_COUNT + BREATH_COUNT + SIMMER_COUNT + this._nextPad];
        this._nextPad = (this._nextPad + 1) % PAD_COUNT;
        b.alive = true; b.x = p.x + Math.cos(a) * r; b.z = p.z + Math.sin(a) * r; b.age = 0;
        b.life = 0.2 + Math.random() * 0.25; b.size = 0.15 + Math.random() * (0.2 + 0.35 * k);
        if (Math.random() < 0.2) this.pond.addRipple(b.x, b.z, 0.04 + 0.05 * k);
      }
    }
  }

  update(dt) {
    const s = this.src;
    if (s) {
      s.t += dt;
      const k = Math.min(1, s.t / s.dur);
      // Rate ramps from a simmer to a hard boil.
      this._acc += dt * (120 + 600 * k * k);
      while (this._acc >= 1) {
        this._acc -= 1;
        const a = Math.random() * Math.PI * 2;
        const rr = s.r * (0.85 + Math.random() * 0.55);
        const b = this.b[this._next];
        this._next = (this._next + 1) % BOIL_COUNT;
        Object.assign(b, {
          alive: true, x: s.x + Math.cos(a) * rr, z: s.z + Math.sin(a) * rr,
          age: 0, life: 0.18 + Math.random() * 0.22, size: 0.15 + Math.random() * (0.2 + 0.35 * k),
        });
        if (Math.random() < 0.25) this.pond.addRipple(b.x, b.z, 0.04 + 0.06 * k);
      }
    }
    const wl = this.pond.waterLevel, m = this._m;
    for (let i = 0; i < MAX; i++) {
      const b = this.b[i];
      if (b.alive) {
        b.age += dt;
        if (i >= BOIL_COUNT && i < BOIL_COUNT + BREATH_COUNT) {
          b.y += b.speed * dt;
          b.x += Math.cos(b.phase + b.age * 4) * 0.14 * dt;
          b.z += Math.sin(b.phase + b.age * 4) * 0.14 * dt;
          if (b.y + b.size >= wl + this.pond.swellAt(b.x, b.z)) {
            this.pond.addRipple(b.x, b.z, b.size * 0.35);
            b.alive = false;
          } else {
            m.makeScale(b.size, b.size, b.size);
            m.setPosition(b.x, b.y, b.z);
            this.mesh.setMatrixAt(i, m);
            continue;
          }
        } else if (b.age >= b.life) b.alive = false;
      }
      if (!b.alive) { m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, m); continue; }
      const f = Math.max(0, b.age) / b.life;
      // Domes up out of the water, swells, then pops.
      const sz = b.size * Math.sin(Math.min(1, f * 1.15) * Math.PI * 0.5) * (f > 0.85 ? 0.2 : 1);
      m.makeScale(sz, sz * 0.8, sz);
      m.setPosition(b.x, wl - b.size * 0.4 + f * b.size * 0.5, b.z);
      this.mesh.setMatrixAt(i, m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
