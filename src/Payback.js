import * as THREE from 'three';

// ==============================================================================
// PAYBACK — the Payback twist (docs/DESIGN.md twists batch 2).
// A frog that was just stomped gets a glowing line straight to the frog that stomped it, for
// PAYBACK.seconds. Everyone sees it, so a revenge landing is something the whole pond can watch.
// One pooled line per frog; two points each, so per-frame cost is nil.
// ==============================================================================
export const PAYBACK = { seconds: 10 };

export class Payback {
  constructor(scene) {
    this.scene = scene; this.lines = new Map(); this.active = false;
  }

  _line(victim, color) {
    let L = this.lines.get(victim);
    if (!L) {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]);
      const m = new THREE.LineDashedMaterial({ color, dashSize: 0.6, gapSize: 0.4, transparent: true, opacity: 0.9, depthTest: false, toneMapped: false, fog: false });
      L = { line: new THREE.Line(g, m), victim, who: null, t: 0 };
      L.line.frustumCulled = false; L.line.renderOrder = 8; L.line.visible = false;
      this.scene.add(L.line); this.lines.set(victim, L);
    }
    L.line.material.color.set(color);
    return L;
  }

  /** `stomper` stomped `victim` (frog states): the victim gets a line to the stomper. */
  hit(stomper, victim, color = '#ff5a3c') {
    if (!this.active || stomper === victim) return;
    const L = this._line(victim, color);
    L.who = stomper; L.t = PAYBACK.seconds; L.line.visible = true;
  }

  reset() { for (const L of this.lines.values()) { L.t = 0; L.who = null; L.line.visible = false; } }

  update(dt, now) {
    for (const L of this.lines.values()) {
      if (L.t <= 0) continue;
      const v = L.victim, w = L.who;
      L.t -= dt;
      // The line ends when the time's up, the stomper is gone, or the victim is out of play.
      if (L.t <= 0 || !w || w.eaten || w.out || v.eaten || v.out) { L.t = 0; L.line.visible = false; continue; }
      const p = L.line.geometry.attributes.position;
      p.setXYZ(0, v.pos.x, v.pos.y + 0.5, v.pos.z); p.setXYZ(1, w.pos.x, w.pos.y + 0.5, w.pos.z); p.needsUpdate = true;
      L.line.computeLineDistances();
      L.line.material.dashSize = 0.6; L.line.material.opacity = L.t < 2 ? 0.9 * (L.t / 2) : 0.55 + 0.35 * Math.sin(now * 8);
      L.line.visible = true;
    }
  }
}
