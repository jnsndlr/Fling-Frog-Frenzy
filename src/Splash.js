import { inIceHole } from './Ice.js';
import * as THREE from 'three';
import { FX } from './fxQuality.js';

// SPLASH — pooled water-entry FX: a burst of droplets thrown up and out, plus
// expanding foam rings on the surface. `strength` ~1 is a baseline frog
// belly-flop; bigger/faster entries scale drop count, height and ring size.

const MAX_DROPS = 240;
const MAX_RINGS = 8;
const GRAVITY = 14;

export class Splash {
  constructor(waterLevel = 0) {
    this.waterLevel = waterLevel;
    this.group = new THREE.Group();
    this.group.name = 'Splash';

    const dropGeo = new THREE.SphereGeometry(1, 6, 4);
    const dropMat = new THREE.MeshStandardMaterial({
      color: '#d9f2ee', roughness: 0.15, transparent: true, opacity: 0.85,
    });
    this.drops = new THREE.InstancedMesh(dropGeo, dropMat, MAX_DROPS);
    this.drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.drops.frustumCulled = false;
    this.drops.renderOrder = 4;
    this.group.add(this.drops);
    this.dropState = Array.from({ length: MAX_DROPS }, () => ({
      alive: false, p: new THREE.Vector3(), v: new THREE.Vector3(), size: 0,
    }));
    this._next = 0;

    const ringGeo = new THREE.RingGeometry(0.82, 1, 48);
    ringGeo.rotateX(-Math.PI / 2);
    this.rings = Array.from({ length: MAX_RINGS }, () => {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
        color: '#e8fbf6', transparent: true, opacity: 0, depthWrite: false,
      }));
      m.visible = false;
      m.renderOrder = 3;
      this.group.add(m);
      return { mesh: m, age: 0, life: 1, maxR: 1 };
    });
    this._ring = 0;

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._hide();
  }

  /** Spawn a splash at world (x, z). */
  emit(x, z, strength = 1) {
    if (this.muted && !inIceHole(x, z)) return; // Frozen Pond: only a hole in the ice has water to splash
    const s = THREE.MathUtils.clamp(strength, 0.2, 4);
    const count = Math.round((14 + s * 22) * FX.k);
    for (let n = 0; n < count; n++) {
      const d = this.dropState[this._next];
      this._next = (this._next + 1) % MAX_DROPS;
      const a = Math.random() * Math.PI * 2;
      const out = (0.6 + Math.random() * 1.8) * Math.sqrt(s);
      const up = (2.2 + Math.random() * 3.2) * Math.sqrt(s);
      const r0 = 0.15 + Math.random() * 0.25 * s;
      d.alive = true;
      d.p.set(x + Math.cos(a) * r0, this.waterLevel + 0.02, z + Math.sin(a) * r0);
      d.v.set(Math.cos(a) * out, up, Math.sin(a) * out);
      d.size = (0.03 + Math.random() * 0.05) * (0.8 + s * 0.25);
    }
    if (this.dropsOnly) return; // the menu pond draws its own, wider rings
    // Two staggered rings: a fast crown and a slower outer swell.
    this._addRing(x, z, 0.9 * (0.7 + s * 0.5), 0.55);
    this._addRing(x, z, 2.0 * (0.7 + s * 0.5), 1.3);
  }

  _addRing(x, z, maxR, life) {
    const r = this.rings[this._ring];
    this._ring = (this._ring + 1) % MAX_RINGS;
    r.age = 0; r.life = life; r.maxR = maxR;
    r.mesh.position.set(x, this.waterLevel + 0.06, z);
    r.mesh.visible = true;
  }

  update(dt) {
    const { _m: m, _q: q, _s: s } = this;
    for (let i = 0; i < MAX_DROPS; i++) {
      const d = this.dropState[i];
      if (d.alive) {
        d.v.y -= GRAVITY * dt;
        d.p.addScaledVector(d.v, dt);
        if (d.p.y < this.waterLevel && d.v.y < 0) d.alive = false;
      }
      s.setScalar(d.alive ? d.size : 0);
      m.compose(d.p, q, s);
      this.drops.setMatrixAt(i, m);
    }
    this.drops.instanceMatrix.needsUpdate = true;

    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.age += dt;
      const u = r.age / r.life;
      if (u >= 1) { r.mesh.visible = false; continue; }
      const grow = 1 - Math.pow(1 - u, 2.5);
      r.mesh.scale.setScalar(0.15 + grow * r.maxR);
      r.mesh.material.opacity = 0.7 * (1 - u);
    }
  }

  _hide() {
    for (let i = 0; i < MAX_DROPS; i++) {
      this._m.makeScale(0, 0, 0);
      this.drops.setMatrixAt(i, this._m);
    }
  }
}
