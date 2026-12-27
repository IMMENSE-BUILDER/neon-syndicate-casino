import * as THREE from 'three';
import { Rng } from '../core/rng';

/** Pixel rectangles inside the print atlas: x, y, w, h. */
const REGIONS = {
  feltBlackjack: [0, 0, 1024, 832],
  feltPoker: [1024, 0, 1024, 720],
  feltBaccarat: [2048, 0, 1024, 720],
  feltRoulette: [3072, 0, 1024, 512],
  wheel: [3072, 512, 512, 512],
  neonSyndicate: [0, 832, 1024, 512],
  neonBlackjack: [1024, 720, 768, 256],
  neonJackpot: [1792, 720, 768, 256],
  neonLucky: [1024, 976, 768, 256],
  neonRoyal: [1792, 976, 768, 256],
  neonBar: [2560, 720, 512, 256],
  neonVip: [2560, 976, 512, 256],
  signCashier: [1024, 1232, 1024, 160],
  signSecurity: [2048, 1232, 768, 160],
  hoarding: [0, 1344, 1024, 704],
  belly0: [1024, 1392, 256, 256],
  belly1: [1280, 1392, 256, 256],
  belly2: [1536, 1392, 256, 256],
  belly3: [1792, 1392, 256, 256],
  marquee0: [1024, 1648, 256, 128],
  marquee1: [1280, 1648, 256, 128],
  marquee2: [1536, 1648, 256, 128],
  marquee3: [1792, 1648, 256, 128],
  buttons: [1024, 1776, 512, 128],
  bottles: [1536, 1776, 512, 272],
  crest: [2048, 1392, 512, 512],
  paint0: [2560, 1392, 512, 384],
  paint1: [3072, 1392, 512, 384],
  paint2: [3584, 1392, 512, 384],
  vaultSign: [2560, 1776, 768, 192],
  hazard: [3328, 1776, 768, 96],
  server: [3584, 512, 256, 512],
  servers2: [3840, 512, 256, 512],
  monitor0: [3072, 1024, 256, 160],
  monitor1: [3328, 1024, 256, 160],
  monitor2: [3584, 1024, 256, 160],
  monitor3: [3840, 1024, 256, 160],
  monitor4: [3072, 1184, 256, 160],
  monitor5: [3328, 1184, 256, 160],
  monitor6: [3584, 1184, 256, 160],
  monitor7: [3840, 1184, 256, 160],
  danger: [3328, 1872, 176, 176],
  exit: [3504, 1872, 352, 176],
  banknote: [3856, 1872, 240, 112],
  cards: [2560, 1968, 512, 80],
  crystal: [1024, 1904, 128, 144],
  shield: [1152, 1904, 144, 144],
} as const satisfies Record<string, readonly [number, number, number, number]>;

export type RegionName = keyof typeof REGIONS;
const W = 4096;
const H = 2048;

/** Horizontal step between playing cards in atlas space. */
export const CARD_STEP = 64 / W;

/** UV rectangle, inset by half a texel to avoid bleeding. */
export function region(name: RegionName): { u0: number; v0: number; u1: number; v1: number } {
  const [x, y, w, h] = REGIONS[name];
  return { u0: (x + 1) / W, u1: (x + w - 1) / W, v0: 1 - (y + h - 1) / H, v1: 1 - (y + 1) / H };
}

type Ctx = CanvasRenderingContext2D;
const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = '"Arial Narrow", "Liberation Sans Narrow", Arial, sans-serif';

/** Text following an arc, letters upright towards the centre side given by `r` sign. */
function arcText(c: Ctx, text: string, cx: number, cy: number, r: number, spread: number): void {
  const n = text.length;
  for (let i = 0; i < n; i++) {
    const a = (i / (n - 1) - 0.5) * spread;
    c.save();
    c.translate(cx - Math.sin(a) * r * -1, cy + Math.cos(a) * r);
    c.rotate(-a);
    c.fillText(text[i], 0, 0);
    c.restore();
  }
}

