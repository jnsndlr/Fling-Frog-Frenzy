import * as THREE from 'three';
import { themeUniforms as U } from './themes.js';
import { eruptUniforms } from './Eruption.js';
import { paintBulrushAtlas, stripUVs } from './reedAtlas.js';

// ==============================================================================
// ATMOSPHERE — themed set dressing that costs almost nothing per frame:
//   - SkyDome: gradient sky (zenith → horizon) with a soft sun glow; fog uses the
//     horizon colour so the far bank melts into it.
//   - Reeds: instanced reed/cattail clumps ringing the shore. All motion is in the
//     vertex shader: a wind field (wandering breeze with swells rolling downwind,
//     plus periodic gusts that sweep across the pond as a front), per-blade
//     stiffness/phase, and spring-like shoves from frogs and pads (a few uniforms
//     the CPU refreshes each frame; no per-blade CPU work, no allocations).
//   - Motes: drifting pollen (marsh) / embers (lava) as one Points draw; all
//     motion lives in the vertex shader, so the CPU never touches them.
// Every colour comes from the shared theme uniforms.
// ==============================================================================

export class SkyDome {
  constructor(radius = 480) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uSkyTop: U.uSkyTop, uSkyHorizon: U.uSkyHorizon, uSkyGlow: U.uSkyGlow, uSunDir: U.uSunDir },
      vertexShader: /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // pinned to the far plane
}`,
      fragmentShader: /* glsl */ `
uniform vec3 uSkyTop, uSkyHorizon, uSkyGlow, uSunDir;
varying vec3 vDir;
void main(){
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uSkyHorizon, uSkyTop, pow(h, 0.55));
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSkyGlow * (pow(s, 6.0) * 0.35 + pow(s, 64.0) * 0.6);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
      side: THREE.BackSide, depthWrite: false, fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.name = 'SkyDome';
  }
}

// ---------------------------------------------------------------- reeds
// Painted bulrush strips from Fling-Frog (reedAtlas.js) on real 3D blades.
// Each blade carries two atlas columns: its living strip and a scorched one
// (charred grass / ash / bark), picked per clump by uReedScorch so the lava
// transition can burn the bank clump by clump.
const SCORCHED = {
  greenA: 'charA', greenB: 'charB', greenC: 'ash', turningA: 'charA', turningB: 'charB',
  strawA: 'ash', strawB: 'ash', stem: 'charB', head: 'bark',
};
const LEAVES = ['greenA', 'greenA', 'greenB', 'greenB', 'greenC', 'turningA', 'turningB', 'strawA', 'strawB'];

let _atlas = null;
function reedAtlas() {
  if (_atlas) return _atlas;
  _atlas = new THREE.CanvasTexture(paintBulrushAtlas());
  _atlas.colorSpace = THREE.SRGBColorSpace;
  _atlas.flipY = false;            // uv.y = atlas row: tip at v0, base at v1
  _atlas.anisotropy = 4;
  return _atlas;
}

/**
 * One clump as merged geometry. `segs` = segments per blade (near clumps bend
 * smoothly, far ones are single quads), `n` = blades.
 */
