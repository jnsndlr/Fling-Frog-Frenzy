import * as THREE from 'three';

// ==============================================================================
// LILY PADS — seeded, randomly sized pad field for the pond.
//
// Layout strategy (four passes, all in meters on the XZ plane):
//   1. Trails    — a few wandering paths branch out from the spawn pad. Every
//                  step is inside fling reach, so there's always a route across.
//   2. Clumps    — a handful of tight huddles of 3–6 pads for brawl hot-spots.
//   3. Fill      — blue-noise (Poisson-disk) scatter over the whole pond, so
//                  coverage is even: no big empty lakes, no accidental piles.
//   4. Stitching — any pad left out of reach of the rest gets a stepping-stone
//                  pad dropped halfway toward its nearest neighbour.
// The total count falls out of the passes (it varies per seed); `density`
// scales the fill pass to push it up or down.
// ==============================================================================

const TAU = Math.PI * 2;

export const PAD_DEFAULTS = {
  seed: 1,
  radiusMin: 1.725,    // pad radius range (m) → ~3.5–5.7 m across
  radiusMax: 2.85,
  gap: 0.96,           // minimum water between two pad rims (m)
  reach: 10.4,          // max rim-to-rim hop a trail/stitch allows (fling is ~16 m)
  trails: 3,
  trailSteps: 9,
  clumps: 7,
  clumpMin: 3,
  clumpMax: 6,
  fillSpacing: 12,     // Poisson-disk centre spacing for the fill pass (m)
  density: 1.0,        // 0.5–1.5: scales how many fill pads are kept
  shoreMargin: 2.0,    // keep pad rims this far inside the shoreline
  spawn: { x: 0, z: 0 },
  // Buoyancy: a pad holds `capacityPerArea · r²` mass before it's overloaded.
  // Tuned so a baseline frog (mass 1) sits at ~35% load on the smallest pad.
  capacityPerArea: 1.0,
  // Float physics (sink is metres BELOW the pad's floating height, + = down).
  restSinkAtFull: 0.07,  // resting dip at 100% load; scales linearly below that
  springK: 70,           // pad bob spring stiffness
  springDamp: 9,         // pad bob damping
  impactScale: 0.035,    // landing impulse → downward pad velocity (per mass·m/s / capacity)
  sinkDepth: 0.4,        // sink at which a pad is fully under and drops its riders
  baseSinkRate: 0.6,     // m/s at 2× overload (before exponent / cap)
  sinkExponent: 1.5,     // rate = baseSinkRate · (L − 1)^exp
  minSinkTime: 1.0,      // rate is capped so going under always takes ≥ this long
  recoverRate: 0.5,      // m/s a sinking pad rises once unloaded
  noReturn: 0.6,         // fraction of sinkDepth: past it an overloaded pad rips and goes under
  ripGrace: 0.5,         // seconds a ripped pad takes to go under (riders' window to hop off)
  resurfaceDelay: 2.5,   // seconds a sunk pad stays under before popping back
  // Stone pads (lava theme, scaled by padStone): standing heats the rock; at full heat it crumbles.
  heatTime: 1.5,         // seconds of standing (or tongue-tethered) from cold to white-hot
  burnGrace: 0.5,        // seconds a white-hot stone holds before it burns through (riders' window to jump)
  coolRate: 0.3,         // heat lost per second while nobody stands on it
  crumbleRegrow: 6.5,    // seconds before a fresh stone pad replaces a crumbled one
  burnRegrow: 2.2,       // eruption: seconds from a leaf burning up to its stone pad growing back
  // Bending (vertex-shader dent around each rider; up to 2 riders per pad).
  bendDepth: 0.14,       // dent depth (m) at 100% load
  bendK: 90,             // dent spring stiffness (wobble after landings)
  bendDamp: 7,
  bendImpact: 0.05,      // landing impulse → dent velocity
  // Drift: landings shove pads across the water; pads bump each other like billiard balls.
  pushScale: 0.5,        // frog horizontal momentum → pad velocity (scaled by frog/pad mass)
  waterDrag: 0.9,        // 1/s exponential slowdown
  restitution: 0.8,      // pad-pad / shore bounciness
  maxDrift: 6,           // m/s cap
};
const MAX_CONTACTS = 2;
const CELL_SIZE = 28;
const LOD_DISTANCE = 45;
const LOD_HYSTERESIS = 3;
const padMatrix = new THREE.Matrix4();
const padPosition = new THREE.Vector3(), padScale = new THREE.Vector3();
const padRotation = new THREE.Quaternion();
const swellTilt = new THREE.Quaternion();
const tiltAngles = new THREE.Euler();
const swellGradient = [0, 0];
const batchBounds = new THREE.Box3();

export class LilyPads {
  constructor(pond, opts = {}) {
    this.pond = pond;
    this.opts = { ...PAD_DEFAULTS, ...opts };
    this.group = new THREE.Group();
    this.group.name = 'LilyPads';
    this.pads = [];
    this.crumbled = []; // pad indices that crumbled this step (stone pads)
    this.burned = [];   // pad indices that went up in flames this step (eruption)
    this.tethered = []; // pad indices a frog is pulling back from (tongue still attached): they keep heating
    this.pendingBurn = []; // queued by burnPad(); applied in the next step()
    this.anyStone = false;
    this.sizeMul = 1;   // twists: × every pad's radius (Tiny Pads)
    this.weightMul = 1; // twists: × how hard frogs press on pads (Fat Frogs)
    this.crownPad = -1; // King of the Pad: the golden pad (never burns; KingOfPad.js sets pad.drain to sink it)
    this.regenerate();
  }

  /** Twists: scale every pad's radius by k (buoyancy scales linearly, so smaller pads are touchier). */
  current = 0; // m/s of circulating current (Drifting Pads)
  setSizeMul(k) {
    this.sizeMul = k;
    for (const pad of this.pads) {
      pad.r = pad.baseR * k;
      pad.capacity = this.opts.capacityPerArea * pad.baseR * pad.baseR * k;
    }
  }

  regenerate(overrides = {}) {
    Object.assign(this.opts, overrides);
    this.pads = generatePadLayout(this.pond, this.opts);
    for (const pad of this.pads) {
      pad.baseR = pad.r;   // layout radius; pad.r = baseR × sizeMul (Tiny Pads)
      pad.r = pad.baseR * this.sizeMul;
      pad.capacity = this.opts.capacityPerArea * pad.baseR * pad.baseR * this.sizeMul;
      pad.load = 0;        // total mass resting on the pad this frame
      pad.loadRatio = 0;   // load / capacity  (>1 = overloaded, will sink)
      pad.contacts = [];   // [{ x, z, mass }] in pad-local space (for bending later)
      pad.sink = 0;        // current dip below floating height (m)
      pad.sinkVel = 0;
      pad.sinking = false; // overloaded and on its way under
      pad.underTimer = 0;  // >0 while fully submerged (no riders allowed)
      pad.ripT = 0;        // >0 while a ripped pad goes under (the riders' grace window)
      pad.swallowed = false; // eaten by the bass; regrows when underTimer runs out
      pad.shrink = 1;      // visual scale 0..1 (0 = gone down the bass's throat)
      pad.fold = 0;        // 0 = flat disc, 1 = closed dumpling pouch (wrapped around its rider)
      pad.dent = 0;        // current dent amount (m), springs toward load target
      pad.dentVel = 0;
      pad.bendPts = [];    // last known contact points; kept so the dent relaxes in place
      pad.burnT = 0;       // >0 while a white-hot stone counts down burnGrace to burning through
      pad.heat = 0;        // stone pads: 0 cold .. 1 crumbles (lava theme only)
      pad.nest = 0;        // Stash Smash: 1 / 2 = a team's nest pad (StashSmash.js; never sinks, burns or turns to rock)
      pad.stone = 0;       // per-pad stone (eruption: lava burnt the leaf, a rock regrew); max'd with uPadStone
      pad.lavaT = 0;       // eruption: seconds the lava front has been under this pad
      // Set later by drift / the bass / the whirlpool. Start them as numbers so V8 keeps them as
      // unboxed doubles: a field first seen as undefined allocates a heap number on every write.
      pad.vx = 0; pad.vz = 0; pad.bob = 0; pad.lift = 0; pad.sinkFrom = 0;
      pad.wy = 0; pad.wtx = 0; pad.wtz = 0;
      pad.ambRippleT = -1; // PadRipples' ambient-ring timer (-1 = not started)
    }
    this.anyStone = false;
    this.pendingBurn.length = 0;
    this._buildMeshes();
    return this.pads;
  }

