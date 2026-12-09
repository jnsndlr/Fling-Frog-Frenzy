// ==============================================================================
// STASH SMASH — team party mode (docs/DESIGN.md "Stash Smash").
//
// Two teams, Red and Blue. Each has a big nest pad. Bugs in your mouth never digest in this mode, so
// they're all at risk until you land on your own nest and stay put STASH.unload s: the mouth goes
// into the team stash. An enemy frog sitting on your nest steals 1 bug per STASH.stealEvery s from
// your stash into ITS mouth (it still has to get them home). Most banked bugs at the buzzer wins.
//
// State lives on the frog states (st.team, st.unloadT, st.stealT, st.banked, st.stolen), so Combat
// (friendly stomps), the bots and the snapshot just read it. The host runs the rules; friends get
// the stashes and teams from the snapshot ('ss') and only draw the look.
//
// Look: a team tint over the frog's own skin, a bobbing team gem over every head, and for each nest
// a team ring, a banner and a stash counter. Fixed objects only: nothing is allocated per frame.
// ==============================================================================
import * as THREE from 'three';
import { FAIRNESS } from './Fairness.js';

export const STASH = {
  seconds: 240,        // round limit
  unload: 1.5,         // s standing on your own nest to bank the mouthful
  stealEvery: 2,       // s per bug an enemy sitting on your nest takes from your stash
  bugCoins: 10,        // coins per bug you banked
  winCoins: 100,       // winning team's bonus per frog
  loseCoins: 25,       // losing team's bonus per frog
  nestGap: 44,         // m between the two nests
  nestGrow: 1.7,       // a nest is grown up to this much bigger than its pad, if it has the room
  skinMix: 0.5,        // how strongly the team colour is laid over a frog's own look
  colors: ['#e8473f', '#3f86e8'],
  names: ['Red', 'Blue'],
  emoji: ['🔴', '🔵'],
};
window.__stash = STASH;

const _c = new THREE.Color();

/** Team for frog number i of n (the player is 0). Odd counts: the player's team is the smaller one. */
export const teamOfSeat = (i, n) => (i % 2 === 0 && i / 2 < Math.floor(n / 2)) ? 0 : 1;

