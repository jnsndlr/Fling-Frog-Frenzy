import * as THREE from 'three';

// ==============================================================================
// PAD SNOW — Frozen Pond: snow drifts banked against each lily pad's rim. One instanced draw:
// two crescents a pad (a big one and a small one across from it), re-seated on the pads every
// frame so they ride drift, sinking and shrinking. A storm piles them higher.
// ==============================================================================
const ARC = 2.1;          // radians of rim a crescent covers
const INNER = 0.68, OUTER = 0.97; // shares of the pad radius
const HEIGHT = 0.2;      // m at the crest
const MAX_PADS = 256;

/** A lumpy crescent on a unit-radius pad, thin at both tips and along both edges. */
function driftGeometry() {
  const U = 20, V = 7, pos = [], idx = [];
  for (let i = 0; i <= U; i++) {
    const u = i / U, a = (u - 0.5) * ARC, tip = Math.sin(Math.PI * u);
    for (let j = 0; j <= V; j++) {
      const v = j / V;
      const inner = OUTER - (OUTER - INNER) * Math.pow(tip, 0.7) * (1 + 0.14 * Math.sin(u * 23));
      const r = inner + (OUTER - inner) * v;
      const crest = Math.sin(Math.PI * Math.pow(v, 1.3));
      const lumps = 1 + 0.28 * Math.sin(u * 17 + v * 5) * Math.sin(v * 11 + u * 3);
      pos.push(Math.cos(a) * r, Math.pow(crest, 0.7) * Math.pow(tip, 0.6) * lumps, Math.sin(a) * r);
    }
  }
  for (let i = 0; i < U; i++) for (let j = 0; j < V; j++) {
    const a = i * (V + 1) + j, b = a + V + 1;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class PadSnow {
  constructor(scene) {
    this.mesh = new THREE.InstancedMesh(driftGeometry(), new THREE.MeshStandardMaterial({
      color: '#f6fbff', roughness: 0.85, emissive: '#9cb8d0', emissiveIntensity: 0.18, side: THREE.DoubleSide,
    }), MAX_PADS * 2);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.receiveShadow = true;
    scene.add(this.mesh);
  }

  set(on) { this.mesh.visible = on; }

  update(lilyPads, storm) {
    if (!this.mesh.visible) return;
    const pads = lilyPads.pads, n = Math.min(pads.length, MAX_PADS), deep = storm ? 1.7 : 1;
    for (let i = 0; i < n; i++) {
      const pad = pads[i];
      // None on a pad that's under, being eaten, wrapped round a frog or turned to rock.
      const bare = pad.underTimer > 0 || pad.swallowed || pad.sinking || pad.fold > 0.2 || pad.stone > 0 || pad.shrink < 0.5;
      for (let k = 0; k < 2; k++) {
        const a = (i * 2.39996 + k * 3.5) % (Math.PI * 2); // spread around, the same every frame
        const r = pad.r * pad.shrink, size = k ? 0.9 : 1;
        const x = pad.x + Math.cos(a) * r * 0.75, z = pad.z + Math.sin(a) * r * 0.75;
        _q.setFromAxisAngle(UP, -a);
        _p.set(pad.x, lilyPads.surfaceAt(i, x, z) - 0.02, pad.z);
        _s.set(r * size, bare ? 0 : HEIGHT * deep * (k ? 0.6 : 1), r * size);
        if (bare) _s.set(0, 0, 0);
        this.mesh.setMatrixAt(i * 2 + k, _m.compose(_p, _q, _s));
      }
    }
    this.mesh.count = n * 2;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
