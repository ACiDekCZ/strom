/**
 * Work outside the directions in Awaiting action (spec 050): which items it
 * is, how it is counted apart (as the research counts it when that fits its
 * list), the places with nothing else after the rest, the key its fold opens
 * by, and what is read of it only with the research's feature. Invented data
 * (the Fíškovi of Čapkov).
 */

import { describe, it, expect } from 'vitest';
import { sanitizeLiveStatus, sanitizeWaiting, WAITING_OFF_LINE_FEATURE, type LiveWaiting } from '../research-link.js';
import {
    groupWaiting, isOffLine, OTHER_GROUP, waitingGroupKey, waitingItemOpenKeys, waitingLineTodoCount, waitingOffLineCount, waitingOffLineKey, waitingOffLineOn,
} from '../research-waiting.js';
import { readOverviewAction } from '../windows/overview-window.js';

const archive = { key: 'repo:R0001', name: 'Archiv Čapkov', kind: 'archive' as const };
const web = { key: 'host:rodokmen.example', name: 'rodokmen.example', kind: 'web' as const };

function items(...list: [string, Partial<LiveWaiting>][]): LiveWaiting[] {
    return list.map(([id, o], order) => ({ id, what: `Úkol ${id}`, on: '', at: '2026-12-01T08:00:00Z', order, ...o }) as LiveWaiting);
}

const off = { offLine: 'occasional' as const, branch: 'B-P0031' };
/** The web place holds only work outside the directions, the archive both, "Other" one of a direction. */
const LIST = items(
    ['T0001', { group: web, ...off }], ['T0002', { group: web, offLine: 'never', branch: 'B-P0045' }],
    ['T0003', { group: archive }], ['T0004', { group: archive, ...off }],
    ['T0005', {}],
    ['T0006', { group: archive, phase: 'sent', ...off }],
);
const two = { features: [WAITING_OFF_LINE_FEATURE], researches: [{}, {}] };

describe('work outside the directions in Awaiting action', () => {
    it('told apart only when the research says it and has two directions', () => {
        expect(waitingOffLineOn(two)).toBe(true);
        expect(waitingOffLineOn({ ...two, researches: [{}] })).toBe(false);
        expect(waitingOffLineOn({ ...two, features: [] })).toBe(false);
        expect(waitingOffLineOn({ ...two, features: null })).toBe(false);
        expect(waitingOffLineOn(null)).toBe(false);
    });

    it('a growing branch\'s question is a decision of its own', () => {
        expect(LIST.map(isOffLine)).toEqual([true, true, false, true, false, true]);
        expect(isOffLine({ ...LIST[0], kind: 'branch' })).toBe(false);
    });

    it('counts what is to do: the research\'s counts when they fit its list, else its own', () => {
        const s = { ...two, waiting: LIST };
        expect([waitingLineTodoCount(s), waitingOffLineCount(s)]).toEqual([2, 3]);
        expect(waitingOffLineCount({ ...s, waitingCounts: { todo: 1, offLine: 4 } })).toBe(4);
        expect(waitingOffLineCount({ ...s, waitingCounts: { todo: 29, offLine: 12 } })).toBe(3);
        const one = { ...s, researches: [{}] };
        expect([waitingLineTodoCount(one), waitingOffLineCount(one)]).toEqual([5, 0]);
    });

    it('a place with nothing else stands after the rest, "Other" included; without the feature nothing moves', () => {
        const todo = LIST.filter(w => w.phase !== 'sent');
        const plain = groupWaiting(todo);
        expect(plain.map(g => g.key)).toEqual([web.key, archive.key, OTHER_GROUP]);
        expect(plain.every(g => !('off' in g))).toBe(true);
        const apart = groupWaiting(todo, { offLine: true });
        expect(apart.map(g => [g.key, g.items.length, g.off])).toEqual([[archive.key, 2, 1], [OTHER_GROUP, 1, 0], [web.key, 2, 2]]);
        expect(apart.flatMap(g => g.items.map(w => w.id)).sort()).toEqual(todo.map(w => w.id).sort());
    });

    it('a link to an item opens the fold it stands under', () => {
        expect(waitingItemOpenKeys(LIST[3])).toContain(waitingOffLineKey('todo', waitingGroupKey(LIST[3])));
        expect(waitingItemOpenKeys(LIST[2]).some(k => k.startsWith('offline:'))).toBe(false);
    });
});

describe('reading it from the research', () => {
    const raw = [
        { id: 'T0412', what: 'Sňatek', at: '2026-12-01T08:00:00Z', offLine: 'occasional', branch: 'B-P0031', why: { kind: 'off', mode: 'occasional', branch: 'B-P0031' } },
        { id: 'T0413', what: 'Křest', at: '2026-12-01T08:00:00Z', offLine: 'whenever', branch: '<b>', why: { kind: 'own', do: 'next' } },
        { id: 'T0414', what: 'Úmrtí', at: '2026-12-01T08:00:00Z', research: 'G0002', helps: 'question', why: { kind: 'helps', research: 'G0002', by: 'question' } },
    ];
    const status = (features: string[], waitingCounts: unknown) => sanitizeLiveStatus({
        research: { id: '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77', name: 'Fíškovi' }, features, waiting: raw, waitingCounts,
    });

    it('dropped without the feature', () => {
        for (const w of sanitizeWaiting(raw)) for (const k of ['offLine', 'helps', 'why', 'branch']) expect(w).not.toHaveProperty(k);
    });

    it('kept with it, what is not understood left out', () => {
        const s = status([WAITING_OFF_LINE_FEATURE], { todo: 2, offLine: 1 });
        expect(s).not.toBeNull();
        expect(s!.waiting[0]).toMatchObject({ offLine: 'occasional', branch: 'B-P0031', why: { kind: 'off', mode: 'occasional' } });
        for (const k of ['offLine', 'why', 'branch']) expect(s!.waiting[1]).not.toHaveProperty(k);
        expect(s!.waiting[2]).toMatchObject({ helps: 'question', why: { kind: 'helps', research: 'G0002' } });
        expect(s!.waitingCounts).toEqual({ todo: 2, offLine: 1 });
    });

    it('the counts: not without the feature, not when they are not two numbers', () => {
        expect(status([], { todo: 2, offLine: 1 })).not.toHaveProperty('waitingCounts');
        expect(status([WAITING_OFF_LINE_FEATURE], { todo: 2 })).not.toHaveProperty('waitingCounts');
    });
});

describe('Show the branch from a window', () => {
    it('takes a branch\'s id only', () => {
        expect(readOverviewAction('show-branch', { branch: 'B-P0031', more: 1 })).toEqual({ action: 'show-branch', args: { branch: 'B-P0031' } });
        for (const branch of ['', 'P0031', '"]', 7, undefined]) expect(readOverviewAction('show-branch', { branch })).toBeNull();
    });
});