export class StashSmash {
  constructor(scene, lilyPads) {
    this.lilyPads = lilyPads;
    this.active = false;
    this.nests = [-1, -1];     // pad index of each team's nest
    this.stash = [0, 0];       // banked bugs per team
    this.clock = 0;
    this.onGo = null;          // () once play starts, for the announcement
    this.onBank = null;        // (view, n, team)
    this.onSteal = null;       // (thief view, victim team, stash left)
    this.onNestEmpty = null;   // (team) the stash was just emptied by a raid
    this._views = [];
    this._looks = new Map();   // frog state → [{ m, color }] to put back
    this._digest = FAIRNESS.digestTime;
    this._shown = [-1, -1];
    this.pos = [new THREE.Vector3(), new THREE.Vector3()]; // edge-arrow anchors

    const g = this.group = new THREE.Group();
    g.name = 'StashSmash';
    g.visible = false;
    scene.add(g);
    this.nestFx = [0, 1].map(t => {
      const col = new THREE.Color(STASH.colors[t]);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.09, 8, 48),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.95, depthWrite: false }));
      ring.rotation.x = Math.PI / 2;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 4.2, 8),
        new THREE.MeshStandardMaterial({ color: 0xe8e0d0, roughness: 0.7 }));
      const cloth = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.1, 6, 1),
        new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }));
      cloth.geometry.translate(0.9, 0, 0);
      const counter = makeCounter(STASH.colors[t]);
      g.add(ring, pole, cloth, counter.sprite);
      return { ring, pole, cloth, counter };
    });
    // One gem over each frog's head (a team marker) and one ring for unloading / stealing.
    this.gems = []; this.rings = [];
    const gemGeo = new THREE.OctahedronGeometry(0.28, 0);
    const ringGeo = new THREE.TorusGeometry(1, 0.05, 6, 32);
    for (let i = 0; i < 8; i++) {
      const gem = new THREE.Mesh(gemGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
      gem.visible = false; g.add(gem); this.gems.push(gem);
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }));
      ring.rotation.x = Math.PI / 2; ring.visible = false; g.add(ring); this.rings.push(ring);
    }
  }

  static team(st) { return st?.team ?? -1; }

  /** Round start: teams, nests, no digestion. `views` = [{ state, fc, kinds, massMul }] with the player first. */
  start(views, pickTeams = true) {
    this.stop();
    this.active = true;
    this.clock = 0; this._went = false;
    this._views = views;
    this.stash[0] = this.stash[1] = 0;
    this._shown[0] = this._shown[1] = -1;
    this._digest = FAIRNESS.digestTime;
    FAIRNESS.digestTime = Infinity; // nothing is safe until it's banked
    views.forEach((v, i) => {
      const s = v.state;
      s.banked = 0; s.stolen = 0; s.unloadT = 0; s.stealT = 0; s.raidersHit = 0;
      if (pickTeams) s.team = teamOfSeat(i, views.length);
    });
    if (pickTeams) this._pickNests(views);
    this.group.visible = true;
    this._setNests(this.nests[0], this.nests[1]);
    for (const v of views) this._look(v);
  }

  stop() {
    if (this.active) FAIRNESS.digestTime = this._digest;
    for (const [, rec] of this._looks) for (const r of rec) r.m.color.copy(r.color);
    this._looks.clear();
    for (const t of [0, 1]) this._clearNest(this.nests[t]);
    this.nests[0] = this.nests[1] = -1;
    for (const v of this._views) { v.state.team = -1; }
    this._views = [];
    this.active = false;
    this.group.visible = false;
  }

  // ------------------------------------------------------------------ nests
  _usable(p) { return p && p.underTimer <= 0 && p.ripT <= 0 && !p.swallowed && !p.sinking && p.stone <= 0 && p.shrink > 0.9; }

  /**
   * Two roomy pads about STASH.nestGap apart, centred between the frogs: each team's nest is on the side its
   * own frogs start (the axis runs from the Blue frogs' centre to the Red frogs'). Clearance counts: a nest
   * with space around it can be grown into a big one without touching its neighbours.
   */
  _pickNests(views) {
    const pads = this.lilyPads.pads;
    const cen = [{ x: 0, z: 0, n: 0 }, { x: 0, z: 0, n: 0 }];
    for (const v of views) { const c = cen[v.state.team]; c.x += v.state.pos.x; c.z += v.state.pos.z; c.n++; }
    const mean = (c) => ({ x: c.x / Math.max(1, c.n), z: c.z / Math.max(1, c.n) });
    const c0 = mean(cen[0]), c1 = mean(cen[1]);
    const all = mean({ x: cen[0].x + cen[1].x, z: cen[0].z + cen[1].z, n: cen[0].n + cen[1].n });
    let ax = c0.x - c1.x, az = c0.z - c1.z;
    const al = Math.hypot(ax, az);
    if (al < 10) { ax = 1; az = 0; } else { ax /= al; az /= al; }
    const half = STASH.nestGap / 2;
    const clear = (i) => { // free space around pad i
      let m = Infinity;
      for (let j = 0; j < pads.length; j++) if (j !== i) m = Math.min(m, Math.hypot(pads[i].x - pads[j].x, pads[i].z - pads[j].z) - pads[i].r - pads[j].r);
      return m;
    };
    const pick = (tx, tz, not) => {
      let best = -1, bestS = -Infinity;
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (i === not || !this._usable(p)) continue;
        if (not >= 0 && Math.hypot(p.x - pads[not].x, p.z - pads[not].z) < STASH.nestGap * 0.6) continue;
        const s = -Math.hypot(p.x - tx, p.z - tz) + 2 * Math.min(clear(i), 3) + p.r;
        if (s > bestS) { bestS = s; best = i; }
      }
      return best;
    };
    const n0 = pick(all.x + ax * half, all.z + az * half, -1);
    const n1 = pick(all.x - ax * half, all.z - az * half, n0);
    this.nests[0] = n0; this.nests[1] = n1;
  }

  _setNests(a, b) {
    this.nests[0] = a; this.nests[1] = b;
    const pads = this.lilyPads.pads;
    [a, b].forEach((i, t) => {
      const p = pads[i];
      if (!p) return;
      let free = Infinity; // room to grow without touching a neighbour
      for (let j = 0; j < pads.length; j++) if (j !== i) free = Math.min(free, Math.hypot(p.x - pads[j].x, p.z - pads[j].z) - p.r - pads[j].r);
      p.nest = t + 1;                                  // LilyPads: never burns, never turns to stone
      p.nestCapacity ??= p.capacity;
      p.capacity = 1e6;                                // never overloaded, never sinks
      if (p.nestBaseR == null) {                       // a big pad: up to nestGrow x, within the room it has
        p.nestBaseR = p.baseR;
        const k = Math.max(1, Math.min(STASH.nestGrow, (p.r + Math.max(0, free) * 0.7) / p.r));
        p.baseR *= k; p.r = p.baseR * (this.lilyPads.sizeMul ?? 1);
      }
    });
  }

  _clearNest(i) {
    const p = this.lilyPads.pads[i];
    if (!p || !p.nest) return;
    p.nest = 0;
    if (p.nestCapacity) p.capacity = p.nestCapacity;
    p.nestCapacity = undefined;
    if (p.nestBaseR != null) { p.baseR = p.nestBaseR; p.r = p.baseR * (this.lilyPads.sizeMul ?? 1); p.nestBaseR = undefined; }
  }

  isNest(i) { return i >= 0 && (i === this.nests[0] || i === this.nests[1]); }

  // ------------------------------------------------------------------ rules (host)
  _settled(s, pad) {
    return s.padIndex === pad && !s.isAirborne && !s.inWater && !s.eaten && !s.carried && !s.isPulling && !(s.stunT > 0);
  }

  update(dt, views) {
    if (!this.active) return;
    if (!this._went) { this._went = true; this.onGo?.(); }
    this.clock += dt;
    for (const v of views) {
      const s = v.state, t = s.team;
      if (t == null || t < 0) continue;
      const home = this.nests[t], away = this.nests[1 - t];
      const mouth = v.fc?.mouth?.length ?? 0;
      // Unload on your own nest.
      if (this._settled(s, home) && mouth > 0) {
        s.unloadT += dt;
        if (s.unloadT >= STASH.unload) { s.unloadT = 0; this._bank(v, mouth); }
      } else s.unloadT = 0;
      // Raid the enemy nest: 1 bug per stealEvery s while you sit on it.
      if (this._settled(s, away) && this.stash[1 - t] > 0) {
        s.stealT += dt;
        while (s.stealT >= STASH.stealEvery && this.stash[1 - t] > 0) { s.stealT -= STASH.stealEvery; this._steal(v, 1 - t); }
      } else s.stealT = 0;
    }
  }

  _bank(v, n) {
    const fc = v.fc, s = v.state;
    fc.bugsEaten = Math.max(0, fc.bugsEaten - n);
    fc.mouth.length = Math.max(0, fc.mouth.length - n);
    fc.setMass(fc.bugsEaten > 0 ? fc.mass - n * fc.bugMass * (v.massMul ?? 1) : fc.baseMass);
    v.kinds?.splice(Math.max(0, v.kinds.length - n));
    this.stash[s.team] += n;
    s.banked += n;
    this.onBank?.(v, n, s.team);
  }

  _steal(v, victimTeam) {
    const fc = v.fc, s = v.state;
    this.stash[victimTeam]--;
    fc.eatBug(fc.bugMass * (v.massMul ?? 1)); // into its mouth (never digests): it has to get these home
    v.kinds?.push('fly');
    s.stolen++;
    this.onSteal?.(v, victimTeam, this.stash[victimTeam]);
    if (this.stash[victimTeam] === 0) this.onNestEmpty?.(victimTeam);
  }

  /** Bugs in the mouths of team `t` (carried, not yet banked). */
  carried(t, views = this._views) {
    let n = 0;
    for (const v of views) if (v.state.team === t) n += v.fc?.mouth?.length ?? 0;
    return n;
  }

  members(t, views = this._views) { return views.filter(v => v.state.team === t); }

  /**
   * Final order for the results: the team with the most banked bugs wins (a tie goes to the team carrying
   * more, then they share). Frogs of the winning team first, by what they banked. `entries` = scoreboard rows
   * ({ self | state, bugs }). Returns { standings, winners, winTeam } (winTeam -1 = shared).
   */
  standings(entries) {
    const st = e => e.self ?? e.state;
    const carried = [0, 1].map(t => entries.filter(e => st(e).team === t).reduce((a, e) => a + (e.bugs ?? 0), 0));
    let winTeam = -1;
    if (this.stash[0] !== this.stash[1]) winTeam = this.stash[0] > this.stash[1] ? 0 : 1;
    else if (carried[0] !== carried[1]) winTeam = carried[0] > carried[1] ? 0 : 1;
    const byBank = (a, b) => (st(b).banked ?? 0) - (st(a).banked ?? 0) || (b.bugs ?? 0) - (a.bugs ?? 0);
    const win = entries.filter(e => winTeam < 0 || st(e).team === winTeam).sort(byBank);
    const lose = entries.filter(e => winTeam >= 0 && st(e).team !== winTeam).sort(byBank);
    return { standings: [...win, ...lose], winners: win, winTeam };
  }

  // ------------------------------------------------------------------ friends
  /** Host → friends: [stash0, stash1, nest0, nest1, ...team of every frog]. */
  snapshot(states) { return [this.stash[0], this.stash[1], this.nests[0], this.nests[1], ...states.map(s => s.team ?? -1)]; }

  applyNet(views, a, hostIndex = (i) => i) {
    if (!this.active) { this.active = true; this.group.visible = true; this._views = views; this._digest = FAIRNESS.digestTime; FAIRNESS.digestTime = Infinity; }
    this.stash[0] = a[0]; this.stash[1] = a[1];
    if (a[2] !== this.nests[0] || a[3] !== this.nests[1]) {
      this._clearNest(this.nests[0]); this._clearNest(this.nests[1]);
      this._setNests(a[2], a[3]);
    }
    views.forEach((v, li) => {
      const t = a[4 + hostIndex(li)] ?? -1;
      if (t !== v.state.team) { v.state.team = t; this._unlook(v); if (t >= 0) this._look(v); }
    });
  }

  // ------------------------------------------------------------------ look
  _look(v) {
    const st = v.state, t = st.team;
    if (this._looks.has(st) || t < 0) return;
    const root = v.fc?.root;
    if (!root) return;
    const rec = [], seen = new Set();
    _c.set(STASH.colors[t]);
    root.traverse(o => {
      if (!o.isMesh) return;
      for (const m of [].concat(o.material)) {
        if (!m || seen.has(m) || !m.color) continue;
        seen.add(m);
        if (m.name === 'Mat_Frog_Skin' || m.name === 'Mat_Frog_Eyelid') { rec.push({ m, color: m.color.clone() }); m.color.lerp(_c, STASH.skinMix); }
      }
    });
    this._looks.set(st, rec);
  }

  _unlook(v) {
    const rec = this._looks.get(v.state);
    if (rec) { for (const r of rec) r.m.color.copy(r.color); this._looks.delete(v.state); }
  }

  /** Every frame (host and friends): nests, banners, counters, team gems and the unload/steal rings. */
  draw(dt, time) {
    if (!this.active) return;
    const pads = this.lilyPads.pads;
    for (const t of [0, 1]) {
      const p = pads[this.nests[t]], fx = this.nestFx[t];
      const vis = !!p;
      fx.ring.visible = fx.pole.visible = fx.cloth.visible = fx.counter.sprite.visible = vis;
      if (!vis) continue;
      const y = this.lilyPads.surfaceY(this.nests[t]);
      const r = p.r * (p.shrink ?? 1);
      fx.ring.position.set(p.x, y + 0.06, p.z);
      fx.ring.scale.setScalar(r * 0.97);
      fx.ring.material.opacity = 0.65 + 0.3 * Math.sin(time * 3 + t);
      fx.pole.position.set(p.x - r * 0.45, y + 2.1, p.z);
      fx.cloth.position.set(p.x - r * 0.45, y + 3.6, p.z);
      fx.cloth.rotation.y = Math.sin(time * 2 + t) * 0.35 - 0.4;
      fx.counter.sprite.position.set(p.x, y + 5.4, p.z);
      if (this._shown[t] !== this.stash[t]) { this._shown[t] = this.stash[t]; fx.counter.set(this.stash[t]); }
      this.pos[t].set(p.x, y + 3, p.z);
    }
    // Gems and rings.
    const views = this._views;
    for (let i = 0; i < this.gems.length; i++) {
      const v = views[i], gem = this.gems[i], ring = this.rings[i];
      const s = v?.state;
      if (!s || s.team < 0 || s.eaten) { gem.visible = ring.visible = false; continue; }
      const size = v.fc?.size ?? s.shownSize ?? 1;
      gem.visible = true;
      gem.material.color.set(STASH.colors[s.team]);
      gem.position.set(s.pos.x, s.pos.y + 2.2 * size + 0.12 * Math.sin(time * 3 + i), s.pos.z);
      gem.rotation.y = time * 2;
      const busy = s.unloadT > 0 ? s.unloadT / STASH.unload : s.stealT > 0 ? Math.min(1, s.stealT / STASH.stealEvery) : 0;
      ring.visible = busy > 0;
      if (busy > 0) {
        ring.position.set(s.pos.x, s.pos.y + 0.1, s.pos.z);
        ring.scale.setScalar((0.5 + 0.9 * busy) * size);
        ring.material.color.set(s.unloadT > 0 ? '#ffffff' : STASH.colors[s.team]);
      }
    }
  }
}

