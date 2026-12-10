import * as THREE from 'three';
import { themeUniforms } from './themes.js';
import { iceHole } from './Ice.js';

// WHIRLPOOL — ported from Fling Frog (gameplay/Whirlpool.ts + shaders/whirlpool.frag.ts).
// Every so often a vortex forms somewhere in the pond: it gathers, then drains — pads inside
// its radius are dragged round and inward by the current, twist and dip as they near the core,
// and any pad that crosses the drain lip is sucked under along with every frog on it. After a
// short hold the swallowed pads are spat back out round the rim and the whirlpool settles.
// On a lava pond it becomes a molten vortex (theme lavaMix recolours it: crusted walls, glowing
// eye, ember spray). Never forms mid-eruption. On a Frozen Pond it has to break
// through first: cracks spread (the warning), the ice shatters into a hole, the vortex turns in it,
// and the ice closes over as it settles. Distances are Fling Frog's px scaled to this pond (1800 px → 80 m).
export const WHIRLPOOL_TUNE = {
  radius: 16,        // m, full-grown pull radius
  iceRadius: 11,     // m, on a Frozen Pond: the size of the hole (and the pull), full-size from the start
  crack: 3,          // s of cracks spreading before the ice gives way
  core: 2.6,         // m, drain lip: a pad centre inside this goes under (draining phase)
  gather: 5, drain: 15, hold: 2, release: 4, settle: 3, // phase seconds
  waitMin: 40, waitMax: 60, // s between whirlpools
  firstWait: 25,     // s into a round before the first one may form
  inward: [0.45, 1.1], // m/s inward pull (base, + × strength); low vs tangent so pads lap ~1+ times before draining
  tangent: [1.2, 4.8], // m/s swirl (base, + × strength)
  outerSwirl: 0.6,   // × tangent at the rim (1 at the eye): slower outer rotation
  spinRate: [0.2, 2.0], // rad/s visual spin (base, + × strength)
  dipRange: 2.7,     // m outside the core over which pads shrink
  depth: 4.5,        // m, funnel depth at the eye at full strength
  wallEnd: 0.92,     // fraction of the radius where the funnel meets flat water
  wallPow: 2.4,      // funnel profile: higher = flatter rim, steeper throat
  spitSpeed: [3.5, 6.8], // m/s pads fly out on release
  // Look: colours come from the pond theme so the funnel matches the water around it.
  rimGain: 0.62,     // × theme waterDeep at the funnel rim (matches the lit pond surface)
  eyeGain: 0.07,     // × theme waterDeep down the throat
  rimFoam: 0.85,     // foam band where the funnel meets flat water
  sprayMax: 220,     // throat spray droplets
  sprayRate: 90,     // droplets/s at full strength
};
const T = WHIRLPOOL_TUNE;
const PHASES = ['cracking', 'gathering', 'draining', 'holding', 'releasing', 'settling'];
const DUR = [T.crack, T.gather, T.drain, T.hold, T.release, T.settle];

