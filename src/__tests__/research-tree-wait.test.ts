/**
 * Loading the research's tree does not give up after a fixed 120 s while the bridge still makes it (K071):
 * a bridge with `ged.building` says so (`GET <token>/ged.state`), the limit counts only silence, and when it runs
 * out all the same the tree is asked once more by itself. An older bridge gives no word: the limit counts the whole
 * ask, and the one more ask holds there too. The manual load, the load after a send (both fetchGedcomText /
 * readResearchTreeFile) and following (fetchResearchTree) take the same way. Fake clock, a fake bridge, invented data.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import {
    waitForTree, readGedState, gedStateUrlOf, noteBridgeFeatures, bridgeTellsBuilding, TreeSilentError,
    GED_BUILDING_FEATURE, TREE_GED_SILENCE_MS, GED_STATE_POLL_MS, type GedStateRead,
} from '../research-tree-wait.js';

const BRIDGE = 'http://127.0.0.1:5998/0123456789abcdef0123456789abcdef';
const GED = `${BRIDGE}/tree.ged`;
const RESEARCH = '7d3e9a10-4b2c-4e5f-8a6b-1c2d3e4f5a6b';
const TREE_TEXT = `0 HEAD\n1 _STROM_RESEARCH ${RESEARCH}\n0 @I1@ INDI\n1 NAME Ida /Lindqvist/\n0 TRLR\n`;

const abortErr = (): Error => Object.assign(new Error('aborted'), { name: 'AbortError' });

/** A request that ends after `ms` (or never: null), or with the signal. */
function after<T>(ms: number | null, value: () => T, signal: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) return reject(abortErr());
        const t = ms === null ? null : setTimeout(() => resolve(value()), ms);
        signal.addEventListener('abort', () => {
            if (t) clearTimeout(t);
            reject(abortErr());
        }, { once: true });
    });
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
});

afterEach(() => {
    vi.useRealTimers();
    noteBridgeFeatures(BRIDGE, null);
});

describe('the state the bridge says', () => {
    it('reads ged.state defensively', () => {
        expect(readGedState({ building: false, last: { head: 'abc', ms: 9 } })).toEqual({ building: false });
        expect(readGedState({ building: true, phase: 'making', since: '2026-12-11T10:00:00Z', ms: 61_000, head: 'abc' }))
            .toEqual({ building: true, phase: 'making', ms: 61_000 });
        expect(readGedState({ building: true, phase: 'odd', ms: -1 })).toEqual({ building: true });
        expect(readGedState({ building: 'yes' })).toBeNull();
        expect(readGedState(null)).toBeNull();
        expect(readGedState([])).toBeNull();
    });

    it('asks it only of a bridge on this computer whose status announced ged.building', () => {
        expect(bridgeTellsBuilding([GED_BUILDING_FEATURE])).toBe(true);
        expect(bridgeTellsBuilding(['ged.stale'])).toBe(false);
        expect(bridgeTellsBuilding(null)).toBe(false);
        expect(gedStateUrlOf(GED)).toBeNull();
        noteBridgeFeatures(BRIDGE, ['ged.stale']);
        expect(gedStateUrlOf(GED)).toBeNull();
        noteBridgeFeatures(`${BRIDGE}/`, ['ged.stale', GED_BUILDING_FEATURE]);
        expect(gedStateUrlOf(GED)).toBe(`${BRIDGE}/ged.state`);
        // Any variant of the file, its query left out.
        expect(gedStateUrlOf(`${GED}?images=ref&media=app&stale=1`)).toBe(`${BRIDGE}/ged.state`);
        // Not a bridge here, not its tree.
        expect(gedStateUrlOf('https://example.org/0123/tree.ged')).toBeNull();
        expect(gedStateUrlOf(`${BRIDGE}/status`)).toBeNull();
    });
});

