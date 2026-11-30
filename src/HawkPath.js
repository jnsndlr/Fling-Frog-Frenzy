import * as THREE from 'three';

// ==============================================================================
// HawkPath — the strafe band projected on the water along the hawk's swoop line.
// Ported from Fling-Frog's HawkEffects.drawLine (Phaser Graphics) to one fragment
// shader on a flat quad: blood-red band, painterly mottling, torn edges raked with
// streaks, chevrons surging down the dive, and a skimming wake behind the hawk.
//
// The shader works in "line space" in units of the band's half-width w:
//   x = 0 at the line start (runUp before the pad) → len, along the dive
//   y = -1 .. 1 across the band (the quad reaches a bit wider for the bleed).
// All Fling-Frog pixel sizes are divided by its catchRadius (65 px) to get these.
// ==============================================================================

export const PATH_TUNE = {
  runUp: 8.6,       // band starts this many w before the pad (560 / 65)
  overshoot: 12.6,  // and runs this far past it (820 / 65)
  reach: 1.7,       // quad half-height (bleed + streaks outside the edge)
};

const vert = /* glsl */`
  uniform float uLen;
  varying vec2 vL;
  void main() {
    vL = vec2((position.x + 0.5) * uLen, position.z * 2.0 * ${PATH_TUNE.reach.toFixed(2)});
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const frag = /* glsl */`
  uniform float uLen, uRunUp, uFrom, uAppear, uUrgency, uFlow, uPulse, uWake;
  uniform vec3 cFill, cFillEdge, cDabDark, cDabWarm, cEdge, cBleed, cChev0, cChev1, cChev2, cWake;
  varying vec2 vL;

  const float CHEV_GAP = 2.31;   // 150 px
  const float STREAK_GAP = 0.34; // 22 px
  const float TEAR = 0.154;      // 10 px

  float hash(float i, float s) { return fract(sin(i * 127.1 + s * 311.7) * 43758.5453); }
  float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y);
  }

  vec4 acc = vec4(0.0);  // premultiplied, painted back to front
  void over(vec3 c, float a) { a = clamp(a, 0.0, 1.0); acc = vec4(c * a, a) + acc * (1.0 - a); }

  float fadeEnds(float x) { return clamp(min(x, uLen - x) / 2.46, 0.0, 1.0); }

  // Sharp ">" pointing down the dive, centred at cx, h tall, fattened by grow.
  float chevron(vec2 p, float cx, float h, float grow) {
    float half_ = h * 0.5 + grow, back = h * 0.34 + grow * 0.7, t = h * 0.13 + grow * 1.4;
    float ay = abs(p.y);
    if (ay > half_) return 0.0;
    float xl = cx - back * (ay / half_);
    float d = min(p.x - xl, xl + t - p.x);
    return smoothstep(-0.01, 0.01, d);
  }

  void main() {
    vec2 p = vL;
    float x = p.x, y = p.y, ay = abs(y), side = sign(y + 1e-5);
    if (x > uLen || x < uFrom - 4.0) discard;
    if (x < uFrom) {
      // Skimming wake behind the diving hawk: spray where it's lowest.
      if (uWake < 0.5) discard;
      float tail = max(0.0, uFrom - 4.0);
      float kk = clamp((x - tail) / max(0.01, uFrom - tail), 0.0, 1.0);
      float near = 1.0 - min(1.0, abs(x - uRunUp) / 7.7);
      float hgt = (0.05 + 0.12 * kk) * near;
      float wa = kk * near * 0.55 * smoothstep(hgt, hgt * 0.5, ay);
      if (wa < 0.003) discard;
      gl_FragColor = vec4(cWake, wa);
      return;
    }
    float fe = fadeEnds(x);
    float A = uAppear * fe;

    // Band fill, deepening toward the edges.
    if (ay < 1.0) {
      over(cFill, 0.1 * A);
      if (ay > 0.6) over(cFillEdge, 0.05 * A);
      // Painterly dabs: long flat blotches along the stroke, fixed in line space.
      float n = vnoise(vec2(x / 1.1, y / 0.22));
      float m = vnoise(vec2(x / 0.7 + 17.0, y / 0.16 + 5.0));
      float dab = smoothstep(0.55, 0.85, n) * (0.8 + 0.2 * uUrgency);
      over(m < 0.4 ? cDabDark : cDabWarm, dab * 0.12 * A);
    }

    float scroll = uFlow * 0.6;
    float edgeA = 0.4 * uAppear * fe;
    // Soft red bleed just outside the edge.
    if (ay > 0.97 && ay < 1.22) over(cBleed, edgeA * 0.1);

    // Ragged ribbon: cells fixed in scrolling space so the tear keeps its shape as it flows.
    float seed = side > 0.0 ? 7.0 : 3.0;
    float kf = (x + scroll) / TEAR, k = floor(kf), f = fract(kf);
    float o0 = 1.0 + hash(k, seed) * 0.046 + (hash(k, seed + 1.0) > 0.8 ? 0.077 : 0.0);
    float o1 = 1.0 + hash(k + 1.0, seed) * 0.046 + (hash(k + 1.0, seed + 1.0) > 0.8 ? 0.077 : 0.0);
    float i0 = 0.985 - hash(k, seed + 2.0) * 0.03 - (hash(k, seed + 3.0) > 0.85 ? 0.06 : 0.0);
    float i1 = 0.985 - hash(k + 1.0, seed + 2.0) * 0.03 - (hash(k + 1.0, seed + 3.0) > 0.85 ? 0.06 : 0.0);
    float outer = mix(o0, o1, f), inner = mix(i0, i1, f);
    if (ay > inner && ay < outer) over(cEdge, edgeA);

    // Slivers torn off the edge, sharp tails pointing down the dive.
    float s = floor((x + scroll) / STREAK_GAP);
    for (int j = 0; j < 10; j++) {
      float i = s - float(j);
      float r = hash(i, seed + 5.0);
      float x0 = i * STREAK_GAP - scroll + r * STREAK_GAP;
      float len = 0.62 + hash(i, seed + 6.0) * 2.15;
      float u = (x - x0) / len;
      if (u < 0.0 || u > 1.0) continue;
      float thick = (0.023 + hash(i, seed + 7.0) * 0.046) * 0.5;
      float y0 = side * (1.0 + (hash(i, seed + 8.0) - 0.35) * 0.28);
      float drift = side * hash(i, seed + 9.0) * 0.12;
      float prof = u < 0.2 ? u / 0.2 : 1.0 - (u - 0.2) / 0.8;
      float cy = y0 + drift * u;
      if (abs(y - cy) < thick * prof) over(cEdge, edgeA * (0.35 + 0.45 * r));
    }

    // Chevrons surging down the middle; they pulse harder as the hawk lines up.
    float ca = (0.55 + 0.15 * uUrgency) * uPulse * uAppear;
    float cx = uFrom + mod(uFlow, CHEV_GAP) + floor((x - uFrom - mod(uFlow, CHEV_GAP)) / CHEV_GAP + 0.5) * CHEV_GAP;
    for (int j = -1; j <= 1; j++) {
      float c = cx + float(j) * CHEV_GAP;
      if (c < uFrom) continue;
      float a = min(1.0, ca * fadeEnds(c));
      over(cChev0, a * 0.1 * chevron(p, c, 1.2, 0.077));
      over(cChev1, a * 0.16 * chevron(p, c, 1.2, 0.03));
      over(cChev2, a * chevron(p, c, 1.2, 0.0));
    }

    if (acc.a < 0.003) discard;
    gl_FragColor = vec4(acc.rgb / acc.a, acc.a);
  }
