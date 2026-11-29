import * as THREE from 'three';

// ==============================================================================
// POND — organic wobbly-circle basin with depth, a muddy bank, and a live water
// surface. The outline is a radius function R(theta) built from a few low-order
// sine harmonics, so the shape is a slightly uneven circle that loops seamlessly.
// ==============================================================================

const TAU = Math.PI * 2;

const MAX_RIPPLES = 8;

// Splash ripples as per-pixel normal perturbation: each ripple is a travelling
// ring wave packet (x, z, startTime, amp) that spreads out and fades.
const RIPPLE_GLSL = /* glsl */ `
uniform vec4 uRipples[${MAX_RIPPLES}];
uniform float uRippleTime;
varying vec3 vRipWorld;
vec3 rippleNormalWorld(vec2 p, out float foam) {
  vec2 g = vec2(0.0);
  foam = 0.0;
  for (int i = 0; i < ${MAX_RIPPLES}; i++) {
    vec4 r = uRipples[i];
    float age = uRippleTime - r.z;
    if (r.w <= 0.0 || age < 0.0 || age > 4.0) continue;
    vec2 dv = p - r.xy;
    float d = max(length(dv), 1e-3);
    float front = age * 3.2;
    float env = exp(-(d - front) * (d - front) / 1.4) * exp(-age * 1.0) / (1.0 + d * 0.25);
    float ph = (d - front) * 5.0;
    g += (dv / d) * (-r.w * env * 5.0 * sin(ph));
    foam += r.w * env * max(0.0, cos(ph));
  }
  return normalize(vec3(-g.x, 1.0, -g.y));
}
`;

export class Pond {
  constructor({
    radius = 100,     // average shoreline radius
    depth = 4,      // deepest point of the basin, below the water line
    waterLevel = 0,   // y of the water surface (the frog's play plane)
    bankWidth = 40,  // how far the muddy/grassy bank extends past the shore
    seed = 7,
  } = {}) {
    this.radius = radius;
    this.depth = depth;
    this.waterLevel = waterLevel;
    this.bankWidth = bankWidth;
    this.group = new THREE.Group();
    this.group.name = 'Pond';

    // --- Outline: sum of a few harmonics with seeded phases/amplitudes ---
    const rand = mulberry32(seed);
    this.harmonics = [
      { k: 2, a: 0.07 }, { k: 3, a: 0.05 }, { k: 5, a: 0.025 }, { k: 7, a: 0.012 },
    ].map(h => ({ ...h, a: h.a * (0.7 + rand() * 0.6), phase: rand() * TAU }));

    this._buildBasin();
    this._buildBank();
    this._buildWater();
  }

  /** Shoreline radius at angle theta (radians). */
  radiusAt(theta) {
    let s = 1;
    for (const h of this.harmonics) s += h.a * Math.sin(h.k * theta + h.phase);
    return this.radius * s;
  }

  /** Shoreline radius in the direction of a world-space (x, z) point. */
  radiusToward(x, z) {
    return this.radiusAt(Math.atan2(z, x));
  }

  /** Basin floor height at normalized radius u (0 = centre, 1 = shore). */
  floorAt(u) {
    // Flat-ish bottom easing up into a sloped shelf near the shore.
    const shelf = 1 - smoothstep(0.35, 1.0, u);
    return this.waterLevel - 0.04 - this.depth * shelf;
  }

  /** Drop a ripple into the surface at world (x, z); amp ~0.1 m for a baseline splash. */
  addRipple(x, z, amp = 0.1) {
    const slot = this.rippleUniforms[this._rippleNext];
    this._rippleNext = (this._rippleNext + 1) % MAX_RIPPLES;
    slot.set(x, z, this._time ?? 0, amp);
  }

  update(time) {
    this._time = time;
    this.rippleTime.value = time;
    // Gentle swell: displace water vertices with two crossing wave trains.
    // (Splash ripples are too fine for this mesh; they live in the water shader.)
    const pos = this.waterGeo.attributes.position;
    const base = this.waterBase;
    for (let i = 0; i < pos.count; i++) {
      const x = base[i * 3], z = base[i * 3 + 2];
      const y =
        Math.sin(x * 0.25 + time * 0.9) * 0.05 +
        Math.sin(z * 0.31 - time * 1.1 + x * 0.08) * 0.04;
      pos.setY(i, y);
    }
    pos.needsUpdate = true;
    this.waterGeo.computeVertexNormals();
    this.causticLight.intensity = 0.55 + Math.sin(time * 1.3) * 0.08;
  }

