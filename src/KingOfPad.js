// ==============================================================================
// KING OF THE PAD — party mode (docs/DESIGN.md "King of the Pad").
//
// One golden pad. The frog ALONE on it is the king and banks KING.rate points a second
// (two or more on it = contested, nobody scores). The pad sinks under its king (about
// KING.reign s, faster when the king is heavy) and moves on when it goes under, or every
// KING.moveEvery s regardless; KING.warn s before a move a golden trail runs to the next spot.
// Stomping the king bounces it off (Combat.js isCrownPad hook). Bugs in your mouth add 1 each
// (main.js scoreOf). The host runs all of this; friends get it from the snapshot ('kp').
//
// Visuals (fixed objects, no per-frame allocation): a gold ring and light column on the golden
// pad, a pulsing ring and a stream of sparks toward the next pad, and a crown over the king.
// ==============================================================================
import * as THREE from 'three';

export const KING = {
  target: 100,       // points to win
  seconds: 240,      // round limit
  rate: 2,           // points per second while king
  reign: 8,          // s of reign to sink the golden pad (a baseline-weight king)
  heavySink: 0.6,    // extra sink speed per 100% of extra mass over base (fat kings sink faster)
  moveEvery: 20,     // s between moves (reset whenever the pad moves)
  warn: 3,           // s of trail before a move
  minHop: 12,        // next pad at least this far from the current one (m)
  maxHop: 34,        // ...and no farther than this (m), if any pad fits
};
window.__king = KING;

const GOLD = 0xffc93a;
const SPARKS = 24;

