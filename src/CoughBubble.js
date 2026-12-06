import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

// COUGH BUBBLE — when the frog drowns it coughs up the bugs it ate: a big air
// bubble holding them rises to the surface and pops; the bugs inside are only for
// show, and `onRelease(pos, count)` swaps them for real, catchable bugs at the pop.

const RISE_SPEED = 2.2;   // m/s
const POP_TIME = 0.18;    // s of pop flash
const FLY_TIME = 1.8;     // s the freed bugs fly before vanishing
const MAX_BUGS = 12;      // shown in one bubble (the rest are implied)

export class CoughBubble {
  /** `templates`: Map kind -> { mesh, clip } to clone freed bugs from. */
  constructor(waterLevel, templates) {
    this.waterLevel = waterLevel;
    this.templates = templates;
    this.group = new THREE.Group();
    this.group.name = 'CoughBubble';
    this.bubbleGeo = new THREE.SphereGeometry(1, 24, 16);
    this.active = [];
    this.cheap = false; // set by the graphics preset
  }

  /** Spawn a bubble at `pos` containing `kinds` (array of bug kind keys, most recent last). */
  cough(pos, kinds, count = kinds.length, owner = null) {
    if (!kinds.length && !count) return;
    const list = kinds.slice(-MAX_BUGS);
    const radius = 0.55 + 0.12 * Math.sqrt(list.length);
    // Glass (transmission) re-renders the whole scene each frame it is on screen, so the
    // lighter graphics levels use a plain see-through shell instead (see main.js applyGraphics).
    const bubble = new THREE.Mesh(this.bubbleGeo, this.cheap
      ? new THREE.MeshStandardMaterial({
        color: '#d8fff4', roughness: 0.1, transparent: true, opacity: 0.3,
        depthWrite: false, emissive: '#5fd1b8', emissiveIntensity: 0.25,
      })
      : new THREE.MeshPhysicalMaterial({
        color: '#d8fff4', roughness: 0.05, transmission: 0.6, transparent: true, opacity: 0.38,
        depthWrite: false, emissive: '#5fd1b8', emissiveIntensity: 0.15,
      }));
    bubble.scale.setScalar(radius);
    bubble.position.copy(pos);
    bubble.renderOrder = 5;
    this.group.add(bubble);

    const bugs = [];
    list.forEach((kind, i) => {
      const t = this.templates.get(kind);
      if (!t) return;
      const mesh = cloneSkinned(t.mesh);
      mesh.visible = true;
      mesh.scale.multiplyScalar(0.6);
      const mixer = t.clip ? new THREE.AnimationMixer(mesh) : null;
      mixer?.clipAction(t.clip).play();
      // Pack them loosely inside the bubble.
      const a = (i / list.length) * Math.PI * 2, r = radius * 0.45;
      const offset = new THREE.Vector3(Math.cos(a) * r, ((i % 3) - 1) * radius * 0.25, Math.sin(a) * r);
      mesh.position.copy(pos).add(offset);
      this.group.add(mesh);
      bugs.push({ mesh, mixer, offset, vel: new THREE.Vector3(), baseScale: mesh.scale.x, spin: (Math.random() - 0.5) * 6 });
    });
    this.active.push({ bubble, bugs, radius, count, owner, phase: 'rise', t: 0 });
  }

  update(dt, onPop) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const c = this.active[i];
      c.t += dt;
      if (c.phase === 'rise') {
        const b = c.bubble;
        b.position.y += RISE_SPEED * dt;
        b.position.x += Math.sin(c.t * 5) * 0.4 * dt; // wobble
        const wob = 1 + Math.sin(c.t * 9) * 0.06;
        b.scale.set(c.radius * wob, c.radius / wob, c.radius * wob);
        for (const bug of c.bugs) {
          bug.mesh.position.copy(b.position).add(bug.offset);
          bug.mesh.rotation.y += bug.spin * dt * 0.3;
          bug.mixer?.update(dt * 0.4);
        }
        if (b.position.y >= this.waterLevel + c.radius * 0.6) {
          c.phase = 'pop'; c.t = 0;
          onPop?.(b.position);
          if (this.onRelease) {
            this.onRelease(b.position, c.count, c.owner);
            for (const bug of c.bugs) { this.group.remove(bug.mesh); bug.mixer?.stopAllAction(); }
            c.bugs.length = 0;
          }
          for (const bug of c.bugs) {
            const dir = bug.offset.clone().setY(0).normalize();
            bug.vel.set(dir.x * 5, 6 + Math.random() * 3, dir.z * 5);
            bug.mesh.rotation.y = Math.atan2(dir.x, dir.z);
          }
        }
      } else {
        // Pop: bubble flashes outward and fades; bugs scatter up and shrink away.
        const k = Math.min(1, c.t / POP_TIME);
        c.bubble.scale.setScalar(c.radius * (1 + 0.6 * k));
        c.bubble.material.opacity = 0.38 * (1 - k);
        c.bubble.visible = k < 1;
        const f = Math.min(1, c.t / FLY_TIME);
        for (const bug of c.bugs) {
          bug.vel.y -= 2 * dt;
          bug.mesh.position.addScaledVector(bug.vel, dt);
          bug.mesh.position.x += Math.sin(c.t * 18 + bug.spin) * 0.05;
          bug.mesh.scale.setScalar(bug.baseScale * (1 - f * f));
          bug.mixer?.update(dt);
        }
        if (f >= 1) {
          this.group.remove(c.bubble);
          c.bubble.material.dispose();
          for (const bug of c.bugs) { this.group.remove(bug.mesh); bug.mixer?.stopAllAction(); }
          this.active.splice(i, 1);
        }
      }
    }
  }
}