export class Whirlpool {
  constructor(pond) {
    this.pond = pond;
    this.depthNow = 0;   // m, current eye depth (strength × fade)
    this.phase = 'inactive';
    this.elapsed = 0;
    this.rotation = 0;
    this.wait = T.firstWait;
    this.x = 0; this.z = 0;
    this.lastQuadrant = undefined;
    this.drained = [];     // pad indices currently down the drain
    this.releaseClock = 0;
    this.frozen = false;   // the pond is ice (set with the twists)
    this.ice = false;      // this whirlpool broke through ice
    this.onForm = null;    // (x, z)
    this.onSwallow = null; // (padIndex, x, z): a pad went under (callers drown its riders)
    this.onSpit = null;    // (padIndex, x, z)
    this.onDone = null;

    this.uniforms = { uSpin: { value: 0 }, uStrength: { value: 0 }, uAlpha: { value: 0 },
      uDepthNow: { value: 0 }, uWallEnd: { value: T.wallEnd }, uWallPow: { value: T.wallPow },
      uWaterShallow: themeUniforms.uWaterShallow, uWaterDeep: themeUniforms.uWaterDeep, uWaterFoam: themeUniforms.uWaterFoam,
      uLava: themeUniforms.uLavaMix, uLavaCool: themeUniforms.uLavaCool, uLavaHot: themeUniforms.uLavaHot,
      uLavaBright: themeUniforms.uLavaBright, uLavaCrustCol: themeUniforms.uLavaCrustCol,
      uRimGain: { value: T.rimGain }, uEyeGain: { value: T.eyeGain }, uRimFoam: { value: T.rimFoam } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, premultipliedAlpha: true, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(funnelGeometry(), mat);
    this.mesh.renderOrder = 2.5; // after the (transparent, order 2) water, before pads (3): never sorted under the water
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this._buildSpray();
  }

  /** Throat spray: droplets flung up off the drain lip, whirled round, falling back in. */
  _buildSpray() {
    const n = T.sprayMax;
    this.drops = Array.from({ length: n }, () => ({ life: 0, a: 0, r: 0, y: 0, vy: 0, vr: 0, w: 0 }));
    this.dropPos = new Float32Array(n * 3);
    this.dropA = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.dropPos, 3));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.dropA, 1));
    this.sprayAcc = 0;
    this.spray = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: { uFoam: themeUniforms.uWaterFoam, uEmber: themeUniforms.uEmberColor, uLava: themeUniforms.uLavaMix, uSize: { value: 0.22 } },
      transparent: true, depthWrite: false,
      vertexShader: `attribute float aAlpha; varying float vA; uniform float uSize;
        void main(){ vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = uSize * 900.0 / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uFoam, uEmber; uniform float uLava; varying float vA;
        void main(){ vec2 c = gl_PointCoord - 0.5; float d = dot(c, c); if (d > 0.25) discard;
          vec3 col = mix(uFoam, uEmber * 2.2 * (0.6 + 0.6 * vA), uLava); // lava: glowing ember gobs
          gl_FragColor = vec4(col, vA * (1.0 - d * 4.0));
          #include <colorspace_fragment>
        }`,
    }));
    this.spray.frustumCulled = false;
    this.spray.renderOrder = 4;
    this.spray.visible = false;
  }

  _updateSpray(dt, waterY) {
    const on = this.isActive ? this.strength * (this.phase === 'settling' ? 0 : 1) : 0;
    this.sprayAcc += dt * T.sprayRate * on;
    const eyeY = waterY + this.heightAt(this.x + T.core, this.z);
    let live = 0;
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      if (d.life <= 0 && this.sprayAcc >= 1) {
        this.sprayAcc -= 1;
        d.life = 0.7 + Math.random() * 0.6; d.max = d.life;
        d.a = Math.random() * Math.PI * 2; d.r = T.core * (0.7 + Math.random() * 0.6);
        d.y = eyeY; d.vy = 1.5 + Math.random() * 2.5 * on; d.vr = 0.6 + Math.random() * 1.2;
        d.w = 2.5 + Math.random() * 1.5; // rad/s round the eye
      }
      if (d.life > 0) {
        d.life -= dt; d.vy -= 9 * dt; d.y += d.vy * dt; d.r += d.vr * dt; d.a -= d.w * dt;
        this.dropPos[i * 3] = this.x + Math.cos(d.a) * d.r;
        this.dropPos[i * 3 + 1] = d.y;
        this.dropPos[i * 3 + 2] = this.z + Math.sin(d.a) * d.r;
        this.dropA[i] = Math.max(0, d.life / d.max) * 0.9;
        live++;
      } else this.dropA[i] = 0;
    }
    this.sprayAcc = Math.min(this.sprayAcc, 4);
    this.spray.visible = live > 0;
    if (live) {
      this.spray.geometry.attributes.position.needsUpdate = true;
      this.spray.geometry.attributes.aAlpha.needsUpdate = true;
    }
  }

  get isActive() { return this.phase !== 'inactive'; }
  get pulling() { return this.phase === 'gathering' || this.phase === 'draining'; }
  get radius() {
    if (this.ice) return T.iceRadius;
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
  /** Radius of the open water it has broken in the ice (0: no hole). Closes as it settles. */
  get holeRadius() {
    if (!this.ice || !this.isActive || this.phase === 'cracking') return 0;
    return this.phase === 'settling' ? this.radius * Math.max(0, 1 - this.elapsed / T.settle) : this.radius;
  }
  /** Funnel surface offset below the water level at (x, z) (<= 0). Mirrors funnelH() in VERT. */
  heightAt(x, z) {
    if (!this.isActive || this.depthNow <= 0) return 0;
    const r = Math.hypot(x - this.x, z - this.z) / this.radius;
    return -this.depthNow * Math.pow(Math.max(0, 1 - r / T.wallEnd), T.wallPow);
  }
  affects(x, z) { return this.pulling && Math.hypot(x - this.x, z - this.z) <= this.radius; }

  /** Back to idle (new round). Swallowed pads come straight back. */
  reset(lilyPads) {
    for (const i of this.drained) lilyPads?.release(i, 0);
    this.drained.length = 0;
    this.phase = 'inactive'; this.elapsed = 0; this.wait = T.firstWait;
    this.mesh.visible = false; this.depthNow = 0;
    this.ice = false; iceHole.r = 0;
    if (this.pond.vortex) this.pond.vortex.value.set(0, 0, 1, 0);
    for (const p of lilyPads?.pads ?? []) p.wy = p.wtx = p.wtz = 0;
  }

  start(x, z) {
    this.x = x; this.z = z; this.elapsed = 0; this.rotation = 0;
    this.ice = this.frozen; this.phase = this.ice ? 'cracking' : 'gathering';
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
    // Swirl eases off toward the rim (outerSwirl at the edge) so the outer ring turns slower.
    const tangent = (T.tangent[0] + T.tangent[1] * s) * Math.min(1, d / 3) * (1 - (1 - T.outerSwirl) * d / R);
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
    iceHole.x = this.x; iceHole.z = this.z; iceHole.r = this.holeRadius;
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
    this._updateSpray(dt, waterY);
    // Every floating pad sits on the funnel surface, tilted down its slope.
    for (const p of pads) {
      if (!this.isActive || p.underTimer > 0) { p.wy = p.wtx = p.wtz = 0; continue; }
      const e = 0.4, h = this.heightAt(p.x, p.z);
      p.wy = h;
      p.wtx = (this.heightAt(p.x + e, p.z) - h) / e; // dh/dx
      p.wtz = (this.heightAt(p.x, p.z + e) - h) / e; // dh/dz
    }
  }

  _tick(dt) {
    this.elapsed += dt;
    this.rotation += dt * (T.spinRate[0] + this.strength * T.spinRate[1]);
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
    if (!this.isActive || this.phase === 'cracking') {
      this.mesh.visible = false; this.depthNow = 0;
      this.pond.vortex?.value.set(0, 0, 1, 0);
      return;
    }
    const fade = this.phase === 'settling' ? 1 - this.elapsed / T.settle
      : this.phase === 'gathering' ? Math.min(1, this.elapsed / 1.5) : 1;
    const R = this.ice ? Math.max(0.01, this.holeRadius) : this.radius;
    this.mesh.visible = true;
    // Funnel deepens with the pull (a shallow dimple while it gathers), flattens as it settles.
    this.depthNow = T.depth * fade * (0.15 + 0.85 * this.strength);
    this.mesh.position.set(this.x, waterY, this.z);
    this.mesh.scale.set(R, 1, R);
    this.uniforms.uDepthNow.value = this.depthNow;
    // Pond water fades out over the funnel so the dipped surface shows through.
    this.pond.vortex?.value.set(this.x, this.z, R, fade);
    this.uniforms.uSpin.value = this.rotation;
    this.uniforms.uStrength.value = this.strength;
    this.uniforms.uAlpha.value = fade;
  }
}