  /**
   * The bass is coming for pad i. While `swallowed`, the bass drives pad.fold / .shrink / .lift
   * directly; the pad stays solid (riders keep standing) until hide(i) when the jaw shuts.
   */
  markSwallowing(i) {
    const pad = this.pads[i];
    if (!pad) return;
    pad.swallowed = true;
    pad.fold = 0; pad.shrink = 1; pad.lift = 0;
  }
  /** Jaw shut: the pad is gone (no riders) until release(). */
  hide(i) { const pad = this.pads[i]; if (pad) pad.underTimer = Infinity; }
  /** Bass is back under: regrow pad i after `delay` seconds. */
  release(i, delay = 1) {
    const pad = this.pads[i];
    if (!pad) return;
    pad.sinking = false; pad.sink = 0; pad.sinkVel = 0; pad.ripT = 0;
    pad.shrink = 0;
    pad.underTimer = delay;
  }

  /** Index of the pad whose disc contains world (x, z), or -1 for open water. */
  padAt(x, z, margin = 0) {
    let best = -1, bestD = Infinity;
    for (let i = 0; i < this.pads.length; i++) {
      const p = this.pads[i];
      if (p.underTimer > 0) continue;
      const dx = x - p.x, dz = z - p.z, d = Math.sqrt(dx * dx + dz * dz); // (Math.hypot allocates: hot path)
      if (d <= p.r + margin && d - p.r < bestD) { best = i; bestD = d - p.r; }
    }
    return best;
  }

  /**
   * Recompute every pad's load from the bodies resting on it.
   * @param {{x:number, z:number, mass:number, grounded:boolean}[]} bodies
   * @returns {number[]} pad index per body (-1 = in water / airborne)
   */
  updateLoads(bodies) {
    for (const pad of this.pads) { pad.load = 0; pad.contacts.length = 0; }
    const hits = bodies.map(b => {
      if (!b.grounded) return -1;
      const i = this.padAt(b.x, b.z);
      if (i < 0) return -1;
      const pad = this.pads[i];
      pad.load += b.mass * this.weightMul;
      const dx = b.x - pad.x, dz = b.z - pad.z;
      const c = Math.cos(pad.rot), s = Math.sin(pad.rot);
      pad.contacts.push({ x: (dx * c - dz * s) / pad.r, z: (dx * s + dz * c) / pad.r, mass: b.mass });
      return i;
    });
    for (const pad of this.pads) pad.loadRatio = pad.load / pad.capacity;
    return hits;
  }

  /** A body landed on pad i: kick it down by momentum (mass · downward speed). */
  impact(i, mass, downSpeed) {
    const pad = this.pads[i];
    if (!pad || pad.sinking) return;
    const j = mass * this.weightMul * Math.abs(downSpeed) / pad.capacity;
    pad.sinkVel += j * this.opts.impactScale * 10;
    pad.dentVel += j * this.opts.bendImpact * 10;
  }

  /** Shove pad i horizontally by a body's momentum (mass · velocity). */
  push(i, mass, vx, vz) {
    const pad = this.pads[i];
    if (!pad || pad.swallowed) return;
    const k = this.opts.pushScale * mass / (pad.capacity + mass);
    pad.vx = (pad.vx || 0) + vx * k;
    pad.vz = (pad.vz || 0) + vz * k;
  }

  /** Integrate drift, collide pads with each other and the shore. Returns bump events. */
  _drift(dt) {
    const o = this.opts, pads = this.pads, bumps = [];
    const drag = Math.exp(-o.waterDrag * dt);
    const cur = this.current || 0;
    for (const p of pads) {
      p.vx *= drag; p.vz *= drag;
      if (cur > 0 && !p.nest && !p.swallowed) { // Drifting Pads: a slow gyre carries every pad round the pond
        const d = Math.hypot(p.x, p.z) || 1;
        p.vx += o.waterDrag * cur * (-p.z / d) * dt; p.vz += o.waterDrag * cur * (p.x / d) * dt;
      }
      const sp = Math.sqrt(p.vx * p.vx + p.vz * p.vz);
      if (sp > o.maxDrift) { p.vx *= o.maxDrift / sp; p.vz *= o.maxDrift / sp; }
      if (p.swallowed) { p.vx = p.vz = 0; continue; }
      p.x += p.vx * dt; p.z += p.vz * dt;
      // Shore: keep the rim inside the pond, reflect velocity off the bank.
      const d = Math.sqrt(p.x * p.x + p.z * p.z) || 1e-6, R = this.pond.radiusToward(p.x, p.z) - p.r - 0.3;
      if (d > R) {
        const nx = p.x / d, nz = p.z / d;
        p.x = nx * R; p.z = nz * R;
        const vn = p.vx * nx + p.vz * nz;
        if (vn > 0) { p.vx -= (1 + o.restitution) * vn * nx; p.vz -= (1 + o.restitution) * vn * nz; }
      }
    }
    for (let i = 0; i < pads.length; i++) {
      const a = pads[i]; if (a.swallowed) continue;
      for (let j = i + 1; j < pads.length; j++) {
        const b = pads[j]; if (b.swallowed) continue;
        const dx = b.x - a.x, dz = b.z - a.z, min = a.r + b.r;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 1e-6, nx = dx / d, nz = dz / d;
        const ma = a.r * a.r, mb = b.r * b.r, overlap = min - d;
        a.x -= nx * overlap * mb / (ma + mb); a.z -= nz * overlap * mb / (ma + mb);
        b.x += nx * overlap * ma / (ma + mb); b.z += nz * overlap * ma / (ma + mb);
        const vn = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
        if (vn >= 0) continue; // already separating
        const jImp = -(1 + o.restitution) * vn / (1 / ma + 1 / mb);
        a.vx -= jImp / ma * nx; a.vz -= jImp / ma * nz;
        b.vx += jImp / mb * nx; b.vz += jImp / mb * nz;
        bumps.push({ x: a.x + nx * a.r, z: a.z + nz * a.r, speed: -vn });
      }
    }
    return bumps;
  }

  /** World y of pad i's top surface (where a rider's feet go). */
  surfaceY(i) {
    const pad = this.pads[i];
    if (!pad) return this.pond.waterLevel;
    // Must match the mesh placement in update(): base offset + top-layer thickness + bob.
    return this.pond.waterLevel + 0.03 + THICK - pad.sink + (pad.bob || 0) + (pad.wy || 0) + (pad.swallowed ? pad.lift || 0 : 0);
  }

  /** Surface y at world (x, z) on pad i, including the bend dent (mirrors BEND_GLSL). */
  surfaceAt(i, x, z) {
    const pad = this.pads[i];
    if (!pad) return this.pond.waterLevel;
    const dx = x - pad.x, dz = z - pad.z, c = Math.cos(pad.rot), s = Math.sin(pad.rot);
    const px = (dx * c - dz * s) / pad.r, pz = (dx * s + dz * c) / pad.r;
    const total = pad.bendPts.reduce((t, q) => t + q.mass, 0) || 1;
    let y = 0;
    for (const b of pad.bendPts.slice(0, MAX_CONTACTS)) {
      const amt = pad.dent * (b.mass / total);
      const ddx = px - b.x, ddz = pz - b.z;
      y += amt * (-Math.exp(-(ddx * ddx + ddz * ddz) / 0.22) - (px * b.x + pz * b.z) * 0.35);
    }
    const stone = Math.max(this.material.userData.paintUniforms.uPadStone.value, pad.stone);
    if (stone > 0) y = y * (1 - stone) + stone * stoneDomeH(Math.min(1, Math.hypot(px, pz)));
    return this.surfaceY(i) + y;
  }

