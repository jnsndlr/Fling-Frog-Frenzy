import * as THREE from 'three';
import { themeUniforms as U } from './themes.js';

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

/** One reed clump: a few tapered blades plus a cattail head, merged into one geometry. */
function reedClumpGeometry(rand) {
  const pos = [], uv = [], idx = [];
  const blade = (x, z, h, w, lean, yaw, head) => {
    const base = pos.length / 3, segs = 4;
    const cx = Math.cos(yaw), sz = Math.sin(yaw);
    for (let i = 0; i <= segs; i++) {
      const v = i / segs, y = v * h, ww = w * (1 - v * 0.9);
      const off = lean * v * v;
      for (const s of [-1, 1]) {
        pos.push(x + cx * (off) - sz * ww * s, y, z + sz * off + cx * ww * s);
        uv.push(s * 0.5 + 0.5, v);
      }
    }
    for (let i = 0; i < segs; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    if (head) {
      // Cattail: a short fat brown spindle near the top (uv.x = 2 marks it).
      const hb = pos.length / 3, hy = h * 0.78, hl = h * 0.16, hr = 0.09;
      const hx = x + cx * lean * 0.6, hz = z + sz * lean * 0.6;
      for (let i = 0; i <= 1; i++) for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        pos.push(hx + Math.cos(a) * hr, hy + i * hl, hz + Math.sin(a) * hr);
        uv.push(2, 0.8 + i * 0.1);
      }
      for (let k = 0; k < 6; k++) {
        const a = hb + k, b = hb + (k + 1) % 6;
        idx.push(a, b, a + 6, b, b + 6, a + 6);
      }
    }
  };
  const n = 6 + Math.floor(rand() * 4);
  for (let i = 0; i < n; i++) {
    const a = rand() * Math.PI * 2, r = rand() * 0.5;
    blade(Math.cos(a) * r, Math.sin(a) * r, 2.2 + rand() * 2.2, 0.07 + rand() * 0.05,
      (rand() - 0.3) * 0.9, rand() * Math.PI * 2, i < 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export class Reeds {
  constructor(pond, { count = 420, seed = 5 } = {}) {
    const rand = mulberry32(seed);
    const geo = reedClumpGeometry(rand);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uReedColor: U.uReedColor, uReedTip: U.uReedTip, uReedSway: U.uReedSway, uTime: pond.rippleTime });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime, uReedSway;\nvarying vec2 vReedUv;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
  vReedUv = uv;
  {
    vec3 ip = instanceMatrix[3].xyz;
    float h = max(transformed.y, 0.0);
    float gust = sin(uTime * 0.7 + ip.x * 0.05) * 0.5 + 0.5;
    float ph = uTime * 1.6 + ip.x * 0.4 + ip.z * 0.3;
    float bend = h * h * 0.012 * uReedSway * (0.6 + gust);
    transformed.x += bend * (sin(ph) + 0.8);
    transformed.z += bend * 0.5 * sin(ph * 0.8 + 1.3);
  }`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uReedColor, uReedTip;\nvarying vec2 vReedUv;')
        .replace('#include <color_fragment>', `#include <color_fragment>
  vec3 reed = mix(uReedColor * 0.55, uReedColor, smoothstep(0.0, 0.35, vReedUv.y));
  reed = mix(reed, uReedTip, smoothstep(0.55, 1.0, vReedUv.y));
  if (vReedUv.x > 1.5) reed = vec3(0.30, 0.17, 0.08) * (0.7 + 0.3 * uReedTip);
  diffuseColor.rgb = reed;`);
    };
    mat.customProgramCacheKey = () => 'reeds-v1';

    const im = new THREE.InstancedMesh(geo, mat, count);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const s = new THREE.Vector3(), p = new THREE.Vector3();
    let i = 0;
    while (i < count) {
      // Clustered: pick a bay, then scatter several clumps around it.
      const th0 = rand() * Math.PI * 2, n = 3 + Math.floor(rand() * 6);
      for (let k = 0; k < n && i < count; k++, i++) {
        const th = th0 + (rand() - 0.5) * 0.12;
        const R = pond.radiusAt(th) + (rand() * 7 - 2.5);  // straddle the waterline
        const outU = Math.max(0, (R - pond.radiusAt(th)) / pond.bankWidth);
        const y = pond.waterLevel - 0.3 + 3.0 * smoothstep(0, 0.55, outU);
        p.set(Math.cos(th) * R, y, Math.sin(th) * R);
        e.set((rand() - 0.5) * 0.15, rand() * Math.PI * 2, (rand() - 0.5) * 0.15);
        const k2 = 0.7 + rand() * 0.8;
        s.set(k2, k2 * (0.8 + rand() * 0.5), k2);
        im.setMatrixAt(i, m.compose(p, q.setFromEuler(e), s));
      }
    }
    im.castShadow = true;
    im.receiveShadow = true;
    im.name = 'Reeds';
    this.mesh = im;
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
