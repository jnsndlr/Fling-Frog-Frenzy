import * as THREE from 'three';

// WHIRLPOOL — ported from Fling Frog (gameplay/Whirlpool.ts + shaders/whirlpool.frag.ts).
// Every so often a vortex forms somewhere in the pond: it gathers, then drains — pads inside
// its radius are dragged round and inward by the current, twist and dip as they near the core,
// and any pad that crosses the drain lip is sucked under along with every frog on it. After a
// short hold the swallowed pads are spat back out round the rim and the whirlpool settles.
// Never forms on lava. Distances are Fling Frog's px scaled to this pond (1800 px → 80 m).
export const WHIRLPOOL_TUNE = {
  radius: 16,        // m, full-grown pull radius
  core: 2.6,         // m, drain lip: a pad centre inside this goes under (draining phase)
  gather: 5, drain: 15, hold: 2, release: 4, settle: 3, // phase seconds
  waitMin: 40, waitMax: 60, // s between whirlpools
  firstWait: 25,     // s into a round before the first one may form
  inward: [0.45, 1.1], // m/s inward pull (base, + × strength); low vs tangent so pads lap ~1+ times before draining
  tangent: [1.2, 4.8], // m/s swirl (base, + × strength)
  dipRange: 2.7,     // m outside the core over which pads dip/shrink
  spitSpeed: [3.5, 6.8], // m/s pads fly out on release
};
const T = WHIRLPOOL_TUNE;
const PHASES = ['gathering', 'draining', 'holding', 'releasing', 'settling'];
const DUR = [T.gather, T.drain, T.hold, T.release, T.settle];

