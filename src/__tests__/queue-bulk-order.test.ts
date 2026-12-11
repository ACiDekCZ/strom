/**
 * The Queue's selection written (spec 180 K1.4–K1.6) against a fake research whose rule is the real one: "Do next"
 * puts the task chosen last first. Without `queue.bulk` the app writes the tasks one by one from the last of the
 * list to the first, so they end in the list's order; Stop leaves the rest; a silent bridge leaves the rest to try
 * again; Undo puts them back in the reverse order. With `queue.bulk`: one POST in the list's order, and Undo is one
 * restore with each task's `was` (a state with its until and reason too). Invented tasks only (rod Fíškovi).
 */

import { describe, it, expect } from 'vitest';
import {
    queueBulkWriteOrder, queueBulkWrittenOf, readQueueBulkAnswer, runQueueBulkWrites, sanitizeQueueBulkRequest, undoQueueBulkWrites,
    type QueueBulkBefore, type QueueBulkDone, type QueueBulkRequest, type QueueBulkWas, type QueueBulkWritten,
} from '../research-queue-bulk.js';

interface FakeTask { id: string; own?: 'next' | 'last'; at?: number; state: 'open' | 'parked' | 'dropped'; until?: string; reason?: string; by?: string }

/** A research's queue with the real rule: own=next tasks first, the one chosen last on top; then the default order. */
class FakeResearch {
    tasks: FakeTask[];
    clock = 100;
    writes: QueueBulkRequest[] = [];
    head = 0;
    /** The bridge goes silent after this many writes (null: never). */
    silentAfter: number | null = null;
    /** Tasks the research refuses (at work). */
    doing = new Set<string>();
    constructor(n: number) {
        this.tasks = Array.from({ length: n }, (_, i) => ({ id: `T${String(i + 1).padStart(4, '0')}`, state: 'open' as const }));
    }
    order(): string[] {
        const open = this.tasks.filter(t => t.state === 'open');
        const next = open.filter(t => t.own === 'next').sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
        const plain = open.filter(t => !t.own);
        const last = open.filter(t => t.own === 'last').sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
        return [...next, ...plain, ...last].map(t => t.id);
    }
    private wasOf(t: FakeTask, what: string): QueueBulkWas {
        if (what === 'park' || what === 'drop' || what === 'wake') {
            return { state: t.state, ...(t.until ? { until: t.until } : {}), ...(t.reason ? { reason: t.reason } : {}), ...(t.by ? { by: t.by as QueueBulkWas['by'] } : {}) };
        }
        return { ...(t.own ? { own: t.own } : {}), ...(t.at !== undefined ? { at: `2026-12-11T10:00:${String(t.at % 60).padStart(2, '0')}Z` } : {}) };
    }
    write = async (req: QueueBulkRequest): Promise<QueueBulkWritten> => {
        this.writes.push(req);
        if (this.silentAfter !== null && this.writes.length > this.silentAfter) {
            return { ok: false, code: 'network', status: 0, errorCode: '', retryAfter: null, reason: '' };
        }
        const done: QueueBulkDone[] = [];
        const skipped: { task: string; code: string }[] = [];
        if (req.do === 'restore') {
            for (const w of req.was) {
                const t = this.tasks.find(x => x.id === w.task)!;
                if (w.state !== undefined) {
                    t.state = w.state as FakeTask['state'];
                    t.until = w.until;
                    t.reason = w.reason;
                    t.by = w.by;
                } else {
                    t.own = w.own;
                    t.at = w.at ? Number(w.at.slice(17, 19)) : undefined;
                    if (!w.own) delete t.at;
                }
                done.push({ task: t.id, state: t.state, was: null });
            }
        } else {
            // Do next of several at once: the first of the array on top, all before the earlier ones.
            const n = req.tasks.length;
            req.tasks.forEach((id, i) => {
                const t = this.tasks.find(x => x.id === id)!;
                if (this.doing.has(id)) {
                    skipped.push({ task: id, code: 'queue.doing' });
                    return;
                }
                const was = this.wasOf(t, req.do);
                if (req.do === 'next' || req.do === 'last') {
                    t.own = req.do;
                    t.at = req.do === 'next' ? this.clock + (n - i) : this.clock + i;
                } else if (req.do === 'default') {
                    delete t.own;
                    delete t.at;
                } else if (req.do === 'park') {
                    t.state = 'parked';
                    t.until = '2026-12-20';
                    t.reason = 'Archiv Fíškových zavřen';
                    t.by = 'app';
                } else if (req.do === 'drop') t.state = 'dropped';
                else {
                    t.state = 'open';
                    delete t.until;
                    delete t.reason;
                    delete t.by;
                }
                done.push({ task: id, state: t.state, was });
            });
            this.clock += n + 1;
        }
        this.head++;
        return { ok: true, head: `h${this.head}`, done, skipped };
    };
}

