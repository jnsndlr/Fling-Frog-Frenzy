import * as THREE from 'three';

// ==============================================================================
// POND THEMES — every look parameter in one flat, data-driven object.
// SCHEMA lists each key once (type, range, panel group); a theme is a plain
// { key: value } map, so themes can be copied as JSON, edited live in the Look
// tab, and blended with lerpTheme(a, b, t) for the in-round lava transition.
// Colours are sRGB hex strings; numbers lerp linearly.
// ==============================================================================

export const SCHEMA = [
  // Sky + atmosphere
  ['skyTop', 'color', 'Sky'], ['skyHorizon', 'color', 'Sky'], ['skyGlow', 'color', 'Sky'],
  ['fogNear', 'num', 'Sky', 0, 200, 1], ['fogFar', 'num', 'Sky', 60, 600, 5],
  ['exposure', 'num', 'Sky', 0.5, 2, 0.01],
  // Lights
  ['sunColor', 'color', 'Light'], ['sunIntensity', 'num', 'Light', 0, 6, 0.05],
  ['sunAzimuth', 'num', 'Light', -180, 180, 1], ['sunElevation', 'num', 'Light', 10, 85, 1],
  ['hemiSky', 'color', 'Light'], ['hemiGround', 'color', 'Light'], ['hemiIntensity', 'num', 'Light', 0, 3, 0.05],
  ['rimColor', 'color', 'Light'], ['rimIntensity', 'num', 'Light', 0, 3, 0.05],
  ['underColor', 'color', 'Light'], ['underIntensity', 'num', 'Light', 0, 3, 0.05],
  // Water
  ['waterShallow', 'color', 'Water'], ['waterDeep', 'color', 'Water'], ['waterReflect', 'color', 'Water'],
  ['waterFoam', 'color', 'Water'], ['waterGlow', 'num', 'Water', 0, 3, 0.01],
  ['absorb', 'num', 'Water', 0.02, 0.6, 0.01], ['fresnel', 'num', 'Water', 0, 1, 0.01],
  ['causticGain', 'num', 'Water', 0, 2, 0.01], ['glintGain', 'num', 'Water', 0, 1.5, 0.01],
  ['capGain', 'num', 'Water', 0, 1, 0.01], ['capCover', 'num', 'Water', 0, 1, 0.01],
  ['waveSpeed', 'num', 'Water', 0, 3, 0.01],
  ['bedTint', 'color', 'Water'], ['bankTint', 'color', 'Water'],
  // Pads
  ['padDark', 'color', 'Pads'], ['padMid', 'color', 'Pads'], ['padLight', 'color', 'Pads'], ['padHi', 'color', 'Pads'],
  ['padCore', 'color', 'Pads'], ['padRim', 'color', 'Pads'], ['padEmissive', 'num', 'Pads', 0, 2, 0.01],
  // Shore props + particles
  ['reedColor', 'color', 'Props'], ['reedTip', 'color', 'Props'], ['reedSway', 'num', 'Props', 0, 2, 0.01],
  ['reedScorch', 'num', 'Props', 0, 1, 0.01], ['reedShove', 'num', 'Props', 0, 2, 0.01],
  ['windBreeze', 'num', 'Props', 0, 1, 0.01], ['windGust', 'num', 'Props', 0, 1.5, 0.01],
  ['moteColor', 'color', 'Props'], ['moteSize', 'num', 'Props', 0, 0.6, 0.01], ['moteRise', 'num', 'Props', -1, 4, 0.05],
  ['moteGlow', 'num', 'Props', 0, 3, 0.05],
].map(([key, type, group, min, max, step]) => ({ key, type, group, min, max, step }));

/** Lily Marsh: lush, sunny late-morning pond. */
export const marsh = {
  skyTop: '#3a7fc4', skyHorizon: '#cfe6dc', skyGlow: '#fff2c8',
  fogNear: 60, fogFar: 300, exposure: 1.12,
  sunColor: '#ffe6bc', sunIntensity: 2.6, sunAzimuth: 48, sunElevation: 48,
  hemiSky: '#cfe8ff', hemiGround: '#3d4a2a', hemiIntensity: 1.0,
  rimColor: '#b7f0ff', rimIntensity: 1.1,
  underColor: '#5fd0c0', underIntensity: 0.55,
  waterShallow: '#a9ecf1', waterDeep: '#3097a8', waterReflect: '#ccf2f2',
  waterFoam: '#f3fcfb', waterGlow: 0,
  absorb: 0.18, fresnel: 0.45, causticGain: 0.75, glintGain: 0.35,
  capGain: 0.3, capCover: 0.55, waveSpeed: 1,
  bedTint: '#ffffff', bankTint: '#ffffff',
  padDark: '#37855e', padMid: '#58a94c', padLight: '#86c040', padHi: '#b0d64a',
  padCore: '#3a8c52', padRim: '#3a8a58', padEmissive: 0,
  reedColor: '#ffffff', reedTip: '#ffffff', reedSway: 1, reedScorch: 0,
  reedShove: 1, windBreeze: 0.2, windGust: 0.8, // breeze/gust lean: 1 bends a soft reed ~45°
  moteColor: '#fff6c0', moteSize: 0.16, moteRise: 0.25, moteGlow: 0.8,
  // Reed bed layout (built once, not blended): ONE mix from the waterline to the
  // outer edge so the landing band never reads as its own zone. Only the mesh detail
  // (segments, shadow casting) changes past nearOut, which the eye can't pick out.
  reedBed: {
    blades: 11, heads: 1, widthK: 1.2, // leaves + cattails per clump
    spacing: 1.5, size: 1.6,           // clump grid (m) and scale, everywhere
    sizeJitter: 0.6, heightJitter: 0.5,
    nearIn: -3, nearOut: 8,            // shadow-casting, smoother-bending band
    waterKeep: 0.35,                   // density at nearIn (ramps to 1 at the shoreline)
  },
};

