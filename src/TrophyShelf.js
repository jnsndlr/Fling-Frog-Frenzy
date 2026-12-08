// ==============================================================================
// TROPHY SHELF — the achievements screen (main menu → Trophies) and the in-play unlock toast.
//
// Trophies are placeholders for now: a simple three.js trophy per achievement (a cup, star,
// ball, obelisk or plate on a wooden plinth, in the achievement's colour), rendered once to
// little images by a throwaway offscreen renderer. To use a modelled trophy, set `glb` on the
// achievement (Achievements.js) to './trophies/<id>.glb': the shelf loads it instead.
// Locked trophies render as black silhouettes with the hint underneath.
// ==============================================================================
import * as THREE from 'three';
import { ACHIEVEMENTS, EARNED_ITEMS } from './Achievements.js';
import { HATS, SKINS } from './Shop.js';

const CSS = `
.trophy-card { width: min(1000px, 100%); max-height: calc(100dvh - 32px - 44px); display: flex; flex-direction: column; text-align: center; }
.trophy-card > * { flex: none; }
.trophy-count { margin: 4px 0 14px; font: 600 18px/1.2 'Fredoka', system-ui, sans-serif; color: #b7f24b; }
.trophy-grid { flex: 1 1 auto; min-height: 0; overflow: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 14px; padding: 4px; }
.trophy { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 8px 12px; border-radius: 16px;
  background: rgba(4,22,18,0.78); border: 2px solid rgba(238,246,228,0.14); font-family: 'Fredoka', system-ui, sans-serif; }
.trophy.got { border-color: rgba(255,210,63,0.55); box-shadow: 0 0 18px rgba(255,210,63,0.12) inset; }
.trophy img { width: 120px; height: 120px; object-fit: contain; }
.trophy b { font-size: 18px; color: #eef6e4; }
.trophy.locked b { color: rgba(238,246,228,0.6); }
.trophy p { margin: 0; font-size: 14px; line-height: 1.25; color: rgba(238,246,228,0.8); }
.trophy .trophy-bar { width: 80%; height: 6px; border-radius: 3px; background: rgba(238,246,228,0.12); overflow: hidden; margin-top: 4px; }
.trophy .trophy-bar i { display: block; height: 100%; background: #b7f24b; }
.trophy small { font-size: 13px; color: #ffd23f; }
.trophy small.prog { color: rgba(238,246,228,0.6); }
.ach-toasts { position: fixed; top: 86px; left: 50%; transform: translateX(-50%); z-index: 40; display: flex; flex-direction: column; gap: 8px; pointer-events: none; }
.ach-toast { display: flex; align-items: center; gap: 12px; padding: 8px 18px 8px 10px; border-radius: 40px; color: #fff4d0;
  background: linear-gradient(180deg, rgba(60,40,8,0.92), rgba(30,20,4,0.92)); border: 2px solid #ffd23f;
  box-shadow: 0 6px 24px rgba(0,0,0,0.4), 0 0 20px rgba(255,210,63,0.3); font-family: 'Fredoka', system-ui, sans-serif;
  animation: achIn 0.45s cubic-bezier(.2,1.6,.4,1) both; }
.ach-toast.out { animation: achOut 0.4s ease-in both; }
.ach-toast img, .ach-toast .ach-ico { width: 48px; height: 48px; object-fit: contain; font-size: 34px; line-height: 48px; text-align: center; }
.ach-toast span { display: flex; flex-direction: column; text-align: left; }
.ach-toast em { font-style: normal; font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase; color: #ffd23f; }
.ach-toast b { font-size: 20px; line-height: 1.1; }
.ach-toast small { font-size: 13px; opacity: 0.85; }
@keyframes achIn { from { opacity: 0; transform: translateY(-24px) scale(0.8); } }
@keyframes achOut { to { opacity: 0; transform: translateY(-16px); } }
`;

