import { DEFAULT_AUDIO, type AudioSettings } from '../meta/audio';

export interface Prefs { audio: AudioSettings; glow: boolean; minimap: boolean; autoFocusBreach: boolean; guideDone: boolean; lessons: string[] }
const KEY = 'neon-syndicate.prefs';
const DEFAULTS: Prefs = { audio: DEFAULT_AUDIO, glow: true, minimap: true, autoFocusBreach: false, guideDone: false, lessons: [] };

/** Merge stored values over defaults, keeping only values of the right type and range. */
export function readPrefs(json: string | null): Prefs {
  const out: Prefs = structuredClone(DEFAULTS);
  try {
    const raw = JSON.parse(json ?? '{}') as Partial<Prefs> | null;
    for (const k of ['glow', 'minimap', 'autoFocusBreach', 'guideDone'] as const) if (typeof raw?.[k] === 'boolean') out[k] = raw[k];
    for (const k of ['master', 'music', 'ambience', 'effects'] as const) { const v = raw?.audio?.[k]; if (typeof v === 'number' && v >= 0 && v <= 1) out.audio[k] = v; }
    if (Array.isArray(raw?.lessons)) out.lessons = raw.lessons.filter((x) => typeof x === 'string').slice(0, 20);
    if (typeof raw?.audio?.muted === 'boolean') out.audio.muted = raw.audio.muted;
  } catch { /* unreadable preferences fall back to defaults */ }
  return out;
}
export const loadPrefs = (): Prefs => { try { return readPrefs(localStorage.getItem(KEY)); } catch { return readPrefs(null); } };
export const storePrefs = (p: Prefs): void => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage blocked: preferences last for this visit */ } };
