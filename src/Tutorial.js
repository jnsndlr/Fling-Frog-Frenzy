// ==============================================================================
// TUTORIAL — the first-time walkthrough, offered the first time Play is pressed (and from Help).
// Fling to a marked pad → eat 3 bugs → tongue lash → stomp a sitting rival → 30 s practice
// round against that rival on Easy. A calm pond: no clock until the practice, no hazards.
// main.js sets the match up and reports lashes, stomps and the practice buzzer.
// ==============================================================================
import * as THREE from 'three';
import { FAIRNESS } from './Fairness.js';

export const TUTORIAL = { practiceSeconds: 30, eat: 3, pause: 1.3, targetNear: 6, targetFar: 13 };
const KEY = 'fff.tutorialDone';
export const tutorialSeen = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return true; } };
export const markTutorialSeen = () => { try { localStorage.setItem(KEY, '1'); } catch { /* storage blocked */ } };

const touch = () => matchMedia('(pointer: coarse)').matches;
const STEPS = [
  { id: 'fling', title: 'Fling!', text: () => 'Drag back from your frog and let go. Land on the glowing pad.' },
  { id: 'eat', title: 'Eat up', text: () => `Land near bugs and your tongue snaps them up. Eat ${TUTORIAL.eat}.` },
  { id: 'lash', title: 'Tongue lash', text: () => `${touch() ? 'Tap the Tongue button' : 'Press Space'} with a bug nearby. It reaches further, even in mid-air.` },
  { id: 'stomp', title: 'Stomp', text: () => 'Fling onto Brutus. He drops the bugs he hasn\'t swallowed yet.' },
  { id: 'practice', title: 'Practice round', text: () => `${TUTORIAL.practiceSeconds} seconds. Eat more bugs than Brutus!` },
];

export class Tutorial {
  /** `ctx` = { scene, lilyPads, frog(), fc(), bugs(), rivals(), addArrow(t), startPractice() } */
  constructor(ctx) {
    this.ctx = ctx;
    this.active = false;
    this.step = -1;
    this.arrowPos = new THREE.Vector3();
    this.arrowOn = false;
    this.el = document.getElementById('coach');
    this.stepEl = document.getElementById('coachStep');
    this.titleEl = document.getElementById('coachTitle');
    this.textEl = document.getElementById('coachText');
    this.skipEl = document.getElementById('coachSkip');
    this.doneEl = document.getElementById('coachDone');
  }

  get id() { return STEPS[this.step]?.id; }
  /** The round clock only runs during the practice round. */
  get timed() { return this.id === 'practice' && !this.finished; }

