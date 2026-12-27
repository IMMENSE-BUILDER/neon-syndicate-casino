import { h, icon } from './dom';
import type { Hud } from './hud';

export interface ModalSpec { title: string; cls?: string; body: HTMLElement; tick?: () => void }

/** One dialog at a time, with focus kept inside and returned on close. */
export class ModalLayer {
  readonly el = h('div', { class: 'modal-layer', hidden: true });
  private spec: ModalSpec | null = null;
  private back: Element | null = null;

  constructor(private hud: Hud) {
    this.el.addEventListener('pointerdown', (e) => { if (e.target === this.el) this.close(); });
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); this.close(); return; }
      if (e.key !== 'Tab') return;
      const all = [...this.el.querySelectorAll<HTMLElement>('button, input, select, [tabindex="0"]')].filter((x) => !x.hasAttribute('disabled') && x.tabIndex >= 0 && x.offsetParent !== null);
      const first = all[0];
      const last = all[all.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
  }

  get open(): boolean { return this.spec !== null; }

  show(spec: ModalSpec): void {
    if (!this.spec) this.back = document.activeElement;
    this.spec = spec;
    const x = h('button', { type: 'button', class: 'x', 'aria-label': `Close ${spec.title}`, onclick: () => this.close() }, icon('close', 18));
    const box = h('div', { class: `modal ${spec.cls ?? ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': spec.title, tabindex: -1 }, h('div', { class: 'modal-head' }, h('h2', {}, spec.title), x), spec.body);
    this.el.replaceChildren(box);
    this.el.hidden = false;
    this.hud.modalOpen = true;
    this.hud.game.setBuildTool(null);
    this.hud.game.ui.rallyMode = false;
    spec.tick?.();
    box.focus();
  }

  close(): void {
    this.spec = null;
    this.el.hidden = true;
    this.el.replaceChildren();
    this.hud.modalOpen = false;
    if (this.back instanceof HTMLElement && this.back.isConnected) this.back.focus();
    this.hud.refresh();
  }

  tick(): void { this.spec?.tick?.(); }
}
