import * as THREE from 'three';
import { FX } from './fxQuality.js';
import { holeEdge, inIceHole } from './Ice.js';
import { WHIRLPOOL_TUNE } from './Whirlpool.js';

// ==============================================================================
// ICE SHEET — the Frozen Pond twist's look (docs/DESIGN.md twists batch 2).
//   - sheet: a frosty, textured disc over the whole pond at the water's surface (follows the
//     pond's shoreline), so frogs standing on the water read as standing on ice.
//   - snow: one draw of GPU snow flakes drifting round the camera target (all motion in the vertex
//     shader, like the Storm's rain). A storm turns it into heavy, wind-driven snow.
//   - breach: when a fish breaks through, a jagged hole opens with cracks racing out; slabs of ice
//     are thrown clear and sit on the ice nearby, with a burst of small shards. Then it refreezes.
//   - whirlpool: cracks spread over its whole reach, then the ice shatters and the sheet is cut
//     away there (jagged rim) until the whirlpool settles and it closes over.
// ==============================================================================
const SNOW = { light: 700, heavy: 2600, box: 26, height: 22 };
const CRACKS = 4;     // pooled breach holes
const CRACK_R = 4.6;  // m, full-grown radius of the cracks
const HOLE_R = 2.1;   // m, the open water in the middle
const CRACK_LIFE = 7; // s before one has refrozen
const CHUNKS = { per: 22, max: 88, size: [0.32, 0.85], out: [2, 6], up: [5, 10], life: [5, 6.6] };
const SHARDS = { per: 70, max: 280, size: [0.07, 0.17], out: [3, 9], up: [4, 12], life: [0.9, 1.6] };
const GRAVITY = 22;

const rnd = (a, b) => a + Math.random() * (b - a);

/** A seamless frost-and-hairline-crack tile for the sheet. */
function iceTexture() {
  const N = 512, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d');
  g.fillStyle = '#b9ddf0'; g.fillRect(0, 0, N, N);
  let seed = 11; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Draw everything nine times, offset by a tile, so the edges match up.
  const tiled = (draw) => { for (let x = -N; x <= N; x += N) for (let y = -N; y <= N; y += N) { g.save(); g.translate(x, y); draw(); g.restore(); } };
  const blot = (x, y, rad, col) => tiled(() => {
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, col); gr.addColorStop(1, col.replace(/[\d.]+\)$/, '0)'));
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  });
  for (let i = 0; i < 26; i++) blot(r() * N, r() * N, 40 + r() * 80, 'rgba(86,150,196,0.32)');  // clear, deep patches
  for (let i = 0; i < 44; i++) blot(r() * N, r() * N, 20 + r() * 60, 'rgba(246,252,255,0.5)'); // frost
  g.lineCap = 'round';
  for (let i = 0; i < 16; i++) { // long hairline cracks
    const pts = [[r() * N, r() * N]];
    let a = r() * 6.28;
    for (let k = 0, n = 4 + Math.floor(r() * 5); k < n; k++) {
      a += (r() - 0.5) * 0.9;
      const [x, y] = pts[pts.length - 1], len = 16 + r() * 28;
      pts.push([x + Math.cos(a) * len, y + Math.sin(a) * len]);
    }
    const width = 0.8 + r() * 1.2;
    tiled(() => {
      g.beginPath(); pts.forEach(([x, y], k) => k ? g.lineTo(x, y) : g.moveTo(x, y));
      g.strokeStyle = 'rgba(70,128,176,0.35)'; g.lineWidth = width + 3; g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = width; g.stroke();
    });
  }
  for (let i = 0; i < 260; i++) { // trapped bubbles and frost grains
    const x = r() * N, y = r() * N, rad = 0.8 + r() * 2.4;
    tiled(() => { g.fillStyle = 'rgba(255,255,255,0.7)'; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill(); });
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}

/** Open water with a broken, jagged edge. */
function holeGeometry() {
  const s = new THREE.Shape(), n = 17;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, r = i % 2 ? 0.72 + Math.random() * 0.16 : 0.95 + Math.random() * 0.25;
    s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
  }
  return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2);
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler();