const noSleep = async (): Promise<void> => {};
const beforeOf = (r: FakeResearch, ids: readonly string[]): Map<string, QueueBulkBefore> => new Map(ids.map(id => {
    const t = r.tasks.find(x => x.id === id)!;
    return [id, { state: t.state === 'parked' ? 'parked' : 'next', ...(t.own ? { own: t.own } : {}) }];
}));

describe('Do next without queue.bulk: one by one, from the last', () => {
    it('writes the last of the list first, so the tasks end in the list order, before the earlier ones', async () => {
        const r = new FakeResearch(12);
        // An earlier "Do next" stays after the new ones.
        await r.write({ do: 'next', tasks: ['T0012'] });
        r.writes = [];
        const picked = ['T0001', 'T0003', 'T0005', 'T0007', 'T0009', 'T0002', 'T0004', 'T0006', 'T0008', 'T0010'];
        expect(queueBulkWriteOrder('next', picked, false)).toEqual([...picked].reverse());
        const before = beforeOf(r, picked);
        const was = r.order();
        const out = await runQueueBulkWrites('next', picked, { bulk: false, write: r.write, sleep: noSleep });
        expect(r.writes.map(w => (w.do === 'restore' ? '' : w.tasks.join()))).toEqual([...picked].reverse());
        expect(out.done).toHaveLength(10);
        expect(r.order().slice(0, 11)).toEqual([...picked, 'T0012']);
        // Undo: each one back, in the reverse order of the writes (the first written last).
        r.writes = [];
        const undone = await undoQueueBulkWrites(out, before, { bulk: false, write: r.write, sleep: noSleep });
        expect(undone).toMatchObject({ undone: 10, of: 10, failed: [] });
        expect(r.writes.map(w => (w.do === 'restore' ? w.was[0].task : w.tasks[0]))).toEqual(picked);
        expect(r.order()).toEqual(was);
    });

    it('Stop: the tasks after the one being written are left', async () => {
        const r = new FakeResearch(6);
        let n = 0;
        const out = await runQueueBulkWrites('park', ['T0001', 'T0002', 'T0003', 'T0004'], {
            bulk: false, write: r.write, sleep: noSleep, stopped: () => ++n > 2,
        });
        expect(out.stopped).toBe(true);
        expect(out.done.map(d => d.task)).toEqual(['T0001', 'T0002']);
        expect(out.left).toEqual(['T0003', 'T0004']);
    });

    it('a silent bridge: the rest left to try again, nothing lost', async () => {
        const r = new FakeResearch(6);
        r.silentAfter = 2;
        const out = await runQueueBulkWrites('next', ['T0001', 'T0002', 'T0003', 'T0004', 'T0005'], { bulk: false, write: r.write, sleep: noSleep });
        expect(out.lost).toBe(true);
        expect(out.done.map(d => d.task)).toEqual(['T0005', 'T0004']);
        expect(out.left).toEqual(['T0003', 'T0002', 'T0001']);
    });

    it('a busy research is waited for (retryAfter), the same task written again', async () => {
        const r = new FakeResearch(3);
        let busy = 1;
        const waits: number[] = [];
        const write = async (req: QueueBulkRequest): Promise<QueueBulkWritten> => busy-- > 0
            ? { ok: false, code: 'busy', status: 503, errorCode: 'research.busy', retryAfter: 2, reason: '' } : r.write(req);
        const out = await runQueueBulkWrites('last', ['T0001', 'T0002'], { bulk: false, write, sleep: async ms => { waits.push(ms); } });
        expect(waits).toEqual([2000]);
        expect(out.done.map(d => d.task)).toEqual(['T0001', 'T0002']);
    });

    it('a task at work is skipped, the others written; a state undone by the opposite action', async () => {
        const r = new FakeResearch(4);
        r.doing.add('T0002');
        const out = await runQueueBulkWrites('park', ['T0001', 'T0002', 'T0003'], { bulk: false, write: r.write, sleep: noSleep });
        expect(out.done.map(d => d.task)).toEqual(['T0001', 'T0003']);
        expect(out.skipped).toEqual([{ task: 'T0002', code: 'queue.doing' }]);
        r.writes = [];
        await undoQueueBulkWrites(out, beforeOf(r, ['T0001', 'T0003']), { bulk: false, write: r.write, sleep: noSleep });
        expect(r.writes).toEqual([{ do: 'wake', tasks: ['T0003'] }, { do: 'wake', tasks: ['T0001'] }]);
    });
});