function clumpGeometry(rand, { n, segs, heads, widthK = 1 }) {
  const UV = stripUVs();
  const pos = [], uv = [], uv2 = [], idx = [], sway = [];
  let cur = null; // the blade's spring: [phase, flex, omega, height]
  // Taller blades are softer (Fling-Frog's bulrush springs): slower sway, deeper lean.
  const spring = (h) => [rand() * Math.PI * 2, (0.75 + h / 6) * (0.9 + rand() * 0.2), Math.sqrt(46 * 2.4 / h) * (0.85 + rand() * 0.3), h];
  // A leaf: wide at the root, arching out along `yaw` (lean = tip reach / height)
  // and drooping as it goes, tapering to a point. `profile` shapes the width.
  const blade = (x, y0, z, h, w, lean, yaw, strip, nSeg, profile) => {
    const A = UV[strip], B = UV[SCORCHED[strip] ?? strip];
    const base = pos.length / 3;
    const cx = Math.cos(yaw), sz = Math.sin(yaw);
    for (let i = 0; i <= nSeg; i++) {
      const v = i / nSeg;
      const out = lean * h * v * v;                       // arcs outward...
      const y = y0 + h * v * (1 - 0.45 * Math.min(lean, 1.2) * v); // ...and droops
      const ww = w * profile(v);
      for (const s of [-1, 1]) {
        sway.push(...cur);
        pos.push(x + cx * out - sz * ww * s, y, z + sz * out + cx * ww * s);
        const u = s < 0 ? 0 : 1, row = A.v1 + (A.v0 - A.v1) * v;
        uv.push(A.u0 + (A.u1 - A.u0) * u, row);
        uv2.push(B.u0 + (B.u1 - B.u0) * u, row);
      }
    }
    for (let i = 0; i < nSeg; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  };
  const leaf = v => (1 - v) ** 0.7 * (0.75 + 0.25 * Math.sin(Math.PI * Math.min(1, v * 1.6)));
  const stem = v => 1 - v * 0.5;
  const spindle = v => Math.max(0.12, Math.sin(Math.PI * v) ** 0.45); // rounded cattail head
  // Tuft: leaves fan out from one small root, splaying outward all round.
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand() * 0.9;
    const r = rand() * 0.12;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = 1.5 + rand() * 1.7;
    const lean = 0.1 + rand() * rand() * 0.9;              // most upright-ish, a few flop over
    cur = spring(h);
    blade(x, 0, z, h, (0.11 + rand() * 0.07) * widthK, lean, a, LEAVES[Math.floor(rand() * LEAVES.length)], segs, leaf);
  }
  for (let i = 0; i < heads; i++) {
    // Cattail: tall thin stem, then a round brown spindle as two crossed cards.
    const a = rand() * Math.PI * 2, r = 0.1 + rand() * 0.25;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = 2.6 + rand() * 1.4, lean = 0.04 + rand() * 0.06;
    cur = spring(h); cur[1] *= 0.7; // stiff stem; the head rides on it
    blade(x, 0, z, h, 0.03 * widthK, lean, a, 'stem', Math.max(1, segs - 1), stem);
    const hy = h * 0.68, hl = h * 0.22, off = lean * h * 0.68 ** 2;
    const hx = x + Math.cos(a) * off, hz = z + Math.sin(a) * off;
    for (const rot of [0, Math.PI / 2]) blade(hx, hy, hz, hl, 0.075 * widthK, 0, a + rot, 'head', 3, spindle);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('uvScorch', new THREE.Float32BufferAttribute(uv2, 2));
  g.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Blades are lit like the pads: mostly from above, not by their edge-on face normal.
  const nrm = g.attributes.normal;
  for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, nrm.getX(i) * 0.4, 1, nrm.getZ(i) * 0.4);
  g.normalizeNormals();
  return g;
}

/**
 * A dead tree: a stiff snapped trunk with bare branches forking up and out, each limb
 * two crossed bark cards. Shares the reed material (bark strip both ways), stiff sway.
 */
