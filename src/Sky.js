import * as THREE from 'three';
import { skyLook } from './themes.js';

// ==============================================================================
// SKY — the Sky modifiers' look and weather (docs/DESIGN.md "Replayability stack rank" #5).
// The rules live in Modifiers.js as knobs (twists.k.sky, wind, storm, fogView...); this file
// draws them:
//   - SKY_LOOKS: a partial pond theme laid over the current one (themes.js skyLook), so Night
//     over the lava round is still Night, and turning the sky off is just re-applying the theme.
//   - glow: bug bodies and frog eyes self-light on dark skies so they can still be found.
//   - wind: a crosswind that drifts every frog in flight (player, bots, friends alike) plus a
//     HUD windsock. It's a pure function of the round clock, so friends feel the same gusts.
//     The fling preview ignores it on purpose: reading the wind is the skill. Bots lead into it.
// ==============================================================================

/** Theme keys each Sky look replaces (`keys`) or scales (`mul`). Clear Skies = none. */
export const SKY_LOOKS = {
  night: {
    keys: {
      skyTop: '#050918', skyHorizon: '#18233c', skyGlow: '#a9bcff',
      fogNear: 40, fogFar: 230, exposure: 1.15,
      sunColor: '#9cb4ee', sunIntensity: 1.2, sunElevation: 42,
      hemiSky: '#4a5e92', hemiGround: '#10141e', hemiIntensity: 0.75,
      rimColor: '#86a2ff', rimIntensity: 1.0, underColor: '#2e4a78', underIntensity: 0.4,
      waterShallow: '#5a86ae', waterDeep: '#1e3c62', waterReflect: '#7090c4', waterFoam: '#8ea4d0',
      causticGain: 0.3, glintGain: 0.03, capGain: 0.08,
      moteColor: '#d8ff6a', moteGlow: 2.6, moteSize: 0.24, moteRise: 0.1, // fireflies
      frogGlow: 0.14,
    },
    glow: { bugs: 0.9, eyes: 1.4 },
  },
  bloodMoon: {
    keys: {
      skyTop: '#16030a', skyHorizon: '#561220', skyGlow: '#ff3a2a',
      fogNear: 40, fogFar: 220, exposure: 1.05,
      sunColor: '#ff6a58', sunIntensity: 1.3, sunElevation: 36,
      hemiSky: '#6a2232', hemiGround: '#120407', hemiIntensity: 0.6,
      rimColor: '#ff4a3a', rimIntensity: 1.2, underColor: '#80142a', underIntensity: 0.45,
      waterShallow: '#9a4250', waterDeep: '#40121e', waterReflect: '#b04858', waterFoam: '#c07070',
      causticGain: 0.25, glintGain: 0.03, capGain: 0.08,
      moteColor: '#ff5a44', moteGlow: 2.0, moteSize: 0.2,
      frogGlow: 0.16,
    },
    glow: { bugs: 0.7, eyes: 1.6, eyeColor: '#ff6040' },
  },
  goldenHour: {
    keys: {
      skyTop: '#3e62a6', skyHorizon: '#ffc58c', skyGlow: '#ffcf7a',
      exposure: 1.25,
      sunColor: '#ffc47e', sunIntensity: 3.0, sunElevation: 34, sunAzimuth: 30,
      hemiSky: '#ffdcb4', hemiGround: '#5a4424', hemiIntensity: 1.0,
      rimColor: '#ff9a4e', rimIntensity: 1.5,
      waterReflect: '#ffe0b0', waterShallow: '#c4f0e8', glintGain: 0.15,
      moteColor: '#ffe28a', moteGlow: 1.4,
    },
  },
  storm: {
    keys: {
      skyTop: '#2a3036', skyHorizon: '#5a646a', skyGlow: '#8a949a',
      fogNear: 45, fogFar: 170, exposure: 1.18,
      sunColor: '#b8c4cc', sunIntensity: 1.3, sunElevation: 55,
      hemiSky: '#8a98a4', hemiGround: '#1e2420', hemiIntensity: 0.9,
      rimColor: '#9cb0c0', rimIntensity: 0.7, underColor: '#3a5058', underIntensity: 0.35,
      waterShallow: '#82a6ac', waterDeep: '#2c505a', waterReflect: '#8a9aa2', waterFoam: '#d8e2e6',
      glintGain: 0.04, causticGain: 0.15, capGain: 0.45, capCover: 0.7, waveSpeed: 1.8,
      windBreeze: 0.6, windGust: 1.2, reedSway: 1.3, moteSize: 0,
    },
  },
  wind: {
    keys: { windBreeze: 0.75, windGust: 1.4, reedSway: 1.35 }, // reeds lean and thrash
  },
  fog: {
    keys: {
      skyTop: '#9eaaa8', skyHorizon: '#b4c0bc', skyGlow: '#d6dcd6',
      fogNear: 28, fogFar: 64, exposure: 1.08, // from the camera, which sits ~35 m from the frog
      sunColor: '#e8ece4', sunIntensity: 1.1,
      hemiSky: '#d6e2e0', hemiGround: '#4a5448', hemiIntensity: 1.25,
      glintGain: 0.05, causticGain: 0.3,
    },
  },
};
// Electric Storm: the Thunderstorm's look, but darker and violet.
SKY_LOOKS.electricStorm = { ...SKY_LOOKS.storm, keys: { ...SKY_LOOKS.storm.keys, skyTop: '#16102c', skyHorizon: '#3f3262', skyGlow: '#9c88ff', exposure: 1.08 } };

