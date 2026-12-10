// ==============================================================================
// ICE — a frog standing on the water's surface instead of in it (docs/DESIGN.md twists batch 2).
// Two ways to get there: the Frozen Pond twist (the whole pond is ice: nobody drowns, landings
// slide) and Puff Party (a puffed frog floats; when the puff ends it sinks like any other).
// A frog on the ice is treated like one on the bank (onShore, can fling from there), plus `onIce`
// so the snake leaves it alone, and `slideX/Z` for the slide after a landing.
// ==============================================================================
import { twists } from './Modifiers.js';

/** The hole a whirlpool has broken in the Frozen Pond (r = 0: none). Whirlpool.js keeps it current. */
export const iceHole = { x: 0, z: 0, r: 0 };
/** Its jagged edge: radius multiplier at angle `a`, never inside r so the funnel is always clear of ice. */
export const holeEdge = (a) => 1.06 + 0.035 * Math.sin(a * 7 + 1.3) + 0.025 * Math.sin(a * 13 + 4);
export function inIceHole(x, z) {
  if (!(iceHole.r > 0)) return false;
  const dx = x - iceHole.x, dz = z - iceHole.z;
  return Math.hypot(dx, dz) < iceHole.r * holeEdge(Math.atan2(dz, dx));
}

/** Would a frog coming down on open water land on ice instead of going in? */
export const iceFor = (st) => (twists.k.frozen && !inIceHole(st.pos.x, st.pos.z)) || (twists.k.puffParty && st.puffT > 0);

/** Frozen Pond slide: keep part of the landing speed and glide to a stop. */
export const SLIDE_KEEP = 0.7;   // share of horizontal landing speed that becomes slide
const SLIDE_DRAG = 1.1;          // 1/s, how fast the slide dies (long, ice-like)
const WIND_PUSH = 0.45;          // 1/s of the wind's speed gained per second on the ice (drifts at ~40% of it)

/** Start the slide from the landing velocity (call before the landing zeroes `vel`). */
export function startSlide(st, vx, vz) {
  st.onIce = true;
  const k = twists.k.frozen ? SLIDE_KEEP : 0; // a puffed frog just bobs
  st.slideX = vx * k; st.slideZ = vz * k;
}

/** Per frame for a frog standing on ice: glide, and end the ice when the reason ends. Returns true if it just fell in. */
export function iceStep(st, dt, bounds, wind) {
  if (!st.onIce) return false;
  if (!st.onShore || st.isAirborne || st.inWater || st.padIndex >= 0) { st.onIce = false; return false; }
  if (!twists.k.frozen && !(st.puffT > 0)) { st.onIce = false; st.onShore = false; return true; } // the puff ended: in you go
  if (twists.k.frozen && inIceHole(st.pos.x, st.pos.z)) { st.onIce = false; st.onShore = false; return true; } // the ice broke, or it slid in
  // Wind over a frozen pond: gusts push frogs along the ice (not while they're braced to fling).
  const blown = twists.k.frozen && wind && (wind.x || wind.z) && !st.isPulling;
  if (blown) { st.slideX = (st.slideX || 0) + wind.x * WIND_PUSH * dt; st.slideZ = (st.slideZ || 0) + wind.z * WIND_PUSH * dt; }
  const sp = Math.hypot(st.slideX || 0, st.slideZ || 0);
  if ((blown || sp > 0.05) && !st.isPulling) {
    let nx = st.pos.x + st.slideX * dt, nz = st.pos.z + st.slideZ * dt;
    const d = Math.hypot(nx, nz), R = bounds ? bounds(nx, nz) : Infinity;
    if (d > R) { nx *= R / d; nz *= R / d; st.slideX = st.slideZ = 0; } // bumped the bank
    st.pos.x = nx; st.pos.z = nz;
    const k = Math.exp(-SLIDE_DRAG * dt);
    st.slideX *= k; st.slideZ *= k;
  } else { st.slideX = st.slideZ = 0; }
  return false;
}