function treeGeometry(rand) {
  const UV = stripUVs(), B = UV.bark;
  const pos = [], uv = [], uv2 = [], idx = [], sway = [];
  const H = 4.2 + rand() * 1.2;
  const sw = [rand() * 6.28, 0.12, 1.4, H];
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), d = new THREE.Vector3(), sd = new THREE.Vector3();
  const limb = (p0, p1, w0, w1, nSeg) => {
    d.subVectors(p1, p0).normalize();
    for (const rot of [0, Math.PI / 2]) {
      const yaw = Math.atan2(d.z, d.x) + rot + Math.PI / 4;
      sd.set(Math.cos(yaw), 0, Math.sin(yaw));
      if (Math.abs(d.dot(sd)) > 0.9) sd.set(0, 0, 1);
      const base = pos.length / 3;
      for (let i = 0; i <= nSeg; i++) {
        const v = i / nSeg, w = w0 + (w1 - w0) * v;
        _a.lerpVectors(p0, p1, v);
        for (const s of [-1, 1]) {
          pos.push(_a.x + sd.x * w * s, _a.y + sd.y * w * s, _a.z + sd.z * w * s);
          sway.push(...sw);
          const u = s < 0 ? B.u0 : B.u1, row = B.v1 + (B.v0 - B.v1) * v;
          uv.push(u, row); uv2.push(u, row);
        }
      }
      for (let i = 0; i < nSeg; i++) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
  };
  // Trunk: a slight kink halfway, snapped off at the top.
  const k = new THREE.Vector3((rand() - 0.5) * 0.5, H * 0.5, (rand() - 0.5) * 0.5);
  const top = new THREE.Vector3(k.x + (rand() - 0.5) * 0.6, H, k.z + (rand() - 0.5) * 0.6);
  limb(new THREE.Vector3(0, -0.3, 0), k, 0.26, 0.17, 3);
  limb(k, top, 0.17, 0.06, 3);
  const nb = 3 + Math.floor(rand() * 3);
  for (let i = 0; i < nb; i++) {
    const t = 0.35 + rand() * 0.5, a = rand() * 6.28;
    _b.lerpVectors(k, top, (t - 0.5) * 2).setY(H * t);
    if (t < 0.5) _b.set(k.x * t * 2, H * t, k.z * t * 2);
    const L = (0.9 + rand() * 1.1) * (1.2 - t * 0.6), up = 0.6 + rand() * 0.8;
    const e = new THREE.Vector3(_b.x + Math.cos(a) * L, _b.y + L * up, _b.z + Math.sin(a) * L);
    const p0 = _b.clone();
    limb(p0, e, 0.09, 0.025, 2);
    if (rand() < 0.6) {   // a twig forking off the branch
      const m = p0.clone().lerp(e, 0.55), a2 = a + (rand() < 0.5 ? 0.9 : -0.9);
      limb(m, new THREE.Vector3(m.x + Math.cos(a2) * L * 0.45, m.y + L * 0.5, m.z + Math.sin(a2) * L * 0.45), 0.045, 0.015, 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('uvScorch', new THREE.Float32BufferAttribute(uv2, 2));
  g.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  const nrm = g.attributes.normal;
  for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, nrm.getX(i) * 0.4, 1, nrm.getZ(i) * 0.4);
  g.normalizeNormals();
  return g;
}

// Wind + shove uniforms shared by both reed materials (Reeds.update fills them).
const SHOVES = 8, PUSHERS = 6;   // 4 frogs + the snake's head and neck
const windDrift = { value: new THREE.Vector2() };   // integrated wind (m), for blown embers
const reedU = {
  uBreeze: { value: new THREE.Vector3(1, 0, 0.2) },          // xz dir, z = strength
  uGust: { value: new THREE.Vector4(1, 0, -99, 0) },         // xy dir, z = time since blow at origin, w = peak
  uGustBlow: { value: 5 },
  uShove: { value: Array.from({ length: SHOVES }, () => new THREE.Vector4(0, 0, -99, 0)) }, // x, z, t0, strength
  uShoveV: { value: Array.from({ length: SHOVES }, () => new THREE.Vector4()) },             // vx, vz, radius
  uPush: { value: Array.from({ length: PUSHERS }, () => new THREE.Vector4(0, 0, 1, 0)) },   // x, z, radius, strength
};

const SWAY_GLSL = /* glsl */ `
attribute vec4 aSway;
uniform float uReedShove;
uniform vec3 uBreeze;
uniform vec4 uGust;
uniform float uGustBlow;
uniform vec4 uShove[${SHOVES}];
uniform vec4 uShoveV[${SHOVES}];
uniform vec4 uPush[${PUSHERS}];
// Wind at world xz: breeze with swells travelling downwind, plus the current gust,
// which reaches each spot when its front sweeps past (a 2 s stir first, then waves).
vec2 reedWind(vec2 p, float t){
  vec2 bd = uBreeze.xy;
  float swell = 1.0 + 0.45 * sin(dot(p, bd) * 0.18 - t * 2.0);
  vec2 w = bd * uBreeze.z * swell;
  vec2 gd = uGust.xy;
  float lt = uGust.z - (dot(p, gd) + 120.0) / 45.0;
  float env = lt < 0.0 ? 0.3 * smoothstep(-2.0, 0.0, lt)
            : lt < uGustBlow ? mix(0.3, 1.0, smoothstep(0.0, 0.5, lt))
            : 1.0 - smoothstep(uGustBlow, uGustBlow + 1.6, lt);
  float waves = 0.75 + 0.25 * sin(dot(p, gd) * 0.22 - t * 7.0);
  return w + gd * uGust.w * env * waves;
}`;

function reedMaterial(pond, key, tree = false) {
  // Lambert: the reeds are flat-painted anyway, and it is much cheaper per pixel than PBR.
  const mat = new THREE.MeshLambertMaterial({ map: reedAtlas(), alphaTest: 0.5, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, reedU, {
      uReedColor: U.uReedColor, uReedTip: U.uReedTip, uReedSway: U.uReedSway, uReedShove: U.uReedShove,
      uReedScorch: U.uReedScorch, uTime: pond.rippleTime, uSweep: eruptUniforms.uSweep,
      uReedEmber: U.uReedEmber, uEmberColor: U.uEmberColor,
    });
    if (tree) sh.defines = { ...sh.defines, REED_TREE: '' };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec2 uvScorch;
uniform float uTime, uReedSway, uReedScorch;
uniform vec3 uSweep; // eruption fire sweep: (progress, on, start angle)
varying float vReedH;
varying float vBurn;
#ifdef REED_TREE
float vTreeHide;
#endif
${SWAY_GLSL}`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
  {
    vec3 ip0 = instanceMatrix[3].xyz;
    // Each clump burns once the scorch level passes its own threshold.
    float burn = step(fract(sin(dot(ip0.xz, vec2(12.9898, 78.233))) * 43758.5453) * 0.98 + 0.01, uReedScorch);
    if (uSweep.y > 0.5) {
      // Eruption: clumps catch as the shore fire runs past them.
      float ad = abs(mod(atan(ip0.z, ip0.x) - uSweep.z + 3.14159265, 6.2831853) - 3.14159265) / 3.14159265;
      burn = step(ad + fract(sin(dot(ip0.xz, vec2(7.13, 3.71))) * 917.13) * 0.02, uSweep.x);
    }
    vMapUv = mix(uv, uvScorch, burn);
    // Burnt clumps smoulder, each on its own slow flicker.
    float hb = fract(sin(dot(ip0.xz, vec2(39.3, 11.7))) * 24634.63);
    vBurn = burn * (0.55 + 0.45 * sin(uTime * (1.5 + hb * 2.0) + hb * 40.0));
#ifdef REED_TREE
    // Dead trees only stand on burnt clumps; collapsed to a point otherwise.
    vTreeHide = 1.0 - burn;
#endif
  }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  vReedH = position.y;
#ifdef REED_TREE
  transformed *= 1.0 - vTreeHide;
#endif`)
      // Bend in world space after the instance transform, so wind and shoves have one
      // direction for every clump whatever its random yaw.
      .replace('#include <project_vertex>', `
  vec4 mvPosition = instanceMatrix * vec4(transformed, 1.0);
  {
    vec2 base = instanceMatrix[3].xz;
    float hW = max(mvPosition.y - instanceMatrix[3].y, 0.0);  // world height above the root
    float hn = clamp(position.y / aSway.w, 0.0, 1.3);         // 0 root .. 1 blade tip
    float t = uTime;
    vec2 wind = reedWind(base, t);
    float wm = length(wind);
    // Lean = tip offset / height: wind sets it (softer blades lean further) ...
    vec2 lean = wind * aSway.y;
    // ... a spring never quite settles: overshoot at its own rate, plus leaf flutter.
    vec2 side = vec2(-wind.y, wind.x) / max(wm, 1e-3);
    lean += wind * 0.18 * sin(t * aSway.z + aSway.x);
    lean += side * 0.1 * wm * sin(t * (5.0 + aSway.z * 0.6) + aSway.x * 1.7);
    lean *= uReedSway;
    vec2 push = vec2(0.0);
    // Shoves: a frog or pad barging in knocks the stand over, then it wobbles back.
    for (int i = 0; i < ${SHOVES}; i++) {
      vec4 s = uShove[i]; vec4 v = uShoveV[i];
      float age = t - s.z;
      if (age < 0.0 || age > 3.0) continue;
      vec2 d = base - s.xy; float dl = length(d);
      float f = 1.0 - dl / v.z;
      if (f <= 0.0) continue;
      vec2 dir = d / max(dl, 1e-3) + v.xy * 0.08;
      push += dir * s.w * f * exp(-1.6 * age) * cos(aSway.z * age);
    }
    // Pushers: frogs standing or creeping among the reeds part them around their body.
    for (int i = 0; i < ${PUSHERS}; i++) {
      vec4 q = uPush[i];
      vec2 d = base - q.xy; float dl = length(d);
      float f = 1.0 - dl / q.z;
      if (f > 0.0) push += d / max(dl, 1e-3) * q.w * f;
    }
    lean += push * uReedShove;
    float ll = length(lean);
    if (ll > 1.0) lean /= ll;                                    // clamp the bend
    vec2 off = lean * hW * hn;                                   // curved: tip moves most
    mvPosition.xz += off;
    mvPosition.y -= 0.35 * dot(off, off) / max(hW, 0.3);         // bowing shortens the blade
  }
  mvPosition = modelViewMatrix * mvPosition;
  gl_Position = projectionMatrix * mvPosition;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uReedColor, uReedTip, uEmberColor;\nuniform float uReedEmber;\nvarying float vReedH;\nvarying float vBurn;')
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
  normal = normalize(vNormal); // same light on both faces (no dark back sides)`)
      .replace('#include <map_fragment>', `#include <map_fragment>
  float reedHot = smoothstep(0.25, 0.6, sampledDiffuseColor.r - sampledDiffuseColor.b);
  diffuseColor.rgb *= mix(uReedColor, uReedTip, smoothstep(1.0, 3.5, vReedH));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  if (uReedEmber > 0.0) {
    // Embers glow in the dark char near the root, fading up the stalk.
    float dark = 1.0 - smoothstep(0.05, 0.3, dot(diffuseColor.rgb, vec3(0.33)));
    float burnt = step(0.001, vBurn);
    totalEmissiveRadiance += uEmberColor * uReedEmber * max(vBurn, 0.0) * dark * 0.3 * (1.0 - smoothstep(0.1, 0.6, vReedH));
    // Ash catches a neutral glow of its own, so the greys survive the red sky light.
    totalEmissiveRadiance += vec3(dot(diffuseColor.rgb, vec3(0.3, 0.4, 0.3))) * 0.45 * burnt;
    // Painted embers (smouldering tips, glowing roots, bark seams) burn bright.
    totalEmissiveRadiance += mix(vec3(1.0, 0.55, 0.12), vec3(1.0, 0.78, 0.32), reedHot * 0.5) * reedHot * uReedEmber * burnt * (1.8 + 1.4 * max(vBurn, 0.0));
#ifndef REED_TREE
    // Every burnt blade smoulders at its very tip (v = 0 is the tip row of each strip).
    float tipGlow = 1.0 - smoothstep(0.0, 0.09, vMapUv.y);
    totalEmissiveRadiance += mix(vec3(1.0, 0.5, 0.08), vec3(1.0, 0.72, 0.2), tipGlow * 0.6) * tipGlow * uReedEmber * burnt * (0.5 + 1.0 * max(vBurn, 0.0));
#endif
  }`);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

/**
 * Reed bank around the whole shore. Two layers so the camera always sees a
 * dense stand without paying for it everywhere:
 *   near: full bent clumps packed from the shallows up the lip (cast shadows),
 *   far:  sparse-segment clumps carpeting the rest of the bank (no shadows).
 * Both are split into angular sectors (one InstancedMesh each) so the sectors
 * off-screen, which at gameplay pitch is most of them, are frustum-culled.
 */
export class Reeds {
  constructor(pond, bed = {}, { sectors = 16, seed = 5 } = {}) {
    const {
      blades = 11, heads = 1, widthK = 1.2, spacing = 1.5, size = 1.6,
      sizeJitter = 0.6, heightJitter = 0.5, nearIn = -3, nearOut = 8, waterKeep = 0.35,
    } = bed;
    const farOut = pond.bankWidth + 2;
    const rand = mulberry32(seed);
    this.group = new THREE.Group();
    this.group.name = 'Reeds';
    // Same blade/cattail mix in both layers (same seed); only bend segments differ.
    const nearGeo = clumpGeometry(mulberry32(seed + 7), { n: blades, segs: 3, heads, widthK });
    const farGeo = clumpGeometry(mulberry32(seed + 7), { n: blades, segs: 2, heads, widthK });
    const nearMat = reedMaterial(pond, 'reeds-near');
    const farMat = reedMaterial(pond, 'reeds-far');
    this.triangles = 0;
    this.shadowTriangles = 0;
    // Outer-ring shadow stand-in: a few wide single-segment leaves, no cattails. Shadows
    // are cast from the unswayed shape anyway, so detail there is wasted.
    const shadowGeo = clumpGeometry(mulberry32(seed + 7), { n: Math.max(3, Math.round(blades / 2)), segs: 1, heads: 0, widthK: widthK * 1.7 });
    const shadowMat = new THREE.MeshBasicMaterial({ map: reedAtlas(), alphaTest: 0.5, side: THREE.DoubleSide });
    // Colour pass: throw every vertex outside clip space so it draws no pixels. The shadow
    // pass renders with three's own depth material (map + alphaTest copied), unaffected.
    shadowMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  gl_Position = vec4(0.0, 0.0, 2.0, 1.0);');
    };
    shadowMat.customProgramCacheKey = () => 'reeds-shadow-proxy';

    const treeSpots = [], treeChance = 0.035;
    const d0Bank = (th, R) => R - pond.radiusAt(th) > 1.5;
    const bankY = (th, R) => pond.bankY(th, Math.max(0, (R - pond.radiusAt(th)) / pond.bankWidth));
    // Jittered grid in (arc length, distance-from-shore), per sector.
    const layer = (geo, mat, dIn, dOut, shadows) => {
      for (let s = 0; s < sectors; s++) {
        const th0 = (s / sectors) * Math.PI * 2, th1 = ((s + 1) / sectors) * Math.PI * 2;
        const pts = [];
        for (let d = dIn; d < dOut; d += spacing) {
          const Rmid = pond.radiusAt((th0 + th1) / 2) + d;
          const dTh = spacing / Rmid;
          for (let th = th0; th < th1; th += dTh) {
            // Thin out gradually into the open water; uniform on the bank.
            const keep = d < 0 ? waterKeep + (1 - waterKeep) * (1 + d / -nearIn) : 1;
            if (rand() > keep) continue;
            const t = th + (rand() - 0.5) * dTh;
            const R = pond.radiusAt(t) + d + (rand() - 0.5) * spacing;
            pts.push(t, R);
          }
        }
        // Shuffle (own RNG, so the layout stays the same) so any prefix of the instances is an
        // even thinning of the whole sector: setDensity() just draws fewer of them.
        const sh = mulberry32(seed + 101 + s + (shadows ? 0 : 50));
        for (let i = pts.length / 2 - 1; i > 0; i--) {
          const j = Math.floor(sh() * (i + 1));
          [pts[i * 2], pts[j * 2]] = [pts[j * 2], pts[i * 2]];
          [pts[i * 2 + 1], pts[j * 2 + 1]] = [pts[j * 2 + 1], pts[i * 2 + 1]];
        }
        const im = new THREE.InstancedMesh(geo, mat, pts.length / 2);
        im.userData.full = im.count;
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
        const sc = new THREE.Vector3(), p = new THREE.Vector3();
        for (let i = 0; i < pts.length / 2; i++) {
          const t = pts[i * 2], R = pts[i * 2 + 1];
          p.set(Math.cos(t) * R, Math.min(bankY(t, R), pond.waterLevel + 3.8) - 0.15, Math.sin(t) * R);
          e.set((rand() - 0.5) * 0.12, rand() * Math.PI * 2, (rand() - 0.5) * 0.12);
          const k = size * (1 - sizeJitter / 2 + rand() * sizeJitter);
          sc.set(k, k * (1 - heightJitter / 2 + rand() * heightJitter), k);
          im.setMatrixAt(i, m.compose(p, q.setFromEuler(e), sc));
          // Some clumps on the bank hide a dead tree that stands once they burn.
          if (d0Bank(t, R) && rand() < treeChance) {
            e.set((rand() - 0.5) * 0.15, rand() * Math.PI * 2, (rand() - 0.5) * 0.15);
            const tk = size * (0.85 + rand() * 0.5);
            treeSpots.push(m.compose(p, q.setFromEuler(e), sc.set(tk, tk * (0.8 + rand() * 0.5), tk)).clone());
          }
        }
        im.computeBoundingSphere();
        // The whole bed shades the ground (no darker landing band). The inner band casts
        // from its own blades; the outer ring casts from a low-poly stand-in instead.
        im.castShadow = shadows;
        im.userData.near = shadows;
        im.userData.casts = shadows;
        im.receiveShadow = true;      // both layers take shadows so their shading matches
        im.name = `Reeds_${shadows ? 'near' : 'far'}_${s}`;
        this.group.add(im);
        this.triangles += (geo.index.count / 3) * im.count;
        if (!shadows) {
          // Shadow-only proxy: same instances, ~1/5 the triangles; invisible in colour (see shadowMat).
          // (A layer the view camera can't see won't work: three tests shadow casters against
          // the view camera's layers.)
          const px = new THREE.InstancedMesh(shadowGeo, shadowMat, im.count);
          px.instanceMatrix = im.instanceMatrix;
          px.boundingSphere = im.boundingSphere;
          px.castShadow = true;
          px.userData.casts = true;
          px.userData.full = px.count;
          px.name = `Reeds_shadow_${s}`;
          this.group.add(px);
          this.shadowTriangles += (shadowGeo.index.count / 3) * px.count;
        }
      }
    };
    layer(nearGeo, nearMat, nearIn, nearOut, true);
    layer(farGeo, farMat, nearOut, farOut, false);

    // Dead trees (lava bank): one instanced mesh; shown only while any clump is scorched.
    const treeGeos = [0, 1, 2].map(i => treeGeometry(mulberry32(seed + 31 + i)));
    this.trees = treeGeos.map((g, i) => {
      const spots = treeSpots.filter((_, j) => j % 3 === i);
      const im = new THREE.InstancedMesh(g, reedMaterial(pond, 'reeds-tree', true), Math.max(1, spots.length));
      spots.forEach((mm, j) => im.setMatrixAt(j, mm));
      im.count = spots.length;
      im.frustumCulled = false;
      im.visible = false;
      im.receiveShadow = true;
      im.name = `DeadTrees_${i}`;
      this.group.add(im);
      return im;
    });

    this.pond = pond;
    /** Draw only a fraction (0..1) of every reed clump (graphics quality). */
    this.setDensity = (k) => {
      for (const o of this.group.children) if (o.userData.full) o.count = Math.max(1, Math.round(o.userData.full * k));
    };
    this.reach = nearIn;           // reeds start this far out into the water (negative)
    this._rand = mulberry32(seed + 101);
    this._shoveI = 0;
    // Wind: breeze around a prevailing direction; a gust every 20-30 s from a new
    // quarter, which the breeze slowly swings round to follow.
    this._prevail = 0.35;
    this._breezeA = 0.35;
    this._gust = { dir: 0.35, blowAt: 12, blow: 5, peak: 0.8 };
    this._frogT = new Float32Array(PUSHERS); // per-frog shove cooldowns
  }

  /** Knock the reeds around (x, z) over by `strength` (lean); `speed` widens the hit. */
  shove(x, z, strength, speed = 0, vx = 0, vz = 0) {
    const i = this._shoveI++ % SHOVES;
    reedU.uShove.value[i].set(x, z, this.pond.rippleTime.value, Math.min(strength, 1.2));
    reedU.uShoveV.value[i].set(vx, vz, 2.2 + Math.min(speed, 20) * 0.08, 0);
  }

  /** A splash at (x, z): rocks the reeds if it lands among them. */
  splash(x, z, strength) {
    if (this._inStand(x, z) !== null) this.shove(x, z, 0.3 + Math.min(strength, 3) * 0.15, 4);
  }

  /** Is (x, z) in or right next to the reed stand? Returns metres past the shoreline. */
  _inStand(x, z) {
    const d = Math.hypot(x, z) - this.pond.radiusToward(x, z);
    return d > this.reach - 1 ? d : null;
  }

  /**
   * Per frame: advance the wind and refresh pushers from the frogs (array of frog
   * states with pos, vel, isAirborne, inWater, onShore) and pad bumps ({x, z, speed}).
   */
  update(dt, frogs, bumps, skyWind, skyLead) {
    const scorched = U.uReedScorch.value > 0 || eruptUniforms.uSweep.value.y > 0;
    for (const tr of this.trees) tr.visible = scorched;
    const t = this.pond.rippleTime.value, r = this._rand, g = this._gust;
    if (t > g.blowAt + g.blow + 8) {
      const turn = (0.7 + r() * 1.9) * (r() < 0.5 ? -1 : 1);
      this._prevail = g.dir;
      g.dir += turn;
      g.blowAt = t + 20 + r() * 10 + 2;
      g.blow = 3 + r() * 6;
      g.peak = 0.6 + r() * 0.35;
    }
    this._breezeA += (this._prevail - this._breezeA) * Math.min(1, dt / 25);
    let a = this._breezeA + 0.5 * Math.sin(t * 0.05) * Math.sin(t * 0.031 + 1);
    let breeze = U.uWindBreeze.value * (0.7 + 0.3 * Math.sin(t * 0.07));
    let gustPeak = g.peak * U.uWindGust.value;
    // A Wind sky pushes frogs, so the reeds show that wind and nothing else: they lean its way,
    // as hard as it blows, and start stirring just before a gust (skyLead).
    const v = skyWind ? Math.hypot(skyWind.x, skyWind.z) : 0;
    if (v > 0) {
      a = Math.atan2(skyWind.z, skyWind.x);
      breeze = 0.36 * Math.max(v, 0.85 * Math.hypot(skyLead.x, skyLead.z));
      gustPeak = 0;
    }
    reedU.uBreeze.value.set(Math.cos(a), Math.sin(a), breeze);
    reedU.uGust.value.set(Math.cos(g.dir), Math.sin(g.dir), t - g.blowAt, gustPeak);
    reedU.uGustBlow.value = g.blow;
    // Wind at the pond centre (same shape as reedWind) integrated into a drift for the embers.
    {
      const lt = t - g.blowAt - 120 / 45;
      const env = lt < 0 ? 0.3 * smoothstep(-2, 0, lt) : lt < g.blow ? 0.3 + 0.7 * smoothstep(0, 0.5, lt) : 1 - smoothstep(g.blow, g.blow + 1.6, lt);
      const gs = gustPeak * env;
      const wx = Math.cos(a) * breeze + Math.cos(g.dir) * gs, wz = Math.sin(a) * breeze + Math.sin(g.dir) * gs;
      const d = windDrift.value, k = 9 * Math.min(dt, 0.1);
      d.x += wx * k; d.y += wz * k;
    }

    for (let i = 0; i < PUSHERS; i++) {
      const p = reedU.uPush.value[i], f = frogs[i];
      this._frogT[i] = Math.max(0, this._frogT[i] - dt);
      let target = 0;
      const d = f && !f.inWater && !f.eaten ? this._inStand(f.pos.x, f.pos.z) : null;
      if (d !== null) {
        const ground = this.pond.groundAt(f.pos.x, f.pos.z) ?? this.pond.waterLevel;
        const low = f.pos.y - ground < 2.6;
        if (low && !f.isAirborne) {                                        // standing among them: part a gap
          target = 1.4;
          if (i === 0 && p.w < 0.3) this.onPlayerBend?.();
        }
        else if (low) {
          target = 0.15;
          const sp = Math.hypot(f.vel.x, f.vel.z);
          if (sp > 2 && this._frogT[i] === 0) {                    // flying through: brush them aside
            this._frogT[i] = 0.25;
            this.shove(f.pos.x, f.pos.z, 0.25 + Math.min(sp, 15) * 0.03, sp, f.vel.x, f.vel.z);
            if (i === 0) this.onPlayerBend?.();
          }
        }
        p.x = f.pos.x; p.y = f.pos.z;
      }
      p.z = f && !f.isAirborne ? 4.6 : 2.4;
      p.w += (target - p.w) * Math.min(1, dt * 6);
    }
    for (const b of bumps || []) {
      if (b.speed > 0.4 && this._inStand(b.x, b.z) !== null) this.shove(b.x, b.z, Math.min(0.6, b.speed * 0.4), b.speed);
    }
  }
}

export class Motes {
  constructor(pond, { count = 420, radius = 75, height = 9, seed = 9 } = {}) {
    const rand = mulberry32(seed);
    const pos = new Float32Array(count * 3), seedA = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * radius;
      pos[i * 3] = Math.cos(a) * r; pos[i * 3 + 1] = rand() * height; pos[i * 3 + 2] = Math.sin(a) * r;
      seedA[i] = rand();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seedA, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, height / 2, 0), radius + height);
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: pond.rippleTime, uColor: U.uMoteColor, uSize: U.uMoteSize, uRise: U.uMoteRise,
        uGlow: U.uMoteGlow, uHeight: { value: height }, uPx: { value: 1 },
      },
      vertexShader: /* glsl */ `
attribute float aSeed;
uniform float uTime, uSize, uRise, uHeight, uPx;
varying float vA;
void main(){
  vec3 p = position;
  float t = uTime * (0.6 + aSeed * 0.8);
  p.y = mod(p.y + uTime * uRise * (0.5 + aSeed), uHeight) + 0.3;
  p.x += sin(t * 0.7 + aSeed * 40.0) * 1.2;
  p.z += cos(t * 0.6 + aSeed * 23.0) * 1.2;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float edge = smoothstep(0.0, 0.8, p.y) * (1.0 - smoothstep(uHeight - 1.5, uHeight + 0.3, p.y));
  vA = edge * (0.55 + 0.45 * sin(uTime * 3.0 + aSeed * 60.0));
  gl_PointSize = uSize * uPx * 300.0 / -mv.z;
}`,
      fragmentShader: /* glsl */ `
uniform vec3 uColor; uniform float uGlow;
varying float vA;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = 1.0 - smoothstep(0.1, 0.5, length(c));
  gl_FragColor = vec4(uColor * uGlow * d * vA, 1.0);
}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.renderOrder = 3;
    this.points.name = 'Motes';

    // Wind-blown embers (lava): sparks carried off the burning bank, drifting downwind
    // across the pond with a lazy turbulent wobble. Off (no pixels) while windEmbers is 0.
    const n = 1600, R = 100, H = 12;
    const ep = new Float32Array(n * 3), es = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      ep[i * 3] = (rand() * 2 - 1) * R; ep[i * 3 + 1] = rand(); ep[i * 3 + 2] = (rand() * 2 - 1) * R;
      es[i] = rand();
    }
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.BufferAttribute(ep, 3));
    eg.setAttribute('aSeed', new THREE.BufferAttribute(es, 1));
    eg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), R * 1.5);
    this.emberMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: pond.rippleTime, uColor: U.uEmberColor, uAmt: U.uWindEmbers, uDrift: windDrift,
        uPx: this.mat.uniforms.uPx, uR: { value: R }, uH: { value: H },
      },
      vertexShader: /* glsl */ `
attribute float aSeed;
uniform float uTime, uPx, uR, uH, uAmt;
uniform vec2 uDrift;
varying float vA; varying float vHot;
void main(){
  if (uAmt <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); gl_PointSize = 0.0; vA = 0.0; vHot = 0.0; return; }
  float sp = 0.6 + aSeed * 0.9;                     // light sparks ride the wind faster
  vec2 xz = position.xz + uDrift * sp;
  float t = uTime;
  xz += vec2(sin(t * 0.9 + aSeed * 31.0), cos(t * 0.8 + aSeed * 17.0)) * 1.6;
  xz = mod(xz + uR, 2.0 * uR) - uR;                 // wrap round the pond
  // Each spark lives a few seconds: rises from low, flares, cools and fades.
  float life = fract(t * (0.08 + aSeed * 0.07) + aSeed * 7.3);
  float y = 0.4 + position.y * uH * 0.45 + life * uH * 0.55 + sin(t * 2.3 + aSeed * 50.0) * 0.5;
  vec3 p = vec3(xz.x, y, xz.y);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float fade = smoothstep(0.0, 0.08, life) * (1.0 - smoothstep(0.6, 1.0, life));
  float flick = 0.6 + 0.4 * sin(t * (9.0 + aSeed * 8.0) + aSeed * 90.0);
  vA = fade * flick * uAmt * (1.0 - smoothstep(uR * 0.8, uR, length(xz)));
  vHot = 1.0 - life;
  gl_PointSize = max((0.45 + 0.4 * aSeed) * uPx * 300.0 / -mv.z, 2.0 * uPx);
}`,
      fragmentShader: /* glsl */ `
uniform vec3 uColor;
varying float vA; varying float vHot;
void main(){
  float d = length(gl_PointCoord - 0.5);
  float core = 1.0 - smoothstep(0.05, 0.22, d), halo = 1.0 - smoothstep(0.1, 0.5, d);
  vec3 c = mix(mix(uColor, vec3(1.0, 0.62, 0.16), 0.75), vec3(1.0, 0.86, 0.42), vHot * 0.6);
  gl_FragColor = vec4(c * (core * 4.0 + halo * 1.1) * vA, 1.0);
}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.embers = new THREE.Points(eg, this.emberMat);
    this.embers.renderOrder = 3;
    this.embers.frustumCulled = false;
    this.embers.name = 'WindEmbers';
    this.points.add(this.embers);
  }
  setPixelRatio(pr) { this.mat.uniforms.uPx.value = pr; }
}

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
