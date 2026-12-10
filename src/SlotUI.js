// ==============================================================================
// SLOT UI — the pond slot machine's screen (rules: Slot.js, the 3D cabinet: Slot3D.js).
// Everything outside this file talks to it through open() / showRemote() / close().
//
//   open(opts)        — interactive: pull the lever, then hold one + respin (coins each time) until Play.
//   showRemote(r, h)  — online friends: spins to the host's result, no buttons.
//   close()
//
// Feel: the lever swings (click it, Pull, or Space), the reels rattle and stop left to right with a clunk, and the last
// reel creeps past a rarer face before settling ("ooh, almost"). A named combo (Jackpots.js)
// bursts a big title card over the machine with a fanfare; a held reel that could still make
// one says which face it needs.
//   onJackpot(jackpot) — set by main.js: runs once the reels land on one (narrator, save).
// ==============================================================================
import { REELS, reelFaces, faceFor, skyFace, isLocked, RESPIN_COST, payoutOf, modeLocked } from './Slot.js';
const lockedFace = (id) => id === 'mode' && modeLocked() ? faceFor('mode', modeLocked()) : reelFaces(id)[0];
import { slotSpin, stopSlotSpin, slotClunk, slotLever, slotWin, slotJackpot } from './Heartbeat.js';
import { jackpotsWith } from './Jackpots.js';
import { Slot3D } from './Slot3D.js';

const REEL_TITLES = { mode: 'Mode', sky: 'Sky', twist: 'Twist' }; // read out by screen readers; the buttons just say Hold
const STOP_MS = [800, 1300, 2000]; // spin length per reel (a locked mode reel doesn't spin)
const PULL_MS = 300; // the lever bottoms out before the reels let go
const RAR_LEVEL = { common: 0, spicy: 1, nasty: 2 };