/** Glowing tube lettering: white-hot core inside a saturated halo. */
function neonText(c: Ctx, text: string, x: number, y: number, size: number, color: string, font = SANS, weight = 700): void {
  c.font = `${weight} ${size}px ${font}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.save();
  c.shadowColor = color;
  c.shadowBlur = size * 0.22;
  c.strokeStyle = color;
  c.lineWidth = size * 0.1;
  c.strokeText(text, x, y);
  c.restore();
  c.strokeText(text, x, y);
  c.strokeStyle = color; c.lineWidth = size * 0.085; c.strokeText(text, x, y);
  c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = size * 0.022; c.strokeText(text, x, y);
}

function neonFrame(c: Ctx, w: number, h: number, color: string, inset: number, r: number, width = 9): void {
  c.save();
  c.shadowColor = color; c.shadowBlur = 24; c.strokeStyle = color; c.lineWidth = width;
  c.beginPath(); c.roundRect(inset, inset, w - inset * 2, h - inset * 2, r); c.stroke();
  c.restore();
  c.strokeStyle = 'rgba(255,255,255,0.8)'; c.lineWidth = width * 0.28;
  c.beginPath(); c.roundRect(inset, inset, w - inset * 2, h - inset * 2, r); c.stroke();
}

const GOLD = '#e8c877';

function crown(c: Ctx, x: number, y: number, s: number): void {
  c.beginPath();
  c.moveTo(x - s, y + s * 0.5); c.lineTo(x - s * 1.1, y - s * 0.4); c.lineTo(x - s * 0.5, y + s * 0.05);
  c.lineTo(x, y - s * 0.75); c.lineTo(x + s * 0.5, y + s * 0.05); c.lineTo(x + s * 1.1, y - s * 0.4); c.lineTo(x + s, y + s * 0.5);
  c.closePath();
}

function feltBlackjack(c: Ctx, w: number, h: number): void {
  c.strokeStyle = 'rgba(255,240,200,0.85)'; c.fillStyle = 'rgba(255,240,200,0.92)';
  c.lineWidth = 5;
  const cx = w / 2;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `700 50px ${SERIF}`;
  arcText(c, 'BLACKJACK PAYS 3 TO 2', cx, -60, 390, 1.35);
  c.font = `italic 30px ${SERIF}`;
  arcText(c, 'Dealer must stand on all 17s', cx, -60, 452, 1.0);
  for (const r of [486, 530]) { c.beginPath(); c.arc(cx, -60, r, Math.PI * 0.2, Math.PI * 0.8); c.stroke(); }
  c.font = `600 24px ${SANS}`;
  arcText(c, 'INSURANCE PAYS 2 TO 1', cx, -60, 508, 0.8);
  // Betting boxes, one per seat, matching the seat ring in the catalog.
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI * 0.4 + (Math.PI * 0.8 * i) / 4;
    c.save();
    c.translate(cx + Math.sin(a) * w * 0.355, h * 0.3 + Math.cos(a) * h * 0.47);
    c.rotate(-a);
    c.lineWidth = 6; c.strokeRect(-42, -56, 84, 112);
    c.lineWidth = 2; c.strokeRect(-34, -48, 68, 96);
    c.beginPath(); c.arc(0, 0, 24, 0, Math.PI * 2); c.stroke();
    c.restore();
  }
  c.lineWidth = 3;
  for (let i = -1; i <= 1; i++) c.strokeRect(cx + i * 98 - 38, 34, 76, 106);
}

function feltOval(c: Ctx, w: number, h: number, kind: 'poker' | 'baccarat'): void {
  const ink = 'rgba(255,238,196,0.88)';
  c.strokeStyle = ink; c.fillStyle = ink; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.lineWidth = 6; c.beginPath(); c.ellipse(w / 2, h / 2, w * 0.41, h * 0.38, 0, 0, Math.PI * 2); c.stroke();
  c.lineWidth = 2; c.beginPath(); c.ellipse(w / 2, h / 2, w * 0.395, h * 0.36, 0, 0, Math.PI * 2); c.stroke();
  if (kind === 'poker') {
    for (let i = 0; i < 5; i++) { c.lineWidth = 4; c.beginPath(); c.roundRect(w / 2 - 220 + i * 90, h * 0.4, 78, 110, 9); c.stroke(); }
    c.font = `700 52px ${SERIF}`; c.fillText('NEON SYNDICATE', w / 2, h * 0.66);
    c.font = `italic 34px ${SERIF}`; c.fillText('High Stakes Hold’em', w / 2, h * 0.75);
    crown(c, w / 2, h * 0.28, 34); c.fill();
  } else {
    const label = (t: string, y: number, col: string, size: number): void => { c.fillStyle = col; c.font = `700 ${size}px ${SERIF}`; c.fillText(t, w / 2, y); };
    label('TIE  8 TO 1', h * 0.33, '#f5d060', 38);
    label('BANKER', h * 0.47, '#ff9a86', 56);
    label('PLAYER', h * 0.62, '#a8c8ff', 56);
    c.lineWidth = 3; c.strokeStyle = ink;
    for (const y of [0.4, 0.545, 0.7]) { c.beginPath(); c.moveTo(w * 0.2, h * y); c.lineTo(w * 0.8, h * y); c.stroke(); }
  }
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI * 0.62 + (Math.PI * 1.24 * i) / 5;
    const x = w / 2 + Math.sin(a) * w * 0.35, y = h / 2 + Math.cos(a) * h * 0.31;
    c.strokeStyle = ink; c.lineWidth = 4;
    c.beginPath(); c.arc(x, y, 30, 0, Math.PI * 2); c.stroke();
    c.fillStyle = ink; c.font = `700 28px ${SERIF}`; c.fillText(String(i + 1), x, y + 2);
  }
}

const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const WHEEL_ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];

function feltRoulette(c: Ctx, w: number, h: number): void {
  const ink = '#f6e7c0';
  c.strokeStyle = ink; c.lineWidth = 4; c.textAlign = 'center'; c.textBaseline = 'middle';
  const x0 = 120, y0 = 50, cw = (w - 220) / 12, ch = 88;
  c.fillStyle = '#0e7a3f'; c.beginPath(); c.roundRect(x0 - 84, y0, 80, ch * 3, 30); c.fill(); c.stroke();
  c.fillStyle = ink; c.font = `700 46px ${SERIF}`; c.fillText('0', x0 - 44, y0 + ch * 1.5);
  for (let i = 0; i < 36; i++) {
    const x = x0 + Math.floor(i / 3) * cw, y = y0 + (2 - (i % 3)) * ch;
    c.fillStyle = RED.has(i + 1) ? '#a8182a' : '#131316'; c.fillRect(x + 6, y + 6, cw - 12, ch - 12);
    c.strokeRect(x, y, cw, ch);
    c.fillStyle = ink; c.font = `700 36px ${SERIF}`; c.fillText(String(i + 1), x + cw / 2, y + ch / 2 + 2);
  }
  ['1st 12', '2nd 12', '3rd 12'].forEach((t, i) => { const x = x0 + i * cw * 4; c.strokeRect(x, y0 + ch * 3, cw * 4, 62); c.font = `700 36px ${SERIF}`; c.fillText(t, x + cw * 2, y0 + ch * 3 + 32); });
  ['1-18', 'EVEN', 'RED', 'BLACK', 'ODD', '19-36'].forEach((t, i) => {
    const x = x0 + i * cw * 2, y = y0 + ch * 3 + 62;
    if (t === 'RED' || t === 'BLACK') { c.fillStyle = t === 'RED' ? '#a8182a' : '#131316'; c.fillRect(x + 8, y + 8, cw * 2 - 16, 46); }
    c.fillStyle = ink; c.strokeRect(x, y, cw * 2, 62); c.font = `700 30px ${SERIF}`; c.fillText(t, x + cw, y + 32);
  });
}

function wheel(c: Ctx, w: number): void {
  const r = w / 2;
  c.translate(r, r);
  c.fillStyle = '#5a2c12'; c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.fill();
  WHEEL_ORDER.forEach((n, i) => {
    const a = (i / 37) * Math.PI * 2;
    const da = Math.PI / 37;
    c.fillStyle = n === 0 ? '#0e8a45' : RED.has(n) ? '#b3162a' : '#0f0f12';
    c.beginPath(); c.arc(0, 0, r * 0.97, a - da, a + da); c.arc(0, 0, r * 0.55, a + da, a - da, true); c.fill();
    c.strokeStyle = '#d9b45f'; c.lineWidth = 3; c.stroke();
    c.save(); c.rotate(a + Math.PI / 2); c.fillStyle = '#fff'; c.font = `700 24px ${SANS}`; c.textAlign = 'center'; c.fillText(String(n), 0, -r * 0.85); c.restore();
  });
  c.strokeStyle = '#e4c475'; c.lineWidth = 5;
  c.beginPath(); c.arc(0, 0, r * 0.76, 0, Math.PI * 2); c.stroke();
  const g = c.createRadialGradient(0, 0, 10, 0, 0, r * 0.55);
  g.addColorStop(0, '#d9a45c'); g.addColorStop(0.5, '#7a3f1a'); g.addColorStop(1, '#4a220c');
  c.fillStyle = g; c.beginPath(); c.arc(0, 0, r * 0.55, 0, Math.PI * 2); c.fill();
}

function crest(c: Ctx, s: number): void {
  c.translate(s / 2, s / 2);
  c.strokeStyle = GOLD; c.fillStyle = GOLD; c.lineWidth = 12;
  for (const r of [0.46, 0.4]) { c.beginPath(); c.arc(0, 0, s * r, 0, Math.PI * 2); c.stroke(); c.lineWidth = 5; }
  for (let i = 0; i < 16; i++) {
    c.save(); c.rotate((i / 16) * Math.PI * 2);
    c.beginPath(); c.moveTo(0, -s * 0.39); c.lineTo(s * (i % 2 ? 0.028 : 0.045), -s * 0.14); c.lineTo(0, -s * 0.08); c.lineTo(-s * (i % 2 ? 0.028 : 0.045), -s * 0.14); c.closePath();
    if (i % 2) c.stroke(); else c.fill();
    c.restore();
  }
  c.beginPath(); c.arc(0, 0, s * 0.12, 0, Math.PI * 2); c.fillStyle = '#20100a'; c.fill(); c.stroke();
  c.fillStyle = GOLD; c.font = `700 ${s * 0.15}px ${SERIF}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('N', 0, 4);
}