/** A pool of thrown ice pieces: ballistic, then a short skid, resting on the ice until they melt. */
class Debris {
  constructor(parent, spec, geometry, material, floor) {
    this.spec = spec; this.floor = floor; this.next = 0;
    this.mesh = new THREE.InstancedMesh(geometry, material, spec.max);
    this.mesh.frustumCulled = false;
    this.bits = Array.from({ length: spec.max }, () => ({ t: 1, life: 0 }));
    parent.add(this.mesh);
    this.clear();
  }

  clear() {
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < this.spec.max; i++) { this.bits[i].life = 0; this.mesh.setMatrixAt(i, _m); }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  burst(x, z, count) {
    const S = this.spec;
    for (let n = 0; n < count; n++) {
      const b = this.bits[this.next++ % S.max];
      const a = rnd(0, Math.PI * 2), out = rnd(...S.out), start = rnd(0.4, HOLE_R);
      b.size = rnd(...S.size); b.flat = rnd(0.35, 0.65);
      b.x = x + Math.cos(a) * start; b.z = z + Math.sin(a) * start; b.y = this.floor + 0.2;
      b.vx = Math.cos(a) * out; b.vz = Math.sin(a) * out; b.vy = rnd(...S.up);
      b.rx = rnd(0, 6.28); b.ry = rnd(0, 6.28); b.rz = rnd(0, 6.28); b.spin = rnd(-9, 9);
      b.t = 0; b.life = rnd(...S.life); b.down = false;
    }
  }

  update(dt) {
    let live = false;
    for (let i = 0; i < this.spec.max; i++) {
      const b = this.bits[i];
      if (!b.life) continue;
      live = true;
      b.t += dt;
      if (b.t >= b.life) { b.life = 0; this.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0)); continue; }
      const rest = this.floor + b.size * b.flat * 0.6;
      if (!b.down) {
        b.vy -= GRAVITY * dt;
        b.y += b.vy * dt; b.rx += b.spin * dt; b.rz += b.spin * 0.6 * dt;
        if (b.y <= rest && b.vy < 0) { // thud: lie flat and skid a little
          b.y = rest; b.down = true; b.rx = rnd(-0.2, 0.2); b.rz = rnd(-0.2, 0.2); b.vx *= 0.45; b.vz *= 0.45;
        }
      } else { const k = Math.exp(-4 * dt); b.vx *= k; b.vz *= k; }
      b.x += b.vx * dt; b.z += b.vz * dt;
      const melt = Math.min(1, (b.life - b.t) / Math.min(0.8, b.life * 0.4));
      _q.setFromEuler(_e.set(b.rx, b.ry, b.rz));
      this.mesh.setMatrixAt(i, _m.compose(_p.set(b.x, b.y, b.z), _q, _s.set(b.size, b.size * b.flat, b.size * 0.85).multiplyScalar(melt)));
    }
    if (live) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** The white broken lip round a whirlpool's hole, unit radius, following holeEdge. */
