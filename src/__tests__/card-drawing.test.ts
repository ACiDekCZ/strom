/**
 * The cards of a large tree drawn in parts (src/card-drawing.ts): what is on
 * the screen first, then nearest the view, what a pan brought before the
 * rest; whoever asks for a card has it at once; a drawing replaced or
 * cancelled never draws again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    BATCH_MS, CardDrawing, CardDrawingHost, cancelCardDrawing, cardViewMoved, cardsDrawn, cardsWaiting,
    ensureAllCards, ensureCard, nextBatchCount, waitingCardBoxes,
} from '../card-drawing.js';
import type { PersonId } from '../types.js';

const id = (n: number): PersonId => `p${n}` as PersonId;
const many = (n: number): PersonId[] => Array.from({ length: n }, (_, i) => id(i));

let listeners: Map<string, Set<(e: unknown) => void>>;
let doc: { hidden: boolean; activeElement: unknown };
const fire = (type: string, e: unknown = {}): void => { for (const f of [...(listeners.get(type) ?? [])]) f(e); };
const listening = (): number => [...listeners.values()].reduce((n, s) => n + s.size, 0);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    listeners = new Map();
    const target = {
        addEventListener: (t: string, f: (e: unknown) => void) => { listeners.set(t, (listeners.get(t) ?? new Set()).add(f)); },
        removeEventListener: (t: string, f: (e: unknown) => void) => { listeners.get(t)?.delete(f); },
    };
    doc = Object.assign({ hidden: false, activeElement: null }, target);
    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', target);
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 16));
    vi.stubGlobal('cancelAnimationFrame', (h: ReturnType<typeof setTimeout>) => clearTimeout(h));
});
afterEach(() => {
    cancelCardDrawing();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

/** A row of people, each costing `costMs` and every batch `fixedMs`; the view shows `seen` of them from `at`. */
function row(n: number, o: { costMs?: number; fixedMs?: number; seen?: number; whole?: boolean } = {}) {
    const state = { at: 0, batches: [] as PersonId[][], finished: 0 };
    const seen = o.seen ?? 5;
    const num = (p: PersonId): number => Number(p.slice(1));
    const host: CardDrawingHost = {
        order: many(n),
        draw: ids => { state.batches.push([...ids]); now += (o.fixedMs ?? 0) + (o.costMs ?? 1) * ids.length; },
        onScreen: w => many(n).slice(state.at, state.at + seen).filter(p => w.has(p)),
        nearest: w => [...w].sort((a, b) => Math.abs(num(a) - state.at) - Math.abs(num(b) - state.at)),
        box: p => ({ left: num(p) * 10, top: 0, width: 8, height: 4 }),
        finished: () => { state.finished++; },
        wholeFirstFrame: o.whole ?? true,
    };
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    return { state, drawing: new CardDrawing(host), drawn: () => state.batches.flat(), pass: (ms: number) => { now += ms; } };
}

describe('how many cards a batch takes', () => {
    it('starts small, grows at most twice, stays within its bounds', () => {
        expect(nextBatchCount(0, 0, BATCH_MS)).toBe(8);
        expect(nextBatchCount(8, 1, BATCH_MS)).toBe(16);
        expect(nextBatchCount(100, 1, BATCH_MS)).toBe(120);
        expect(nextBatchCount(20, 2 * BATCH_MS, BATCH_MS)).toBe(10);
        expect(nextBatchCount(8, 100 * BATCH_MS, BATCH_MS)).toBe(4);
        expect(nextBatchCount(8, 100 * BATCH_MS, BATCH_MS, 28)).toBe(28);
    });

    it('a page where every batch is slow: the batches stay few, they never shrink to a handful', async () => {
        const t = row(2730, { costMs: 0.1, fixedMs: 400 });
        t.drawing.start();
        await vi.runAllTimersAsync();
        expect(t.drawn()).toHaveLength(2730);
        expect(t.state.batches.length).toBeLessThan(110);
    });
});

