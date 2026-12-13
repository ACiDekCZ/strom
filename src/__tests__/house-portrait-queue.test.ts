/**
 * The background queue of houses' automatic portraits (spec 145 T14 §3, D2): one job at a time, at most five
 * starts a minute, a key once only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutoPortraitQueue } from '../house-portrait-queue.js';

describe('automatic portraits queue', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 11, 13, 10, 0, 0));
    });
    afterEach(() => { vi.useRealTimers(); });

    it('runs one job at a time and at most five a minute', async () => {
        const q = createAutoPortraitQueue();
        const started: string[] = [];
        let running = 0;
        let most = 0;
        for (let i = 0; i < 7; i++) {
            q.add(`h${i}`, async () => {
                started.push(`h${i}`);
                running++;
                most = Math.max(most, running);
                await new Promise(r => setTimeout(r, 1000));
                running--;
            });
        }
        await vi.advanceTimersByTimeAsync(10_000);
        expect(started).toEqual(['h0', 'h1', 'h2', 'h3', 'h4']);
        expect(most).toBe(1);
        // The sixth waits for the window of the first start (10:00:00 + 60 s).
        await vi.advanceTimersByTimeAsync(49_000);
        expect(started).toHaveLength(5);
        await vi.advanceTimersByTimeAsync(1_100);
        expect(started).toEqual(['h0', 'h1', 'h2', 'h3', 'h4', 'h5']);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(started).toHaveLength(7);
        expect(q.size()).toBe(0);
    });

    it('a key queued or running is not added twice; after its end it can come again', async () => {
        const q = createAutoPortraitQueue();
        const run = vi.fn(() => new Promise<void>(r => setTimeout(r, 500)));
        expect(q.add('belokamen|16|sha', run)).toBe(true);
        expect(q.add('belokamen|16|sha', run)).toBe(false);
        await vi.advanceTimersByTimeAsync(600);
        expect(run).toHaveBeenCalledTimes(1);
        expect(q.add('belokamen|16|sha', run)).toBe(true);
        await vi.advanceTimersByTimeAsync(600);
        expect(run).toHaveBeenCalledTimes(2);
    });

    it('a failing job does not stop the queue; clear drops what waits', async () => {
        const q = createAutoPortraitQueue({ perMinute: 1 });
        const done: string[] = [];
        q.add('a', async () => { throw new Error('no picture'); });
        q.add('b', async () => { done.push('b'); });
        q.add('c', async () => { done.push('c'); });
        await vi.advanceTimersByTimeAsync(60_100);
        expect(done).toEqual(['b']);
        q.clear();
        await vi.advanceTimersByTimeAsync(120_000);
        expect(done).toEqual(['b']);
        expect(q.size()).toBe(0);
    });
});
