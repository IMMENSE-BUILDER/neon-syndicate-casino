import type { Game } from '../core/game';
import type { Building, CctvAlert, Intruder, Patron } from '../core/types';
import { cameraOnline, covers } from './coverage';
import { assess, describe } from './evidence';
import { opsOf } from './ops';
import { ALERT, CAMERA_SPEED } from './tuning';

const SCAN = 0.5;

/** Watches people through cameras, and more slowly through dealers and pit bosses. */
export class Cctv {
  private acc = 0;
  constructor(private unmask: (i: Intruder, how: string) => void) {}

  update(dt: number, game: Game): void {
    this.acc += dt;
    if (this.acc < SCAN) return;
    const t = this.acc;
    this.acc = 0;
    const s = game.state;
    const cams = s.buildings.filter((b) => cameraOnline(s, b));
    this.settle(game);
    for (const p of s.patrons) this.scanPatron(game, p, cams, t);
    for (const i of s.intruders) if (i.disguised) this.scanIntruder(game, i, cams, t);
  }

  private scanPatron(game: Game, p: Patron, cams: Building[], t: number): void {
    const s = game.state;
    const ops = opsOf(s);
    if (p.state === 'escorted' || p.state === 'gone') return;
    const cover = cams.filter((b) => covers(s, b, p));
    let gain = cover.reduce((a, b) => a + CAMERA_SPEED[b.level - 1], 0);
    let witness = '';
    if (p.state === 'playing') {
      for (const m of s.staff) {
        if (m.floor !== p.floor || (m.role !== 'dealer' && m.role !== 'pitBoss')) continue;
        const d = Math.hypot(m.x - p.x, m.z - p.z);
        if (m.role === 'pitBoss' ? d > 5 : d > 3 || m.postId !== p.targetId || m.skill < 0.65) continue;
        gain += m.role === 'pitBoss' ? 0.6 : 0.25;
        witness ||= m.role === 'pitBoss' ? 'Pit boss' : 'Dealer';
      }
    }
    if (!gain) { if (ops.watch[p.id]) ops.watch[p.id] = Math.max(0, ops.watch[p.id] - t * 0.25); delete ops.score[p.id]; return; }
    ops.watch[p.id] = Math.min(60, (ops.watch[p.id] ?? 0) + gain * t);
    const e = assess(p);
    ops.score[p.id] = e.score;
    if (e.hands < ALERT.minHands) return;
    const confidence = Math.min(0.99, e.score * (1 - Math.exp(-ops.watch[p.id] / ALERT.attention)) * 1.12);
    const live = s.security.alerts.find((a) => a.patronId === p.id && (a.status === 'open' || a.status === 'dispatched'));
    if (live) { if (confidence > live.confidence) { live.confidence = confidence; live.reason = describe(e, p.history[p.history.length - 1].game); } return; }
    const cleared = ops.quietUntil[p.id];
    if (cleared !== undefined && s.time < cleared) return;
    if (p.interceptedBy !== null || confidence < ALERT.threshold + (cleared !== undefined ? ALERT.dismissMargin : 0)) return;
    if (p.state !== 'playing' && p.state !== 'deciding' && p.state !== 'walking' && p.state !== 'cashing') return;
    const cam = cover.sort((a, b) => b.level - a.level)[0];
    const last = p.history[p.history.length - 1];
    const alert: CctvAlert = {
      id: s.nextId++, patronId: p.id, buildingId: p.targetId, cameraId: cam?.id ?? null,
      reason: (cam ? '' : `${witness} report. `) + describe(e, last.game), confidence, t: s.time, status: 'open',
    };
    s.security.alerts.push(alert);
    game.bus.emit('cctvAlert', { alert });
    game.bus.emit('notify', {
      title: `${cam ? 'CCTV alert' : `${witness} alert`}: ${p.name}`, body: `${Math.round(confidence * 100)}% confidence. ${alert.reason}`,
      severity: 'warn', place: { floor: p.floor, x: p.x, z: p.z }, alertId: alert.id, selection: { type: 'patron', id: p.id },
    });
  }

  private scanIntruder(game: Game, i: Intruder, cams: Building[], t: number): void {
    const ops = opsOf(game.state);
    // Nobody unknown belongs in B1; upstairs a disguise mostly works.
    const rate = i.floor === 'B1' ? 1 : 0.12;
    const gain = cams.reduce((a, b) => a + (covers(game.state, b, i) ? CAMERA_SPEED[b.level - 1] : 0), 0) * rate;
    if (!gain) return;
    ops.watch[i.id] = (ops.watch[i.id] ?? 0) + gain * t;
    if (ops.watch[i.id] > 7) this.unmask(i, i.floor === 'B1' ? 'A camera caught an unknown person in a restricted corridor' : 'A camera matched a known face');
  }

  /** Close alerts whose subject has left, and forget people who are gone. */
  private settle(game: Game): void {
    const s = game.state;
    const ops = opsOf(s);
    const here = new Set(s.patrons.map((p) => p.id));
    for (const a of s.security.alerts) if ((a.status === 'open' || a.status === 'dispatched') && !here.has(a.patronId)) a.status = 'escaped';
    if (s.security.alerts.length > ALERT.keep) {
      const old = s.security.alerts.findIndex((a) => a.status !== 'open' && a.status !== 'dispatched');
      if (old >= 0) s.security.alerts.splice(old, 1);
    }
    for (const i of s.intruders) here.add(i.id);
    for (const m of [ops.watch, ops.score, ops.quietUntil]) for (const k of Object.keys(m)) if (!here.has(+k)) delete m[+k];
  }
}
