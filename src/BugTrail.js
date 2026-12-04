import * as THREE from 'three';

// Flight trails from Fling-Frog's Bug.ts, with drift and size in pond metres.
const INTERVAL = 0.025;
const STYLES = {
  sparkle: { colors: [0xffffff, 0xa7f59b, 0x8aff5a], minLife: 2.2, maxLife: 3.2, drift: 0.22, lift: 0 },
  rainbow: { colors: [0xffffff, 0x5ab8ff, 0x6dff7a, 0xffe45a, 0xffffff], minLife: 1.2, maxLife: 2.2, drift: 0.6, lift: 0.5 },
  ember: { colors: [0xff4820, 0xff962e, 0xffdf79], minLife: 0.5, maxLife: 1.1, drift: 0.52, lift: 1.4 },
};

export class BugTrail {
  constructor(style) {
    this.style = STYLES[style];
    this.colors = this.style.colors.map(hex => new THREE.Color(hex));
    this.capacity = Math.ceil(this.style.maxLife / INTERVAL) + 1;
    this.next = 0;
    this.elapsed = 0;
    this.remainder = 0;

    // A fixed ring of camera-facing quads. Each drop moves independently from
    // its launch position, even after its bug has been caught and relocated.
    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(quad.index);
    geometry.setAttribute('position', quad.attributes.position);
    geometry.instanceCount = this.capacity;
    for (const [name, size] of [['origin', 3], ['drift', 3], ['tint', 3], ['birthLife', 2]]) {
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * size), size);
      geometry.setAttribute(name, attr.setUsage(THREE.DynamicDrawUsage));
    }
    this.attrs = geometry.attributes;
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { time: { value: 0 }, lift: { value: this.style.lift } },
      vertexShader: `
        attribute vec3 origin, drift, tint;
        attribute vec2 birthLife;
        uniform float time, lift;
        varying vec2 offset;
        varying vec4 color;
        void main() {
          float age = time - birthLife.x;
          float left = clamp(1.0 - age / max(birthLife.y, 0.001), 0.0, 1.0);
          if (birthLife.y == 0.0) left = 0.0;
          vec3 center = origin + drift * age;
          center.y += 0.5 * lift * age * age;
          vec4 viewPos = modelViewMatrix * vec4(center, 1.0);
          viewPos.xy += position.xy * (0.34 * left);
          gl_Position = projectionMatrix * viewPos;
          offset = position.xy * 2.0;
          color = vec4(tint, 0.95 * left);
        }`,
      fragmentShader: `
        varying vec2 offset;
        varying vec4 color;
        void main() {
          float r = length(offset);
          float core = 1.0 - smoothstep(0.36, 0.55, r);
          float halo = 1.0 - smoothstep(0.5, 1.0, r);
          gl_FragColor = vec4(color.rgb, color.a * (0.7 * core + 0.3 * halo));
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false; // the drops can occupy any part of the pond
    this.mesh.renderOrder = 3; // above the transparent water
  }

  update(dt, bug) {
    this.elapsed += dt;
    this.mesh.material.uniforms.time.value = this.elapsed;
    if (!bug.alive || bug.targeted || bug.vel.lengthSq() < 0.01) {
      this.remainder = 0;
      return;
    }
    this.remainder += dt;
    const { x, y, z } = bug.mesh.position;
    const yaw = bug.mesh.rotation.y;
    while (this.remainder >= INTERVAL) {
      this.remainder -= INTERVAL;
      const i = this.next;
      this.next = (i + 1) % this.capacity;
      const { origin, drift, tint, birthLife } = this.attrs;
      // Emit at the tail. Backtrack to the drop time within this frame.
      origin.setXYZ(i, x - 0.38 * Math.sin(yaw) - bug.vel.x * this.remainder,
        y - bug.vel.y * this.remainder, z - 0.38 * Math.cos(yaw) - bug.vel.z * this.remainder);
      const angle = Math.random() * Math.PI * 2;
      const speed = THREE.MathUtils.randFloat(0.04, this.style.drift);
      drift.setXYZ(i, Math.cos(angle) * speed, (Math.random() - 0.5) * speed, Math.sin(angle) * speed);
      const color = this.colors[Math.floor(Math.random() * this.colors.length)];
      tint.setXYZ(i, color.r, color.g, color.b);
      birthLife.setXY(i, this.elapsed - this.remainder, THREE.MathUtils.randFloat(this.style.minLife, this.style.maxLife));
      origin.needsUpdate = drift.needsUpdate = tint.needsUpdate = birthLife.needsUpdate = true;
    }
  }
}
