import * as THREE from 'three';
import { FX } from './fxQuality.js';

// ==============================================================================
// STORM — the Thunderstorm sky's rain and lightning (Sky modifiers, Modifiers.js `storm`).
//
//   Rain: streaks falling in a box round the camera's target, plus splash rings popping on the
//   water. Both are one draw each with every bit of motion in the vertex shader: the CPU only
//   writes a time and a centre per frame. The Graphics preset (FX.k) trims how many draw.
//
//   Over a Frozen Pond the rain and rings are off (setSnow): IceSheet draws heavy snow instead.
//
//   Lightning (host decides; friends get 'fx' messages):
//     idle  — a quiet spell, 16–26 s (the first comes 10–16 s into the round).
//     warn  — WARN s: tiny static sparks and arcs crackle on the target pad (usually the leader's,
//             but it can be anyone's), and a hum builds. Frogs that hop off in time are fine.
//     strike — a jagged bolt, a white flash, thunder; every frog still on the pad is zapped
//             (stunned and coughs up bugs like a stomp: Combat.zap).
// ==============================================================================

export const STORM = {
  warn: 1,            // s of static on the target pad before the bolt
  first: [10, 16],    // s into the round before the first strike can start
  every: [16, 26],    // s between strikes
  rain: 2200,         // streaks at full quality
  rings: 320,         // splash rings at full quality
  box: 46,            // m: half-size of the rain box round the camera target
  height: 34,         // m: rain falls from this high
};

const rand = (a, b) => a + Math.random() * (b - a);
const SPARKS = 44, ARCS = 7, ARC_SEGS = 4, STATIC_R = 1.5; // the warning static

export class Storm {
  /** `pads()` = the pad list; `surfaceY(i)` = a pad's top; `pickTarget()` = pad index to strike (or -1); hooks: onWarn(pad), onStrike(pad). */
  constructor(scene, { pads, surfaceY, pickTarget, waterLevel }) {
    this.pads = pads;
    this.surfaceY = surfaceY;
    this.snowy = false;
    this._zapT = 0;
    this.pickTarget = pickTarget;
    this.waterLevel = waterLevel;
    this.on = false;
    this.phase = 'idle'; this.t = 0; this.pad = -1;
    this.onWarn = null; this.onStrike = null;
    this.flash = 0; // 0..1 white flash (main.js draws it)

    // --- rain streaks: 2 verts per drop; `tail` 0 = head, 1 = tail.
    const n = STORM.rain, seeds = new Float32Array(n * 2 * 3), tail = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const sx = Math.random(), sy = Math.random(), sz = Math.random();
      for (let k = 0; k < 2; k++) { seeds.set([sx, sy, sz], (i * 2 + k) * 3); tail[i * 2 + k] = k; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    g.setAttribute('tail', new THREE.BufferAttribute(tail, 1));
    this.uniforms = {
      uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uBox: { value: STORM.box },
      uHeight: { value: STORM.height }, uWater: { value: waterLevel }, uWind: { value: new THREE.Vector2() },
    };
    this.rain = new THREE.LineSegments(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, fog: false,
      vertexShader: /* glsl */ `
attribute float tail;
uniform float uTime, uBox, uHeight, uWater; uniform vec3 uCenter; uniform vec2 uWind;
varying float vA;
void main(){
  float fall = 26.0 + position.z * 8.0;                       // m/s
  float y = mod(position.y * uHeight - uTime * fall, uHeight);
  vec2 xz = (position.xy * 2.0 - 1.0) * uBox;
  xz = mod(xz - uCenter.xz + uBox, 2.0 * uBox) - uBox + uCenter.xz; // wraps round the camera target
  vec3 p = vec3(xz.x, uWater + y, xz.y);
  vec3 v = vec3(uWind.x - 3.0, -fall, uWind.y - 1.5);
  p -= v * tail * 0.045;                                       // streak tail trails the head
  vA = (1.0 - tail * 0.8) * smoothstep(0.0, 2.0, y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying float vA;
void main(){ gl_FragColor = vec4(0.78, 0.86, 0.95, 0.42 * vA); }`,
    }));
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 5;
    this.rain.visible = false;
    scene.add(this.rain);

