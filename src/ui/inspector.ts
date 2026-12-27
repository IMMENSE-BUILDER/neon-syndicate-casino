import { CATALOG, isGame, STAFF } from '../core/catalog';
import { PLANS } from '../core/floors';
import { buildingCentre } from '../core/grid';
import type { Building, Intruder, Patron, Staff } from '../core/types';
import { rate } from '../meta/rating';
import { upkeepOf } from '../meta/economy';
import { confirmButton, h, icon, isBlocked, meter, money, percent, setAttr, setBlocked, setFlag, setText, setVar, short, signed, surface } from './dom';
import { sector, type Hud, type Widget } from './hud';
import { buildingThumb, portrait } from './thumbs';

const BETS = [1, 5, 10, 25, 50, 100, 200, 500, 1_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 1_500_000];
export const TIER_NAME = { tourist: 'Casual Tourist', regular: 'Regular Gambler', whale: 'High-Roller Whale', cheater: 'Exposed Cheat' };
const STATE_NAME = { arriving: 'Arriving', deciding: 'Looking around', walking: 'Walking', queueing: 'Waiting in line', playing: 'Playing', drinking: 'At the bar', cashing: 'Cashing out', leaving: 'Leaving', escorted: 'Being escorted out', gone: 'Gone' };
const TYPICAL_OCCUPANCY = 0.6;

export const stepBet = (value: number, dir: 1 | -1, cap: number): number => {
  const scale = [...BETS.filter((b) => b < cap), cap];
  return dir > 0 ? scale.find((b) => b > value) ?? cap : [...scale].reverse().find((b) => b < value) ?? scale[0];
};
/** Expected house take per game hour with a typical crowd. */
export const expectedTake = (b: Building, edge: number, bet = Math.sqrt(b.minBet * b.maxBet)): number => {
  const g = CATALOG[b.kind].game!;
  return bet * CATALOG[b.kind].seats.length * TYPICAL_OCCUPANCY * (60 / g.roundSeconds) * edge;
};
/** Average recent stake of the people sitting here, if there are any. */
const seenBet = (hud: Hud, b: Building): number | undefined => {
  const bets = b.seats.flatMap((id) => { const p = hud.game.agent(id); return p?.type === 'patron' ? p.history.slice(-6).filter((r) => r.game === b.kind).map((r) => r.bet) : []; });
  return bets.length ? Math.max(b.minBet, Math.min(b.maxBet, bets.reduce((n, v) => n + v, 0) / bets.length)) : undefined;
};
const edgeFeel = (b: Building, edge: number): string => {
  const g = CATALOG[b.kind].game!;
  const over = (edge - g.edge) / (g.edgeRange[1] - g.edge);
  return edge < g.edge * 0.85 ? 'Guests feel lucky' : over <= 0.12 ? 'Guests think it is fair' : over <= 0.45 ? 'Guests notice tight odds' : 'Guests feel cheated';
};

interface Body { el: HTMLElement; tick(): boolean }
const row = (label: string): { el: HTMLElement; value: HTMLElement } => { const value = h('b'); return { el: h('div', { class: 'line' }, h('span', {}, label), value), value }; };