const CSS = `
/* Pinned from the top, never centred on its contents: what's under the machine comes and goes. The top gap centres
   the tallest state (--mh is the machine, 260px the text and buttons round it). */
.slot { position: fixed; inset: 0; z-index: 40; display: grid; justify-items: center; align-content: start; overflow-y: auto;
  --mh: min(clamp(200px, 56vh, 540px), 88vw); padding: max(16px, calc((100dvh - var(--mh) - 260px) / 2)) 16px 16px;
  background: radial-gradient(ellipse at center, rgba(10,24,14,0.78), rgba(4,10,6,0.92)); }
.slot[hidden] { display: none; }
.slot-card { width: min(720px, 100%); text-align: center; color: #eef6e4; }
.slot-sub { margin: 0 0 4px; opacity: 0.85; font-size: min(16px, 4vw); line-height: 22px; height: 22px; white-space: nowrap; }
.slot-3d { display: block; width: 100%; height: var(--mh); touch-action: manipulation; }
.slot-stage { position: relative; --u: 220px; } /* --u: screen px per model unit, from Slot3D's layout */
/* "translate", not "transform", and an explicit :hover: index.html's global button styles scale on press and repaint on hover. */
.slot-hold { position: absolute; translate: -50% -50%; box-sizing: border-box;
  width: calc(var(--u) * 0.32); height: max(24px, calc(var(--u) * 0.12)); margin-top: -2px; padding: 0; border: 0; border-radius: 999px; cursor: pointer;
  font: 700 max(12px, calc(var(--u) * 0.064))/1 'Fredoka', system-ui; color: #4a210d;
  --face: linear-gradient(#fff8dc, #f2d995 55%, #e3bd6a); --lip: #9a6a24; background: var(--face);
  box-shadow: inset 0 2px 0 rgba(255,255,255,0.85), inset 0 -2px 3px rgba(120,70,10,0.35), 0 4px 0 var(--lip), 0 6px 8px rgba(0,0,0,0.5);
  transition: margin-top 0.08s, box-shadow 0.08s, filter 0.12s; touch-action: manipulation; }
.slot-hold:hover { background: var(--face); }
.slot-hold:hover:not(:disabled) { filter: brightness(1.08); }
.slot-hold:active { transform: none; }
.slot-hold:focus-visible { outline: none; filter: brightness(1.15); } /* no ring: it read as a stray outline */
.slot-hold:active:not(:disabled), .slot-hold.on { margin-top: 1px;
  box-shadow: inset 0 2px 0 rgba(255,255,255,0.7), inset 0 -2px 3px rgba(120,60,0,0.35), 0 2px 0 var(--lip), 0 3px 5px rgba(0,0,0,0.5); }
.slot-hold.on { --face: linear-gradient(#ffe97a, #ffc22e 55%, #f39a12); --lip: #94530a; }
.slot-hold:disabled { filter: saturate(0.5) brightness(0.72); cursor: default; }
.slot-result { min-height: 64px; margin: 8px 0; }
.slot-result b { display: block; font: 700 28px/1.1 'Fredoka', system-ui; color: #b7f24b; }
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
export class SlotUI {
  constructor() {
    const style = el('style'); style.textContent = CSS; document.head.appendChild(style);
    this.root = el('div', 'slot'); this.root.hidden = true; this.root.id = 'slot';
    const card = el('div', 'slot-card');
    this.subEl = card.appendChild(el('p', 'slot-sub', 'Pull the lever to roll this match’s rules'));
    this.machine = new Slot3D({
      onLever: () => this._pull(),
      onLayout: ({ at, unit }) => {
        stage.style.setProperty('--u', `${unit}px`);
        for (const id in at) Object.assign(this.reels[id].hold.style, { left: `${at[id].x * 100}%`, top: `${at[id].y * 100}%` });
      },
    });
    // The Hold buttons sit on the cabinet's lower front panel, one under each reel.
    const stage = card.appendChild(el('div', 'slot-stage'));
    stage.append(this.machine.canvas);
    this.reels = {};
    REELS.forEach((id, i) => {
      const hold = stage.appendChild(el('button', 'slot-hold', 'Hold'));
      hold.style.left = `${30 + i * 20}%`; hold.style.top = '84%'; // until the model loads
      hold.disabled = true;
      hold.addEventListener('click', () => this._toggleHold(id));
      this.reels[id] = { hold };
    });
    this.resultEl = card.appendChild(el('div', 'slot-result'));
    const row = card.appendChild(el('div', 'slot-row'));
    this.pullBtn = row.appendChild(el('button', 'btn-play', 'Pull'));
    this.pullBtn.addEventListener('click', () => this._pull());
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
    this.root.addEventListener('pointerdown', () => this.machine.touch());
    this.busy = false; this.hold = null; this.opts = null;
    this.spinId = 0; // a newer spin, or closing, makes an older one's landing a no-op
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
    this.spinId++; this.busy = false;
    this.root.hidden = false;
    this.machine.show(true);
    this.machine.touch();
    this._holdsOff();
    this.subEl.textContent = 'Pull the lever to roll this match’s rules';
    this.resultEl.innerHTML = '';
    this.machine.leverLive = true; this.pullBtn.hidden = false;
    this.respinBtn.hidden = true; this.playBtn.hidden = true;
    this.noteEl.textContent = ''; this.hintEl.textContent = ''; this._hideJackpot();
    this._lockLook();
    for (const id of REELS) this.machine.setFace(id, (isLocked(id) ? lockedFace(id) : reelFaces(id)[Math.floor(Math.random() * reelFaces(id).length)]).id);
  }

  /** A locked reel (Mode set by a challenge link) is dimmed with a lock; otherwise it spins. */
  _lockLook() {
    for (const id of REELS) {
      const r = this.reels[id], lk = isLocked(id);
      this._holdLabel(id, false);
      this.machine.setLocked(id, lk);
      if (lk) this.machine.setFace(id, lockedFace(id).id);
    }
  }

  /** Online friend: spin to the host's roll (hold = the reel the host kept, if a respin). */
  showRemote(result, hold = null) {
    this.opts = null;
    this._lockLook();
    this.root.hidden = false;
    this.machine.show(true);
    this._holdsOff();
    this.subEl.textContent = 'The host is pulling the lever…';
    this.machine.leverLive = false; this.pullBtn.hidden = true;
    this.respinBtn.hidden = true; this.playBtn.hidden = true;
    this.noteEl.textContent = 'Waiting for the host to start…';
    this.hintEl.textContent = ''; this._hideJackpot();
    this.resultEl.innerHTML = '';
    this._spinTo(result, hold, () => this._showResult(result));
  }

  close() {
    this.spinId++; this.busy = false; stopSlotSpin();
    this.root.hidden = true; this.opts = null; this._hideJackpot();
    this.machine.show(false);
  }

  _pull() {
    if (this.busy || !this.opts || this.opts.state.result) return;
    this.machine.leverLive = false; this.pullBtn.hidden = true;
    const result = this.opts.state.spin();
    this.opts.onResult?.(result, null);
    this._spinTo(result, null, () => this._afterSpin());
  }

  /** The held reel stays held afterwards, so a player can keep hunting with it. */
  _respin() {
    const { state, noRespin } = this.opts ?? {};
    if (this.busy || noRespin || !state?.canRespin(this.opts.coins())) return;
    if (!this.opts.charge(RESPIN_COST)) return;
    this._hideJackpot();
    const result = state.respin(this.hold);
    this.opts.onResult?.(result, this.hold);
    this._holdsOff(this.hold);
    this.resultEl.innerHTML = ''; this.hintEl.textContent = '';
    this.respinBtn.hidden = this.playBtn.hidden = true;
    this._spinTo(result, this.hold, () => this._afterSpin());
  }

  _play() {
    if (this.busy || !this.opts?.state.result) return;
    const { onPlay, state } = this.opts;
    this.close();
    onPlay?.(state.result);
  }

  _toggleHold(id) {
    if (this.busy || !this.opts || this.opts.noRespin || !this.opts.state.result || isLocked(id)) return;
    this.hold = this.hold === id ? null : id;
    this._refreshControls();
  }

  _afterSpin() {
    const { state, noRespin } = this.opts; // noRespin: a friend's challenge, these exact rules
    this._showResult(state.result);
    this.subEl.textContent = noRespin ? 'Challenge rules: no respin. Beat that score!'
      : 'Play these rules, or hold a reel and respin';
    this.playBtn.hidden = false;
    this.respinBtn.hidden = !!noRespin;
    this._refreshControls();
  }

  _refreshControls() {
    const { state, coins, noRespin } = this.opts;
    for (const id of REELS) {
      const h = this.reels[id].hold;
      h.disabled = !!noRespin || isLocked(id);
      h.classList.toggle('on', this.hold === id);
      this._holdLabel(id, this.hold === id);
    }
    this.respinBtn.disabled = !state.canRespin(coins());
    this._refreshHint();
    this.noteEl.textContent = noRespin ? ''
      : coins() < RESPIN_COST ? `Respin needs ${RESPIN_COST} 🪙 (you have ${coins()})`
      : `You have ${coins().toLocaleString()} 🪙`;
  }

  /** Grey the Hold buttons out (nothing to hold yet, or spinning); `held` stays pushed in. */
  _holdsOff(held = null) {
    for (const id of REELS) {
      const { hold } = this.reels[id];
      hold.disabled = true;
      hold.classList.toggle('on', id === held);
      this._holdLabel(id, id === held);
    }
  }

  _holdLabel(id, held) {
    const b = this.reels[id].hold, lk = isLocked(id);
    b.textContent = lk ? '🔒' : held ? 'Held' : 'Hold';
    b.setAttribute('aria-label', `${lk ? 'Locked' : held ? 'Held' : 'Hold'} ${REEL_TITLES[id]}`);
  }

  _showResult(result) {
    const pay = payoutOf(result);
    const tw = faceFor('twist', result.twist), sky = skyFace(result);
    const combo = result.sky === 'clear' ? tw.name : `${sky.name} + ${tw.name}`;
    const jp = pay.jackpot;
    this.resultEl.innerHTML = jp
      ? `<b class="jp">${jp.hard ? '⚠️' : '🎰'} ${jp.name}</b><span>${combo}. ${jp.blurb}</span><br>`
        + `<span class="slot-pay pop jp">${jp.hard ? 'Hazard pay' : 'Jackpot'} · coins ×${pay.payout}</span>`
      : `<b>${combo}</b>`
        + `<span class="slot-pay pop ${pay.rarity}">${pay.label} · coins ×${pay.payout}</span>`;
    this.machine.celebrate(!!jp);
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
   * held, name the faces worth holding. A respin always changes the
   * twist, so a held Sky can't land the twist already showing.
   */
  _refreshHint() {
    const { state } = this.opts;
    if (!state.result || this.opts.noRespin || payoutOf(state.result).jackpot) { this.hintEl.textContent = ''; return; }
    const options = (reel) => jackpotsWith(reel, state.result[reel])
      .filter(o => !(reel === 'sky' && o.need === state.result.twist));
    const name = (reel, id) => faceFor(reel, id).name;
    if (this.hold) {
      const other = this.hold === 'sky' ? 'twist' : 'sky';
      const opts = options(this.hold);
      this.hintEl.textContent = opts.length
        ? `🎰 Jackpot chance! ${opts.map(o => `${name(other, o.need)} makes ${o.jackpot.name}`).join(' · ')}`
        : '';
      return;
    }
    const hot = ['sky', 'twist'].filter(r => options(r).length);
    this.hintEl.textContent = hot.length
      ? `🎰 Hold ${hot.map(r => name(r, state.result[r])).join(' or ')} to hunt a jackpot`
      : '';
  }

  /** Pull the lever and spin every unheld, unlocked reel to `result`, stopping left to right. */
  _spinTo(result, hold, done) {
    const spin = ++this.spinId;
    this.busy = true;
    this.machine.pull(); slotLever();
    if (hold) this.machine.setFace(hold, faceFor(hold, result[hold]).id); // a late-joining friend missed it
    // A friend's first spin can arrive before the model has loaded.
    this.machine.ready.then(() => {
      if (spin !== this.spinId) return;
      slotSpin(PULL_MS / 1000);
      const jobs = REELS.map((id, i) => {
        if (isLocked(id) || id === hold) return null;
        return this.machine.spin(id, faceFor(id, result[id]).id, {
          ms: STOP_MS[i], delay: PULL_MS, tease: i === REELS.length - 1,
          isRare: (f) => faceFor(id, f).rarity === 'nasty',
        }).then(() => { if (spin === this.spinId) slotClunk(); });
      });
      Promise.all(jobs).then(() => {
        if (spin !== this.spinId) return;
        this.busy = false;
        done();
      });
    });
  }
}
