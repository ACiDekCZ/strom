/**
 * The research's changes of a period (spec 142 D4, feature log.since): /log?since=&until= read page by page
 * while the research says cut (the next page until the oldest commit got, the commit at its edge once, at most
 * 6 pages), 400 log.since said as refused; kept once per period while the overview is open, read again after
 * the head moved; a day older than the session's own list reaches is read so, a day it reaches is not, and a
 * research without the feature is never asked. Fictional data.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    LOG_PERIOD_PAGES, fetchLogPage, logPeriod, onLogPeriodChange, periodSpan, readLogPage, readLogPeriod, resetLogPeriods,
    setLogPeriodRemote, type LogPage,
} from '../research-period-log.js';
import { LOG_SINCE_FEATURE, type LiveLogEntry } from '../research-link.js';
import { periodChangeItems, type LiveSession } from '../ui/research-ui.js';
import { onDiaryChange, resetDiary } from '../research-diary.js';

const LOG = 'http://127.0.0.1:4321/tok/log';

/** A commit `i` minutes before 18:00 UTC of 23 November (newest first as i grows). */
function commit(i: number): LiveLogEntry {
    return { head: `h${i}`, at: new Date(Date.UTC(2026, 10, 23, 18, 0) - i * 60_000).toISOString(), what: [`+P${i}`], task: '', text: [`New person: Kvido Zbořil ${i}`] };
}

/** A research of `n` commits in the period answering 500 at a time, `until` inclusive (its edge again). */
function research(n: number) {
    const all = Array.from({ length: n }, (_, i) => commit(i));
    const asked: string[] = [];
    const page = async (_since: string, until: string): Promise<LogPage> => {
        asked.push(until);
        const u = Date.parse(until);
        const left = all.filter(e => Date.parse(e.at) <= u);
        return { ok: true, entries: left.slice(0, 500), cut: left.length > 500 };
    };
    return { all, asked, page };
}

const tick = () => new Promise(r => setTimeout(r, 0));

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T14:00:00Z'));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetLogPeriods();
    setLogPeriodRemote(null);
    onLogPeriodChange(null);
});

describe('readLogPeriod: page by page while cut', () => {
    it('1200 commits: three pages, each next one until the oldest got, its edge commit once', async () => {
        const r = research(1200);
        const got = await readLogPeriod(r.page, '2026-11-01T00:00:00.000Z', '2026-11-30T23:59:59.999Z');
        expect(got.ok && got.entries.map(e => e.head)).toEqual(r.all.map(e => e.head));
        expect(got.ok && got.cut).toBe(false);
        expect(r.asked).toEqual(['2026-11-30T23:59:59.999Z', r.all[499].at, r.all[998].at]);
    });

    it('at most 6 pages (3000 commits), said as cut', async () => {
        const r = research(4000);
        const got = await readLogPeriod(r.page, '2026-11-01T00:00:00.000Z', '2026-11-30T23:59:59.999Z');
        expect(r.asked).toHaveLength(LOG_PERIOD_PAGES);
        expect(got.ok && [got.entries.length, new Set(got.entries.map(e => e.head)).size, got.cut]).toEqual([2995, 2995, true]);
    });

    it('a first page failing fails the period; a later one keeps what came, as cut; refused (log.since) said so', async () => {
        const r = research(1200);
        let n = 0;
        const later = async (s: string, u: string): Promise<LogPage> => (n++ === 0 ? r.page(s, u) : { ok: false, code: 'failed' });
        expect(await readLogPeriod(async () => ({ ok: false, code: 'since' }), 'a', 'b')).toEqual({ ok: false, code: 'since' });
        const got = await readLogPeriod(later, 'a', '2026-11-30T23:59:59.999Z');
        expect(got.ok && [got.entries.length, got.cut]).toEqual([500, true]);
    });

    it('a page bringing nothing new ends it (no endless asking)', async () => {
        const same = async (): Promise<LogPage> => ({ ok: true, entries: [commit(0)], cut: true });
        const got = await readLogPeriod(same, 'a', 'b');
        expect(got.ok && got.entries.length).toBe(1);
    });
});

describe('fetchLogPage and the period of days', () => {
    it('asks since and until, reads cut; 400 log.since: since; another 400: failed', async () => {
        const urls: string[] = [];
        let answer: { status: number; body: unknown } = { status: 200, body: { entries: [commit(1), { bogus: 1 }], cut: true } };
        vi.stubGlobal('fetch', vi.fn(async (u: string) => {
            urls.push(u);
            return { status: answer.status, json: async () => answer.body } as unknown as Response;
        }));
        const got = await fetchLogPage(LOG, '2026-11-22T23:00:00.000Z', '2026-11-23T22:59:59.999Z');
        expect(got).toEqual({ ok: true, entries: [commit(1)], cut: true });
        const url = new URL(urls[0]);
        expect([url.pathname, url.searchParams.get('since'), url.searchParams.get('until')]).toEqual(['/tok/log', '2026-11-22T23:00:00.000Z', '2026-11-23T22:59:59.999Z']);
        answer = { status: 400, body: { code: 'log.since' } };
        expect(await fetchLogPage(LOG, 'x', 'y')).toEqual({ ok: false, code: 'since' });
        answer = { status: 400, body: {} };
        expect(await fetchLogPage(LOG, 'x', 'y')).toEqual({ ok: false, code: 'failed' });
        expect(await fetchLogPage('', 'x', 'y')).toEqual({ ok: false, code: 'failed' });
    });

    it('a period of days is this device\'s days, from the first moment to the last', () => {
        const span = periodSpan('2026-11-01', '2026-11-23');
        expect(Date.parse(span?.since ?? '')).toBe(new Date(2026, 10, 1).getTime());
        expect(Date.parse(span?.until ?? '')).toBe(new Date(2026, 10, 24).getTime() - 1);
        expect(periodSpan('2026-11-23', '2026-11-01')).toBeNull();
    });

    it('the own window\'s answer checked: a refusal kept, anything else failed', () => {
        expect(readLogPage({ ok: false, code: 'since' })).toEqual({ ok: false, code: 'since' });
        expect(readLogPage({ ok: false, code: 'odd' })).toEqual({ ok: false, code: 'failed' });
        expect(readLogPage({ ok: true, entries: [commit(2)], cut: false })).toEqual({ ok: true, entries: [commit(2)], cut: false });
        expect(readLogPage(null)).toEqual({ ok: false, code: 'failed' });
    });
});

