import type { DayReport } from '../core/types';
import { h, short, signed, surface } from './dom';

const FONT = "11px 'Arial Narrow','Liberation Sans Narrow',sans-serif";

export interface Chart<T> { el: HTMLElement; draw(data: T): void }
function frame(title: string, w: number, hgt: number): { el: HTMLElement; canvas: HTMLCanvasElement; ctx: () => CanvasRenderingContext2D } {
  const canvas = h('canvas', { role: 'img' });
  return { el: h('figure', {}, h('figcaption', {}, title), canvas), canvas, ctx: () => { const c = surface(canvas, w, hgt); c.clearRect(0, 0, w, hgt); c.font = FONT; return c; } };
}

/** Round axis step giving at most four gridlines. */
export const niceStep = (span: number): number => {
  const raw = Math.max(span, 1) / 3;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
};

const PAD = { l: 48, r: 8, t: 8, b: 18 };
const axis = (c: CanvasRenderingContext2D, w: number, hgt: number, min: number, max: number): ((v: number) => number) => {
  const y = (v: number): number => hgt - PAD.b - ((v - min) / (max - min || 1)) * (hgt - PAD.t - PAD.b);
  const step = niceStep(max - min);
  c.textAlign = 'right';
  for (let v = Math.ceil(min / step) * step; v <= max + step * 0.01; v += step) {
    c.fillStyle = Math.abs(v) < step / 100 ? 'rgba(255,255,255,.32)' : 'rgba(255,255,255,.09)';
    c.fillRect(PAD.l, Math.round(y(v)), w - PAD.l - PAD.r, 1);
    c.fillStyle = '#a9b0bc';
    c.fillText(short(v), PAD.l - 6, y(v) + 4);
  }
  return y;
};

export function profitChart(w: number, hgt: number): Chart<number[]> {
  const f = frame('Net profit per minute, this visit', w, hgt);
  return {
    el: f.el,
    draw(data) {
      const c = f.ctx();
      f.canvas.setAttribute('aria-label', data.length ? `Net profit now ${signed(data[data.length - 1])} per minute` : 'Collecting data');
      if (data.length < 2) { c.fillStyle = '#a9b0bc'; c.textAlign = 'center'; c.fillText('Collecting data', w / 2, hgt / 2); return; }
      const min = Math.min(0, ...data);
      const max = Math.max(1, ...data);
      const y = axis(c, w, hgt, min, max * 1.06);
      const x = (i: number): number => PAD.l + (i / (data.length - 1)) * (w - PAD.l - PAD.r);
      c.beginPath(); data.forEach((v, i) => (i ? c.lineTo(x(i), y(v)) : c.moveTo(x(i), y(v))));
      c.strokeStyle = '#f0c869'; c.lineWidth = 2; c.lineJoin = 'round'; c.stroke();
      c.lineTo(x(data.length - 1), y(0)); c.lineTo(x(0), y(0)); c.closePath();
      const g = c.createLinearGradient(0, 0, 0, hgt); g.addColorStop(0, 'rgba(240,200,105,.3)'); g.addColorStop(1, 'rgba(240,200,105,.02)');
      c.fillStyle = g; c.fill();
    },
  };
}

export function daysChart(w: number, hgt: number): Chart<Pick<DayReport, 'day' | 'income' | 'expense' | 'net'>[]> {
  const f = frame('Income and spending by day', w, hgt);
  f.el.append(h('div', { class: 'legend' }, h('span', { class: 'k-in' }, 'Income'), h('span', { class: 'k-out' }, 'Spending'), h('span', { class: 'k-net' }, 'Net')));
  return {
    el: f.el,
    draw(data) {
      const c = f.ctx();
      const list = data.slice(-10);
      f.canvas.setAttribute('aria-label', list.map((d) => `Day ${d.day}: net ${signed(d.net)}`).join('. '));
      const max = Math.max(1000, ...list.map((d) => Math.max(d.income, d.expense, d.net)));
      const min = Math.min(0, ...list.map((d) => Math.min(d.net, d.income)));
      const y = axis(c, w, hgt, min, max * 1.05);
      const step = (w - PAD.l - PAD.r) / Math.max(4, list.length);
      const bw = Math.min(16, step * 0.3);
      list.forEach((d, i) => {
        const x = PAD.l + (i + 0.5) * step;
        const bar = (at: number, v: number, color: string): void => { c.fillStyle = color; c.fillRect(at, Math.min(y(v), y(0)), bw, Math.max(1, Math.abs(y(v) - y(0)))); };
        bar(x - bw - 1, d.income, '#4fc08d');
        bar(x + 1, d.expense, '#c8584f');
        c.fillStyle = '#ffe2a0'; c.beginPath(); c.arc(x, y(d.net), 3.4, 0, 7); c.fill();
        c.fillStyle = '#a9b0bc'; c.textAlign = 'center'; c.fillText(i === list.length - 1 ? 'Today' : `D${d.day}`, x, hgt - 4);
      });
    },
  };
}