describe('with queue.bulk: one POST, one restore', () => {
    it('sends the tasks in the list order once; the research puts them first in that order', async () => {
        const r = new FakeResearch(12);
        await r.write({ do: 'next', tasks: ['T0012'] });
        r.writes = [];
        const picked = ['T0004', 'T0001', 'T0009', 'T0002'];
        const was = r.order();
        const out = await runQueueBulkWrites('next', picked, { bulk: true, write: r.write, sleep: noSleep });
        expect(r.writes).toEqual([{ do: 'next', tasks: picked }]);
        expect(r.order().slice(0, 5)).toEqual([...picked, 'T0012']);
        r.writes = [];
        const undone = await undoQueueBulkWrites(out, beforeOf(r, picked), { bulk: true, write: r.write, sleep: noSleep });
        expect(undone).toMatchObject({ undone: 4, failed: [] });
        expect(r.writes).toHaveLength(1);
        expect(r.writes[0].do).toBe('restore');
        expect(r.order()).toEqual(was);
    });

    it('Undo of a state is one restore with each task\'s state, until and reason', async () => {
        const r = new FakeResearch(5);
        // T0002 parked earlier with its own date and reason; T0003 open.
        Object.assign(r.tasks[1], { state: 'parked', until: '2027-01-05', reason: 'Čeká na matriku Fíškových', by: 'agent' });
        const woke = await runQueueBulkWrites('wake', ['T0002'], { bulk: true, write: r.write, sleep: noSleep });
        const parked = await runQueueBulkWrites('park', ['T0001', 'T0003'], { bulk: true, write: r.write, sleep: noSleep });
        r.writes = [];
        await undoQueueBulkWrites(parked, new Map(), { bulk: true, write: r.write, sleep: noSleep });
        await undoQueueBulkWrites(woke, new Map(), { bulk: true, write: r.write, sleep: noSleep });
        expect(r.writes).toEqual([
            { do: 'restore', was: [{ task: 'T0001', state: 'open' }, { task: 'T0003', state: 'open' }] },
            { do: 'restore', was: [{ task: 'T0002', state: 'parked', until: '2027-01-05', reason: 'Čeká na matriku Fíškových', by: 'agent' }] },
        ]);
        expect(r.tasks.slice(0, 3).map(t => t.state)).toEqual(['open', 'parked', 'open']);
        expect(r.tasks[1]).toMatchObject({ until: '2027-01-05', reason: 'Čeká na matriku Fíškových' });
    });

    it('a partial refusal: only the refused named, a task the answer forgot is not taken as written', async () => {
        const r = new FakeResearch(5);
        r.doing.add('T0003');
        const forgetful = async (req: QueueBulkRequest): Promise<QueueBulkWritten> => {
            const a = await r.write(req);
            return a.ok ? { ...a, done: a.done.filter(d => d.task !== 'T0004') } : a;
        };
        const out = await runQueueBulkWrites('last', ['T0001', 'T0003', 'T0004'], { bulk: true, write: forgetful, sleep: noSleep });
        expect(out.done.map(d => d.task)).toEqual(['T0001']);
        expect(out.skipped.map(s => s.task)).toEqual(['T0003']);
        expect(out.failed.map(f => f.task)).toEqual(['T0004']);
    });

    it('more than 500 go in parts of 500, in order', async () => {
        const r = new FakeResearch(620);
        const picked = r.tasks.map(t => t.id);
        await runQueueBulkWrites('last', picked, { bulk: true, write: r.write, sleep: noSleep });
        expect(r.writes.map(w => (w.do === 'restore' ? 0 : w.tasks.length))).toEqual([500, 120]);
    });
});