  // ---------------------------------------------------------------- builders

  // Polar grid mesh: rings x segments, mapping (u, theta) -> world via fn.
  _polarGrid(rings, segs, fn, colorFn) {
    const verts = [], cols = [], idx = [];
    const c = new THREE.Color();
    for (let r = 0; r <= rings; r++) {
      const u = r / rings;
      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * TAU;
        const p = fn(u, theta);
        verts.push(p.x, p.y, p.z);
        if (colorFn) { colorFn(u, theta, p, c); cols.push(c.r, c.g, c.b); }
      }
    }
    const row = segs + 1;
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const a = r * row + s, b = a + 1, d = a + row, e = d + 1;
        idx.push(a, b, d, b, e, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    if (colorFn) g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  _buildBasin() {
    const deep = new THREE.Color('#0f2a2a');
    const shallow = new THREE.Color('#5b6b45');
    const geo = this._polarGrid(48, 256, (u, t) => {
      const R = this.radiusAt(t) * u;
      return new THREE.Vector3(Math.cos(t) * R, this.floorAt(u), Math.sin(t) * R);
    }, (u, t, p, c) => {
      c.copy(deep).lerp(shallow, smoothstep(0.3, 1.0, u));
      // Mottled silt so the bed doesn't read as flat colour.
      const n = Math.sin(p.x * 0.31 + Math.sin(p.z * 0.23)) * Math.sin(p.z * 0.27 - p.x * 0.08);
      c.multiplyScalar(0.88 + n * 0.1);
    });
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'PondBasin';
    this.group.add(mesh);
  }

  _buildBank() {
    const mud = new THREE.Color('#4a3b2a');
    const grass = new THREE.Color('#4f7a34');
    const geo = this._polarGrid(20, 256, (u, t) => {
      const R = this.radiusAt(t) + u * this.bankWidth;
      // Lip rises just above water at the shore, rolls up, then levels off.
      const y = this.waterLevel - 0.04 + 3.0 * smoothstep(0, 0.55, u) + 0.8 * Math.sin(t * 9 + u * 3) * u;
      return new THREE.Vector3(Math.cos(t) * R, y, Math.sin(t) * R);
    }, (u, t, p, c) => {
      c.copy(mud).lerp(grass, smoothstep(0.08, 0.45, u));
    });
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.name = 'PondBank';
    this.group.add(mesh);
  }

  _buildWater() {
    // Extend slightly past the shore so the edge tucks under the bank lip.
    this.waterGeo = this._polarGrid(40, 256, (u, t) => {
      const R = (this.radiusAt(t) + 1.0) * u;
      return new THREE.Vector3(Math.cos(t) * R, 0, Math.sin(t) * R);
    });
    this.waterBase = Float32Array.from(this.waterGeo.attributes.position.array);
    const mat = new THREE.MeshPhysicalMaterial({
      color: '#2f6f6a',
      roughness: 0.08,
      metalness: 0.0,
      transparent: true,
      opacity: 0.62,
      clearcoat: 1.0,
      clearcoatRoughness: 0.12,
      depthWrite: false,
    });
    this.rippleUniforms = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -99, 0));
    this.rippleTime = { value: 0 };
    this._rippleNext = 0;
    mat.onBeforeCompile = shader => {
      shader.uniforms.uRipples = { value: this.rippleUniforms };
      shader.uniforms.uRippleTime = this.rippleTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRipWorld;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvRipWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + RIPPLE_GLSL)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  float foam;
  vec3 rn = rippleNormalWorld(vRipWorld.xz, foam);
  vec3 tilt = (viewMatrix * vec4(rn.x, 0.0, rn.z, 0.0)).xyz;
  normal = normalize(normal + tilt);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.97, 0.94), clamp(foam * 2.5, 0.0, 0.5));
  diffuseColor.a = max(diffuseColor.a, clamp(foam * 3.0, 0.0, 0.9));
}`);
    };
    mat.customProgramCacheKey = () => 'pond-water-ripples';
    const mesh = new THREE.Mesh(this.waterGeo, mat);
    mesh.position.y = this.waterLevel;
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    mesh.name = 'PondWater';
    this.water = mesh;
    this.group.add(mesh);

    // Soft teal light under the surface to give the depth a glow.
    this.causticLight = new THREE.PointLight('#5fd0c0', 0.55, this.radius * 2.2, 1.6);
    this.causticLight.position.set(0, this.waterLevel - this.depth * 0.45, 0);
    this.group.add(this.causticLight);
  }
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
