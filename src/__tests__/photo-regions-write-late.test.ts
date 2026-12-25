/**
 * Who is in a frame of a research's photo, written when the research answers late (point 8 of the check of
 * spec 188): a write with no answer in time is decided by the research's list asked after it (written → done,
 * not written → sent once more on its version, no answer → wait while patient), "failed" only when it plainly
 * did not get written; the frame shown at once while its write goes on, taken back when refused.
 * A fake bridge; invented data.
 */

import { describe, it, expect } from 'vitest';
import { regionsAssigned, regionsEditIn, regionsUnassign, regionsWriteStep, saveMaterialRegions, type MaterialRegion } from '../materials.js';
import {
    regionWriteNote, regionsShown, regionsWriteBegins, regionsWriteDone, regionsWriteFailed, regionsWriteFailures, resetRegionsPendingForTests,
} from '../ui/photo-regions-pending.js';
import { regionEditBetween } from '../photo-regions.js';
import type { PersonId, PhotoRegion } from '../types.js';

const BASE = 'http://127.0.0.1:5998/0123456789abcdef0123456789abcdef';
const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const SHA = 'b'.repeat(64);

const frame = (id: string, over: Partial<MaterialRegion> = {}): MaterialRegion =>
    ({ id, x: 0.1, y: 0.2, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed', ...over });
const file = (over: Record<string, unknown> = {}) =>
    ({ id: 'I0007', sha: SHA, name: 'rodina-1931.jpg', mime: 'image/jpeg', persons: ['P0001'], batch: 'davka-1', ...over });

const before = [frame('r1')];
const after = [frame('r1', { personId: 'P0004' })];

describe('regionsWriteStep: what a write with no answer does next', () => {
    const now = (regions: MaterialRegion[], regionsVersion = 'aaaaaaaaaaaa') => ({ regions, regionsVersion });

    it('the action in the research\'s list: done (also with the research\'s own rounding and an agent\'s proposal beside)', () => {
        const theirs = [frame('r1', { personId: 'P0004', x: 0.1000004, by: 'agent' }), frame('ra1', { by: 'agent', state: 'proposal' })];
        expect(regionsEditIn(before, after, theirs)).toBe(true);
        expect(regionsWriteStep({ before, after, now: now(theirs), resent: false, patient: true })).toEqual({ do: 'done' });
    });
    it('not there: sent once more on the research\'s list and version; not there after that: failed', () => {
        const theirs = [frame('r1'), frame('ra1', { by: 'agent', state: 'proposal' })];
        expect(regionsWriteStep({ before, after, now: now(theirs, 'bbbbbbbbbbbb'), resent: false, patient: true }))
            .toEqual({ do: 'send', regions: [frame('r1', { personId: 'P0004' }), frame('ra1', { by: 'agent', state: 'proposal' })], base: 'bbbbbbbbbbbb' });
        expect(regionsWriteStep({ before, after, now: now(theirs), resent: true, patient: true })).toEqual({ do: 'fail' });
    });
    it('another person in the frame, a frame not taken away: not written', () => {
        expect(regionsEditIn(before, after, [frame('r1', { personId: 'P0009' })])).toBe(false);
        expect(regionsEditIn([frame('r1'), frame('r2')], [frame('r1')], [frame('r1'), frame('r2')])).toBe(false);
        expect(regionsEditIn([frame('r1'), frame('r2')], [frame('r1')], [frame('r1')])).toBe(true);
    });
    it('a house in the frame', () => {
        const h0 = [frame('r1', { kind: 'house' })];
        const h1 = [frame('r1', { kind: 'house', houseId: 'A0003' })];
        expect(regionsEditIn(h0, h1, h1)).toBe(true);
        expect(regionsEditIn(h0, h1, h0)).toBe(false);
    });
    it('no answer to the asking: wait while patient, else failed; the file gone: failed', () => {
        expect(regionsWriteStep({ before, after, now: 'unreachable', resent: false, patient: true })).toEqual({ do: 'wait' });
        expect(regionsWriteStep({ before, after, now: 'unreachable', resent: true, patient: true })).toEqual({ do: 'wait' });
        expect(regionsWriteStep({ before, after, now: 'unreachable', resent: false, patient: false })).toEqual({ do: 'fail' });
        expect(regionsWriteStep({ before, after, now: 'gone', resent: false, patient: true })).toEqual({ do: 'fail' });
    });
});

type Answer = [number, unknown] | 'late' | 'down';

/** A bridge answering in turn; 'late' never answers (the app gives up), 'down' refuses the connection. */
function bridge(answers: Answer[]) {
    const calls: { method: string; url: string; body: Record<string, unknown> | null }[] = [];
    const impl = (url: string, init?: RequestInit) => {
        calls.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : null });
        const next = answers.shift();
        if (!next || next === 'down') return Promise.reject(new TypeError('Failed to fetch'));
        if (next === 'late') {
            return new Promise<Response>((_, reject) => {
                init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
            });
        }
        return Promise.resolve(new Response(JSON.stringify(next[1]), { status: next[0], headers: { 'Content-Type': 'application/json' } }));
    };
    return { calls, impl: impl as unknown as typeof fetch };
}

