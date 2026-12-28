/**
 * What the agent decided of the tasks to reconsider, all of it (B097, `task.review.decided`): read from the research a
 * page at a time (`GET review/decided`), searched and narrowed there. Nothing is read by a redraw alone: a list is
 * read when it is first shown, when more rows are asked for, and once when the research says it changed. An older
 * research has none of it; its latest hundred come with `GET /review` as before.
 *
 * One list is kept for the band without a search and one for the text searched last (each with its narrowing).
 */

import {
    REVIEW_DECIDED_DIDS, TASK_REVIEW_DECIDED_FEATURE, reviewRev, sanitizeReviewDecidedItem,
    type LiveReview, type ReviewDecidedDid, type ReviewDecidedItem,
} from './research-link.js';
import { researchBridgeWrite, type BridgeWriteDone, type DirectionWriteRefused } from './research-directions-write.js';

/** Rows shown at first and added by each "Next 20 ›". */
export const DECIDED_STEP = 20;
/** Most decisions one page gives (the research's limit). */
export const DECIDED_PAGE_MAX = 100;
/** Most characters searched for (the research's limit). */
export const DECIDED_QUERY_MAX = 100;
/** The pause of typing before the research is asked. */
export const DECIDED_SEARCH_PAUSE_MS = 250;

/** What is asked of the list: what the agent did (none: anything) and the words searched ('' = none). */
export interface DecidedAsk {
    dids: readonly ReviewDecidedDid[];
    q: string;
}

export type DecidedCounts = Partial<Record<ReviewDecidedDid, number>>;

/** One page as `GET review/decided` answers it. */
export interface DecidedPage {
    /** The whole list's print (`/status.review.decided.listRev`). */
    rev: string;
    /** How many the agent decided at all, and how many the ask leaves. */
    all: number;
    total: number;
    from: number;
    /** Where the next page starts (null: the last one). */
    next: number | null;
    /** How many of each kind the words leave, whatever the narrowing. */
    counts: DecidedCounts;
    items: ReviewDecidedItem[];
}

export type DecidedPageResult = (BridgeWriteDone & DecidedPage) | DirectionWriteRefused;
/** Reads one page: from the bridge, or asked of the main window. */
export type DecidedReader = (ask: DecidedAsk, from: number, count: number) => Promise<DecidedPageResult>;

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
const asCount = (v: unknown): number | null =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000_000 ? v : null;

/** The words as the research takes them: its words are split at spaces, the field's at commas and semicolons too. */
export function decidedQuery(text: string): string {
    return [...text.replace(/[\s,;]+/g, ' ').trim()].slice(0, DECIDED_QUERY_MAX).join('').trim();
}

/** The kinds asked, known ones each once in their order. */
export function decidedDids(v: unknown): ReviewDecidedDid[] {
    return Array.isArray(v) ? REVIEW_DECIDED_DIDS.filter(d => v.includes(d)) : [];
}

/** A page's answer, checked; null when it is not one. */
export function sanitizeDecidedPage(v: unknown): DecidedPage | null {
    const r = asRecord(v);
    const rev = reviewRev(r?.rev);
    const all = asCount(r?.all);
    const total = asCount(r?.total);
    const from = asCount(r?.from);
    if (!r || !rev || all === null || total === null || from === null || !Array.isArray(r.items)) return null;
    const next = asCount(r.next);
    const said = asRecord(asRecord(r.counts)?.did) ?? {};
    const counts: DecidedCounts = {};
    for (const d of REVIEW_DECIDED_DIDS) {
        const n = asCount(said[d]);
        if (n) counts[d] = n;
    }
    return {
        rev, all, total, from, next: next !== null && next > from ? next : null, counts,
        items: r.items.slice(0, DECIDED_PAGE_MAX).map(sanitizeReviewDecidedItem).filter((x): x is ReviewDecidedItem => !!x),
    };
}

