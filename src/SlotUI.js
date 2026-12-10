// ==============================================================================
// SLOT UI — a rough HTML/CSS face for the pond slot machine (rules: Slot.js).
// Placeholder until the modelled 3D machine replaces it: everything outside this file talks to
// it through open() / showRemote() / close(), so the swap only touches this module.
//
//   open(opts)        — interactive: pull the lever, watch the reels, hold one + respin, Play.
//   showRemote(r, h)  — online friends: spins to the host's result, no buttons.
//   close()
//
// Feel: reels blur and stop left to right with a clunk, a tick per face going past, and the last
// reel creeps past a rarer face before settling ("ooh, almost"). A named combo (Jackpots.js)
// bursts a big title card over the machine with a fanfare; a held reel that could still make
// one glows and says which face it needs.
//   onJackpot(jackpot) — set by main.js: runs once the reels land on one (narrator, save).
// ==============================================================================
import { REELS, reelFaces, faceFor, skyFace, isLocked, RESPIN_COST, payoutOf, modeLocked } from './Slot.js';
const lockedFace = (id) => id === 'mode' && modeLocked() ? faceFor('mode', modeLocked()) : reelFaces(id)[0];
import { slotTick, slotClunk, slotLever, slotWin, slotJackpot } from './Heartbeat.js';
import { jackpotsWith } from './Jackpots.js';

const FACE_H = 88; // px per face in a reel window
const REEL_TITLES = { mode: 'Mode', sky: 'Sky', twist: 'Twist' };
const STOP_MS = [800, 1300, 2000]; // spin length per reel (a locked mode reel doesn't spin)
const RAR_LEVEL = { common: 0, spicy: 1, nasty: 2 };

