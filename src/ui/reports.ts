import { VAULT_CAPACITY, VAULT_UPGRADES } from '../core/catalog';
import { WINGS } from '../core/floors';
import { isIncome, vaultCapacity } from '../core/state';
import type { DayReport, LedgerKey, VaultUpgrade } from '../core/types';
import { creditLimit, interestPerHour, OVERDRAFT_LIMIT, upkeepPerHour, wagesPerHour } from '../meta/economy';
import { EVENT_INFO } from '../meta/events';
import { CHAPTERS, currentChapter } from '../meta/milestones';
import { rate } from '../meta/rating';
import { daysChart, profitChart } from './charts';
import { clock, h, icon, isBlocked, meter, money, setAttr, setBlocked, setFlag, setText, short, signed } from './dom';
import type { Hud, ReportTab } from './hud';
import type { ModalLayer } from './modal';

const LEDGER_NAME: Record<LedgerKey, string> = {
  gaming: 'Gaming', bar: 'Bar sales', tips: 'Tips', confiscation: 'Confiscated chips', event: 'Events and milestones', sale: 'Items sold',
  wages: 'Wages', upkeep: 'Upkeep', comps: 'Comped drinks', construction: 'Construction', upgrades: 'Upgrades', hiring: 'Hiring', repairs: 'Repairs', theft: 'Theft', jackpots: 'Jackpots', interest: 'Loan interest',
};
const TABS: { id: ReportTab; name: string }[] = [
  { id: 'overview', name: 'Overview' }, { id: 'ledger', name: 'Ledger' }, { id: 'bank', name: 'Bank & vault' },
  { id: 'wings', name: 'Expansion' }, { id: 'rating', name: 'Rating & goals' }, { id: 'events', name: 'Events' },
];
const SAMPLE_SECONDS = 3;
const MAX_SAMPLES = 200;

type Totals = Pick<DayReport, 'day' | 'income' | 'expense' | 'net'>;
interface Page { el: HTMLElement; tick(): void }

export class Reports {
  private samples: number[] = [];
  private lastSample = -SAMPLE_SECONDS;

  constructor(private hud: Hud, private modals: ModalLayer) { hud.openReport = (tab) => this.open(tab); }

  /** Call every HUD tick so the live chart has history before it is opened. */
  sample(): void {
    const s = this.hud.game.state;
    if (s.time - this.lastSample < SAMPLE_SECONDS) return;
    this.lastSample = s.time;
    this.samples.push(s.economy.netPerMin);
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
  }

  private today(): Totals {
    const s = this.hud.game.state;
    let income = 0;
    let expense = 0;
    for (const [k, v] of Object.entries(s.economy.today) as [LedgerKey, number][]) if (isIncome(k)) income += v; else expense += v;
    return { day: s.day, income, expense, net: income - expense };
  }

  open(first: ReportTab): void {
    let page: Page;
    const panel = h('div', { class: 'tab-page', role: 'tabpanel', id: 'report-page', tabindex: -1 });
    const show = (id: ReportTab, focus = false): void => {
      page = this.build(id);
      panel.replaceChildren(page.el);
      panel.scrollTop = 0;
      for (const t of tabs) { const on = t.id === id; setAttr(t.btn, 'aria-selected', String(on)); t.btn.tabIndex = on ? 0 : -1; if (on && focus) t.btn.focus(); }
      panel.setAttribute('aria-labelledby', `tab-${id}`);
      page.tick();
    };
    const tabs = TABS.map((t, i) => ({ id: t.id, btn: h('button', { type: 'button', role: 'tab', id: `tab-${t.id}`, 'aria-controls': 'report-page', onclick: () => show(t.id), onkeydown: (e: KeyboardEvent) => {
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (step) { e.preventDefault(); show(TABS[(i + step + TABS.length) % TABS.length].id, true); }
    } }, t.name) }));
    show(first);
    this.modals.show({ title: 'Finances & reports', cls: 'reports', body: h('div', { class: 'report-body' }, h('div', { class: 'tabs', role: 'tablist' }, ...tabs.map((t) => t.btn)), panel), tick: () => page.tick() });
  }

  private build(id: ReportTab): Page {
    return { overview: () => this.overview(), ledger: () => this.ledger(), bank: () => this.bank(), wings: () => this.wings(), rating: () => this.rating(), events: () => this.events() }[id]();
  }

