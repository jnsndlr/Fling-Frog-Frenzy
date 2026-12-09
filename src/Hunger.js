// ==============================================================================
// HUNGER — the Hungry twist (docs/DESIGN.md twists batch 2), Classic only.
// Every frog has 3 lives for the round. Eat nothing for HUNGER.limit seconds and you lose one (a
// growl, a short stun); any death (drown, bass, hawk...) costs one too. Out of lives you sit the
// round out (the same out-state Hawk-Potato uses); the next round everyone is back with 3.
// State lives on the frog states: st.lives, st.out, st.hungerT.
// ==============================================================================
export const HUNGER = { limit: 15, lives: 3, stun: 1.2 };

export class Hunger {
  constructor() {
    this.active = false; this.views = [];
    this.onLife = null;  // (view, left, why: 'hunger' | 'death')
    this.onOut = null;   // (view)
    this.el = document.createElement('div');
    this.el.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:4;display:none;pointer-events:none;'
      + 'font:700 18px/1 Fredoka,system-ui,sans-serif;color:#fff;text-align:center;text-shadow:0 2px 6px rgba(0,0,0,.6)';
    this.el.innerHTML = '<div class="hg-l" style="letter-spacing:4px"></div>'
      + '<div style="margin:6px auto 0;width:170px;height:10px;border-radius:6px;background:rgba(0,0,0,.45);overflow:hidden"><i class="hg-b" style="display:block;height:100%;width:0;background:#7ee04a"></i></div>';
    document.body.appendChild(this.el);
    this._l = this.el.querySelector('.hg-l'); this._b = this.el.querySelector('.hg-b'); this._shown = '';
  }

  start(views) {
    this.active = true; this.views = views;
    for (const v of views) this._reset(v.state, v.fc);
    this.el.style.display = 'block';
  }
  /** Round start / mode off: everyone back in (call before respawning the frogs). */
  stop() {
    for (const v of this.views) this._reset(v.state, v.fc);
    this.active = false; this.el.style.display = 'none';
  }
  _reset(s, fc) { s.lives = HUNGER.lives; s.out = false; s.hungerT = 0; s.hAte = fc?.bugsEaten ?? 0; s.hGone = false; }

  /** Per frame (host / offline). */
  update(dt) {
    if (!this.active) return;
    for (const v of this.views) {
      const s = v.state;
      if (s.out) { s.eaten = true; s.respawnT = Infinity; s.inWater = false; if (!s.carried && s.root) s.root.visible = false; continue; }
      const gone = !!(s.eaten || s.inWater || s.carried);
      if (gone && !s.hGone) { s.hGone = true; s.hungerT = 0; this._lose(v, 'death'); if (s.out) continue; }
      else if (!gone) s.hGone = false;
      const n = v.fc?.bugsEaten ?? 0;
      if (n > s.hAte) s.hungerT = 0;       // ate something
      s.hAte = n;                          // (a stomp that robs the mouth just moves the baseline down)
      if (gone) continue;
      s.hungerT += dt;
      if (s.hungerT >= HUNGER.limit) { s.hungerT = 0; this._lose(v, 'hunger'); }
    }
    const me = this.views[0]?.state;
    if (me) {
      const l = me.out ? '💀' : '❤️'.repeat(Math.max(0, me.lives ?? 0));
      if (l !== this._shown) { this._shown = l; this._l.textContent = l; }
      const f = Math.min(1, (me.hungerT ?? 0) / HUNGER.limit);
      this._b.style.width = (f * 100).toFixed(0) + '%';
      this._b.style.background = f > 0.7 ? '#ff5a3c' : f > 0.4 ? '#ffc93c' : '#7ee04a';
    }
  }

  _lose(v, why) {
    const s = v.state;
    s.lives = Math.max(0, (s.lives ?? HUNGER.lives) - 1);
    if (why === 'hunger' && s.lives > 0) s.stunT = Math.max(s.stunT || 0, HUNGER.stun);
    this.onLife?.(v, s.lives, why);
    if (s.lives <= 0) { s.out = true; s.eaten = true; s.respawnT = Infinity; this.onOut?.(v); }
  }
}