describe('waitForTree', () => {
    it('waits while the bridge says it makes the tree: 5 minutes, had at the first ask', async () => {
        const MAKES = 5 * 60_000;
        const asks: number[] = [];
        const states: number[] = [];
        let started = 0;
        const readState = vi.fn(async (): Promise<GedStateRead> => ({ building: Date.now() - started < MAKES, phase: 'making', ms: Date.now() - started }));
        started = Date.now();
        const p = waitForTree(signal => {
            asks.push(Date.now());
            return after(MAKES, () => 'tree', signal);
        }, { readState, onState: s => states.push(s.ms ?? -1) });
        const out = expect(p).resolves.toBe('tree');
        await vi.advanceTimersByTimeAsync(MAKES + 1000);
        await out;
        expect(asks).toHaveLength(1);
        expect(readState.mock.calls.length).toBeGreaterThanOrEqual(MAKES / GED_STATE_POLL_MS - 1);
        expect(states.length).toBeGreaterThan(50);
        // Asking the state ends with the tree.
        const n = readState.mock.calls.length;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(readState.mock.calls.length).toBe(n);
    });

    it('silence with no word: asked once more by itself, then the error (after two limits)', async () => {
        const asks: number[] = [];
        const p = waitForTree(signal => {
            asks.push(Date.now());
            return after(null, () => 'never', signal);
        }, { readState: async () => ({ building: false }) });
        const out = expect(p).rejects.toBeInstanceOf(TreeSilentError);
        await vi.advanceTimersByTimeAsync(TREE_GED_SILENCE_MS - 1);
        expect(asks).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(asks).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(TREE_GED_SILENCE_MS);
        await out;
        expect(asks).toHaveLength(2);
        const err = await p.then(() => null, (e: unknown) => e as TreeSilentError);
        if (!err) throw new Error('no error');
        expect(err.name).toBe('TimeoutError');
        expect(err.silentMs).toBe(TREE_GED_SILENCE_MS);
        expect(err.asks).toBe(2);
    });

    it('the word stops (the bridge stopped making it): silence from the last word, then the one more ask has it', async () => {
        let words = 3;
        const asks: number[] = [];
        const p = waitForTree(signal => {
            asks.push(Date.now());
            // The bridge finished meanwhile: the second ask gets the file at once.
            return asks.length === 1 ? after(null, () => 'never', signal) : after(10, () => 'tree', signal);
        }, { readState: async () => (words-- > 0 ? { building: true, phase: 'making' } : { building: false }) });
        const out = expect(p).resolves.toBe('tree');
        // Three words (at 5, 10, 15 s): the limit runs from 15 s.
        await vi.advanceTimersByTimeAsync(15_000 + TREE_GED_SILENCE_MS - 1);
        expect(asks).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(100);
        await out;
        expect(asks).toHaveLength(2);
    });

    it('an older bridge (404): no more asking the state, the limit counts the whole ask', async () => {
        const readState = vi.fn(async (): Promise<GedStateRead> => 'unsupported');
        const asks: number[] = [];
        const p = waitForTree(signal => {
            asks.push(Date.now());
            return after(null, () => 'never', signal);
        }, { readState });
        const out = expect(p).rejects.toBeInstanceOf(TreeSilentError);
        await vi.advanceTimersByTimeAsync(2 * TREE_GED_SILENCE_MS);
        await out;
        expect(asks).toHaveLength(2);
        // Once per ask: a 404 ends the asking for that ask and after.
        expect(readState).toHaveBeenCalledTimes(1);
    });

    it('each part of the file that comes is a word too', async () => {
        const p = waitForTree(async (signal, alive) => {
            // 4 minutes of a slow download, a part every 30 s.
            for (let i = 0; i < 8; i++) {
                await after(30_000, () => null, signal);
                alive();
            }
            return 'tree';
        });
        const out = expect(p).resolves.toBe('tree');
        await vi.advanceTimersByTimeAsync(8 * 30_000 + 10);
        await out;
    });

    it('the person\'s Cancel: never asked again', async () => {
        const ctl = new AbortController();
        const asks: number[] = [];
        const p = waitForTree(signal => {
            asks.push(Date.now());
            return after(null, () => 'never', signal);
        }, { signal: ctl.signal });
        const out = expect(p).rejects.toMatchObject({ name: 'AbortError' });
        await vi.advanceTimersByTimeAsync(10_000);
        ctl.abort();
        await out;
        await vi.advanceTimersByTimeAsync(3 * TREE_GED_SILENCE_MS);
        expect(asks).toHaveLength(1);
    });

    it('an error of the ask itself is said at once (no silence: no ask again)', async () => {
        let n = 0;
        const p = waitForTree(async () => {
            n++;
            throw new TypeError('Failed to fetch');
        });
        await expect(p).rejects.toBeInstanceOf(TypeError);
        expect(n).toBe(1);
    });
});