const CSS = `
.slot { position: fixed; inset: 0; z-index: 40; display: grid; place-items: center; padding: 16px;
  background: radial-gradient(ellipse at center, rgba(10,24,14,0.78), rgba(4,10,6,0.92)); }
.slot[hidden] { display: none; }
.slot-card { width: min(720px, 100%); text-align: center; color: #eef6e4; }
.slot-card h2 { font: 900 clamp(34px, 6vw, 58px)/1 'Super Frog', system-ui, sans-serif; margin: 0 0 4px; color: #b7f24b;
  text-shadow: 0 3px 0 #2c4a12, 0 0 18px rgba(183,242,75,0.35); }
.slot-card h2 span { color: #ffd34d; }
.slot-sub { margin: 0 0 16px; opacity: 0.8; font-size: 16px; }
.slot-body { display: flex; align-items: center; justify-content: center; gap: 16px; }
.slot-cab { display: flex; gap: 10px; padding: 14px; border-radius: 22px;
  background: linear-gradient(#5b3a1c, #3a2410); border: 3px solid #ffd34d; box-shadow: 0 0 30px rgba(255,211,77,0.25), inset 0 2px 0 rgba(255,255,255,0.15); }
.slot-reel { width: clamp(120px, 24vw, 180px); }
.slot-reel-title { font: 700 12px/1 'Fredoka', system-ui; letter-spacing: 0.12em; text-transform: uppercase; opacity: 0.75; margin-bottom: 6px; }
.slot-win { height: ${FACE_H}px; overflow: hidden; border-radius: 12px; position: relative; background: #fbf6e6;
  box-shadow: inset 0 10px 14px -8px rgba(0,0,0,0.6), inset 0 -10px 14px -8px rgba(0,0,0,0.6); }
.slot-win::after { content: ''; position: absolute; left: 0; right: 0; top: 50%; height: 2px; background: rgba(200,40,30,0.25); }
.slot-strip { will-change: transform; }
.slot-strip.blur { filter: blur(1.6px); }
.slot-face { height: ${FACE_H}px; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 0 8px;
  color: #22301a; font: 800 18px/1.05 'Fredoka', system-ui; }
.slot-face small { font: 600 11px/1.1 'Fredoka', system-ui; opacity: 0.7; margin-top: 3px; }
.slot-face.spicy { color: #b55d00; } .slot-face.nasty { color: #c0281b; }
.slot-face.soon { color: #8b8b80; }
.slot-reel.locked .slot-win { background: #e9e3cf; }
.slot-hold { margin-top: 8px; font: 700 13px/1 'Fredoka', system-ui; padding: 7px 12px; border-radius: 14px; cursor: pointer;
  background: transparent; color: #eef6e4; border: 2px solid rgba(255,255,255,0.3); visibility: hidden; }
.slot-hold.on { background: #ffd34d; color: #3a2410; border-color: #ffd34d; }
.slot-hold:disabled { opacity: 0.3; cursor: default; }
.slot.can-hold .slot-reel:not(.locked) .slot-hold { visibility: visible; }
.slot-lever { width: 54px; height: 180px; position: relative; border: 0; background: none; cursor: pointer; padding: 0; }
.slot-lever::before { content: ''; position: absolute; left: 22px; top: 30px; width: 10px; height: 130px; border-radius: 5px;
  background: linear-gradient(90deg, #aaa, #eee, #999); transform-origin: 50% 100%; transition: transform 0.25s; }
.slot-lever::after { content: ''; position: absolute; left: 9px; top: 4px; width: 36px; height: 36px; border-radius: 50%;
  background: radial-gradient(circle at 35% 35%, #ff9b8f, #d1281a 60%, #7a120a); box-shadow: 0 4px 10px rgba(0,0,0,0.4); transition: transform 0.25s; }
.slot-lever.pulled::before { transform: scaleY(-0.55); }
.slot-lever.pulled::after { transform: translateY(118px); }
.slot-lever:disabled { cursor: default; opacity: 0.55; }
.slot-result { min-height: 64px; margin: 16px 0 8px; }
.slot-result b { display: block; font: 900 26px/1.1 'Super Frog', system-ui; color: #b7f24b; }
.slot-result span { opacity: 0.85; }
.slot-pay { display: inline-block; margin-top: 8px; padding: 6px 14px; border-radius: 16px; font: 800 15px/1 'Fredoka', system-ui;
  background: #b7f24b; color: #1d2a10; }
.slot-pay.spicy { background: #ffb347; } .slot-pay.nasty { background: #ff6b5b; color: #2a0f0b; }
.slot-pay.pop { animation: slotPop 0.5s; }
@keyframes slotPop { 0% { transform: scale(0.4); } 60% { transform: scale(1.25); } 100% { transform: scale(1); } }
.slot-row { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; margin-top: 10px; }
.slot-row button { min-width: 160px; }
.slot-note { margin-top: 10px; font-size: 14px; opacity: 0.75; min-height: 1em; }
.slot-hint { margin-top: 8px; font: 700 14px/1.3 'Fredoka', system-ui; color: #ffd34d; min-height: 1em; }
.slot-hold.hot { box-shadow: 0 0 0 2px #ffd34d, 0 0 14px rgba(255,211,77,0.8); animation: slotHot 1s ease-in-out infinite; }
@keyframes slotHot { 50% { box-shadow: 0 0 0 2px #ffd34d, 0 0 4px rgba(255,211,77,0.3); } }
.slot-card { position: relative; }
.slot-jp { position: absolute; inset: -12px; z-index: 2; display: grid; place-items: center; pointer-events: none;
  border-radius: 28px; background: radial-gradient(ellipse at center, rgba(60,30,0,0.98), rgba(20,8,0,0.97));
  box-shadow: 0 0 60px rgba(255,200,60,0.7), inset 0 0 0 4px #ffd34d; animation: slotJpIn 0.55s cubic-bezier(0.2, 1.6, 0.4, 1); }
.slot-jp[hidden] { display: none; }
.slot-jp.out { animation: slotJpOut 0.45s ease-in forwards; }
.slot-jp-k { font: 900 clamp(46px, 9vw, 92px)/1 'Super Frog', system-ui; letter-spacing: 0.04em;
  background: linear-gradient(90deg, #fff6c0, #ffd34d, #ff9a3c, #ffd34d, #fff6c0); background-size: 300% 100%;
  -webkit-background-clip: text; background-clip: text; color: transparent; animation: slotJpShine 1.1s linear infinite;
  filter: drop-shadow(0 4px 0 #6a3a00); }
.slot-jp-n { font: 900 clamp(28px, 5vw, 48px)/1.05 'Super Frog', system-ui; color: #b7f24b; margin-top: 10px;
  text-shadow: 0 3px 0 #2c4a12, 0 0 18px rgba(183,242,75,0.5); }
.slot-jp.hard .slot-jp-k { background-image: linear-gradient(90deg, #ffd0c0, #ff6a4d, #c8261a, #ff6a4d, #ffd0c0); filter: drop-shadow(0 4px 0 #4a0d06); }
.slot-jp.hard .slot-jp-n { color: #ffb347; }
.slot-jp.hard .slot-jp-x { background: #ff6a4d; color: #fff; }
.slot-jp-b { font: 600 17px/1.3 'Fredoka', system-ui; color: #fff2cf; margin-top: 8px; }
.slot-jp-x { display: inline-block; margin-top: 12px; padding: 7px 16px; border-radius: 18px; background: #ffd34d; color: #3a2410;
  font: 800 17px/1 'Fredoka', system-ui; }
.slot-jp i { position: absolute; width: 10px; height: 10px; border-radius: 50%; background: #ffd34d; opacity: 0;
  animation: slotJpSpark 1.4s ease-out infinite; }
@keyframes slotJpIn { 0% { transform: scale(0.3) rotate(-6deg); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }
@keyframes slotJpOut { to { transform: scale(1.15); opacity: 0; } }
@keyframes slotJpShine { to { background-position: 300% 0; } }
@keyframes slotJpSpark { 0% { opacity: 1; transform: translate(0, 0) scale(1); } 100% { opacity: 0; transform: translate(var(--dx), var(--dy)) scale(0.3); } }
.slot-result b.jp { color: #ffd34d; }
.slot-pay.jp { background: linear-gradient(90deg, #ffd34d, #ff9a3c); color: #3a2410; }
`;

