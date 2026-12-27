import { ICONS, type IconName } from './icons';

type Attrs = Record<string, string | number | boolean | undefined | ((e: never) => void)>;
type Child = Node | string | null | undefined | false;

/** Create an element. `on*` functions become listeners; booleans toggle attributes. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.slice(2), v as unknown as EventListener);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}

export function icon(name: IconName, size = 18): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="icon" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return t.content.firstElementChild as SVGSVGElement;
}

/** The setters below write only on change so focus, selection and layout stay put. */
export const setText = (el: Element, s: string): void => { if (el.textContent !== s) el.textContent = s; };
export const setAttr = (el: Element, k: string, v: string | boolean | null): void => {
  const next = v === true ? '' : v === false ? null : v;
  if (el.getAttribute(k) === next) return;
  if (next === null) el.removeAttribute(k); else el.setAttribute(k, next);
};
export const setFlag = (el: Element, cls: string, on: boolean): void => { if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on); };
export const setVar = (el: HTMLElement, k: string, v: string): void => { if (el.style.getPropertyValue(k) !== v) el.style.setProperty(k, v); };
/** Unavailable buttons keep focus and explain themselves in their tooltip. */
export const setBlocked = (el: HTMLElement, reason: string | null): void => {
  setAttr(el, 'aria-disabled', reason ? 'true' : null);
  if (reason) setAttr(el, 'title', reason); else if (el.dataset.tip) setAttr(el, 'title', el.dataset.tip); else setAttr(el, 'title', null);
};
export const isBlocked = (el: Element): boolean => el.getAttribute('aria-disabled') === 'true';

export const money = (n: number): string => `${n < -0.5 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
export const signed = (n: number): string => (n >= 0 ? '+' : '') + money(n);
export const short = (n: number): string => {
  const a = Math.abs(n);
  const s = n < 0 ? '-' : '';
  const cut = (v: number, u: string): string => `${s}$${v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2).replace(/\.0+$|(\.\d*[1-9])0+$/, '$1')}${u}`;
  return a >= 1e9 ? cut(a / 1e9, 'B') : a >= 1e6 ? cut(a / 1e6, 'M') : a >= 1e4 ? cut(a / 1e3, 'K') : `${s}$${Math.round(a).toLocaleString('en-US')}`;
};
export const percent = (v: number, digits = 0): string => `${(v * 100).toFixed(digits)}%`;
export const clock = (minute: number): string => {
  const m = Math.floor(minute) % 1440;
  const hr = Math.floor(m / 60);
  return `${hr % 12 || 12}:${String(m % 60).padStart(2, '0')} ${hr < 12 ? 'AM' : 'PM'}`;
};

/** Labelled 0..1 meter. */
export interface Meter { el: HTMLElement; set(value: number, text?: string): void }
export function meter(label: string, tone: 'gold' | 'good' | 'bad' | 'cool' = 'gold'): Meter {
  const value = h('span', { class: 'meter-value' });
  const track = h('div', { class: 'meter-track' }, h('i'));
  const el = h('div', { class: `meter ${tone}`, role: 'meter', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('span', { class: 'meter-label' }, label), value, track);
  return {
    el,
    set(v, text = percent(v)) {
      const pct = String(Math.round(Math.max(0, Math.min(1, v)) * 100));
      setAttr(el, 'aria-valuenow', pct);
      setVar(track, '--v', `${pct}%`);
      setText(value, text);
    },
  };
}

/** Button that asks for a second press before doing something irreversible. */
export function confirmButton(label: string, ask: string, cls: string, run: () => void): HTMLButtonElement {
  let armed = false;
  let timer = 0;
  const span = h('span', {}, label);
  const disarm = (): void => { armed = false; span.textContent = btn.dataset.label ?? label; btn.classList.remove('armed'); };
  const btn = h('button', {
    type: 'button', class: cls,
    onclick: () => {
      clearTimeout(timer);
      if (armed) { disarm(); run(); return; }
      armed = true;
      span.textContent = ask;
      btn.classList.add('armed');
      timer = window.setTimeout(disarm, 3500);
    },
    onblur: () => { if (armed && !btn.matches(':hover')) disarm(); },
  }, span);
  return btn;
}

/** Size a canvas for the display and return a context in CSS pixels. */
export function surface(canvas: HTMLCanvasElement, w: number, hgt: number): CanvasRenderingContext2D {
  const r = Math.min(devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(hgt * r)) {
    canvas.width = Math.round(w * r);
    canvas.height = Math.round(hgt * r);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${hgt}px`;
  }
  const c = canvas.getContext('2d')!;
  c.setTransform(r, 0, 0, r, 0, 0);
  return c;
}
