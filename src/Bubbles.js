import * as THREE from 'three';

// BUBBLES — the bass's warning: the water around a pad starts to boil. Bubbles well up
// in a ring around the pad rim, swell at the surface and pop (with a tiny ripple).
// boil(x, z, radius, seconds) ramps the rate up over `seconds`; stop() ends it.

const MAX = 320;

export class Bubbles {
  constructor(pond) {
    this.pond = pond;
    this.group = new THREE.Group();
    this.group.name = 'Bubbles';
    const mat = new THREE.MeshStandardMaterial({
      color: '#e6fbf7', roughness: 0.1, transparent: true, opacity: 0.8,
    });
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 6), mat, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.group.add(this.mesh);
    this.b = Array.from({ length: MAX }, () => ({ alive: false, x: 0, z: 0, age: 0, life: 0, size: 0 }));
    this._next = 0;
    this.src = null;
    this._acc = 0;
    this._m = new THREE.Matrix4();
  }

  boil(x, z, r, seconds) { this.src = { x, z, r, t: 0, dur: seconds }; }
  stop() { this.src = null; }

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
        this._next = (this._next + 1) % MAX;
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
        if (b.age >= b.life) b.alive = false;
      }
      if (!b.alive) { m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, m); continue; }
      const f = b.age / b.life;
      // Domes up out of the water, swells, then pops.
      const sz = b.size * Math.sin(Math.min(1, f * 1.15) * Math.PI * 0.5) * (f > 0.85 ? 0.2 : 1);
      m.makeScale(sz, sz * 0.8, sz);
      m.setPosition(b.x, wl - b.size * 0.4 + f * b.size * 0.5, b.z);
      this.mesh.setMatrixAt(i, m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
