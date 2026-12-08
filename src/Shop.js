import * as THREE from 'three';
import { EARNED_ITEMS } from './Achievements.js';

// SHOP — coins earned per round (10 per bug, +100/50/25 for 1st/2nd/3rd) buy hats and skins
// for the player's frog. Wallet, owned items and what's equipped are saved per browser.
// Some items can't be bought: an achievement unlocks them (EARNED_ITEMS in Achievements.js).

export const COINS_PER_BUG = 10;
export const PLACE_COINS = [100, 50, 25];

const H = (id, name, price) => ({ id, name, price });
export const HATS = [
  H('cap', 'Cap', 150), H('beanie', 'Beanie', 150), H('bucket', 'Bucket Hat', 150), H('trucker', 'Trucker', 150),
  H('newsboy', 'Newsboy', 200), H('beret', 'Beret', 200), H('boater', 'Boater', 250), H('bowler', 'Bowler', 250),
  H('sailor', 'Sailor', 250), H('panama', 'Panama', 300), H('fedora', 'Fedora', 300), H('floppy', 'Floppy Hat', 300),
  H('chef', 'Chef', 350), H('helmet', 'Helmet', 350), H('deerstalker', 'Deerstalker', 350), H('trapper', 'Trapper', 350),
  H('adventurer', 'Adventurer', 400), H('pith', 'Pith Helmet', 400), H('cowboy', 'Cowboy', 400), H('captain', 'Captain', 450),
  H('tricorn', 'Tricorn', 450), H('santa', 'Santa', 450), H('toadstool', 'Toadstool', 500), H('propeller', 'Propeller', 500),
  H('sombrero', 'Sombrero', 500), H('jester', 'Jester', 600), H('witch', 'Witch', 600), H('horned', 'Horned', 650),
  H('stovepipe', 'Stovepipe', 700), H('wizard', 'Wizard', 800), H('crown', 'Crown', 1000),
];
export const SKINS = [
  { id: 'classic', name: 'Classic', price: 0, tint: null, swatch: '#6fae3a' },
  { id: 'gold', name: 'Gold', price: 750, tint: '#e6b422' },
  // Painted skins: full texture sets in public/skins/<id>/ that replace the frog's skin and eyelid maps.
  ...[['cow', 'Cow', 600], ['tortoise', 'Tortoise', 700], ['macaw', 'Macaw', 800], ['maccaw-2', 'Maccaw 2', 800], ['ice', 'Ice', 900],
    ['flame', 'Flame', 1000], ['atlantean', 'Atlantean', 1200],
    ['leopard', 'Leopard', 800], ['tiger', 'Tiger', 900], ['rainbow', 'Rainbow', 1000],
    ['mermaid', 'Mermaid', 1100], ['iridescent', 'Iridescent', 1200], ['techno', 'Techno', 1400],
    ['emperor-penguin', 'Emperor Penguin', 800], ['roman', 'Roman', 1200], ['horned-frog', 'Horned Frog', 800],
    ['acid-trip', 'Acid Trip', 1000], ['groovy', 'Groovy', 1000], ['hypno', 'Hypno', 1000],
    ['lily-vein', 'Lily Vein', 800], ['cobalt-dart', 'Cobalt Dart', 800], ['ember-band', 'Ember Band', 1000],
    ['calico-koi', 'Calico Koi', 900], ['honeycomb', 'Honeycomb', 1000], ['midnight-ripple', 'Midnight Ripple', 1200],
    ['crystal', 'Crystal', 1200], ['glitter', 'Glitter', 1100], ['giraffe', 'Giraffe', 800],
    ['sequin', 'Sequin', 1300], ['purple-red-dart', 'Purple-Red Dart', 900], ['yellow-green-dart', 'Yellow-Green Dart', 900],
    ['fluffy-sheep', 'Fluffy Sheep', 900], ['bigfoot', 'Bigfoot', 1000], ['lava', 'Lava', 1200],
    ['chameleon', 'Chameleon', 1100], ['crocodile', 'Crocodile', 1000], ['shark-skin', 'Shark Skin', 900]]
    .map(([id, name, price]) => ({ id, name, price, tint: null, tex: `./skins/${id}/`, swatch: `url(./skins/${id}/swatch.jpg) center/cover` })),
];

