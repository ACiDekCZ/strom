import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    DECIDED_SEARCH_PAUSE_MS, decidedList, decidedPaged, decidedQuery, dropDecidedRow, fetchDecidedPage, lateDecidedRow, moreDecided, readDecidedPage,
    resetDecidedLists, retryDecidedList, sanitizeDecidedPage, type DecidedAsk, type DecidedPageResult, type DecidedReader,
} from '../research-decided-pages.js';
import { sanitizeLiveReview, type LiveReview, type ReviewDecidedDid, type ReviewDecidedItem } from '../research-link.js';
import { sanitizeReviewEvent } from '../research-link.js';
import { readOverviewAction } from '../windows/overview-window.js';

/** All the agent decided, read by pages (B097, `task.review.decided`). Invented data. */

const L1 = '00000000000000b1';
const L2 = '00000000000000b2';
const R1 = '00000000000000c1';
const DIDS: ReviewDecidedDid[] = ['kept', 'reworded', 'dropped', 'merged'];
const all = (n: number): ReviewDecidedItem[] => Array.from({ length: n }, (_, i) => ({
    task: `T${String(1000 - i).padStart(4, '0')}`, text: i === n - 1 ? 'Nejstarší křest' : `Úkol ${i}`,
    did: DIDS[i % 4]!, why: 'Důvod.', at: '2026-12-23T15:20:00Z', undo: `rv-mq3k2a-${String(i).padStart(4, '0')}`,
}));

const session = (listRev = L1, rev = R1, total = 330) => ({
    researchId: 'r1', features: ['task.review', 'task.review.agent', 'task.review.decided'],
    review: { rev: '00000000000000a1', count: 0, human: 0, proposed: 0, decided: { rev, count: 100, undoable: 3, total, listRev } } as LiveReview,
});

/** A research with these decisions: its answers, and what it was asked. */
function research(items: ReviewDecidedItem[], o: { rev?: string } = {}) {
    const asked: { ask: DecidedAsk; from: number; count: number }[] = [];
    const state = { items, rev: o.rev ?? L1, refuse: null as 'busy' | 'network' | null };
    const read: DecidedReader = async (ask, from, count): Promise<DecidedPageResult> => {
        asked.push({ ask, from, count });
        if (state.refuse) return { ok: false, code: state.refuse, status: 0, errorCode: '', retryAfter: null, reason: '' };
        const found = state.items.filter(x => x.text.toLowerCase().includes(ask.q.toLowerCase()));
        const rows = ask.dids.length ? found.filter(x => ask.dids.includes(x.did)) : found;
        const counts: Partial<Record<ReviewDecidedDid, number>> = {};
        for (const x of found) counts[x.did] = (counts[x.did] ?? 0) + 1;
        return {
            ok: true, head: '', rev: state.rev, all: state.items.length, total: rows.length, from,
            next: from + count < rows.length ? from + count : null, counts, items: rows.slice(from, from + count),
        };
    };
    return { asked, state, read };
}