describe('the app\'s loads through a fake bridge', () => {
    let store: Map<string, string>;
    /** How long the fake bridge makes its tree (ms); `tells`: it has ged.building. */
    let bridge: { makesMs: number; tells: boolean; silentFirst?: boolean; started: number | null; asks: string[]; stateAsks: number };
    let ui: typeof import('../ui/research-ui.js');
    let busy: typeof import('../ui/busy.js');

    // The first load of the UI modules transforms their whole import graph (the whole app): on a busy machine that
    // passed the test's 5 s inside the test body (and left a half-evaluated module behind: "before initialization").
    // Done once here with room, as the other tests that load these modules in beforeAll.
    beforeAll(async () => {
        ui = await import('../ui/research-ui.js');
        busy = await import('../ui/busy.js');
    }, 60_000);

    beforeEach(() => {
        store = new Map();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => { store.set(k, v); },
            removeItem: (k: string) => { store.delete(k); },
            key: (i: number) => [...store.keys()][i] ?? null,
            get length() { return store.size; },
        });
        bridge = { makesMs: 0, tells: true, started: null, asks: [], stateAsks: 0 };
        vi.stubGlobal('fetch', vi.fn(async (raw: string, init?: RequestInit) => {
            const url = new URL(raw);
            const signal = init?.signal ?? new AbortController().signal;
            const path = url.pathname.replace(/^\/[0-9a-f]+\//, '');
            if (path === 'status') {
                return new Response(JSON.stringify({ tree: { id: RESEARCH }, head: 'a1b2c3d4e5f6', features: bridge.tells ? ['ged.stale', GED_BUILDING_FEATURE] : ['ged.stale'] }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } });
            }
            if (path === 'ged.state') {
                bridge.stateAsks++;
                if (!bridge.tells) return new Response('{}', { status: 404 });
                const building = bridge.started !== null && Date.now() - bridge.started < bridge.makesMs;
                return new Response(JSON.stringify(building ? { building, phase: 'making', ms: Date.now() - bridge.started! } : { building }), { status: 200 });
            }
            if (path === 'tree.ged') {
                bridge.asks.push(url.search);
                // The bridge makes on when the app stops waiting; a later ask gets the finished file at once.
                if (bridge.started === null) bridge.started = Date.now();
                const left = Math.max(0, bridge.started + bridge.makesMs - Date.now());
                // A bridge that hangs on the first ask and says nothing (a lost connection).
                if (bridge.silentFirst && bridge.asks.length === 1) return after(null, () => new Response(''), signal);
                return after(left, () => new Response(TREE_TEXT, { status: 200 }), signal);
            }
            return new Response('', { status: 404 });
        }));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('the bridge makes the tree for 5 minutes (> the limit): the manual load (and the one after a send) has it at the first ask', async () => {
        const { fetchStatus, fetchGedcomText } = ui;
        await fetchStatus(`${BRIDGE}/status`);
        bridge.makesMs = 5 * 60_000;
        const building = vi.fn();
        const p = fetchGedcomText(GED, { building, progress: () => undefined });
        const out = expect(p).resolves.toContain('Lindqvist');
        await vi.advanceTimersByTimeAsync(bridge.makesMs + 1000);
        await out;
        expect(bridge.asks).toHaveLength(1);
        expect(bridge.stateAsks).toBeGreaterThan(50);
        // The load's progress said "the research is still putting the tree together".
        expect(building).toHaveBeenCalled();
        expect(building.mock.calls[0][0]).toMatchObject({ building: true, phase: 'making' });
    });

    it('following takes the same way (fetchResearchTree, the file asked with stale=1)', async () => {
        const { fetchStatus, fetchResearchTree } = ui;
        await fetchStatus(`${BRIDGE}/status`);
        bridge.makesMs = 4 * 60_000;
        const p = fetchResearchTree(GED, { stale: true });
        const out = expect(p).resolves.toMatchObject({ variant: 'data' });
        await vi.advanceTimersByTimeAsync(bridge.makesMs + 1000);
        await out;
        expect(bridge.asks).toHaveLength(1);
        expect(bridge.asks[0]).toMatch(/[?&]stale=1\b/);
    });

    it('silence on the first ask with no word: asked once more by itself, which has the tree', async () => {
        const { fetchStatus, fetchGedcomText } = ui;
        await fetchStatus(`${BRIDGE}/status`);
        bridge.makesMs = 30_000;
        bridge.silentFirst = true;
        const p = fetchGedcomText(GED);
        const out = expect(p).resolves.toContain('Lindqvist');
        // Its words while it made it (30 s, the last at 25 s), then the silence: the second ask at 25 s + the limit.
        await vi.advanceTimersByTimeAsync(25_000 + TREE_GED_SILENCE_MS - 1000);
        expect(bridge.asks).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(2000);
        await out;
        expect(bridge.asks).toHaveLength(2);
    });

    it('an older bridge making it longer than two limits: two asks, then the error says the silence', async () => {
        const { fetchStatus, fetchGedcomText } = ui;
        const { busyErrFromBridge } = busy;
        bridge.tells = false;
        await fetchStatus(`${BRIDGE}/status`);
        bridge.makesMs = 10 * 60_000;
        const p = fetchGedcomText(GED);
        const out = expect(p).rejects.toBeInstanceOf(TreeSilentError);
        await vi.advanceTimersByTimeAsync(2 * TREE_GED_SILENCE_MS + 1000);
        await out;
        expect(bridge.asks).toHaveLength(2);
        // No feature: the state is never asked.
        expect(bridge.stateAsks).toBe(0);
        const said = busyErrFromBridge(await p.catch(e => e), { timeoutMs: TREE_GED_SILENCE_MS });
        expect(said.kind).toBe('timeout');
        expect(said.text).toContain('120');
        expect(said.text).not.toBe(busyErrFromBridge(new DOMException('x', 'TimeoutError'), { timeoutMs: TREE_GED_SILENCE_MS }).text);
    });
});