// Skins decode as ImageBitmaps, off the main thread: a plain <img> texture decodes during the
// GPU upload, which stalls the frame it first draws in. Bitmaps are never flipped (= flipY false).
const bitmapLoader = typeof createImageBitmap === 'function'
  ? new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'none', premultiplyAlpha: 'none' }) : null;
const texLoader = new THREE.TextureLoader();
function loadTexture(url) {
  if (!bitmapLoader) return texLoader.loadAsync(url).then(t => { t.flipY = false; return t; });
  return bitmapLoader.loadAsync(url).then(bmp => { const t = new THREE.Texture(bmp); t.flipY = false; t.needsUpdate = true; return t; },
    () => texLoader.loadAsync(url).then(t => { t.flipY = false; return t; }));
}
const texSets = new Map();
export function loadSkinTextures(dir) {
  if (!texSets.has(dir)) {
    const load = (f, srgb) => loadTexture(dir + f).then(t => {
      if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
    });
    texSets.set(dir, Promise.all([load('skin.jpg', true), load('normal.jpg'), load('rough.jpg'), load('eyelid.jpg', true)])
      .then(([map, normalMap, roughnessMap, eyelid]) => ({ map, normalMap, roughnessMap, eyelid })));
  }
  return texSets.get(dir);
}

const KEY = 'fff-shop';
const state = { coins: 1000, owned: ['classic'], hat: null, skin: 'classic' };
try { Object.assign(state, JSON.parse(localStorage.getItem(KEY)) || {}); } catch { /* storage blocked */ }
if (!SKINS.some(s => s.id === state.skin)) state.skin = 'classic'; // a retired skin falls back to Classic
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage blocked */ } };
const listeners = [];
const changed = () => { save(); for (const fn of listeners) fn(state); };

export const shop = {
  get coins() { return state.coins; },
  get hat() { return state.hat; },
  get skin() { return state.skin; },
  owns: (id) => state.owned.includes(id),
  onChange: (fn) => listeners.push(fn),
  earn(n) { if (n > 0) { state.coins += n; changed(); } },
  /** Pay `n` coins (slot respin...). False, and nothing taken, if the wallet is short. */
  spend(n) { if (n <= 0 || state.coins < n) return false; state.coins -= n; changed(); return true; },
  /** Achievement reward: own `id` for free. */
  grant(id) { if (!id || shop.owns(id)) return; state.owned.push(id); changed(); },
  /** The achievement an item needs (not owned yet and only earnable), or null. */
  earnFor: (id) => (id && !shop.owns(id) && EARNED_ITEMS.get(id)) || null,
  buy(item) {
    if (shop.owns(item.id) || shop.earnFor(item.id) || state.coins < item.price) return false;
    state.coins -= item.price; state.owned.push(item.id); changed(); return true;
  },
  equipHat(id) { if (id && !shop.owns(id)) return; state.hat = id; changed(); },
  equipSkin(id) { if (!shop.owns(id)) return; state.skin = id; changed(); },
};

/** Round payout for the player: bugs eaten and finishing place (0-based; ties share; null = unplaced). */
export function roundPayout(bugs, place) {
  const bugCoins = bugs * COINS_PER_BUG;
  const placeCoins = bugs > 0 && place != null ? (PLACE_COINS[place] ?? 0) : 0;
  return { bugCoins, placeCoins, total: bugCoins + placeCoins };
}

