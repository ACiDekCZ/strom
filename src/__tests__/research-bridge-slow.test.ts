/**
 * A slow research's bridge is not a stuck one (1104): a big research takes
 * seconds to say its status. One ask at a time per bridge, the ask may take
 * BRIDGE_ANSWER_MS, a caller in a hurry goes on with the last status known,
 * and only HUNG_AFTER_TIMEOUTS asks in a row without an answer say "not
 * responding". A bridge that is not there (connection refused), turns the
 * address down (404) or is busy (503) is said at once, as before. Invented data.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { BRIDGE_ANSWER_MS, BridgeStatusBusy, HUNG_AFTER_TIMEOUTS, askOnce, askWhileBusy, statusBusyOf, tallyBridgeAsk, waitAtMost } from '../bridge-ask.js';
import { strings } from '../strings.js';

const TREE = '0b4c7a52-1c1f-4d7e-9a53-2f4a3c1e8b10';
const BRIDGE = 'http://127.0.0.1:5997/0123456789abcdef0123456789abcdef';

type Answer = { up: boolean; why: string; busy: boolean; at: number; status: { head?: string } | null } | null;
type Ui = {
    askResearchBridge(researchId: string, timeout: number): Promise<{ head?: string } | null>;
    researchBridgeAnswer(researchId: string): Answer;
    researchConnectionNote(researchId: string): { title: string; sub: string } | null;
    researchBridgeMoved(researchId: string): void;
};

describe('tallyBridgeAsk: a run of asks without an answer in time', () => {
    it('one or two timeouts keep the last state, the third says not responding, any answer starts again', () => {
        let strikes = 0;
        const seen: string[] = [];
        for (const outcome of ['timeout', 'timeout', 'timeout', 'timeout', 'answer', 'timeout', 'error', 'timeout'] as const) {
            const t = tallyBridgeAsk(strikes, outcome);
            strikes = t.strikes;
            seen.push(t.hung ? 'hung' : t.keepLast ? 'keep' : 'take');
        }
        expect(HUNG_AFTER_TIMEOUTS).toBe(3);
        expect(seen).toEqual(['keep', 'keep', 'hung', 'hung', 'take', 'keep', 'take', 'keep']);
    });
});

describe('askOnce / waitAtMost', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('a second caller while one ask is on its way gets that one; after it, a new one starts', async () => {
        let started = 0;
        let finish: (v: string) => void = () => {};
        const start = (): Promise<string> => { started++; return new Promise(r => { finish = r; }); };
        const a = askOnce('k', start);
        const b = askOnce('k', start);
        expect(started).toBe(1);
        finish('one');
        expect(await a).toBe('one');
        expect(await b).toBe('one');
        void askOnce('k', start);
        expect(started).toBe(2);
        finish('two');
    });

    it('a caller waits at most its own time; the ask goes on', async () => {
        let finish: (v: number) => void = () => {};
        const p = new Promise<number>(r => { finish = r; });
        const quick = waitAtMost(p, 1500);
        await vi.advanceTimersByTimeAsync(1500);
        expect(await quick).toEqual({ done: false });
        finish(7);
        expect(await waitAtMost(p, 1500)).toEqual({ done: true, value: 7 });
    });
});

describe('askResearchBridge: slow is not stuck', () => {
    let methods: Record<string, unknown>;
    let store: Map<string, string>;
    /** How the fake bridge answers the next asks: in ms with a head, never, refused, or a code. */
    let mode: { kind: 'answer'; ms: number; head: string } | { kind: 'hang' } | { kind: 'refused' } | { kind: 'code'; code: number } | { kind: 'busy' };
    let asks: number;
    /** The bridge's process answers at its root (its status may still take long). */
    let rootAnswers = false;

    beforeAll(async () => {
        const { researchUiMethods } = await import('../ui/research-ui.js') as unknown as { researchUiMethods: Record<string, unknown> };
        const { researchSyncMethods } = await import('../ui/research-sync-ui.js') as unknown as { researchSyncMethods: Record<string, unknown> };
        methods = { ...researchUiMethods, ...researchSyncMethods };
    }, 60000);

    beforeEach(() => {
        vi.useFakeTimers();
        store = new Map();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => { store.set(k, v); },
            removeItem: (k: string) => { store.delete(k); },
            key: (i: number) => [...store.keys()][i] ?? null,
            get length() { return store.size; },
        });
        asks = 0;
        rootAnswers = false;
        mode = { kind: 'answer', ms: 0, head: 'a1' };
        vi.stubGlobal('fetch', (url: string, init: { signal?: AbortSignal }) => {
            // The bridge's root (its process alone, no state): asked only once its status did not come three times.
            if (new URL(String(url)).pathname === '/') return rootAnswers ? Promise.resolve(new Response('')) : Promise.reject(new TypeError('Failed to fetch'));
            asks++;
            const m = mode;
            if (m.kind === 'refused') return Promise.reject(new TypeError('Failed to fetch'));
            return new Promise<Response>((resolve, reject) => {
                const abort = (): void => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
                init.signal?.addEventListener('abort', abort);
                if (m.kind === 'hang') return;
                const body = m.kind === 'busy'
                    // research 1.42: /status not made within 13 s (the first after its start).
                    ? new Response(JSON.stringify({ error: "the research's state is being worked out", code: 'research.busy', retry: 5 }),
                        { status: 503, headers: { 'Retry-After': '5', 'content-type': 'application/json' } })
                    : m.kind === 'code'
                    ? new Response(JSON.stringify({ error: 'x' }), { status: m.code, headers: { 'Retry-After': '5' } })
                    : new Response(JSON.stringify({ tree: { id: TREE, name: 'Fíškovi' }, head: m.head, links: ['open'] }),
                        { status: 200, headers: { 'content-type': 'application/json' } });
                setTimeout(() => resolve(body), m.kind === 'answer' ? m.ms : 0);
            });
        });
        store.set(`strom-research-bridge:${TREE}`, JSON.stringify({ base: BRIDGE, accepts: { sync: { auto: 'off' } } }));
    });

    afterEach(async () => {
        // An ask still on its way ends (its own limit) before the next test asks.
        await vi.advanceTimersByTimeAsync(BRIDGE_ANSWER_MS + 1000);
        (ui() as Ui).researchBridgeMoved(TREE);
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    function ui(): Ui {
        return { ...methods, activeResearchId: () => TREE, activeResearchArchive: () => false,
            researchSyncLink: () => null, refreshResearchSyncUi: () => {} } as unknown as Ui;
    }

    async function ask(u: Ui, timeout: number, run = timeout): Promise<{ head?: string } | null> {
        const p = u.askResearchBridge(TREE, timeout);
        await vi.advanceTimersByTimeAsync(run);
        return p;
    }

    it('an answer after 6 s (a big research): a quick caller goes on with the last status, the answer is taken in when it comes', async () => {
        const u = ui();
        expect((await ask(u, 3000, 10))?.head).toBe('a1');
        mode = { kind: 'answer', ms: 6000, head: 'b2' };
        // The old 3 s limit: it would have said "not responding" here.
        expect((await ask(u, 3000))?.head).toBe('a1');
        expect(u.researchBridgeAnswer(TREE)?.up).toBe(true);
        expect(u.researchConnectionNote(TREE)).toBeNull();
        await vi.advanceTimersByTimeAsync(3000);
        expect(u.researchBridgeAnswer(TREE)?.status?.head).toBe('b2');
        expect(asks).toBe(2);
    });

    it('never two asks of one bridge at once: callers meanwhile wait for the one on its way', async () => {
        const u = ui();
        mode = { kind: 'answer', ms: 8000, head: 'c3' };
        const all = [u.askResearchBridge(TREE, 1500), u.askResearchBridge(TREE, 4000), u.askResearchBridge(TREE, BRIDGE_ANSWER_MS + 1000)];
        await vi.advanceTimersByTimeAsync(8000);
        const got = await Promise.all(all);
        expect(asks).toBe(1);
        // The first two had no status known yet when their time was up; the patient one got the answer.
        expect(got.map(s => s?.head ?? null)).toEqual([null, null, 'c3']);
        expect(u.researchBridgeAnswer(TREE)?.status?.head).toBe('c3');
    });

    it('no answer at all: up with its last status through two asks, "not responding" after the third', async () => {
        const u = ui();
        await ask(u, 3000, 10);
        mode = { kind: 'hang' };
        for (let i = 1; i < HUNG_AFTER_TIMEOUTS; i++) {
            expect((await ask(u, BRIDGE_ANSWER_MS + 1000))?.head).toBe('a1');
            expect(u.researchBridgeAnswer(TREE)?.up).toBe(true);
            expect(u.researchConnectionNote(TREE)).toBeNull();
        }
        expect(await ask(u, BRIDGE_ANSWER_MS + 1000)).toBeNull();
        expect(u.researchBridgeAnswer(TREE)).toMatchObject({ up: false, why: 'hung' });
        expect(u.researchConnectionNote(TREE)?.title).toBe("The research doesn't respond");
        expect(asks).toBe(1 + HUNG_AFTER_TIMEOUTS);
        // It answers again: up, the run starts over (one more timeout keeps it up).
        mode = { kind: 'answer', ms: 100, head: 'd4' };
        expect((await ask(u, 3000, 200))?.head).toBe('d4');
        mode = { kind: 'hang' };
        await ask(u, BRIDGE_ANSWER_MS + 1000);
        expect(u.researchBridgeAnswer(TREE)?.up).toBe(true);
    });

    it('a bridge whose process answers while its status does not come: busy and asked again, never "strom live stop" (B091)', async () => {
        const u = ui();
        await ask(u, 3000, 10);
        mode = { kind: 'hang' };
        rootAnswers = true;
        for (let i = 0; i < HUNG_AFTER_TIMEOUTS + 1; i++) await ask(u, BRIDGE_ANSWER_MS + 1000);
        expect(u.researchBridgeAnswer(TREE)).toMatchObject({ up: false, why: '', busy: true });
        const note = u.researchConnectionNote(TREE);
        expect(note).toMatchObject({ title: strings.sync.stateBusy, sub: strings.sync.busySub, warn: false });
        expect(note?.sub).not.toContain('strom live stop');
        // Its process gone quiet too: not responding, as before.
        rootAnswers = false;
        await ask(u, BRIDGE_ANSWER_MS + 1000);
        expect(u.researchBridgeAnswer(TREE)).toMatchObject({ up: false, why: 'hung' });
    });

    it('quick callers do not count as timeouts: only the bridge\'s own ask does', async () => {
        const u = ui();
        await ask(u, 3000, 10);
        mode = { kind: 'hang' };
        // Ten quick asks within 14 s: one ask on its way, none run out yet.
        for (let i = 0; i < 10; i++) expect((await ask(u, 1400))?.head).toBe('a1');
        expect(asks).toBe(2);
        expect(u.researchBridgeAnswer(TREE)?.up).toBe(true);
    });

    it('a bridge that is not there is said at once, as before (no run of timeouts)', async () => {
        const u = ui();
        await ask(u, 3000, 10);
        mode = { kind: 'refused' };
        expect(await ask(u, 3000, 10)).toBeNull();
        expect(u.researchBridgeAnswer(TREE)).toMatchObject({ up: false, why: '' });
    });

    it('401/403/404: the address turned down at once; 503: busy at once', async () => {
        const u = ui();
        await ask(u, 3000, 10);
        mode = { kind: 'code', code: 404 };
        expect(await ask(u, 3000, 10)).toBeNull();
        expect(u.researchBridgeAnswer(TREE)).toMatchObject({ up: false, why: 'refused' });
        mode = { kind: 'code', code: 503 };
        expect(await ask(u, 3000, 10)).toBeNull();
        expect(u.researchBridgeAnswer(TREE)).toMatchObject({ up: false, busy: true });
    });

    describe('503 research.busy (the status not made in time): busy, not "not running" (3.37.1)', () => {
        it('after a known state: that state and "up" stay, nothing is said about the connection', async () => {
            const u = ui();
            expect((await ask(u, 3000, 10))?.head).toBe('a1');
            mode = { kind: 'busy' };
            expect((await ask(u, 3000, 10))?.head).toBe('a1');
            expect(u.researchBridgeAnswer(TREE)).toMatchObject({ up: true, why: '' });
            expect(u.researchBridgeAnswer(TREE)?.status?.head).toBe('a1');
            expect(u.researchConnectionNote(TREE)).toBeNull();
        });

        it('with nothing known yet: "busy", never "not running" nor the terminal command', async () => {
            const u = ui();
            mode = { kind: 'busy' };
            expect(await ask(u, 3000, 10)).toBeNull();
            const note = u.researchConnectionNote(TREE);
            expect(note?.title).toBe(strings.sync.stateBusy);
            expect(note?.title).not.toBe(strings.sync.stateBridgeDown);
            expect(note?.sub).not.toContain('strom app --live');
            // Its first state then taken in as any.
            mode = { kind: 'answer', ms: 0, head: 'b2' };
            expect((await ask(u, 3000, 10))?.head).toBe('b2');
            expect(u.researchConnectionNote(TREE)).toBeNull();
        });

        it('three and more busy answers in a row are not "not responding", nor with slow asks between them', async () => {
            const u = ui();
            await ask(u, 3000, 10);
            mode = { kind: 'busy' };
            for (let i = 0; i < HUNG_AFTER_TIMEOUTS + 1; i++) await ask(u, 3000, 10);
            expect(u.researchBridgeAnswer(TREE)).toMatchObject({ up: true, why: '' });
            for (let i = 0; i < 3; i++) {
                mode = { kind: 'hang' };
                await ask(u, 3000, BRIDGE_ANSWER_MS + 10);
                mode = { kind: 'busy' };
                await ask(u, 3000, 10);
            }
            expect(u.researchBridgeAnswer(TREE)).toMatchObject({ up: true, why: '' });
        });

        it('another 503 (no research.busy) stays as it was: not up, "not running"', async () => {
            const u = ui();
            mode = { kind: 'code', code: 503 };
            expect(await ask(u, 3000, 10)).toBeNull();
            expect(u.researchBridgeAnswer(TREE)).toMatchObject({ up: false, busy: true });
            expect(u.researchConnectionNote(TREE)?.title).toBe(strings.sync.stateBridgeDown);
        });
    });
});