const HUES = [['#ff2f9e', '#5a1cff', 'MEGA STAR'], ['#ffb020', '#d3122e', 'GOLD RUSH'], ['#21e0ff', '#1b3bff', 'DEEP SEA'], ['#b04bff', '#ff3d6e', 'LUCKY 7s']] as const;

function belly(c: Ctx, w: number, h: number, i: number): void {
  const [a, b, name] = HUES[i];
  const g = c.createRadialGradient(w / 2, h * 0.6, 8, w / 2, h * 0.5, w * 0.7);
  g.addColorStop(0, '#fff4d0'); g.addColorStop(0.25, a); g.addColorStop(1, b);
  c.fillStyle = g; c.fillRect(0, 0, w, h);
  c.save(); c.translate(w / 2, h * 0.6); c.fillStyle = 'rgba(255,255,255,0.22)';
  for (let k = 0; k < 18; k++) { c.rotate(Math.PI / 9); c.beginPath(); c.moveTo(0, 0); c.lineTo(-12, -w); c.lineTo(12, -w); c.fill(); }
  c.restore();
  c.fillStyle = '#fff6c8'; c.strokeStyle = b; c.lineWidth = 8; c.lineJoin = 'round';
  c.font = `900 ${i === 3 ? 150 : 46}px ${SERIF}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  if (i === 3) { c.strokeText('7', w / 2, h * 0.6); c.fillText('7', w / 2, h * 0.6); }
  else if (i === 1) { crown(c, w / 2, h * 0.65, 60); c.stroke(); c.fill(); }
  else { c.beginPath(); for (let k = 0; k < 10; k++) { const r = k % 2 ? 32 : 74; const t = (k / 10) * Math.PI * 2 - Math.PI / 2; c.lineTo(w / 2 + Math.cos(t) * r, h * 0.62 + Math.sin(t) * r); } c.closePath(); c.stroke(); c.fill(); }
  c.font = `900 38px ${SANS}`; c.strokeText(name, w / 2, 34); c.fillText(name, w / 2, 34);
}

function marquee(c: Ctx, w: number, h: number, i: number): void {
  const [a, b, name] = HUES[i];
  const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, b); g.addColorStop(0.5, a); g.addColorStop(1, b);
  c.fillStyle = g; c.fillRect(0, 0, w, h);
  c.fillStyle = '#fff3c4'; for (let k = 0; k < 16; k++) for (const y of [9, h - 9]) { c.beginPath(); c.arc(8 + k * 16, y, 5, 0, 7); c.fill(); }
  c.font = `900 50px ${SANS}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineWidth = 9; c.strokeStyle = 'rgba(20,0,40,0.8)'; c.lineJoin = 'round';
  c.strokeText(name, w / 2, h / 2 + 2, w - 24); c.fillText(name, w / 2, h / 2 + 2, w - 24);
}