export function createInspector(hud: Hud): Widget {
  const { game } = hud;
  const close = h('button', { type: 'button', class: 'x', 'aria-label': 'Close inspector', onclick: () => { game.select(null); hud.refresh(); } }, icon('close', 15));
  const slot = h('div', { class: 'slot' });
  const el = h('section', { class: 'inspector', 'aria-label': 'Inspector', hidden: true }, slot);
  let key = '';
  let body: Body | null = null;

  const head = (title: string, sub: HTMLElement | string, art: HTMLElement, medal?: string): HTMLElement =>
    h('div', { class: 'insp-head' }, medal ? h('div', { class: 'medal' }, medal) : null, h('div', { class: 'art' }, art), h('div', {}, h('h2', {}, title), h('p', {}, sub)), close);

  const buildingBody = (id: number): Body | null => {
    const b = game.building(id);
    if (!b) return null;
    const d = CATALOG[b.kind];
    const sub = h('span');
    const warn = h('div', { class: 'warnbox', hidden: true });
    const rows: Node[] = [];
    const ticks: ((b: Building) => void)[] = [];

    if (d.seats.length) {
      const cap = row('Capacity');
      rows.push(cap.el);
      ticks.push((x) => setText(cap.value, `${x.seats.filter((s) => s !== null).length}/${x.seats.length}`));
    }
    if (d.crew.length) {
      const crew = row(`${STAFF[d.crew[0].role].name}s on post`);
      rows.push(crew.el);
      ticks.push((x) => { const n = x.crew.filter((c) => c !== null).length; setText(crew.value, `${n}/${x.crew.length}`); setFlag(crew.value, 'neg', n === 0); });
    }
    if (isGame(b.kind)) {
      const g = d.game!;
      const rev = row('Revenue');
      rows.push(rev.el);
      ticks.push((x) => { setText(rev.value, `${signed(x.stats.revenuePerMin * 60)}/h`); setFlag(rev.value, 'pos', x.stats.revenuePerMin >= 0); setFlag(rev.value, 'neg', x.stats.revenuePerMin < 0); });

      for (const field of ['minBet', 'maxBet'] as const) {
        const name = field === 'minBet' ? 'Min bet' : 'Max bet';
        const value = h('b');
        const cap = (x: Building): number => (field === 'minBet' ? g.betCap : g.betCap * x.level);
        const change = (dir: 1 | -1): void => {
          const x = game.building(id);
          if (!x) return;
          const v = stepBet(x[field], dir, cap(x));
          game.configure(id, field === 'maxBet' && v < x.minBet ? { minBet: v, maxBet: v } : { [field]: v });
          hud.refresh();
        };
        const less = h('button', { type: 'button', class: 'step', 'aria-label': `Lower ${name.toLowerCase()}`, onclick: () => change(-1) }, icon('minus', 14));
        const more = h('button', { type: 'button', class: 'step', 'aria-label': `Raise ${name.toLowerCase()}`, onclick: () => change(1) }, icon('plus', 14));
        rows.push(h('div', { class: 'box' }, h('span', {}, name), h('div', { class: 'stepper' }, less, icon('chip', 15), value, more)));
        ticks.push((x) => { setText(value, money(x[field])); setAttr(less, 'disabled', x[field] <= 1); setAttr(more, 'disabled', x[field] >= cap(x)); });
      }

      const [lo, hi] = g.edgeRange;
      const value = h('b');
      const range = h('input', { type: 'range', min: lo, max: hi, step: 0.0005, value: b.houseEdge, 'aria-label': 'House edge', oninput: () => { game.configure(id, { houseEdge: Number(range.value) }); effect(); } });
      const take = h('span');
      const feel = h('span');
      const effect = (): void => {
        const x = game.building(id);
        if (!x) return;
        setText(value, percent(x.houseEdge, 2));
        setAttr(range, 'aria-valuetext', percent(x.houseEdge, 2));
        setVar(range, '--v', `${((x.houseEdge - lo) / (hi - lo)) * 100}%`);
        const now = rate(game.state).stars;
        const base = rate(game.state, { id, edge: g.edge }).stars;
        const delta = now - base;
        const stars = Math.abs(delta) < 0.005 ? 'rating unchanged' : `rating ${delta > 0 ? '+' : ''}${delta.toFixed(2)}`;
        const bet = seenBet(hud, x);
        setText(take, `About ${short(expectedTake(x, x.houseEdge, bet))}/h, or ${short(expectedTake(x, g.edge, bet))}/h at the standard ${percent(g.edge, 1)}`);
        setText(feel, `${edgeFeel(x, x.houseEdge)}, ${stars}`);
        setFlag(feel, 'neg', x.houseEdge > g.edge * 1.3);
        setFlag(feel, 'pos', x.houseEdge < g.edge * 0.85);
      };
      const mark = h('i', { class: 'std', title: `House standard ${percent(g.edge, 2)}` });
      mark.style.left = `calc(8px + (100% - 16px) * ${(g.edge - lo) / (hi - lo)})`;
      rows.push(h('div', { class: 'box tall edge' }, h('div', { class: 'split' }, h('span', {}, 'House edge'), value), h('div', { class: 'range-wrap' }, range, mark), h('div', { class: 'effect' }, take, feel)));
      ticks.push(() => { if (document.activeElement !== range) range.value = String(game.building(id)?.houseEdge ?? g.edge); effect(); });

      const sw = h('button', { type: 'button', role: 'switch', class: 'switch', 'aria-label': 'Comp drinks', onclick: () => { const x = game.building(id); if (x) game.configure(id, { compDrinks: !x.compDrinks }); hud.refresh(); } });
      rows.push(h('div', { class: 'box', title: 'Drinks here are free. Guests stay longer and tip more, and you pay for the bottles.' }, h('span', {}, 'Comp drinks'), sw));
      ticks.push((x) => { setAttr(sw, 'aria-checked', String(x.compDrinks)); setText(sw, x.compDrinks ? 'On' : 'Off'); });
      const cond = meter('Condition');
      rows.push(cond.el);
      ticks.push((x) => cond.set(x.condition));
    } else {
      const note = h('p', { class: 'blurb' }, d.blurb);
      rows.unshift(note);
      if (d.prestige) { const p = row('Prestige aura'); rows.push(p.el); ticks.push(() => setText(p.value, `${d.prestige > 0 ? '+' : ''}${d.prestige} within ${d.auraRadius} m`)); }
      if (d.seats.length) { const n = row('Guests served'); rows.push(n.el); ticks.push((x) => setText(n.value, x.stats.patronsServed.toLocaleString('en-US'))); }
      if (b.kind === 'cashier') { const n = row('Cash awaiting courier'); rows.push(n.el); ticks.push(() => setText(n.value, money(game.state.economy.cageCash))); }
    }
    const up = row('Upkeep');
    rows.push(up.el);
    ticks.push((x) => setText(up.value, `${money(upkeepOf(x))}/h`));

    const upText = h('b');
    const upCost = h('span');
    const upgrade = h('button', { type: 'button', class: 'gold-btn', 'data-tip': 'Upgrade', onclick: () => {
      if (isBlocked(upgrade)) { hud.toast(upgrade.title); return; }
      game.upgrade(id);
      hud.refresh();
    } }, upText, upCost);
    const sell = confirmButton('Sell', 'Press again to sell', 'text-btn danger', () => { game.sell(id); hud.refresh(); });
    ticks.push((x) => {
      const cost = x.level < 3 ? d.upgradeCost[x.level - 1] : 0;
      setText(upText, x.level === 3 ? 'Fully upgraded' : `Level ${x.level + 1} upgrade`);
      setText(upCost, x.level === 3 ? 'Level 3' : short(cost));
      setBlocked(upgrade, x.level === 3 ? 'Already at the top level' : game.state.economy.cash < cost ? `Need ${short(cost - game.state.economy.cash)} more` : null);
      const label = `Sell for ${short(game.resaleValue(x))}`;
      if (sell.dataset.label !== label) { sell.dataset.label = label; if (!sell.classList.contains('armed')) setText(sell.firstElementChild!, label); }
    });

    return {
      el: h('div', { class: 'insp' }, head(d.name, sub, buildingThumb(b.kind, 72, 50), b.floor === '2F' ? 'VIP' : undefined), h('div', { class: 'insp-body' }, warn, ...rows), h('div', { class: 'insp-foot' }, upgrade, sell)),
      tick() {
        const x = game.building(id);
        if (!x) return false;
        setText(sub, `${PLANS[x.floor].name}, ${sector(buildingCentre(x))}, level ${x.level}`);
        const trouble = { ok: '', jammed: 'Jammed. A technician needs to fix it.', unpowered: 'No power on this floor.', sabotaged: 'Sabotaged. A technician needs to repair it.' }[x.status];
        const noCrew = !trouble && d.crew.length > 0 && x.crew.every((c) => c === null) ? `Closed until a ${STAFF[d.crew[0].role].name.toLowerCase()} is posted here.` : '';
        setAttr(warn, 'hidden', !trouble && !noCrew);
        setText(warn, trouble || noCrew);
        for (const t of ticks) t(x);
        return true;
      },
    };
  };

  const patronBody = (id: number): Body | null => {
    const p0 = game.agent(id) as Patron | undefined;
    if (!p0) return null;
    const sub = h('span');
    const thought = h('blockquote');
    const m = { mood: meter('Mood', 'good'), excitement: meter('Excitement'), thirst: meter('Thirst', 'cool'), suspicion: meter('Suspicion', 'bad') };
    const roll = row('Bankroll');
    const result = row('Won or lost here');
    const hands = row('Hands won');
    const chart = h('canvas', { class: 'chart', role: 'img' });
    const send = h('button', { type: 'button', class: 'gold-btn', onclick: () => {
      if (isBlocked(send)) { hud.toast(send.title); return; }
      if (!hud.security?.dispatchTo(id)) hud.toast('No guard is free to respond');
      hud.refresh();
    } }, icon('target', 18));
    const sendText = h('b');
    send.append(sendText);
    let drawn = '';
    return {
      el: h('div', { class: 'insp' }, head(p0.name, sub, portrait(p0)), h('div', { class: 'insp-body' }, thought, h('div', { class: 'meters' }, m.mood.el, m.excitement.el, m.thirst.el, m.suspicion.el), roll.el, result.el, hands.el,
        h('h3', {}, 'Betting history'), chart), h('div', { class: 'insp-foot' }, send)),
      tick() {
        const p = game.agent(id) as Patron | undefined;
        if (!p || p.state === 'gone') return false;
        setText(sub, `${TIER_NAME[p.exposed ? p.tier : p.coverTier]}, ${STATE_NAME[p.state].toLowerCase()}, ${sector(p)}`);
        setText(thought, p.thought || STATE_NAME[p.state]);
        for (const k of ['mood', 'excitement', 'thirst', 'suspicion'] as const) m[k].set(p[k]);
        setText(roll.value, money(p.bankroll));
        const net = p.bankroll - p.startBankroll;
        setText(result.value, signed(net));
        setFlag(result.value, 'pos', net >= 0); setFlag(result.value, 'neg', net < 0);
        setText(hands.value, p.hands ? `${p.wins} of ${p.hands} (${percent(p.wins / p.hands)})` : 'None yet');
        const sign = `${p.hands}/${p.history.length}`;
        if (sign !== drawn) { drawn = sign; drawHistory(chart, p); }
        const busy = p.interceptedBy !== null || p.state === 'escorted';
        setText(sendText, p.state === 'escorted' ? 'Being escorted out' : busy ? 'Guard on the way' : 'Dispatch security');
        setBlocked(send, busy ? 'A guard is already handling this guest' : !hud.security ? 'No security team' : null);
        return true;
      },
    };
  };

  const staffBody = (id: number): Body | null => {
    const m0 = game.agent(id) as Staff | undefined;
    if (!m0) return null;
    const def = STAFF[m0.role];
    const sub = h('span');
    const skill = meter('Skill');
    const energy = meter('Energy', 'cool');
    const hp = m0.role === 'guard' ? meter('Health', 'good') : null;
    const task = row('Task');
    const carry = row(m0.role === 'courier' ? 'Cart' : 'Tray');
    const wage = row('Wage');
    const post = postSelect(hud, m0);
    const fire = confirmButton('Dismiss from staff', 'Press again to dismiss', 'text-btn danger', () => { game.fire(id); hud.refresh(); });
    const carries = m0.role === 'courier' || m0.role === 'waitress';
    return {
      el: h('div', { class: 'insp' }, head(m0.name, sub, portrait(m0)), h('div', { class: 'insp-body' }, h('p', { class: 'blurb' }, def.blurb), h('div', { class: 'meters' }, skill.el, energy.el, hp?.el), task.el, carries && carry.el, wage.el,
        h('label', { class: 'box' }, h('span', {}, 'Post'), post.el)), h('div', { class: 'insp-foot' }, fire)),
      tick() {
        const m = game.agent(id) as Staff | undefined;
        if (!m) return false;
        setText(sub, `${def.name}, ${sector(m)}`);
        skill.set(m.skill); energy.set(m.energy); hp?.set(m.hp / 100, String(Math.round(m.hp)));
        setText(task.value, m.task);
        setText(carry.value, m.role === 'courier' ? money(m.carrying) : `${m.carrying} drinks`);
        setText(wage.value, `${money(m.wagePerHour)}/h`);
        post.tick();
        return true;
      },
    };
  };

  const intruderBody = (id: number): Body | null => {
    const i0 = game.agent(id) as Intruder | undefined;
    if (!i0) return null;
    const JOB = { saboteur: 'Saboteur', gunman: 'Gunman', safecracker: 'Safecracker', boss: 'Crew boss' };
    const cover = i0.disguised;
    const sub = h('span');
    const hp = meter('Health', 'bad');
    const loot = row('Carrying');
    const task = row('Doing');
    const rally = h('button', { type: 'button', class: 'gold-btn', onclick: () => { const i = game.agent(id); if (i) { hud.security?.rally({ floor: i.floor, x: i.x, z: i.z }); hud.toast('Guards rallying to this position'); hud.refresh(); } } }, icon('rally', 18), h('b', {}, 'Rally guards here'));
    return {
      el: h('div', { class: 'insp hostile' }, head(cover ? 'Unknown guest' : i0.name, sub, portrait(i0)), h('div', { class: 'insp-body' }, cover ? h('p', { class: 'blurb' }, 'Not on the guest list. Has not placed a bet.') : hp.el, !cover && task.el, !cover && loot.el), h('div', { class: 'insp-foot' }, rally)),
      tick() {
        const i = game.agent(id) as Intruder | undefined;
        if (!i || i.disguised !== cover) return !!i && ((key = ''), true);
        setText(sub, `${cover ? 'Behaving oddly' : JOB[i.job]}, ${sector(i)}`);
        hp.set(i.hp / 100, String(Math.max(0, Math.round(i.hp))));
        setText(loot.value, money(i.loot));
        setText(task.value, i.task);
        return true;
      },
    };
  };

  return {
    el,
    tick() {
      const sel = game.ui.selection;
      const k = sel ? `${sel.type}:${sel.id}` : '';
      if (k !== key) {
        key = k;
        body = !sel ? null : { building: buildingBody, patron: patronBody, staff: staffBody, intruder: intruderBody }[sel.type](sel.id);
        slot.replaceChildren(...(body ? [body.el] : []));
      }
      if (body && !body.tick()) { game.select(null); body = null; key = ''; slot.replaceChildren(); }
      setAttr(el, 'hidden', !body);
    },
  };
}

