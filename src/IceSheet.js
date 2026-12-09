import * as THREE from 'three';

// ==============================================================================
// ICE SHEET — the Frozen Pond twist's look (docs/DESIGN.md twists batch 2).
//   - sheet: a frosty translucent disc over the whole pond at the water's surface (follows the
//     pond's shoreline), so frogs standing on the water read as standing on ice.
//   - snow: one draw of GPU snow flakes drifting round the camera target (all motion in the vertex
//     shader, like the Storm's rain; no per-frame allocation).
//   - cracks: a pool of crack stars. When a fish breaks through, one pops open under the strike:
//     a dark hole, radial cracks racing out, then slowly refreezing.
// ==============================================================================
const SNOW = { flakes: 700, box: 26, height: 22 };
const CRACKS = 4;     // pooled crack stars
const CRACK_R = 4.6;  // m, full-grown radius
const CRACK_LIFE = 5; // s before one has refrozen

function crackTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), m = 128;
  const hole = g.createRadialGradient(m, m, 2, m, m, 40);
  hole.addColorStop(0, 'rgba(6,24,44,0.95)'); hole.addColorStop(0.8, 'rgba(10,36,64,0.8)'); hole.addColorStop(1, 'rgba(10,36,64,0)');
  g.fillStyle = hole; g.beginPath(); g.arc(m, m, 44, 0, Math.PI * 2); g.fill();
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
    this.sheet = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: '#d6efff', roughness: 0.18, metalness: 0.1, transparent: true, opacity: 0.62, depthWrite: false,
      emissive: '#7fb4d8', emissiveIntensity: 0.18, side: THREE.DoubleSide,
    }));
    this.sheet.position.y = pond.waterLevel + 0.03; this.sheet.renderOrder = 2;
    this.root.add(this.sheet);

    // Snow
    const sp = new Float32Array(SNOW.flakes * 3);
    for (let i = 0; i < SNOW.flakes; i++) { sp[i * 3] = Math.random(); sp[i * 3 + 1] = Math.random(); sp[i * 3 + 2] = Math.random(); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    this.snowU = { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uWater: { value: pond.waterLevel }, uWind: { value: new THREE.Vector2() }, uScale: { value: 1 } };
    this.snow = new THREE.Points(sg, new THREE.ShaderMaterial({
      uniforms: this.snowU, transparent: true, depthWrite: false,
      vertexShader: /* glsl */`
uniform float uTime, uWater, uScale; uniform vec3 uCenter; uniform vec2 uWind;
varying float vA;
void main(){
  float fall = 1.6 + position.z * 1.8;
  float y = mod(position.y * ${SNOW.height.toFixed(1)} - uTime * fall, ${SNOW.height.toFixed(1)});
  vec2 xz = (position.xy * 2.0 - 1.0) * ${SNOW.box.toFixed(1)};
  xz += vec2(sin(uTime * 0.7 + position.x * 40.0), cos(uTime * 0.6 + position.y * 40.0)) * 0.7 + uWind * (uTime * 0.02);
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

    // Cracks
    this.crackTex = crackTexture();
    this.cracks = [];
    for (let i = 0; i < CRACKS; i++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: this.crackTex, transparent: true, depthWrite: false, opacity: 0 }));
      m.position.y = pond.waterLevel + 0.05; m.renderOrder = 3; m.visible = false;
      this.root.add(m); this.cracks.push({ mesh: m, t: CRACK_LIFE });
    }
    this._next = 0;
  }

  set(on) { this.on = on; this.root.visible = on; if (!on) for (const c of this.cracks) { c.t = CRACK_LIFE; c.mesh.visible = false; } }

  /** A fish breaks through at (x, z). */
  crack(x, z) {
    if (!this.on) return;
    const c = this.cracks[this._next++ % CRACKS];
    c.t = 0; c.mesh.position.set(x, this.pond.waterLevel + 0.05, z); c.mesh.rotation.y = Math.random() * 6.28;
    c.mesh.visible = true;
  }

  update(dt, center, wind) {
    if (!this.on) return;
    this.time += dt;
    this.snowU.uTime.value = this.time;
    if (center) this.snowU.uCenter.value.copy(center);
    if (wind) this.snowU.uWind.value.set(wind.x ?? 0, wind.y ?? 0);
    for (const c of this.cracks) {
      if (c.t >= CRACK_LIFE) continue;
      c.t += dt;
      const grow = 1 - Math.pow(1 - Math.min(1, c.t / 0.28), 3); // the cracks race out in ~0.28 s
      const s = CRACK_R * 2 * (0.15 + 0.85 * grow);
      c.mesh.scale.set(s, 1, s);
      c.mesh.material.opacity = c.t < 3.2 ? 1 : Math.max(0, 1 - (c.t - 3.2) / (CRACK_LIFE - 3.2)); // refreezes
      if (c.t >= CRACK_LIFE) c.mesh.visible = false;
    }
  }
}
