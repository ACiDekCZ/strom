/** An action of a handover without an answer: what the research says once it is back (spec 201). */
import { describe, expect, it, vi } from 'vitest';
import { LOST_ASIDE_MAX, lostJob, lostOutcome, tookBack } from '../handover-lost.js';
import type { HandoverJob, LiveHandover } from '../task-handover.js';

const later = async (): Promise<void> => undefined;
/** The answers in turn, the last one repeated. */
const reads = (...said: (string | null)[]) => vi.fn(async () => (said.length > 1 ? said.shift()! : said[0]!));
const ask = (read: () => Promise<string | null>, over = {}) => lostOutcome({ read, landed: s => s === 'here', on: () => true, watched: () => true, later, ...over });

describe('how an action without an answer ended', () => {
    it('no answer says nothing; the first answer that has it is the truth', async () => {
        const read = reads(null, null, null, 'here');
        expect(await ask(read)).toEqual({ said: 'here' });
        expect(read).toHaveBeenCalledTimes(4);
    });
    it('nothing of it only after two answers in a row: it may still be under way', async () => {
        expect(await ask(reads('no', 'here'))).toEqual({ said: 'here' });
        expect(await ask(reads('no', null, 'no', 'here'))).toEqual({ said: 'here' });
        expect(await ask(reads('no', 'no', 'here'))).toBe('none');
    });
    it('asked for again meanwhile: this look ends; nobody looking: it ends in time', async () => {
        let on = true;
        const read = vi.fn(async () => { on = false; return 'here'; });
        expect(await ask(read, { on: () => on })).toBeNull();
        const quiet = reads(null);
        expect(await ask(quiet, { watched: () => false })).toBeNull();
        expect(quiet).toHaveBeenCalledTimes(LOST_ASIDE_MAX);
    });
    it('the work: of these tasks, of this kind, not one known before', () => {
        const job = (id: string, kind: HandoverJob['kind'], tasks: string[]): HandoverJob => ({ id, kind, tasks, state: 'done', cancel: false });
        const h = { jobs: [job('ho-1', 'hand', ['T0042']), job('ho-2', 'return', ['T0042']), job('ho-3', 'hand', ['T0042', 'T0045']), job('ho-4', 'hand', ['T0042'])] } as unknown as LiveHandover;
        expect(lostJob(h, ['hand'], ['T0042'], new Set(['ho-1']))?.id).toBe('ho-4');
        expect(lostJob(h, ['hand'], ['T0045', 'T0042'], new Set())?.id).toBe('ho-3');
        expect(lostJob(h, ['return'], ['T0042'], new Set(['ho-2']))).toBeNull();
        expect(lostJob(undefined, ['hand'], ['T0042'], new Set())).toBeNull();
    });
    it('a part taken back: only the tasks asked for are looked at', () => {
        const h = { handed: { T0042: { handover: 'h-1' }, T0045: { handover: 'h-1' }, T0050: { handover: 'h-2' } } } as unknown as LiveHandover;
        expect(tookBack(h, 'h-1')).toBe(false);
        expect(tookBack(h, 'h-1', ['T0047'])).toBe(true);
        expect(tookBack(h, 'h-1', ['T0045', 'T0047'])).toBe(false);
        expect(tookBack(h, 'h-3')).toBe(true);
        expect(tookBack(undefined, 'h-3')).toBe(false);
    });
});
