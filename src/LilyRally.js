// ==============================================================================
// LILY RALLY — party mode (docs/DESIGN.md "Lily Rally").
//
// A race round the outer ring of the pond: 8 hoops a lap on a track that follows the shoreline (the pads are
// laid out as that track, LilyPads' raceTrack). The loop has 8 hoops a lap;
// hoops 4 and 8 of each lap are SCORING GATES (the half-lap and the lap line), the other six are
// checkpoints that score nothing but must be taken in order, so cutting across the pond never helps.
// 3 laps = 24 hoops, 6 scoring gates. The first frog through a scoring gate scores 3, the second 2, the third 1.
// Hoops are directional: fly through one the right way (forward through its plane), or land inside its ring.
// The first frog to finish gets a bonus and starts a countdown for the rest.
//
// The frog in front is the target: it glows, its pads sink faster the further ahead it is (st.massMul), the
// bots and hazards go for it (main.js / Rivals.js read `leader`), a stomp on it pays a bounty, and frogs
// behind it fling farther (st.flingMul). A fall respawns you at your last checkpoint (the caller reads
// `respawnAt`), and stuns last RALLY.stun here (Combat's setStunTime).
//
// State lives on the frog states (st.rlNext, st.rlPts, st.rlLast, st.rlDone, st.rlAt, st.rlBounty, st.massMul,
// st.flingMul) so the bots, the fling maths and the snapshot read it. The host runs the rules; friends get the
// flags from the snapshot ('rl'). The course comes from a seed, so friends build the same loop.
//
// Visuals (fixed objects, no per-frame allocation): 8 hoops, each a glowing ring with a funnel of two smaller
// rings on the side you approach from, a light column and a ground arrow; the player's next hoop is bright and
// pulses; a halo and a star ring over the leader.
// ==============================================================================
import * as THREE from 'three';
import { HAWK_TUNE } from './PondHawk.js';
import { trackPoint, trackAngle } from './LilyPads.js';

export const RALLY = {
  laps: 3,
  perLap: 8,            // hoops a lap; scoring gates are hoops 4 and 8 of each lap (1-based)
  seconds: 240,         // hard stop (round limit)
  inset: 15,            // the track's centre line runs this far inside the shoreline (m)
  lane: 6,              // inside / outside lanes sit this far from the centre line (m)
  hop: 10,              // pad spacing along a lane (m); a full fling is ~16 m
  hoopH: 2.4,           // hoop centre above the water (m)
  hoopR: 3.4,           // fly-through radius (m)
  cpHalf: 10,           // a checkpoint arch spans the whole track: this far either side of its centre (m)
  takeLead: 0.08,       // how far ahead (in hoops, ~4 m) you must be to take the lead, so it doesn't flicker
  landR: 4.6,           // landing inside this far from a hoop's centre counts too (m, on the water plane)
  points: [3, 2, 1],    // scoring gate: 1st, 2nd, 3rd through
  finishBonus: 3,       // the first frog to finish
  countdown: 20,        // s the rest get after the first finisher
  bounty: 2,            // flat points for stomping the leader
  catchUp: 0.04,        // extra fling range per hoop behind the leader...
  catchMax: 0.25,       // ...up to this much
  heavy: 0.1,           // extra mass (pad sink) per hoop the leader is ahead of second place...
  heavyMax: 0.75,       // ...up to this much
  stun: 0.5,            // s of stomp stun in this mode
  hawkCooldown: 0.5,    // the hawk waits this much as long between dives
  bassIdle: 2.2,        // the bass stalks the leader after sitting this much less long (idleT × this)
  finishCoins: 25,      // coins for finishing the course
  gateCoins: 15,        // coins per scoring gate won
};
window.__rally = RALLY;

const CP = 0x58e1ff, GATE = 0xffc93a, NEXT = 0xffffff, GLOW = 0xffd86a;
const TAU = Math.PI * 2;