export class KingOfPad {
  constructor(scene, lilyPads) {
    this.lilyPads = lilyPads;
    this.active = false;
    this.pad = -1;        // golden pad index
    this.next = -1;       // where it moves next (≥0 only during the warning)
    this.moveT = KING.moveEvery;
    this.king = null;     // frog state of the current king, or null
    this.kingT = 0;       // s the current king has reigned
    this.onCrown = null;  // (newKing state or null, old king state or null)
    this.onMove = null;   // (from, to, why) why: 'sunk' | 'timer'
    this.onWarn = null;   // (next)
    this._t = 0;

    const g = this.group = new THREE.Group();
    g.name = 'KingOfPad';
    g.visible = false;
    scene.add(g);
    // Golden pad: a glowing ring on the rim and a soft light column.
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.07, 8, 48),
      new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.95, depthWrite: false }));
    this.ring.rotation.x = Math.PI / 2;
    g.add(this.ring);
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 32, 1, true);
    beamGeo.translate(0, 0.5, 0);
    this.beam = new THREE.Mesh(beamGeo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: new THREE.Color(GOLD) }, uAlpha: { value: 0.35 }, uTime: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 uColor; uniform float uAlpha, uTime; varying vec2 vUv;
        void main(){ float a = pow(1.0 - vUv.y, 2.2) * (0.75 + 0.25 * sin(vUv.x * 37.7 + uTime * 3.0));
          gl_FragColor = vec4(uColor, a * uAlpha); }`,
    }));
    g.add(this.beam);
    // Next pad: a pulsing ring, and sparks streaming from the golden pad to it.
    this.nextRing = new THREE.Mesh(new THREE.TorusGeometry(1, 0.05, 6, 48),
      new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.8, depthWrite: false }));
    this.nextRing.rotation.x = Math.PI / 2;
    this.nextRing.visible = false;
    g.add(this.nextRing);
    const sp = new THREE.BufferGeometry();
    sp.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
    this.sparks = new THREE.Points(sp, new THREE.PointsMaterial({
      color: 0xffe27a, size: 0.55, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.sparks.frustumCulled = false;
    this.sparks.visible = false;
    g.add(this.sparks);
    // The crown over the king's head.
    this.crown = makeCrown();
    this.crown.visible = false;
    g.add(this.crown);
    // Edge-arrow anchor (main.js points an arrow at it while the pad is off screen).
    this.pos = new THREE.Vector3();
  }

  /** Start a King of the Pad round: pick the first golden pad a hop or two from the start. `frogs` = frog states (the player's first). */
  start(frogs) {
    this.active = true;
    this.group.visible = true;
    for (const f of frogs) f.crownPts = 0;
    this.king = null; this.kingT = 0; this.next = -1;
    this.moveT = KING.moveEvery;
    const at = frogs[0]?.pos ?? { x: 0, z: 0 };
    this._setPad(this._pick(-1, at.x, at.z));
  }

  stop() {
    this.active = false;
    this.group.visible = false;
    this.lilyPads.crownPad = -1;
    this.pad = this.next = -1;
    this.king = null;
  }

  /** Points banked by frog state `st` (whole points). */
  static points(st) { return Math.floor(st?.crownPts ?? 0); }

  _usable(p) { return p && p.underTimer <= 0 && p.ripT <= 0 && !p.swallowed && !p.sinking && p.stone <= 0 && p.shrink > 0.9; }

  /** A good pad for the crown: roomy, afloat, a hop or three away from `from` (or from (x, z), the frogs' start, at the beginning). */
  _pick(from, x, z) {
    const pads = this.lilyPads.pads;
    const f = pads[from];
    let best = -1, bestS = -Infinity;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (i === from || !this._usable(p)) continue;
      let s = p.r * 2 + Math.random() * 6;
      if (f) {
        const d = Math.hypot(p.x - f.x, p.z - f.z);
        if (d < KING.minHop) s -= 50;
        else if (d > KING.maxHop) s -= (d - KING.maxHop);
      } else { // first pad: a hop or two from where the frogs start, never their own pad
        const d = Math.hypot(p.x - x, p.z - z);
        s -= d < 9 ? 50 : Math.abs(d - 18) * 0.6;
      }
      if (s > bestS) { bestS = s; best = i; }
    }
    return best;
  }

  _setPad(i) {
    this.pad = i;
    this.lilyPads.crownPad = i;
  }

  _move(why) {
    const from = this.pad;
    const to = this.next >= 0 && this._usable(this.lilyPads.pads[this.next]) ? this.next : this._pick(from);
    this.next = -1;
    this.moveT = KING.moveEvery;
    if (to < 0) return;
    this._setPad(to);
    this.onMove?.(from, to, why);
  }

  /**
   * Host: one step of the mode. `frogs` = [{ state, fc }] for every frog in the match.
   * Returns nothing; scores live on each state's crownPts.
   */
  update(dt, frogs) {
    if (!this.active) return;
    const pads = this.lilyPads.pads;
    let pad = pads[this.pad];
    if (!pad || pad.underTimer > 0 || pad.swallowed || (pad.stone > 0)) { this._move('sunk'); pad = pads[this.pad]; }
    if (!pad) return;
    // Who's on it? Exactly one grounded frog = king.
    let on = 0, solo = null;
    for (const f of frogs) {
      const s = f.state;
      if (s.padIndex !== this.pad || s.isAirborne || s.inWater || s.eaten || s.carried) continue;
      on++; solo = f;
    }
    const king = on === 1 ? solo.state : null;
    if (king !== this.king) {
      const old = this.king;
      this.king = king; this.kingT = 0;
      this.onCrown?.(king, old, on > 1);
    }
    if (this.king && pad.ripT <= 0) {
      this.kingT += dt;
      this.king.crownPts = (this.king.crownPts ?? 0) + KING.rate * dt;
      // Sink the pad under the king: reign seconds to the point of no return, sooner when heavy.
      const o = this.lilyPads.opts, fc = solo.fc;
      const heavy = fc ? Math.max(0, fc.mass / fc.baseMass - 1) : 0;
      pad.drain = (o.sinkDepth * o.noReturn / KING.reign) * (1 + KING.heavySink * heavy);
    }
    // Moves on a timer, with a warning trail first.
    this.moveT -= dt;
    if (this.moveT <= KING.warn && this.next < 0) {
      this.next = this._pick(this.pad);
      if (this.next >= 0) this.onWarn?.(this.next);
    }
    if (this.moveT <= 0) this._move('timer');
  }

  /** Friends: the host's golden pad, next pad, seconds to the move and king (frog state or null). */
  applyNet(pad, next, moveT, king) {
    if (!this.active) { this.active = true; this.group.visible = true; }
    if (pad !== this.pad) this._setPad(pad);
    this.next = next; this.moveT = moveT;
    if (king !== this.king) { const old = this.king; this.king = king; this.onCrown?.(king, old, false); }
  }

  /** Every frame (host and friends): place the ring, beam, trail and crown. */
  draw(dt, time) {
    if (!this.active) return;
    this._t += dt;
    const pads = this.lilyPads.pads, p = pads[this.pad];
    if (!p) { this.group.visible = false; return; }
    this.group.visible = true;
    const y = this.lilyPads.surfaceY(this.pad);
    const r = p.r * (p.shrink ?? 1);
    this.ring.position.set(p.x, y + 0.06, p.z);
    this.ring.scale.setScalar(r * 0.98);
    const pulse = 0.5 + 0.5 * Math.sin(time * (this.king ? 6 : 2.5));
    this.ring.material.opacity = 0.6 + 0.4 * pulse;
    this.beam.position.set(p.x, y, p.z);
    this.beam.scale.set(r * 0.9, 14, r * 0.9);
    this.beam.material.uniforms.uTime.value = time;
    this.beam.material.uniforms.uAlpha.value = this.king ? 0.22 : 0.38;
    this.pos.set(p.x, y + 1, p.z);
    // Next pad and the spark trail.
    const n = pads[this.next];
    this.nextRing.visible = this.sparks.visible = !!n;
    if (n) {
      const ny = this.lilyPads.surfaceY(this.next);
      this.nextRing.position.set(n.x, ny + 0.05, n.z);
      this.nextRing.scale.setScalar(n.r * (0.9 + 0.12 * Math.sin(time * 10)));
      const arr = this.sparks.geometry.attributes.position.array;
      const d = Math.hypot(n.x - p.x, n.z - p.z), h = Math.min(6, 1.5 + d * 0.15);
      for (let i = 0; i < SPARKS; i++) {
        const t = ((i / SPARKS) + this._t * 0.6) % 1;
        arr[i * 3] = p.x + (n.x - p.x) * t;
        arr[i * 3 + 1] = y + (ny - y) * t + Math.sin(t * Math.PI) * h + 0.4;
        arr[i * 3 + 2] = p.z + (n.z - p.z) * t;
      }
      this.sparks.geometry.attributes.position.needsUpdate = true;
    }
    // Crown over the king.
    const k = this.king;
    this.crown.visible = !!k && !k.eaten;
    if (this.crown.visible) {
      const size = k.fc?.size ?? k.shownSize ?? 1;
      this.crown.position.set(k.pos.x, k.pos.y + 2.1 * size + 0.15 * Math.sin(time * 3), k.pos.z);
      this.crown.rotation.y = time * 1.5;
      this.crown.scale.setScalar(Math.max(0.8, size));
    }
  }
}

/** A small gold crown: an open band with five points and a jewel on each. */
function makeCrown() {
  const g = new THREE.Group();
  const gold = new THREE.MeshStandardMaterial({ color: GOLD, metalness: 0.8, roughness: 0.25, emissive: 0x6b4a00, emissiveIntensity: 0.6 });
  const gem = new THREE.MeshStandardMaterial({ color: 0xe0304a, emissive: 0x700010, emissiveIntensity: 0.8, roughness: 0.2 });
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.36, 0.26, 20, 1, true), gold);
  band.material.side = THREE.DoubleSide;
  g.add(band);
  const spike = new THREE.ConeGeometry(0.1, 0.32, 6);
  const ball = new THREE.SphereGeometry(0.06, 8, 6);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const s = new THREE.Mesh(spike, gold);
    s.position.set(Math.sin(a) * 0.4, 0.28, Math.cos(a) * 0.4);
    g.add(s);
    const b = new THREE.Mesh(ball, gem);
    b.position.set(Math.sin(a) * 0.4, 0.46, Math.cos(a) * 0.4);
    g.add(b);
  }
  return g;
}

/**
 * Narrator lines for the mode (recorded: voice/doc3-<key>-1.mp3, keys in voiceLines.js; the same
 * text is in tools/doc-v3-lines.tsv with its delivery tags). Kept here as the script.
 */
export const KING_LINES = {
  'call-king': 'King of the Pad. One golden lily pad, one crown, and a great many frogs who want it.',
  'k-crown': '[impressed] And the crown passes to our frog. Uneasy lies the head.',
  'k-dethroned': '[wincing] Dethroned. Rather undignified, as abdications go.',
  'k-move': 'The golden pad stirs. It is about to move on.',
  'k-sunk': '[dry] The throne has sunk beneath its king. They do that.',
  'k-contested': 'Two frogs, one throne. Nobody scores while they squabble.',
};
