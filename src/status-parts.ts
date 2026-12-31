/**
 * The light status of a research's bridge (research 1.26.0, feature
 * `status.parts`): `/status?…&parts=1` leaves its heavy parts out and says a
 * rev for each instead; a part is read on its own (`GET <token>/status/<part>`)
 * only when its rev differs from the one kept here. The status put together
 * has the shape of the full `/status`, so it is sanitized as ever. A bridge
 * without the feature is asked for the full status, as before.
 */

import { noteBridgeFeatures } from './research-tree-wait.js';

/** The feature of a bridge that answers the light status and its parts. */
export const STATUS_PARTS_FEATURE = 'status.parts';

/** The heavy parts and the fields of the full `/status` each one carries. */
export const STATUS_PARTS: Readonly<Record<string, readonly string[]>> = {
    waiting: ['waiting', 'waitingCounts'],
    queue: ['queue', 'queueMore', 'queueCounts'],
    offLine: ['offLine'],
    books: ['books'],
    researches: ['researches'],
    archives: ['archives'],
    handover: ['handover'],
};

/** Parts the status does without: one that cannot be read is left out, the rest of the status stays. */
const SPARE_PARTS: ReadonlySet<string> = new Set(['archives', 'handover']);

/** Read even while the research is not looked at: what waits for a person. */
const RESTING_READ: ReadonlySet<string> = new Set(['waiting']);

/** A rev is only compared (research: 16 hex); anything plain and short is taken. */
const REV = /^[\w.:-]{1,128}$/;

interface KeptPart { rev: string; fields: Record<string, unknown> }

/** Per bridge address (its token: a new one starts empty): the parts read and their revs. */
const kept = new Map<string, Map<string, KeptPart>>();
/** Bridge addresses whose last full or light status named `status.parts`. */
const capable = new Set<string>();

/** The bridge's address (`…/<token>`) of a `/status` URL. */
export function statusBase(statusUrl: string): string {
    return statusUrl.replace(/\/status(\?.*)?$/, '');
}

/** The URL to ask: with `parts=1` for a bridge known to answer it, else as given. */
export function statusAskUrl(statusUrl: string): string {
    if (!capable.has(statusBase(statusUrl))) return statusUrl;
    return `${statusUrl}${statusUrl.includes('?') ? '&' : '?'}parts=1`;
}

/** Forget what was kept of a bridge (another address, the tests). */
export function forgetStatusParts(base?: string): void {
    if (base === undefined) { kept.clear(); reading.clear(); capable.clear(); return; }
    kept.delete(base);
    capable.delete(base);
}

function record(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** What one part's answer carries: its rev and its fields (a part the research lacks: none). */
function partOf(name: string, value: unknown): KeptPart | null {
    const r = record(value);
    if (!r || r.part !== name || typeof r.rev !== 'string' || !REV.test(r.rev)) return null;
    const fields: Record<string, unknown> = {};
    for (const f of STATUS_PARTS[name]) if (f in r) fields[f] = r[f];
    return { rev: r.rev, fields };
}

/** Parts being read now (base, name, rev): two askers of one event share the reading. */
const reading = new Map<string, Promise<KeptPart>>();

/** A part at a rev: the copy kept here, else read by `readPart` (once for all who ask meanwhile) and kept. */
async function partAt(base: string, name: string, rev: string, readPart: (url: string) => Promise<unknown>): Promise<KeptPart> {
    const mine = kept.get(base) ?? new Map<string, KeptPart>();
    kept.set(base, mine);
    const held = mine.get(name);
    if (held?.rev === rev) return held;
    const key = `${base} ${name} ${rev}`;
    const others = reading.get(key);
    if (others) {
        try { return await others; } catch { /* its reader failed in its own way: read here */ }
    }
    const read = (async () => {
        const part = partOf(name, await readPart(`${base}/status/${name}`));
        if (!part) throw new Error(`status part ${name}: unreadable`);
        mine.set(name, part);
        return part;
    })();
    reading.set(key, read);
    try { return await read; } finally { if (reading.get(key) === read) reading.delete(key); }
}

/** The revs a light status says of its parts; null: a status without them (an older research, a full one). */
export function statusRevs(status: unknown): Record<string, string> | null {
    const parts = record(record(status)?.parts);
    if (!parts) return null;
    return Object.fromEntries(Object.entries(parts).filter((e): e is [string, string] => typeof e[1] === 'string' && REV.test(e[1])));
}

/** One part's fields by the revs of a light status, read only when its rev is not the one kept here. */
export async function statusPart(base: string, name: string, rev: string, readPart: (url: string) => Promise<unknown>): Promise<Record<string, unknown>> {
    return (await partAt(base, name, rev, readPart)).fields;
}

/**
 * The status as the full `/status` would say it, from what the bridge answered
 * at `statusUrl`: a full status as it is; a light one (`parts`) with each heavy
 * part taken from the copy kept here when its rev is the same, else read by
 * `readPart` (all at once). A part that cannot be read keeps its older copy;
 * with none kept, the error goes to the caller (the ask failed).
 * `resting`: a part changed meanwhile is left as it was kept here, unread (a
 * phone whose person looks elsewhere in the app, spec 160 K6.5), except those
 * of RESTING_READ; `onOlder` says that one was.
 */
export async function completeStatus(statusUrl: string, raw: unknown,
    readPart: (url: string) => Promise<unknown>, resting?: { onOlder: () => void }): Promise<unknown> {
    const r = record(raw);
    if (!r) return raw;
    const base = statusBase(statusUrl);
    const features = Array.isArray(r.features) ? r.features : null;
    if (features?.includes(STATUS_PARTS_FEATURE)) capable.add(base);
    else if (features) capable.delete(base);
    // What the bridge says of the tree it makes (K071): a load of its file waits while it still makes it.
    if (features) noteBridgeFeatures(base, features.filter((f): f is string => typeof f === 'string'));
    const parts = record(r.parts);
    if (!parts) return raw;
    const out: Record<string, unknown> = { ...r };
    delete out.parts;
    const mine = kept.get(base) ?? new Map<string, KeptPart>();
    kept.set(base, mine);
    await Promise.all(Object.keys(STATUS_PARTS).map(async (name) => {
        const rev = parts[name];
        if (typeof rev !== 'string' || !REV.test(rev)) return;
        let part = mine.get(name);
        if (part && part.rev !== rev && resting && !RESTING_READ.has(name)) resting.onOlder();
        else if (part?.rev !== rev) {
            try {
                part = await partAt(base, name, rev, readPart);
            } catch (err) {
                if (!part) {
                    if (SPARE_PARTS.has(name)) return;
                    throw err;
                }
            }
        }
        Object.assign(out, part.fields);
    }));
    return out;
}