const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const faceHtml = (f) => `${f.name}<small>${f.soon ? 'coming soon' : f.blurb}</small>`;
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export class SlotUI {
  constructor() {
    const style = el('style'); style.textContent = CSS; document.head.appendChild(style);
    this.root = el('div', 'slot'); this.root.hidden = true; this.root.id = 'slot';
    const card = el('div', 'slot-card');
    card.append(el('h2', null, 'Pond <span>Slots</span>'));
    this.subEl = card.appendChild(el('p', 'slot-sub', 'Pull the lever to roll this match’s rules'));
    const body = card.appendChild(el('div', 'slot-body'));
    const cab = body.appendChild(el('div', 'slot-cab'));
    this.reels = {};
    for (const id of REELS) {
      const r = cab.appendChild(el('div', 'slot-reel' + (isLocked(id) ? ' locked' : '')));
      const title = r.appendChild(el('div', 'slot-reel-title', REEL_TITLES[id]));
      const win = r.appendChild(el('div', 'slot-win'));
      const strip = win.appendChild(el('div', 'slot-strip'));
      const hold = r.appendChild(el('button', 'slot-hold', 'Hold'));
      hold.addEventListener('click', () => this._toggleHold(id));
      this.reels[id] = { root: r, strip, hold, title, face: null };
      this._setFace(id, reelFaces(id)[0]);
    }
    this.lever = body.appendChild(el('button', 'slot-lever'));
    this.lever.title = 'Pull';
    this.lever.addEventListener('click', () => this._pull());
    this.resultEl = card.appendChild(el('div', 'slot-result'));
    const row = card.appendChild(el('div', 'slot-row'));
    this.respinBtn = row.appendChild(el('button', 'btn-settings', `Respin −${RESPIN_COST} 🪙`));
    this.respinBtn.addEventListener('click', () => this._respin());
    this.playBtn = row.appendChild(el('button', 'btn-play', 'Play'));
    this.playBtn.addEventListener('click', () => this._play());
    this.hintEl = card.appendChild(el('p', 'slot-hint'));
    this.noteEl = card.appendChild(el('p', 'slot-note'));
    // Jackpot title card: over the whole machine for a couple of seconds, then the result keeps the name.
    this.jpEl = card.appendChild(el('div', 'slot-jp'));
    this.jpEl.hidden = true;
    this.onJackpot = null;
    this.root.append(card);
    document.body.appendChild(this.root);
    this.busy = false; this.hold = null; this.opts = null;
    addEventListener('keydown', (e) => {
      if (this.root.hidden || !this.opts) return;
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        if (!this.opts.state.result) this._pull(); else if (!this.busy) this._play();
      }
    }, true);
  }

  get open_() { return !this.root.hidden; }

  /**
   * Interactive slot. opts: { state (SlotState), coins(): number, charge(n): bool,
   *   onResult(result, hold) (each spin, e.g. to tell friends), onPlay(result),
   *   noRespin (a challenge link: rig the state first; the roll can't be changed) }.
   */
  open(opts) {
    this.opts = opts;
    opts.state.reset();
    this.hold = null;
    this.root.hidden = false;
    this.root.classList.remove('can-hold');
    this.subEl.textContent = 'Pull the lever to roll this match’s rules';
    this.resultEl.innerHTML = '';
    this.lever.disabled = false; this.lever.classList.remove('pulled');
    this.respinBtn.hidden = true; this.playBtn.hidden = true;
    this.noteEl.textContent = ''; this.hintEl.textContent = ''; this._hideJackpot();
    this._lockLook();
    for (const id of REELS) this._setFace(id, isLocked(id) ? lockedFace(id) : reelFaces(id)[Math.floor(Math.random() * reelFaces(id).length)]);
  }

  /** A locked reel (Mode picked on Round Setup) is dimmed with a lock; otherwise it spins. */
  _lockLook() {
    for (const id of REELS) {
      const r = this.reels[id], lk = isLocked(id);
      r.root.classList.toggle('locked', lk);
      r.title.textContent = REEL_TITLES[id] + (lk ? ' 🔒' : '');
    }
  }

  /** Online friend: spin to the host's roll (hold = the reel the host kept, if a respin). */
  showRemote(result, hold = null) {
    this.opts = null;
    this._lockLook();
    this.root.hidden = false;
    this.root.classList.remove('can-hold');
    this.subEl.textContent = 'The host is pulling the lever…';
    this.lever.disabled = true;
    this.respinBtn.hidden = true; this.playBtn.hidden = true;
    this.noteEl.textContent = 'Waiting for the host to start…';
    this.hintEl.textContent = ''; this._hideJackpot();
    this.resultEl.innerHTML = '';
    this._spinTo(result, hold).then(() => this._showResult(result));
  }

  close() { this.root.hidden = true; this.opts = null; this._hideJackpot(); }

  _pull() {
    if (this.busy || !this.opts || this.opts.state.result) return;
    this.lever.classList.add('pulled');
    slotLever();
    setTimeout(() => this.lever.classList.remove('pulled'), 350);
    this.lever.disabled = true;
    const result = this.opts.state.spin();
    this.opts.onResult?.(result, null);
    this._spinTo(result, null).then(() => this._afterSpin());
  }

  _respin() {
    const { state } = this.opts ?? {};
    if (this.busy || !state || !state.canRespin(this.opts.coins()) || !this._respinnable()) return;
    if (!this.opts.charge(RESPIN_COST)) return;
    const result = state.respin(this.hold);
    this.opts.onResult?.(result, this.hold);
    this.root.classList.remove('can-hold');
    this.resultEl.innerHTML = ''; this.hintEl.textContent = '';
    for (const id of REELS) this.reels[id].hold.classList.remove('hot');
    this.respinBtn.hidden = this.playBtn.hidden = true;
    this.lever.classList.add('pulled'); slotLever();
    setTimeout(() => this.lever.classList.remove('pulled'), 350);
    this._spinTo(result, this.hold).then(() => this._afterSpin());
  }

  _play() {
    if (this.busy || !this.opts?.state.result) return;
    const { onPlay, state } = this.opts;
    this.close();
    onPlay?.(state.result);
  }

  // Holding a reel always leaves another one to spin (Mode is locked, Sky and Twist both roll).
  _respinnable() { return true; }

  _toggleHold(id) {
    if (this.busy || !this.opts || this.opts.state.respinUsed || isLocked(id)) return;
    this.hold = this.hold === id ? null : id;
    this._refreshControls();
  }

  _afterSpin() {
    const { state } = this.opts;
    if (this.opts.noRespin) state.respinUsed = true; // a friend's challenge: these exact rules
    this._showResult(state.result);
    this.subEl.textContent = this.opts.noRespin ? 'Challenge rules: no respin. Beat that score!'
      : state.respinUsed ? 'Respin used. Good luck out there!' : 'Hold a reel and respin once, or play these rules';
    this.playBtn.hidden = false;
    this.respinBtn.hidden = state.respinUsed;
    if (!state.respinUsed) this.root.classList.add('can-hold');
    this._refreshControls();
  }

  _refreshControls() {
    const { state, coins } = this.opts;
    for (const id of REELS) {
      const h = this.reels[id].hold;
      h.classList.toggle('on', this.hold === id);
      h.textContent = this.hold === id ? 'Held' : 'Hold';
    }
    const can = state.canRespin(coins()) && this._respinnable();
    this.respinBtn.disabled = !can;
    this._refreshHint();
    this.noteEl.textContent = state.respinUsed ? ''
      : coins() < RESPIN_COST ? `Respin needs ${RESPIN_COST} 🪙 (you have ${coins()})`
      : !this._respinnable() ? 'Nothing left to spin with the twist held'
      : `You have ${coins().toLocaleString()} 🪙`;
  }

  _showResult(result) {
    const pay = payoutOf(result);
    const tw = faceFor('twist', result.twist), sky = skyFace(result);
    this._setFace('sky', sky); // a frozen storm renames itself once both reels are down
    const combo = result.sky === 'clear' ? tw.name : `${sky.name} + ${tw.name}`;
    const blurb = result.sky === 'clear' ? tw.blurb : `${sky.blurb} ${tw.blurb}`;
    const jp = pay.jackpot;
    this.resultEl.innerHTML = jp
      ? `<b class="jp">${jp.hard ? '⚠️' : '🎰'} ${jp.name}</b><span>${combo}. ${jp.blurb}</span><br>`
        + `<span class="slot-pay pop jp">${jp.hard ? 'Hazard pay' : 'Jackpot'} · coins ×${pay.payout}</span>`
      : `<b>${combo}</b><span>${blurb}</span><br>`
        + `<span class="slot-pay pop ${pay.rarity}">${pay.label} · coins ×${pay.payout}</span>`;
    if (jp) { this._showJackpot(jp, combo, pay.payout); slotJackpot(); this.onJackpot?.(jp); }
    else slotWin(RAR_LEVEL[pay.rarity]);
  }

  _showJackpot(jp, combo, mul) {
    const sparks = Array.from({ length: 14 }, (_, i) => {
      const a = (i / 14) * Math.PI * 2, d = 160 + Math.random() * 120;
      return `<i style="left:50%;top:50%;--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d}px;animation-delay:${(Math.random() * 0.6).toFixed(2)}s"></i>`;
    }).join('');
    this.jpEl.innerHTML = `${sparks}<div><div class="slot-jp-k">${jp.hard ? 'HAZARD PAY!' : 'JACKPOT!'}</div><div class="slot-jp-n">${jp.name}</div>`
      + `<div class="slot-jp-b">${combo}<br>${jp.blurb}</div><span class="slot-jp-x">coins ×${mul}</span></div>`;
    this.jpEl.classList.remove('out');
    this.jpEl.classList.toggle('hard', !!jp.hard);
    this.jpEl.hidden = false;
    clearTimeout(this._jpT1); clearTimeout(this._jpT2);
    this._jpT1 = setTimeout(() => this.jpEl.classList.add('out'), 2600);
    this._jpT2 = setTimeout(() => this._hideJackpot(), 3050);
  }

  _hideJackpot() {
    clearTimeout(this._jpT1); clearTimeout(this._jpT2);
    this.jpEl.hidden = true; this.jpEl.classList.remove('out'); this.jpEl.innerHTML = '';
  }

  /**
   * Jackpot hunting: with a reel held, name the jackpots the respin could still land; with none
   * held, light up the Hold button of any reel that could make one. A respin always changes the
   * twist, so a held Sky can't land the twist already showing.
   */
  _refreshHint() {
    const { state } = this.opts;
    for (const id of REELS) this.reels[id].hold.classList.remove('hot');
    if (!state.result || state.respinUsed || payoutOf(state.result).jackpot) { this.hintEl.textContent = ''; return; }
    const options = (reel) => jackpotsWith(reel, state.result[reel])
      .filter(o => !(reel === 'sky' && o.need === state.result.twist));
    const name = (reel, id) => faceFor(reel, id).name;
    if (this.hold) {
      const other = this.hold === 'sky' ? 'twist' : 'sky';
      const opts = options(this.hold);
      if (opts.length) this.reels[this.hold].hold.classList.add('hot');
      this.hintEl.textContent = opts.length
        ? `🎰 Jackpot chance! ${opts.map(o => `${name(other, o.need)} makes ${o.jackpot.name}`).join(' · ')}`
        : '';
      return;
    }
    const hot = ['sky', 'twist'].filter(r => options(r).length);
    for (const r of hot) this.reels[r].hold.classList.add('hot');
    this.hintEl.textContent = hot.length
      ? `🎰 Hold ${hot.map(r => name(r, state.result[r])).join(' or ')} to hunt a jackpot`
      : '';
  }

  _setFace(id, face) {
    const r = this.reels[id];
    r.face = face;
    r.strip.style.transition = 'none';
    r.strip.style.transform = 'translateY(0)';
    r.strip.replaceChildren(el('div', `slot-face ${face.rarity}${face.soon ? ' soon' : ''}`, faceHtml(face)));
  }

  /** Spin every unheld, unlocked reel to `result`, stopping left to right. */
  _spinTo(result, hold) {
    this.busy = true;
    const jobs = REELS.map((id, i) => {
      if (isLocked(id) || id === hold) return Promise.resolve();
      return this._spinReel(id, faceFor(id, result[id]), STOP_MS[i], i === REELS.length - 1);
    });
    return Promise.all(jobs).then(() => { this.busy = false; });
  }

  _spinReel(id, target, ms, last) {
    const r = this.reels[id];
    const faces = reelFaces(id);
    // Strip: current face on top, a run of random faces, then (last reel) a rarer tease, then the target.
    const run = [];
    const loops = Math.max(8, Math.round(ms / 90));
    while (run.length < loops) run.push(...shuffle(faces.slice()));
    run.length = loops;
    const tease = last && target.rarity !== 'nasty' ? faces.find(f => f.rarity === 'nasty' && f.id !== target.id) : null;
    const strip = [r.face, ...run, ...(tease ? [tease] : []), target];
    r.strip.replaceChildren(...strip.map(f => el('div', `slot-face ${f.rarity}${f.soon ? ' soon' : ''}`, faceHtml(f))));
    r.strip.style.transition = 'none';
    r.strip.style.transform = 'translateY(0)';
    r.strip.classList.add('blur');
    void r.strip.offsetHeight; // commit the start position before animating
    const endIdx = strip.length - 1;
    const stop1 = tease ? endIdx - 1 : endIdx;
    return new Promise(resolve => {
      let lastIdx = 0, ticking = true;
      const tick = () => {
        if (!ticking) return;
        const m = new DOMMatrix(getComputedStyle(r.strip).transform);
        const idx = Math.round(-m.m42 / FACE_H);
        if (idx !== lastIdx) { lastIdx = idx; slotTick(); }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      r.strip.style.transition = `transform ${ms}ms cubic-bezier(0.15, 0.6, 0.25, 1)`;
      r.strip.style.transform = `translateY(${-stop1 * FACE_H}px)`;
      const land = () => {
        ticking = false;
        r.strip.classList.remove('blur');
        slotClunk();
        r.face = target;
        resolve();
      };
      setTimeout(() => {
        if (!tease) { land(); return; }
        // Near miss: it settles on the rare face... then creeps one more.
        r.strip.classList.remove('blur');
        setTimeout(() => {
          r.strip.style.transition = 'transform 380ms cubic-bezier(0.45, 0, 0.3, 1)';
          r.strip.style.transform = `translateY(${-endIdx * FACE_H}px)`;
          setTimeout(land, 400);
        }, 320);
      }, ms);
    });
  }
}
