/**
 * Short writes to a busy research (src/bridge-write.ts): a bridge that answers after 20 s or 40 s is waited for and
 * its answer is what is said, "The research is busy" shows from 15 s, a bridge that does not run ends at once as
 * before, and the same write asked again while it is on its way is sent once. Invented data.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    BRIDGE_SLOW_MS, BRIDGE_WRITE_AFTER_MS, BRIDGE_WRITE_MAX_MS, MAIN_GONE_MS,
    bridgeWrite, relayBridgeWrite, resetBridgeWrites, watchBridgeWrites, withinLimit,
} from '../bridge-write.js';
import { postPlacesIdentify, PLACES_WRITE_TIMEOUT_MS } from '../places-bridge.js';
import { HOUSE_WRITE_TIMEOUT_MS, requestHouse } from '../house-bridge.js';
import { HISTORY_WRITE_TIMEOUT_MS, postBridgeMap } from '../history-bridge.js';
import { QUALITY_WRITE_TIMEOUT_MS, postQualityDismiss } from '../quality-bridge.js';
import { postSourceConfirm } from '../source-confirm.js';
import { postBridgeSplit, postBridgeSplitUndo } from '../source-split-bridge.js';

const BASE = 'http://127.0.0.1:5997/0123456789abcdef0123456789abcdef';
const FEATURES = ['places.identify'];

let sent: string[];

/** A bridge that answers after `ms` (never: Infinity); an abort ends the request as the browser does. */
function bridge(ms: number, reply: unknown, status = 200): void {
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => new Promise((resolve, reject) => {
        sent.push(`${url.slice(BASE.length)} ${String(init.body)}`);
        if (Number.isFinite(ms)) setTimeout(() => resolve(new Response(JSON.stringify(reply), { status })), ms);
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T10:00:00Z'));
    resetBridgeWrites();
    sent = [];
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('a write to a busy research', () => {
    for (const s of [20, 40]) {
        it(`an answer after ${s} s is the answer, the research busy from 15 s until it comes`, async () => {
            bridge(s * 1000, { ok: true, queued: 2, skipped: [] });
            const said: [number, boolean][] = [];
            const t0 = Date.now();
            const watch = watchBridgeWrites(slow => said.push([Date.now() - t0, slow]));
            const run = postPlacesIdentify(BASE, { do: 'queue', forms: ['Lhota', 'Jinov'] }, FEATURES);
            const out = withinLimit(run, 16_000, watch);
            await vi.advanceTimersByTimeAsync(s * 1000);
            expect(await out).toMatchObject({ v: { ok: true, queued: 2 } });
            expect(said).toEqual([[BRIDGE_SLOW_MS, true], [s * 1000, false]]);
            watch.stop();
        });
    }

    it('a house request, a region and a duplicate dismissed wait as long', async () => {
        expect([PLACES_WRITE_TIMEOUT_MS, HOUSE_WRITE_TIMEOUT_MS, HISTORY_WRITE_TIMEOUT_MS, QUALITY_WRITE_TIMEOUT_MS])
            .toEqual([BRIDGE_WRITE_MAX_MS, BRIDGE_WRITE_MAX_MS, BRIDGE_WRITE_MAX_MS, BRIDGE_WRITE_MAX_MS]);
        bridge(40_000, { error: 'The research is busy.', code: 'research.busy' }, 503);
        const ends: string[] = [];
        void postBridgeMap(BASE, { place: 'Lhota', regions: [{ id: 'cz-bohemia' }] }, []).then(r => ends.push(r.ok ? 'ok' : r.code));
        await vi.advanceTimersByTimeAsync(39_000);
        expect(ends).toEqual([]);
        await vi.advanceTimersByTimeAsync(1000);
        expect(ends).toEqual(['busy']);
    });

    it('a bridge that does not run ends at once, nothing said about a busy research', async () => {
        vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
        const onSlow = vi.fn();
        const watch = watchBridgeWrites(onSlow);
        const t0 = Date.now();
        const run = postPlacesIdentify(BASE, { do: 'queue', forms: ['Lhota'] }, FEATURES);
        await vi.advanceTimersByTimeAsync(0);
        expect(await run).toMatchObject({ ok: false });
        expect(Date.now()).toBe(t0);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(onSlow).not.toHaveBeenCalled();
        watch.stop();
    });

    it('a bridge that never answers ends at the longest wait', async () => {
        bridge(Infinity, null);
        let end: unknown = null;
        void postPlacesIdentify(BASE, { do: 'queue', forms: ['Lhota'] }, FEATURES).then(r => { end = r; });
        await vi.advanceTimersByTimeAsync(BRIDGE_WRITE_MAX_MS - 1);
        expect(end).toBeNull();
        await vi.advanceTimersByTimeAsync(1);
        expect(end).toMatchObject({ ok: false });
    });
});

describe('the same write asked again', () => {
    it('while it is on its way: one request and one answer; another place, and the same one later: their own', async () => {
        bridge(20_000, { ok: true, queued: 1, skipped: [] });
        const a = postPlacesIdentify(BASE, { do: 'queue', forms: ['Lhota'] }, FEATURES);
        const b = postPlacesIdentify(BASE, { do: 'queue', forms: ['Lhota'] }, FEATURES);
        await vi.advanceTimersByTimeAsync(0);
        expect(sent).toHaveLength(1);
        void postPlacesIdentify(BASE, { do: 'queue', forms: ['Jinov'] }, FEATURES);
        await vi.advanceTimersByTimeAsync(0);
        expect(sent).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(await a).toEqual(await b);
        void postPlacesIdentify(BASE, { do: 'queue', forms: ['Lhota'] }, FEATURES);
        await vi.advanceTimersByTimeAsync(0);
        expect(sent).toHaveLength(3);
    });

    it('a step and its opposite and the step again are three writes', () => {
        const send = vi.fn(() => new Promise<void>(() => { /* on its way */ }));
        void bridgeWrite('u', 'on', send);
        void bridgeWrite('u', 'off', send);
        void bridgeWrite('u', 'on', send);
        expect(send).toHaveBeenCalledTimes(3);
    });
});

describe('withinLimit', () => {
    it('work without a write ends at its limit; what follows a write has a little more', async () => {
        const quiet = watchBridgeWrites(() => undefined);
        const never = new Promise<void>(() => { /* no end */ });
        let end: unknown = null;
        void withinLimit(never, 15_000, quiet).then(r => { end = r; });
        await vi.advanceTimersByTimeAsync(15_000);
        expect(end).toBe('timeout');

        end = null;
        void withinLimit(never, 15_000, quiet).then(r => { end = r; });
        void bridgeWrite('u', 'x', () => new Promise<void>(resolve => { setTimeout(resolve, 30_000); }));
        await vi.advanceTimersByTimeAsync(30_000 + BRIDGE_WRITE_AFTER_MS - 1);
        expect(end).toBeNull();
        await vi.advanceTimersByTimeAsync(1);
        expect(end).toBe('timeout');
        quiet.stop();
    });

    it('a write of the background is nobody\'s', async () => {
        const onSlow = vi.fn();
        const watch = watchBridgeWrites(onSlow);
        bridge(40_000, { ok: true });
        void postQualityDismiss(BASE, { items: [] } as never, ['quality.dismiss']);
        void bridgeWrite('u', 'x', () => new Promise<void>(() => { /* no end */ }), { quiet: true });
        await vi.advanceTimersByTimeAsync(BRIDGE_SLOW_MS);
        expect(watch.pending()).toBe(false);
        expect(onSlow).not.toHaveBeenCalled();
        watch.stop();
    });
});

describe('a satellite\'s write through the main window', () => {
    it('waits for a busy research like the main window', async () => {
        const main = { mainOpen: () => true, ask: vi.fn(() => new Promise(resolve => { setTimeout(() => resolve({ ok: true }), 40_000); })) };
        const out = relayBridgeWrite(main, 'places-queue', { a: 1 });
        await vi.advanceTimersByTimeAsync(40_000);
        expect(await out).toEqual({ ok: true });
    });

    it('ends without an answer when the main window closes meanwhile', async () => {
        let open = true;
        const main = { mainOpen: () => open, ask: vi.fn(() => new Promise(() => { /* no end */ })) };
        let end: unknown = 'waits';
        void relayBridgeWrite(main, 'places-queue', { a: 1 }).then(r => { end = r; });
        await vi.advanceTimersByTimeAsync(20_000);
        expect(end).toBe('waits');
        open = false;
        await vi.advanceTimersByTimeAsync(MAIN_GONE_MS);
        expect(end).toBeNull();
    });
});

describe('POST /houses/request', () => {
    it('answered after 20 s is a request made, not "does not answer"', async () => {
        bridge(20_000, { ok: true, made: true, task: 'T0007' });
        let end: { ok?: boolean; code?: string } | null = null;
        void requestHouse(BASE, 'lhota|5', [], ['house.request'], { bridgeBase: BASE } as never).then(r => { end = r; });
        await vi.advanceTimersByTimeAsync(19_000);
        expect(end).toBeNull();
        await vi.advanceTimersByTimeAsync(1000);
        expect(end).toMatchObject({ ok: true });
    });
});

describe('confirming a source and splitting locations wait for a busy research', () => {
    it.each([
        ['confirm', () => postSourceConfirm(BASE, { source: 'S0042', txt: 'a1b2', confirm: true }, ['sources.confirm'])],
        ['split', () => postBridgeSplit(BASE, '0123456789abcdef')],
        ['undo', () => postBridgeSplitUndo(BASE, '20261111101500-a1b2c3')],
    ] as const)('%s: an answer after 40 s is the answer, asked twice sent once, the limit still ends it', async (_name, send) => {
        bridge(40_000, {}, 503);
        const ends: { ok: boolean; code?: string }[] = [];
        void send().then(r => ends.push(r));
        void send().then(r => ends.push(r));
        await vi.advanceTimersByTimeAsync(39_000);
        expect(ends).toEqual([]);
        await vi.advanceTimersByTimeAsync(1000);
        expect(ends.map(r => r.code)).toEqual(['busy', 'busy']);
        expect(sent).toHaveLength(1);

        bridge(Infinity, {});
        void send().then(r => ends.push(r));
        await vi.advanceTimersByTimeAsync(BRIDGE_WRITE_MAX_MS);
        expect(ends[2]).toMatchObject({ ok: false, code: 'network' });
    });
});