  /** Eruption: lava reached pad i; it goes up in flames on the next step (see step()). */
  burnPad(i) { if (i !== this.crownPad && !this.pads[i]?.nest && !this.pendingBurn.includes(i)) this.pendingBurn.push(i); } // the golden pad (King of the Pad) and the nests (Stash Smash) never burn

  /**
   * Float physics. Stable pads (load ≤ capacity) spring toward a resting dip
   * proportional to load. Overloaded pads sink at a rate that grows with
   * overload, capped so going under always takes at least `minSinkTime`.
   * Returns indices of pads that went fully under this step.
   */
  step(dt) {
    const o = this.opts;
    const maxRate = o.sinkDepth / o.minSinkTime;
    const sunk = [];
    this.crumbled.length = 0;
    this.burned.length = 0;
    const uStone = this.material.userData.paintUniforms.uPadStone.value;
    // Eruption: lava reached these leaves. They go up in flames and sink; riders fall in,
    // and a stone pad grows back in their place once underTimer runs out.
    for (const i of this.pendingBurn) {
      const pad = this.pads[i];
      if (!pad || pad.stone > 0) continue;
      pad.sink = o.sinkDepth; pad.sinkVel = 0; pad.sinking = false; pad.ripT = 0;
      if (pad.swallowed) pad.swallowed = false;
      pad.fold = 0; pad.shrink = 0; pad.underTimer = pad.charred ? 1e9 : o.burnRegrow; pad.heat = 0; // Electric Storm: a charred pad stays gone for the round
      pad.stone = 1; this.anyStone = true;
      this.burned.push(i); sunk.push(i);
    }
    this.pendingBurn.length = 0;
    this.bumps = this._drift(dt);
    for (let i = 0; i < this.pads.length; i++) {
      const pad = this.pads[i];
      const stone = pad.nest ? 0 : Math.max(uStone, pad.stone); // Stash Smash: a nest is never rock
      // Dent spring: depth follows load, wobbles after impacts.
      if (pad.contacts.length) {
        // Contacts are fresh objects each frame, so keep references in a reused array.
        pad.bendPts.length = 0;
        for (let k = 0; k < pad.contacts.length && k < MAX_CONTACTS; k++) pad.bendPts.push(pad.contacts[k]);
      }
      // Frozen Pond (`stiff`): a frozen leaf doesn't bow, or its middle would dip under the ice.
      const dentTarget = this.stiff ? 0 : o.bendDepth * Math.min(1.5, pad.loadRatio);
      pad.dentVel += (o.bendK * (dentTarget - pad.dent) - o.bendDamp * pad.dentVel) * dt;
      pad.dent = Math.max(-0.05, pad.dent + pad.dentVel * dt);
      // While swallowed the bass drives fold/shrink/lift; afterwards the pad unfurls back in place.
      if (!pad.swallowed && pad.fold > 0) pad.fold = 0;
      if (!pad.swallowed && pad.underTimer <= 0 && pad.shrink < 1) pad.shrink = Math.min(1, pad.shrink + dt * 1.6);
      if (stone > 0 && pad.underTimer <= 0 && !pad.swallowed) {
        if (pad.heat >= 1) pad.burnT += dt; // white-hot: burns through after burnGrace no matter what
        else if (pad.load > 0 || this.tethered.includes(i)) pad.heat = Math.min(1, pad.heat + dt * stone / o.heatTime);
        else pad.heat = Math.max(0, pad.heat - dt * o.coolRate);
        if (pad.burnT >= o.burnGrace) {
          pad.burnT = 0;
          // Burnt through: the stone breaks apart (LavaFx throws the chunks) and riders fall in.
          pad.sink = o.sinkDepth; pad.sinkVel = 0; pad.sinking = false; pad.ripT = 0;
          pad.shrink = 0; pad.underTimer = o.crumbleRegrow;
          this.crumbled.push(i); sunk.push(i);
          continue;
        }
      } else if (pad.heat > 0 && stone <= 0) pad.heat = 0;
      if (pad.underTimer > 0) {
        pad.underTimer -= dt;
        if (pad.underTimer <= 0) { pad.heat = 0; pad.burnT = 0; }
        if (pad.underTimer <= 0 && pad.swallowed) { pad.swallowed = false; pad.shrink = 0.05; continue; }
        if (pad.underTimer <= 0) { pad.sinking = false; pad.sinkVel = -1.2; } // pop back up
        else continue;
      }
      if (pad.ripT > 0) {
        // Ripped: past the point of no return. Goes under in ripGrace regardless of load.
        const left = pad.ripT;
        pad.ripT = Math.max(0, pad.ripT - dt);
        pad.sink += (o.sinkDepth - pad.sink) * Math.min(1, dt / left);
        pad.sinkVel = 0;
        if (pad.ripT <= 0) {
          pad.sink = o.sinkDepth;
          pad.underTimer = o.resurfaceDelay;
          sunk.push(i);
        }
        continue;
      }
      const L = pad.loadRatio;
      if (pad.drain > 0 && stone <= 0) {
        // King of the Pad: the golden pad sinks under its king at `drain` m/s (set each frame by
        // KingOfPad.js, cleared here), and rips at the point of no return like an overloaded pad.
        if (!pad.sinking) pad.sinkFrom = pad.sink;
        pad.sinking = true;
        pad.sink = Math.max(pad.sink, o.restSinkAtFull * Math.min(1, L)) + pad.drain * dt;
        pad.sinkVel = pad.drain;
        pad.drain = 0;
        if (pad.sink >= o.sinkDepth * o.noReturn) {
          pad.sink = o.sinkDepth * o.noReturn;
          pad.sinkVel = 0;
          pad.ripT = o.ripGrace;
        }
        continue;
      }
      if (stone > 0) {
        // Stone never sinks under load (so no panic flail): it only heats, and burns through at heat 1.
        pad.sinking = false;
        const target = o.restSinkAtFull * Math.min(1, L);
        pad.sinkVel += (o.springK * (target - pad.sink) - o.springDamp * pad.sinkVel) * dt;
        pad.sink += pad.sinkVel * dt;
        continue;
      }
      if (L > 1) {
        if (!pad.sinking) pad.sinkFrom = pad.sink; // cap measured from where sinking starts
        pad.sinking = true;
        const cap = Math.min(maxRate, (o.sinkDepth - pad.sinkFrom) / o.minSinkTime);
        const rate = Math.min(cap, o.baseSinkRate * Math.pow(L - 1, o.sinkExponent));
        pad.sink += rate * dt;
        pad.sinkVel = rate;
        if (pad.sink >= o.sinkDepth * o.noReturn) {
          // Point of no return: the pad rips. Riders get ripGrace to hop off.
          pad.sink = o.sinkDepth * o.noReturn;
          pad.sinkVel = 0;
          pad.ripT = o.ripGrace;
        }
        continue;
      }
      if (pad.sinking) {
        // Unloaded in time: rise back steadily until we're near the rest dip, then spring.
        const target = o.restSinkAtFull * L;
        pad.sink = Math.max(target, pad.sink - o.recoverRate * dt);
        pad.sinkVel = 0;
        if (pad.sink <= target + 0.01) pad.sinking = false;
        continue;
      }
      const target = o.restSinkAtFull * L;
      pad.sinkVel += (o.springK * (target - pad.sink) - o.springDamp * pad.sinkVel) * dt;
      pad.sink += pad.sinkVel * dt;
    }
    return sunk;
  }

