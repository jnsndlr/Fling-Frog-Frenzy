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

export function applyFields(obj, data) {
  if (!data) return;
  for (const [k, v] of Object.entries(data)) obj[k] = dec(v, obj[k]);
}
