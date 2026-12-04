/**
 * The research asked from the search of the tree (spec 165 §7): `GET /find` of the bridge (its reply typed, its
 * refusals, a timeout and an abort), the first query after the bridge came up waiting longer than the next ones,
 * the reply sorted for the list (the tree's own records left out, a known house's story and history to the tree's
 * groups, the research's records by subgroup) and one query of a list (debounce, a newer query aborting the older
 * quietly, a timeout said, "Try again"). Fictional records (Bělokamen, the Hrotek family).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    FIND_DEBOUNCE_MS, FIND_FIRST_TIMEOUT_MS, FIND_TIMEOUT_MS, FtResearchQuery, fetchResearchFind, findTimeoutFor, findTotals,
    forgetFindAnswered, noteFindAnswered, sanitizeFindReply, sortFindReply, type ResearchFindReply,
} from '../research-find.js';

const BASE = 'http://127.0.0.1:4711/t0k3n';

const REPLY = {
    total: 9,
    hits: [
        { id: 'T0815', type: 'task', label: 'Mlynář v Bělokamenu', snippet: 'kmotr mlynář Matěj Talven', field: 'what' },
        { id: 'T0816', type: 'task', label: 'Doklad o sňatku', snippet: 'mlynář čeká na matriku', field: 'question', waiting: true },
        { id: 'I0031', type: 'input', label: 'Přepis: Pozemková kniha', snippet: '… Laurentius Hrotek, mlynář …', field: 'transcript' },
        { id: 'P0001', type: 'person', label: 'Vavřinec Hrotek', snippet: 'mlynář' },
        { id: 'S0004', type: 'search', label: 'S-prefixed search id', snippet: 'mlynář' },
        { id: 'A0001', type: 'house', label: 'U Prouzalů', snippet: 'mlýn na potoce, mlynář', field: 'story', house: 'belokamen|16' },
        { id: 'A0001', type: 'house', label: 'U Prouzalů', snippet: '1821 mlynář Hrotek', field: 'timeline', house: 'belokamen|16' },
        { id: 'A0002', type: 'house', label: 'Mlýnská Lhota 3', snippet: 'mlynář', field: 'name', house: 'mlynska-lhota|3' },
        { id: 'Q0009', type: 'search', label: 'Hledání mlynáře', snippet: 'mlynář v archivu', field: 'query' },
        { id: 'bad id', type: 'task', label: 'x', snippet: 'x' },
        { id: 'T0815', type: 'task', label: 'Mlynář v Bělokamenu', snippet: 'again', field: 'what' },
    ],
    groups: [{ type: 'task', total: 7 }, { type: 'input', total: 1 }, { type: 'search', total: 2 }, { type: 'house', total: 3 }, { type: 'person', total: 1 }],
    files: { count: 2, lines: 4 },
};

const TREE_HOUSES: Record<string, { id: string; title: string }> = {
    'belokamen|16': { id: 'belokamen|16', title: 'Bělokamen čp. 16' },
};
const treeHouse = (key: string) => TREE_HOUSES[key] ?? null;

/** A fetch that answers after `delay` ms (the signal aborts it as a browser does). */
function slowFetch(delay: number, status = 200, body: unknown = REPLY) {
    return vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
        const t = setTimeout(() => resolve(new Response(JSON.stringify(body), { status })), delay);
        init?.signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('aborted', 'AbortError')); });
    }));
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    forgetFindAnswered();
});