/** Dresses the player's frog in the equipped hat and skin, and keeps it in step with the shop. */
export class FrogOutfit {
  /**
   * opts (online friends' frogs, worn by a rival's body): `classic` is the player's FrogOutfit, whose
   * own maps are the plain frog skin; `ownHat()` is the rival's hat, hidden while a friend's look is on.
   * With no preview set such an outfit shows the rival's own look.
   */
  constructor(root, headBone, pond, opts = null) {
    this.head = headBone; this.pond = pond; this.kit = null; this.hatObj = null; this.opts = opts;
    // Construct after FrogBurn.attach: it gives each frog its own materials, which are edited here in place.
    this.mats = [];
    const seen = new Set();
    root.traverse(o => {
      if (!o.isMesh) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (seen.has(m) || !m.color) continue;
        seen.add(m);
        this.mats.push({ m, base: m.color.clone(), maps: { map: m.map, normalMap: m.normalMap, roughnessMap: m.roughnessMap } });
      }
    });
    shop.onChange(() => this.apply());
    this.apply();
  }
  // Texture skins swap the skin + eyelid maps; null restores the frog's own. Keeps the lava self-light map in step.
  _setMaps(set) {
    let changed = false;
    const classic = set === 'classic' ? this.opts?.classic?.mats : null;
    for (const { m, maps } of this.mats) {
      const want = !set ? maps
        : classic ? (m.name === 'Mat_Frog_Skin' || m.name === 'Mat_Frog_Eyelid' ? classic.find(c => c.m.name === m.name)?.maps ?? maps : maps)
        : m.name === 'Mat_Frog_Skin' ? set
        : m.name === 'Mat_Frog_Eyelid' ? { ...maps, map: set.eyelid } : maps;
      if (m.map === want.map && m.normalMap === want.normalMap && m.roughnessMap === want.roughnessMap) continue;
      if (m.emissiveMap && m.emissiveMap === m.map) m.emissiveMap = want.map;
      m.map = want.map; m.normalMap = want.normalMap; m.roughnessMap = want.roughnessMap;
      m.needsUpdate = true;
      changed = true;
    }
    if (changed) this.onChange?.(); // main re-runs the shader warm-up, so the new maps never compile mid-match
  }
  setKit(kit) { this.kit = kit; this.apply(); }
  // Shop buy preview: wear { hat, skin } for now without owning them; null goes back to what the shop says.
  preview(outfit) { this.override = outfit; this.apply(); }
  apply() {
    const o = this.override;
    if (this.opts) { // a rival's body: its own look unless a friend's is set
      const own = this.opts.ownHat?.();
      if (own) own.visible = !o;
      if (!o) {
        this.skinId = null;
        this._setMaps(null);
        for (const { m, base } of this.mats) m.color.copy(base);
        if (this.hatObj) { this.hatObj.removeFromParent(); this.hatObj = null; this.onChange?.(); }
        return;
      }
    }
    const skin = SKINS.find(s => s.id === (o ? o.skin : shop.skin)) ?? SKINS[0];
    const tint = skin.tint ? new THREE.Color(skin.tint) : null;
    const tex = skin.tex ? loadSkinTextures(skin.tex) : null;
    this.skinId = skin.id;
    if (!tex) this._setMaps(this.opts ? 'classic' : null);
    else tex.then(set => { if (this.skinId === skin.id) this._setMaps(set); }).catch(err => console.error('Skin textures failed', err));
    for (const { m, base } of this.mats) { m.color.copy(base); if (tint) m.color.lerp(tint, 0.6); }
    const want = o ? o.hat : shop.hat;
    if (this.hatObj?.userData.hatId === want) return;
    if (this.hatObj) { this.hatObj.removeFromParent(); this.hatObj = null; }
    const src = want && this.kit?.getObjectByName(want);
    if (!src) return;
    const hat = src.clone();
    hat.position.set(0, 0, 0); hat.quaternion.identity(); hat.scale.setScalar(1);
    hat.traverse(o => { if (o.isMesh) o.castShadow = true; });
    hat.userData.hatId = want;
    this.head.add(hat);
    this.pond?.addSubmersible?.(hat);
    this.hatObj = hat;
    this.onChange?.();
  }
}

