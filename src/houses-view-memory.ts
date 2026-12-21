/**
 * The Houses window's view "Show" remembered per tree on this device (spec 145 T31 §1.4, Milan's decision 4):
 * `localStorage` key `strom.housesView.{treeId}`, the value `ancestors`, `home`, `all` or `line:<id>`. Never in the tree's
 * data, its JSON, GEDCOM or outputs.
 *
 * "Ancestors' houses" by default; a remembered line no longer offered (ended, gone, or a tree without the research)
 * starts on "Ancestors' houses" too, as does the home person's view while the home person is the chosen one (1221; the
 * value stays remembered).
 *
 * Pure apart from the storage handed in (tests pass a fake one); storage errors are swallowed.
 */

import type { HousesView } from './houses-view.js';

export type HousesViewStorage = Pick<Storage, 'getItem' | 'setItem'>;

export const HOUSES_VIEW_DEFAULT: HousesView = { kind: 'ancestors' };

export function housesViewMemoryKey(treeId: string): string {
    return `strom.housesView.${treeId}`;
}

/** The view as stored: `ancestors`, `home`, `all`, `line:<id>`. */
export function encodeHousesView(view: HousesView): string {
    return view.kind === 'line' ? `line:${view.lineId}` : view.kind;
}

/** A stored value as a view, or null (nothing, or not a view). */
export function parseHousesView(raw: string | null | undefined): HousesView | null {
    if (raw === 'ancestors') return { kind: 'ancestors' };
    if (raw === 'home') return { kind: 'home' };
    if (raw === 'all') return { kind: 'all' };
    if (typeof raw === 'string' && raw.startsWith('line:') && raw.length > 5) return { kind: 'line', lineId: raw.slice(5) };
    return null;
}

/**
 * This tree's view; `offeredLines`: the ids of the lines the window offers now (none without the research);
 * `offeredHome`: the home person's view is offered (another person is chosen). The default, a value not understood and a line not offered: "Ancestors' houses".
 */
export function loadHousesView(storage: HousesViewStorage | null | undefined, treeId: string | null | undefined,
    offeredLines: readonly string[] = [], offeredHome = false): HousesView {
    if (!storage || !treeId) return HOUSES_VIEW_DEFAULT;
    let view: HousesView | null = null;
    try { view = parseHousesView(storage.getItem(housesViewMemoryKey(treeId))); } catch { return HOUSES_VIEW_DEFAULT; }
    if (!view) return HOUSES_VIEW_DEFAULT;
    if (view.kind === 'line' && !offeredLines.includes(view.lineId)) return HOUSES_VIEW_DEFAULT;
    if (view.kind === 'home' && !offeredHome) return HOUSES_VIEW_DEFAULT;
    return view;
}

/** Remember the view for this tree (errors swallowed: not kept). */
export function saveHousesView(storage: HousesViewStorage | null | undefined, treeId: string | null | undefined, view: HousesView): void {
    if (!storage || !treeId) return;
    try { storage.setItem(housesViewMemoryKey(treeId), encodeHousesView(view)); } catch { /* not kept */ }
}
