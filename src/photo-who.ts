/**
 * Who is in the photos (spec 199 §7), without the screen: the heads to name
 * (whoQueue), a photo's frames after what was decided about them (whoApply),
 * and what this browser keeps per tree — the heads skipped, and the names the
 * agent proposed for frames confirmed without a name.
 *
 * A confirmed frame carries no proposed name (neither here nor in the
 * research), so whoever confirms a frame without its name hands the name over
 * by `rememberWhoMaybe`. It is only ever offered, never filled in.
 */

import type { PersonId, PhotoRegion } from './types.js';
import { regionWithWho } from './photo-region-pick.js';

/** By the tree's id; it goes with the tree (TreeManager.deleteTree). */
const KEY = 'strom-photo-who:';
/** Kept per tree at most (the oldest go first). */
export const WHO_KEEP_MAX = 5000;

export interface WhoPhoto<T> {
    item: T;
    /** The file's id here: the research's I…, else the tree's record. */
    id: string;
    regions: readonly PhotoRegion[];
}

export interface WhoHead<T> {
    item: T;
    fileId: string;
    region: PhotoRegion;
    /** Its place among the photo's heads and the photos, from 1. */
    head: number;
    heads: number;
    photo: number;
    photos: number;
}

/** What was decided about a head: a person, not a person (the frame goes), or skipped. */
export type WhoDecision = { personId: PersonId } | 'none' | 'skip';

export function whoKey(fileId: string, regionId: string): string {
    return `${fileId}/${regionId}`;
}

/** A head without a name: a person's confirmed frame naming nobody, not even someone outside the tree, and still fitting its photo. */
export function whoUnnamed(r: PhotoRegion): boolean {
    return r.kind === 'person' && r.state === 'confirmed' && !r.personId && !r.ref && !r.stale;
}

/**
 * The heads to name: photos with the fewest of them first (a large group
 * last), in a photo from the left. Skipped ones are left out while any other
 * is left; with only skipped ones left, they come again.
 */
export function whoQueue<T>(photos: readonly WhoPhoto<T>[], skipped: ReadonlySet<string>): WhoHead<T>[] {
    const build = (take: (key: string) => boolean): WhoHead<T>[] => {
        const seen = new Set<string>();
        const groups = photos.flatMap(p => {
            if (seen.has(p.id)) return [];
            seen.add(p.id);
            const heads = p.regions.filter(r => whoUnnamed(r) && take(whoKey(p.id, r.id))).sort((a, b) => a.x - b.x || a.y - b.y);
            return heads.length ? [{ p, heads }] : [];
        }).sort((a, b) => a.heads.length - b.heads.length);
        return groups.flatMap(({ p, heads }, i) => heads.map((region, j) => ({
            item: p.item, fileId: p.id, region, head: j + 1, heads: heads.length, photo: i + 1, photos: groups.length,
        })));
    };
    const fresh = build(key => !skipped.has(key));
    return fresh.length ? fresh : build(() => true);
}

/** The photo's frames with the decisions (by the frame's id) applied to them; skipped heads stay as they are. */
export function whoApply(regions: readonly PhotoRegion[], decided: ReadonlyMap<string, WhoDecision>): PhotoRegion[] {
    return regions.flatMap(r => {
        const d = decided.get(r.id);
        if (!d || d === 'skip') return [r];
        return d === 'none' ? [] : [regionWithWho(r, { personId: d.personId })];
    });
}

/** A typed name for a new person: the last word is the surname; one word alone is the given name. */
export function whoNewName(text: string): { firstName: string; lastName: string } {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length < 2) return { firstName: words[0] ?? '', lastName: '' };
    return { firstName: words.slice(0, -1).join(' '), lastName: words[words.length - 1] };
}

// ==================== KEPT IN THIS BROWSER, PER TREE ====================

export interface WhoMaybe { person: PersonId; why?: string }

interface WhoKept { skipped: string[]; maybe: Record<string, WhoMaybe> }

function read(treeId: string): WhoKept {
    try {
        const raw: unknown = JSON.parse(localStorage.getItem(KEY + treeId) ?? 'null');
        const v = (raw && typeof raw === 'object' ? raw : {}) as { skipped?: unknown; maybe?: unknown };
        const maybe: Record<string, WhoMaybe> = {};
        for (const [key, x] of Object.entries(v.maybe && typeof v.maybe === 'object' ? v.maybe : {})) {
            const m = x as { person?: unknown; why?: unknown } | null;
            if (typeof m?.person === 'string') maybe[key] = { person: m.person as PersonId, ...(typeof m.why === 'string' ? { why: m.why } : {}) };
        }
        return { skipped: Array.isArray(v.skipped) ? v.skipped.filter((x): x is string => typeof x === 'string') : [], maybe };
    } catch {
        return { skipped: [], maybe: {} };
    }
}

function write(treeId: string, v: WhoKept): void {
    try {
        const maybe = Object.entries(v.maybe).slice(-WHO_KEEP_MAX);
        if (!v.skipped.length && !maybe.length) localStorage.removeItem(KEY + treeId);
        else localStorage.setItem(KEY + treeId, JSON.stringify({ skipped: v.skipped.slice(-WHO_KEEP_MAX), maybe: Object.fromEntries(maybe) }));
    } catch { /* no storage: this opening only */ }
}

export function whoSkipped(treeId: string): Set<string> {
    return new Set(read(treeId).skipped);
}

/** Heads skipped (`on`) or taken back. */
export function markWhoSkipped(treeId: string, keys: readonly string[], on: boolean): void {
    if (!keys.length) return;
    const v = read(treeId);
    const these = new Set(keys);
    v.skipped = [...v.skipped.filter(k => !these.has(k)), ...(on ? these : [])];
    write(treeId, v);
}

/** The name the agent proposed for a frame confirmed without it. */
export function whoMaybe(treeId: string, fileId: string, regionId: string): WhoMaybe | null {
    return read(treeId).maybe[whoKey(fileId, regionId)] ?? null;
}

/** Keeps the names proposed for frames now confirmed without a name (§5: never confirmed by themselves). */
export function rememberWhoMaybe(treeId: string, fileId: string, list: readonly { region: string; person: PersonId; why?: string }[]): void {
    if (!list.length) return;
    const v = read(treeId);
    for (const x of list) {
        const key = whoKey(fileId, x.region);
        delete v.maybe[key];
        v.maybe[key] = { person: x.person, ...(x.why ? { why: x.why } : {}) };
    }
    write(treeId, v);
}
