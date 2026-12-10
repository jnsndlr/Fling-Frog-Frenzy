import * as THREE from 'three';

// PAD RIPPLES — crisp drawn rings on the water surface (not a surface warp).
//  • land(x, z, r): two staggered pale-aqua rings grow from the pad's rim
//    to ~2.2× its radius and fade (ease-out), like a stone-plop ring.
//  • Ambient: every few seconds each pad sheds a faint ring broken into
//    uneven tapered arcs with a little radial wobble, so the pond feels alive.

const POOL = 48;

const vert = /* glsl */`
varying vec2 vUv;
void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const frag = /* glsl */`
uniform vec3 uColor;
uniform float uAlpha, uWidth, uBroken, uSeed, uT;
varying vec2 vUv;
void main(){
  float a = atan(vUv.y, vUv.x);
  float d = length(vUv);
  // Gentle radial wobble (bigger as the ring spreads) for broken ambient rings.
  float wob = uBroken * (0.4 + uT) * 0.02 * (sin(2.0*a+uSeed) + 0.7*sin(3.0*a+uSeed*1.7) + 0.4*sin(5.0*a+uSeed*2.3));
  float x = (d - 0.9 - wob) / uWidth;
  float ring = exp(-x * x * 4.0);
  // Broken arcs: 5 uneven segments that taper to points.
  float seg = 1.0;
  if (uBroken > 0.5) {
    float u = fract((a + uSeed) / 6.28318 * 5.0 + 0.15 * sin(a * 3.0 + uSeed));
    float span = 0.45 + 0.3 * sin(floor((a + uSeed) / 6.28318 * 5.0) * 7.1 + uSeed);
    seg = pow(max(0.0, sin(clamp(u / span, 0.0, 1.0) * 3.14159)), 0.7) * step(u, span);
    ring *= 0.75 + 0.25 * sin(u * 30.0 + uSeed); // swell/pinch along the arc
  }
  float al = ring * seg * uAlpha;
  if (al < 0.003) discard;
  gl_FragColor = vec4(uColor, al);
}`;

export class PadRipples {
  constructor(pond) {
    this.pond = pond;
    this.group = new THREE.Group();
    this.group.name = 'PadRipples';
    const geo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    this.rings = Array.from({ length: POOL }, () => {
      const mat = new THREE.ShaderMaterial({
        vertexShader: vert, fragmentShader: frag,
        uniforms: {
          uColor: { value: new THREE.Color('#d8f6ff') },
          uAlpha: { value: 0 }, uWidth: { value: 0.03 }, uBroken: { value: 0 },
          uSeed: { value: 0 }, uT: { value: 0 },
        },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 1; // over the water, under the pads
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return { mesh, mat, alive: false };
    });
    this._next = 0;
  }

  _spawn(o) {
    const r = this.rings[this._next];
    this._next = (this._next + 1) % POOL;
    Object.assign(r, { alive: true, t: 0, ...o });
    r.mat.uniforms.uBroken.value = o.broken ? 1 : 0;
    r.mat.uniforms.uSeed.value = Math.random() * 100;
    r.mesh.rotation.y = Math.random() * Math.PI * 2;
  }

  /** Frog landed on a pad at (x, z) of radius padR: two crisp staggered rings. */
  land(x, z, padR, strength = 1) {
    if (this.muted) return; // Frozen Pond
    for (let k = 0; k < 2; k++) {
      this._spawn({
        x, z, delay: k * 0.25, dur: 1.3,
        r0: padR * 0.95, r1: padR * 2.2,
        alpha: 0.45 * Math.min(1.4, strength), width: 0.08, ease: 'sine', broken: false,
      });
    }
  }

  _ambient(pad) {
    this._spawn({
      x: pad.x, z: pad.z, delay: 0, dur: 3.8 + Math.random() * 1.2,
      r0: pad.r * 0.85, r1: pad.r * 3.05,
      alpha: 0.2, width: 0.05, ease: 'linear', broken: true, pad,
    });
  }

  /** pads: live pad list (ambient rings follow drifting pads only at spawn). */
  update(dt, pads = []) {
    for (const p of pads) {
      if (p.swallowed || p.sinking) continue;
      // Timer lives on the pad (LilyPads starts it at -1 = unset): a Map of numbers boxed a new
      // heap number per pad per frame.
      let t = p.ambRippleT;
      if (!(t >= 0)) t = Math.random() * 5;
      t -= dt;
      if (t <= 0) { this._ambient(p); t = 3.5 + Math.random() * 2; }
      p.ambRippleT = t;
    }
    const level = this.pond.waterLevel + 0.035;
    for (const r of this.rings) {
      if (!r.alive) { r.mesh.visible = false; continue; }
      if (r.delay > 0) { r.delay -= dt; r.mesh.visible = false; continue; }
      r.t += dt / r.dur;
      if (r.t >= 1) { r.alive = false; r.mesh.visible = false; continue; }
      const e = r.ease === 'sine' ? Math.sin(r.t * Math.PI / 2) : r.t;
      const rad = (r.r0 + (r.r1 - r.r0) * e) / 0.9; // ring sits at 0.9 of the quad
      const swell = this.pond.swellAt ? this.pond.swellAt(r.x, r.z) : 0;
      r.mesh.position.set(r.x, level + swell, r.z);
      r.mesh.scale.setScalar(rad);
      const u = r.mat.uniforms;
      u.uT.value = r.t;
      u.uAlpha.value = r.alpha * (1 - r.t);
      // Keep the line a constant world thickness (thinning slightly as it fades).
      u.uWidth.value = r.width * (1 - r.t * 0.45) * (2.2 / rad);
      r.mesh.visible = true;
    }
  }
}