const list = (regions: MaterialRegion[], regionsVersion: string) =>
    [200, { files: [file({ regions, regionsVersion })], batches: [], people: { P0004: 'Bohumila Kvitelková-Prouzalová' } }] as Answer;

describe('saveMaterialRegions with a late research', () => {
    const req = { id: 'I0007', base: '111111111111', before, after, query: { batch: 'davka-1' } };

    it('no answer in time, the research wrote it: done from its list, nothing sent twice', async () => {
        const b = bridge(['late', list(after, 'cccccccccccc')]);
        const sleeps: number[] = [];
        const res = await saveMaterialRegions(BASE, req, { fetchImpl: b.impl, timeoutMs: 5, sleep: async (ms) => { sleeps.push(ms); } });
        expect(res.ok).toBe(true);
        expect(res.ok && res.value.files[0].regionsVersion).toBe('cccccccccccc');
        expect(b.calls.map(c => c.method)).toEqual(['POST', 'GET']);
        expect(b.calls[1].url).toContain('/material?batch=davka-1');
        expect(sleeps).toEqual([]);
    });
    it('no answer in time, not written: sent once more on the research\'s version', async () => {
        const b = bridge(['late', list(before, 'dddddddddddd'), [200, { files: [file()], changed: true, assigned: ['P0004'], people: {}, head: HEAD }]]);
        const res = await saveMaterialRegions(BASE, req, { fetchImpl: b.impl, timeoutMs: 5, sleep: async () => {} });
        expect(res.ok && res.value.assigned).toEqual(['P0004']);
        expect(b.calls.map(c => c.method)).toEqual(['POST', 'GET', 'POST']);
        expect(b.calls[2].body).toEqual({ id: 'I0007', regions: after, base: 'dddddddddddd' });
    });
    it('the second write meets the late first one (409): its list says written, done', async () => {
        const b = bridge(['late', list(before, 'dddddddddddd'),
            [409, { code: 'material.regions-changed', regions: after, regionsVersion: 'eeeeeeeeeeee' }], list(after, 'eeeeeeeeeeee')]);
        const res = await saveMaterialRegions(BASE, req, { fetchImpl: b.impl, timeoutMs: 5, sleep: async () => {} });
        expect(res.ok).toBe(true);
        expect(res.ok && res.value.files[0].regionsVersion).toBe('eeeeeeeeeeee');
        expect(b.calls.map(c => c.method)).toEqual(['POST', 'GET', 'POST', 'GET']);
    });
    it('the research not answering the asking either: waits quietly, then decides by its list', async () => {
        const b = bridge(['late', 'down', 'down', list(after, 'ffffffffffff')]);
        const sleeps: number[] = [];
        const res = await saveMaterialRegions(BASE, req, {
            fetchImpl: b.impl, timeoutMs: 5, checkDelaysMs: [10, 20], sleep: async (ms) => { sleeps.push(ms); },
        });
        expect(res.ok).toBe(true);
        expect(sleeps).toEqual([10, 20]);
    });
    it('silent past the longest wait: failed', async () => {
        const b = bridge(['late', 'down', 'down', 'down', 'down']);
        const res = await saveMaterialRegions(BASE, req, {
            fetchImpl: b.impl, timeoutMs: 5, checkDelaysMs: [10], checkLimitMs: 25, sleep: async () => {},
        });
        expect(res.ok).toBe(false);
        expect(!res.ok && res.error).toMatchObject({ kind: 'down', timedOut: true });
    });
    it('sent once more and still not there: failed', async () => {
        const b = bridge(['late', list(before, 'dddddddddddd'), 'late', list(before, 'dddddddddddd')]);
        const res = await saveMaterialRegions(BASE, req, { fetchImpl: b.impl, timeoutMs: 5, sleep: async () => {} });
        expect(res.ok).toBe(false);
        expect(b.calls.map(c => c.method)).toEqual(['POST', 'GET', 'POST', 'GET']);
    });
    it('a refusal is an answer: no asking, no second write', async () => {
        const b = bridge([[404, { code: 'material.person', error: 'No such person.', params: { id: 'P0004' } }]]);
        const res = await saveMaterialRegions(BASE, req, { fetchImpl: b.impl, timeoutMs: 5, sleep: async () => {} });
        expect(!res.ok && res.error.kind).toBe('person');
        expect(b.calls).toHaveLength(1);
    });
    it('a connection refused at once and no list either: failed without waiting', async () => {
        const b = bridge(['down', 'down']);
        const sleeps: number[] = [];
        const res = await saveMaterialRegions(BASE, req, { fetchImpl: b.impl, timeoutMs: 5, sleep: async (ms) => { sleeps.push(ms); } });
        expect(!res.ok && res.error.kind).toBe('down');
        expect(sleeps).toEqual([]);
    });
    it('the file not in its batch any more: the whole list asked', async () => {
        const b = bridge(['late', [200, { files: [], batches: [], people: {} }], list(after, 'cccccccccccc')]);
        const res = await saveMaterialRegions(BASE, req, { fetchImpl: b.impl, timeoutMs: 5, sleep: async () => {} });
        expect(res.ok).toBe(true);
        expect(b.calls[2].url).not.toContain('?batch=');
    });
});