export class Whirlpool {
  constructor(pond) {
    this.pond = pond;
    this.phase = 'inactive';
    this.elapsed = 0;
    this.rotation = 0;
    this.wait = T.firstWait;
    this.x = 0; this.z = 0;
    this.lastQuadrant = undefined;
    this.drained = [];     // pad indices currently down the drain
    this.releaseClock = 0;
    this.onForm = null;    // (x, z)
    this.onSwallow = null; // (padIndex, x, z): a pad went under (callers drown its riders)
    this.onSpit = null;    // (padIndex, x, z)
    this.onDone = null;

    this.uniforms = { uSpin: { value: 0 }, uStrength: { value: 0 }, uAlpha: { value: 0 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, premultipliedAlpha: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.renderOrder = 2.5; // after the (transparent, order 2) water, before pads (3): never sorted under the water
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }

  get isActive() { return this.phase !== 'inactive'; }
  get pulling() { return this.phase === 'gathering' || this.phase === 'draining'; }
  get radius() {
    const age = this.phase === 'gathering' ? this.elapsed
      : this.phase === 'draining' ? T.gather + this.elapsed : T.gather + T.drain;
    return T.radius * (0.35 + 0.65 * Math.min(1, age / (T.gather + 4)));
  }
  get strength() {
    if (this.phase === 'gathering') return Math.min(1, this.elapsed / T.gather) ** 2;
    if (this.phase === 'draining' || this.phase === 'holding') return 1;
    if (this.phase === 'releasing') return 1 - Math.min(1, this.elapsed / T.release);
    return 0;
  }
  affects(x, z) { return this.pulling && Math.hypot(x - this.x, z - this.z) <= this.radius; }

  /** Back to idle (new round). Swallowed pads come straight back. */
  reset(lilyPads) {
    for (const i of this.drained) lilyPads?.release(i, 0);
    this.drained.length = 0;
    this.phase = 'inactive'; this.elapsed = 0; this.wait = T.firstWait;
    this.mesh.visible = false;
  }

  start(x, z) {
    this.x = x; this.z = z; this.elapsed = 0; this.rotation = 0; this.phase = 'gathering';
    this.onForm?.(x, z);
  }

  /** New quadrant each time, whole vortex clear of the shore. */
  startInPond() {
    const q = this.lastQuadrant === undefined ? Math.floor(Math.random() * 4)
      : (this.lastQuadrant + 1 + Math.floor(Math.random() * 3)) % 4;
    this.lastQuadrant = q;
    const a = (q + 0.15 + Math.random() * 0.7) * Math.PI / 2;
    const max = Math.max(0, this.pond.radiusToward(Math.cos(a), Math.sin(a)) - T.radius - 5);
    const d = max * Math.sqrt(0.25 + Math.random() * 0.75);
    this.start(Math.cos(a) * d, Math.sin(a) * d);
  }

  velocity(x, z) {
    const dx = x - this.x, dz = z - this.z, d = Math.hypot(dx, dz), R = this.radius;
    if (!this.pulling || d > R || d < 1e-3) return [0, 0];
    const s = this.strength;
    const inward = (T.inward[0] + T.inward[1] * s) * (0.6 + 0.4 * (1 - d / R));
    const tangent = (T.tangent[0] + T.tangent[1] * s) * Math.min(1, d / 3);
    // Clockwise seen from above (+y), matching the shader's spin.
    return [(-dx * inward - dz * tangent) / d, (-dz * inward + dx * tangent) / d];
  }

  /**
   * Run after lilyPads.step. `allowed` false keeps a new one from forming (lava, round over,
   * another hazard mid-attack); an active one always finishes.
   */
  update(dt, lilyPads, allowed, waterY) {
    if (!this.isActive) {
      if (allowed) this.wait = Math.max(0, this.wait - dt);
      if (allowed && this.wait === 0) this.startInPond();
    } else this._tick(dt);
    const pads = lilyPads.pads;
    if (this.pulling) {
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (p.underTimer > 0 || p.swallowed || p.ripT > 0) continue;
        const d = Math.hypot(p.x - this.x, p.z - this.z);
        if (d > this.radius) continue;
        // Entrained pads follow the current directly (inertia let them orbit the core forever).
        const [vx, vz] = this.velocity(p.x, p.z);
        p.vx = vx; p.vz = vz;
        p.rot = (p.rot || 0) - dt * this.strength * 1.2;
        const dip = THREE.MathUtils.clamp((d - T.core) / T.dipRange, 0, 1);
        p.shrink = Math.min(p.shrink, 0.45 + dip * 0.55);
        p.sink = Math.max(p.sink, (1 - dip) * 0.25 * this.strength);
        if (this.phase !== 'draining' || d > T.core) continue;
        lilyPads.hide(i);
        p.shrink = 0; p.vx = p.vz = 0;
        this.drained.push(i);
        this.onSwallow?.(i, p.x, p.z);
      }
    } else if (this.phase !== 'holding') {
      this.releaseClock += dt;
      while (this.drained.length && (this.releaseClock >= 0.3 || !this.isActive)) {
        this.releaseClock = Math.max(0, this.releaseClock - 0.3);
        const i = this.drained.shift(), p = pads[i];
        if (!p) continue;
        const a = Math.random() * Math.PI * 2, dist = 4.2 + Math.random() * 2.5;
        p.x = this.x + Math.cos(a) * dist; p.z = this.z + Math.sin(a) * dist;
        lilyPads.release(i, 0);
        p.shrink = 0.3;
        const sp = T.spitSpeed[0] + Math.random() * (T.spitSpeed[1] - T.spitSpeed[0]);
        p.vx = Math.cos(a) * sp; p.vz = Math.sin(a) * sp;
        this.onSpit?.(i, p.x, p.z);
      }
    }
    if (this.pulling || this.phase === 'holding') this.releaseClock = 0;
    this._draw(waterY);
  }

  _tick(dt) {
    this.elapsed += dt;
    this.rotation += dt * (0.25 + this.strength * 2.6);
    let i = PHASES.indexOf(this.phase);
    while (i >= 0 && this.elapsed >= DUR[i]) {
      this.elapsed -= DUR[i++];
      if (i === PHASES.length) {
        this.phase = 'inactive'; this.elapsed = 0;
        this.wait = T.waitMin + Math.random() * (T.waitMax - T.waitMin);
        this.onDone?.();
        break;
      }
      this.phase = PHASES[i];
    }
  }

  _draw(waterY) {
    if (!this.isActive) { this.mesh.visible = false; return; }
    const fade = this.phase === 'settling' ? 1 - this.elapsed / T.settle
      : this.phase === 'gathering' ? Math.min(1, this.elapsed / 1.5) : 1;
    const R = this.radius;
    this.mesh.visible = true;
    this.mesh.position.set(this.x, waterY + 0.04, this.z);
    this.mesh.scale.set(R, R, 1);
    this.uniforms.uSpin.value = this.rotation;
    this.uniforms.uStrength.value = this.strength;
    this.uniforms.uAlpha.value = fade;
  }
}

const VERT = /* glsl */`
varying vec2 vP;
void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

// Log-polar spiral: arms are straight lines there and inward flow is a translation, so
// streaks and foam travel down the funnel forever without winding up. Premultiplied alpha.
// vP.y is world -z (plane rotated -90° about x), so p = (x, -z): clockwise from above.
const FRAG = /* glsl */`
precision highp float;
varying vec2 vP;
uniform float uSpin, uStrength, uAlpha;
#define TAU 6.28318530718
float hash(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float pnoise(vec2 p, float per){
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  float x0 = mod(i.x, per), x1 = mod(i.x + 1.0, per);
  return mix(mix(hash(vec2(x0, i.y)), hash(vec2(x1, i.y)), u.x),
             mix(hash(vec2(x0, i.y + 1.0)), hash(vec2(x1, i.y + 1.0)), u.x), u.y);
}
float pfbm(vec2 p, float per){
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++){ v += a * pnoise(p, per); p = vec2(p.x * 2.0, p.y * 2.0 + 3.7); per *= 2.0; a *= 0.5; }
  return v;
}
void main(){
  vec2 p = vP;
  float r = length(p);
  if (r >= 1.0) discard;
  float s = uStrength, th = atan(p.y, p.x), lr = log(max(r, 0.004));
  float k = 1.4 + 1.1 * s;
  float a = (th - k * lr) / TAU;
  float spin = uSpin / TAU;
  float bands = pfbm(vec2((a + spin * 0.55) * 5.0, lr * 1.1 + uSpin * 0.28), 5.0);
  float foamN = pfbm(vec2((a + spin * 0.80) * 14.0, lr * 1.8 + uSpin * 0.45), 14.0);
  float strkN = pnoise(vec2((a + spin * 1.00) * 36.0, lr * 2.4 + uSpin * 0.60), 36.0);
  float glntN = pnoise(vec2((a + spin * 1.20) * 64.0, lr * 7.0 + uSpin * 1.10), 64.0);
  float edge  = 1.0 - smoothstep(0.62, 1.0, r + (bands - 0.5) * 0.35);
  float depth = (1.0 - smoothstep(0.0, 0.62, r)) * mix(0.35, 1.0, s);
  float eye   = (1.0 - smoothstep(0.02, 0.13, r)) * mix(0.3, 1.0, s);
  float foamW = smoothstep(0.1, 0.32, r) * edge;
  float lip   = exp(-pow((r - 0.17) / 0.05, 2.0)) * s;
  vec3 deep = vec3(0.01, 0.06, 0.14), mid = vec3(0.04, 0.30, 0.44), light = vec3(0.30, 0.70, 0.80), foamC = vec3(0.86, 0.97, 1.0);
  vec3 col = mix(mid, light, smoothstep(0.35, 0.75, bands) * 0.7);
  col = mix(col, deep, pow(depth, 1.3));
  vec2 dir = p / max(r, 0.001);
  float wall = smoothstep(0.08, 0.35, r) * (1.0 - smoothstep(0.35, 0.7, r));
  col *= 1.0 - 0.35 * dot(dir, vec2(-0.6, 0.8)) * wall * s;
  float alpha = edge * (0.18 + 0.30 * smoothstep(0.3, 0.8, bands) + 0.55 * depth) + eye * 0.35;
  float strk  = pow(1.0 - abs(2.0 * strkN - 1.0), 7.0) * foamW * (0.4 + 0.6 * s);
  float foam  = smoothstep(0.58, 0.78, foamN) * foamW * (0.3 + 0.7 * s);
  float spray = smoothstep(0.45, 0.7, foamN) * lip;
  float glint = smoothstep(0.88, 0.97, glntN) * foamW * s;
  float white = clamp(strk * 0.7 + foam * 0.85 + spray * 0.9 + glint, 0.0, 1.0);
  col = mix(col, foamC, white);
  alpha = max(alpha, white * 0.9 * edge);
  alpha = clamp(alpha, 0.0, 0.94) * uAlpha;
  gl_FragColor = vec4(col * alpha, alpha);
}`;