  /** Update every pad's bob, including pads outside both camera and shadow views. */
  update(time, cameraPosition) {
    this.material.userData.paintUniforms.uTime.value = time;
    const stone = this.material.userData.paintUniforms.uPadStone.value;
    for (const batch of this.batches) {
      batch.rock.visible = stone > 0 || this.anyStone;
      batch.mesh.visible = stone < 1;
      const { mesh, pads, bend, fold, heat, stoneA } = batch;
      batchBounds.makeEmpty();
      let margin = 0;
      for (let i = 0; i < pads.length; i++) {
        const pad = pads[i];
        const t = this.stiff ? 0 : time * 0.8 + pad.phase;
        const bob = (1 - Math.min(1, pad.sink / this.opts.sinkDepth)) * Math.sin(t) * 0.02;
        // Frozen Pond: pads sit still and a little proud of the ice (no bob, no swell).
        pad.bob = this.stiff ? FROZEN_LIFT : bob + this.pond.swellAt(pad.x, pad.z);
        this.pond.swellSlope(pad.x, pad.z, undefined, swellGradient);
        if (this.stiff) swellGradient[0] = swellGradient[1] = 0;
        const sx = swellGradient[0], sz = swellGradient[1]; // (destructuring allocates an iterator)
        const lift = pad.swallowed ? pad.lift : 0;
        padPosition.set(pad.x, this.pond.waterLevel + 0.03 - pad.sink + pad.bob + pad.wy + lift, pad.z);
        tiltAngles.set(Math.sin(t * 0.7) * 0.012, pad.rot, Math.cos(t * 0.9) * 0.012);
        padRotation.setFromEuler(tiltAngles);
        // Swell slope plus the whirlpool funnel's slope (Whirlpool.js sets wy / wtx / wtz).
        tiltAngles.set(-Math.atan(sz + pad.wtz), 0, Math.atan(sx + pad.wtx));
        padRotation.premultiply(swellTilt.setFromEuler(tiltAngles));
        const scale = Math.max(pad.shrink, 1e-3);
        padScale.set(pad.r * scale, scale, pad.r * scale);
        mesh.setMatrixAt(i, padMatrix.compose(padPosition, padRotation, padScale));

        // Include drift, the lifted/folded rim, and rider deformation in culling bounds.
        batchBounds.expandByPoint(padPosition);
        margin = Math.max(margin, scale * (1.2 * pad.r + 0.25 + 2 * Math.abs(pad.dent)));
        const f = pad.fold;
        fold.setXY(i, f * f * (3 - 2 * f), pad.r);
        heat.setX(i, pad.heat);
        stoneA.setX(i, pad.stone);
        let total = 0;
        for (let k = 0; k < pad.bendPts.length; k++) total += pad.bendPts[k].mass;
        total ||= 1;
        for (let k = 0; k < MAX_CONTACTS; k++) {
          const c = pad.bendPts[k];
          if (c) bend[k].setXYZ(i, c.x, c.z, pad.dent * c.mass / total);
          else bend[k].setZ(i, 0);
        }
      }
      batchBounds.getBoundingSphere(mesh.boundingSphere);
      mesh.boundingSphere.radius += margin;
      if (cameraPosition) {
        const distance = cameraPosition.distanceTo(mesh.boundingSphere.center) - mesh.boundingSphere.radius;
        const threshold = LOD_DISTANCE + (mesh.geometry === batch.near ? LOD_HYSTERESIS : -LOD_HYSTERESIS);
        mesh.geometry = distance > threshold ? batch.far : batch.near;
        batch.rock.geometry = mesh.geometry === batch.far ? batch.rockFar : batch.rockNear;
      }
      mesh.instanceMatrix.needsUpdate = true;
      fold.needsUpdate = true;
      heat.needsUpdate = true;
      stoneA.needsUpdate = true;
      for (const attr of bend) attr.needsUpdate = true;
    }
  }