/** One page from the bridge. Never throws. */
export function fetchDecidedPage(base: string, ask: DecidedAsk, from: number, count: number): Promise<DecidedPageResult> {
    const q = new URLSearchParams();
    if (from > 0) q.set('from', String(from));
    q.set('count', String(Math.max(1, Math.min(DECIDED_PAGE_MAX, count))));
    if (ask.dids.length) q.set('did', ask.dids.join(','));
    const words = decidedQuery(ask.q);
    if (words) q.set('q', words);
    return researchBridgeWrite(base, 'GET', `review/decided?${q.toString()}`, undefined, sanitizeDecidedPage);
}

/** A page as the main window answered it, checked (anything else: no answer). */
export function readDecidedPage(v: unknown): DecidedPageResult {
    const r = asRecord(v);
    // The main window's page holds the counts by kind themselves, the bridge's under `did`.
    const page = r?.ok === true ? sanitizeDecidedPage({ ...r, counts: { did: r.counts } }) : null;
    if (page) return { ok: true, head: '', ...page };
    return { ok: false, code: r?.code === 'busy' ? 'busy' : 'network', status: 0, errorCode: '', retryAfter: null, reason: '' };
}

/** What a session needs to say whether its decisions are read by pages. */
interface DecidedSession {
    researchId: string;
    features?: readonly string[] | null;
    review?: LiveReview;
}

/** The research gives all of it by pages. */
export function decidedPaged(s: DecidedSession | null | undefined): boolean {
    return !!s?.features?.includes(TASK_REVIEW_DECIDED_FEATURE) && s.review?.decided?.total !== undefined;
}

/** What a list was read for: the list's print and that of the Undos of the latest ones. */
const stampOf = (s: DecidedSession): string => `${s.review?.decided?.listRev ?? ''}|${s.review?.decided?.rev ?? ''}`;

/** A list as read so far. */
export interface DecidedList {
    readonly key: string;
    readonly ask: DecidedAsk;
    /** The rows read (null: none yet) and what the last page said. */
    items: ReviewDecidedItem[] | null;
    rev: string;
    all: number;
    total: number;
    next: number | null;
    counts: DecidedCounts;
    /** How many rows are to be shown. */
    want: number;
    loading: boolean;
    error: 'busy' | 'failed' | null;
    /** The research's prints when it was asked last: other ones read it anew. */
    stamp: string;
    /** The read under way (a newer one makes its answer stale). */
    seq: number;
    timer: ReturnType<typeof setTimeout> | null;
}

/** The two lists kept: without a search and of the text searched last. */
const kept = new Map<'plain' | 'search', DecidedList>();
let seqs = 0;

/** Forget everything read (the overview closed, a test). */
export function resetDecidedLists(): void {
    for (const l of kept.values()) drop(l);
    kept.clear();
}

function drop(l: DecidedList): void {
    if (l.timer) clearTimeout(l.timer);
    l.timer = null;
    l.seq = ++seqs;
}

const keyOf = (rid: string, ask: DecidedAsk): string => JSON.stringify([rid, [...ask.dids], ask.q]);

/** A decision's own key: a task may have been decided more than once. */
export const decidedKey = (item: ReviewDecidedItem): string => `${item.task}@${item.at}`;

/**
 * The list to show, read when it has to be: not read yet, fewer rows than wanted, or the research says it changed.
 * What is shown stays until the new rows come. A refused read waits for `retryDecidedList` or the next change.
 */
export function decidedList(s: DecidedSession, ask: DecidedAsk, read: DecidedReader, changed: () => void): DecidedList {
    const slot = ask.q ? 'search' : 'plain';
    const key = keyOf(s.researchId, ask);
    let l = kept.get(slot);
    if (!l || l.key !== key) {
        if (l) drop(l);
        l = { key, ask: { dids: [...ask.dids], q: ask.q }, items: null, rev: '', all: 0, total: 0, next: null, counts: {}, want: DECIDED_STEP,
            loading: false, error: null, stamp: '', seq: 0, timer: null };
        kept.set(slot, l);
    }
    const stamp = stampOf(s);
    if (l.stamp !== stamp) start(l, stamp, true, read, changed);
    else if (!l.loading && !l.error && l.items && l.next !== null && l.items.length < l.want) start(l, stamp, false, read, changed);
    return l;
}

