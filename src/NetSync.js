// Online play: copy a hazard's state between the host and friends.
// encodeFields takes every plain field of an object: numbers, strings, booleans, nulls,
// Vector3s, and plain objects made of those (two levels deep). applyFields writes them back.
// The friend's copy keeps animating between snapshots; each snapshot pulls it back in line
// with the host. Callbacks (on*), arrays and three.js objects (meshes, skins...) are left alone.
import * as THREE from 'three';

// time / uniforms are shared shader-uniform objects: replacing them would unhook the shaders.
const SKIP = new Set(['pond', 'root', 'reeds', 'pads', 'viewer', 'light', 'prey', 'time', 'uniforms']);
const r3 = (v) => Math.round(v * 1000) / 1000;

function enc(v, depth) {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? r3(v) : undefined;
  if (typeof v !== 'object') return undefined;
  if (v.isVector3) return { v3: [r3(v.x), r3(v.y), r3(v.z)] };
  if (depth > 0 && v.constructor === Object) {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      const e = enc(x, depth - 1);
      if (e === undefined) return undefined; // holds something we can't send: skip the whole field
      o[k] = e;
    }
    return { o };
  }
  return undefined;
}

function dec(v, current) {
  if (v === null || typeof v !== 'object') return v;
  if (v.v3) {
    if (current?.isVector3) return current.set(v.v3[0], v.v3[1], v.v3[2]);
    return new THREE.Vector3(v.v3[0], v.v3[1], v.v3[2]);
  }
  const o = {};
  for (const [k, x] of Object.entries(v.o)) o[k] = dec(x, null);
  return o;
}

export function encodeFields(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SKIP.has(k) || k.startsWith('on')) continue;
    const e = enc(v, 2);
    if (e !== undefined) out[k] = e;
  }
  return out;
}

// Friend side: position and heading fields ease toward the host instead of jumping, so a
// hazard that drifted a little between snapshots glides back in line. Big gaps still snap.
const EASE = new Set(['pos', 'yaw', 'pitch']);

/** Write snapshot fields into obj. Pass an `ease` Map (and call stepEase every frame) to glide small corrections. */
export function applyFields(obj, data, ease) {
  if (!data) return;
  for (const [k, v] of Object.entries(data)) {
    const cur = obj[k];
    if (ease && EASE.has(k)) {
      let err = null;
      if (v?.v3 && cur?.isVector3) {
        const e = [v.v3[0] - cur.x, v.v3[1] - cur.y, v.v3[2] - cur.z];
        if (e[0] * e[0] + e[1] * e[1] + e[2] * e[2] < 9) err = e;
      } else if (typeof v === 'number' && typeof cur === 'number') {
        let e = v - cur;
        e = Math.atan2(Math.sin(e), Math.cos(e)); // yaw/pitch: the short way round
        if (Math.abs(e) < 1.5) err = [e];
      }
      let m = ease.get(obj);
      if (!m) ease.set(obj, m = {});
      if (err) { m[k] = err; continue; }
      delete m[k];
    }
    obj[k] = dec(v, cur);
  }
}

/** Feed in a share of each pending correction (see applyFields). */
export function stepEase(ease, dt) {
  const f = 1 - Math.exp(-12 * dt);
  for (const [obj, m] of ease) {
    for (const [k, e] of Object.entries(m)) {
      const cur = obj[k];
      if (e.length === 3 && cur?.isVector3) { cur.x += e[0] * f; cur.y += e[1] * f; cur.z += e[2] * f; }
      else if (e.length === 1 && typeof cur === 'number') obj[k] = cur + e[0] * f;
      else { delete m[k]; continue; }
      for (let i = 0; i < e.length; i++) e[i] *= 1 - f;
    }
  }
}