const rewardName = (r) => {
  if (!r) return '';
  if (r.coins) return `+${r.coins} coins`;
  if (r.hat) return `${HATS.find(h => h.id === r.hat)?.name ?? r.hat} hat`;
  if (r.skin) return `${SKINS.find(s => s.id === r.skin)?.name ?? r.skin} skin`;
  return '';
};
export { rewardName };

// --- Placeholder trophy models ---
const WOOD = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.7 });
function placeholderTrophy(a) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: a.color, metalness: 0.35, roughness: 0.32 });
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.35, 1.3), WOOD);
  plinth.position.y = 0.175; g.add(plinth);
  const top = 0.35;
  const add = (geo, y, rot) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; if (rot) m.rotation.set(...rot); g.add(m); return m; };
  switch (a.shape) {
    case 'star': {
      const s = new THREE.Shape();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 0.28 : 0.62, t = i / 10 * Math.PI * 2 + Math.PI / 2;
        i ? s.lineTo(Math.cos(t) * r, Math.sin(t) * r) : s.moveTo(Math.cos(t) * r, Math.sin(t) * r);
      }
      add(new THREE.CylinderGeometry(0.07, 0.07, 0.7), top + 0.35);
      const star = add(new THREE.ExtrudeGeometry(s, { depth: 0.18, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04 }), top + 1.25);
      star.geometry.center();
      break;
    }
    case 'ball':
      add(new THREE.CylinderGeometry(0.2, 0.3, 0.5, 20), top + 0.25);
      add(new THREE.SphereGeometry(0.55, 32, 20), top + 1.05);
      break;
    case 'obelisk':
      add(new THREE.CylinderGeometry(0.22, 0.45, 1.7, 4), top + 0.85, [0, Math.PI / 4, 0]);
      add(new THREE.ConeGeometry(0.22, 0.3, 4), top + 1.85, [0, Math.PI / 4, 0]);
      break;
    case 'plate':
      add(new THREE.CylinderGeometry(0.05, 0.05, 0.5), top + 0.25);
      add(new THREE.CylinderGeometry(0.75, 0.6, 0.1, 40), top + 0.95, [Math.PI / 2.6, 0, 0]);
      break;
    default: { // cup
      const pts = [[0, 0], [0.4, 0], [0.4, 0.08], [0.12, 0.16], [0.1, 0.55], [0.25, 0.7], [0.55, 1.05], [0.62, 1.55], [0.56, 1.55], [0.48, 1.1], [0, 0.95]]
        .map(([x, y]) => new THREE.Vector2(x, y));
      add(new THREE.LatheGeometry(pts, 40), top);
      for (const sx of [-1, 1]) {
        const h = add(new THREE.TorusGeometry(0.28, 0.06, 10, 24, Math.PI), top + 1.2, [0, 0, sx * Math.PI / 2]);
        h.position.x = sx * 0.55;
      }
    }
  }
  return g;
}

/** Render every achievement's trophy (lit, and as a black silhouette) to image URLs. */
async function renderTrophies(list, loadGlb) {
  const size = 192;
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(size, size, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xfff6e0, 0x302418, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.4); key.position.set(2, 4, 3); scene.add(key);
  const rim = new THREE.DirectionalLight(0x9fd0ff, 1.2); rim.position.set(-3, 2, -2); scene.add(rim);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  const black = new THREE.MeshBasicMaterial({ color: 0x0a0806 });
  const out = new Map();
  for (const a of list) {
    let obj = null;
    if (a.glb && loadGlb) { try { obj = (await loadGlb(a.glb)).scene; } catch (e) { console.warn('Trophy model failed', a.glb, e); } }
    obj ??= placeholderTrophy(a);
    // Frame it: fit the bounding box, seen from a little above and to the side.
    const box = new THREE.Box3().setFromObject(obj), c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
    const d = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.92;
    camera.position.set(c.x + d * 0.35, c.y + d * 0.28, c.z + d * 0.89);
    camera.lookAt(c);
    obj.rotation.y = -0.35;
    scene.add(obj);
    renderer.render(scene, camera);
    const lit = renderer.domElement.toDataURL();
    scene.overrideMaterial = black;
    renderer.render(scene, camera);
    const dark = renderer.domElement.toDataURL();
    scene.overrideMaterial = null;
    scene.remove(obj);
    out.set(a.id, { lit, dark });
  }
  renderer.dispose();
  renderer.forceContextLoss();
  return out;
}