/** Buildings a role can be posted to, with a free place or already theirs. */
export function postOptions(hud: Hud, m: Staff): Building[] {
  const { buildings } = hud.game.state;
  if (m.role === 'waitress') return buildings.filter((b) => b.kind === 'bar');
  if (m.role === 'pitBoss') return buildings.filter((b) => isGame(b.kind) && b.kind !== 'slots');
  return buildings.filter((b) => CATALOG[b.kind].crew.some((c, i) => c.role === m.role && (b.crew[i] === null || b.crew[i] === m.id)));
}

export function postSelect(hud: Hud, m: Staff): { el: HTMLSelectElement; tick(): void } {
  const id = m.id;
  const el = h('select', { 'aria-label': `Post for ${m.name}`, onchange: () => { hud.game.assign(id, el.value ? Number(el.value) : null); hud.refresh(); } });
  let sign = '';
  return {
    el,
    tick() {
      const x = hud.game.agent(id) as Staff | undefined;
      if (!x || document.activeElement === el) return;
      const list = postOptions(hud, x);
      const post = hud.game.building(x.postId);
      if (post && !list.includes(post)) list.unshift(post);
      const next = `${x.postId}|${list.map((b) => b.id).join()}`;
      if (next === sign) return;
      sign = next;
      el.replaceChildren(h('option', { value: '' }, 'Automatic'), ...list.map((b) => h('option', { value: b.id }, `${CATALOG[b.kind].name}, ${sector(buildingCentre(b))} #${b.id}`)));
      el.value = x.postId === null ? '' : String(x.postId);
      setAttr(el, 'disabled', list.length === 0);
    },
  };
}