// Combo skies (Modifiers.js): one part's look with the others' motion and fog distances laid over it.
// Merging two whole looks would just let the later one's colours win, so each is picked by hand.
const FOG = { fogNear: 28, fogFar: 64 };
const GUST_LEAD = 1.5; // s of warning the reeds and air streaks give before a gust
const GALE = { windBreeze: 0.75, windGust: 1.4, reedSway: 1.35 };
const ROUGH = { // a storm's water and reeds, without its grey daylight
  glintGain: 0.04, causticGain: 0.15, capGain: 0.45, capCover: 0.7, waveSpeed: 1.8,
  windBreeze: 0.6, windGust: 1.2, reedSway: 1.3, moteSize: 0,
};
const combo = (base, ...over) => ({ ...SKY_LOOKS[base], keys: Object.assign({}, SKY_LOOKS[base].keys, ...over) });
Object.assign(SKY_LOOKS, {
  foggyNight: combo('night', FOG, { skyTop: '#121a2c', skyHorizon: '#2c3850' }), // fog takes the horizon colour
  nightStorm: combo('night', ROUGH, { fogNear: 40, fogFar: 170 }),
  downpour: combo('storm', { fogNear: 28, fogFar: 68, skyTop: '#59636a', skyHorizon: '#78848a' }),
  squall: combo('storm', GALE, { windGust: 1.7, reedSway: 1.5 }),
  howlingNight: combo('night', GALE),
  ghostWind: combo('fog', GALE),
  mistyMorning: combo('goldenHour', FOG, { skyTop: '#a8aec0', skyHorizon: '#e8c8a8' }),
  harvestBreeze: combo('goldenHour', GALE),
  bloodStorm: combo('bloodMoon', ROUGH, { fogNear: 40, fogFar: 170 }),
  wildfire: combo('electricStorm', GALE),
});
SKY_LOOKS.deadOfNight = combo('foggyNight', ROUGH);

const _c = new THREE.Color();
const _fwd = new THREE.Vector3();

/** Draws the active Sky modifier. `ctx` = { scene, camera, knobs: () => twists.k, reapplyTheme() }. */
export class Sky {
  constructor(ctx) {
    this.ctx = ctx;
    this.id = 'clear';
    /** Crosswind drift right now (m/s, world x/z). Frogs in flight add it to their position. */
    this.windV = { x: 0, z: 0 };
    /** The wind GUST_LEAD s from now, so reeds and air streaks stir before a gust pushes. */
    this.windLead = { x: 0, z: 0 };
    this.gust = 0; // 0..1 how hard it's gusting (HUD)
    this._sock = null;
    this.lavaGlow = 0;
  }

  /** Bugs self-light as the pond turns to lava (`k` 0..1), in steps so the scene isn't walked every frame. */
  setLava(k) {
    const glow = Math.round(k * 10) / 10 * 0.9;
    if (glow === this.lavaGlow) return;
    this.lavaGlow = glow;
    this.refreshGlow();
  }