export class TrophyShelf {
  /** opts: { tracker (AchievementTracker), el (the screen), loadGlb(url) → Promise<gltf> } */
  constructor({ tracker, el, loadGlb }) {
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    this.tracker = tracker; this.el = el; this.loadGlb = loadGlb;
    this.grid = el.querySelector('.trophy-grid');
    this.countEl = el.querySelector('.trophy-count');
    this.images = null; this._rendering = null;
    this.toasts = Object.assign(document.createElement('div'), { className: 'ach-toasts' });
    document.body.appendChild(this.toasts);
  }
  _ensureImages() {
    this._rendering ??= renderTrophies(ACHIEVEMENTS, this.loadGlb).then(m => { this.images = m; return m; })
      .catch(err => { console.error('Trophy render failed', err); this.images = new Map(); return this.images; });
    return this._rendering;
  }
  /** Pre-render the trophy images (call when the game is idle, so the first toast has a picture). */
  warm() { return this._ensureImages(); }
  open() {
    this.el.hidden = false;
    this.render();
    if (!this.images) this._ensureImages().then(() => { if (!this.el.hidden) this.render(); });
  }
  close() { this.el.hidden = true; }
  render() {
    const t = this.tracker;
    this.countEl.textContent = `${t.count} of ${ACHIEVEMENTS.length} earned`;
    this.grid.innerHTML = '';
    for (const a of ACHIEVEMENTS) {
      const got = t.isUnlocked(a.id);
      const card = document.createElement('div');
      card.className = 'trophy ' + (got ? 'got' : 'locked');
      const img = this.images?.get(a.id);
      const pic = document.createElement('img');
      pic.alt = ''; if (img) pic.src = got ? img.lit : img.dark;
      const name = document.createElement('b'); name.textContent = a.name;
      const desc = document.createElement('p'); desc.textContent = got ? a.desc : (a.hint ?? a.desc);
      card.append(pic, name, desc);
      const prog = !got && t.progress(a);
      if (prog) {
        const bar = document.createElement('div'); bar.className = 'trophy-bar';
        bar.innerHTML = `<i style="width:${Math.round(prog.p * 100)}%"></i>`;
        const lbl = document.createElement('small'); lbl.className = 'prog'; lbl.textContent = prog.label;
        card.append(bar, lbl);
      }
      if (a.reward) {
        const r = document.createElement('small');
        r.textContent = (got ? '✓ ' : '🎁 ') + rewardName(a.reward);
        card.append(r);
      }
      this.grid.appendChild(card);
    }
  }
  /** The small "Achievement unlocked" banner, during play or anywhere. */
  toast(a) {
    const el = document.createElement('div');
    el.className = 'ach-toast';
    const img = this.images?.get(a.id)?.lit;
    el.innerHTML = img ? `<img src="${img}" alt="">` : '<span class="ach-ico">🏆</span>';
    const txt = document.createElement('span');
    txt.innerHTML = '<em>Achievement unlocked</em><b></b><small></small>';
    txt.querySelector('b').textContent = a.name;
    txt.querySelector('small').textContent = a.reward ? `${a.desc} · ${rewardName(a.reward)}` : a.desc;
    el.append(txt);
    this.toasts.appendChild(el);
    setTimeout(() => el.classList.add('out'), 4200);
    setTimeout(() => el.remove(), 4700);
  }
}

/** Shop label for an item only an achievement unlocks (or null). */
export function earnLabel(itemId) {
  const a = EARNED_ITEMS.get(itemId);
  return a ? a.name : null;
}