describe('statusBusyOf: which answers are research.busy', () => {
    it('503 with the code: its Retry-After (else the body\'s retry); any other answer: none', async () => {
        const busy = (headers: Record<string, string>, body: unknown): Response =>
            new Response(JSON.stringify(body), { status: 503, headers });
        expect((await statusBusyOf(busy({ 'Retry-After': '7' }, { code: 'research.busy', retry: 5 })))?.retryMs).toBe(7000);
        expect((await statusBusyOf(busy({}, { code: 'research.busy', retry: 3 })))?.retryMs).toBe(3000);
        expect(await statusBusyOf(busy({ 'Retry-After': '7' }, { code: 'live.failed' }))).toBeNull();
        expect(await statusBusyOf(new Response('busy', { status: 503 }))).toBeNull();
        expect(await statusBusyOf(new Response(JSON.stringify({ code: 'research.busy' }), { status: 404 }))).toBeNull();
        expect(await statusBusyOf(busy({}, { code: 'research.busy' }))).toBeInstanceOf(BridgeStatusBusy);
    });
});

describe('askWhileBusy: the first contact waits out a research still working out its state (3.37.1)', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('busy answers are asked again after their Retry-After, each said; the answer once its state is made', async () => {
        let asked = 0;
        const told: number[] = [];
        const p = askWhileBusy(async () => {
            asked++;
            if (asked <= 2) throw new BridgeStatusBusy(5000);
            return 'status';
        }, 60_000, (b) => told.push(b.retryMs));
        await vi.advanceTimersByTimeAsync(10_000);
        expect(await p).toBe('status');
        expect(asked).toBe(3);
        expect(told).toEqual([5000, 5000]);
    });

    it('still busy when the time is up: busy thrown (never a wait past it); any other failure at once', async () => {
        let asked = 0;
        const p = askWhileBusy(async () => { asked++; throw new BridgeStatusBusy(5000); }, 12_000);
        const caught = p.catch((e: unknown) => e);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(await caught).toBeInstanceOf(BridgeStatusBusy);
        expect(asked).toBe(3);
        let other = 0;
        await expect(askWhileBusy(async () => { other++; throw new Error('HTTP 404'); }, 60_000)).rejects.toThrow('HTTP 404');
        expect(other).toBe(1);
    });
});