  private fact(label: string): { el: HTMLElement; b: HTMLElement; small: HTMLElement } {
    const b = h('b');
    const small = h('small');
    return { el: h('div', { class: 'fact' }, h('span', {}, label), b, small), b, small };
  }

  private action(label: string, run: () => void, cls = 'btn'): HTMLButtonElement {
    const btn = h('button', { type: 'button', class: cls, onclick: () => { if (isBlocked(btn)) { this.hud.toast(btn.title); return; } run(); this.hud.refresh(); } }, label);
    return btn;
  }

  private overview(): Page {
    const { state } = this.hud.game;
    const net = this.fact('Net profit');
    const day = this.fact('Today');
    const cost = this.fact('Running costs');
    const worth = this.fact('Cash and vault');
    const live = profitChart(408, 280);
    const days = daysChart(408, 280);
    return {
      el: h('div', {}, h('div', { class: 'facts' }, net.el, day.el, cost.el, worth.el), h('div', { class: 'chart-row' }, live.el, days.el)),
      tick: () => {
        const e = state.economy;
        const t = this.today();
        setText(net.b, `${signed(e.netPerMin)}/min`); setText(net.small, 'Operating, before building work');
        setFlag(net.b, 'pos', e.netPerMin >= 0); setFlag(net.b, 'neg', e.netPerMin < 0);
        setText(day.b, signed(t.net)); setText(day.small, `${short(t.income)} in, ${short(t.expense)} out`);
        setFlag(day.b, 'pos', t.net >= 0); setFlag(day.b, 'neg', t.net < 0);
        const costs = wagesPerHour(state) + upkeepPerHour(state) + interestPerHour(state);
        setText(cost.b, `${money(costs)}/h`); setText(cost.small, `Wages ${short(wagesPerHour(state))}, upkeep ${short(upkeepPerHour(state))}`);
        setText(worth.b, short(e.cash + e.vault + e.cageCash)); setText(worth.small, `${short(e.cageCash)} waiting at the cages`);
        live.draw(this.samples);
        days.draw([...e.history, t]);
      },
    };
  }

