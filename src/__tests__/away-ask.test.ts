import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askWhileAway, AWAY_RETRY_MS, READ_AWAY } from '../windows/away-ask.js';

/** A window's read asked of the main one while that reloads or connects to the research again. */
describe('askWhileAway', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    const run = async (answers: unknown[], again: () => boolean = () => true, waitMs = 5000) => {
        const ask = vi.fn(async () => (answers.length > 1 ? answers.shift() : answers[0]));
        const got = askWhileAway(ask, waitMs, again);
        await vi.advanceTimersByTimeAsync(waitMs + AWAY_RETRY_MS);
        return { answer: await got, asked: ask.mock.calls.length };
    };

    it('an answer at once: asked once, a refusal of the research too', async () => {
        expect(await run([{ ok: true }])).toEqual({ answer: { ok: true }, asked: 1 });
        expect(await run([{ ok: false, code: 'failed' }])).toEqual({ answer: { ok: false, code: 'failed' }, asked: 1 });
    });

    it('not now, and no answer at all: asked again until there is one', async () => {
        expect(await run([null, READ_AWAY, READ_AWAY, { ok: true }])).toEqual({ answer: { ok: true }, asked: 4 });
    });

    it('never longer than it may wait', async () => {
        const r = await run([READ_AWAY]);
        expect(r.answer).toEqual(READ_AWAY);
        expect(r.asked).toBeLessThanOrEqual(10);
    });

    it('the main window closed or its research gone: not asked again', async () => {
        expect(await run([null, { ok: true }], () => false)).toEqual({ answer: null, asked: 1 });
    });
});
