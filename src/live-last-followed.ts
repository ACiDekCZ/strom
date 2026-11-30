/**
 * When each tree was last followed on this device (spec 142 §19): the
 * diary's "Since last followed" starts there. Noted when following stops
 * and when the overview closes while following; kept in this browser only
 * (`strom-live-last-followed` = `{ [treeId]: ISO }`), at most 200 trees,
 * the oldest dropped first. Nothing is synchronised: following on another
 * device does not count.
 */

export const LAST_FOLLOWED_KEY = 'strom-live-last-followed';
/** Most trees kept. */
export const LAST_FOLLOWED_MAX = 200;

const isTime = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v));

/** The kept notes, checked (a damaged record: nothing). */
function readAll(): Record<string, string> {
    let raw: string | null = null;
    try {
        raw = localStorage.getItem(LAST_FOLLOWED_KEY);
    } catch {
        return {};
    }
    if (!raw) return {};
    let v: unknown;
    try {
        v = JSON.parse(raw);
    } catch {
        return {};
    }
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Record<string, string> = {};
    for (const [k, t] of Object.entries(v as Record<string, unknown>)) {
        if (k && k.length <= 200 && isTime(t)) out[k] = t;
    }
    return out;
}

/** When the tree was last followed here (ISO), or null: never on this device. */
export function lastFollowed(treeId: string): string | null {
    if (!treeId) return null;
    return readAll()[treeId] ?? null;
}

/** Note that following the tree ends now (or at `at`): the newest 200 trees are kept. */
export function noteLastFollowed(treeId: string, at: string = new Date().toISOString()): void {
    if (!treeId || !isTime(at)) return;
    const all = readAll();
    delete all[treeId];
    all[treeId] = at;
    const kept = Object.entries(all)
        .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))
        .slice(0, LAST_FOLLOWED_MAX);
    try {
        localStorage.setItem(LAST_FOLLOWED_KEY, JSON.stringify(Object.fromEntries(kept)));
    } catch { /* not kept */ }
}