/** Shop screen: tabs for hats and skins, buy with coins, tap an owned item to wear it. */
export function initShopUI({ el, grid, coinEls, tabs, onClose, preview }) {
  let tab = 'hats';
  const render = () => {
    for (const c of coinEls) c.textContent = state.coins.toLocaleString();
    for (const t of tabs) t.classList.toggle('on', t.dataset.tab === tab);
    const items = (tab === 'hats' ? [{ id: null, name: 'No hat', price: 0 }, ...HATS] : [...SKINS]).sort((a, b) => a.price - b.price);
    grid.innerHTML = '';
    for (const it of items) {
      const owned = it.id === null || shop.owns(it.id);
      const worn = tab === 'hats' ? shop.hat === it.id : shop.skin === it.id;
      const earn = shop.earnFor(it.id);
      const b = document.createElement('button');
      b.className = 'shop-item' + (worn ? ' worn' : '') + (owned ? ' owned' : earn ? ' earn' : state.coins < it.price ? ' poor' : '');
      const icon = tab === 'hats' ? (it.id ? `<img class="shop-hat" src="./hats/${it.id}.png" alt="">` : '<span class="shop-ico">🚫</span>')
        : `<span class="shop-swatch" style="background:${it.swatch ?? it.tint}"></span>`;
      b.innerHTML = `${icon}<b>${it.name}</b><small>${worn ? 'Selected' : owned ? 'Wear' : earn ? '🏆 Earn' : '<span class="coin price-coin"></span>' + it.price}</small>`;
      b.addEventListener('click', () => {
        // Owned items still get the close-up, with Wear in place of Buy; "No hat" and the worn item just apply.
        if (it.id !== null && !worn) { openBuy(it, owned); return; }
        tab === 'hats' ? shop.equipHat(it.id) : shop.equipSkin(it.id);
      });
      grid.appendChild(b);
    }
  };
  // Buy preview: the player's own frog, on its pad in the real pond, wears the item while a camera circles it (main.js).
  const buyEl = el.querySelector('#shopBuy');
  let pending = null;
  const closeBuy = () => { buyEl.hidden = true; pending = null; preview?.close(); };
  const openBuy = (it, owned = false) => {
    pending = { it, tab, owned };
    preview?.open(buyEl.querySelector('.shop-buy-art canvas'), tab === 'hats' ? { hat: it.id, skin: state.skin } : { hat: state.hat, skin: it.id });
    buyEl.querySelector('.shop-buy-name').textContent = it.name;
    const earn = !owned && shop.earnFor(it.id);
    buyEl.querySelector('.shop-buy-price span:last-child').textContent = earn ? `Earn: ${earn.name}` : it.price.toLocaleString();
    buyEl.querySelector('.shop-buy-short').textContent = earn ? `Unlocked by the ${earn.name} trophy: ${earn.hint ?? earn.desc}` : 'Not enough coins yet';
    const poor = !owned && (!!earn || state.coins < it.price);
    buyEl.classList.toggle('poor', poor);
    buyEl.classList.toggle('earn', !!earn);
    buyEl.classList.toggle('owned', owned);
    const go = buyEl.querySelector('[data-buy]');
    go.disabled = poor; go.textContent = owned ? 'Wear' : earn ? 'Locked' : 'Buy';
    buyEl.hidden = false;
  };
  buyEl.querySelector('[data-cancel]').addEventListener('click', closeBuy);
  buyEl.addEventListener('click', e => { if (e.target === buyEl) closeBuy(); });
  buyEl.querySelector('[data-buy]').addEventListener('click', () => {
    if (!pending || (!pending.owned && !shop.buy(pending.it))) return;
    const { it, tab: t } = pending;
    closeBuy();
    t === 'hats' ? shop.equipHat(it.id) : shop.equipSkin(it.id);
  });
  addEventListener('keydown', e => { if (e.key === 'Escape' && !buyEl.hidden) { e.stopImmediatePropagation(); closeBuy(); } }, true);
  for (const t of tabs) t.addEventListener('click', () => { tab = t.dataset.tab; render(); });
  el.querySelector('[data-close]').addEventListener('click', onClose);
  shop.onChange(render);
  render();
  return { render };
}