describe('logPeriod: kept once per period while the overview is open', () => {
    it('read once, drawn again when it comes; again after the head moved, the old entries shown meanwhile', async () => {
        const page = vi.fn(async (): Promise<LogPage> => ({ ok: true, entries: [commit(page.mock.calls.length)], cut: false }));
        setLogPeriodRemote({ page });
        const drawn = vi.fn();
        onLogPeriodChange(drawn);
        expect(logPeriod('', '2026-11-23', '2026-11-23', 'head1')).toBeUndefined();
        await tick();
        expect(drawn).toHaveBeenCalledTimes(1);
        const first = logPeriod('', '2026-11-23', '2026-11-23', 'head1');
        expect(first?.map(e => e.head)).toEqual(['h1']);
        expect(page).toHaveBeenCalledTimes(1);
        expect(logPeriod('', '2026-11-23', '2026-11-23', 'head2')).toBe(first);
        await tick();
        expect(logPeriod('', '2026-11-23', '2026-11-23', 'head2')?.map(e => e.head)).toEqual(['h2']);
        expect(page).toHaveBeenCalledTimes(2);
    });

    it('failed or refused: nothing (the caller shows its own list); forgotten with the diary; the diary\'s listener hears it', async () => {
        setLogPeriodRemote({ page: async () => ({ ok: false, code: 'since' }) });
        const drawn = vi.fn();
        onDiaryChange(drawn);
        logPeriod('', '2026-11-23', '2026-11-23', 'h');
        await tick();
        expect(drawn).toHaveBeenCalledTimes(1);
        expect(logPeriod('', '2026-11-23', '2026-11-23', 'h')).toBeUndefined();
        onDiaryChange(null);
        resetDiary();
        const page = vi.fn(async (): Promise<LogPage> => ({ ok: true, entries: [], cut: false }));
        setLogPeriodRemote({ page });
        logPeriod('', '2026-11-23', '2026-11-23', 'h');
        expect(page).toHaveBeenCalledTimes(1);
    });
});

describe('periodChangeItems: a day the session\'s own list does not reach', () => {
    /** A session whose /log held the commits 0..k (the newest 18:00 UTC 23 November). */
    function session(features: string[], whole: boolean, k = 9): LiveSession {
        const changes = Array.from({ length: k + 1 }, (_, i) => ({ text: `c${i}`, at: commit(i).at, personIds: [], kind: 'persons' as const, task: '', head: `h${i}` }));
        return {
            treeId: 'pl-tree', logged: true, logWhole: whole, features, headAt: changes[0].at, changes,
            bridge: { base: 'http://127.0.0.1:4321/tok', status: '', ged: '', events: '', log: LOG },
        } as unknown as LiveSession;
    }

    it('with log.since: an older day than the list holds is read of the research, and its changes come', async () => {
        const page = vi.fn(async (): Promise<LogPage> => ({ ok: true, entries: [{ ...commit(0), at: '2026-11-02T10:00:00Z', head: 'old' }], cut: false }));
        setLogPeriodRemote({ page });
        const s = session([LOG_SINCE_FEATURE], false);
        expect(periodChangeItems(s, '2026-11-02', '2026-11-02')).toBeNull();
        await tick();
        const items = periodChangeItems(s, '2026-11-02', '2026-11-02');
        expect(items?.map(c => [c.text, c.head, c.at])).toEqual([['New person: Kvido Zbořil 0', 'old', '2026-11-02T10:00:00Z']]);
        expect(periodChangeItems(s, '2026-11-02', '2026-11-02')).toBe(items);
        // A day the list reaches (its oldest change is before it): nothing asked.
        expect(periodChangeItems(s, '2026-11-24', '2026-11-24')).toBeNull();
        expect(page).toHaveBeenCalledTimes(1);
    });

    it('the whole history held, or a research without the feature: never asked', () => {
        const page = vi.fn(async (): Promise<LogPage> => ({ ok: true, entries: [], cut: false }));
        setLogPeriodRemote({ page });
        expect(periodChangeItems(session([LOG_SINCE_FEATURE], true), '2026-11-02', '2026-11-02')).toBeNull();
        expect(periodChangeItems(session(['diary'], false), '2026-11-02', '2026-11-02')).toBeNull();
        expect(page).not.toHaveBeenCalled();
    });
});