  start() {
    this.active = true; this.finished = false; this.eaten = 0; this.wait = 0; this.tries = 0;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.95, 48),
      new THREE.MeshBasicMaterial({ color: 0xffe14a, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.visible = false;
    this.ctx.scene.add(this.ring);
    this.arrow ??= this.ctx.addArrow({ pos: this.arrowPos, color: '#ffe14a', label: '⭐', big: true, active: () => this.arrowOn });
    document.body.classList.add('tutorial');
    this.el.hidden = false;
    this._enter(0);
  }

  _enter(i) {
    this.step = i; this.wait = 0; this.arrowOn = false; this.ring.visible = false;
    const s = STEPS[i];
    this.stepEl.textContent = `Step ${i + 1} of ${STEPS.length}`;
    this.titleEl.textContent = s.title;
    this.textEl.textContent = s.text();
    this.el.classList.remove('good'); void this.el.offsetWidth;
    this.lastBugs = this.ctx.fc().bugsEaten;
    if (s.id === 'fling') this.pad = this._pickPad();
    const bot = this.ctx.rivals().bots[0];
    if (s.id === 'stomp') {
      bot.deathX = this.ctx.frog().pos.x; bot.deathZ = this.ctx.frog().pos.z; // drop him in right by you
      this.ctx.rivals()._respawn(bot, this.ctx.frog());
      for (let n = bot.fc.mouth.length; n < 5; n++) bot.fc.eatBug(bot.fc.bugMass);
    }
    if (s.id === 'practice') { bot.dummy = false; this.ctx.startPractice(); }
  }

  /** Step done: a beat of "Nice!", then the next one. */
  _pass() {
    if (this.wait > 0) return;
    this.wait = TUTORIAL.pause;
    this.arrowOn = false; this.ring.visible = false;
    this.titleEl.textContent = 'Nice!';
    this.el.classList.add('good');
  }

  _pickPad() {
    const f = this.ctx.frog(), pads = this.ctx.lilyPads.pads;
    let best = -1, bestS = -Infinity;
    pads.forEach((p, i) => {
      if (i === f.padIndex || p.underTimer > 0 || p.swallowed || p.sinking) return;
      const dx = p.x - f.pos.x, dz = p.z - f.pos.z, d = Math.hypot(dx, dz);
      const off = d < TUTORIAL.targetNear ? TUTORIAL.targetNear - d : Math.max(0, d - TUTORIAL.targetFar);
      const ahead = (dx * Math.sin(f.yaw) + dz * Math.cos(f.yaw)) / (d || 1); // in view, in front of you
      const s = p.r + ahead * 2 - off * 3;
      if (s > bestS) { best = i; bestS = s; }
    });
    return best;
  }

  lashed() { if (this.active && this.id === 'lash') this._pass(); }
  /** Space / the Tongue button, whether or not it caught anything: the auto-tongue often gets there first, so 3 tries count. */
  tried() { if (this.active && this.id === 'lash' && ++this.tries >= 3) this._pass(); }
  stomped() { if (this.active && this.id === 'stomp') this._pass(); }

  update(dt, time) {
    if (!this.active || this.finished) return;
    if (this.wait > 0) { if ((this.wait -= dt) <= 0) this._enter(this.step + 1); return; }
    const f = this.ctx.frog(), fc = this.ctx.fc();
    const gained = Math.max(0, fc.bugsEaten - this.lastBugs);
    this.lastBugs = fc.bugsEaten;
    if (this.id === 'fling') {
      let p = this.ctx.lilyPads.pads[this.pad];
      if (!p || p.underTimer > 0 || p.swallowed) p = this.ctx.lilyPads.pads[this.pad = this._pickPad()];
      if (!p) return;
      this.ring.visible = this.arrowOn = true;
      this.ring.position.set(p.x, this.ctx.lilyPads.surfaceY(this.pad) + 0.2, p.z);
      this.ring.scale.setScalar(p.r * (1 + 0.08 * Math.sin(time * 5)));
      this.arrowPos.copy(this.ring.position);
      if (f.padIndex === this.pad && !f.isAirborne && !f.inWater) this._pass();
    } else if (this.id === 'eat') {
      this.eaten += gained;
      this.textEl.textContent = `${STEPS[this.step].text()} (${Math.min(this.eaten, TUTORIAL.eat)}/${TUTORIAL.eat})`;
      this._pointAtBug();
      if (this.eaten >= TUTORIAL.eat) this._pass();
    } else if (this.id === 'lash') {
      this._pointAtBug();
    } else if (this.id === 'stomp') {
      const bot = this.ctx.rivals().bots[0];
      bot.fc.mouth.fill(FAIRNESS.digestTime); // he never finishes swallowing, so there's always something to knock loose
      this.arrowOn = !bot.inWater;
      this.arrowPos.copy(bot.pos);
    }
  }

  _pointAtBug() {
    const f = this.ctx.frog();
    let best = null, bestD = Infinity;
    for (const b of this.ctx.bugs()?.bugs ?? []) {
      if (!b.alive || b.dormant) continue;
      const d = b.mesh.position.distanceToSquared(f.pos);
      if (d < bestD) { best = b; bestD = d; }
    }
    this.arrowOn = !!best;
    if (best) this.arrowPos.copy(best.mesh.position);
  }

  /** The practice buzzer: the closing card. */
  finish(mine, theirs) {
    this.finished = true; this.arrowOn = false; this.ring.visible = false;
    this.stepEl.textContent = 'Tutorial done';
    this.titleEl.textContent = mine > theirs ? 'You win!' : mine === theirs ? 'A tie!' : 'Brutus got you';
    this.textEl.textContent = `You ate ${mine}, Brutus ate ${theirs}. A real match is 3 rounds of 90 seconds.`;
    this.skipEl.hidden = true; this.doneEl.hidden = false;
    this.el.classList.add('done');
  }
}