// Radial grid in the xz plane, unit radius, rings packed toward the eye (where the funnel bends).
function funnelGeometry(rings = 56, segs = 128) {
  const pos = [], idx = [];
  for (let r = 0; r <= rings; r++) {
    const u = Math.pow(r / rings, 1.6);
    for (let s = 0; s <= segs; s++) {
      const a = s / segs * Math.PI * 2;
      pos.push(Math.cos(a) * u, 0, Math.sin(a) * u);
    }
  }
  const row = segs + 1;
  for (let r = 0; r < rings; r++) for (let s = 0; s < segs; s++) {
    const a = r * row + s, b = a + 1, d = a + row, e = d + 1;
    idx.push(a, d, b, b, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

const VERT = /* glsl */`
uniform float uDepthNow, uWallEnd, uWallPow;
varying vec2 vP;
varying float vSlope;
float funnelH(float r){ return -uDepthNow * pow(max(0.0, 1.0 - r / uWallEnd), uWallPow); }
void main() {
  float r = length(position.xz);
  vP = vec2(position.x, -position.z);
  vec3 p = position;
  p.y = funnelH(r); // metres (mesh y scale is 1)
  // Wall steepness for shading: dh/dr per world metre (xz is scaled by the radius).
  float R = length(modelMatrix[0].xyz);
  vSlope = (funnelH(r) - funnelH(r + 0.01)) / (0.01 * R);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

// Log-polar spiral: arms are straight lines there and inward flow is a translation, so
// streaks and foam travel down the funnel forever without winding up. Premultiplied alpha.
// vP.y is world -z (plane rotated -90° about x), so p = (x, -z): clockwise from above.
const FRAG = /* glsl */`
precision highp float;
varying vec2 vP;
varying float vSlope;
uniform float uSpin, uStrength, uAlpha, uRimGain, uEyeGain, uRimFoam;
uniform vec3 uWaterShallow, uWaterDeep, uWaterFoam;
uniform float uLava;
uniform vec3 uLavaCool, uLavaHot, uLavaBright, uLavaCrustCol;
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
  float lip   = exp(-pow((r - 0.17) / 0.09, 2.0)) * s * 0.5; // soft churn at the drain lip (a thin band read as a hard ring)
  // Theme colours (linear): rim matches the lit pond, darkening to the eye.
  vec3 mid = uWaterDeep * uRimGain;
  vec3 light = mix(mid, uWaterShallow * 0.75, 0.55);
  vec3 deep = uWaterDeep * uEyeGain;
  vec3 foamC = uWaterFoam * 0.92;
  vec3 col = mix(mid, light, smoothstep(0.35, 0.75, bands) * 0.7);
  col = mix(col, deep, pow(depth, 1.3));
  vec2 dir = p / max(r, 0.001);
  float wall = smoothstep(0.08, 0.35, r) * (1.0 - smoothstep(0.35, 0.7, r));
  col *= 1.0 - 0.35 * dot(dir, vec2(-0.6, 0.8)) * wall * s;
  // Wall shading: steeper = darker, and the side facing the sun (top-left) catches light.
  float steep = clamp(vSlope * 0.9, 0.0, 1.0);
  col *= 1.0 - 0.45 * steep;
  col += vec3(0.10, 0.16, 0.16) * steep * max(0.0, dot(dir, vec2(-0.6, 0.8)));
  float alpha = edge * (0.18 + 0.30 * smoothstep(0.3, 0.8, bands) + 0.55 * depth) + eye * 0.35;
  // The real pond water covers the outer funnel (Pond uVortex fades it only over 0.35..0.6 R),
  // so the funnel body is solid only in the deep middle; outside it just lays streaks/foam
  // over the water, fading to nothing well before the mesh edge (no seam, no hard ring).
  float strk  = pow(1.0 - abs(2.0 * strkN - 1.0), 7.0) * foamW * (0.4 + 0.6 * s);
  float foam  = smoothstep(0.58, 0.78, foamN) * foamW * (0.3 + 0.7 * s);
  float spray = smoothstep(0.45, 0.7, foamN) * lip;
  float glint = smoothstep(0.88, 0.97, glntN) * foamW * s;
  // Ragged foam ring where the funnel wall meets flat water, churning round with the spin.
  float rimN = pfbm(vec2((th / TAU + spin * 0.3) * 24.0, uSpin * 0.5), 24.0);
  float rimBand = exp(-pow((r - 0.7 - (rimN - 0.5) * 0.08) / 0.045, 2.0));
  float rimFoam = rimBand * smoothstep(0.35, 0.65, rimN) * uRimFoam * (0.35 + 0.65 * s);
  float white = clamp(strk * 0.7 + foam * 0.85 + spray * 0.9 + glint + rimFoam, 0.0, 1.0);
  white *= 0.75; // streaks read as foam on the water, not paint
  col = mix(col, foamC, white);
  if (uLava > 0.0) {
    // Molten vortex: dark crust plates on the rim swirl into hotter flow down the wall, and the
    // eye glows white-hot. Foam streaks become bright tearing seams between crust plates.
    float heat = clamp(depth * 1.2 + (bands - 0.5) * 0.5, 0.0, 1.0);
    vec3 lc = mix(uLavaCool, uLavaHot, smoothstep(0.1, 0.8, heat));
    float crust = smoothstep(0.45, 0.7, foamN) * foamW * (1.0 - depth);
    lc = mix(lc, uLavaCrustCol, crust * 0.85);
    lc += uLavaHot * (strk * 0.9 + rimFoam * 0.6) * (1.0 - crust);
    lc = mix(lc, uLavaBright * 2.0, eye + pow(depth, 3.0) * 0.6);
    lc *= 1.0 - 0.3 * steep * (1.0 - depth);
    col = mix(col, lc, uLava);
    white = mix(white, max(white, crust), uLava);
  }
  float body = 1.0 - smoothstep(0.4, 0.62, r);
  float outer = 1.0 - smoothstep(0.78, 0.96, r);
  alpha = max(body, max(alpha * 0.35, white * 0.9) * outer);
  alpha = clamp(alpha, 0.0, 1.0) * uAlpha;
  gl_FragColor = vec4(col * alpha, alpha);
  #include <colorspace_fragment>
}`;