describe('a drawing in parts', () => {
    it('draws nothing before the frame, the screen in it, then everybody once, nearest first', async () => {
        const t = row(60);
        t.drawing.start();
        expect(t.drawn()).toEqual([]);
        expect(waitingCardBoxes()).toHaveLength(60);
        await vi.advanceTimersToNextTimerAsync();
        expect(t.state.batches[0]).toEqual(many(5));
        await vi.runAllTimersAsync();
        expect(t.drawn()).toEqual(many(60));
        expect(t.state.batches.length).toBeGreaterThan(3);
        expect(t.state.finished).toBe(1);
        expect(cardsWaiting()).toBe(false);
        expect(listening()).toBe(0);
    });

    it('what a pan brought on the screen goes before the rest', async () => {
        const t = row(400);
        t.drawing.start();
        await vi.advanceTimersToNextTimerAsync();
        t.state.at = 300;
        cardViewMoved();
        const before = t.state.batches.length;
        await vi.advanceTimersToNextTimerAsync();
        expect(t.state.batches[before][0]).toBe(id(300));
    });

    it('the first frame of the very first drawing ends after about two batches', async () => {
        const t = row(300, { costMs: 20, seen: 200, whole: false });
        t.drawing.start();
        await vi.advanceTimersToNextTimerAsync();
        expect(t.drawn().length).toBeGreaterThan(0);
        expect(t.drawn().length).toBeLessThan(20);
        expect(cardsWaiting()).toBe(true);
    });

    it('a card asked for is drawn at once and never twice', async () => {
        const t = row(60);
        t.drawing.start();
        ensureCard(id(42));
        ensureCard(id(42));
        ensureCard('nobody');
        ensureCard(null);
        expect(t.drawn()).toEqual([id(42)]);
        await vi.runAllTimersAsync();
        expect([...t.drawn()].sort()).toEqual([...many(60)].sort());
    });

    it('a card asked for from within a batch does not end the drawing early', () => {
        const t = row(3);
        const host = (t.drawing as unknown as { host: CardDrawingHost }).host;
        const draw = host.draw;
        host.draw = ids => { draw(ids); if (ids.includes(id(0))) ensureAllCards(); };
        t.drawing.start();
        ensureCard(id(0));
        expect(t.drawn()).toEqual(many(3));
        expect(t.state.finished).toBe(1);
        expect(cardsWaiting()).toBe(false);
    });

    it.each([
        ['everything asked for', () => ensureAllCards()],
        ['the browser prints', () => fire('beforeprint')],
        ['the page goes to the background', () => { doc.hidden = true; fire('visibilitychange'); }],
    ])('%s: all of it at once', async (_name, act) => {
        const t = row(60);
        t.drawing.start();
        await vi.advanceTimersToNextTimerAsync();
        act();
        expect(new Set(t.drawn()).size).toBe(60);
        expect(t.state.finished).toBe(1);
        const n = t.state.batches.length;
        await vi.runAllTimersAsync();
        expect(t.state.batches).toHaveLength(n);
    });

    it('Tab: the neighbours of the focused card are there before the browser looks for them', () => {
        const t = row(60);
        t.drawing.start();
        doc.activeElement = { closest: () => ({ dataset: { id: 'p30' } }) };
        fire('keydown', { key: 'a' });
        expect(t.drawn()).toEqual([]);
        fire('keydown', { key: 'Tab' });
        expect(t.drawn()).toEqual([id(0), id(59), id(29), id(31)]);
    });

    it('cancelled: what waited is never drawn, and whoever waits is told', async () => {
        const t = row(60);
        t.drawing.start();
        await vi.advanceTimersToNextTimerAsync();
        const n = t.drawn().length;
        const done = cardsDrawn();
        cancelCardDrawing();
        ensureAllCards();
        cardViewMoved();
        await vi.runAllTimersAsync();
        await done;
        expect(t.drawn()).toHaveLength(n);
        expect(t.state.finished).toBe(0);
        expect(listening()).toBe(0);
    });

    it('replaced: only the new one goes on, and cardsDrawn waits for it', async () => {
        const a = row(60), b = row(30);
        a.drawing.start();
        await vi.advanceTimersToNextTimerAsync();
        const n = a.drawn().length;
        let told = false;
        void cardsDrawn().then(() => { told = true; });
        b.drawing.start();
        await vi.advanceTimersByTimeAsync(1);
        expect(told).toBe(false);
        await vi.runAllTimersAsync();
        expect(told).toBe(true);
        expect(a.drawn()).toHaveLength(n);
        expect(b.drawn()).toHaveLength(30);
    });
});