/** Bars for each hand's net result with the running total as a line. */
export function drawHistory(canvas: HTMLCanvasElement, p: Patron): void {
  const w = 252;
  const hgt = 76;
  const c = surface(canvas, w, hgt);
  c.clearRect(0, 0, w, hgt);
  canvas.setAttribute('aria-label', p.history.length ? `Last ${p.history.length} hands, net ${money(p.history.reduce((n, r) => n + r.net, 0))}` : 'No hands played yet');
  if (!p.history.length) { c.fillStyle = '#9ba3b0'; c.font = '12px sans-serif'; c.textAlign = 'center'; c.fillText('No hands played yet', w / 2, hgt / 2 + 4); return; }
  const peak = Math.max(...p.history.map((r) => Math.max(Math.abs(r.net), r.bet)), 1);
  const mid = hgt / 2;
  const step = w / 24;
  c.fillStyle = 'rgba(255,255,255,.14)'; c.fillRect(0, mid - 0.5, w, 1);
  p.history.forEach((r, i) => {
    const y = (v: number): number => (v / peak) * (mid - 5);
    c.fillStyle = 'rgba(230,194,110,.22)'; c.fillRect(i * step + 1, mid - y(r.bet), step - 2, y(r.bet) * 2);
    c.fillStyle = r.net >= 0 ? '#58d69a' : '#ff6b61';
    const v = Math.max(1.5, Math.abs(y(r.net)));
    c.fillRect(i * step + 2.5, r.net >= 0 ? mid - v : mid, step - 5, v);
  });
  let run = 0;
  const line = p.history.map((r) => (run += r.net));
  const top = Math.max(...line.map(Math.abs), 1);
  c.strokeStyle = '#ffe2a0'; c.lineWidth = 1.6; c.lineJoin = 'round';
  c.beginPath();
  line.forEach((v, i) => { const x = (i + 0.5) * step; const y = mid - (v / top) * (mid - 7); if (i) c.lineTo(x, y); else c.moveTo(x, y); });
  c.stroke();
}