  /**
   * The wind at round time `t` (s) of round `round`: a steady direction per round that wanders
   * a little, and a strength that swells into gusts. Deterministic, so every player agrees.
   */
  windAt(t, round, out) {
    const mean = this.ctx.knobs().wind;
    if (!mean) { out.x = out.z = 0; return 0; }
    const ang = 1 + round * 2.39996 + 0.35 * Math.sin(t * 0.07 + round) + 0.12 * Math.sin(t * 0.31);
    const swell = Math.max(0, Math.sin(t * 0.42 + round * 1.7) + 0.6 * Math.sin(t * 1.13 + 0.8) - 0.15) / 1.45; // 0..~1
    const v = mean * (0.55 + 0.9 * swell);
    out.x = Math.sin(ang) * v; out.z = Math.cos(ang) * v;
    return swell;
  }

  /** Per frame: the wind for this moment of the round, and the HUD windsock. */
  update(dt, roundTime, round, show) {
    this.gust = this.windAt(roundTime, round, this.windV);
    this.windAt(roundTime + GUST_LEAD, round, this.windLead);
    this._drawSock(show && this.ctx.knobs().wind > 0);
  }

  _drawSock(on) {
    if (!on) { if (this._sock && !this._sock.hidden) this._sock.hidden = true; return; }
    if (!this._sock) {
      const el = this._sock = document.createElement('div');
      el.className = 'windsock';
      el.innerHTML = '<div class="ws-arrow">➤</div><div class="ws-txt"></div>';
      el.style.cssText = 'position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:6;display:flex;align-items:center;gap:6px;'
        + 'padding:4px 10px;border-radius:14px;background:rgba(12,22,16,0.62);color:#eef6e4;font:700 14px/1 Fredoka,system-ui,sans-serif;pointer-events:none';
      this._arrow = el.firstChild; this._txt = el.lastChild;
      this._arrow.style.cssText = 'display:inline-block;font-size:18px;color:#b7f24b;transition:transform 0.2s linear';
      document.body.appendChild(el);
      this._shownV = -1;
    }
    this._sock.hidden = false;
    // Screen direction: camera forward is screen-up, its right is screen-right.
    this.ctx.camera.getWorldDirection(_fwd);
    const fl = Math.hypot(_fwd.x, _fwd.z) || 1, fx = _fwd.x / fl, fz = _fwd.z / fl;
    const { x, z } = this.windV;
    const sx = x * -fz + z * fx, sy = x * fx + z * fz; // dot with right (-fz, fx) and forward (fx, fz)
    const deg = Math.atan2(sx, sy) * 180 / Math.PI - 90; // ➤ points right at 0°
    this._arrow.style.transform = `rotate(${deg.toFixed(1)}deg) scale(${(0.9 + 0.5 * this.gust).toFixed(2)})`;
    const v = Math.round(Math.hypot(x, z));
    if (v !== this._shownV) { this._shownV = v; this._txt.textContent = `Wind ${v} m/s`; }
  }

  /** Switch to Sky `id` ('clear' = none). Cheap; call whenever the twist set changes. */
  set(id) {
    const look = SKY_LOOKS[id] ?? null;
    if (id === this.id && look) return;
    this.id = id;
    skyLook.keys = look?.keys ?? null;
    skyLook.mul = look?.mul ?? null;
    this.ctx.reapplyTheme();
    this.refreshGlow();
  }

  /**
   * Bug bodies and frog eyes self-light by their own texture on dark skies. Walks the scene only
   * when the glow changes (and after new frogs or bugs load: call it again then).
   */
  refreshGlow() {
    const g = SKY_LOOKS[this.id]?.glow;
    const bugs = Math.max(g?.bugs ?? 0, this.lavaGlow), eyes = g?.eyes ?? 0, eyeCol = g?.eyeColor ?? '#fff2b0';
    this.ctx.scene.traverse(o => {
      if (!o.isMesh) return;
      for (const m of [].concat(o.material)) {
        if (!m?.emissive) continue;
        if (m.name === 'Mat_Frog_Eye') {
          m.emissive.set(eyeCol).multiplyScalar(eyes * 0.55);
        } else if (o.userData.bug || m.userData.bug) {
          m.userData.bug = true;
          if (m.map && m.emissiveMap !== m.map) { m.emissiveMap = m.map; m.needsUpdate = true; }
          m.emissive.copy(_c.copy(m.color)).multiplyScalar(bugs);
        }
      }
    });
  }
}