describe('GET /find of the research\'s bridge', () => {
    it('asks with the query, the types and the limit, and types the reply', async () => {
        const fetchMock = vi.fn(async () => new Response(JSON.stringify(REPLY), { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);
        const res = await fetchResearchFind(BASE, '  mlynář ', ['task', 'input'], { limit: 50 });
        const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));
        expect(url.pathname).toBe('/t0k3n/find');
        expect(url.searchParams.get('q')).toBe('mlynář');
        expect(url.searchParams.get('type')).toBe('task,input');
        expect(url.searchParams.get('limit')).toBe('50');
        expect(url.searchParams.has('type') && url.searchParams.get('type')).not.toContain('history');
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        // A hit without a readable id is dropped; the waiting task keeps its mark.
        expect(res.reply.hits.map(h => h.id)).not.toContain('BAD ID');
        expect(res.reply.hits.find(h => h.id === 'T0816')?.waiting).toBe(true);
        expect(res.reply.files).toEqual({ count: 2, lines: 4 });
    });

    it('never asks for the history (the research has no such type: 400) by default', async () => {
        const fetchMock = vi.fn(async () => new Response(JSON.stringify(REPLY), { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);
        await fetchResearchFind(BASE, 'mlynář');
        const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));
        expect(url.searchParams.get('type')!.split(',')).not.toContain('history');
    });

    it('says a refusal (400), a busy bridge (503), a network failure and a reply it cannot read', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"find.query"}', { status: 400 })));
        expect(await fetchResearchFind(BASE, 'mlynář')).toEqual({ ok: false, code: 'refused', status: 400 });
        vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
        expect(await fetchResearchFind(BASE, 'mlynář')).toEqual({ ok: false, code: 'busy', status: 503 });
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
        expect(await fetchResearchFind(BASE, 'mlynář')).toEqual({ ok: false, code: 'network', status: 0 });
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{"rows":[]}', { status: 200 })));
        expect(await fetchResearchFind(BASE, 'mlynář')).toEqual({ ok: false, code: 'invalid', status: 200 });
    });

    it('asks nothing for a query the research refuses (over 200 characters, control characters)', async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        expect((await fetchResearchFind(BASE, 'x'.repeat(201))).ok).toBe(false);
        expect((await fetchResearchFind(BASE, 'a\u0007b')).ok).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('times out after the limit, and an abort from outside is quiet', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('fetch', slowFetch(10_000));
        const late = fetchResearchFind(BASE, 'mlynář', undefined, { timeoutMs: FIND_TIMEOUT_MS });
        await vi.advanceTimersByTimeAsync(FIND_TIMEOUT_MS);
        expect(await late).toEqual({ ok: false, code: 'timeout', status: 0 });

        const ctl = new AbortController();
        const gone = fetchResearchFind(BASE, 'mlynář', undefined, { timeoutMs: FIND_TIMEOUT_MS, signal: ctl.signal });
        await vi.advanceTimersByTimeAsync(100);
        ctl.abort();
        expect(await gone).toEqual({ ok: false, code: 'aborted', status: 0 });
    });

    it('lets the first query after the bridge came up take longer (the research builds its index)', () => {
        expect(findTimeoutFor(BASE)).toBe(FIND_FIRST_TIMEOUT_MS);
        noteFindAnswered(BASE);
        expect(findTimeoutFor(BASE)).toBe(FIND_TIMEOUT_MS);
        // Another bridge (a new token after a restart) waits longer again; a bridge that went down is forgotten.
        expect(findTimeoutFor('http://127.0.0.1:4711/other')).toBe(FIND_FIRST_TIMEOUT_MS);
        forgetFindAnswered(BASE);
        expect(findTimeoutFor(BASE)).toBe(FIND_FIRST_TIMEOUT_MS);
    });

    it('reads a reply without files or groups', () => {
        const r = sanitizeFindReply({ total: 0, hits: [] });
        expect(r).toEqual({ total: 0, hits: [], groups: [], files: null });
        expect(sanitizeFindReply({ hits: 'no' })).toBeNull();
        expect(sanitizeFindReply(null)).toBeNull();
    });
});

describe('the reply sorted for the list', () => {
    const reply = sanitizeFindReply(REPLY) as ResearchFindReply;

    it('leaves out what the tree has, puts a known house\'s story and history into the tree\'s groups', () => {
        const sorted = sortFindReply(reply, treeHouse);
        const ids = [...sorted.subs.values()].flat().map(r => r.hit.id);
        expect(ids).not.toContain('P0001');
        // "S…" is a source of the tree by its letter, whatever type the research gives it.
        expect(ids).not.toContain('S0004');
        expect(sorted.story.map(r => r.treeHouse?.title)).toEqual(['Bělokamen čp. 16']);
        expect(sorted.house.map(r => r.hit.field)).toEqual(['timeline']);
        // A house the tree does not know is a record of the research.
        expect(sorted.subs.get('other')?.map(r => r.hit.id)).toEqual(['A0002']);
    });

    it('keeps the subgroups in their order, each record once', () => {
        const sorted = sortFindReply(reply, treeHouse);
        expect([...sorted.subs.keys()]).toEqual(['task', 'search', 'input', 'other']);
        expect(sorted.subs.get('task')?.map(r => r.hit.id)).toEqual(['T0815', 'T0816']);
        expect(sorted.inres).toBe(5);
        expect(sorted.files).toEqual({ count: 2, lines: 4 });
    });

    it('counts as the research has them (the panel), never fewer than the rows sent', () => {
        const sorted = sortFindReply(reply, treeHouse);
        const totals = findTotals(reply, sorted);
        expect(totals.subs.get('task')).toBe(7);
        expect(totals.subs.get('search')).toBe(2);
        expect(totals.subs.get('input')).toBe(1);
        expect(totals.subs.get('other')).toBe(1);
        expect(totals.inres).toBe(11);
    });
});