export const THEMES = { marsh };

const _ca = new THREE.Color(), _cb = new THREE.Color();
/** Blend two themes into `out` (reused, no allocation beyond the colour strings). */
export function lerpTheme(a, b, t, out = {}) {
  for (const { key, type } of SCHEMA) {
    if (type === 'color') out[key] = '#' + _ca.set(a[key]).lerp(_cb.set(b[key]), t).getHexString();
    else out[key] = a[key] + (b[key] - a[key]) * t;
  }
  return out;
}

/**
 * Shared uniforms for every themed shader (water, bed, reeds, motes, sky).
 * Materials Object.assign these into shader.uniforms, so one write updates all.
 */
export const themeUniforms = {
  uWaterShallow: { value: new THREE.Color() }, uWaterDeep: { value: new THREE.Color() },
  uWaterReflect: { value: new THREE.Color() }, uWaterFoam: { value: new THREE.Color() },
  uWaterGlow: { value: 0 }, uAbsorb: { value: 0.18 }, uFresnel: { value: 0.45 },
  uCausticGain: { value: 0.75 }, uGlintGain: { value: 0.35 },
  uCapGain: { value: 0.3 }, uCapCover: { value: 0.55 }, uWaveSpeed: { value: 1 },
  uSubDeep: { value: new THREE.Color() },
  uSkyTop: { value: new THREE.Color() }, uSkyHorizon: { value: new THREE.Color() },
  uSkyGlow: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uReedColor: { value: new THREE.Color() }, uReedTip: { value: new THREE.Color() }, uReedSway: { value: 1 }, uReedScorch: { value: 0 }, uReedShove: { value: 1 },
  uWindBreeze: { value: 0.2 }, uWindGust: { value: 0.8 },
  uMoteColor: { value: new THREE.Color() }, uMoteSize: { value: 0.16 }, uMoteRise: { value: 0.25 },
  uMoteGlow: { value: 0.8 },
};

/**
 * Push a theme into the scene. `t` = { renderer, scene, hemi, key, keyOffset, rim, under,
 * basinMat, bankMat, padUniforms, padMat }. Cheap enough to call every frame while blending.
 */
export function applyTheme(th, t) {
  const U = themeUniforms;
  t.renderer.toneMappingExposure = th.exposure;
  U.uSkyTop.value.set(th.skyTop);
  U.uSkyHorizon.value.set(th.skyHorizon);
  U.uSkyGlow.value.set(th.skyGlow);
  t.scene.fog.color.set(th.skyHorizon);
  t.scene.fog.near = th.fogNear;
  t.scene.fog.far = th.fogFar;
  t.scene.background?.isColor && t.scene.background.set(th.skyHorizon);

  const az = THREE.MathUtils.degToRad(th.sunAzimuth), el = THREE.MathUtils.degToRad(th.sunElevation);
  U.uSunDir.value.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  t.keyOffset.copy(U.uSunDir.value).multiplyScalar(120);
  t.key.color.set(th.sunColor); t.key.intensity = th.sunIntensity;
  t.hemi.color.set(th.hemiSky); t.hemi.groundColor.set(th.hemiGround); t.hemi.intensity = th.hemiIntensity;
  t.rim.color.set(th.rimColor); t.rim.intensity = th.rimIntensity;
  t.under.color.set(th.underColor); t.under.userData.base = th.underIntensity;

  U.uWaterShallow.value.set(th.waterShallow); U.uWaterDeep.value.set(th.waterDeep);
  U.uWaterReflect.value.set(th.waterReflect); U.uWaterFoam.value.set(th.waterFoam);
  U.uSubDeep.value.set(th.waterDeep).multiplyScalar(0.85);
  U.uWaterGlow.value = th.waterGlow; U.uAbsorb.value = th.absorb; U.uFresnel.value = th.fresnel;
  U.uCausticGain.value = th.causticGain; U.uGlintGain.value = th.glintGain;
  U.uCapGain.value = th.capGain; U.uCapCover.value = th.capCover; U.uWaveSpeed.value = th.waveSpeed;
  t.basinMat.color.set(th.bedTint);
  t.bankMat.color.set(th.bankTint);

  const P = t.padUniforms;
  P.uDark.value.set(th.padDark); P.uMid.value.set(th.padMid); P.uLight.value.set(th.padLight);
  P.uHi.value.set(th.padHi); P.uCore.value.set(th.padCore); P.uRimCol.value.set(th.padRim);
  t.padMat.emissive.set(th.padMid).multiplyScalar(th.padEmissive);

  U.uReedColor.value.set(th.reedColor); U.uReedTip.value.set(th.reedTip); U.uReedSway.value = th.reedSway; U.uReedScorch.value = th.reedScorch;
  U.uReedShove.value = th.reedShove; U.uWindBreeze.value = th.windBreeze; U.uWindGust.value = th.windGust;
  U.uMoteColor.value.set(th.moteColor); U.uMoteSize.value = th.moteSize;
  U.uMoteRise.value = th.moteRise; U.uMoteGlow.value = th.moteGlow;
}