    // --- splash rings on the water: points, each cycling to a new random spot.
    const m = STORM.rings, rs = new Float32Array(m * 3);
    for (let i = 0; i < m * 3; i++) rs[i] = Math.random();
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(rs, 3));
    this.rings = new THREE.Points(rg, new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, uPx: { value: 1 } }, transparent: true, depthWrite: false, fog: false,
      vertexShader: /* glsl */ `
uniform float uTime, uBox, uWater, uPx; uniform vec3 uCenter;
varying float vAge;
float h(float n){ return fract(sin(n) * 43758.5453); }
void main(){
  float rate = 1.4 + position.z;                // rings per second per point
  float c = uTime * rate + position.x * 7.0;
  float cyc = floor(c); vAge = fract(c);
  vec2 xz = (vec2(h(cyc + position.y * 91.0), h(cyc * 1.7 + position.x * 53.0)) * 2.0 - 1.0) * uBox * 0.8 + uCenter.xz;
  vec4 mv = modelViewMatrix * vec4(xz.x, uWater + 0.03, xz.y, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPx * (3.0 + 18.0 * vAge) * 30.0 / -mv.z;
}`,
      fragmentShader: /* glsl */ `
varying float vAge;
void main(){
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float ring = smoothstep(0.62, 0.8, r) * (1.0 - smoothstep(0.8, 1.0, r));
  gl_FragColor = vec4(0.85, 0.92, 1.0, ring * (1.0 - vAge) * 0.55);
}`,
    }));
    this.rings.frustumCulled = false;
    this.rings.visible = false;
    scene.add(this.rings);

    // --- warning static on the target pad: flickering sparks and a few tiny arcs.
    const zap = (obj) => { obj.frustumCulled = false; obj.visible = false; obj.renderOrder = 11; scene.add(obj); return obj; };
    const additive = { color: '#cfe6ff', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false };
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
    this.sparks = zap(new THREE.Points(pg, new THREE.PointsMaterial({ ...additive, size: 0.7 })));
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ARCS * ARC_SEGS * 2 * 3), 3));
    this.arcs = zap(new THREE.LineSegments(lg, new THREE.LineBasicMaterial(additive)));

    // --- the bolt: one jagged line strip from the clouds to the pad (rebuilt in place per strike).
    this.boltPts = new Float32Array(16 * 3);
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(this.boltPts, 3));
    this.bolt = new THREE.Line(bg, new THREE.LineBasicMaterial({ color: '#f4f8ff', transparent: true, fog: false }));
    this.bolt.frustumCulled = false;
    this.bolt.visible = false;
    this.bolt.renderOrder = 7;
    this.boltT = 0;
    scene.add(this.bolt);
  }

  /** Turn the storm on or off (Sky modifier). */
  set(on) {
    if (on === this.on) return;
    this.on = on;
    this.setSnow(this.snowy);
    this.reset();
  }

  /** Snow instead of rain (Frozen Pond): the lightning stays, the water drops don't. */
  setSnow(snowy) {
    this.snowy = snowy;
    this.rain.visible = this.rings.visible = this.on && !snowy;
  }

  /** New round: a fresh quiet spell before the first strike. */
  reset() {
    this.phase = 'idle'; this.t = rand(...STORM.first); this.pad = -1;
    this.sparks.visible = this.arcs.visible = false; this.bolt.visible = false; this.flash = 0;
  }

  setPixelRatio(px) { this.rings.material.uniforms.uPx.value = px; }

  /**
   * Per frame. `host` = this game decides the strikes (solo or host; friends follow 'fx').
   * `active` = the round is running (no strikes on the title, intro or results).
   */
  update(dt, time, center, wind, host, active) {
    if (!this.on) return;
    const U = this.uniforms;
    U.uTime.value = time; U.uCenter.value.copy(center); U.uWind.value.set(wind.x, wind.z);
    this.rain.geometry.setDrawRange(0, Math.round(STORM.rain * FX.k) * 2);
    this.rings.geometry.setDrawRange(0, Math.round(STORM.rings * FX.k));

    if (this.boltT > 0) {
      this.boltT -= dt;
      this.bolt.visible = this.boltT > 0 && (this.boltT > 0.18 || Math.sin(this.boltT * 90) > 0); // flicker out
    }
    this.flash = Math.max(0, this.flash - dt * 3.2);

    if (this.phase === 'warn') this._static(dt);
    if (!host || !active) return;
    this.t -= dt;
    if (this.t > 0) return;
    if (this.phase === 'idle') {
      const pad = this.pickTarget();
      if (pad < 0) { this.t = 1; return; } // nobody worth striking: look again soon
      this.warn(pad);
      this.onWarn?.(pad);
    } else if (this.phase === 'warn') {
      const pad = this.pad;
      this.strike(pad);
      this.onStrike?.(pad);
    }
  }

  /** Re-scatter the warning static ~20 times a second so it jitters. */
  _static(dt) {
    const pad = this.pads()[this.pad];
    if (!pad || (this._zapT -= dt) > 0) return;
    this._zapT = 0.05;
    const y = this.surfaceY(this.pad) + 0.15, build = 1 - this.t / STORM.warn; // 0 → 1: thicker as it nears
    const P = this.sparks.geometry.attributes.position, A = this.arcs.geometry.attributes.position;
    for (let i = 0; i < SPARKS; i++) {
      const a = rand(0, Math.PI * 2), r = rand(0, STATIC_R);
      P.setXYZ(i, pad.x + Math.cos(a) * r, y + rand(0, 0.9), pad.z + Math.sin(a) * r);
    }
    this.sparks.geometry.setDrawRange(0, Math.round(SPARKS * (0.4 + 0.6 * build)));
    let v = 0;
    for (let i = 0; i < ARCS; i++) {
      let a = rand(0, Math.PI * 2), r = rand(0, STATIC_R * 0.8);
      let x = pad.x + Math.cos(a) * r, z = pad.z + Math.sin(a) * r, h = y + rand(0, 0.4);
      for (let k = 0; k < ARC_SEGS; k++) {
        A.setXYZ(v++, x, h, z);
        x += rand(-0.35, 0.35); z += rand(-0.35, 0.35); h = Math.max(y, h + rand(-0.25, 0.35));
        A.setXYZ(v++, x, h, z);
      }
    }
    P.needsUpdate = A.needsUpdate = true;
  }

  /** Start the warning on `pad` (the host's call, or a friend following it). */
  warn(pad) {
    this.phase = 'warn'; this.t = STORM.warn; this.pad = pad;
    this._zapT = 0; this._static(0);
    this.sparks.visible = this.arcs.visible = true;
  }

  /** Draw the strike on `pad` (the zap itself is main.js's onStrike, host only). */
  strike(pad) {
    this.phase = 'idle'; this.t = rand(...STORM.every);
    this.sparks.visible = this.arcs.visible = false;
    const p = this.pads()[pad];
    if (!p) return;
    const P = this.boltPts, n = P.length / 3, top = 60;
    let x = p.x + rand(-6, 6), z = p.z + rand(-6, 6);
    for (let i = 0; i < n; i++) {
      const k = i / (n - 1);
      const jag = (1 - k) * 2.2;
      x += (p.x - x) * (1 / (n - i)) + rand(-jag, jag);
      z += (p.z - z) * (1 / (n - i)) + rand(-jag, jag);
      if (i === n - 1) { x = p.x; z = p.z; }
      P[i * 3] = x; P[i * 3 + 1] = this.waterLevel + top * (1 - k); P[i * 3 + 2] = z;
    }
    this.bolt.geometry.attributes.position.needsUpdate = true;
    this.bolt.visible = true;
    this.boltT = 0.32;
    this.flash = 1;
  }
}
