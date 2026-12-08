// PERF LOG — debug tool for chasing hitches (Debug tab, or ?perf in the URL to start it on).
// Watches the WebGL context for the two classic mid-game stalls, shader programs being
// built and textures being uploaded, and logs every slow frame with what happened in it.
// A small badge (fps, worst frame, hitch count) sits at the bottom centre while it runs.

const SLOW_MS = 25;      // a frame longer than this is logged as a hitch
const MIN_TEX = 64;      // skip tiny uploads (skinned-mesh bone textures appear as 8x8..16x16)
const MAX_EVENTS = 200;

export function installPerfLog(renderer, { logEl, toggleBtn, copyBtn, context = () => '' }) {
  const gl = renderer.getContext();
  let on = false, patched = false;
  let frame = { links: 0, uploads: [] };
  const events = [];
  let last = 0, hitches = 0, worst = 0, links = 0, uploads = 0, fpsFrames = 0, fpsT = 0, fps = 0;

  const badge = document.createElement('div');
  badge.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:6px;z-index:99;font:11px/1.3 ui-monospace,Menlo,monospace;' +
    'color:#d8f5b0;background:rgba(0,0,0,0.6);padding:4px 7px;border-radius:6px;pointer-events:none;display:none;white-space:pre;';
  document.body.appendChild(badge);

  function patch() {
    if (patched) return;
    patched = true;
    const link = gl.linkProgram;
    gl.linkProgram = function (p) { if (on) frame.links++; return link.call(this, p); };
    const size = (a) => {
      const src = a[a.length - 1];
      return src && typeof src === 'object' && 'width' in src && !ArrayBuffer.isView(src) ? [src.width, src.height] : [a[3], a[4]];
    };
    const tex = gl.texImage2D;
    gl.texImage2D = function (...a) {
      if (on) { const [w, h] = size(a); if (w >= MIN_TEX || h >= MIN_TEX) frame.uploads.push(`${w}x${h}`); }
      return tex.apply(this, a);
    };
    const store = gl.texStorage2D;
    gl.texStorage2D = function (...a) {
      if (on && (a[3] >= MIN_TEX || a[4] >= MIN_TEX)) frame.uploads.push(`${a[3]}x${a[4]}`);
      return store.apply(this, a);
    };
  }

  const push = (e) => { events.push(e); if (events.length > MAX_EVENTS) events.shift(); };

  function tick(now) {
    if (!on) return;
    requestAnimationFrame(tick);
    const dt = last ? now - last : 0;
    last = now;
    // A backgrounded tab pauses rAF: that gap is not a hitch.
    const slow = dt > SLOW_MS && dt < 3000 && !document.hidden;
    if (slow) { hitches++; worst = Math.max(worst, dt); }
    links += frame.links; uploads += frame.uploads.length;
    if (slow || frame.links || frame.uploads.length) {
      const what = [];
      if (frame.links) what.push(`${frame.links} shader${frame.links > 1 ? 's' : ''}`);
      if (frame.uploads.length) what.push(`tex ${frame.uploads.slice(0, 4).join(' ')}${frame.uploads.length > 4 ? ` +${frame.uploads.length - 4}` : ''}`);
      push({ dt: Math.round(dt), at: context(), what: what.join(', ') });
    }
    frame = { links: 0, uploads: [] };
    fpsFrames++;
    if (now - fpsT >= 500) {
      fps = Math.round(fpsFrames * 1000 / (now - fpsT)); fpsFrames = 0; fpsT = now;
      render();
    }
  }

  function render() {
    const info = renderer.info;
    badge.textContent = `${fps} fps  worst ${Math.round(worst)}ms  hitches ${hitches}  shaders ${links}  tex ${uploads}`;
    if (!logEl) return;
    const head =
      `fps ${fps}   hitches (>${SLOW_MS}ms) ${hitches}   worst ${Math.round(worst)}ms\n` +
      `shaders built ${links}   textures uploaded ${uploads}\n` +
      `programs ${info.programs?.length ?? 0}   gpu textures ${info.memory.textures}   geometries ${info.memory.geometries}\n` +
      `draw calls ${info.render.calls}   triangles ${info.render.triangles.toLocaleString()}\n`;
    const rows = events.slice(-14).reverse().map(e => `${String(e.dt).padStart(5)}ms  ${e.at.padEnd(9)} ${e.what}`);
    logEl.textContent = head + (rows.length ? '\n' + rows.join('\n') : '\n(no hitches yet)');
  }

  function reset() { events.length = 0; hitches = 0; worst = 0; links = 0; uploads = 0; render(); }

  function setOn(v) {
    on = v;
    if (on) { patch(); last = 0; fpsT = performance.now(); fpsFrames = 0; requestAnimationFrame(tick); }
    badge.style.display = on ? '' : 'none';
    if (logEl) logEl.style.display = on ? '' : 'none';
    if (toggleBtn) toggleBtn.textContent = on ? 'Perf log: on (click to stop)' : 'Perf log: off';
    if (on) render();
  }

  toggleBtn?.addEventListener('click', () => setOn(!on));
  copyBtn?.addEventListener('click', (e) => {
    const info = renderer.info;
    navigator.clipboard?.writeText(JSON.stringify({
      ua: navigator.userAgent, dpr: devicePixelRatio, pixelRatio: renderer.getPixelRatio(),
      hitches, worst: Math.round(worst), shadersBuilt: links, texturesUploaded: uploads,
      programs: info.programs?.length, textures: info.memory.textures, geometries: info.memory.geometries,
      calls: info.render.calls, triangles: info.render.triangles, events,
    }, null, 2));
    e.target.textContent = 'Copied!';
    setTimeout(() => (e.target.textContent = 'Copy perf log'), 1200);
  });
  if (logEl) logEl.style.display = 'none';
  if (new URLSearchParams(location.search).has('perf')) setOn(true);
  return { setOn, reset, events };
}