describe('the frame shown while its write goes on', () => {
    const P = (id: string) => id as PersonId;
    const stored: PhotoRegion[] = [{ id: 'r1', x: 0.1, y: 0.2, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed' }];
    const picked: PhotoRegion[] = [{ ...stored[0], personId: P('p4') }];

    it('saving: the person on the frame at once; done: the stored frames again', () => {
        resetRegionsPendingForTests();
        const t = regionsWriteBegins('I0007', regionEditBetween(stored, picked));
        expect(regionsShown('I0007', stored)).toEqual(picked);
        expect(regionWriteNote('I0007', 'r1')).toEqual({ state: 'saving' });
        expect(regionsShown('I0008', stored)).toBe(stored);
        regionsWriteDone('I0007', t);
        expect(regionsShown('I0007', stored)).toBe(stored);
        expect(regionWriteNote('I0007', 'r1')).toBeNull();
    });
    it('refused: the frame back as it was, its failure by it until the same frame is written again', () => {
        resetRegionsPendingForTests();
        const t = regionsWriteBegins('I0007', regionEditBetween(stored, picked));
        let tried = 0;
        regionsWriteFailed('I0007', t, { retry: () => { tried++; }, who: 'Bohumila Kvitelková-Prouzalová', why: 'No such person.' });
        expect(regionsShown('I0007', stored)).toEqual(stored);
        expect(regionWriteNote('I0007', 'r1')).toMatchObject({ state: 'failed', who: 'Bohumila Kvitelková-Prouzalová' });
        const failures = regionsWriteFailures('I0007');
        expect(failures).toHaveLength(1);
        failures[0].retry();
        expect(tried).toBe(1);
        regionsWriteBegins('I0007', regionEditBetween(stored, picked));
        expect(regionsWriteFailures('I0007')).toEqual([]);
        expect(regionWriteNote('I0007', 'r1')).toEqual({ state: 'saving' });
    });
});

describe('the people a naming put at the file go with its Undo (1225)', () => {
    const answer = (over: Record<string, unknown> = {}) => ({ assigned: [] as string[], head: HEAD, files: [file({ persons: ['P0001', 'P0004'] })], ...over });

    it('put there: as the research says; with no answer in time those newly named who were not at it', () => {
        expect(regionsAssigned(answer({ assigned: ['P0004'] }), file(), before, after)).toEqual(['P0004']);
        // Said by the research: nobody added (at the file before).
        expect(regionsAssigned(answer(), file(), before, after)).toEqual([]);
        expect(regionsAssigned(answer({ head: '' }), file(), before, after)).toEqual(['P0004']);
        expect(regionsAssigned(answer({ head: '' }), file({ persons: ['P0001', 'P0004'] }), before, after)).toEqual([]);
        // Someone else added meanwhile is not of this write.
        expect(regionsAssigned(answer({ head: '', files: [file({ persons: ['P0001', 'P0009'] })] }), file(), before, after)).toEqual([]);
        expect(regionsAssigned(answer({ head: '' }), undefined, before, after)).toEqual([]);
    });

    it('taken off: unless another frame names them, or they are not at the file any more', () => {
        expect(regionsUnassign(file({ persons: ['P0001', 'P0004'], regions: [frame('r1')] }), ['P0004'])).toEqual(['P0004']);
        expect(regionsUnassign(file({ persons: ['P0004'], regions: [frame('r1'), frame('r2', { personId: 'P0004' })] }), ['P0004'])).toEqual([]);
        expect(regionsUnassign(file({ persons: ['P0001'] }), ['P0004'])).toEqual([]);
        expect(regionsUnassign(undefined, ['P0004'])).toEqual([]);
    });
});
