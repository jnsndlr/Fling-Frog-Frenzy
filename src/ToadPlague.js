// ==============================================================================
// TOAD PLAGUE — party mode (docs/DESIGN.md "Toad Plague").
//
// One random frog starts as a toad. A toad landing on a green frog stomps it as usual (stun, bugs
// coughed up); when the stun ends the victim is a toad too (a puffed green bounces the toad off
// instead, Combat's normal puff rule). Toads fling TOAD.flingMul farther, can't puff, and don't hurt
// each other. The round ends when one green frog is left, or at the buzzer. No cure.
//
// State lives on the frog states (st.toad, st.flingMul, st.infections, st.infectedAt, st.infectPend),
// so Combat, the bots, the fling maths and the snapshot all just read it. The host runs the rules;
// friends get the toad flags from the snapshot ('tp') and only draw the look.
//
// Look: skin and eyelids repainted corpse grey (whatever skin the frog wears, its pattern showing as
// light and dark) and glowing yellow eyes. The hat stays. The repaint is a shader switch built into
// every frog's skin at load (ToadPlague.paint), so turning toad never recompiles anything.
// Over every toad's head floats the mark (toad-mark.glb, a mushroom
// zombie-toad head) turned to the camera, so you can pick the toads out across the pond.
// ==============================================================================

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const TOAD = {
  seconds: 180,        // round limit
  flingMul: 1.25,      // toads fling this much farther
  skin: '#a9a6bd',     // the corpse grey...
  skinMix: 0.92,       // ...and how much of the frog's own colour it replaces
  eye: '#ffd21f',      // glowing eyes
  eyeGlow: 0.9,
  infectionCoins: 25,  // coins per infection you made
  markScale: 0.28,     // the floating head's size (x the frog's size)...
  markHeight: 1.5,     // ...and how high it rides over the frog (low enough to see over your own)
  markFar: 10,         // beyond this far from the camera the head grows, to stay readable...
  markMaxGrow: 4,      // ...up to this many times
  markGlow: 0.35,      // self-light, so it still reads at night and in mist
};
window.__toad = TOAD;

// One colour shared by every frog; each frog's skin gets its own strength (uToadK).
const toadColor = { value: new THREE.Color(TOAD.skin) };
const TOAD_DECL = 'uniform vec3 uToadColor;\nuniform float uToadK;';
// The skin's brightness picks the shade of grey; sqrt keeps dark patterns visible.
const TOAD_GLSL = 'diffuseColor.rgb = mix(diffuseColor.rgb, uToadColor * (0.2 + 1.5 * sqrt(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)))), uToadK);';
// Night and lava skies self-light a frog by its own texture: grey that too, or the old colour shines through.
const TOAD_GLOW_GLSL = 'totalEmissiveRadiance = mix(totalEmissiveRadiance, uToadColor * dot(totalEmissiveRadiance, vec3(0.299, 0.587, 0.114)) * 2.0, uToadK);';

const _up = new THREE.Vector3();

// The mark's model, loaded once and shared by every toad's copy.
let markProto = null;
new GLTFLoader().loadAsync('./toad-mark.glb').then(g => {
  markProto = g.scene;
  markProto.traverse(o => {
    if (!o.isMesh) return;
    o.material.metalness = 0;
    o.material.emissive.set('#ffffff'); o.material.emissiveMap = o.material.map;
    o.material.emissiveIntensity = TOAD.markGlow;
  });
}).catch(err => console.warn('toad-mark.glb failed to load', err));

export class ToadPlague {
  constructor(scene) {
    this.scene = scene;
    this._marks = new Map();   // frog state → { mark, view }
    this.active = false;
    this.clock = 0;            // s of play since the round started
    this.zero = null;          // patient zero's view
    this.onInfect = null;      // (victim view, by state | null, patientZero) — host and friends both
    this.onGo = null;          // (patient zero's view) once play starts, for the announcement
    this._went = false;
    this._looks = new Map();   // frog state → [{ m, emissive }] eyes to put back
    this._views = [];
  }

  static isToad(st) { return !!st?.toad; }

