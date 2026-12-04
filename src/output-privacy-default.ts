/**
 * The mode an output's dialog starts with and its memory (spec 166 K1.5, C9):
 * Settings › Protecting living people in outputs, unless a mode was chosen for
 * the tree in the dialog of the output (the book and its pages, the person
 * page, the poster and a view's print, the Gift). The choice is remembered the
 * same way for each of them (one key a tree) and never stands over a stricter
 * mode of Settings set after it (rememberedOutputPrivacy, the rule of spec 151
 * N11). The other outputs (HTML, Share, GEDCOM, CSV, Table, the house page,
 * the statistics, the tree check) start from Settings each time.
 */

import { SettingsManager } from './settings.js';
import { TreeManager } from './tree-manager.js';
import { loadBookMemory, type StorageLike } from './book-memory.js';
import { isPrivacyMode, type PrivacyMode } from './privacy.js';
import { outputPrivacyEntry, rememberedOutputPrivacy, type OutputKind, type OutputPrivacyMemory } from './output-privacy.js';

/** The outputs whose dialog remembers its mode for the tree; the book and its pages share one, the poster and the print. */
type MemoryGroup = 'book' | 'personPage' | 'poster' | 'gift';

const GROUP: Partial<Record<OutputKind, MemoryGroup>> = {
    book: 'book', familyPages: 'book', personPage: 'personPage', poster: 'poster', print: 'poster', gift: 'gift',
};

export function outputPrivacyKey(treeId: string): string {
    return `strom.outputPrivacy.${treeId}`;
}

function defaultStorage(): StorageLike | null {
    try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

function readAll(store: StorageLike | null, treeId: string): Record<string, OutputPrivacyMemory> {
    if (!store) return {};
    try {
        const raw = JSON.parse(store.getItem(outputPrivacyKey(treeId)) ?? 'null') as unknown;
        return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, OutputPrivacyMemory> : {};
    } catch { return {}; }
}

/** The entry of `kind`'s dialog for the tree (null: none written since 3.36, an older memory may still say one). */
export function loadOutputPrivacyMemory(kind: OutputKind, treeId: string | null | undefined, store: StorageLike | null = defaultStorage()): OutputPrivacyMemory | null {
    const group = GROUP[kind];
    if (!group || !treeId) return null;
    const entry = readAll(store, treeId)[group];
    if (!entry || typeof entry !== 'object') return null;
    return {
        ...(isPrivacyMode(entry.mode) ? { mode: entry.mode } : {}),
        ...(isPrivacyMode(entry.settings) ? { settings: entry.settings } : {}),
    };
}

/**
 * Remember the mode an output of `kind` went out with: the mode only when it
 * is not Settings' own (else the output follows Settings later). Storage
 * errors are swallowed (not kept).
 */
export function rememberOutputPrivacy(kind: OutputKind, treeId: string | null | undefined, mode: PrivacyMode, store: StorageLike | null = defaultStorage()): void {
    const group = GROUP[kind];
    if (!group || !treeId || !store) return;
    try {
        const all = readAll(store, treeId);
        all[group] = outputPrivacyEntry(mode, SettingsManager.getOutputPrivacy());
        store.setItem(outputPrivacyKey(treeId), JSON.stringify(all));
    } catch { /* not kept */ }
}

/** A memory older than this one (3.35, 3.36 betas): the book's and the person page's own. */
function olderMemory(kind: OutputKind, treeId: string, store: StorageLike | null): OutputPrivacyMemory | null {
    switch (GROUP[kind]) {
        case 'book': {
            const privacy = loadBookMemory(store, treeId)?.privacy;
            return privacy ? { mode: privacy } : null;
        }
        case 'personPage': {
            const m = TreeManager.getPersonPageExport(treeId as never);
            return m?.privacy ? { mode: m.privacy, ...(m.privacyChosen ? { chosen: true } : {}) } : null;
        }
        default: return null;
    }
}

/**
 * The mode the dialog of an output of `kind` starts with and where it comes
 * from: the tree's choice ('tree') or Settings ('settings').
 */
export function defaultOutputPrivacy(
    kind: OutputKind, treeId?: string | null, store: StorageLike | null = defaultStorage(),
): { mode: PrivacyMode; origin: 'tree' | 'settings' } {
    const settings = SettingsManager.getOutputPrivacy();
    if (!treeId || !GROUP[kind]) return { mode: settings, origin: 'settings' };
    const memory = loadOutputPrivacyMemory(kind, treeId, store) ?? olderMemory(kind, treeId, store);
    const mode = rememberedOutputPrivacy(memory, settings);
    return mode ? { mode, origin: 'tree' } : { mode: settings, origin: 'settings' };
}