function painting(c: Ctx, w: number, h: number, i: number, rng: Rng): void {
  const sky = [['#2a1140', '#e08a3c'], ['#0c2036', '#7fa8b0'], ['#3a0d18', '#d8a860']][i];
  const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, sky[0]); g.addColorStop(0.7, sky[1]); g.addColorStop(1, '#1a1010');
  c.fillStyle = g; c.fillRect(0, 0, w, h);
  for (let k = 0; k < 260; k++) {
    c.fillStyle = `hsla(${[28, 200, 8][i] + rng.range(-20, 24)},${rng.range(30, 70)}%,${rng.range(18, 66)}%,0.35)`;
    c.beginPath(); c.ellipse(rng.range(0, w), h * (0.35 + rng.next() * 0.65), rng.range(12, 70), rng.range(3, 13), rng.range(-0.3, 0.3), 0, 7); c.fill();
  }
  if (i === 0) { c.fillStyle = '#ffd98a'; c.beginPath(); c.arc(w * 0.62, h * 0.38, 38, 0, 7); c.fill(); }
  c.fillStyle = 'rgba(14,8,10,0.85)';
  for (let k = 0; k < 14; k++) { const x = k * 40 - 10; const t = rng.range(30, 130); c.fillRect(x, h * 0.8 - t, rng.range(20, 38), t); }
}

