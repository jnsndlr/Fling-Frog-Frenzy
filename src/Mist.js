import * as THREE from 'three';

// ==============================================================================
// MIST — the thick part of the Fog skies. Distance fog alone barely shows from the high camera
// (everything on screen is about the same distance away), so a rolling mist layer lies just over
// the pond: thin around the player's frog, nearly solid past FULL metres. Frogs in the air and
// the hawk's shadow telegraph still show through. Takes the sky's fog colour, so a Foggy Night
// is a dark bank and a Misty Morning a warm one.
// ==============================================================================
const CLEAR = 8;     // m around the frog that stays readable
const FULL = 23;     // m where the mist is at its thickest
const HEIGHT = 2.2;  // m above the water

export class Mist {
  constructor(scene, waterLevel) {
    this.time = 0;
    this.uniforms = {
      uTime: { value: 0 }, uCenter: { value: new THREE.Vector2() }, uColor: { value: new THREE.Color() },
      uDrift: { value: new THREE.Vector2() },
    };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(300, 300).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      vertexShader: /* glsl */`
varying vec2 vW;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      fragmentShader: /* glsl */`
uniform float uTime; uniform vec2 uCenter, uDrift; uniform vec3 uColor;
varying vec2 vW;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0)), f.x), f.y);
}
void main(){
  vec2 p = vW - uDrift;
  float bank = noise(p / 11.0 + vec2(uTime * 0.05, 0.0)) * 0.65 + noise(p / 4.5 - vec2(0.0, uTime * 0.11)) * 0.35;
  float far = smoothstep(${CLEAR.toFixed(1)}, ${FULL.toFixed(1)}, length(vW - uCenter) + (bank - 0.5) * 12.0);
  float a = clamp(mix(0.1 + 0.45 * smoothstep(0.45, 0.8, bank), 0.82 + 0.3 * bank, far), 0.0, 0.97);
  gl_FragColor = vec4(mix(uColor, vec3(1.0), 0.05 + 0.1 * bank * bank), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    }));
    this.mesh.position.y = waterLevel + HEIGHT;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4.5; // over the water and ice, under the hawk's telegraphs
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  set(on) { this.mesh.visible = on; }

  update(dt, center, color, wind) {
    if (!this.mesh.visible) return;
    const U = this.uniforms;
    U.uTime.value = (this.time += dt);
    U.uCenter.value.set(center.x, center.z);
    U.uColor.value.copy(color);
    U.uDrift.value.x += ((wind?.x ?? 0) + 0.4) * dt;
    U.uDrift.value.y += (wind?.z ?? 0) * dt;
  }
}
