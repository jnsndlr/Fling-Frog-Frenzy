// ==============================================================================
// HAWK-POTATO — party mode (docs/DESIGN.md "Hawk-Potato").
//
// Every frog has 3 lives. One frog is marked (the potato): the whole flock goes after its pad, one
// pass per bird. A hit costs the marked frog a life and the mark jumps to a random other living frog.
// The marked frog passes it on by stomping someone (no tag-backs for TAG_BACK s; a puff bounces the
// marked attacker off instead, Combat's normal puff rule). The marked frog flings 25% farther, every
// other frog 25% shorter. ANY death costs a life (drowning, bass, snake, lightning, lava); only the
// flock carries the mark. Last frog standing wins; a hard stop at POTATO.seconds goes to the most lives,
// then bugs. From POTATO.suddenAt the flock is faster and waits less (sudden death).
//
// The flock is just the hawks (main.js keeps `hawks` sized to potato.flock). State lives on the frog
// states (st.marked, st.markedAt, st.lives, st.out, st.outAt, st.flingMul) so Combat, the bots, the fling
// maths and the snapshot read it. The host runs the rules; friends get the flags from the snapshot ('hp').
//
// Visuals (fixed objects, no per-frame allocation): a glowing feather and halo over the marked frog's
// head, and a pulsing ring on the pad (or water) under it.
// ==============================================================================
import * as THREE from 'three';
import { HAWK_TUNE } from './PondHawk.js';

export const POTATO = {
  lives: 3,
  seconds: 300,         // hard stop (round limit): most lives, then bugs
  suddenAt: 240,        // s: the flock gets faster and waits less
  flock0: 1,            // birds at the start...
  flockEvery: 25,       // ...one more every this many seconds...
  flockMax: 5,          // ...up to this many
  markedFling: 1.25,    // the marked frog's fling range
  unmarkedFling: 0.75,  // everyone else's
  tagBack: 3,           // s a new holder can't pass the mark on
  cooldown: [4, 7],     // s between a bird's attacks (HAWK_TUNE.cooldown while the mode runs)
  firstDelay: 5,        // s before the first dive
  warn: 1.2,            // s of shadow telegraph
  suddenCooldown: 0.5,  // sudden death: waits this much as long...
  suddenSwoop: 1.5,     // ...and dives this much faster
  suddenWarn: 0.8,      // ...with this much of the telegraph
  lavaAt: 150,          // s: an Eruption twist's lava starts this late (the pond boils from the start)
  lifeCoins: 25,        // coins per life left at the end
  hit: 1.4,             // after a hit: s the frog that was hit stays off the flock's list (it isn't marked anyway)
};
window.__potato = POTATO;

const FEATHER = 0xffb347, GLOW = 0xffd86a;