  _buildMeshes() {
    for (const batch of this.batches || []) {
      this.group.remove(batch.mesh);
      batch.mesh.dispose();
      batch.near.dispose();
      batch.far.dispose();
      this.group.remove(batch.rock);
      batch.rock.dispose();
      batch.rockNear.dispose();
      batch.rockFar.dispose();
    }
    this.batches = [];
    this.material ??= padMaterial();
    // Layout indices are gameplay IDs. Group references without reordering the pad list.
    const cells = new Map();
    for (const pad of this.pads) {
      const key = Math.floor(pad.x / CELL_SIZE) + ',' + Math.floor(pad.z / CELL_SIZE);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(pad);
    }
    const nearShape = padGeometry(36, 6), farShape = padGeometry(18, 3);
    this.rockMaterial ??= rockMaterial(this.material.userData.paintUniforms);
    const rockNearShape = rockGeometry(18, 3, 5), rockFarShape = rockGeometry(10, 2, 3);
    for (const pads of cells.values()) {
      const count = pads.length;
      const fold = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2).setUsage(THREE.DynamicDrawUsage);
      const bend = Array.from({ length: MAX_CONTACTS }, () =>
        new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
      const heat = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
      const stoneA = new THREE.InstancedBufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
      const seed = new THREE.InstancedBufferAttribute(Float32Array.from(pads, p => p.phase / TAU * 50), 1);
      // Both detail levels use the same instance slots, paint seeds and rider contacts.
      function geometryFor(shape) {
        const geo = new THREE.BufferGeometry();
        geo.setIndex(shape.index);
        geo.setAttribute('position', shape.attributes.position);
        geo.setAttribute('normal', shape.attributes.normal);
        geo.setAttribute('aTop', shape.attributes.aTop);
        geo.setAttribute('aSeed', seed);
        geo.setAttribute('aFold', fold);
        geo.setAttribute('aHeat', heat);
        geo.setAttribute('aStone', stoneA);
        bend.forEach((attr, k) => geo.setAttribute('aBend' + k, attr));
        return geo;
      }
      const near = geometryFor(nearShape), far = geometryFor(farShape);
      const mesh = new THREE.InstancedMesh(near, this.material, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.boundingSphere = new THREE.Sphere();
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.renderOrder = 3;
      const color = new THREE.Color();
      pads.forEach((p, i) => mesh.setColorAt(i, color.setRGB(1 + p.tint * 0.05, 1 + p.tint * 0.03, 1 - p.tint * 0.05)));
      this.group.add(mesh);
      // Lava rock: its own faceted mesh, sharing the leaf's instance slots and per-pad data.
      const rockFor = shape => {
        const geo = new THREE.BufferGeometry();
        geo.setIndex(shape.index);
        geo.setAttribute('position', shape.attributes.position);
        geo.setAttribute('aRock', shape.attributes.aRock);
        geo.setAttribute('aSeed', seed);
        geo.setAttribute('aHeat', heat);
        geo.setAttribute('aStone', stoneA);
        return geo;
      };
      const rockNear = rockFor(rockNearShape), rockFar = rockFor(rockFarShape);
      const rock = new THREE.InstancedMesh(rockNear, this.rockMaterial, count);
      rock.instanceMatrix = mesh.instanceMatrix;
      rock.instanceColor = mesh.instanceColor;
      rock.boundingSphere = mesh.boundingSphere;
      rock.castShadow = rock.receiveShadow = true;
      rock.renderOrder = 3;
      rock.visible = false;
      this.group.add(rock);
      this.batches.push({ pads, mesh, near, far, fold, bend, heat, stoneA, rock, rockNear, rockFar });
    }
    this.update(0);
  }
}

// ---------------------------------------------------------------- geometry

// Unit-radius pad: a flat disc with a wedge notch whose outer rim curls up a
// little, like a real lily pad. Built as a polar grid so the curl is smooth.
const CURL_START = 0.86;  // fraction of radius where the lip begins to lift
const CURL_HEIGHT = 0.13; // lift at the very edge (m, unscaled by pad radius)
const THICK = 0.06;
const FROZEN_LIFT = 0.07; // m a pad rides above the waterline when the pond is ice
// Stone pads (lava): a thick craggy rock (rockGeometry + rockMaterial). The top is a
// shallow dome; stoneDomeH is its height above the leaf top, mirrored in ROCK_GLSL.
const STONE_H = 0.62, STONE_DROP = 0.2, STONE_BASE = -0.7, STONE_RISE = 1.6;
const stoneDomeH = t => STONE_H - STONE_DROP * t * t;

function padGeometry(segs, rings) {
  const notch = 0.42; // radians removed for the classic lily-pad slit
  const edgeR = a => 1 + Math.sin(a * 5) * 0.025 + Math.sin(a * 11) * 0.012;
  // ring spacing packed toward the rim so the curl has resolution
  const ringT = j => { const u = j / rings; return 1 - (1 - u) * (1 - u); };
  const lift = t => {
    if (t <= CURL_START) return 0;
    const u = (t - CURL_START) / (1 - CURL_START);
    return CURL_HEIGHT * u * u;
  };

  const pos = [], idx = [], top = [];
  const cols = segs + 1, perLayer = (rings + 1) * cols;
  for (const layer of [0, 1]) { // 0 = top, 1 = bottom
    for (let j = 0; j <= rings; j++) {
      const t = ringT(j);
      for (let i = 0; i <= segs; i++) {
        const a = notch / 2 + (i / segs) * (TAU - notch);
        const r = t * edgeR(a);
        const y = lift(t) + (layer === 0 ? THICK : 0);
        pos.push(Math.cos(a) * r, y, -Math.sin(a) * r);
        top.push(layer === 0 ? 1 : 0);
      }
    }
  }
  const v = (layer, j, i) => layer * perLayer + j * cols + i;
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const a = v(0, j, i), b = v(0, j, i + 1), c = v(0, j + 1, i), d = v(0, j + 1, i + 1);
      idx.push(a, c, b, b, c, d); // top faces up
      const A = v(1, j, i), B = v(1, j, i + 1), C = v(1, j + 1, i), D = v(1, j + 1, i + 1);
      idx.push(A, B, C, B, D, C); // bottom faces down
    }
  }
  // outer rim wall
  for (let i = 0; i < segs; i++) {
    const a = v(0, rings, i), b = v(0, rings, i + 1), c = v(1, rings, i), d = v(1, rings, i + 1);
    idx.push(a, c, b, b, c, d);
  }
  // notch walls (both straight edges of the slit)
  for (let j = 0; j < rings; j++) {
    for (const [i, flip] of [[0, false], [segs, true]]) {
      const a = v(0, j, i), b = v(0, j + 1, i), c = v(1, j, i), d = v(1, j + 1, i);
      if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aTop', new THREE.Float32BufferAttribute(top, 1));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Lava rock: a polar grid. aRock = (angle, u, w): u 0..1 centre→rim on the top cap,
// w 0..1 down the wall from the rim to the base under the lava. ROCK_GLSL shapes it.
function rockGeometry(segs, rings, rows) {
  const pos = [], rock = [], idx = [];
  const cols = segs + 1;
  const lines = rings + rows; // line 0 is the rim ring; plus the centre vertex
  pos.push(0, 0, 0); rock.push(0, 0, 0);
  for (let j = 1; j <= lines; j++) {
    const u = Math.min(1, j / rings), w = Math.max(0, (j - rings) / rows);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * TAU;
      pos.push(Math.cos(a) * u, 0.2 - w, -Math.sin(a) * u);
      rock.push(a, u, w);
    }
  }
  const v = (j, i) => 1 + (j - 1) * cols + i;
  for (let i = 0; i < segs; i++) idx.push(0, v(1, i), v(1, i + 1));
  for (let j = 1; j < lines; j++) {
    for (let i = 0; i < segs; i++) {
      const a = v(j, i), b = v(j, i + 1), c = v(j + 1, i), d = v(j + 1, i + 1);
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aRock', new THREE.Float32BufferAttribute(rock, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

function rockMaterial(uniforms) {
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, metalness: 0, flatShading: true });
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aSeed;
attribute float aHeat;
attribute vec3 aRock;
attribute float aStone;
uniform float uPadStone;
varying vec2 vPadP;
varying float vSeed, vHeat, vWall, vRockY, vStone;
${ROCK_GLSL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
transformed = rockShape(aRock);
vRockY = transformed.y;
vWall = aRock.z;
vStone = max(uPadStone, aStone);
transformed.y += (vStone - 1.0) * ${STONE_RISE.toFixed(3)};
vPadP = vec2(transformed.x, -transformed.z) * (1.0 + aRock.z * 0.6);
vSeed = aSeed;
vHeat = aHeat;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vWall, vRockY;
${PAINT_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
// Facets: shade each flat face by a key light so the crags read even under the dim lava sky,
// and light the walls from below with the lava's orange bounce.
vec3 rkN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
float rkUp = dot(rkN, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
float rkKey = max(0.0, dot(rkN, normalize((viewMatrix * vec4(-0.45, 0.8, 0.35, 0.0)).xyz)));
diffuseColor.rgb *= stonePad(vPadP, vSeed, vHeat) * (0.5 + 1.1 * rkKey) * (1.0 - 0.3 * vWall);
float rkBounce = pow(clamp(1.0 - rkUp, 0.0, 1.0), 1.5) * (0.35 + 0.65 * smoothstep(0.5, -0.4, vRockY));
padEmit += uPadEmber * (rkBounce * 0.55 + smoothstep(0.1, -0.3, vRockY) * (0.6 + vHeat)) * vStone;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += padEmit;`);
  };
  mat.customProgramCacheKey = () => 'lava-rock';
  return mat;
}

// Rock shape, unit radius (instances scale xz by pad radius). The top dome matches
// stoneDomeH plus small lumps; the walls flare out and crag with seeded noise.
const ROCK_GLSL = /* glsl */ `
float rkHash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float rkNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(rkHash(i), rkHash(i + vec2(1, 0)), u.x), mix(rkHash(i + vec2(0, 1)), rkHash(i + vec2(1, 1)), u.x), u.y);
}
vec3 rockShape(vec3 r) {
  float a = r.x, u = r.y, w = r.z;
  vec2 dir = vec2(cos(a), -sin(a)); // periodic in a: noise is sampled on the circle
  float sd = aSeed * 3.7;
  float rimR = 0.97 + (rkNoise(dir * 1.4 + sd) - 0.5) * 0.26 + (rkNoise(dir * 3.3 + sd * 2.0) - 0.5) * 0.14;
  float topY = ${THICK.toFixed(3)} + ${STONE_H.toFixed(3)} - ${STONE_DROP.toFixed(3)} * u * u;
  if (w <= 0.0) {
    vec2 q = dir * u * rimR * 0.86;
    float lump = (rkNoise(q * 2.6 + sd) - 0.5) * 0.09 * (1.0 - u * u);
    return vec3(q.x, topY + lump, q.y);
  }
  float yTop = ${THICK.toFixed(3)} + ${STONE_H.toFixed(3)} - ${STONE_DROP.toFixed(3)};
  float y = mix(yTop, ${STONE_BASE.toFixed(3)}, w) + (rkNoise(dir * 4.0 + vec2(w * 3.0, sd)) - 0.5) * 0.2 * w;
  float crag = (rkNoise(dir * 2.9 + vec2(w * 2.4, sd + 5.0)) - 0.5) * 0.4 + (rkNoise(dir * 6.5 + vec2(w * 5.0, sd + 9.0)) - 0.5) * 0.18;
  float rr = rimR * (1.0 + 0.3 * w + crag * sin(w * 3.14159) + 0.05 * step(0.001, w) * (1.0 - w));
  return vec3(dir.x * rr, y, dir.y * rr);
}
`;

// ---------------------------------------------------------------- layout

export function generatePadLayout(pond, o) {
  const rand = mulberry32(o.seed * 9973 + 17);
  const between = (a, b) => a + rand() * (b - a);
  const pads = [];

  // A hand-placed set (the main menu pond).
  if (o.layout) return o.layout.map(pad => ({ kind: 'set', rot: 0, phase: 0, tint: 0, ...pad }));

  const randRadius = () => between(o.radiusMin, o.radiusMax);
  const insidePond = (x, z, r) => Math.hypot(x, z) + r + o.shoreMargin <= pond.radiusToward(x, z);
  const fits = (x, z, r) =>
    insidePond(x, z, r) && pads.every(p => Math.hypot(p.x - x, p.z - z) >= p.r + r + o.gap);
  const add = (x, z, r, kind) => {
    const pad = { x, z, r, kind, rot: rand() * TAU, phase: rand() * TAU, tint: rand() * 2 - 1 };
    pads.push(pad);
    return pad;
  };

  // Lily Rally: a race track round the outer ring instead of the wandering layout.
  if (o.track) {
    raceTrack(pond, o, rand, between, fits, add, randRadius);
    stitch(pads, o, rand, fits, add, randRadius);
    return pads;
  }

  // --- 0. Spawn pad: big and dependable ---
  const spawn = add(o.spawn.x, o.spawn.z, o.radiusMax, 'spawn');

  // --- 1. Trails: wandering hops outward from spawn, each within reach ---
  for (let t = 0; t < o.trails; t++) {
    let cur = spawn;
    let heading = (t / o.trails) * TAU + between(-0.5, 0.5);
    for (let s = 0; s < o.trailSteps; s++) {
      let placed = null;
      for (let tries = 0; tries < 12 && !placed; tries++) {
        const h = heading + between(-0.6, 0.6);
        const r = randRadius();
        const hop = between(o.reach * 0.45, o.reach); // rim-to-rim water to cross
        const d = cur.r + r + hop;
        const x = cur.x + Math.cos(h) * d, z = cur.z + Math.sin(h) * d;
        if (fits(x, z, r)) { placed = add(x, z, r, 'trail'); heading = h; }
      }
      if (!placed) heading += Math.PI * 0.5; // hit the shore or a crowd: turn away
      else cur = placed;
    }
  }

  // --- 2. Clumps: tight huddles scattered around the pond ---
  for (let k = 0; k < o.clumps; k++) {
    let seed = null;
    for (let tries = 0; tries < 40 && !seed; tries++) {
      const a = rand() * TAU, d = Math.sqrt(rand()) * pond.radius * 0.85;
      const r = randRadius(), x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (fits(x, z, r)) seed = add(x, z, r, 'clump');
    }
    if (!seed) continue;
    const members = [seed];
    const size = o.clumpMin + Math.floor(rand() * (o.clumpMax - o.clumpMin + 1));
    for (let tries = 0; tries < size * 20 && members.length < size; tries++) {
      const from = members[Math.floor(rand() * members.length)];
      const r = randRadius(), a = rand() * TAU;
      const d = from.r + r + o.gap * between(1.0, 1.6);
      const x = from.x + Math.cos(a) * d, z = from.z + Math.sin(a) * d;
      if (fits(x, z, r)) members.push(add(x, z, r, 'clump'));
    }
  }

  // --- 3. Fill: Poisson-disk (Bridson) candidates, thinned by density ---
  const keep = Math.min(1, Math.max(0, o.density * 0.75));
  for (const pt of poissonDisk(pond, o.fillSpacing, rand)) {
    if (rand() > keep) continue;
    const r = randRadius();
    if (fits(pt.x, pt.z, r)) add(pt.x, pt.z, r, 'fill');
  }

  // --- 4. Stitching: make sure every pad is reachable from spawn ---
  stitch(pads, o, rand, fits, add, randRadius);

  return pads;
}

/** A point on the race track at angle `a`, `off` metres outward of the centre line (which follows the shore, `inset` in). */
export function trackPoint(pond, track, a, off = 0) {
  const R = pond.radiusAt(a) - track.inset + off;
  return { x: Math.cos(a) * R, z: Math.sin(a) * R };
}

/** Angle of checkpoint k (1..count) of a track; k = count (the lap line) is the start. */
export const trackAngle = (track, k, count) => track.a0 + track.dir * k * TAU / count;

// The race track: a big pad on the start line and under every hoop, two or three staggered lanes of pads
// between them (always a hop ahead, with a choice of line), and only a few pads out in the middle.
function raceTrack(pond, o, rand, between, fits, add, randRadius) {
  const t = o.track;
  const start = trackPoint(pond, t, t.a0);
  add(start.x, start.z, o.radiusMax, 'spawn'); // pads[0]: the start line
  for (let k = 1; k < t.hoops; k++) {
    const p = trackPoint(pond, t, trackAngle(t, k, t.hoops));
    add(p.x, p.z, o.radiusMax, 'trail');
  }
  // Start grid: room for six frogs side by side on the line.
  for (const [da, off] of [[0, 6.5], [0, -6.5], [-0.11, 3.5], [-0.11, -3.5], [-0.12, 10]]) {
    const p = trackPoint(pond, t, t.a0 + t.dir * da, off), r = o.radiusMax * 0.85;
    if (fits(p.x, p.z, r)) add(p.x, p.z, r, 'trail');
  }
  // Lanes: inside, middle and outside, each a hop apart along the track and offset from its neighbours.
  const lanes = [[-t.lane, 0.5], [0, 0], [t.lane, 0.25]];
  for (const [off, phase] of lanes) {
    let a = phase * t.hop / pond.radius, gone = 0;
    while (gone < TAU - 0.02) {
      const R = pond.radiusAt(t.a0 + a) - t.inset;
      for (let tries = 0; tries < 8; tries++) {
        const r = randRadius();
        const p = trackPoint(pond, t, t.a0 + a + between(-1.6, 1.6) / R, off + between(-1.4, 1.4));
        if (fits(p.x, p.z, r)) { add(p.x, p.z, r, 'trail'); break; }
      }
      const step = between(0.9, 1.15) * t.hop / R;
      a += step; gone += step;
    }
  }
  // The middle of the pond: a scattering, so bugs and stragglers have somewhere to go.
  for (const pt of poissonDisk(pond, o.fillSpacing * 1.4, rand)) {
    const r = randRadius();
    if (Math.hypot(pt.x, pt.z) > pond.radiusToward(pt.x, pt.z) - t.inset - t.lane - 9) continue;
    if (fits(pt.x, pt.z, r)) add(pt.x, pt.z, r, 'fill');
  }
}

// Reachability flood from spawn; any island gets a stepping-stone toward the
// reached set. Repeats until everything connects (or no stone fits).
function stitch(pads, o, rand, fits, add, randRadius) {
  const hopOK = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) - a.r - b.r <= o.reach;
  for (let pass = 0; pass < 60; pass++) {
    const reached = new Set([0]);
    const stack = [0];
    while (stack.length) {
      const i = stack.pop();
      for (let j = 0; j < pads.length; j++) {
        if (!reached.has(j) && hopOK(pads[i], pads[j])) { reached.add(j); stack.push(j); }
      }
    }
    if (reached.size === pads.length) return;

    // Closest (unreached, reached) pair — bridge the smallest gap first.
    let best = null, bestD = Infinity;
    for (let j = 0; j < pads.length; j++) {
      if (reached.has(j)) continue;
      for (const i of reached) {
        const d = Math.hypot(pads[i].x - pads[j].x, pads[i].z - pads[j].z) - pads[i].r - pads[j].r;
        if (d < bestD) { bestD = d; best = [pads[i], pads[j]]; }
      }
    }
    const [a, b] = best;
    let bridged = false;
    for (let tries = 0; tries < 20 && !bridged; tries++) {
      const r = randRadius();
      const t = 0.5 + (rand() - 0.5) * 0.3;
      const x = a.x + (b.x - a.x) * t + (rand() - 0.5) * 3;
      const z = a.z + (b.z - a.z) * t + (rand() - 0.5) * 3;
      if (fits(x, z, r)) { add(x, z, r, 'stitch'); bridged = true; }
    }
    if (!bridged) {
      // Can't bridge (crowded or near shore): drop the stranded pad instead.
      pads.splice(pads.indexOf(b), 1);
    }
  }
}

// Bridson's Poisson-disk sampling inside the wobbly shoreline.
function poissonDisk(pond, spacing, rand) {
  const R = pond.radius * 1.3;
  const cell = spacing / Math.SQRT2;
  const n = Math.ceil((2 * R) / cell);
  const grid = new Array(n * n).fill(null);
  const pts = [], active = [];
  const gi = (x, z) => [Math.floor((x + R) / cell), Math.floor((z + R) / cell)];
  const inside = (x, z) => Math.hypot(x, z) < pond.radiusToward(x, z);
  const ok = (x, z) => {
    if (!inside(x, z)) return false;
    const [cx, cz] = gi(x, z);
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      const X = cx + dx, Z = cz + dz;
      if (X < 0 || Z < 0 || X >= n || Z >= n) continue;
      const p = grid[Z * n + X];
      if (p && Math.hypot(p.x - x, p.z - z) < spacing) return false;
    }
    return true;
  };
  const push = (x, z) => {
    const p = { x, z }; pts.push(p); active.push(p);
    const [cx, cz] = gi(x, z); grid[cz * n + cx] = p;
  };
  push((rand() - 0.5) * pond.radius, (rand() - 0.5) * pond.radius);
  while (active.length) {
    const idx = Math.floor(rand() * active.length);
    const base = active[idx];
    let found = false;
    for (let k = 0; k < 30; k++) {
      const a = rand() * TAU, d = spacing * (1 + rand());
      const x = base.x + Math.cos(a) * d, z = base.z + Math.sin(a) * d;
      if (ok(x, z)) { push(x, z); found = true; break; }
    }
    if (!found) active.splice(idx, 1);
  }
  // Shuffle so density thinning doesn't favour one side of the pond.
  for (let i = pts.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pts[i], pts[j]] = [pts[j], pts[i]];
  }
  return pts;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- paint
// Painterly pad surface, adapted from Fling Frog's lilyPad.frag: radial vein
// streaks + warped brush blotches + a broad light wash, posterised into flat
// paint bands over a four-stop green ramp, with a dark stem core and a toned
// rim. Painted in the pad's local (unit-radius) XZ plane, then lit as usual.
export const PAD_PAINT = {
  dark: '#37855e', mid: '#58a94c', light: '#86c040', hi: '#b0d64a',
  core: '#3a8c52', rimCol: '#3a8a58',
  streaks: 0.75, streakFreq: 3.6, blotch: 1.05, blotchFreq: 2.6, warp: 0.24,
  levels: 6, soft: 0.2, grain: 0.04, lightAngle: -0.3, lightAmt: 0.7,
  edgeDark: 0.15, edgeWidth: 0.04, coreSize: 0.14, bias: -0.05,
};

function padMaterial() {
  const P = PAD_PAINT;
  const col = h => new THREE.Color(h); // converted to linear for the shader
  const uniforms = {
    uDark: { value: col(P.dark) }, uMid: { value: col(P.mid) },
    uLight: { value: col(P.light) }, uHi: { value: col(P.hi) },
    uCore: { value: col(P.core) }, uRimCol: { value: col(P.rimCol) },
    uStreaks: { value: P.streaks }, uStreakFreq: { value: P.streakFreq },
    uBlotch: { value: P.blotch }, uBlotchFreq: { value: P.blotchFreq },
    uWarp: { value: P.warp }, uLevels: { value: P.levels }, uSoft: { value: P.soft },
    uGrain: { value: P.grain }, uLightAngle: { value: P.lightAngle },
    uLightAmt: { value: P.lightAmt }, uEdgeDark: { value: P.edgeDark },
    uEdgeWidth: { value: P.edgeWidth }, uCoreSize: { value: P.coreSize },
    uBias: { value: P.bias },
    // Lava look (themes.js): 0 in the marsh, so the paint is untouched there.
    uPadHeat: { value: 0 }, uPadChar: { value: 0 }, uPadEmber: { value: new THREE.Color('#ff6a1a') },
    uPadStone: { value: 0 }, uStoneCol: { value: new THREE.Color('#5a4440') }, uCrackGlow: { value: 0.35 },
    uTime: { value: 0 },
  };
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6, metalness: 0 });
  mat.userData.paintUniforms = uniforms; // themes.js writes pad colours here
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aSeed;
attribute float aHeat;
attribute float aTop;
attribute float aStone;
uniform float uPadStone;
varying vec2 vPadP;
varying float vSeed;
varying float vHeat;
varying float vStone;
${BEND_GLSL}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
vStone = max(uPadStone, aStone);
vec3 stoneP = position;
stoneP.y -= vStone * 1.2; // lava: the leaf sinks out of sight while the rock mesh rises
{
  const float e = 0.02;
  vec2 q = position.xz;
  float hx = (padBend(q + vec2(e, 0.0)) - padBend(q - vec2(e, 0.0))) / (2.0 * e);
  float hz = (padBend(q + vec2(0.0, e)) - padBend(q - vec2(0.0, e))) / (2.0 * e);
  objectNormal = normalize(objectNormal + vec3(-hx, 0.0, -hz) * sign(objectNormal.y + 1e-3));
  if (aFold.x > 1e-3) {
    vec3 fn;
    padFold(position, fn);
    // Instances scale xz by the pad radius, so pre-divide to keep the world normal right.
    objectNormal = normalize(vec3(fn.x / aFold.y, fn.y, fn.z / aFold.y)) * sign(objectNormal.y + 1e-3);
  }
}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
transformed = stoneP;
transformed.y += padBend(position.xz) * (1.0 - aFold.x) * (1.0 - vStone);
if (aFold.x > 1e-3) { vec3 fn; transformed = padFold(transformed, fn); }
vPadP = vec2(position.x, -position.z);
vSeed = aSeed;
vHeat = aHeat;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
${PAINT_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
diffuseColor.rgb *= paintPad(vPadP, vSeed);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += padEmit;`);
  };
  mat.customProgramCacheKey = () => 'lilypad-paint-bend-stone';
  return mat;
}

// Pad-local bend field (unit radius; y in metres since instances keep y-scale 1).
// Each contact c = (x, z, amount): a soft dent under the rider, the pad tilting
// toward it, and the far rim lifting like a sheet being pressed on one side.
const BEND_GLSL = /* glsl */ `
attribute vec3 aBend0;
attribute vec3 aBend1;
float padBendOne(vec2 p, vec3 c) {
  if (c.z == 0.0) return 0.0;
  vec2 d = p - c.xy;
  float dent = exp(-dot(d, d) / 0.22);
  float off = length(c.xy);
  float rp = length(p);
  vec2 cdir = off > 1e-3 ? c.xy / off : vec2(0.0);
  float far = max(0.0, -dot(rp > 1e-3 ? p / rp : vec2(0.0), cdir));
  float rimLift = smoothstep(0.55, 1.0, rp) * far * min(1.0, off * 2.0) * 0.45;
  float tilt = dot(p, c.xy) * 0.35;
  return c.z * (-dent - tilt + rimLift);
}
float padBend(vec2 p) { return padBendOne(p, aBend0) + padBendOne(p, aBend1); }

// Dumpling wrap. aFold = (amount 0..1, pad radius m). The disc is bent onto a sphere
// (arc length along each spoke preserved), so at amount 1 the rim gathers into a knot
// over the rider; pleats and a twist toward the rim sell the pinched-wrapper look.
// Works in metres (local xz × radius), returns local space; n = top-face normal.
attribute vec2 aFold;
vec3 padFold(vec3 p, out vec3 n) {
  float f = aFold.x, R = aFold.y;
  vec2 q = p.xz * R;
  float r = length(q), u = r / R;
  float th = atan(q.y, q.x) + f * f * 0.9 * u * u;     // twist the gathered top
  float k = f * 2.85 / R;                               // curvature: closes to ~163°
  float phi = r * k, a = 1.0 / k;
  vec3 dir = vec3(cos(th), 0.0, sin(th));
  n = normalize(-dir * sin(phi) + vec3(0.0, cos(phi), 0.0));
  vec3 s = dir * a * sin(phi) + vec3(0.0, a * (1.0 - cos(phi)), 0.0);
  float pleat = sin(th * 13.0) * smoothstep(0.35, 1.0, u) * f * 0.09 * R;
  s += n * (p.y + pleat);
  return vec3(s.x / R, s.y, s.z / R);
}
`;

const PAINT_GLSL = /* glsl */ `
varying vec2 vPadP;
varying float vSeed;
varying float vHeat;
uniform float uPadStone, uCrackGlow;
varying float vStone; // max(uPadStone, per-pad aStone)
uniform vec3 uStoneCol;
uniform vec3 uDark, uMid, uLight, uHi, uCore, uRimCol;
uniform float uPadHeat, uPadChar, uTime;
uniform vec3 uPadEmber;
vec3 padEmit = vec3(0.0);
uniform float uStreaks, uStreakFreq, uBlotch, uBlotchFreq, uWarp, uLevels, uSoft,
  uGrain, uLightAngle, uLightAmt, uEdgeDark, uEdgeWidth, uCoreSize, uBias;

float padHash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float padNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(padHash(i), padHash(i + vec3(1,0,0)), u.x),
                mix(padHash(i + vec3(0,1,0)), padHash(i + vec3(1,1,0)), u.x), u.y);
  float b = mix(mix(padHash(i + vec3(0,0,1)), padHash(i + vec3(1,0,1)), u.x),
                mix(padHash(i + vec3(0,1,1)), padHash(i + vec3(1,1,1)), u.x), u.y);
  return mix(a, b, u.z);
}
float padFbm(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * padNoise(p); p = p * 2.02 + vec3(1.7, 9.2, 3.1); a *= 0.5; }
  return v / 0.97;
}
float padPosterize(float v, float levels, float soft) {
  float f = v * levels;
  return (floor(f) + smoothstep(0.5 - soft, 0.5 + soft, fract(f))) / levels;
}
vec3 padRamp(float v) {
  v = clamp(v, 0.0, 1.0);
  vec3 c = mix(uDark, uMid, smoothstep(0.0, 0.36, v));
  c = mix(c, uLight, smoothstep(0.36, 0.7, v));
  return mix(c, uHi, smoothstep(0.7, 1.0, v));
}
vec3 paintPad(vec2 p, float seed) {
  float s = seed * 7.31;
  vec2 w = vec2(padFbm(vec3(p * 2.2, s + 1.0)), padFbm(vec3(p * 2.2 + 5.2, s + 2.0))) - 0.5;
  vec2 pw = p + w * uWarp;
  float rw = length(pw);
  vec2 dir = pw / max(rw, 1e-4);
  float st = (padFbm(vec3(dir * uStreakFreq, rw * 1.3 + s)) - 0.5) * smoothstep(0.04, 0.4, rw);
  float bl = padFbm(vec3(pw * uBlotchFreq, s + 4.0)) - 0.5;
  vec2 L = vec2(cos(uLightAngle), sin(uLightAngle));
  float lit = dot(p, L) * 0.5;
  float v = 0.5 + uBias + st * uStreaks + bl * uBlotch + lit * uLightAmt;
  vec3 c = padRamp(padPosterize(clamp(v, 0.0, 0.999), uLevels, uSoft));
  float coreN = padNoise(vec3(dir * 3.0, s + 8.0)) * 0.08;
  c = mix(c, uCore, (1.0 - smoothstep(uCoreSize * 0.4, uCoreSize, rw + coreN)) * 0.85);
  float edge = smoothstep(1.0 - uEdgeWidth * 2.0, 1.0, length(p));
  c = mix(c, uRimCol, edge * uEdgeDark);
  float g = padNoise(vec3(dir * 60.0, rw * 6.0 + s)) - 0.5;
  g += (padNoise(vec3(p * 55.0, s + 3.0)) - 0.5) * 0.6;
  c *= 1.0 + g * uGrain;
  if (uPadHeat > 0.0 || uPadChar > 0.0) {
    // Heat flushes the leaf red from the rim in; char creeps in as blotches of black
    // with ember veins glowing along the leaf's radial ribs, brightest at the edge.
    float rimIn = smoothstep(0.35, 1.0, rw);
    c = mix(c, c * vec3(1.55, 0.6, 0.42), uPadHeat * (0.45 + 0.55 * rimIn));
    float charN = padFbm(vec3(pw * 2.4, s + 11.0)) + rimIn * 0.35;
    float charred = smoothstep(0.95 - uPadChar * 0.8, 1.05 - uPadChar * 0.8, charN);
    c = mix(c, vec3(0.06, 0.045, 0.04) * (1.0 + g * 2.0), charred * min(uPadChar * 1.6, 1.0));
    float vein = 1.0 - smoothstep(0.0, 0.05, abs(padNoise(vec3(dir * 9.0, rw * 2.5 + s)) - 0.5));
    vein *= smoothstep(0.1, 0.5, rw);
    float pulse = 0.75 + 0.25 * sin(uTime * 3.0 + s * 9.0 + rw * 6.0);
    padEmit = uPadEmber * (vein * charred * uPadChar * 1.6 + edge * uPadHeat * 0.9) * pulse;
  }
  return c;
}
// Stone pad: Voronoi cobbles with bevelled edges, dark seams between them. Heat (per pad,
// 0..1 from standing) glows up through the seams, reddens the stone and flickers before
// it bursts. Also writes padEmit (mixed by uPadStone).
vec2 padHash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}
vec3 stonePad(vec2 p, float seed, float heat) {
  float s = seed * 7.31;
  vec2 q = p * 1.9 + vec2(s * 1.7, s * 2.3);
  q += (vec2(padNoise(vec3(p * 4.0, s)), padNoise(vec3(p * 4.0 + 7.0, s))) - 0.5) * 0.35;
  vec2 i = floor(q), f = fract(q);
  float d1 = 8.0, d2 = 8.0; float id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 o = padHash2(i + g);
    vec2 r = g + 0.15 + 0.7 * o - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = o.x; } else if (d < d2) d2 = d;
  }
  float edge = sqrt(d2) - sqrt(d1);              // 0 on a seam
  float rw = length(p);
  float seam = 1.0 - smoothstep(0.02, 0.06, edge);
  float bevel = smoothstep(0.03, 0.3, edge);
  float g = padNoise(vec3(p * 18.0, s + 2.0));
  vec3 c = uStoneCol * (0.65 + 0.55 * id) * (0.55 + 0.55 * bevel) * (0.85 + 0.3 * g);
  // lit top-left bevel
  c *= 1.0 + 0.25 * smoothstep(0.0, 0.3, edge) * (0.5 + 0.5 * dot(normalize(f - 0.5 + 1e-4), vec2(-0.7, 0.7)));
  float rimDark = smoothstep(0.86, 1.0, rw);
  c *= 1.0 - rimDark * 0.45;
  // Heat: stone flushes red from the seams, which glow hotter (orange → yellow).
  float h = clamp(heat, 0.0, 1.0);
  c = mix(c, c * vec3(1.6, 0.7, 0.5), h * 0.6 * (1.0 - bevel * 0.5));
  c = mix(c, vec3(0.03, 0.02, 0.02), seam);
  float flick = 0.85 + 0.15 * sin(uTime * (6.0 + 18.0 * h * h) + s * 9.0 + id * 6.0);
  float glow = uCrackGlow * (0.4 + rimDark) + h * h * 1.4;
  vec3 hotCol = mix(uPadEmber, vec3(1.0, 0.7, 0.25), smoothstep(0.7, 1.0, h));
  vec3 e = hotCol * seam * glow * flick + uPadEmber * h * h * 0.35 * (1.0 - bevel);
  padEmit = mix(padEmit, e, vStone);
  return c;
}
`;