function rng(seed) { // small deterministic generator (mulberry32)
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class LilyRally {
  /** ctx: { pond, waterLevel } (getters are fine). */
  constructor(scene, ctx) {
    this.ctx = ctx;               // { pond, waterLevel, lilyPads } (getters are fine)
    this.active = false;
    this.clock = 0;
    this.seed = 0;
    this.dir = 1;                  // +1 / -1: which way round the loop goes
    this.hoops = [];               // the 8 distinct hoops: { x, z, nx, nz, score }
    this.total = RALLY.laps * RALLY.perLap;
    this.gates = [];               // per scoring gate: the frog views through it, in order
    this.leader = null;            // view strictly ahead of everyone else, or null
    this.finisher = null;
    this.left = -1;                // countdown after the first finisher (s), or -1
    this.over = false;             // everyone finished, or the countdown ran out: main ends the round
    this.onHoop = null;            // (view, index, isGate)
    this.onGate = null;            // (view, gateNo, place, points)
    this.onFinish = null;          // (view, first)
    this.onLeader = null;          // (view | null, was)
    this.onBounty = null;          // (attacker view, victim view)
    this._views = [];
    this._base = null;
    this._built = '';

    const g = this.group = new THREE.Group();
    g.name = 'LilyRally'; g.visible = false;
    scene.add(g);
    this.matCp = new THREE.MeshBasicMaterial({ color: CP, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    this.matGate = new THREE.MeshBasicMaterial({ color: GATE, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    this.matNext = new THREE.MeshBasicMaterial({ color: NEXT, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    this.matFaint = new THREE.MeshBasicMaterial({ color: CP, transparent: true, opacity: 0.18, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
    this.matBeam = new THREE.MeshBasicMaterial({ color: CP, transparent: true, opacity: 0.12, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
    this.matArrow = new THREE.MeshBasicMaterial({ color: CP, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
    const ringGeo = new THREE.TorusGeometry(1, 0.07, 8, 56);
    const discGeo = new THREE.CircleGeometry(1, 40);
    const archGeo = new THREE.TorusGeometry(1, 0.022, 8, 64, Math.PI);
    const beamGeo = new THREE.CylinderGeometry(0.12, 0.12, 1, 6, 1, true); beamGeo.translate(0, 0.5, 0);
    const s = new THREE.Shape(); s.moveTo(0, 1); s.lineTo(0.7, -0.6); s.lineTo(0, -0.2); s.lineTo(-0.7, -0.6); s.lineTo(0, 1);
    const arrowGeo = new THREE.ShapeGeometry(s);
    this.units = [];
    for (let i = 0; i < RALLY.perLap; i++) {
      const u = new THREE.Group();
      const ring = new THREE.Mesh(ringGeo, this.matCp);
      const f1 = new THREE.Mesh(ringGeo, this.matFaint), f2 = new THREE.Mesh(ringGeo, this.matFaint);
      f1.position.z = -1.6; f1.scale.setScalar(0.82); f2.position.z = -3.2; f2.scale.setScalar(0.64); // behind = the side you approach from
      const disc = new THREE.Mesh(discGeo, this.matFaint);
      const beam = new THREE.Mesh(beamGeo, this.matBeam);
      const arrow = new THREE.Mesh(arrowGeo, this.matArrow);
      arrow.rotation.x = -Math.PI / 2;
      u.add(disc, ring, f1, f2);
      g.add(u);
      const arch = new THREE.Mesh(archGeo, this.matCp); // checkpoints: a wide arch across the track instead of a hoop
      g.add(beam, arrow, arch);
      this.units.push({ u, ring, f1, f2, disc, beam, arrow, arch });
    }
    // Leader: a halo and a spinning star ring over the head.
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: GLOW, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.halo.scale.setScalar(2.6);
    this.star = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.05, 6, 24),
      new THREE.MeshBasicMaterial({ color: GATE, transparent: true, opacity: 0.9, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.star.rotation.x = Math.PI / 2;
    this.crown = new THREE.Group(); this.crown.add(this.halo, this.star); this.crown.visible = false;
    scene.add(this.crown);
  }

  // ------------------------------------------------------------------ course
  /** The track a seed gives: where the start line is and which way round it goes (the pads are laid out from this). */
  static track(seed) {
    const rand = rng(seed);
    const a0 = rand() * TAU, dir = rand() < 0.5 ? 1 : -1;
    return { a0, dir, inset: RALLY.inset, lane: RALLY.lane, hop: RALLY.hop, hoops: RALLY.perLap };
  }

  static newSeed() { return (Math.random() * 1e9) | 0; }

  /** The 8 hoops of a track: evenly round it, facing the way it goes; hoop 8 is the start / lap line. */
  static course(track, pond) {
    const hoops = [];
    for (let k = 1; k <= RALLY.perLap; k++) {
      const a = trackAngle(track, k, RALLY.perLap);
      const p = trackPoint(pond, track, a);
      const q = trackPoint(pond, track, a + track.dir * 0.01), b = trackPoint(pond, track, a - track.dir * 0.01);
      const len = Math.hypot(q.x - b.x, q.z - b.z) || 1;
      hoops.push({ x: p.x, z: p.z, nx: (q.x - b.x) / len, nz: (q.z - b.z) / len, score: k % 4 === 0 });
    }
    return hoops;
  }

  /** Build (or rebuild) the hoops for `seed` (the pads under them come from the same seed's track). */
  setSeed(seed) { this._build(seed); }
  _build(seed) {
    this.seed = seed;
    const t = LilyRally.track(seed);
    this.hoops = LilyRally.course(t, this.ctx.pond); this.dir = t.dir;
    const y = this.ctx.waterLevel + RALLY.hoopH;
    for (let i = 0; i < RALLY.perLap; i++) {
      const h = this.hoops[i], u = this.units[i];
      u.u.position.set(h.x, y, h.z);
      u.u.rotation.set(0, Math.atan2(h.nx, h.nz), 0); // the ring's +Z faces along the travel direction
      const R = h.score ? RALLY.hoopR * 1.25 : RALLY.hoopR * 0.85;
      u.u.scale.setScalar(R);
      u.disc.scale.setScalar(0.98);
      u.beam.position.set(h.x, this.ctx.waterLevel, h.z); u.beam.scale.set(R * 0.8, RALLY.hoopH - R * 0.5, R * 0.8);
      u.arrow.position.set(h.x - h.nx * 4.2, this.ctx.waterLevel + 0.12, h.z - h.nz * 4.2);
      u.arrow.rotation.set(-Math.PI / 2, 0, Math.atan2(h.nx, h.nz) + Math.PI); // points along the travel direction
      u.arrow.scale.setScalar(R * 0.55);
      u.ring.material = h.score ? this.matGate : this.matCp;
      u.arch.position.set(h.x, this.ctx.waterLevel, h.z);
      u.arch.rotation.set(0, Math.atan2(h.nx, h.nz), 0);
      u.arch.scale.set(RALLY.cpHalf, 5.5, RALLY.cpHalf);
      u.u.visible = h.score; u.arch.visible = !h.score;
    }
  }

  /** Hoop i (0 .. total-1): its position and whether it scores. */
  hoop(i) { return this.hoops[i % RALLY.perLap] ?? null; }
  isGate(i) { return i % 4 === 3; }
  gateNo(i) { return Math.floor(i / 4); }
  static lapOf(st) { return Math.min(RALLY.laps, Math.floor((st?.rlNext ?? 0) / RALLY.perLap) + 1); }
  /** How far round the course (in hoops, with the fraction of the way to the next one). */
  static progress(st) { return st?.rlRace ?? st?.rlNext ?? 0; }
  static points(st) { return st?.rlPts ?? 0; }

  // ------------------------------------------------------------------ rules
  /** Round start (host picks the seed; friends rebuild it from the snapshot). */
  start(views, seed = LilyRally.newSeed()) {
    this.stop();
    this.active = true; this.clock = 0; this.over = false; this.finisher = null; this.left = -1; this.leader = null;
    this._views = views;
    this._build(seed);
    this.gates = Array.from({ length: Math.floor(this.total / 4) }, () => []);
    for (const v of views) this._reset(v.state);
    this._base = { cooldown: HAWK_TUNE.cooldown.slice() };
    HAWK_TUNE.cooldown[0] *= RALLY.hawkCooldown; HAWK_TUNE.cooldown[1] *= RALLY.hawkCooldown;
    this.group.visible = true;
  }

  stop() {
    for (const v of this._views) this._reset(v.state);
    if (this._base) { HAWK_TUNE.cooldown[0] = this._base.cooldown[0]; HAWK_TUNE.cooldown[1] = this._base.cooldown[1]; this._base = null; }
    this.active = false; this.leader = null; this._views = []; this.over = false;
    this.group.visible = false; this.crown.visible = false;
  }

  _reset(st) {
    st.rlNext = 0; st.rlPts = 0; st.rlLast = -1; st.rlDone = false; st.rlAt = -1; st.rlBounty = 0; st.rlGates = 0;
    st.rlPx = st.rlPy = st.rlPz = NaN;
    st.rlRace = 0;
    st.massMul = 1; st.flingMul = 1;
  }

  /** Where a frog that fell comes back: its last checkpoint (or the start). */
  respawnAt(st) {
    const h = this.hoop(st.rlLast >= 0 ? st.rlLast : RALLY.perLap - 1); // no checkpoint yet: the start line
    return h ? { x: h.x, z: h.z } : null;
  }

  /** Combat hook: `a` (frog state) stomped `b`. Stomping the leader pays the bounty. */
  onStomp(a, b) {
    if (!this.active || !this.leader || this.leader.state !== b || a === b) return false;
    a.rlPts += RALLY.bounty; a.rlBounty++;
    const av = this._views.find(v => v.state === a);
    if (av) this.onBounty?.(av, this.leader);
    return true;
  }

  /** Per frame (host): hoop passes, the leader, catch-up and weight, the finish countdown. */
  update(dt) {
    if (!this.active) return;
    this.clock += dt;
    for (const v of this._views) {
      const s = v.state;
      if (!s.rlDone && !s.eaten && !s.carried && !s.out) this._check(v, s);
      s.rlPx = s.pos.x; s.rlPy = s.pos.y; s.rlPz = s.pos.z;
    }
    this._rank();
    if (this.left >= 0) { this.left -= dt; if (this.left <= 0) { this.left = 0; this.over = true; } }
    if (!this.over && this._views.length && this._views.every(v => v.state.rlDone)) this.over = true;
  }

  _check(v, s) {
    const i = s.rlNext, h = this.hoop(i);
    if (!h || s.inWater) return;
    const y = this.ctx.waterLevel + RALLY.hoopH;
    let hit = false;
    if (!h.score && !Number.isNaN(s.rlPx) && Math.hypot(s.pos.x - s.rlPx, s.pos.z - s.rlPz) < 8) {
      // Checkpoint: forward across its line anywhere on the track, at any height (a respawn jump doesn't count).
      const d0 = (s.rlPx - h.x) * h.nx + (s.rlPz - h.z) * h.nz, d1 = (s.pos.x - h.x) * h.nx + (s.pos.z - h.z) * h.nz;
      if (d0 < 0 && d1 >= 0 && Math.abs((s.pos.x - h.x) * h.nz - (s.pos.z - h.z) * h.nx) <= RALLY.cpHalf + 0.3) hit = true;
    }
    if (!hit && h.score && s.isAirborne && !Number.isNaN(s.rlPx)) {
      // Scoring gate: forward through the hoop's plane, inside its radius.
      const d0 = (s.rlPx - h.x) * h.nx + (s.rlPz - h.z) * h.nz, d1 = (s.pos.x - h.x) * h.nx + (s.pos.z - h.z) * h.nz;
      if (d0 < 0 && d1 >= 0) {
        const t = d0 / (d0 - d1);
        const cx = s.rlPx + (s.pos.x - s.rlPx) * t, cy = s.rlPy + (s.pos.y - s.rlPy) * t, cz = s.rlPz + (s.pos.z - s.rlPz) * t;
        if (Math.hypot(cx - h.x, cy - y, cz - h.z) <= RALLY.hoopR * 1.25 + 0.3) hit = true;
      }
    }
    if (!hit && !s.isAirborne && Math.hypot(s.pos.x - h.x, s.pos.z - h.z) <= RALLY.landR * (h.score ? 1.15 : 1)) {
      hit = true; // landed inside the ring
    }
    if (hit) this._pass(v, s, i);
  }

  _pass(v, s, i) {
    s.rlNext = i + 1; s.rlLast = i;
    const gate = this.isGate(i);
    this.onHoop?.(v, i, gate);
    if (gate) {
      const g = this.gateNo(i), list = this.gates[g] ?? (this.gates[g] = []);
      const place = list.length; list.push(v);
      const pts = RALLY.points[place] ?? 0;
      s.rlPts += pts; s.rlGates++;
      this.onGate?.(v, g, place, pts);
    }
    if (s.rlNext >= this.total) {
      s.rlDone = true; s.rlAt = this.clock;
      const first = !this.finisher;
      if (first) { this.finisher = v; s.rlPts += RALLY.finishBonus; this.left = RALLY.countdown; }
      this.onFinish?.(v, first);
    }
  }

  /** True if `st` has gone past its next gate or checkpoint without it counting (the HUD says go back). */
  missed(st) {
    const h = st && !st.rlDone ? this.hoop(st.rlNext ?? 0) : null;
    if (!h || st.eaten) return false;
    const dx = st.pos.x - h.x, dz = st.pos.z - h.z, past = dx * h.nx + dz * h.nz;
    return past > 4 && past < 35 && Math.abs(dx * h.nz - dz * h.nx) < 22;
  }

  /** Hoops done plus the fraction of the way to the next (a frog that overshot it is only as far as its last one). */
  _race(s) {
    const i = s.rlNext ?? 0;
    if (s.rlDone) return this.total + 1 - (s.rlAt > 0 ? s.rlAt / 1e4 : 0); // finishers by time
    const h = this.hoop(i), from = this.hoop(i + RALLY.perLap - 1);
    if (!h) return i;
    if (s.eaten || this.missed(s)) return i;
    const seg = Math.hypot(h.x - from.x, h.z - from.z) || 1;
    return i + Math.max(0, Math.min(0.99, 1 - Math.hypot(s.pos.x - h.x, s.pos.z - h.z) / seg));
  }

  /** Race order from track position: the leader, catch-up for the rest, extra weight for the front. */
  _rank() {
    let top = null, topP = -1, second = -1;
    for (const v of this._views) {
      const p = v.state.rlRace = this._race(v.state);
      if (p > topP) { second = topP; topP = p; top = v; } else if (p > second) second = p;
    }
    // The lead is taken by getting clearly ahead of whoever holds it.
    const held = this.leader && !this.leader.state.rlDone ? this.leader : null;
    let lead = top && !top.state.rlDone && top.state.rlNext >= 1 ? top : null;
    if (held && lead !== held && topP - held.state.rlRace <= RALLY.takeLead) lead = held;
    if (lead !== this.leader) { const was = this.leader; this.leader = lead; this.onLeader?.(lead, was); }
    this.front = topP;
    for (const v of this._views) {
      const s = v.state, gap = Math.max(0, topP - s.rlRace);
      s.flingMul = s.rlDone ? 1 : 1 + Math.min(RALLY.catchMax, RALLY.catchUp * gap);
      s.massMul = v === lead ? 1 + Math.min(RALLY.heavyMax, RALLY.heavy * Math.max(0, topP - Math.max(0, second))) : 1;
    }
  }

  /** Metres behind the front of the race (roughly: hoops behind × the spacing). */
  behind(st) {
    const a = this.hoops[0], b = this.hoops[1];
    return a && b ? Math.round(Math.max(0, (this.front ?? 0) - (st.rlRace ?? 0)) * Math.hypot(a.x - b.x, a.z - b.z)) : 0;
  }

  /** Friend's view: apply the host's flags. */
  applyNet(view, f) {
    const s = view.state;
    s.rlNext = f[0] | 0; s.rlPts = f[1] | 0; s.rlLast = (f[2] | 0) - 1; s.rlDone = !!f[3];
  }
  static flags(st) { return [st.rlNext ?? 0, st.rlPts ?? 0, (st.rlLast ?? -1) + 1, st.rlDone ? 1 : 0]; }

  /** Friend's view: leader / catch-up / weight from the flags (same maths as the host's). */
  rankLocal() { if (this.active) this._rank(); }
  /** Friend's view: the host's countdown. */
  applyClock(t, left) { this.clock = t; this.left = left; }

  /**
   * Final order for the results: most points, then the further along the course (finishers by time), then bugs.
   * Winners: everyone tied for the top on points and progress.
   */
  standings(entries) {
    const st = e => e.self ?? e.state;
    const bugs = e => e.bugs ?? 0;
    const key = e => [st(e).rlPts ?? 0, st(e).rlNext ?? 0];
    const list = entries.slice().sort((a, b) => {
      const [pa, ga] = key(a), [pb, gb] = key(b);
      return pb - pa || gb - ga || (st(a).rlDone && st(b).rlDone ? st(a).rlAt - st(b).rlAt : 0) || bugs(b) - bugs(a);
    });
    const top = list[0] ? key(list[0]) : [0, 0];
    const winners = list.filter(e => { const k = key(e); return k[0] === top[0] && k[1] === top[1]; });
    return { standings: list, winners };
  }

  /** Position of frog state `st` among `views` (1-based): who is further round the course. */
  place(st, views = this._views) {
    let n = 1;
    for (const v of views) if (v.state !== st && (v.state.rlRace ?? 0) > (st.rlRace ?? 0)) n++;
    return n;
  }

  // ------------------------------------------------------------------ look
  /** Every frame (host and friends): the hoops (your next one bright) and the leader's halo. */
  draw(dt, time, me) {
    if (!this.active) { this.group.visible = false; this.crown.visible = false; return; }
    this.group.visible = true;
    const next = me && !me.rlDone ? (me.rlNext ?? 0) % RALLY.perLap : -1;
    const pulse = 0.65 + 0.35 * Math.sin(time * 6);
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i], h = this.hoops[i];
      if (!h) continue;
      const isNext = i === next;
      u.ring.material = isNext ? this.matNext : h.score ? this.matGate : this.matCp;
      u.beam.visible = h.score;
      u.arrow.visible = isNext || h.score;
      u.arch.material = isNext ? this.matNext : this.matCp;
      const near = me && Math.hypot(me.pos.x - h.x, me.pos.z - h.z) < 10; // no funnel or disc round the frog standing on a hoop
      u.f1.visible = u.f2.visible = u.disc.visible = isNext && h.score && !near;
      if (isNext) u.u.scale.setScalar((h.score ? RALLY.hoopR * 1.25 : RALLY.hoopR * 0.85) * (1 + 0.06 * pulse));
    }
    this.matNext.opacity = 0.6 + 0.4 * pulse;
    const L = this.leader?.state;
    if (!L || L.eaten || L.carried) { this.crown.visible = false; return; }
    this.crown.visible = true;
    const size = L.fc?.size ?? L.shownSize ?? 1;
    this.crown.position.set(L.pos.x, L.pos.y + 2.2 * size + 0.15 * Math.sin(time * 3), L.pos.z);
    this.crown.scale.setScalar(Math.max(0.85, size));
    this.star.rotation.z = time * 2.4;
    this.halo.material.opacity = 0.5 + 0.3 * Math.sin(time * 5);
  }

  /** The player's next hoop in world space (for the edge arrow), or null. */
  nextPos(st, out = new THREE.Vector3()) {
    const h = st && !st.rlDone ? this.hoop(st.rlNext ?? 0) : null;
    return h ? out.set(h.x, this.ctx.waterLevel + RALLY.hoopH, h.z) : null;
  }

  /** The mini-map: the loop, the hoops (next one lit), a dot per frog (you ringed). */
  drawMap(c2, w, h, views, me) {
    c2.clearRect(0, 0, w, h);
    if (!this.hoops.length) return;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const k of this.hoops) { minX = Math.min(minX, k.x); maxX = Math.max(maxX, k.x); minZ = Math.min(minZ, k.z); maxZ = Math.max(maxZ, k.z); }
    const pad = 14, sc = Math.min((w - 2 * pad) / Math.max(1, maxX - minX), (h - 2 * pad) / Math.max(1, maxZ - minZ));
    const px = (x) => w / 2 + (x - (minX + maxX) / 2) * sc, pz = (z) => h / 2 + (z - (minZ + maxZ) / 2) * sc;
    c2.lineWidth = 2; c2.strokeStyle = 'rgba(255,255,255,0.25)'; c2.beginPath();
    this.hoops.forEach((k, i) => { i ? c2.lineTo(px(k.x), pz(k.z)) : c2.moveTo(px(k.x), pz(k.z)); });
    c2.closePath(); c2.stroke();
    const next = me && !me.rlDone ? (me.rlNext ?? 0) % RALLY.perLap : -1;
    this.hoops.forEach((k, i) => {
      c2.fillStyle = i === next ? '#ffffff' : k.score ? '#ffc93a' : '#58e1ff';
      c2.beginPath(); c2.arc(px(k.x), pz(k.z), i === next ? 5 : k.score ? 4.5 : 3, 0, TAU); c2.fill();
    });
    for (const v of views) {
      const s = v.state;
      if (s.eaten && !s.rlDone) continue;
      c2.fillStyle = v.color ?? '#9f9';
      c2.beginPath(); c2.arc(px(s.pos.x), pz(s.pos.z), 4, 0, TAU); c2.fill();
      if (s === me) { c2.strokeStyle = '#fff'; c2.lineWidth = 2; c2.beginPath(); c2.arc(px(s.pos.x), pz(s.pos.z), 7, 0, TAU); c2.stroke(); }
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
 */
export const RALLY_LINES = {
  'call-rally': 'Lily Rally. Three laps. Fly through the hoops, in order, the right way. Do not cut across the pond.',
  'r-gate': 'First through the gate. Everyone else will be along.',
  'r-lead': 'A frog has taken the lead. The pond has noticed.',
  'r-bounty': 'The leader gets stomped. A bounty collected.',
  'r-finish': 'The first frog home. The countdown begins.',
  'r-lost': 'The lead is gone. Back to the last checkpoint.',
};