  private ledger(): Page {
    const { state } = this.hud.game;
    const keys = Object.keys(LEDGER_NAME) as LedgerKey[];
    const cells = new Map<string, HTMLElement>();
    const cell = (id: string): HTMLElement => { const td = h('td'); cells.set(id, td); return td; };
    const line = (k: LedgerKey): HTMLElement => h('tr', {}, h('th', { scope: 'row' }, LEDGER_NAME[k]), cell(`${k}0`), cell(`${k}1`), cell(`${k}7`));
    const total = (id: string, name: string): HTMLElement => h('tr', { class: 'sum' }, h('th', { scope: 'row' }, name), cell(`${id}0`), cell(`${id}1`), cell(`${id}7`));
    const group = (name: string): HTMLElement => h('tr', { class: 'group' }, h('th', { colspan: 4, scope: 'colgroup' }, name));
    const body = h('tbody', {}, group('Income'), ...keys.filter(isIncome).map(line), total('in', 'Total income'), group('Spending'), ...keys.filter((k) => !isIncome(k)).map(line), total('out', 'Total spending'), total('net', 'Net'));
    return {
      el: h('table', { class: 'ledger' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Account'), h('th', { scope: 'col' }, 'Today'), h('th', { scope: 'col' }, 'Yesterday'), h('th', { scope: 'col' }, 'Last 7 days'))), body),
      tick: () => {
        const { today, history } = state.economy;
        const sum = (list: DayReport['ledger'][], k: LedgerKey): number => list.reduce((n, l) => n + (l[k] ?? 0), 0);
        const past = history.map((d) => d.ledger);
        for (const [col, list] of [['0', [today]], ['1', past.slice(-1)], ['7', [...past.slice(-6), today]]] as [string, DayReport['ledger'][]][]) {
          const put = (id: string, v: number): void => { const td = cells.get(id + col)!; setText(td, Math.abs(v) < 0.5 ? '-' : money(v)); setFlag(td, 'neg', v < 0); };
          let income = 0;
          let out = 0;
          for (const k of keys) { const v = sum(list, k); put(k, v); if (isIncome(k)) income += v; else out += v; }
          put('in', income); put('out', out); put('net', income - out);
        }
      },
    };
  }

  private bank(): Page {
    const { hud } = this;
    const { game } = hud;
    const { state } = game;
    const warn = h('div', { class: 'warnbox', hidden: true });

    const owed = this.fact('Loan balance');
    const limit = this.fact('Credit limit');
    const borrow = [100_000, 250_000, 500_000].map((n) => ({ n, btn: this.action(`Borrow ${short(n)}`, () => { if (hud.meta?.takeLoan(n)) hud.toast(`${short(n)} added to cash`); }) }));
    const repay = [100_000, Infinity].map((n) => ({ n, btn: this.action(n === Infinity ? 'Repay all' : `Repay ${short(n)}`, () => { hud.meta?.repayLoan(Math.min(n, state.economy.loan)); }) }));

    const fill = meter('Vault', 'cool');
    const amount = h('input', { type: 'range', min: 0, max: 100, value: 25, 'aria-label': 'Share to move' });
    amount.addEventListener('input', () => tick());
    const canStore = (): number => Math.max(0, Math.min(state.economy.cash, vaultCapacity(state) - state.economy.vault));
    const round = (v: number, all: number): number => (Number(amount.value) === 100 ? Math.floor(all) : Math.floor(v / 1000) * 1000);
    const outOf = (): number => round((state.economy.vault * Number(amount.value)) / 100, state.economy.vault);
    const into = (): number => round((canStore() * Number(amount.value)) / 100, canStore());
    const withdraw = this.action('', () => { const n = outOf(); if (game.transferFromVault(n)) hud.toast(`${short(n)} moved to cash`); });
    const deposit = this.action('', () => { const n = into(); if (game.transferFromVault(-n)) hud.toast(`${short(n)} moved to the vault`); });

    const ups = (Object.keys(VAULT_UPGRADES) as VaultUpgrade[]).map((u) => {
      const d = VAULT_UPGRADES[u];
      const level = h('small');
      const btn = this.action('', () => { game.upgradeVault(u); });
      return { u, d, level, btn, el: h('li', {}, h('div', {}, h('b', {}, d.name), h('p', {}, d.blurb), level), btn) };
    });

    const tick = (): void => {
      const e = state.economy;
      setAttr(warn, 'hidden', e.cash >= 0);
      setText(warn, `Cash is overdrawn. The bank takes over in ${Math.max(0, Math.ceil((OVERDRAFT_LIMIT - e.overdraft) / 60))}h: it empties the vault, extends your loan, then sells decor.`);
      setText(owed.b, money(e.loan)); setText(owed.small, e.loan ? `${money(interestPerHour(state))}/h interest, 5% a day` : '5% a day when you borrow');
      const max = creditLimit(state);
      setText(limit.b, money(max)); setText(limit.small, 'Grows with your star rating');
      for (const { n, btn } of borrow) setBlocked(btn, e.loan + n > max ? `Only ${short(Math.max(0, max - e.loan))} of credit left` : null);
      for (const { n, btn } of repay) { const pay = Math.min(n, e.loan); setBlocked(btn, e.loan <= 0 ? 'You have no loan' : e.cash < pay ? `Need ${short(pay - e.cash)} more cash` : null); }
      const cap = vaultCapacity(state);
      fill.set(e.vault / cap, `${short(e.vault)} of ${short(cap)}`);
      amount.style.setProperty('--v', `${amount.value}%`);
      amount.setAttribute('aria-valuetext', `${amount.value}%`);
      setText(withdraw, `Withdraw ${short(outOf())}`); setBlocked(withdraw, outOf() <= 0 ? 'Nothing to withdraw' : null);
      setText(deposit, `Deposit ${short(into())}`); setBlocked(deposit, into() <= 0 ? (canStore() <= 0 && e.cash > 0 ? 'The vault is full. Upgrade the cash racks.' : 'Nothing to deposit') : null);
      for (const { u, d, level, btn } of ups) {
        const lv = state.security.vaultUpgrades[u];
        const cost = lv === 3 ? 0 : d.cost[lv];
        setText(level, `Level ${lv} of 3${u === 'racks' && lv < 3 ? `, next holds ${short(VAULT_CAPACITY[lv + 1])}` : ''}`);
        setText(btn, lv === 3 ? 'Complete' : short(cost));
        setBlocked(btn, lv === 3 ? 'Fully upgraded' : e.cash < cost ? `Need ${short(cost - e.cash)} more` : null);
      }
    };
    return {
      el: h('div', { class: 'cols' }, h('div', {}, warn,
        h('h3', {}, 'Credit line'), h('div', { class: 'facts two' }, owed.el, limit.el), h('div', { class: 'btns' }, ...borrow.map((x) => x.btn)), h('div', { class: 'btns' }, ...repay.map((x) => x.btn)),
        h('h3', {}, 'Vault transfers'), fill.el, h('label', { class: 'amount' }, h('span', {}, 'Share to move'), amount), h('div', { class: 'btns' }, withdraw, deposit),
        h('p', { class: 'blurb' }, 'A fuller vault draws rival crews, so upgrade its defences first.')),
      h('div', {}, h('h3', {}, 'Vault upgrades'), h('ul', { class: 'offers' }, ...ups.map((x) => x.el)))),
      tick,
    };
  }

  private wings(): Page {
    const { game } = this.hud;
    const cards = WINGS.map((w) => {
      const btn = this.action('', () => { if (game.state.wings.includes(w.id)) { this.modals.close(); game.focusCell(w.floor, Math.round((w.x0 + w.x1) / 2), Math.round((w.z0 + w.z1) / 2)); } else game.unlockWing(w.id); }, 'gold-btn');
      const area = (w.x1 - w.x0 + 1) * (w.z1 - w.z0 + 1);
      const blurb = { west: 'Room for a second slot hall beside the entrance.', east: 'More table space next to the cashier cage.', suites: 'Private salons above the floor for whales.' }[w.id] ?? '';
      return { w, btn, el: h('li', { class: 'wing' }, this.wingArt(w.id), h('h3', {}, w.name), h('p', {}, blurb), h('small', {}, `${w.floor}, ${area} m² of buildable floor`), btn) };
    });
    return {
      el: h('ul', { class: 'wings' }, ...cards.map((c) => c.el)),
      tick: () => { for (const { w, btn } of cards) {
        const own = game.state.wings.includes(w.id);
        const gap = w.cost - game.state.economy.cash;
        setText(btn, own ? 'Open. View wing' : `Unlock for ${short(w.cost)}`);
        setBlocked(btn, !own && gap > 0 ? `Need ${short(gap)} more` : null);
      } },
    };
  }

  /** Floor plan with this wing lit. */
  private wingArt(id: string): SVGSVGElement {
    const w = WINGS.find((x) => x.id === id)!;
    const [fw, fd] = w.floor === '1F' ? [48, 38] : [36, 28];
    const t = document.createElement('template');
    const others = WINGS.filter((x) => x.floor === w.floor && x.id !== id).map((x) => `<rect x="${x.x0}" y="${x.z0}" width="${x.x1 - x.x0 + 1}" height="${x.z1 - x.z0 + 1}" fill="#1b222c"/>`).join('');
    t.innerHTML = `<svg viewBox="-1 -1 ${fw + 2} ${fd + 2}" width="210" height="112" aria-hidden="true"><rect width="${fw}" height="${fd}" fill="#2a2024" stroke="#9c7b38" stroke-width=".5"/>${w.floor === '1F' ? `<path d="M8 17h32v4H8zM22 0h4v38h-4z" fill="#57524a"/><circle cx="24" cy="19" r="6" fill="#57524a"/>` : ''}${others}<rect x="${w.x0}" y="${w.z0}" width="${w.x1 - w.x0 + 1}" height="${w.z1 - w.z0 + 1}" fill="#d9a441" stroke="#ffe2a0" stroke-width=".6"/></svg>`;
    return t.content.firstElementChild as SVGSVGElement;
  }

  private rating(): Page {
    const { state } = this.hud.game;
    const now = this.fact('Rating');
    const parts = rate(state).parts.map((p) => { const m = meter(p.name); const tip = h('small'); return { key: p.key, m, tip, el: h('li', {}, m.el, tip) }; });
    const cards = CHAPTERS.map((c, n) => {
      const items = c.items.map((m) => {
        const bar = h('i');
        const track = h('div', { class: 'meter-track' }, bar);
        const at = h('small');
        return { m, track, at, el: h('li', {}, h('div', { class: 'split' }, h('b', {}, m.title), h('span', { class: 'reward' }, short(m.reward))), h('div', { class: 'split' }, h('small', {}, m.goal), at), track) };
      });
      return { c, items, el: h('section', { class: 'chapter' }, h('h4', {}, `${n + 1}. ${c.name}`), h('p', {}, c.summary), h('ul', {}, ...items.map((i) => i.el))) };
    });
    let scrolled = false;
    return {
      el: h('div', { class: 'cols rating' }, h('div', {}, now.el, h('ul', { class: 'parts' }, ...parts.map((p) => p.el))), h('div', { class: 'chapters' }, ...cards.map((c) => c.el))),
      tick: () => {
        const r = rate(state);
        const e = state.economy;
        setText(now.b, `${e.stars.toFixed(2)} stars`);
        const drift = r.stars - e.stars;
        setText(now.small, Math.abs(drift) < 0.03 ? 'Holding steady' : `${drift > 0 ? 'Rising' : 'Falling'} toward ${r.stars.toFixed(2)}`);
        const weakest = [...r.parts].sort((a, b) => (1 - b.score) * b.weight - (1 - a.score) * a.weight)[0].key;
        r.parts.forEach((p, i) => { parts[i].m.set(p.score); setText(parts[i].tip, p.score > 0.95 ? 'Excellent' : p.advice); setFlag(parts[i].el, 'focus', p.key === weakest); });
        const chapter = currentChapter(state);
        for (const { c, items, el } of cards) {
          setFlag(el, 'current', c === chapter);
          for (const { m, track, at, el: li } of items) {
            const done = e.milestones.includes(m.id);
            const [v, goal] = m.progress(state);
            setFlag(li, 'done', done);
            track.style.setProperty('--v', `${done ? 100 : Math.min(100, (v / goal) * 100)}%`);
            const show = (x: number): string => (m.format === 'money' ? short(x) : m.format === 'stars' ? x.toFixed(1) : Math.floor(x).toLocaleString('en-US'));
            setText(at, done ? 'Done' : `${show(v)} / ${show(goal)}`);
          }
        }
        if (!scrolled) { scrolled = true; requestAnimationFrame(() => { const x = cards.find((y) => y.c === chapter)?.el; if (x?.parentElement) x.parentElement.scrollTop = x.offsetTop - x.parentElement.offsetTop; }); }
      },
    };
  }

  private events(): Page {
    const { state } = this.hud.game;
    const list = h('ul', { class: 'offers' });
    let sign = '';
    return {
      el: h('div', {}, h('p', { class: 'blurb' }, 'Tonight\'s programme. A new one is drawn up when each day opens at 2 PM.'), list),
      tick: () => {
        const next = state.events.map((e) => `${e.id}${e.state}`).join() + Math.floor(state.time / 5);
        if (next === sign) return;
        sign = next;
        setAttr(list, 'data-empty', state.events.length ? null : 'Nothing is planned for the rest of tonight');
        list.replaceChildren(...[...state.events].sort((a, b) => a.startsAt - b.startsAt).map((e) => {
          const at = (t: number): string => clock(state.minute + t - state.time);
          const wait = Math.ceil(e.startsAt - state.time);
          const when = e.state === 'done' ? 'Finished' : e.state === 'active' ? `Until ${at(e.endsAt)}` : `In ${wait >= 60 ? `${Math.floor(wait / 60)}h ` : ''}${wait % 60}m`;
          return h('li', { class: e.state }, icon(({ whaleBus: 'bus', pokerNight: 'cards', powerSurge: 'bolt', tipOff: 'mask' } as const)[e.kind], 26), h('div', {}, h('b', {}, EVENT_INFO[e.kind].name), h('p', {}, EVENT_INFO[e.kind].blurb)), h('div', { class: 'when' }, h('b', {}, `${at(e.startsAt)}`), h('small', {}, when)));
        }));
      },
    };
  }
}

export const starSummary = (hud: Hud): HTMLElement => {
  const { totals, day, economy } = hud.game.state;
  const rows: [string, string][] = [['Days run', String(day)], ['Guests welcomed', totals.patrons.toLocaleString('en-US')], ['Cheats ejected', String(totals.ejected)], ['Heists repelled', String(totals.heistsRepelled)], ['Vault', money(economy.vault)]];
  return h('dl', { class: 'summary' }, ...rows.map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', {}, b))));
};