describe('what goes over the wire', () => {
    it('a request is checked (do, 1–500 IDs, each was), the answer read', () => {
        expect(sanitizeQueueBulkRequest({ do: 'next', tasks: ['T1', 'T0002'] })).toEqual({ do: 'next', tasks: ['T1', 'T0002'] });
        expect(sanitizeQueueBulkRequest({ do: 'first', tasks: ['T1'] })).toBeNull();
        expect(sanitizeQueueBulkRequest({ do: 'next', tasks: [] })).toBeNull();
        expect(sanitizeQueueBulkRequest({ do: 'next', tasks: ['../x'] })).toBeNull();
        expect(sanitizeQueueBulkRequest({ do: 'next', tasks: Array.from({ length: 501 }, (_, i) => `T${i + 1}`) })).toBeNull();
        expect(sanitizeQueueBulkRequest({ do: 'restore', was: [{ task: 'T1', state: 'parked', until: '2027-01-05' }] }))
            .toEqual({ do: 'restore', was: [{ task: 'T1', state: 'parked', until: '2027-01-05' }] });
        const at = '2026-12-11T10:00:00Z';
        expect(readQueueBulkAnswer({ done: [{ task: 'T1', state: 'open', was: { own: 'last', at } }], skipped: [{ task: 'T2', code: 'queue.doing' }] }))
            .toEqual({ done: [{ task: 'T1', state: 'open', was: { own: 'last', at } }], skipped: [{ task: 'T2', code: 'queue.doing' }] });
        // A place without its moment is not one to take back.
        expect(readQueueBulkAnswer({ done: [{ task: 'T1', state: 'open', was: { own: 'last' } }], skipped: [] })?.done[0].was).toBeNull();
    });

    it('the main window\'s answer to the overview\'s own window is checked again', () => {
        expect(queueBulkWrittenOf({ ok: true, head: 'h1', done: [{ task: 'T1', state: 'open', was: null }], skipped: [] }))
            .toEqual({ ok: true, head: 'h1', done: [{ task: 'T1', state: 'open', was: null }], skipped: [] });
        expect(queueBulkWrittenOf({ ok: false, code: 'busy', status: 503, errorCode: 'research.busy', retryAfter: 3, reason: '' }))
            .toMatchObject({ ok: false, code: 'busy', retryAfter: 3 });
        expect(queueBulkWrittenOf(null)).toMatchObject({ ok: false, code: 'network' });
        expect(queueBulkWrittenOf({ ok: false, code: 'no-such' })).toMatchObject({ ok: false, code: 'network' });
    });
});