describe('one query of a list', () => {
    beforeEach(() => { vi.useFakeTimers(); });

    const okReply = sanitizeFindReply(REPLY)!;

    it('asks 300 ms after the last character, the older query aborted quietly', async () => {
        const asked: Array<{ query: string; signal: AbortSignal; timeoutMs: number }> = [];
        const changes: string[] = [];
        const q = new FtResearchQuery({
            ask: (_b, query, o) => {
                asked.push({ query, signal: o.signal, timeoutMs: o.timeoutMs });
                return new Promise(resolve => {
                    o.signal.addEventListener('abort', () => resolve({ ok: false, code: 'aborted', status: 0 }));
                });
            },
            onChange: () => changes.push(q.phase),
        });
        q.set('mly', BASE);
        await vi.advanceTimersByTimeAsync(FIND_DEBOUNCE_MS - 50);
        q.set('mlyn', BASE);
        await vi.advanceTimersByTimeAsync(FIND_DEBOUNCE_MS - 50);
        expect(asked).toEqual([]);
        await vi.advanceTimersByTimeAsync(50);
        expect(asked.map(a => a.query)).toEqual(['mlyn']);
        expect(q.phase).toBe('pending');
        q.set('mlynář', BASE);
        expect(asked[0].signal.aborted).toBe(true);
        await vi.advanceTimersByTimeAsync(FIND_DEBOUNCE_MS);
        expect(asked.map(a => a.query)).toEqual(['mlyn', 'mlynář']);
        // The aborted query never said it failed.
        expect(changes).not.toContain('failed');
        q.stop();
        expect(q.phase).toBe('off');
    });

    it('waits 15 s for the first answer of a bridge, then 4 s; a timeout says so and "Try again" asks at once', async () => {
        let n = 0;
        const timeouts: number[] = [];
        const q = new FtResearchQuery({
            ask: async (_b, _q, o) => {
                timeouts.push(o.timeoutMs);
                n++;
                return n === 2 ? { ok: false, code: 'timeout', status: 0 } : { ok: true, reply: okReply };
            },
            onChange: () => {},
        });
        q.set('mlynář', BASE);
        await vi.advanceTimersByTimeAsync(FIND_DEBOUNCE_MS);
        expect(q.phase).toBe('done');
        q.set('hrotek', BASE);
        await vi.advanceTimersByTimeAsync(FIND_DEBOUNCE_MS);
        expect(q.phase).toBe('failed');
        expect(timeouts).toEqual([FIND_FIRST_TIMEOUT_MS, FIND_TIMEOUT_MS]);
        q.retry();
        await vi.advanceTimersByTimeAsync(0);
        expect(q.phase).toBe('done');
        expect(timeouts).toHaveLength(3);
    });

    it('gives the same query answered a moment ago at once, without asking', async () => {
        const ask = vi.fn(async () => ({ ok: true as const, reply: okReply }));
        const q = new FtResearchQuery({ ask, onChange: () => {} });
        q.set('mlynář', BASE);
        await vi.advanceTimersByTimeAsync(FIND_DEBOUNCE_MS);
        q.set('', BASE);
        q.set('mlynář', BASE);
        expect(q.phase).toBe('done');
        expect(ask).toHaveBeenCalledTimes(1);
        // Without a bridge to ask: nothing, quietly.
        q.set('mlynář', null);
        expect(q.phase).toBe('off');
    });

    it('with the bridge itself: a first answer after 6 s comes, a next one 5 s late does not', async () => {
        const delays = [6000, 5000];
        vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
            const t = setTimeout(() => resolve(new Response(JSON.stringify(REPLY), { status: 200 })), delays.shift() ?? 0);
            init?.signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('aborted', 'AbortError')); });
        })));
        const q = new FtResearchQuery({ onChange: () => {} });
        q.set('mlynář', BASE);
        await vi.advanceTimersByTimeAsync(FIND_DEBOUNCE_MS + 6000);
        expect(q.phase).toBe('done');
        q.set('hrotek', BASE);
        await vi.advanceTimersByTimeAsync(FIND_DEBOUNCE_MS + FIND_TIMEOUT_MS);
        expect(q.phase).toBe('failed');
    });
});
