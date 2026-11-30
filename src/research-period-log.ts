/**
 * The research's changes of a period (spec 142 D4, feature `log.since`, Strom
 * Research 1.39): `GET <token>/log?since=ISO&until=ISO` gives the commits of
 * that period alone, newest first, at most 500 of them; `cut` says the period
 * holds more, older ones. The next page is asked with `until` = the `at` of
 * the oldest commit got (both ends belong to the period, so that commit comes
 * again at the edge and is dropped by its `head`). At most LOG_PERIOD_PAGES
 * pages (3000 commits, as many changes as the panel keeps).
 *
 * The app's own /log (the last 500 commits) holds the days it reaches; a day
 * older than that is read here, once per period while the overview is open
 * (another bridge or closing the overview forgets it), again after the
 * research's head moved. Without the feature nothing is read here and the
 * Diary's Changes stay what /log gave, as before.
 */

import { BRIDGE_ANSWER_MS } from './bridge-ask.js';
import { sanitizeLiveLog, withAppVersion, type LiveLogEntry } from './research-link.js';

/** Most pages of one period (6 × 500 commits = MAX_CHANGES of the panel). */
export const LOG_PERIOD_PAGES = 6;

/** One page of a period, or the period as read; `cut`: older commits of the period are left out. */
export type LogPage = { ok: true; entries: LiveLogEntry[]; cut: boolean } | { ok: false; code: 'since' | 'failed' | 'aborted' };

/** The moments of the days from–to on this device (the Diary's day of a change is this device's date of it), as ISO times. */
export function periodSpan(from: string, to: string): { since: string; until: string } | null {
    const a = new Date(`${from}T00:00:00`).getTime();
    const b = new Date(`${to}T23:59:59.999`).getTime();
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
    return { since: new Date(a).toISOString(), until: new Date(b).toISOString() };
}

/** The bridge's answer of one page (or the main window's to the overview's own window), checked; anything else fails. */
export function readLogPage(v: unknown): LogPage {
    const r = v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
    if (r && r.ok === false) return { ok: false, code: r.code === 'since' || r.code === 'aborted' ? r.code : 'failed' };
    const entries = sanitizeLiveLog(v);
    return entries ? { ok: true, entries, cut: r?.cut === true } : { ok: false, code: 'failed' };
}

/** One page of a period from the bridge's `/log` address. Never throws; 400 `log.since` is `since`. */
export async function fetchLogPage(logUrl: string, since: string, until: string, signal?: AbortSignal): Promise<LogPage> {
    if (typeof fetch !== 'function' || !logUrl) return { ok: false, code: 'failed' };
    if (signal?.aborted) return { ok: false, code: 'aborted' };
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const timer = ctl ? setTimeout(() => { timedOut = true; ctl.abort(); }, BRIDGE_ANSWER_MS) : null;
    const onAbort = (): void => ctl?.abort();
    signal?.addEventListener('abort', onAbort);
    try {
        const url = `${logUrl}${logUrl.includes('?') ? '&' : '?'}${new URLSearchParams({ since, until }).toString()}`;
        const res = await fetch(withAppVersion(url), { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', signal: ctl?.signal });
        if (res.status === 400) {
            const body = await res.json().catch(() => null) as { code?: unknown } | null;
            return { ok: false, code: body?.code === 'log.since' ? 'since' : 'failed' };
        }
        if (res.status < 200 || res.status >= 300) return { ok: false, code: 'failed' };
        return readLogPage(await res.json());
    } catch {
        return { ok: false, code: signal?.aborted && !timedOut ? 'aborted' : 'failed' };
    } finally {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
    }
}

/**
 * A period read page by page (`page`: one read since–until): each next page until the oldest commit got, the
 * commit repeated at its edge dropped by `head`; at most `pages` pages. A first page failing fails the period;
 * a later one keeps what came, said as cut.
 */
export async function readLogPeriod(page: (since: string, until: string) => Promise<LogPage>, since: string, until: string,
    pages: number = LOG_PERIOD_PAGES): Promise<LogPage> {
    const entries: LiveLogEntry[] = [];
    const heads = new Set<string>();
    let to = until;
    let cut = false;
    for (let i = 0; i < pages; i++) {
        const got = await page(since, to);
        if (!got.ok) return i === 0 || got.code === 'aborted' ? got : { ok: true, entries, cut: true };
        const fresh = got.entries.filter(e => !e.head || !heads.has(e.head));
        for (const e of fresh) {
            if (e.head) heads.add(e.head);
            entries.push(e);
        }
        cut = got.cut;
        const oldest = got.entries[got.entries.length - 1];
        // Nothing older came (or nothing new): the period is read as far as it goes.
        if (!got.cut || !oldest || fresh.length === 0) break;
        to = oldest.at;
    }
    return { ok: true, entries, cut };
}

// ==================== THE PERIODS READ (while the overview is open) ====================

/** The overview's own window: each page asked of the main window (`log-read`), which asks its bridge. */
export interface LogPeriodRemote {
    page(since: string, until: string): Promise<LogPage>;
}

interface Held {
    /** The research's head when it was asked (another head: asked again, the old entries shown meanwhile). */
    sig: string;
    /** null: being read. */
    got: LogPage | null;
    old?: LiveLogEntry[];
}

/** Most periods kept (the oldest asked goes first). */
const HELD_MAX = 8;
const held = new Map<string, Held>();
let heldUrl = '';
let generation = 0;
let remote: LogPeriodRemote | null = null;
let listener: (() => void) | null = null;
let running: AbortController[] = [];

export function setLogPeriodRemote(r: LogPeriodRemote | null): void {
    resetLogPeriods();
    remote = r;
}

/** Called after a period came (or failed): the overview draws again. */
export function onLogPeriodChange(fn: (() => void) | null): void {
    listener = fn;
}

/** Forget every period read and stop the reads under way. */
export function resetLogPeriods(): void {
    generation++;
    for (const c of running) c.abort();
    running = [];
    held.clear();
    heldUrl = '';
}

/**
 * The commits of the days from–to (this device's dates), read once and kept: undefined while being read the
 * first time, when it failed or the research refused the period (the caller shows what it has), else the
 * entries (the previous ones while the same period is read again after `sig` changed).
 */
export function logPeriod(logUrl: string, from: string, to: string, sig: string): LiveLogEntry[] | undefined {
    if (!logUrl && !remote) return undefined;
    if (logUrl !== heldUrl) {
        resetLogPeriods();
        heldUrl = logUrl;
    }
    const key = `${from}\n${to}`;
    const h = held.get(key);
    if (h && h.sig === sig) return h.got?.ok ? h.got.entries : h.got === null ? h.old : undefined;
    const span = periodSpan(from, to);
    if (!span) return undefined;
    const old = h?.got?.ok ? h.got.entries : h?.old;
    const now: Held = { sig, got: null, ...(old ? { old } : {}) };
    held.delete(key);
    held.set(key, now);
    while (held.size > HELD_MAX) held.delete(held.keys().next().value as string);
    const gen = generation;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    if (ctl) running.push(ctl);
    const page = remote
        ? (s: string, u: string) => (remote as LogPeriodRemote).page(s, u)
        : (s: string, u: string) => fetchLogPage(logUrl, s, u, ctl?.signal);
    void readLogPeriod(page, span.since, span.until).then(got => {
        running = running.filter(c => c !== ctl);
        if (gen !== generation || held.get(key) !== now) return;
        now.got = got;
        listener?.();
    });
    return old;
}
