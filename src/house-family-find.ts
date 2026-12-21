/**
 * "Find family outside the tree" of one house (spec 145 T34 §4): the rows its search can take, and its answer
 * "nothing new" remembered per tree on this device.
 *
 * The research's search goes through the house's stored holders and residents without a person and without a
 * hypothesis yet (a row with any hypothesis, rejected too, never gets another), and never through a row of the last
 * ~100 years (the protection of the living, as the outputs judge it: house-privacy.ts). The research keeps no
 * "searched" of its own: an answer with no hypothesis is remembered here (`localStorage` key
 * `strom.houseFamilyNothing.{treeId}`, a map house id → `{at, rows}`), never in the tree's data, JSON, GEDCOM or
 * outputs; the house's ⋯ offers the search again once it has more such rows than then.
 *
 * Pure apart from the storage handed in (tests pass a fake one); storage errors are swallowed.
 */

import type { StromData } from './types.js';
import type { HouseResearch } from './house-bridge.js';
import { houseRowPerson } from './house-privacy.js';
import { recentFrom } from './privacy.js';
import { yearOf } from './dates.js';

/** The rows (h…/r…) of a house the search of its family can take: off the tree, no hypothesis, older than ~100 years. */
export function houseFamilyFindRows(data: StromData, houseId: string, research: HouseResearch, now: Date): string[] {
    const from = recentFrom(now.getFullYear());
    // A row without the research's person is the tree's only by its link ("Add to the tree…"): no ref to look up.
    const noRef = { personOfRef: () => null };
    return [...research.holders, ...research.residents]
        .filter(item => !item.person && !item.family && !houseRowPerson(data, houseId, noRef, item)
            && ![item.from, item.to].some(d => { const y = yearOf(d); return y !== null && y >= from; }))
        .map(item => item.id);
}

/** A search of a house's family that found nothing new: its day (YYYY-MM-DD) and how many rows it could take then. */
export interface HouseFamilyNothing {
    at: string;
    rows: number;
}

export type HouseFamilyStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** The most houses remembered per tree (the oldest days go first). */
const MAX_HOUSES = 500;

export function houseFamilyNothingKey(treeId: string): string {
    return `strom.houseFamilyNothing.${treeId}`;
}

function readAll(storage: HouseFamilyStorage, treeId: string): Record<string, HouseFamilyNothing> {
    let raw: unknown;
    try { raw = JSON.parse(storage.getItem(houseFamilyNothingKey(treeId)) ?? '{}'); } catch { return {}; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, HouseFamilyNothing> = {};
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
        const r = v as Partial<HouseFamilyNothing> | null;
        if (r && typeof r.at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.at) && typeof r.rows === 'number' && Number.isInteger(r.rows) && r.rows >= 0) {
            out[id] = { at: r.at, rows: r.rows };
        }
    }
    return out;
}

/** The house's "nothing new" in this tree, or null. */
export function loadHouseFamilyNothing(storage: HouseFamilyStorage | null | undefined, treeId: string | null | undefined,
    houseId: string): HouseFamilyNothing | null {
    if (!storage || !treeId) return null;
    return readAll(storage, treeId)[houseId] ?? null;
}

/** Remember the house's "nothing new" (null: forget it, something was found). */
export function saveHouseFamilyNothing(storage: HouseFamilyStorage | null | undefined, treeId: string | null | undefined,
    houseId: string, rec: HouseFamilyNothing | null): void {
    if (!storage || !treeId) return;
    const all = readAll(storage, treeId);
    if (rec) all[houseId] = rec;
    else if (!(houseId in all)) return;
    else delete all[houseId];
    const kept = Object.entries(all).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, MAX_HOUSES);
    try { storage.setItem(houseFamilyNothingKey(treeId), JSON.stringify(Object.fromEntries(kept))); } catch { /* not kept */ }
}

/** Whether a "nothing new" still holds: the house has no more rows to search than then (`rows` unknown: it holds). */
export function houseFamilyNothingHolds(rec: HouseFamilyNothing | null, rows: number | null): boolean {
    return !!rec && (rows === null || rows <= rec.rows);
}

/** Today's day as the memory keeps it (local time). */
export function houseFamilyDay(now: Date): string {
    const p = (n: number): string => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
