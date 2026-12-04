import * as THREE from 'three';

// PAD COUNTDOWN — the timing ring round the pad the player stands on (after Fling-Frog's
// SinkingPadCountdown): a dark backing circle with a bright arc that drains clockwise from
// 12 o'clock as time runs out. Gold → orange → red; it pulses once under a second is left.
// Shown while a leaf is sinking/ripping, or while a stone pad heats toward burning through.

const VS = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const FS = `
uniform float uFrac, uAlpha, uInner;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float band = smoothstep(uInner - 0.02, uInner + 0.01, r) * (1.0 - smoothstep(0.97, 1.0, r));
  if (band <= 0.0) discard;
  // Angle clockwise from 12 o'clock, 0..1 (uv.y is world -z, i.e. "up" on screen from above).
  float a = fract(atan(p.x, p.y) / 6.2831853 + 1.0);
  float lit = step(uFrac, a);                          // spent part of the circle is unlit
  float core = 1.0 - smoothstep(0.0, 0.5, abs((r - (uInner + 1.0) * 0.5) / ((1.0 - uInner) * 0.5)));
  vec3 col = mix(vec3(0.06, 0.18, 0.21), uColor * (0.85 + 0.35 * core), lit);
  gl_FragColor = vec4(col, band * mix(0.55, uAlpha, lit));
}`;

const GOLD = new THREE.Color(0xffd166), ORANGE = new THREE.Color(0xffa34d), RED = new THREE.Color(0xff6b6b);

export class PadCountdown {
  constructor(scene) {
    this.u = {
      uFrac: { value: 0 }, uAlpha: { value: 0.9 }, uInner: { value: 0.86 }, uColor: { value: new THREE.Color() },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: FS, uniforms: this.u,
      transparent: true, depthWrite: false, depthTest: false,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), mat);
    this.mesh.renderOrder = 20;
    this.mesh.visible = false;
    this.mesh.name = 'PadCountdown';
    this.t = 0;
    scene.add(this.mesh);
  }

  /**
   * @param pad   pad to ring, or null to hide
   * @param frac  0 = just started .. 1 = time's up
   * @param secsLeft  seconds remaining (drives the last-second pulse)
   * @param y     world height for the ring; r = ring outer radius
   */
  draw(pad, frac, secsLeft, y, r, dt) {
    if (!pad || frac >= 1) { this.mesh.visible = false; this.t = 0; return; }
    this.t += dt;
    const f = Math.max(0, Math.min(1, frac));
    this.u.uFrac.value = f;
    this.u.uColor.value.copy(f < 0.5 ? GOLD : f < 2 / 3 ? ORANGE : RED);
    this.u.uAlpha.value = secsLeft > 1 ? 0.9 : 0.7 + 0.25 * Math.sin(this.t * Math.PI * 6);
    this.u.uInner.value = 1 - Math.min(0.22, 0.28 / r); // ~constant band width in metres
    this.mesh.position.set(pad.x, y, pad.z);
    this.mesh.scale.setScalar(r);
    this.mesh.visible = true;
  }
}