`;

const POND = {
  cFill: 0xb02a18, cFillEdge: 0xd83a24, cDabDark: 0x8e2416, cDabWarm: 0xd9442a,
  cEdge: 0xec5a44, cBleed: 0xff4a30, cChev0: 0xff3b2a, cChev1: 0xff4632, cChev2: 0xf45e4a,
  cWake: 0xe8fff7,
};

export class HawkPath {
  constructor() {
    const uniforms = {
      uLen: { value: PATH_TUNE.runUp + PATH_TUNE.overshoot }, uRunUp: { value: PATH_TUNE.runUp },
      uFrom: { value: 0 }, uAppear: { value: 0 }, uUrgency: { value: 0 }, uFlow: { value: 0 },
      uPulse: { value: 1 }, uWake: { value: 0 },
    };
    for (const [k, c] of Object.entries(POND)) uniforms[k] = { value: new THREE.Color(c) };
    this.mat = new THREE.ShaderMaterial({
      uniforms, vertexShader: vert, fragmentShader: frag,
      transparent: true, depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.mat);
    this.mesh.renderOrder = 6;          // after the pad shadow telegraph, before the sky shadow
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.flow = 0;
    this.w = 1;
  }

  /** Lay the band through pad (x,z) along unit dir (dx,dz), half-width w, at height y. */
  place(x, z, dx, dz, w, y) {
    const T = PATH_TUNE, len = T.runUp + T.overshoot;
    this.w = w;
    const sx = x - dx * T.runUp * w, sz = z - dz * T.runUp * w;
    this.mesh.position.set(sx + dx * len * w / 2, y, sz + dz * len * w / 2);
    this.mesh.rotation.set(0, Math.atan2(-dz, dx), 0);
    this.mesh.scale.set(len * w, 1, 2 * T.reach * w);
    this.mesh.visible = true;
  }

  /**
   * phase 'lining' (k = 0..1 through the warning) or 'diving' (along = metres the
   * hawk has travelled past the line start), time = seconds in phase, fade 0..1.
   */
  update(dt, { lining, k = 1, along = 0, time = 0, fade = 1 }) {
    const u = this.mat.uniforms;
    const urgency = lining ? Math.min(1, k) : 1;
    u.uUrgency.value = urgency;
    u.uAppear.value = (lining ? Math.min(1, time / 0.35) : 1) * fade;
    u.uFrom.value = lining ? 0 : Math.max(0, along / this.w);
    u.uWake.value = lining ? 0 : 1;
    this.flow = (this.flow + dt * (90 + 260 * urgency) / 65) % 1000;
    u.uFlow.value = this.flow;
    u.uPulse.value = 0.85 + 0.15 * Math.sin(time * (5 + 10 * urgency));
  }

  hide() { this.mesh.visible = false; }
}