function monitor(c: Ctx, w: number, h: number, i: number, rng: Rng): void {
  c.fillStyle = i % 3 ? '#0c2730' : '#122018'; c.fillRect(0, 0, w, h);
  c.save(); c.translate(w / 2, h * 0.3); c.strokeStyle = 'rgba(150,230,240,0.5)'; c.lineWidth = 2;
  for (let k = -6; k < 7; k++) { c.beginPath(); c.moveTo(k * 40 - 200, 130); c.lineTo(k * 40 + 200, -60); c.moveTo(k * 40 + 200, 130); c.lineTo(k * 40 - 200, -60); c.stroke(); }
  c.restore();
  for (let k = 0; k < 7; k++) {
    const x = rng.range(24, w - 40), y = rng.range(40, h - 34);
    c.fillStyle = 'rgba(170,240,235,0.75)'; c.fillRect(x, y, rng.range(16, 44), rng.range(8, 20));
    c.fillStyle = 'rgba(8,20,24,0.9)'; c.beginPath(); c.ellipse(x + 8, y - 4, 5, 11, 0, 0, 7); c.fill();
  }
  if (i === 2 || i === 5) { c.strokeStyle = '#ff4a4a'; c.lineWidth = 4; c.strokeRect(90, 46, 64, 70); }
  c.fillStyle = '#c8fff4'; c.font = `700 16px monospace`; c.textAlign = 'left'; c.fillText(`CAM ${String(i + 1).padStart(2, '0')}`, 10, 20);
  c.fillStyle = '#ff5050'; c.beginPath(); c.arc(w - 16, 15, 5, 0, 7); c.fill();
  c.fillStyle = 'rgba(0,0,0,0.25)'; for (let y = 0; y < h; y += 4) c.fillRect(0, y, w, 1.4);
}

function server(c: Ctx, w: number, h: number, rng: Rng): void {
  c.fillStyle = '#0a0d11'; c.fillRect(0, 0, w, h);
  for (let y = 10; y < h - 20; y += 26) {
    c.fillStyle = '#1a2028'; c.fillRect(12, y, w - 24, 21);
    for (let x = 22; x < w - 80; x += 7) { c.fillStyle = '#080a0d'; c.fillRect(x, y + 4, 4, 13); }
    for (let k = 0; k < 6; k++) { c.fillStyle = rng.pick(['#3dff9a', '#3dff9a', '#38c8ff', '#ffb43d', '#173022']); c.fillRect(w - 70 + k * 9, y + 8, 5, 5); }
  }
}

function hoarding(c: Ctx, w: number, h: number): void {
  c.fillStyle = 'rgba(12,8,16,0.96)'; c.fillRect(0, 0, w, h);
  c.strokeStyle = GOLD; c.lineWidth = 10; c.strokeRect(30, 30, w - 60, h - 60); c.lineWidth = 3; c.strokeRect(50, 50, w - 100, h - 100);
  c.fillStyle = GOLD; crown(c, w / 2, 150, 64); c.fill();
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `700 96px ${SERIF}`; c.fillText('NEW WING', w / 2, 320);
  c.font = `600 60px ${SANS}`; c.fillText('OPENING SOON', w / 2, 430);
  c.font = `italic 40px ${SERIF}`; c.fillStyle = '#d8c6a4'; c.fillText('Neon Syndicate Casino', w / 2, 560);
}