/** A stash counter: a sprite showing a team-coloured number. */
function makeCounter(color) {
  const cv = document.createElement('canvas');
  cv.width = 192; cv.height = 96;
  const ctx = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
  sprite.scale.set(3.2, 1.6, 1);
  sprite.renderOrder = 20;
  const set = (n) => {
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = 'rgba(20,20,20,0.7)';
    ctx.beginPath(); ctx.roundRect(8, 8, 176, 80, 28); ctx.fill();
    ctx.lineWidth = 6; ctx.strokeStyle = color; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = '700 52px Fredoka, system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`🪰 ${n}`, 96, 50);
    tex.needsUpdate = true;
  };
  set(0);
  return { sprite, set };
}

/**
 * Narrator lines for the mode (text; recordings go in public/voice/doc3-<key>-1.mp3 and the keys into
 * voiceLines.js LINES). Until they're recorded Voices ignores them, so the mode is silent but works.
 * Same text as tools/doc-v3-lines.tsv.
 */
export const STASH_LINES = {
  'call-stash': 'Stash Smash. Two teams, two nests, and a great many bugs that will not be staying where they are put.',
  's-bank': 'Bugs safely banked. A responsible frog.',
  's-raid': 'A raider on the nest. Somebody is being robbed, one bug at a time.',
  's-empty': 'The stash is bare. Not a crumb left.',
};