  /** At load, after FrogBurn.attach (it gives each frog its own materials): build the toad repaint in. */
  static paint(st, root) {
    const u = { uToadColor: toadColor, uToadK: { value: 0 } };
    const done = new Set(); // the eyelid meshes share one material: patch it once
    root.traverse(o => {
      if (!o.isMesh) return;
      for (const m of [].concat(o.material)) {
        if (done.has(m) || (m.name !== 'Mat_Frog_Skin' && m.name !== 'Mat_Frog_Eyelid')) continue;
        done.add(m);
        const prev = m.onBeforeCompile, key = m.customProgramCacheKey?.bind(m);
        m.onBeforeCompile = (sh, r) => {
          prev?.call(m, sh, r);
          Object.assign(sh.uniforms, u);
          sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', `#include <common>\n${TOAD_DECL}`)
            .replace('#include <color_fragment>', `#include <color_fragment>\n${TOAD_GLSL}`)
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${TOAD_GLOW_GLSL}`);
        };
        m.customProgramCacheKey = () => (key ? key() : '') + '|toad';
        m.needsUpdate = true;
      }
    });
    st.toadU = u;
  }

  /** Round start: everyone green, then a random frog is patient zero. */
  start(views, pickZero = true, rand = Math.random) {
    this.stop();
    this.active = true;
    this.clock = 0; this._went = false;
    this._views = views;
    for (const v of views) this._reset(v.state);
    if (!pickZero) return; // a friend's game: the host picks, and sends it
    this.zero = views[Math.floor(rand() * views.length)] ?? null;
    if (this.zero) this.infect(this.zero, null, true);
  }

  /** Back to a plain pond: every frog green, every look restored. */
  stop() {
    for (const v of this._views) { this._reset(v.state); if (v.state.toadU) v.state.toadU.uToadK.value = 0; }
    for (const [, rec] of this._looks) this._restore(rec);
    this._looks.clear();
    for (const [, r] of this._marks) this.scene.remove(r.mark);
    this._marks.clear();
    this.active = false; this.zero = null; this._views = [];
  }

  _reset(st) {
    st.toad = false; st.flingMul = 1; st.infectPend = false; st.infectBy = null;
    st.infections = 0; st.infectedAt = -1;
  }

  /** A toad's stomp landed on a green: it turns when the stun ends. (Combat's onStomp hook.) */
  mark(victim, by) {
    if (!this.active || !by?.toad || victim.toad || victim.infectPend) return;
    victim.infectPend = true; victim.infectBy = by;
  }

  infect(view, by, zero = false) {
    const st = view.state;
    if (st.toad) return;
    st.toad = true; st.flingMul = TOAD.flingMul; st.infectPend = false; st.infectBy = null;
    st.infectedAt = this.clock;
    if (by) by.infections = (by.infections ?? 0) + 1;
    this._look(view, true);
    this.onInfect?.(view, by, zero);
  }

  /** Per frame (host, after Combat.update): turn the stunned when their stun is over. */
  update(dt, views) {
    if (!this.active) return;
    if (!this._went) { this._went = true; if (this.zero) this.onGo?.(this.zero); }
    this.clock += dt;
    for (const v of views) {
      const s = v.state;
      if (s.infectPend && !(s.stunT > 0)) this.infect(v, s.infectBy);
    }
  }

  /** Every frame (host and friends): float the mark over each toad, facing the camera. */
  draw(time, camera) {
    if (!this.active || !markProto) return;
    // "Over its head" means toward the top of the screen: straight up would cover the toad when the camera looks down.
    _up.setFromMatrixColumn(camera.matrixWorld, 1);
    for (const v of this._views) {
      const st = v.state;
      let r = this._marks.get(st);
      if (!st.toad) { if (r) r.mark.visible = false; continue; }
      if (!r) {
        r = { mark: markProto.clone() };
        this.scene.add(r.mark);
        this._marks.set(st, r);
      }
      r.mark.visible = !st.eaten && v.fc?.root?.visible !== false;
      if (!r.mark.visible) continue;
      const size = v.fc?.size ?? st.shownSize ?? 1;
      const grow = THREE.MathUtils.clamp(camera.position.distanceTo(st.pos) / TOAD.markFar, 1, TOAD.markMaxGrow);
      const scale = TOAD.markScale * Math.max(0.8, size) * grow;
      // Grown marks lift by their extra half-height, so they never sink into the frog.
      const y = TOAD.markHeight * size + 0.76 * (scale - TOAD.markScale) + 0.08 * Math.sin(time * 3 + st.infectedAt);
      const body = 0.5 * size; // the frog's middle
      r.mark.position.copy(st.pos).addScaledVector(_up, y - body).y += body;
      r.mark.lookAt(camera.position);
      r.mark.scale.setScalar(scale);
    }
  }

  greens(views) { let n = 0; for (const v of views) if (!v.state.toad) n++; return n; }
  toads(views) { return views.length - this.greens(views); }

  /**
   * Friends' view: apply the host's toad flags ([bit 0 toad, rest = infections]) to a frog.
   * Same look and fling range as on the host; no rules run here.
   */
  applyNet(view, flags) {
    const st = view.state, toad = (flags & 1) === 1;
    st.infections = flags >> 1;
    if (toad && !st.toad) { st.toad = true; st.flingMul = TOAD.flingMul; this._look(view, true); this.onInfect?.(view, null, false); }
    else if (!toad && st.toad) { st.toad = false; st.flingMul = 1; this._look(view, false); }
  }
  static flags(st) { return (st.toad ? 1 : 0) | ((st.infections ?? 0) << 1); }

  /**
   * Final order for the results: greens first (the winners; all of them share if time ran out), then
   * toads by who held out longest. If nobody is green, the last frogs infected win, and patient zero
   * shares it (the plague took the whole pond). Returns { standings, winners }; ties on bugs.
   */
  standings(entries) {
    const st = e => e.self ?? e.state;
    const bugs = e => e.bugs ?? 0;
    const greens = entries.filter(e => !st(e).toad).sort((a, b) => bugs(b) - bugs(a));
    const toads = entries.filter(e => st(e).toad).sort((a, b) => st(b).infectedAt - st(a).infectedAt || bugs(b) - bugs(a));
    let winners;
    if (greens.length) winners = greens;
    else {
      const last = toads[0] ? st(toads[0]).infectedAt : 0;
      winners = toads.filter(e => st(e).infectedAt === last || st(e).infectedAt === 0);
    }
    return { standings: [...greens, ...toads], winners };
  }

  // ------------------------------------------------------------------ look
  _look(view, on) {
    const st = view.state;
    if (st.toadU) st.toadU.uToadK.value = on ? TOAD.skinMix : 0;
    if (!on) { const rec = this._looks.get(st); if (rec) { this._restore(rec); this._looks.delete(st); } return; }
    if (this._looks.has(st)) return;
    const root = view.fc?.root;
    if (!root) return;
    toadColor.value.set(TOAD.skin); // picks up a live edit of window.__toad
    const rec = [], seen = new Set();
    root.traverse(o => {
      if (!o.isMesh) return;
      for (const m of [].concat(o.material)) {
        if (!m || seen.has(m) || m.name !== 'Mat_Frog_Eye' || !m.emissive) continue;
        seen.add(m);
        rec.push({ m, emissive: m.emissive.clone() });
        m.emissive.set(TOAD.eye).multiplyScalar(TOAD.eyeGlow);
      }
    });
    this._looks.set(st, rec);
  }

  _restore(rec) {
    for (const r of rec) r.m.emissive.copy(r.emissive);
  }
}

/**
 * Narrator lines for the mode (text; recordings go in public/voice/doc3-<key>-1.mp3 and the keys into
 * voiceLines.js LINES). Until they're recorded Voices ignores them, so the mode is silent but works.
 * Same text as tools/doc-v3-lines.tsv.
 */
export const TOAD_LINES = {
  'call-toad': 'Toad Plague. One frog has a touch of something. By the end, rather a lot of them will.',
  't-zero': 'Patient zero. Notice how the others keep their distance.',
  't-infect': 'Another frog turns. Warts, mostly.',
  't-turned': 'Our frog has caught it. Warts and all.',
  't-last': 'One green frog remains. A remarkable constitution.',
};