function bottles(c: Ctx, w: number, h: number, rng: Rng): void {
  const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#ffb545'); g.addColorStop(1, '#ffe6a6'); c.fillStyle = g; c.fillRect(0, 0, w, h);
  for (let x = 6; x < w - 20; x += 28) {
    const tall = rng.range(0.55, 0.88) * h;
    c.fillStyle = rng.pick(['#5a2408', '#8a3c08', '#143c1c', '#c8781c', '#2a1006', '#8c1420', '#e8d8b0', '#1c2c50']);
    c.beginPath(); c.roundRect(x, h - tall * 0.68, 22, tall * 0.68, 6); c.fill(); c.fillRect(x + 7, h - tall, 8, tall * 0.4);
    c.fillStyle = 'rgba(255,240,210,0.8)'; c.fillRect(x + 2, h - tall * 0.42, 18, tall * 0.2);
    c.fillStyle = 'rgba(255,255,255,0.45)'; c.fillRect(x + 3, h - tall * 0.64, 3, tall * 0.55);
  }
}

const FACES = [['A', '♠'], ['K', '♥'], ['10', '♣'], ['Q', '♦'], ['7', '♥'], ['J', '♠'], ['5', '♦']] as const;

/** Seven faces then the patterned back, side by side. */
function cards(c: Ctx, w: number, h: number): void {
  const k = w / 8;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (let i = 0; i < 8; i++) {
    c.save(); c.translate(i * k, 0);
    c.fillStyle = '#f8f5ec'; c.fillRect(0, 0, k, h);
    if (i < 7) {
      c.fillStyle = '♥♦'.includes(FACES[i][1]) ? '#c4142a' : '#111';
      c.font = `700 24px ${SERIF}`; c.fillText(FACES[i][0], 17, 15);
      c.font = `46px ${SERIF}`; c.fillText(FACES[i][1], 36, 52);
    } else {
      c.fillStyle = '#7a1022'; c.fillRect(5, 5, k - 10, h - 10); c.strokeStyle = GOLD; c.lineWidth = 2; c.strokeRect(10, 10, k - 20, h - 20);
      for (let y = 20; y < h - 12; y += 10) { c.beginPath(); c.moveTo(12, y); c.lineTo(k - 12, y + 6); c.stroke(); }
    }
    c.restore();
  }
}

let cached: THREE.CanvasTexture | null = null;

