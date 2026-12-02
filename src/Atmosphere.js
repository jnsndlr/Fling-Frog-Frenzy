import * as THREE from 'three';
import { themeUniforms as U } from './themes.js';
import { paintBulrushAtlas, stripUVs } from './reedAtlas.js';

// ==============================================================================
// ATMOSPHERE — themed set dressing that costs almost nothing per frame:
//   - SkyDome: gradient sky (zenith → horizon) with a soft sun glow; fog uses the
//     horizon colour so the far bank melts into it.
//   - Reeds: instanced reed/cattail clumps ringing the shore, swaying in the vertex
//     shader (one draw call, shared material).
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
  const pos = [], uv = [], uv2 = [], idx = [];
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
    blade(x, 0, z, h, (0.11 + rand() * 0.07) * widthK, lean, a, LEAVES[Math.floor(rand() * LEAVES.length)], segs, leaf);
  }
  for (let i = 0; i < heads; i++) {
    // Cattail: tall thin stem, then a round brown spindle as two crossed cards.
    const a = rand() * Math.PI * 2, r = 0.1 + rand() * 0.25;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = 2.6 + rand() * 1.4, lean = 0.04 + rand() * 0.06;
    blade(x, 0, z, h, 0.03 * widthK, lean, a, 'stem', Math.max(1, segs - 1), stem);
    const hy = h * 0.68, hl = h * 0.22, off = lean * h * 0.68 ** 2;
    const hx = x + Math.cos(a) * off, hz = z + Math.sin(a) * off;
    for (const rot of [0, Math.PI / 2]) blade(hx, hy, hz, hl, 0.075 * widthK, 0, a + rot, 'head', 3, spindle);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('uvScorch', new THREE.Float32BufferAttribute(uv2, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Blades are lit like the pads: mostly from above, not by their edge-on face normal.
  const nrm = g.attributes.normal;
  for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, nrm.getX(i) * 0.4, 1, nrm.getZ(i) * 0.4);
  g.normalizeNormals();
  return g;
}

function reedMaterial(pond, key) {
  // Lambert: the reeds are flat-painted anyway, and it is much cheaper per pixel than PBR.
  const mat = new THREE.MeshLambertMaterial({ map: reedAtlas(), alphaTest: 0.5, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      uReedColor: U.uReedColor, uReedTip: U.uReedTip, uReedSway: U.uReedSway,
      uReedScorch: U.uReedScorch, uTime: pond.rippleTime,
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec2 uvScorch;
uniform float uTime, uReedSway, uReedScorch;
varying float vReedH;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
  {
    vec3 ip0 = instanceMatrix[3].xyz;
    // Each clump burns once the scorch level passes its own threshold.
    float burn = step(fract(sin(dot(ip0.xz, vec2(12.9898, 78.233))) * 43758.5453) * 0.98 + 0.01, uReedScorch);
    vMapUv = mix(uv, uvScorch, burn);
  }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  vReedH = position.y;
  {
    vec3 ip = instanceMatrix[3].xyz;
    float h = max(transformed.y, 0.0);
    float gust = sin(uTime * 0.7 + ip.x * 0.05 + ip.z * 0.03) * 0.5 + 0.5;
    float ph = uTime * 1.6 + ip.x * 0.4 + ip.z * 0.3;
    float bend = h * h * 0.03 * uReedSway * (0.5 + gust);
    transformed.x += bend * (sin(ph) * 0.6 + 0.15);
    transformed.z += bend * 0.4 * sin(ph * 0.8 + 1.3);
  }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uReedColor, uReedTip;\nvarying float vReedH;')
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
  normal = normalize(vNormal); // same light on both faces (no dark back sides)`)
      .replace('#include <map_fragment>', `#include <map_fragment>
  diffuseColor.rgb *= mix(uReedColor, uReedTip, smoothstep(1.0, 3.5, vReedH));`);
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
  constructor(pond, {
    sectors = 16, seed = 5,
    nearIn = -3, nearOut = 8, nearSpacing = 1.3,
    farOut = pond.bankWidth + 2, farSpacing = 1.8,
  } = {}) {
    const rand = mulberry32(seed);
    this.group = new THREE.Group();
    this.group.name = 'Reeds';
    const nearGeo = clumpGeometry(rand, { n: 12, segs: 3, heads: 1 });
    const farGeo = clumpGeometry(rand, { n: 9, segs: 2, heads: 0, widthK: 1.5 });
    const nearMat = reedMaterial(pond, 'reeds-near');
    const farMat = reedMaterial(pond, 'reeds-far');
    this.triangles = 0;

    const bankY = (th, R) => {
      const u = Math.max(0, (R - pond.radiusAt(th)) / pond.bankWidth);
      return pond.waterLevel - 0.04 + 3.0 * smoothstep(0, 0.55, u) + 0.8 * Math.sin(th * 9 + u * 3) * u;
    };
    // Jittered grid in (arc length, distance-from-shore), per sector.
    const layer = (geo, mat, dIn, dOut, spacing, shadows, sizeK) => {
      for (let s = 0; s < sectors; s++) {
        const th0 = (s / sectors) * Math.PI * 2, th1 = ((s + 1) / sectors) * Math.PI * 2;
        const pts = [];
        for (let d = dIn; d < dOut; d += spacing) {
          const Rmid = pond.radiusAt((th0 + th1) / 2) + d;
          const dTh = spacing / Rmid;
          for (let th = th0; th < th1; th += dTh) {
            // Thin out toward the open water and far up the bank.
            const keep = d < 0 ? 0.35 + 0.65 * (1 + d / -dIn) : 1;
            if (rand() > keep) continue;
            const t = th + (rand() - 0.5) * dTh;
            const R = pond.radiusAt(t) + d + (rand() - 0.5) * spacing;
            pts.push(t, R);
          }
        }
        const im = new THREE.InstancedMesh(geo, mat, pts.length / 2);
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
        const sc = new THREE.Vector3(), p = new THREE.Vector3();
        for (let i = 0; i < pts.length / 2; i++) {
          const t = pts[i * 2], R = pts[i * 2 + 1];
          p.set(Math.cos(t) * R, Math.min(bankY(t, R), pond.waterLevel + 3.8) - 0.15, Math.sin(t) * R);
          e.set((rand() - 0.5) * 0.12, rand() * Math.PI * 2, (rand() - 0.5) * 0.12);
          const k = sizeK * (0.75 + rand() * 0.6);
          sc.set(k, k * (0.8 + rand() * 0.5), k);
          im.setMatrixAt(i, m.compose(p, q.setFromEuler(e), sc));
        }
        im.computeBoundingSphere();
        im.castShadow = shadows;
        im.userData.near = shadows;
        im.receiveShadow = shadows;   // far stand skips shadow lookups too
        im.name = `Reeds_${shadows ? 'near' : 'far'}_${s}`;
        this.group.add(im);
        this.triangles += (geo.index.count / 3) * im.count;
      }
    };
    layer(nearGeo, nearMat, nearIn, nearOut, nearSpacing, true, 1.4);
    layer(farGeo, farMat, nearOut, farOut, farSpacing, false, 1.9);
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