/** "Next 20 ›": so many more rows; those not read yet are read by the next drawing. */
export function moreDecided(l: DecidedList): void {
    l.want = Math.min(l.want, l.items?.length ?? l.want) + DECIDED_STEP;
}

/** "Try again" of a refused read. */
export function retryDecidedList(l: DecidedList): void {
    l.error = null;
    l.stamp = '';
}

/** A read: the next rows, or (`anew`) all wanted from the first one. A text typed waits for a pause. */
function start(l: DecidedList, stamp: string, anew: boolean, read: DecidedReader, changed: () => void): void {
    drop(l);
    const seq = l.seq;
    const wait = l.ask.q && !l.items && !l.stamp ? DECIDED_SEARCH_PAUSE_MS : 0;
    l.stamp = stamp;
    l.loading = true;
    l.error = null;
    const go = (): void => {
        l.timer = null;
        void readRows(l, anew, read, () => l.seq === seq).then((r) => {
            if (l.seq !== seq) return;
            l.loading = false;
            if (r === 'busy' || r === 'failed') l.error = r;
            changed();
        });
    };
    if (wait) l.timer = setTimeout(go, wait);
    else go();
}

/** Pages until the rows wanted are there; the list takes them in at once. The list changed between two pages: from the first row again. */
async function readRows(l: DecidedList, anew: boolean, read: DecidedReader, live: () => boolean): Promise<'ok' | 'busy' | 'failed'> {
    let rows: ReviewDecidedItem[] = anew ? [] : [...l.items ?? []];
    let from = anew ? 0 : l.next ?? 0;
    let rev = anew ? '' : l.rev;
    let restarts = 0;
    for (;;) {
        const count = Math.max(DECIDED_STEP, Math.min(DECIDED_PAGE_MAX, l.want - rows.length));
        let page: DecidedPageResult;
        try {
            page = await read(l.ask, from, count);
        } catch {
            return 'failed';
        }
        if (!live()) return 'ok';
        if (!page.ok) return page.code === 'busy' ? 'busy' : 'failed';
        if (rev && page.rev !== rev && from > 0 && restarts < 2) {
            restarts++;
            rows = [];
            from = 0;
            rev = '';
            continue;
        }
        rev = page.rev;
        const had = new Set(rows.map(decidedKey));
        rows.push(...page.items.filter(x => !had.has(decidedKey(x))));
        if (page.next !== null && rows.length < l.want) {
            from = page.next;
            continue;
        }
        Object.assign(l, { items: rows, rev, all: page.all, total: page.total, next: page.next, counts: page.counts });
        return 'ok';
    }
}

/** A decision taken back here: out of the lists at once, before the research says so. */
export function dropDecidedRow(item: ReviewDecidedItem): void {
    const key = decidedKey(item);
    for (const l of kept.values()) {
        if (!l.items?.some(x => decidedKey(x) === key)) continue;
        l.items = l.items.filter(x => decidedKey(x) !== key);
        l.all = Math.max(0, l.all - 1);
        l.total = Math.max(0, l.total - 1);
        // The rows after it moved up by one.
        if (l.next !== null) l.next = Math.max(0, l.next - 1);
        l.counts = { ...l.counts, [item.did]: Math.max(0, (l.counts[item.did] ?? 0) - 1) };
    }
}

/** A decision too late to take back: its row stays, without Undo. */
export function lateDecidedRow(item: ReviewDecidedItem): void {
    const key = decidedKey(item);
    for (const l of kept.values()) {
        l.items = l.items?.map((x) => {
            if (decidedKey(x) !== key) return x;
            const { undo: _late, ...rest } = x;
            return rest;
        }) ?? null;
    }
}