/** Printed felts, neon lettering, signage and screens in one 4096x2048 sheet. */
export function printAtlas(): THREE.CanvasTexture {
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  const rng = new Rng(4242);
  const draw = (name: RegionName, fn: (c: Ctx, w: number, h: number) => void): void => {
    const [x, y, w, h] = REGIONS[name];
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.translate(x, y); fn(c, w, h); c.restore();
  };
  draw('feltBlackjack', feltBlackjack);
  draw('feltPoker', (g, w, h) => feltOval(g, w, h, 'poker'));
  draw('feltBaccarat', (g, w, h) => feltOval(g, w, h, 'baccarat'));
  draw('feltRoulette', feltRoulette);
  draw('wheel', wheel);
  draw('neonSyndicate', (g, w) => { neonText(g, 'NEON', w / 2, 170, 200, '#ff3fae'); neonText(g, 'SYNDICATE', w / 2, 366, 170, '#ffb03a'); });
  draw('neonBlackjack', (g, w, h) => { neonFrame(g, w, h, '#28d8ff', 22, 60); neonText(g, 'BLACKJACK', w / 2, h / 2 + 4, 118, '#ff9b2e'); });
  draw('neonJackpot', (g, w, h) => { neonFrame(g, w, h, '#ff2f9e', 22, 90); neonText(g, 'JACKPOT', w / 2, h / 2 + 4, 138, '#ffc23a'); });
  draw('neonLucky', (g, w, h) => { neonFrame(g, w, h, '#8a4bff', 22, 90); neonText(g, 'MEGA STARS', w / 2, h / 2 + 4, 112, '#ff48c8'); });
  draw('neonRoyal', (g, w, h) => { neonFrame(g, w, h, '#ffb03a', 22, 40); neonText(g, 'ROYAL 7s', w / 2, h / 2 + 4, 126, '#3fe0ff'); });
  draw('neonBar', (g, w, h) => neonText(g, 'BAR', w / 2, h / 2 + 4, 190, '#ff5a3a'));
  draw('neonVip', (g, w, h) => neonText(g, 'VIP', w / 2, h / 2 + 4, 200, '#ffcc55', SERIF));
  draw('signCashier', (g, w, h) => { g.fillStyle = '#17100a'; g.fillRect(0, 0, w, h); g.strokeStyle = GOLD; g.lineWidth = 6; g.strokeRect(8, 8, w - 16, h - 16); g.fillStyle = '#ffdf96'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 92px ${SERIF}`; g.fillText('C A S H I E R', w / 2, h / 2 + 4); });
  draw('signSecurity', (g, w, h) => { g.fillStyle = '#0b1826'; g.fillRect(0, 0, w, h); g.fillStyle = '#bfe6ff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 98px ${SANS}`; g.fillText('SECURITY', w / 2, h / 2 + 4); });
  draw('hoarding', hoarding);
  for (let i = 0; i < 4; i++) {
    draw(`belly${i as 0 | 1 | 2 | 3}`, (g, w, h) => belly(g, w, h, i));
    draw(`marquee${i as 0 | 1 | 2 | 3}`, (g, w, h) => marquee(g, w, h, i));
  }
  draw('buttons', (g, w, h) => {
    g.fillStyle = '#16161c'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 6; i++) { const col = ['#ffcf4a', '#ff4a5e', '#4ad0ff', '#8aff7a', '#ff4a5e', '#ffffff'][i]; g.fillStyle = col; g.beginPath(); g.roundRect(22 + i * 80, 34, 62, 60, 12); g.fill(); g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(28 + i * 80, 40, 50, 12); }
  });
  draw('bottles', (g, w, h) => bottles(g, w, h, rng));
  draw('crest', (g, w) => crest(g, w));
  for (let i = 0; i < 3; i++) draw(`paint${i as 0 | 1 | 2}`, (g, w, h) => painting(g, w, h, i, rng));
  draw('vaultSign', (g, w, h) => { g.fillStyle = '#04141c'; g.fillRect(0, 0, w, h); g.fillStyle = '#7fe9ff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 140px ${SANS}`; g.fillText('VAULT 01', w / 2, h / 2 + 6); g.strokeStyle = '#7fe9ff'; g.lineWidth = 6; g.strokeRect(10, 10, w - 20, h - 20); });
  draw('hazard', (g, w, h) => { g.fillStyle = '#d9a514'; g.fillRect(0, 0, w, h); g.fillStyle = '#15130f'; for (let x = -h; x < w; x += 96) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + h, 0); g.lineTo(x + h + 48, 0); g.lineTo(x + 48, h); g.fill(); } });
  draw('server', (g, w, h) => server(g, w, h, rng));
  draw('servers2', (g, w, h) => server(g, w, h, rng));
  for (let i = 0; i < 8; i++) draw(`monitor${i as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7}`, (g, w, h) => monitor(g, w, h, i, rng));
  draw('danger', (g, w) => { g.fillStyle = '#f0c020'; g.beginPath(); g.moveTo(w / 2, 10); g.lineTo(w - 8, w - 20); g.lineTo(8, w - 20); g.closePath(); g.fill(); g.lineWidth = 9; g.strokeStyle = '#14120e'; g.stroke(); g.fillStyle = '#14120e'; g.beginPath(); g.moveTo(98, 50); g.lineTo(66, 104); g.lineTo(88, 104); g.lineTo(76, 144); g.lineTo(112, 90); g.lineTo(90, 90); g.closePath(); g.fill(); });
  draw('exit', (g, w, h) => { g.fillStyle = '#04200f'; g.fillRect(0, 0, w, h); g.fillStyle = '#6bffa0'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 130px ${SANS}`; g.fillText('EXIT', w / 2, h / 2 + 6); });
  draw('banknote', (g, w, h) => { g.fillStyle = '#b8c4a0'; g.fillRect(0, 0, w, h); g.strokeStyle = '#4a6a48'; g.lineWidth = 5; g.strokeRect(8, 8, w - 16, h - 16); g.fillStyle = '#5a7a56'; g.beginPath(); g.ellipse(w / 2, h / 2, 30, 38, 0, 0, 7); g.fill(); g.fillStyle = '#e8dcae'; g.fillRect(w * 0.7, 0, 36, h); });
  draw('cards', cards);
  draw('crystal', (g, w, h) => { const l = g.createLinearGradient(0, 0, 0, h); l.addColorStop(0, '#fff'); l.addColorStop(1, '#ffc870'); g.fillStyle = l; g.fillRect(0, 0, w, h); });
  draw('shield', (g, w) => { g.fillStyle = '#cfe4f5'; g.beginPath(); g.moveTo(w / 2, 8); g.lineTo(w - 16, 34); g.quadraticCurveTo(w - 16, 112, w / 2, w - 8); g.quadraticCurveTo(16, 112, 16, 34); g.closePath(); g.fill(); g.fillStyle = '#16324a'; g.font = `700 74px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('N', w / 2, w / 2); });
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.premultiplyAlpha = true;
  t.anisotropy = 8;
  cached = t;
  return t;
}

