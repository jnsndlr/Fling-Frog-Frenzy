# Fling Frog Classic — Knowledge Transfer

A breakdown of the mechanics and features in the Fling Frog Classic prototype (`index.html`, `src/main.js`, `src/FrogController.js`, `frog.glb`), to use as a list of concepts for a new build. It describes behaviour and starting numbers, not code to copy.

**Prototype tech:** plain JS, Three.js 0.170 loaded from the unpkg CDN via an import map, GLTFLoader, OrbitControls. It's a single-frog sandbox on a round arena with one fly.

## 1. Slingshot fling (core input)
- **Grab:** a left press within ~1.15 m of the frog (raycast to the ground plane) starts a pull.
- **Tongue anchor:** the tongue tip pins to the frog’s starting spot, just above the surface. The tongue stays stuck while the body is dragged back, like a slingshot band.
- **Pull:** the body follows the cursor, clamped to a max pull of 2.4 m, and faces the anchor. Its nose tilts down by up to 0.14 rad, and it lifts slightly off the ground as tension builds.
- **Cancel:** releasing with a pull under 0.18 m cancels the fling and the frog settles.
- **Launch velocity:**
  - horizontal = dir × pull × 2.55 × power
  - vertical = max(3.8, pull × 2.5 × power + 2.2)
  - power slider range is 0.7–2.0 (default 1.25)
- **Snap-back:** the tongue stays taut ~0.075 s after release, then whips back into the mouth.
- **Aim preview:** a 20-point ballistic arc (gravity 16) is drawn while pulling and hidden for weak pulls.

## 2. Flight and landing
- Custom ballistic physics with gravity 16 m/s² and dt capped at 0.05.
- **Flight pitch:** the nose follows velocity, pitch ≈ −atan2(vy, max(hSpeed, 2.5)) × 0.72, eased.
- The frog yaws to face its direction of travel.
- **Landing:** a bouncy ground contact with squash.
- **Arena wall:** the circular arena (radius 5.8) reflects outward velocity with a factor of 1.65.

## 3. Squash and stretch
- **Pulling:** Y squash 1 → 0.84, Z stretch 1 → 1.18, scaled by tension.
- **Launch pop:** Y 1.18, Z 1.12, then springs back to rest (squash velocity spring).
- **Landing:** an impact squash.

## 4. Spring-limb ragdoll (signature visual)
- A Verlet spring chain for each limb (the `SpringLimbChain` class), with a left/right side sign.
- Each joint has a cone limit (~115°) and a per-segment wind weight (0.75 + 0.25 × index).
- **Grounded:** the limbs blend back to the exact rest crouch.
- **Dragged or airborne:** inertia, velocity drag and gravity make the legs trail behind the body (via a ragdoll blend).
- **"Floppiness" tuning (0–1):** wind drag lerps 0.5 → 2.8 and air stiffness lerps 14 → 2.2.
- The limbs can snap instantly to rest on a reset.

## 5. Face and tongue life
- **Blink:** an automatic timer (~2.2 s), animated eyelids, plus a manual blink button.
- **Jaw:** a target open amount, eased.
- **Breathing:** an idle breathing cycle on the spine.
- **Tongue pin:** the tongue chain bends to reach a world-space anchor, then releases.
- **Tongue dart:** a one-shot extend to a target with an `onHit` callback. In the prototype it eats the fly, which respawns 1.2–2.6 m away at 0.55–1.1 m height. The frog turns toward the target first if it's grounded.

## 6. The fly (collectible)
- A small body with a warm point light. It bobs on a sine orbit.
- It's the tongue-dart target, and it respawns after each catch.

## 7. Camera, lighting and scene
- A 44° perspective camera with OrbitControls (disabled while dragging).
- Hemisphere light, a warm key light with shadows, and a cool rim light.
- A dark arena cylinder with a polar grid overlay.
- Handles window resize (camera aspect and renderer size).

## 8. Debug and tuning features
- HUD panel with these buttons: Slingshot demo (F), Zap Fly (Space), Slow-Mo (0.25× time scale), Blink and Reset Position.
- Power and floppiness sliders.
- An automated demo pull with an eased pull-back, then release.
- `window.__demoSlingshot`, `__holdSlingshotPull`, `__releaseSlingshot`, `__dartTongue` and `__setTimeScale` hooks for testing.

## 9. Asset: `frog.glb` (source `frog.blend`)
- Rigged bones: Spine, Head, Jaw, eyelids, a tongue chain and the limb chains.
- The controller clamps the materials' specular color to ≤ 1.0 for correct PBR.
- **6.8 MB:** compress it (meshopt/Draco + smaller textures) for web performance.

## 10. Concept list (quick reference)
1. Tongue-anchored slingshot fling
2. Drag-distance power with a cancel deadzone
3. Ballistic arc preview
4. Velocity-following flight pitch and yaw
5. Squash/stretch on pull, launch and land
6. Spring-chain floppy limbs (ragdoll blend in the air, rest pose on the ground)
7. Tongue dart / snap to catch targets
8. Idle life: blink, breathe, jaw
9. Respawning collectible fly with glow and bob
10. Bouncy arena boundary
11. Slow-mo time scale
12. Live tuning panel, and automated demo/test hooks

## 11. Known gaps (not in the prototype)
- No scoring, opponents, hazards, timer or rounds.
- No follow camera, game HUD or audio.
- Not offline-safe (CDN imports).