export class HawkPotato {
  constructor(scene, ctx) {
    this.ctx = ctx;                // { lilyPads, waterLevel }
    this.active = false;
    this.clock = 0;                // s of play since the round started
    this.mark = null;              // the marked frog's view
    this.flock = POTATO.flock0;
    this.sudden = false;
    this.onMark = null;            // (view, from view | null, why: 'start' | 'pass' | 'hit' | 'lost')
    this.onLife = null;            // (view, livesLeft)
    this.onOut = null;             // (view)
    this.onFlock = null;           // (n)
    this.onSudden = null;          // ()
    this._views = [];
    this._base = null;             // HAWK_TUNE values to restore
    this._went = false;

    const g = this.group = new THREE.Group();
    g.name = 'HawkPotato'; g.visible = false;
    scene.add(g);
    // Feather: a leaf-shaped plume that bobs and turns over the head, with a soft halo behind it.
    const s = new THREE.Shape();
    s.moveTo(0, -0.55); s.bezierCurveTo(0.3, -0.2, 0.32, 0.28, 0, 0.7); s.bezierCurveTo(-0.32, 0.28, -0.3, -0.2, 0, -0.55);
    this.feather = new THREE.Mesh(new THREE.ShapeGeometry(s, 10),
      new THREE.MeshBasicMaterial({ color: FEATHER, side: THREE.DoubleSide, toneMapped: false, depthWrite: false }));
    this.feather.rotation.z = 0.35;
    const quill = new THREE.Mesh(new THREE.PlaneGeometry(0.035, 1.15),
      new THREE.MeshBasicMaterial({ color: 0xfff4d0, side: THREE.DoubleSide, toneMapped: false, depthWrite: false }));
    quill.position.z = 0.002;
    this.feather.add(quill);
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: GLOW, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    this.halo.scale.setScalar(2.2);
    this.plume = new THREE.Group();
    this.plume.add(this.halo, this.feather);
    g.add(this.plume);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48),
      new THREE.MeshBasicMaterial({ color: FEATHER, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }));
    this.ring.rotation.x = -Math.PI / 2;
    g.add(this.ring);
  }

  // ------------------------------------------------------------------ rules
  /** Round start: everyone has full lives, then (the host) a random frog is marked. */
  start(views, pickMark = true, rand = Math.random) {
    this.stop();
    this.active = true; this.clock = 0; this._went = false; this.sudden = false;
    this.flock = POTATO.flock0;
    this._views = views;
    for (const v of views) this._reset(v.state);
    this._base = { cooldown: HAWK_TUNE.cooldown.slice(), firstDelay: HAWK_TUNE.firstDelay, warn: HAWK_TUNE.warn, swoopSpeed: HAWK_TUNE.swoopSpeed };
    this._tune(false);
    if (pickMark) { const first = views[Math.floor(rand() * views.length)]; if (first) this._setMark(first, null, 'start'); }
  }

  /** Back to a plain pond: no mark, flings normal, the hawk's own timings put back. */
  stop() {
    for (const v of this._views) this._reset(v.state);
    if (this._base) {
      HAWK_TUNE.cooldown[0] = this._base.cooldown[0]; HAWK_TUNE.cooldown[1] = this._base.cooldown[1];
      HAWK_TUNE.firstDelay = this._base.firstDelay; HAWK_TUNE.warn = this._base.warn; HAWK_TUNE.swoopSpeed = this._base.swoopSpeed;
      this._base = null;
    }
    this.active = false; this.mark = null; this._views = []; this.sudden = false;
    this.group.visible = false;
  }

  _reset(st) {
    st.marked = false; st.markedAt = -99; st.lives = POTATO.lives; st.out = false; st.outAt = -1;
    st.potGone = false; st.flingMul = 1; st.hitHolder = false;
  }

  _tune(sudden) {
    const m = sudden ? POTATO.suddenCooldown : 1;
    HAWK_TUNE.cooldown[0] = POTATO.cooldown[0] * m; HAWK_TUNE.cooldown[1] = POTATO.cooldown[1] * m;
    HAWK_TUNE.firstDelay = POTATO.firstDelay;
    HAWK_TUNE.warn = POTATO.warn * (sudden ? POTATO.suddenWarn : 1);
    HAWK_TUNE.swoopSpeed = (this._base?.swoopSpeed ?? HAWK_TUNE.swoopSpeed) * (sudden ? POTATO.suddenSwoop : 1);
  }

  _setMark(view, from, why) {
    this.mark = view;
    for (const v of this._views) {
      const s = v.state, on = v === view;
      s.marked = on;
      s.flingMul = on ? POTATO.markedFling : POTATO.unmarkedFling;
    }
    if (view) view.state.markedAt = this.clock;
    this.onMark?.(view, from, why);
  }

  /** A random living frog other than `not` (the frog the flock just hit, or a frog that went out). */
  _randomLiving(not) {
    const live = this._views.filter(v => v !== not && !v.state.out);
    return live[Math.floor(Math.random() * live.length)] ?? null;
  }

  /** Combat hook: `a` (frog state) stomped `b`. The marked frog's stomp hands the mark over. */
  onStomp(a, b) {
    if (!this.active || !a.marked || b.marked || b.out || this.clock - a.markedAt < POTATO.tagBack) return false;
    const to = this._views.find(v => v.state === b), from = this.mark;
    if (!to) return false;
    this._setMark(to, from, 'pass');
    return true;
  }

  /** Main's hawk hook: a bird just grabbed this prey. If it is the marked frog, the mark jumps. */
  onHit(st) {
    if (!this.active || !st) return;
    const view = this._views.find(v => v.state === st);
    if (!view || view !== this.mark) return;
    const to = this._randomLiving(view);
    if (to) this._setMark(to, view, 'hit');
  }

  /** Per frame (host): count lives, remove the out, grow the flock, call sudden death. */
  update(dt) {
    if (!this.active) return;
    if (!this._went) this._went = true;
    this.clock += dt;
    for (const v of this._views) {
      const s = v.state;
      if (s.out) { this._hold(s); continue; }
      const gone = !!(s.eaten || s.inWater || s.carried);
      if (gone && !s.potGone) { s.potGone = true; this._lose(v); }
      else if (!gone) s.potGone = false;
    }
    // The mark's frog went out: pass it on.
    if (this.mark?.state.out) { const from = this.mark, to = this._randomLiving(from); if (to) this._setMark(to, from, 'lost'); else this.mark = null; }
    const want = Math.min(POTATO.flockMax, POTATO.flock0 + Math.floor(this.clock / POTATO.flockEvery));
    if (want !== this.flock) { this.flock = want; this.onFlock?.(want); }
    if (!this.sudden && this.clock >= POTATO.suddenAt) { this.sudden = true; this._tune(true); this.onSudden?.(); }
  }

  _lose(v) {
    const s = v.state;
    s.lives = Math.max(0, (s.lives ?? POTATO.lives) - 1);
    this.onLife?.(v, s.lives);
    if (s.lives <= 0) { s.out = true; s.outAt = this.clock; this._hold(s); this.onOut?.(v); }
  }

  /** An out frog stays out: never respawns, never shows. */
  _hold(s) {
    s.eaten = true; s.respawnT = Infinity; s.inWater = false;
    if (!s.carried && s.root) s.root.visible = false;
  }

  alive(views = this._views) { let n = 0; for (const v of views) if (!v.state.out) n++; return n; }
  static livesOf(st) { return st?.out ? 0 : (st?.lives ?? POTATO.lives); }

  /** Friend's view: apply the host's flags ([bit 0 marked, bit 1 out, rest = lives]). */
  applyNet(view, flags, markedNow) {
    const s = view.state;
    s.marked = (flags & 1) === 1; s.out = (flags & 2) === 2; s.lives = flags >> 2;
    s.flingMul = s.marked ? POTATO.markedFling : POTATO.unmarkedFling;
    if (s.out && s.root) s.root.visible = false;
    if (s.marked && this.mark !== view) { const from = this.mark; this.mark = view; this.onMark?.(view, from, markedNow ?? 'pass'); }
    else if (!s.marked && this.mark === view) this.mark = null;
  }
  static flags(st) { return (st.marked ? 1 : 0) | (st.out ? 2 : 0) | ((st.lives ?? 0) << 2); }

  /**
   * Final order for the results: the living by lives then bugs, then the out by who lasted longest.
   * Winners: the last frog standing; at the hard stop, whoever has the most lives (ties on bugs share it);
   * if everyone went out together, whoever lasted longest.
   */
  standings(entries) {
    const st = e => e.self ?? e.state;
    const bugs = e => e.bugs ?? 0;
    const alive = entries.filter(e => !st(e).out).sort((a, b) => st(b).lives - st(a).lives || bugs(b) - bugs(a));
    const out = entries.filter(e => st(e).out).sort((a, b) => st(b).outAt - st(a).outAt || bugs(b) - bugs(a));
    let winners;
    if (alive.length) winners = alive.filter(e => st(e).lives === st(alive[0]).lives && bugs(e) === bugs(alive[0]));
    else winners = out.filter(e => st(e).outAt === st(out[0]).outAt);
    return { standings: [...alive, ...out], winners };
  }

  // ------------------------------------------------------------------ look
  /** Every frame (host and friends): the feather over the mark, the ring under it. */
  draw(dt, time) {
    const m = this.active ? this.mark?.state : null;
    if (!m || m.out || m.eaten || m.carried) { this.group.visible = false; return; }
    this.group.visible = true;
    const size = m.fc?.size ?? m.shownSize ?? 1;
    this.plume.position.set(m.pos.x, m.pos.y + 2.3 * size + 0.18 * Math.sin(time * 3.2), m.pos.z);
    this.plume.scale.setScalar(Math.max(0.85, size));
    this.feather.rotation.y = time * 1.8;
    this.halo.material.opacity = 0.55 + 0.3 * Math.sin(time * 6);
    const grounded = !m.isAirborne && !m.inWater;
    this.ring.visible = grounded;
    if (grounded) {
      const pad = this.ctx.lilyPads.pads[m.padIndex];
      const y = pad ? this.ctx.lilyPads.surfaceY(m.padIndex) : this.ctx.waterLevel;
      this.ring.position.set(m.pos.x, y + 0.07, m.pos.z);
      this.ring.scale.setScalar(1.3 * Math.max(0.85, size) * (1 + 0.12 * Math.sin(time * 7)));
      this.ring.material.opacity = 0.45 + 0.35 * (0.5 + 0.5 * Math.sin(time * 7));
    }
  }
}

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.35, 'rgba(255,255,255,0.45)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/**
 * Narrator lines for the mode (text; recordings go in public/voice/doc3-<key>-1.mp3 and the keys into
 * voiceLines.js LINES). Until they're recorded Voices ignores them, so the mode is silent but works.
 * Same text as tools/doc-v3-lines.tsv.
 */
export const POTATO_LINES = {
  'call-potato': 'Hawk-Potato. One frog is marked. The hawks have noticed. Do pass it on.',
  'p-mark': 'The mark has found a new home. The hawks adjust.',
  'p-hit': 'A life gone. The mark moves on. The hawks do not.',
  'p-out': 'One frog fewer. The hawks take it personally.',
  'p-flock': 'Another bird joins the flock. They do recruit.',
  'p-sudden': 'Sudden death. The flock is losing its patience.',
};
