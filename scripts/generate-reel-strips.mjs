/**
 * Generate custom PNG reel strips for the 3D Fling Frog Frenzy slot machine directly from
 * the live game registries in src/Slot.js and src/Modifiers.js.
 *
 * Run:
 *   node scripts/generate-reel-strips.mjs
 *
 * Outputs:
 *   art/reel-mode.png       (6 tiles  @ 512x320 = 512x1920)
 *   art/reel-sky.png        (19 tiles @ 512x320 = 512x6080)
 *   art/reel-twist.png      (24 tiles @ 512x320 = 512x7680)
 *   art/reel-strips.json    (slot order & UV math metadata for Blender / Three.js)
 *   art/reel-sheets-preview.png (contact sheet preview of all 49 custom tiles)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { MODES, SKIES } from '../src/Slot.js';
import { TWISTS } from '../src/Modifiers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ART_DIR = path.join(ROOT, 'art');

const TILE_W = 512;
const TILE_H = 320;
const SLOTS_PER_REV = 9; // matches the 3D wheel circumference (~1:1 square pixels!)

const RARITY_STYLE = {
  common: {
    pillBg: '#2E6A1C',
    pillBorder: '#1B3F0E',
    pillText: '#F8FFE8',
    glow: 'rgba(130, 200, 60, 0.18)',
    badge: null,
    badgeBg: '#59A828',
  },
  spicy: {
    pillBg: '#C85E08',
    pillBorder: '#5C2402',
    pillText: '#FFF8E6',
    glow: 'rgba(255, 160, 35, 0.24)',
    badge: 'SPICY ×1.5',
    badgeBg: '#E87B10',
  },
  nasty: {
    pillBg: '#B81E1A',
    pillBorder: '#4D0A08',
    pillText: '#FFF2EE',
    glow: 'rgba(235, 55, 45, 0.24)',
    badge: 'NASTY ×2',
    badgeBg: '#D4261E',
  },
};

const OUT = '#2D180A'; // Bold storybook espresso outline

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ==============================================================================
// SHARED MINI-MOTIFS (composed cleanly for combo skies & themed twists!)
// ==============================================================================

function svgFrogHead(cx = 256, cy = 122, s = 1.0, {
  fill = '#76C222', belly = '#DCE890', mood = 'happy', warts = false, puffed = false,
} = {}) {
  const rx = (puffed ? 92 : 76) * s;
  const ry = (puffed ? 74 : 50) * s;
  const eyeY = cy - (puffed ? 50 : 38) * s;
  const eyeDx = (puffed ? 40 : 38) * s;
  let extra = '';
  if (warts) {
    extra += `
      <circle cx="${cx - 46 * s}" cy="${cy - 4 * s}" r="${7 * s}" fill="#59356E" stroke="${OUT}" stroke-width="${3 * s}"/>
      <circle cx="${cx + 48 * s}" cy="${cy + 4 * s}" r="${8 * s}" fill="#59356E" stroke="${OUT}" stroke-width="${3 * s}"/>
      <circle cx="${cx - 24 * s}" cy="${cy - 22 * s}" r="${5.5 * s}" fill="#59356E" stroke="${OUT}" stroke-width="${2.5 * s}"/>
    `;
  }
  const mouth = mood === 'grumpy'
    ? `<path d="M ${cx - 34 * s} ${cy + 14 * s} Q ${cx} ${cy - 4 * s} ${cx + 34 * s} ${cy + 14 * s}" fill="none" stroke="${OUT}" stroke-width="${6 * s}" stroke-linecap="round"/>`
    : mood === 'hungry'
      ? `<ellipse cx="${cx}" cy="${cy + 12 * s}" rx="${48 * s}" ry="${32 * s}" fill="#6B1410" stroke="${OUT}" stroke-width="${5 * s}"/>
         <ellipse cx="${cx}" cy="${cy + 26 * s}" rx="${32 * s}" ry="${14 * s}" fill="#F25A4A"/>`
      : `<path d="M ${cx - 42 * s} ${cy + 2 * s} Q ${cx} ${cy + 46 * s} ${cx + 42 * s} ${cy + 2 * s} Z" fill="#6B1410" stroke="${OUT}" stroke-width="${5 * s}" stroke-linejoin="round"/>
         <ellipse cx="${cx}" cy="${cy + 18 * s}" rx="${26 * s}" ry="${11 * s}" fill="#F25A4A"/>`;
  const eyeFill = mood === 'grumpy' ? '#FFD638' : '#FFFFFF';
  const pupilR = (mood === 'grumpy' ? 8 : 13) * s;
  return `
    <g>
      <ellipse cx="${cx}" cy="${cy + 6 * s}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${OUT}" stroke-width="${6 * s}"/>
      <ellipse cx="${cx}" cy="${cy + (puffed ? 34 : 26) * s}" rx="${rx * 0.68}" ry="${ry * 0.42}" fill="${belly}"/>
      ${extra}
      ${[-1, 1].map(side => `
        <circle cx="${cx + side * eyeDx}" cy="${eyeY}" r="${24 * s}" fill="${fill}" stroke="${OUT}" stroke-width="${5.5 * s}"/>
        <circle cx="${cx + side * eyeDx}" cy="${eyeY}" r="${15 * s}" fill="${eyeFill}" stroke="${OUT}" stroke-width="${3.5 * s}"/>
        <circle cx="${cx + side * eyeDx}" cy="${eyeY}" r="${pupilR}" fill="#1C110A"/>
        <circle cx="${cx + side * eyeDx - 4 * s}" cy="${eyeY - 5 * s}" r="${4.5 * s}" fill="#FFFFFF"/>
        ${mood === 'grumpy' ? `<line x1="${cx + side * (eyeDx - 16 * s)}" y1="${eyeY - 12 * s}" x2="${cx + side * (eyeDx + 16 * s)}" y2="${eyeY - 2 * s}" stroke="${OUT}" stroke-width="${5 * s}" stroke-linecap="round"/>` : ''}
      `).join('')}
      ${mouth}
    </g>`;
}

function svgLilyPad(cx, cy, rx = 80, ry = 36, { fill = '#6BB324', rim = '#4A8516', gold = false, dry = false } = {}) {
  const f = gold ? '#F5BD24' : dry ? '#B89B54' : fill;
  const hi = gold ? '#FFE36E' : dry ? '#D4B974' : '#8AD43B';
  return `
    <g>
      <path d="M ${cx + rx * 0.15} ${cy - ry * 0.1} L ${cx + rx * 0.86} ${cy - ry * 0.55}
               A ${rx} ${ry} 0 1 0 ${cx + rx * 0.92} ${cy + ry * 0.35} Z"
            fill="${f}" stroke="${OUT}" stroke-width="5.5" stroke-linejoin="round"/>
      <ellipse cx="${cx - rx * 0.14}" cy="${cy - ry * 0.08}" rx="${rx * 0.55}" ry="${ry * 0.48}" fill="${hi}" opacity="0.55"/>
      ${dry ? `<path d="M ${cx - 30} ${cy - 8} L ${cx - 8} ${cy + 4} L ${cx - 18} ${cy + 16} M ${cx + 8} ${cy - 14} L ${cx - 4} ${cy + 2}" fill="none" stroke="#6E4E1E" stroke-width="3.5" stroke-linecap="round"/>` : ''}
    </g>`;
}

function svgBug(cx, cy, s = 1.0, { body = '#4AB8D8', wing = '#C8F0FF', glow = false } = {}) {
  return `
    <g>
      ${glow ? `<circle cx="${cx}" cy="${cy}" r="${32 * s}" fill="#FFE45C" opacity="0.45"/>` : ''}
      <ellipse cx="${cx - 18 * s}" cy="${cy - 12 * s}" rx="${18 * s}" ry="${10 * s}" transform="rotate(-25 ${cx - 18 * s} ${cy - 12 * s})" fill="${wing}" stroke="${OUT}" stroke-width="${3.5 * s}"/>
      <ellipse cx="${cx + 18 * s}" cy="${cy - 12 * s}" rx="${18 * s}" ry="${10 * s}" transform="rotate(25 ${cx + 18 * s} ${cy - 12 * s})" fill="${wing}" stroke="${OUT}" stroke-width="${3.5 * s}"/>
      <ellipse cx="${cx}" cy="${cy}" rx="${16 * s}" ry="${14 * s}" fill="${body}" stroke="${OUT}" stroke-width="${4 * s}"/>
      <circle cx="${cx - 5 * s}" cy="${cy - 3 * s}" r="${3.5 * s}" fill="#FFFFFF"/>
      <circle cx="${cx + 5 * s}" cy="${cy - 3 * s}" r="${3.5 * s}" fill="#FFFFFF"/>
    </g>`;
}

function svgSkyBackdrop(bgTop, bgBot, border = OUT) {
  const id = 'g' + Math.random().toString(36).slice(2, 8);
  return `
    <defs>
      <linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${bgTop}"/>
        <stop offset="100%" stop-color="${bgBot}"/>
      </linearGradient>
    </defs>
    <rect x="86" y="24" width="340" height="190" rx="34" fill="url(#${id})" stroke="${border}" stroke-width="6"/>`;
}

function svgMoon(cx, cy, r = 38, color = '#FFF0A8', bg = '#1A2454') {
  return `
    <g>
      <circle cx="${cx}" cy="${cy}" r="${r + 12}" fill="${color}" opacity="0.22"/>
      <path d="M ${cx + r * 0.25} ${cy - r * 0.92} A ${r} ${r} 0 1 0 ${cx + r * 0.85} ${cy + r * 0.55}
               A ${r * 0.78} ${r * 0.78} 0 1 1 ${cx + r * 0.25} ${cy - r * 0.92} Z"
            fill="${color}" stroke="${OUT}" stroke-width="4.5" stroke-linejoin="round"/>
    </g>`;
}

function svgCloud(cx, cy, s = 1.0, fill = '#546478') {
  return `
    <path d="M ${cx - 58 * s} ${cy + 16 * s}
             Q ${cx - 72 * s} ${cy + 16 * s} ${cx - 72 * s} ${cy}
             Q ${cx - 72 * s} ${cy - 20 * s} ${cx - 46 * s} ${cy - 22 * s}
             Q ${cx - 36 * s} ${cy - 48 * s} ${cx - 4 * s} ${cy - 46 * s}
             Q ${cx + 22 * s} ${cy - 50 * s} ${cx + 36 * s} ${cy - 24 * s}
             Q ${cx + 68 * s} ${cy - 22 * s} ${cx + 68 * s} ${cy}
             Q ${cx + 68 * s} ${cy + 16 * s} ${cx + 50 * s} ${cy + 16 * s} Z"
          fill="${fill}" stroke="${OUT}" stroke-width="${5 * s}" stroke-linejoin="round"/>`;
}

function svgBolt(cx, cy, s = 1.0, fill = '#FFE038') {
  return `
    <polygon points="${cx + 6 * s},${cy - 34 * s} ${cx - 22 * s},${cy + 4 * s} ${cx - 2 * s},${cy + 4 * s}
                     ${cx - 14 * s},${cy + 44 * s} ${cx + 24 * s},${cy - 6 * s} ${cx + 4 * s},${cy - 6 * s}"
             fill="${fill}" stroke="${OUT}" stroke-width="${4.5 * s}" stroke-linejoin="round"/>`;
}

function svgWind(cx, cy, color = '#D8F6FF', s = 1.0) {
  return `
    <g fill="none" stroke="${color}" stroke-width="${7 * s}" stroke-linecap="round">
      <path d="M ${cx - 88 * s} ${cy - 18 * s} Q ${cx - 15 * s} ${cy - 22 * s} ${cx + 42 * s} ${cy - 20 * s}
               C ${cx + 70 * s} ${cy - 20 * s} ${cx + 70 * s} ${cy - 48 * s} ${cx + 46 * s} ${cy - 44 * s}"/>
      <path d="M ${cx - 98 * s} ${cy + 6 * s} Q ${cx} ${cy + 2 * s} ${cx + 76 * s} ${cy + 6 * s}
               C ${cx + 102 * s} ${cy + 6 * s} ${cx + 100 * s} ${cy - 18 * s} ${cx + 78 * s} ${cy - 16 * s}"/>
      <path d="M ${cx - 64 * s} ${cy + 28 * s} Q ${cx} ${cy + 26 * s} ${cx + 44 * s} ${cy + 28 * s}
               C ${cx + 64 * s} ${cy + 28 * s} ${cx + 64 * s} ${cy + 50 * s} ${cx + 42 * s} ${cy + 46 * s}"/>
    </g>`;
}

function svgFogBands(y0 = 132, color = '#DCE8EC', opacity = 0.88) {
  return `
    <g opacity="${opacity}">
      <rect x="100" y="${y0}" width="220" height="22" rx="11" fill="${color}" stroke="#7A949E" stroke-width="3"/>
      <rect x="175" y="${y0 + 26}" width="235" height="24" rx="12" fill="${color}" stroke="#7A949E" stroke-width="3"/>
      <rect x="115" y="${y0 + 54}" width="250" height="22" rx="11" fill="${color}" stroke="#7A949E" stroke-width="3"/>
    </g>`;
}

function svgRain(xStart = 160, yStart = 130, count = 5, color = '#7FD6FF') {
  return Array.from({ length: count }, (_, i) => {
    const x = xStart + i * 44;
    const y = yStart + (i % 2) * 14;
    return `<line x1="${x}" y1="${y}" x2="${x - 16}" y2="${y + 42}" stroke="${color}" stroke-width="6" stroke-linecap="round"/>`;
  }).join('');
}

function svgSparkle(cx, cy, r = 16, fill = '#FFF48C') {
  return `<path d="M ${cx} ${cy - r} Q ${cx + r * 0.18} ${cy - r * 0.18} ${cx + r} ${cy}
                   Q ${cx + r * 0.18} ${cy + r * 0.18} ${cx} ${cy + r}
                   Q ${cx - r * 0.18} ${cy + r * 0.18} ${cx - r} ${cy}
                   Q ${cx - r * 0.18} ${cy - r * 0.18} ${cx} ${cy - r} Z"
                fill="${fill}" stroke="${OUT}" stroke-width="2.5"/>`;
}

function svgFlame(cx, cy, s = 1.0) {
  return `
    <path d="M ${cx} ${cy - 48 * s}
             C ${cx + 24 * s} ${cy - 18 * s} ${cx + 38 * s} ${cy + 12 * s} ${cx + 22 * s} ${cy + 36 * s}
             C ${cx + 10 * s} ${cy + 48 * s} ${cx - 10 * s} ${cy + 48 * s} ${cx - 22 * s} ${cy + 36 * s}
             C ${cx - 38 * s} ${cy + 12 * s} ${cx - 20 * s} ${cy - 16 * s} ${cx} ${cy - 48 * s} Z"
          fill="#FF571A" stroke="${OUT}" stroke-width="${4.5 * s}"/>
    <path d="M ${cx} ${cy - 18 * s}
             C ${cx + 14 * s} ${cy + 4 * s} ${cx + 18 * s} ${cy + 26 * s} ${cx} ${cy + 34 * s}
             C ${cx - 18 * s} ${cy + 26 * s} ${cx - 14 * s} ${cy + 4 * s} ${cx} ${cy - 18 * s} Z"
          fill="#FFD63A"/>`;
}

function svgHawkSilhouette(cx, cy, s = 1.0, fill = '#8C4E24') {
  return `
    <g>
      <path d="M ${cx} ${cy - 10 * s}
               C ${cx - 26 * s} ${cy - 42 * s} ${cx - 72 * s} ${cy - 34 * s} ${cx - 96 * s} ${cy - 8 * s}
               C ${cx - 64 * s} ${cy - 4 * s} ${cx - 36 * s} ${cy + 8 * s} ${cx - 16 * s} ${cy + 14 * s}
               L ${cx} ${cy + 34 * s} L ${cx + 16 * s} ${cy + 14 * s}
               C ${cx + 36 * s} ${cy + 8 * s} ${cx + 64 * s} ${cy - 4 * s} ${cx + 96 * s} ${cy - 8 * s}
               C ${cx + 72 * s} ${cy - 34 * s} ${cx + 26 * s} ${cy - 42 * s} ${cx} ${cy - 10 * s} Z"
            fill="${fill}" stroke="${OUT}" stroke-width="${4.5 * s}" stroke-linejoin="round"/>
      <polygon points="${cx - 6 * s},${cy - 4 * s} ${cx + 6 * s},${cy - 4 * s} ${cx},${cy + 10 * s}" fill="#FFB826" stroke="${OUT}" stroke-width="${2.5 * s}"/>
    </g>`;
}

function svgBassFish(cx, cy, s = 1.0, flip = 1) {
  return `
    <g transform="translate(${cx},${cy}) scale(${flip * s},${s})">
      <polygon points="48,-24 82,-38 72,0 82,38 48,24" fill="#3B8E6E" stroke="${OUT}" stroke-width="5" stroke-linejoin="round"/>
      <path d="M -22,-34 Q 10,-58 38,-28" fill="#3B8E6E" stroke="${OUT}" stroke-width="5"/>
      <ellipse cx="0" cy="0" rx="64" ry="34" fill="#46A678" stroke="${OUT}" stroke-width="5.5"/>
      <ellipse cx="-2" cy="14" rx="48" ry="15" fill="#C6E49C"/>
      <path d="M -62,6 Q -34,16 -18,6 L -34,26 Z" fill="#7E1B18" stroke="${OUT}" stroke-width="4" stroke-linejoin="round"/>
      <circle cx="-34" cy="-10" r="10" fill="#FFE650" stroke="${OUT}" stroke-width="3.5"/>
      <circle cx="-36" cy="-10" r="4.5" fill="#1A0E08"/>
    </g>`;
}

// ==============================================================================
// ALL 49 BESPOKE FACE ILLUSTRATIONS (6 MODES + 19 SKIES + 24 TWISTS)
// ==============================================================================

const ICONS = {
  // ---------- MODES (6) ----------
  classic: () => `
    ${svgLilyPad(256, 178, 108, 30)}
    ${svgFrogHead(244, 122, 0.96)}
    ${svgBug(360, 74, 0.85, { body: '#FFD038', glow: true })}
  `,
  king: () => `
    ${svgLilyPad(256, 170, 118, 38, { gold: true })}
    <g>
      <polygon points="184,148 172,72 220,104 256,50 292,104 340,72 328,148"
               fill="#FFD22E" stroke="${OUT}" stroke-width="6" stroke-linejoin="round"/>
      <rect x="180" y="138" width="152" height="22" rx="8" fill="#E89A14" stroke="${OUT}" stroke-width="5.5"/>
      <circle cx="256" cy="116" r="11" fill="#E62B28" stroke="${OUT}" stroke-width="3.5"/>
      <circle cx="212" cy="124" r="8" fill="#2E96E8" stroke="${OUT}" stroke-width="3"/>
      <circle cx="300" cy="124" r="8" fill="#2E96E8" stroke="${OUT}" stroke-width="3"/>
      ${svgSparkle(164, 58, 14)}
      ${svgSparkle(350, 58, 14)}
    </g>
  `,
  toad: () => `
    <circle cx="148" cy="74" r="16" fill="#A0E838" opacity="0.7" stroke="${OUT}" stroke-width="3"/>
    <circle cx="366" cy="84" r="13" fill="#A0E838" opacity="0.7" stroke="${OUT}" stroke-width="3"/>
    <circle cx="348" cy="176" r="10" fill="#A0E838" opacity="0.7" stroke="${OUT}" stroke-width="2.5"/>
    <circle cx="164" cy="172" r="12" fill="#A0E838" opacity="0.7" stroke="${OUT}" stroke-width="2.5"/>
    ${svgFrogHead(256, 128, 1.0, { fill: '#7B4E96', belly: '#B8C478', mood: 'grumpy', warts: true })}
  `,
  stash: () => `
    <ellipse cx="256" cy="156" rx="108" ry="48" fill="#9E5B24" stroke="${OUT}" stroke-width="6"/>
    <ellipse cx="256" cy="144" rx="90" ry="34" fill="#633310" stroke="${OUT}" stroke-width="4.5"/>
    ${svgBug(220, 124, 0.85, { body: '#52C4E8' })}
    ${svgBug(290, 124, 0.85, { body: '#FF70A6' })}
    ${svgBug(256, 102, 0.92, { body: '#FFD038', glow: true })}
    <polygon points="344,44 358,72 390,68 368,90 384,116 354,104 334,126 336,94 308,82 336,72"
             fill="#FF981A" stroke="${OUT}" stroke-width="4.5" stroke-linejoin="round"/>
  `,
  potato: () => `
    ${svgHawkSilhouette(256, 66, 0.92, '#7D421C')}
    <circle cx="256" cy="146" r="52" fill="#E83B1E" stroke="${OUT}" stroke-width="6"/>
    <circle cx="256" cy="146" r="34" fill="#FF8C24" stroke="${OUT}" stroke-width="4"/>
    <circle cx="256" cy="146" r="14" fill="#FFF066"/>
    <path d="M 294 112 Q 316 94 330 104" fill="none" stroke="${OUT}" stroke-width="5.5" stroke-linecap="round"/>
    ${svgSparkle(338, 102, 18, '#FFE848')}
  `,
  rally: () => `
    ${svgLilyPad(256, 184, 96, 26)}
    <ellipse cx="256" cy="118" rx="68" ry="68" fill="none" stroke="#FFB81C" stroke-width="16"/>
    <ellipse cx="256" cy="118" rx="68" ry="68" fill="none" stroke="${OUT}" stroke-width="4.5"/>
    <g transform="translate(274,42) rotate(14)">
      <rect x="0" y="0" width="8" height="96" rx="4" fill="#E6D2B0" stroke="${OUT}" stroke-width="3.5"/>
      <rect x="8" y="4" width="66" height="44" rx="4" fill="#FFFFFF" stroke="${OUT}" stroke-width="4"/>
      <rect x="8" y="4" width="22" height="22" fill="#222"/>
      <rect x="52" y="4" width="22" height="22" fill="#222"/>
      <rect x="30" y="26" width="22" height="22" fill="#222"/>
    </g>
  `,

  // ---------- SKIES (19) ----------
  clear: () => `
    ${svgSkyBackdrop('#62C8F8', '#B8ECFF')}
    <circle cx="222" cy="108" r="42" fill="#FFD438" stroke="${OUT}" stroke-width="5.5"/>
    ${Array.from({ length: 8 }, (_, i) => {
      const a = (i * Math.PI) / 4;
      return `<line x1="${222 + 52 * Math.cos(a)}" y1="${108 + 52 * Math.sin(a)}" x2="${222 + 68 * Math.cos(a)}" y2="${108 + 68 * Math.sin(a)}" stroke="#FFAE18" stroke-width="7" stroke-linecap="round"/>`;
    }).join('')}
    ${svgCloud(302, 152, 0.85, '#FFFFFF')}
  `,
  night: () => `
    ${svgSkyBackdrop('#131C48', '#2A3A7A')}
    ${svgMoon(246, 114, 44)}
    ${svgSparkle(150, 74, 14, '#FFF6AA')}
    ${svgSparkle(340, 72, 18, '#FFF6AA')}
    ${svgSparkle(358, 142, 12, '#A8E4FF')}
    ${svgSparkle(170, 162, 11, '#B4F868')}
  `,
  fog: () => `
    ${svgSkyBackdrop('#8FA6B0', '#C4D4D8')}
    ${svgHawkSilhouette(256, 86, 0.72, '#546872')}
    ${svgFogBands(116, '#E4EFF2', 0.92)}
  `,
  wind: () => `
    ${svgSkyBackdrop('#72C2DF', '#BCEAF6')}
    ${svgWind(250, 118, '#FFFFFF', 1.05)}
    <ellipse cx="164" cy="76" rx="18" ry="9" transform="rotate(-24 164 76)" fill="#6EC428" stroke="${OUT}" stroke-width="3.5"/>
    <ellipse cx="354" cy="164" rx="16" ry="8" transform="rotate(20 354 164)" fill="#88D638" stroke="${OUT}" stroke-width="3.5"/>
  `,
  storm: () => `
    ${svgSkyBackdrop('#2D3C54', '#566C86')}
    ${svgRain(170, 142, 5)}
    ${svgCloud(256, 104, 1.15, '#4A5B72')}
    ${svgBolt(256, 150, 1.0, '#FFE038')}
  `,
  electricStorm: () => `
    ${svgSkyBackdrop('#1B2244', '#402658')}
    ${svgCloud(256, 92, 1.15, '#3E4868')}
    ${svgBolt(218, 148, 0.95, '#66F0FF')}
    ${svgBolt(296, 148, 0.95, '#FFE844')}
    ${svgFlame(256, 180, 0.58)}
  `,
  goldenHour: () => `
    ${svgSkyBackdrop('#FF8A34', '#FFE074')}
    <circle cx="256" cy="146" r="54" fill="#FFF08A" stroke="${OUT}" stroke-width="5"/>
    <rect x="89" y="160" width="334" height="51" rx="18" fill="#D96E24" opacity="0.88"/>
    ${svgSparkle(164, 80, 18, '#FFF8A8')}
    ${svgSparkle(348, 86, 18, '#FFF8A8')}
  `,
  bloodMoon: () => `
    ${svgSkyBackdrop('#240810', '#66121A')}
    <circle cx="256" cy="118" r="66" fill="#E82424" opacity="0.28"/>
    <circle cx="256" cy="118" r="52" fill="#DF2620" stroke="${OUT}" stroke-width="6"/>
    <circle cx="236" cy="100" r="14" fill="#B81614" opacity="0.6"/>
    <circle cx="274" cy="134" r="10" fill="#B81614" opacity="0.6"/>
    <circle cx="272" cy="96" r="7" fill="#FF6E5A" opacity="0.5"/>
  `,
  foggyNight: () => `
    ${svgSkyBackdrop('#162244', '#465874')}
    ${svgMoon(220, 88, 34)}
    ${svgSparkle(338, 66, 14, '#FFF6AA')}
    ${svgFogBands(122, '#B6C8D6', 0.90)}
  `,
  nightStorm: () => `
    ${svgSkyBackdrop('#0F1638', '#2C3C68')}
    ${svgMoon(160, 74, 26)}
    ${svgRain(186, 144, 4, '#6EC8FF')}
    ${svgCloud(272, 102, 1.05, '#3A4A68')}
    ${svgBolt(272, 150, 0.95, '#FFE038')}
  `,
  downpour: () => `
    ${svgSkyBackdrop('#405262', '#7C92A0')}
    ${svgRain(146, 126, 6, '#90DEFF')}
    ${svgCloud(256, 94, 1.12, '#566B7C')}
    ${svgBolt(256, 140, 0.85, '#FFE448')}
    ${svgFogBands(152, '#C8D8E0', 0.78)}
  `,
  squall: () => `
    ${svgSkyBackdrop('#283C54', '#5A7894')}
    ${svgWind(250, 146, '#BCEEFF', 0.92)}
    ${svgCloud(246, 92, 1.05, '#4A5E76')}
    ${svgBolt(260, 144, 0.92, '#FFE038')}
  `,
  howlingNight: () => `
    ${svgSkyBackdrop('#121B46', '#2B4278')}
    ${svgMoon(188, 84, 32)}
    ${svgSparkle(340, 62, 14, '#FFF6AA')}
    ${svgWind(264, 144, '#A8E2FF', 0.96)}
  `,
  ghostWind: () => `
    ${svgSkyBackdrop('#58727E', '#9EB4BE')}
    ${svgWind(250, 96, '#E4FFFF', 0.96)}
    ${svgFogBands(132, '#DCEAEF', 0.88)}
  `,
  mistyMorning: () => `
    ${svgSkyBackdrop('#F59848', '#FFE29A')}
    <circle cx="256" cy="116" r="44" fill="#FFF298" stroke="${OUT}" stroke-width="4.5"/>
    ${svgSparkle(162, 72, 15, '#FFF8B8')}
    ${svgSparkle(350, 74, 15, '#FFF8B8')}
    ${svgFogBands(132, '#FFF2D8', 0.86)}
  `,
  harvestBreeze: () => `
    ${svgSkyBackdrop('#EE7C2E', '#FFD86E')}
    <circle cx="196" cy="96" r="36" fill="#FFF08A" stroke="${OUT}" stroke-width="4.5"/>
    ${svgWind(266, 138, '#FFF6D0', 0.94)}
    ${svgSparkle(346, 72, 16, '#FFF8A8')}
  `,
  bloodStorm: () => `
    ${svgSkyBackdrop('#240812', '#641420')}
    <circle cx="182" cy="84" r="38" fill="#E82622" stroke="${OUT}" stroke-width="5"/>
    ${svgCloud(280, 108, 1.02, '#6A4C5C')}
    ${svgBolt(280, 154, 0.96, '#FFE038')}
  `,
  wildfire: () => `
    ${svgSkyBackdrop('#3A140C', '#8C2A12')}
    ${svgWind(254, 90, '#FFB86C', 0.92)}
    ${svgFlame(196, 154, 0.85)}
    ${svgFlame(260, 144, 1.05)}
    ${svgFlame(322, 158, 0.82)}
    ${svgBolt(340, 88, 0.65, '#FFE848')}
  `,
  deadOfNight: () => `
    ${svgSkyBackdrop('#080C22', '#202C4A')}
    ${svgMoon(160, 72, 26, '#DDE6FF')}
    ${svgCloud(272, 96, 1.02, '#2B3652')}
    ${svgBolt(276, 142, 0.90, '#FFE448')}
    ${svgFogBands(146, '#8498B0', 0.84)}
  `,

  // ---------- TWISTS (24) ----------
  lowGravity: () => `
    <g stroke="#5CB8E8" stroke-width="5.5" stroke-linecap="round">
      <line x1="158" y1="184" x2="158" y2="112"/>
      <polyline points="142,128 158,108 174,128" fill="none"/>
      <line x1="354" y1="184" x2="354" y2="112"/>
      <polyline points="338,128 354,108 370,128" fill="none"/>
    </g>
    ${svgFrogHead(256, 106, 0.88)}
    ${svgCloud(256, 186, 0.65, '#FFFFFF')}
  `,
  heavyGravity: () => `
    <g stroke="#D95C18" stroke-width="6" stroke-linecap="round">
      <line x1="154" y1="42" x2="154" y2="108"/>
      <polyline points="138,90 154,112 170,90" fill="none"/>
      <line x1="358" y1="42" x2="358" y2="108"/>
      <polyline points="342,90 358,112 374,90" fill="none"/>
    </g>
    <path d="M 192 92 L 320 92 L 344 196 L 168 196 Z" fill="#4E5666" stroke="${OUT}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M 220 92 C 220 56 292 56 292 92" fill="none" stroke="#4E5666" stroke-width="16"/>
    <path d="M 220 92 C 220 56 292 56 292 92" fill="none" stroke="${OUT}" stroke-width="5"/>
    <text x="256" y="164" font-family="Arial Rounded MT Bold, sans-serif" font-size="46" font-weight="bold" text-anchor="middle" fill="#F2F6FA">10T</text>
  `,
  bouncyPads: () => `
    <path d="M 222 204 L 290 188 L 222 172 L 290 156 L 222 140 L 290 124 L 256 112" fill="none" stroke="${OUT}" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M 222 204 L 290 188 L 222 172 L 290 156 L 222 140 L 290 124 L 256 112" fill="none" stroke="#C8D6E4" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
    ${svgLilyPad(256, 94, 96, 28)}
    <path d="M 182 54 Q 256 20 330 54" fill="none" stroke="#FF9C1A" stroke-width="6.5" stroke-dasharray="12 10" stroke-linecap="round"/>
  `,
  tinyPads: () => `
    ${svgLilyPad(256, 126, 48, 22)}
    <g stroke="#E06214" stroke-width="6.5" stroke-linecap="round" fill="none">
      <line x1="126" y1="62" x2="186" y2="96"/>
      <polyline points="168,98 190,98 180,78"/>
      <line x1="386" y1="62" x2="326" y2="96"/>
      <polyline points="344,98 322,98 332,78"/>
      <line x1="126" y1="190" x2="186" y2="156"/>
      <polyline points="168,154 190,154 180,174"/>
      <line x1="386" y1="190" x2="326" y2="156"/>
      <polyline points="344,154 322,154 332,174"/>
    </g>
  `,
  swarm: () => `
    ${svgBug(176, 86, 0.85, { body: '#52C4E8' })}
    ${svgBug(332, 82, 0.85, { body: '#FF70A6' })}
    ${svgBug(256, 124, 1.05, { body: '#7AD428' })}
    ${svgBug(174, 168, 0.82, { body: '#FFD038' })}
    ${svgBug(338, 166, 0.82, { body: '#B064DE' })}
  `,
  powerFrenzy: () => `
    <polygon points="256,30 278,86 338,90 292,128 308,188 256,154 204,188 220,128 174,90 234,86"
             fill="#FFD42E" stroke="${OUT}" stroke-width="5.5" stroke-linejoin="round"/>
    ${svgBug(256, 122, 1.05, { body: '#FF5A9C', wing: '#FFF6B8', glow: true })}
    ${svgSparkle(148, 72, 16)}
    ${svgSparkle(364, 72, 16)}
    ${svgSparkle(362, 174, 14, '#7EE8FF')}
  `,
  doubleBass: () => `
    ${svgBassFish(234, 84, 0.88, 1)}
    ${svgBassFish(278, 162, 0.88, -1)}
  `,
  hawkSeason: () => `
    ${svgHawkSilhouette(216, 86, 0.92, '#8A4A20')}
    ${svgHawkSilhouette(298, 158, 0.92, '#6A3614')}
  `,
  peacefulPond: () => `
    <ellipse cx="256" cy="176" rx="126" ry="32" fill="#82D4EE" opacity="0.55"/>
    ${svgLilyPad(256, 164, 102, 32)}
    <g>
      <ellipse cx="212" cy="128" rx="34" ry="18" transform="rotate(-28 212 128)" fill="#E26492" stroke="${OUT}" stroke-width="4.5"/>
      <ellipse cx="300" cy="128" rx="34" ry="18" transform="rotate(28 300 128)" fill="#E26492" stroke="${OUT}" stroke-width="4.5"/>
      <ellipse cx="234" cy="108" rx="28" ry="38" transform="rotate(-16 234 108)" fill="#F68EB4" stroke="${OUT}" stroke-width="4.5"/>
      <ellipse cx="278" cy="108" rx="28" ry="38" transform="rotate(16 278 108)" fill="#F68EB4" stroke="${OUT}" stroke-width="4.5"/>
      <ellipse cx="256" cy="102" rx="24" ry="44" fill="#FFB2CC" stroke="${OUT}" stroke-width="4.5"/>
      <circle cx="256" cy="124" r="14" fill="#FFD63A" stroke="${OUT}" stroke-width="3.5"/>
    </g>
  `,
  glassJaw: () => `
    <circle cx="256" cy="122" r="76" fill="#A8E8FF" stroke="${OUT}" stroke-width="6"/>
    <ellipse cx="232" cy="92" rx="24" ry="12" transform="rotate(-30 232 92)" fill="#FFFFFF" opacity="0.7"/>
    <path d="M 256 46 L 242 92 L 274 114 L 236 146 L 260 198" fill="none" stroke="${OUT}" stroke-width="5.5" stroke-linejoin="round"/>
    <path d="M 242 92 L 198 112 M 274 114 L 318 102" fill="none" stroke="${OUT}" stroke-width="4.5" stroke-linecap="round"/>
  `,
  fatFrogs: () => `
    <ellipse cx="256" cy="192" rx="126" ry="22" fill="#5CBCE0" opacity="0.55"/>
    ${svgLilyPad(256, 184, 108, 22)}
    ${svgFrogHead(256, 118, 1.18, { puffed: true })}
  `,
  bugRain: () => `
    ${svgCloud(256, 74, 1.05, '#DDEAF4')}
    ${svgBug(184, 152, 0.82, { body: '#52C4E8' })}
    ${svgBug(256, 174, 0.88, { body: '#FFD038' })}
    ${svgBug(328, 150, 0.82, { body: '#FF70A6' })}
  `,
  skittish: () => `
    <g stroke="#FF8C24" stroke-width="6" stroke-linecap="round">
      <line x1="112" y1="98" x2="184" y2="98"/>
      <line x1="98" y1="126" x2="176" y2="126"/>
      <line x1="122" y1="154" x2="188" y2="154"/>
    </g>
    ${svgBug(298, 124, 1.55, { body: '#48A8E8', wing: '#D4F4FF' })}
    <text x="358" y="80" font-family="Arial Rounded MT Bold, sans-serif" font-size="48" font-weight="bold" fill="#E02E24" stroke="${OUT}" stroke-width="2">!</text>
  `,
  drifting: () => `
    <path d="M 148 124 A 108 66 0 1 1 256 190" fill="none" stroke="#2C98D4" stroke-width="11" stroke-linecap="round"/>
    <polygon points="244,174 282,190 244,206" fill="#2C98D4" stroke="${OUT}" stroke-width="3"/>
    ${svgLilyPad(256, 122, 68, 30)}
  `,
  whirlStorm: () => `
    <g fill="none" stroke-linecap="round">
      <ellipse cx="256" cy="126" rx="108" ry="66" stroke="#1E6C9E" stroke-width="12"/>
      <ellipse cx="256" cy="126" rx="76" ry="44" stroke="#36A4D8" stroke-width="11"/>
      <ellipse cx="256" cy="126" rx="46" ry="26" stroke="#8CE4FF" stroke-width="9"/>
      <ellipse cx="256" cy="126" rx="18" ry="11" fill="#0E3454" stroke="${OUT}" stroke-width="4"/>
    </g>
  `,
  snakeParty: () => `
    <path d="M 156 178 C 156 126 356 140 356 172 C 356 202 184 204 184 166 C 184 128 296 126 276 86"
          fill="none" stroke="${OUT}" stroke-width="34" stroke-linecap="round"/>
    <path d="M 156 178 C 156 126 356 140 356 172 C 356 202 184 204 184 166 C 184 128 296 126 276 86"
          fill="none" stroke="#5EA824" stroke-width="22" stroke-linecap="round"/>
    <ellipse cx="268" cy="76" rx="34" ry="24" fill="#6BB828" stroke="${OUT}" stroke-width="5"/>
    <circle cx="256" cy="70" r="7" fill="#FFE038" stroke="${OUT}" stroke-width="2.5"/>
    <circle cx="256" cy="70" r="3" fill="#1A0E08"/>
    <path d="M 234 80 L 204 86 L 194 78 M 204 86 L 194 96" fill="none" stroke="#E82824" stroke-width="4.5" stroke-linecap="round"/>
  `,
  noPuff: () => `
    ${svgFrogHead(256, 128, 0.92, { puffed: true })}
    <circle cx="256" cy="122" r="82" fill="none" stroke="#DE241E" stroke-width="16"/>
    <line x1="198" y1="64" x2="314" y2="180" stroke="#DE241E" stroke-width="16" stroke-linecap="round"/>
    <circle cx="256" cy="122" r="82" fill="none" stroke="${OUT}" stroke-width="3.5"/>
  `,
  puffParty: () => `
    ${svgFrogHead(256, 124, 1.08, { puffed: true })}
    ${svgSparkle(136, 66, 16, '#FF6CB8')}
    ${svgSparkle(374, 72, 16, '#58D8FF')}
    ${svgSparkle(366, 176, 14, '#FFE038')}
    ${svgSparkle(144, 174, 14, '#92F238')}
  `,
  frozenPond: () => `
    <circle cx="256" cy="124" r="82" fill="#9CE4FF" stroke="${OUT}" stroke-width="6"/>
    <g stroke="#FFFFFF" stroke-width="8" stroke-linecap="round">
      ${[0, 60, 120].map(deg => `
        <g transform="rotate(${deg} 256 124)">
          <line x1="256" y1="62" x2="256" y2="186"/>
          <polyline points="240,80 256,96 272,80" fill="none"/>
          <polyline points="240,168 256,152 272,168" fill="none"/>
        </g>
      `).join('')}
    </g>
  `,
  hungry: () => `
    ${svgFrogHead(256, 126, 0.96, { mood: 'hungry' })}
    <g stroke="${OUT}" stroke-width="4" fill="#DCE4EC">
      <rect x="122" y="106" width="12" height="84" rx="5"/>
      <path d="M 114 62 L 114 108 L 142 108 L 142 62" fill="none" stroke="#9EAAB8" stroke-width="6" stroke-linecap="round"/>
      <line x1="128" y1="62" x2="128" y2="108" stroke="#9EAAB8" stroke-width="6" stroke-linecap="round"/>
      <path d="M 378 62 C 396 62 396 114 378 122 L 378 190 L 366 190 L 366 62 Z"/>
    </g>
  `,
  payback: () => `
    <circle cx="256" cy="122" r="76" fill="#FFF2E8" stroke="#D4221C" stroke-width="14"/>
    <circle cx="256" cy="122" r="46" fill="#FFF2E8" stroke="#D4221C" stroke-width="12"/>
    <circle cx="256" cy="122" r="18" fill="#D4221C"/>
    <g stroke="${OUT}" stroke-width="5" stroke-linecap="round">
      <line x1="256" y1="30" x2="256" y2="70"/>
      <line x1="256" y1="174" x2="256" y2="214"/>
      <line x1="164" y1="122" x2="204" y2="122"/>
      <line x1="308" y1="122" x2="348" y2="122"/>
    </g>
  `,
  bigHeads: () => `
    <g stroke="${OUT}" stroke-width="4.5" stroke-linecap="round">
      <line x1="234" y1="186" x2="210" y2="200"/>
      <line x1="278" y1="186" x2="302" y2="200"/>
    </g>
    <ellipse cx="256" cy="188" rx="24" ry="16" fill="#5A9A1C" stroke="${OUT}" stroke-width="4.5"/>
    ${svgFrogHead(256, 110, 1.22)}
    <path d="M 278 130 Q 344 130 368 162" fill="none" stroke="#F45E6C" stroke-width="14" stroke-linecap="round"/>
    <circle cx="372" cy="164" r="10" fill="#F45E6C" stroke="${OUT}" stroke-width="3.5"/>
  `,
  heatwave: () => `
    <circle cx="256" cy="86" r="42" fill="#FF7A18" stroke="${OUT}" stroke-width="5.5"/>
    <circle cx="256" cy="86" r="28" fill="#FFD238"/>
    ${Array.from({ length: 8 }, (_, i) => {
      const a = (i * Math.PI) / 4;
      return `<line x1="${256 + 48 * Math.cos(a)}" y1="${86 + 48 * Math.sin(a)}" x2="${256 + 64 * Math.cos(a)}" y2="${86 + 64 * Math.sin(a)}" stroke="#FF5814" stroke-width="7" stroke-linecap="round"/>`;
    }).join('')}
    ${svgLilyPad(256, 178, 86, 26, { dry: true })}
  `,
  eruption: () => `
    <polygon points="148,198 220,94 292,94 364,198" fill="#4C3836" stroke="${OUT}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M 222 94 Q 256 122 290 94 L 274 152 Q 256 130 238 158 Z" fill="#FF5A14" stroke="${OUT}" stroke-width="4" stroke-linejoin="round"/>
    ${svgFlame(256, 78, 0.92)}
    <circle cx="192" cy="68" r="10" fill="#FF981A" stroke="${OUT}" stroke-width="3"/>
    <circle cx="322" cy="62" r="12" fill="#FF5414" stroke="${OUT}" stroke-width="3"/>
    <circle cx="338" cy="102" r="8" fill="#FFE038" stroke="${OUT}" stroke-width="2.5"/>
  `,
};

// ==============================================================================
// TILE & STRIP RENDERER
// ==============================================================================

function renderTileSvg(face, index, total) {
  const st = RARITY_STYLE[face.rarity] ?? RARITY_STYLE.common;
  const iconFn = ICONS[face.id];
  const iconSvg = iconFn ? iconFn() : svgFrogHead(256, 122, 0.9);
  const label = face.name.toUpperCase();
  // Auto-size title cleanly so long names never touch the safe horizontal margins (x=52..460)
  const fontSize = label.length <= 9 ? 38 : label.length <= 13 ? 33 : 27;

  return `
    <g transform="translate(0, ${index * TILE_H})">
      <!-- Subtle rarity aura behind icon -->
      <ellipse cx="256" cy="122" rx="146" ry="92" fill="${st.glow}"/>

      <!-- Top & bottom soft divider hairlines -->
      <line x1="48" y1="3" x2="464" y2="3" stroke="#D4B580" stroke-width="3" opacity="0.7"/>

      <!-- Custom vector illustration -->
      ${iconSvg}

      <!-- Bold rarity-colored title pill -->
      <rect x="58" y="232" width="396" height="62" rx="22" fill="${st.pillBg}" stroke="${st.pillBorder}" stroke-width="5"/>
      <text x="256" y="${264 + fontSize * 0.34}"
            font-family="Arial Rounded MT Bold, Fredoka, Helvetica Neue, sans-serif"
            font-size="${fontSize}" font-weight="900" letter-spacing="0.6"
            text-anchor="middle" fill="${st.pillText}">${esc(label)}</text>

      ${st.badge ? `
        <rect x="334" y="14" width="122" height="28" rx="12" fill="${st.badgeBg}" stroke="${OUT}" stroke-width="3"/>
        <text x="395" y="33" font-family="Arial Rounded MT Bold, sans-serif" font-size="16" font-weight="900"
              text-anchor="middle" fill="#FFFFFF">${st.badge}</text>
      ` : ''}
    </g>`;
}

async function generateStrip(reelName, faces, outPng) {
  const totalH = faces.length * TILE_H;
  const body = faces.map((f, i) => renderTileSvg(f, i, faces.length)).join('\n');

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${TILE_W}" height="${totalH}" viewBox="0 0 ${TILE_W} ${totalH}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <!-- Warm cream parchment with soft horizontal barrel-edge shading -->
    <linearGradient id="drumBg" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%"   stop-color="#D7BA86"/>
      <stop offset="8%"   stop-color="#F2DCAF"/>
      <stop offset="22%"  stop-color="#FAF0D4"/>
      <stop offset="78%"  stop-color="#FAF0D4"/>
      <stop offset="92%"  stop-color="#F2DCAF"/>
      <stop offset="100%" stop-color="#D7BA86"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="${TILE_W}" height="${totalH}" fill="url(#drumBg)"/>
  ${body}
</svg>`;

  await sharp(Buffer.from(svg), { limitInputPixels: false })
    .png({ compressionLevel: 9 })
    .toFile(outPng);

  console.log(`Wrote ${path.relative(ROOT, outPng)} (${TILE_W}x${totalH}, ${faces.length} faces)`);
}

async function generateContactSheet(reelsData, outPath) {
  // Build a crisp multi-column overview of all 49 tiles grouped by Mode, Sky, Twist!
  const cols = 6;
  const scale = 0.45;
  const cw = Math.round(TILE_W * scale);
  const ch = Math.round(TILE_H * scale);
  const pad = 10;
  const headerH = 44;

  let yCursor = pad;
  const composites = [];
  const headers = [];

  for (const { title, faces, pngPath } of reelsData) {
    headers.push({ title, y: yCursor });
    yCursor += headerH;
    const rows = Math.ceil(faces.length / cols);
    for (let i = 0; i < faces.length; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const tileBuf = await sharp(pngPath, { limitInputPixels: false })
        .extract({ left: 0, top: i * TILE_H, width: TILE_W, height: TILE_H })
        .resize(cw, ch)
        .png()
        .toBuffer();
      composites.push({
        input: tileBuf,
        left: pad + col * (cw + pad),
        top: yCursor + row * (ch + pad),
      });
    }
    yCursor += rows * (ch + pad) + 14;
  }

  const sheetW = pad + cols * (cw + pad);
  const sheetH = yCursor;
  const headerSvg = `<svg width="${sheetW}" height="${sheetH}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${sheetW}" height="${sheetH}" fill="#13242B"/>
    ${headers.map(h => `
      <text x="${pad}" y="${h.y + 30}" font-family="Arial Rounded MT Bold, sans-serif" font-size="26" font-weight="bold" fill="#C4F042">${esc(h.title)}</text>
    `).join('')}
  </svg>`;

  await sharp(Buffer.from(headerSvg))
    .composite(composites)
    .png()
    .toFile(outPath);
  console.log(`Wrote contact sheet ${path.relative(ROOT, outPath)} (${sheetW}x${sheetH})`);
}

async function main() {
  const modePng = path.join(ART_DIR, 'reel-mode.png');
  const skyPng = path.join(ART_DIR, 'reel-sky.png');
  const twistPng = path.join(ART_DIR, 'reel-twist.png');

  await generateStrip('mode', MODES, modePng);
  await generateStrip('sky', SKIES, skyPng);
  await generateStrip('twist', TWISTS, twistPng);

  const manifest = {
    tileWidth: TILE_W,
    tileHeight: TILE_H,
    slotsPerRevolution: SLOTS_PER_REV,
    notes: 'In Three.js (flipY=false), set tex.repeat.y = slotsPerRevolution / faces.length and wrapT = RepeatWrapping. To center face index i at rotation.x = 0: offset.y = (i + 0.5) / faces.length - 0.5 * (slotsPerRevolution / faces.length) [top-down PNG].',
    reels: {
      mode: { file: 'reel-mode.png', count: MODES.length, faces: MODES.map((f, i) => ({ index: i, id: f.id, name: f.name, rarity: f.rarity })) },
      sky: { file: 'reel-sky.png', count: SKIES.length, faces: SKIES.map((f, i) => ({ index: i, id: f.id, name: f.name, rarity: f.rarity })) },
      twist: { file: 'reel-twist.png', count: TWISTS.length, faces: TWISTS.map((f, i) => ({ index: i, id: f.id, name: f.name, rarity: f.rarity })) },
    },
  };
  fs.writeFileSync(path.join(ART_DIR, 'reel-strips.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log('Wrote art/reel-strips.json');

  await generateContactSheet([
    { title: `MODE REEL — art/reel-mode.png (${MODES.length} faces)`, faces: MODES, pngPath: modePng },
    { title: `SKY REEL — art/reel-sky.png (${SKIES.length} faces)`, faces: SKIES, pngPath: skyPng },
    { title: `TWIST REEL — art/reel-twist.png (${TWISTS.length} faces)`, faces: TWISTS, pngPath: twistPng },
  ], path.join(ART_DIR, 'reel-sheets-preview.png'));
}

main().catch((err) => { console.error(err); process.exit(1); });
