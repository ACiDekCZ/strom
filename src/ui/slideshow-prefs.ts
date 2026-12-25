/**
 * The slideshow's choices, remembered on this device for each tree and kind
 * (spec 056 §1, K5.3): one record `{ [treeId]: { persons?, houses?, photos? } }`,
 * nothing is synchronised. Without a tree of its own (an exported page, view
 * mode) they last only until the page is closed.
 */

import { SLIDESHOW_DEFAULT_DETAILS, SLIDESHOW_DETAILS } from '../slideshow-stop.js';
import type { SlideshowKind, SlideshowLiving, SlideshowSource } from '../slideshow-items.js';
import type { SlideshowPace } from '../slideshow-tempo.js';

export interface SlideshowPrefs {
    advance: 'auto' | 'click';
    pace: SlideshowPace;
    details: string[];
    living: SlideshowLiving;
    intro: boolean;
    /** What was shown last from the Actions menu (kept by that entry alone). */
    scope?: SlideshowSource;
}

export const SLIDESHOW_PREFS_KEY = 'strom.slideshow.v1';

type Stored = Record<string, Partial<Record<SlideshowKind, unknown>>>;

const memory: Stored = {};

export function defaultSlideshowPrefs(kind: SlideshowKind): SlideshowPrefs {
    return { advance: 'auto', pace: 'medium', details: [...SLIDESHOW_DEFAULT_DETAILS[kind]], living: 'full', intro: true };
}

const oneOf = <T extends string>(v: unknown, of: readonly T[], or: T): T => (of.includes(v as T) ? v as T : or);

function cleanScope(raw: unknown): SlideshowSource | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const s = raw as Record<string, unknown>;
    // Of houses and photos only a list can be shown from the menu.
    if ((s.kind === 'houses' || s.kind === 'photos') && s.scope === 'list' && typeof s.listId === 'string') return { kind: s.kind, scope: 'list', listId: s.listId };
    if (s.kind !== 'persons') return undefined;
    if (s.scope === 'visible') return { kind: 'persons', scope: 'visible' };
    const key = s.scope === 'rod' ? 'rodId' : s.scope === 'ancestors' || s.scope === 'descendants' ? 'personId' : s.scope === 'list' ? 'listId' : null;
    if (!key || typeof s[key] !== 'string') return undefined;
    return { kind: 'persons', scope: s.scope, [key]: s[key] } as SlideshowSource;
}

/** Known values only; anything else falls back to the default. */
function clean(raw: unknown, kind: SlideshowKind): SlideshowPrefs {
    const def = defaultSlideshowPrefs(kind);
    if (!raw || typeof raw !== 'object') return def;
    const r = raw as Record<string, unknown>;
    const known: readonly string[] = SLIDESHOW_DETAILS[kind];
    const scope = cleanScope(r.scope);
    return {
        advance: oneOf(r.advance, ['auto', 'click'], def.advance),
        pace: oneOf(r.pace, ['slow', 'medium', 'fast'], def.pace),
        details: Array.isArray(r.details) ? known.filter(k => (r.details as unknown[]).includes(k)) : def.details,
        living: oneOf(r.living, ['full', 'nameAndPhoto', 'omit'], def.living),
        intro: typeof r.intro === 'boolean' ? r.intro : def.intro,
        ...(scope ? { scope } : {}),
    };
}

function stored(): Stored {
    try {
        const raw = JSON.parse(localStorage.getItem(SLIDESHOW_PREFS_KEY) ?? '{}') as unknown;
        return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Stored : {};
    } catch {
        return {};
    }
}

/** `treeId` null: a page without a tree of its own, its choices are kept in the memory only. */
export function readSlideshowPrefs(treeId: string | null, kind: SlideshowKind): SlideshowPrefs {
    const all = treeId === null ? memory : stored();
    return clean(all[treeId ?? '']?.[kind], kind);
}

export function writeSlideshowPrefs(treeId: string | null, kind: SlideshowKind, prefs: SlideshowPrefs): void {
    const all = treeId === null ? memory : stored();
    all[treeId ?? ''] = { ...all[treeId ?? ''], [kind]: prefs };
    if (treeId === null) return;
    try { localStorage.setItem(SLIDESHOW_PREFS_KEY, JSON.stringify(all)); } catch { /* a full or closed storage: the choice lasts for this show only */ }
}
