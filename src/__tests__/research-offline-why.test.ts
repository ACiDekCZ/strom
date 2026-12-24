/**
 * Why a task stands where it stands in the queue (spec 038 K7, `queue[].why`):
 * each kind of reason in words, the direction by its name, the branch by its
 * person, an older research (no `why`) with nothing said here. Invented data.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { strings } from '../strings.js';
import { WAITING_OFF_LINE_FEATURE, type LiveQueueItem, type LiveWaiting } from '../research-link.js';

type Why = (q: LiveQueueItem, s: unknown) => string;
type LineText = (s: unknown, w: LiveWaiting, scope?: unknown) => string;

describe('the reason of a task in the queue', () => {
    let queueWhyText: Why;
    let waitingLineText: LineText;
    let taskOrderOffered: (s: unknown) => boolean;

    beforeAll(async () => {
        const m = await import('../ui/research-offline-ui.js') as unknown as { queueWhyText: Why; waitingLineText: LineText; taskOrderOffered: (s: unknown) => boolean };
        queueWhyText = m.queueWhyText;
        waitingLineText = m.waitingLineText;
        taskOrderOffered = m.taskOrderOffered;
    }, 60000);

    const session = {
        researches: [
            { id: 'G0003', name: 'Předci: Eva Lhotáková', state: 'active' },
            { id: 'G0005', name: 'Potomci: Jan Fíšek', state: 'paused' },
        ],
    };
    const task = (why: LiveQueueItem['why'], branch?: string): LiveQueueItem =>
        ({ id: 'T0412', text: 'Sňatek Aloise Fíška, Vídeň 1894', state: 'next', ...(why ? { why } : {}), ...(branch ? { branch } : {}) }) as LiveQueueItem;
    const L = strings.live;

    it('set by hand: next and at the end', () => {
        expect(queueWhyText(task({ kind: 'own', do: 'next' }), session)).toBe(L.qWhyManualNext);
        expect(queueWhyText(task({ kind: 'own', do: 'last' }), session)).toBe(L.qWhyManualLast);
    });

    it('in a direction, by its name (its id when the research does not list it)', () => {
        expect(queueWhyText(task({ kind: 'line', research: 'G0003' }), session)).toBe(L.qWhyLine('Předci: Eva Lhotáková'));
        expect(queueWhyText(task({ kind: 'line', research: 'G0009' }), session)).toBe(L.qWhyLine('G0009'));
    });

    it('helps a direction: how, an added branch by its person', () => {
        for (const by of ['question', 'joins', 'agent', 'partner'] as const) {
            expect(queueWhyText(task({ kind: 'helps', research: 'G0003', by }), session)).toBe(L.qWhyHelps('Předci: Eva Lhotáková', L.qWhyHow[by]));
        }
        expect(queueWhyText(task({ kind: 'helps', research: 'G0003', by: 'branch' }, 'B-P0031'), session))
            .toBe(L.qWhyHelps('Předci: Eva Lhotáková', L.qWhyHowBranch('P0031')));
    });

    it('outside the directions: how it is taken, its branch', () => {
        expect(queueWhyText(task({ kind: 'off', mode: 'occasional', branch: 'B-P0031' }), session)).toBe(L.qWhyOut(L.offMode.occasional, 'P0031'));
        expect(queueWhyText(task({ kind: 'off', mode: 'last' }, 'B-P0040'), session)).toBe(L.qWhyOut(L.offMode.last, 'P0040'));
        expect(queueWhyText(task({ kind: 'off', mode: 'normal' }), session)).toBe(L.qWhyOutNoBranch(L.offMode.normal));
    });

    it('waiting for a paused direction', () => {
        expect(queueWhyText(task({ kind: 'paused', research: 'G0005' }), session)).toBe(L.qWhyPaused);
    });

    it('an older research says no reason: nothing here (its own note stays)', () => {
        expect(queueWhyText(task(undefined), session)).toBe('');
        expect(queueWhyText(task({ kind: 'own', do: 'next' }), null)).toBe('');
    });

    it('a task\'s own place only with a research that takes it and a bridge that answers', () => {
        const base = { ended: false, lostSince: null, features: ['queue.own'], caps: { offLineBranches: true } };
        expect(taskOrderOffered(base)).toBe(true);
        expect(taskOrderOffered({ ...base, features: [] })).toBe(false);
        expect(taskOrderOffered({ ...base, caps: {} })).toBe(false);
        expect(taskOrderOffered({ ...base, lostSince: 1 })).toBe(false);
        expect(taskOrderOffered({ ...base, ended: true })).toBe(false);
    });

    describe('an item of Awaiting action (spec 050)', () => {
        const two = { ...session, features: [WAITING_OFF_LINE_FEATURE] };
        const w = (o: Partial<LiveWaiting>): LiveWaiting => ({ id: 'T0412', what: 'Sňatek Aloise Fíška', on: '', at: '2026-12-01T08:00:00Z', ...o }) as LiveWaiting;

        it('its direction, how it helps one, or outside them with its branch', () => {
            expect(waitingLineText(two, w({ research: 'G0003', why: { kind: 'line', research: 'G0003' } }))).toBe(L.qWhyLine('Předci: Eva Lhotáková'));
            expect(waitingLineText(two, w({ research: 'G0003', helps: 'question' }))).toBe(L.qWhyHelps('Předci: Eva Lhotáková', L.qWhyHow.question));
            expect(waitingLineText(two, w({ offLine: 'occasional', branch: 'B-P0031', why: { kind: 'off', mode: 'occasional', branch: 'B-P0031' } })))
                .toBe(L.qWhyOut(L.offMode.occasional, 'P0031'));
        });

        it('a branch that is not researched says so; a task about nobody names no branch', () => {
            expect(waitingLineText(two, w({ offLine: 'never', branch: 'B-P0045' }))).toBe(L.qWhyOut(L.offNotResearched, 'P0045'));
            expect(waitingLineText(two, w({ offLine: 'last' }))).toBe(L.qWhyOutNoBranch(L.offMode.last));
        });

        it('nothing for an item of no task, a growing branch, one direction, an older research', () => {
            const off = w({ offLine: 'occasional', branch: 'B-P0031' });
            expect(waitingLineText(two, w({}))).toBe('');
            expect(waitingLineText(two, { ...off, kind: 'branch' })).toBe('');
            expect(waitingLineText({ ...two, researches: two.researches.slice(0, 1) }, off)).toBe('');
            expect(waitingLineText(session, off)).toBe('');
            expect(waitingLineText(null, off)).toBe('');
        });

        it('narrowed to a direction its own work says nothing, what helps it does', () => {
            const scope = { kind: 'line', id: 'G0003' };
            expect(waitingLineText(two, w({ research: 'G0003', why: { kind: 'line', research: 'G0003' } }), scope)).toBe('');
            expect(waitingLineText(two, w({ research: 'G0003', why: { kind: 'helps', research: 'G0003', by: 'question' } }), scope)).not.toBe('');
        });
    });
});