/** Eight reel symbols in a vertical loop, used by the slot screen shader. */
export function reelTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const S = 128;
  canvas.width = S; canvas.height = S * 8;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  const draw: ((c: Ctx) => void)[] = [
    (g) => { g.fillStyle = '#ff2238'; g.strokeStyle = '#ffd34a'; g.lineWidth = 8; g.font = `900 112px ${SERIF}`; g.strokeText('7', 0, 6); g.fillText('7', 0, 6); },
    (g) => { g.strokeStyle = '#3fa53c'; g.lineWidth = 6; g.beginPath(); g.moveTo(-22, 18); g.quadraticCurveTo(-6, -30, 22, -42); g.quadraticCurveTo(20, -6, 24, 22); g.stroke(); g.fillStyle = '#e0122e'; for (const x of [-22, 24]) { g.beginPath(); g.arc(x, 24, 21, 0, 7); g.fill(); } g.fillStyle = '#ff9aa8'; for (const x of [-28, 18]) { g.beginPath(); g.arc(x, 17, 6, 0, 7); g.fill(); } },
    (g) => { g.fillStyle = '#131a3a'; g.fillRect(-52, -26, 104, 52); g.strokeStyle = '#ffd34a'; g.lineWidth = 5; g.strokeRect(-52, -26, 104, 52); g.fillStyle = '#fff'; g.font = `900 40px ${SANS}`; g.fillText('BAR', 0, 3); },
    (g) => { g.fillStyle = '#2ad4ff'; g.beginPath(); g.moveTo(0, 46); g.lineTo(-46, -10); g.lineTo(-24, -38); g.lineTo(24, -38); g.lineTo(46, -10); g.closePath(); g.fill(); g.fillStyle = '#c8f6ff'; g.beginPath(); g.moveTo(0, 46); g.lineTo(-16, -10); g.lineTo(16, -10); g.fill(); },
    (g) => { g.fillStyle = '#ffc22e'; g.beginPath(); g.moveTo(-42, 28); g.quadraticCurveTo(-26, 16, -24, -10); g.quadraticCurveTo(-20, -44, 0, -44); g.quadraticCurveTo(20, -44, 24, -10); g.quadraticCurveTo(26, 16, 42, 28); g.closePath(); g.fill(); g.fillStyle = '#a86a08'; g.beginPath(); g.arc(0, 36, 10, 0, 7); g.fill(); },
    (g) => { g.fillStyle = '#ffe23a'; g.beginPath(); g.ellipse(0, 0, 46, 32, -0.4, 0, 7); g.fill(); g.fillStyle = '#fff7b0'; g.beginPath(); g.ellipse(-12, -8, 16, 8, -0.4, 0, 7); g.fill(); },
    (g) => { g.fillStyle = '#ff48c8'; g.beginPath(); for (let k = 0; k < 10; k++) { const r = k % 2 ? 21 : 50; const a = (k / 10) * Math.PI * 2 - Math.PI / 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); g.fill(); },
    (g) => { g.fillStyle = '#ffcf4a'; crown(g, 0, 4, 40); g.fill(); g.fillStyle = '#e0122e'; for (const x of [-22, 0, 22]) { g.beginPath(); g.arc(x, 16, 5, 0, 7); g.fill(); } },
  ];
  draw.forEach((fn, i) => {
    c.save(); c.translate(S / 2, S * (i + 0.5));
    c.fillStyle = i % 2 ? '#efe6ff' : '#fffaf0'; c.fillRect(-S / 2, -S / 2, S, S);
    c.textAlign = 'center'; c.textBaseline = 'middle'; fn(c); c.restore();
  });
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}