function rimGeometry(n = 128) {
  const pos = [], idx = [];
  for (let i = 0; i <= n; i++) {
    // The mesh sits in x/z, so these angles are the ones holeEdge and inIceHole use.
    const a = (i / n) * Math.PI * 2, r = holeEdge(a), out = r + 0.05 + (i % 2) * 0.045;
    pos.push(Math.cos(a) * r, 0, Math.sin(a) * r, Math.cos(a) * out, 0, Math.sin(a) * out);
  }
  for (let i = 0; i < n; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  return g;
}

function crackTexture(open = true) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), m = 128;
  const hole = g.createRadialGradient(m, m, 2, m, m, 40);
  hole.addColorStop(0, 'rgba(6,24,44,0.95)'); hole.addColorStop(0.8, 'rgba(10,36,64,0.8)'); hole.addColorStop(1, 'rgba(10,36,64,0)');
  if (open) { g.fillStyle = hole; g.beginPath(); g.arc(m, m, 44, 0, Math.PI * 2); g.fill(); }
  g.strokeStyle = 'rgba(235,248,255,0.95)'; g.lineCap = 'round';
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 16; i++) { // jagged radial cracks with a few branches
    let a = (i / 16) * Math.PI * 2 + (rnd() - 0.5) * 0.3, x = m, y = m, r = 22;
    g.lineWidth = 3.2;
    g.beginPath(); g.moveTo(x, y);
    while (r < 124) {
      a += (rnd() - 0.5) * 0.6; r += 10 + rnd() * 16;
      x = m + Math.cos(a) * r; y = m + Math.sin(a) * r; g.lineTo(x, y);
      if (rnd() < 0.3) { // a short side branch
        g.moveTo(x, y); g.lineTo(x + Math.cos(a + 1) * 16, y + Math.sin(a + 1) * 16); g.moveTo(x, y);
      }
      g.lineWidth = Math.max(1, g.lineWidth - 0.25);
    }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class IceSheet {
  constructor(scene, pond) {
    this.pond = pond; this.on = false; this.time = 0;
    this.root = new THREE.Group(); this.root.visible = false; scene.add(this.root);

    // Sheet: a fan of triangles out to the shoreline.
    const N = 96, pos = [0, 0, 0], idx = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2, r = pond.radiusAt(a) - 0.2;
      pos.push(Math.cos(a) * r, 0, Math.sin(a) * r);
      idx.push(0, 1 + i, 1 + ((i + 1) % N));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
    const uv = [];
    for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] / 24, pos[i + 2] / 24); // one tile per 24 m
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const frost = iceTexture();
    this.sheet = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      map: frost, roughness: 0.14, metalness: 0.1, transparent: true, opacity: 0.88, depthWrite: false,
      emissive: '#ffffff', emissiveMap: frost, emissiveIntensity: 0.07, side: THREE.DoubleSide,
    }));
    this.sheet.position.y = pond.waterLevel + 0.03; this.sheet.renderOrder = 2;
    this.root.add(this.sheet);

    // The whirlpool's hole is cut out of the sheet in the shader (same edge as holeEdge in Ice.js).
    this.holeU = { value: new THREE.Vector3() }; // x, z, radius
    const cutHole = (material) => { material.onBeforeCompile = (sh) => {
      sh.uniforms.uHole = this.holeU;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vIceXZ;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvIceXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vIceXZ;\nuniform vec3 uHole;')
        .replace('#include <map_fragment>', `if (uHole.z > 0.0) {
  vec2 hd = vIceXZ - uHole.xy; float ha = atan(hd.y, hd.x);
  if (length(hd) < uHole.z * (1.06 + 0.035 * sin(ha * 7.0 + 1.3) + 0.025 * sin(ha * 13.0 + 4.0))) discard;
}
#include <map_fragment>`);
    }; material.customProgramCacheKey = () => `ice-hole-${material.type}`; };
    cutHole(this.sheet.material);
    this.breakLines = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: crackTexture(false), transparent: true, depthWrite: false }));
    this.breakRim = new THREE.Mesh(rimGeometry(), new THREE.MeshBasicMaterial({ color: '#f2fbff', transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    cutHole(this.breakLines.material); // once it opens, the cracks run only through the ice left standing
    this.breakLines.renderOrder = 2.4; this.breakRim.renderOrder = 2.8;
    this.breakLines.visible = this.breakRim.visible = false;
    this.root.add(this.breakLines, this.breakRim);
    this._whirlPhase = 'inactive';
    this.onShatter = null; // (x, z): a whirlpool just broke through

    // Snow
    const sp = new Float32Array(SNOW.heavy * 3);
    for (let i = 0; i < SNOW.heavy * 3; i++) sp[i] = Math.random();
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    sg.setDrawRange(0, SNOW.light);
    this.drift = new THREE.Vector2(); // how far the wind has carried the snow (summed, so gusts don't jump it)
    this.snowU = { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uWater: { value: pond.waterLevel }, uDrift: { value: this.drift }, uScale: { value: 1 } };
    this.snow = new THREE.Points(sg, new THREE.ShaderMaterial({
      uniforms: this.snowU, transparent: true, depthWrite: false,
      vertexShader: /* glsl */`
uniform float uTime, uWater, uScale; uniform vec3 uCenter; uniform vec2 uDrift;
varying float vA;
void main(){
  float fall = 1.6 + position.z * 1.8;
  float y = mod(position.y * ${SNOW.height.toFixed(1)} - uTime * fall, ${SNOW.height.toFixed(1)});
  vec2 xz = (position.xy * 2.0 - 1.0) * ${SNOW.box.toFixed(1)};
  xz += vec2(sin(uTime * 0.7 + position.x * 40.0), cos(uTime * 0.6 + position.y * 40.0)) * 0.7 + uDrift * (0.7 + 0.6 * position.z);
  xz = mod(xz - uCenter.xz + ${SNOW.box.toFixed(1)}, 2.0 * ${SNOW.box.toFixed(1)}) - ${SNOW.box.toFixed(1)} + uCenter.xz;
  vec4 mv = modelViewMatrix * vec4(xz.x, uWater + y, xz.y, 1.0);
  vA = smoothstep(0.0, 1.5, y) * (0.55 + 0.45 * position.z);
  gl_PointSize = (3.5 + position.z * 3.0) * uScale * (60.0 / max(8.0, -mv.z));
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: /* glsl */`
varying float vA;
void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(1.0, 1.0, 1.0, vA * smoothstep(0.5, 0.15, d)); }`,
    }));
    this.snow.frustumCulled = false; this.snow.renderOrder = 6; this.root.add(this.snow);

    // Breaches: the cracks, the open water, and the thrown ice.
    this.crackTex = crackTexture();
    const water = new THREE.MeshBasicMaterial({ color: '#0d3350', transparent: true, depthWrite: false });
    const lip = new THREE.MeshBasicMaterial({ color: '#f2fbff', transparent: true, depthWrite: false });
    this.cracks = [];
    for (let i = 0; i < CRACKS; i++) {
      const group = new THREE.Group(); group.visible = false;
      const lines = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: this.crackTex, transparent: true, depthWrite: false, opacity: 0 }));
      lines.renderOrder = 3;
      const shape = holeGeometry();
      const rim = new THREE.Mesh(shape, lip.clone()); rim.scale.setScalar(HOLE_R * 1.14); rim.position.y = 0.005; rim.renderOrder = 3.1;
      const hole = new THREE.Mesh(shape, water.clone()); hole.scale.setScalar(HOLE_R); hole.position.y = 0.01; hole.renderOrder = 3.2;
      group.add(lines, rim, hole);
      this.root.add(group); this.cracks.push({ group, lines, rim, hole, t: CRACK_LIFE });
    }
    this._next = 0;
    const ice = new THREE.MeshStandardMaterial({ color: '#c9ebff', roughness: 0.22, metalness: 0.1, flatShading: true, emissive: '#8fc4e4', emissiveIntensity: 0.22 });
    const floor = pond.waterLevel + 0.05;
    this.chunks = new Debris(this.root, CHUNKS, new THREE.DodecahedronGeometry(1, 0), ice, floor);
    this.shards = new Debris(this.root, SHARDS, new THREE.TetrahedronGeometry(1, 0), ice, floor);
  }

  set(on) {
    this.on = on; this.root.visible = on;
    if (on) return;
    for (const c of this.cracks) { c.t = CRACK_LIFE; c.group.visible = false; }
    this.chunks.clear(); this.shards.clear();
    this.holeU.value.z = 0; this.breakLines.visible = this.breakRim.visible = false; this._whirlPhase = 'inactive';
  }

  /** Per frame: the cracks, the shatter and the hole of a whirlpool breaking through the ice. */
  updateWhirlpool(w) {
    if (!this.on) return;
    const phase = w.ice ? w.phase : 'inactive';
    const y = this.pond.waterLevel + 0.05;
    if (this._whirlPhase === 'cracking' && phase === 'gathering') {
      // The ice gives way all across the hole at once.
      for (let i = 0; i < 5; i++) {
        const a = i * 1.2566, d = i ? w.radius * 0.6 : 0, x = w.x + Math.cos(a) * d, z = w.z + Math.sin(a) * d;
        this.chunks.burst(x, z, Math.round(CHUNKS.per * 0.7 * Math.max(0.5, FX.k)));
        this.shards.burst(x, z, Math.round(SHARDS.per * 0.7 * FX.k));
      }
      this.onShatter?.(w.x, w.z);
    }
    this._whirlPhase = phase;
    // Cracks race out in jumps while it builds, and stay round the lip until it closes over.
    const cracking = phase === 'cracking';
    this.breakLines.visible = phase !== 'inactive';
    if (this.breakLines.visible) {
      const p = cracking ? Math.min(1, w.elapsed / WHIRLPOOL_TUNE.crack) : 1;
      const grow = cracking ? 0.25 + 0.75 * Math.ceil(p * 5) / 5 : 1;
      const fade = phase === 'settling' ? Math.max(0, 1 - w.elapsed / WHIRLPOOL_TUNE.settle) : 1;
      const s = w.radius * (cracking ? 2.35 * grow : 3); // after the break they reach past the lip
      this.breakLines.scale.set(s, 1, s);
      this.breakLines.position.set(w.x, y, w.z);
      this.breakLines.material.opacity = fade;
    }
    const r = w.holeRadius;
    this.holeU.value.set(w.x, w.z, r);
    this.breakRim.visible = r > 0.1;
    this.breakRim.scale.set(r, 1, r);
    this.breakRim.position.set(w.x, y + 0.01, w.z);
  }

  /** A fish breaks through at (x, z). */
  crack(x, z) {
    if (!this.on || inIceHole(x, z)) return; // nothing to break in a whirlpool's open water
    // Online, a friend sees its own fish breach and then gets the host's: don't burst twice.
    if (this.cracks.some(c => c.t < 0.8 && Math.hypot(c.group.position.x - x, c.group.position.z - z) < 2)) return;
    const c = this.cracks[this._next++ % CRACKS];
    c.t = 0; c.group.position.set(x, this.pond.waterLevel + 0.05, z); c.group.rotation.y = Math.random() * 6.28;
    c.group.visible = true;
    this.chunks.burst(x, z, Math.round(CHUNKS.per * Math.max(0.5, FX.k)));
    this.shards.burst(x, z, Math.round(SHARDS.per * FX.k));
  }

  /** `wind` = crosswind (m/s, x/z); `storm` = heavy snow. */
  update(dt, center, wind, storm) {
    if (!this.on) return;
    this.time += dt;
    this.snowU.uTime.value = this.time;
    this.snowU.uScale.value = storm ? 1.35 : 1;
    this.snow.geometry.setDrawRange(0, storm ? Math.round(SNOW.heavy * FX.k) : SNOW.light);
    this.drift.x += ((wind?.x ?? 0) * 1.6 + (storm ? 5 : 0)) * dt; // a storm drives the flakes sideways
    this.drift.y += ((wind?.z ?? 0) * 1.6 + (storm ? 2.5 : 0)) * dt;
    if (center) this.snowU.uCenter.value.copy(center);
    this.chunks.update(dt); this.shards.update(dt);
    for (const c of this.cracks) {
      if (c.t >= CRACK_LIFE) continue;
      c.t += dt;
      const grow = 1 - Math.pow(1 - Math.min(1, c.t / 0.28), 3); // the cracks race out in ~0.28 s
      const s = CRACK_R * 2 * (0.15 + 0.85 * grow);
      c.lines.scale.set(s, 1, s);
      const freeze = c.t < CRACK_LIFE - 2.5 ? 1 : Math.max(0, (CRACK_LIFE - c.t) / 2.5); // refreezes
      c.lines.material.opacity = c.hole.material.opacity = c.rim.material.opacity = freeze;
      if (c.t >= CRACK_LIFE) c.group.visible = false;
    }
  }
}