const PLAIN: DecidedAsk = { dids: [], q: '' };
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers(); resetDecidedLists(); });
afterEach(() => { resetDecidedLists(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the list read by pages', () => {
    it('twenty at first, then twenty more to the oldest one; a redraw alone reads nothing', async () => {
        const r = research(all(330));
        const changed = vi.fn();
        const show = () => decidedList(session(), PLAIN, r.read, changed);
        expect(show()).toMatchObject({ items: null, loading: true });
        await settle();
        expect(changed).toHaveBeenCalledTimes(1);
        for (let i = 0; i < 5; i++) show();
        expect(r.asked).toEqual([{ ask: PLAIN, from: 0, count: 20 }]);
        expect(show()).toMatchObject({ total: 330, all: 330, next: 20, loading: false });
        for (let i = 0; i < 20; i++) {
            if (show().next === null) break;
            moreDecided(show());
            show();
            await settle();
        }
        const l = show();
        expect(l.items).toHaveLength(330);
        expect(l.items![329]!.text).toBe('Nejstarší křest');
        expect(r.asked).toHaveLength(17);
        expect(new Set(r.asked.map(a => a.from)).size).toBe(17);
    });

    it('the research changed its list: read anew once, as many as were shown; the old rows stay meanwhile', async () => {
        const r = research(all(330));
        const l = decidedList(session(), PLAIN, r.read, () => {});
        await settle();
        moreDecided(l);
        decidedList(session(), PLAIN, r.read, () => {});
        await settle();
        r.asked.length = 0;
        r.state.items = all(331);
        r.state.rev = L2;
        const again = decidedList(session(L2), PLAIN, r.read, () => {});
        expect(again.items).toHaveLength(40);
        await settle();
        decidedList(session(L2), PLAIN, r.read, () => {});
        expect(r.asked).toEqual([{ ask: PLAIN, from: 0, count: 40 }]);
        expect(again).toMatchObject({ total: 331, rev: L2 });
        // Only an Undo that stopped being possible: read anew too.
        decidedList(session(L2, L1), PLAIN, r.read, () => {});
        expect(r.asked).toHaveLength(2);
    });

    it('the list changed between two pages: from the first row again, none twice and none left out', async () => {
        const r = research(all(60));
        const l = decidedList(session(), PLAIN, r.read, () => {});
        await settle();
        r.state.items = [{ ...all(1)[0]!, task: 'T2000', text: 'Nový' }, ...all(60)];
        r.state.rev = L2;
        moreDecided(l);
        decidedList(session(), PLAIN, r.read, () => {});
        await settle();
        expect(l.items!.map(x => x.task).slice(0, 2)).toEqual(['T2000', 'T1000']);
        expect(new Set(l.items!.map(x => x.task)).size).toBe(40);
    });

    it('narrowed by what the agent did: the research narrows; the counts stay those of all kinds', async () => {
        const r = research(all(330));
        const l = decidedList(session(), { dids: ['dropped', 'merged'], q: '' }, r.read, () => {});
        await settle();
        expect(l.items!.every(x => x.did === 'dropped' || x.did === 'merged')).toBe(true);
        expect(l.total).toBe(164);
        expect(Object.values(l.counts).reduce((a, b) => a + b, 0)).toBe(330);
    });

    it('a search finds the oldest one, asked once after a pause of typing; an answer to an older text is dropped', async () => {
        const r = research(all(330));
        for (const q of ['n', 'ne', 'nejst']) decidedList(session(), { dids: [], q }, r.read, () => {});
        expect(r.asked).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(DECIDED_SEARCH_PAUSE_MS);
        expect(r.asked.map(a => a.ask.q)).toEqual(['nejst']);
        expect(decidedList(session(), { dids: [], q: 'nejst' }, r.read, () => {}).items!.map(x => x.text)).toEqual(['Nejstarší křest']);
    });

    it('a refusal is kept, not asked again by redraws; "Try again" and the next change ask', async () => {
        const r = research(all(30));
        r.state.refuse = 'busy';
        const show = (s = session()) => decidedList(s, PLAIN, r.read, () => {});
        show();
        await settle();
        expect(show()).toMatchObject({ error: 'busy', items: null });
        expect(r.asked).toHaveLength(1);
        r.state.refuse = null;
        retryDecidedList(show());
        show();
        await settle();
        expect(show()).toMatchObject({ error: null, total: 30 });
    });

    it('a decision taken back leaves the list at once and no row is skipped after it; too late: the row without Undo', async () => {
        const items = all(50);
        const r = research(items);
        const l = decidedList(session(), PLAIN, r.read, () => {});
        await settle();
        dropDecidedRow(items[3]!);
        expect(l).toMatchObject({ total: 49, next: 19 });
        expect(l.items).toHaveLength(19);
        lateDecidedRow(items[4]!);
        expect(l.items!.find(x => x.task === items[4]!.task)!.undo).toBeUndefined();
        expect(l.items!.find(x => x.task === items[5]!.task)!.undo).toBeDefined();
    });
});

describe('what the research says', () => {
    it('paged only with the feature and the count of all; an older research not', () => {
        expect(decidedPaged(session())).toBe(true);
        expect(decidedPaged({ ...session(), features: ['task.review', 'task.review.agent'] })).toBe(false);
        const s = session();
        delete s.review.decided!.total;
        expect(decidedPaged(s)).toBe(false);
        expect(decidedPaged(null)).toBe(false);
    });

    it('/status and the stream event: total and listRev kept, both or none', () => {
        const said = { rev: R1, count: 100, undoable: 3, total: 330, listRev: L1 };
        const raw = { rev: '00000000000000a1', count: 0, human: 0, proposed: 0, decides: 'agent', person: 0 };
        expect(sanitizeLiveReview({ ...raw, decided: said }, true)!.decided).toEqual(said);
        expect(sanitizeReviewEvent({ ...raw, decided: said }, true)!.decided).toEqual(said);
        expect(sanitizeLiveReview({ ...raw, decided: { ...said, listRev: 'x' } }, true)!.decided).toEqual({ rev: R1, count: 100, undoable: 3 });
    });

    it('a page checked; the address asked', async () => {
        const body = { rev: L1, all: 330, total: 80, from: 20, next: 40, counts: { did: { dropped: 80, odd: 3 } }, items: [all(1)[0], { task: 'bad' }], q: 'křest' };
        expect(sanitizeDecidedPage(body)).toEqual({ rev: L1, all: 330, total: 80, from: 20, next: 40, counts: { dropped: 80 }, items: [all(1)[0]] });
        expect(sanitizeDecidedPage({ ...body, rev: 'x' })).toBeNull();
        expect(readDecidedPage({ ok: false, code: 'busy' })).toMatchObject({ ok: false, code: 'busy' });
        expect(readDecidedPage(null)).toMatchObject({ ok: false });
        const urls: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(u); return new Response(JSON.stringify(body), { status: 200 }); }));
        const page = await fetchDecidedPage('http://127.0.0.1:47100/tok', { dids: ['kept', 'merged'], q: 'křest, Lomnice' }, 20, 20);
        // The same page once more over the windows: whole, its counts too.
        expect(page).toMatchObject({ ok: true, total: 80, counts: { dropped: 80 } });
        expect(readDecidedPage(structuredClone(page))).toEqual({ ...page, head: '' });
        const q = new URL(urls[0]!);
        expect(q.pathname).toBe('/tok/review/decided');
        expect([q.searchParams.get('from'), q.searchParams.get('count'), q.searchParams.get('did'), q.searchParams.get('q')]).toEqual(['20', '20', 'kept,merged', 'křest Lomnice']);
    });

    it('the words searched: at most a hundred characters, no half of one', () => {
        expect(decidedQuery('  a ;  b, ')).toBe('a b');
        const cut = decidedQuery('x'.repeat(99) + '👪👪');
        expect([...cut]).toHaveLength(100);
        expect(cut.endsWith('👪')).toBe(true);
    });

    it('the overview window asks the main one: known kinds, a sound place and count', () => {
        const args = { dids: ['kept'], q: 'křest', from: 20, count: 20 };
        expect(readOverviewAction('review-decided', args)).toEqual({ action: 'review-decided', args });
        for (const bad of [{ dids: ['odd'] }, { dids: 'kept' }, { q: 7 }, { from: -1 }, { count: 101 }]) expect(readOverviewAction('review-decided', { ...args, ...bad })).toBeNull();
    });
});
