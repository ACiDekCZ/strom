/**
 * Deciding several at once in "What waits" (spec 174 U4 §6): the selection
 * (one group at a time, at most 50, pruned), what a choice does said
 * beforehand, the items as they go and what became of each.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
    clearDecideBatchRun, clearDecideSelection, closeDecideBatchRuns, decideBatchCounts, decideBatchProblems, decideBatchSummary, decideBatchSummaryText, decideBulkItems,
    decideChoices, decideGroupOf, decideItemOutcome, reviewEntryAct, reviewPartsText, decideOtherGroup, decideSelection, decideSelectionFull, finishDecideBatchRun,
    pruneDecideSelection, selectAllDecide, startDecideBatchRun, toggleDecideSelection, type DecideEntry,
} from '../research-decide-bulk.js';
import { DECIDE_BULK_MAX, type DecideResult } from '../research-decide.js';
import { acceptSelection, toggleAcceptSelection } from '../research-hypothesis-waiting.js';

const R = 'research-a';

const conflict = (id: string, fact: string, extra: Partial<Extract<DecideEntry, { kind: 'conflict' }>> = {}): DecideEntry =>
    ({ kind: 'conflict', id, fact, name: `Name ${id}`, ...extra });
const hypo = (id: string, proposal: boolean): DecideEntry => ({ kind: 'hypothesis', id, proposal });
const task = (id: string, proposal: Extract<DecideEntry, { kind: 'review' }>['proposal'], human = false): DecideEntry =>
    ({ kind: 'review', id, proposal, human });
const done = (id: string): DecideResult => ({ ok: true, decided: id, head: 'h2', parent: 'h1', written: '' });
const refused = (code: string, extra: Record<string, unknown> = {}): DecideResult =>
    ({ ok: false, code, status: 409, reason: '', ...extra } as DecideResult);

beforeEach(() => {
    clearDecideSelection();
    clearDecideBatchRun();
});

describe('the group of a waiting item', () => {
    it('a conflict decided by a side, a hypothesis; nothing else', () => {
        expect(decideGroupOf({ kind: 'conflict', conflict: { take: true, fact: 'BIRT' } } as never)).toBe('conflicts');
        expect(decideGroupOf({ kind: 'conflict' } as never)).toBeNull();
        expect(decideGroupOf({ kind: 'hypothesis' } as never)).toBe('hypotheses');
        expect(decideGroupOf({ kind: 'task' } as never)).toBeNull();
    });
});

describe('decideSelection', () => {
    it('picks only in one group at a time', () => {
        expect(toggleDecideSelection(R, 'conflicts', 'X0001', true)).toBe(true);
        expect(toggleDecideSelection(R, 'hypotheses', 'H0001', true)).toBe(false);
        expect(decideSelection(R)).toEqual({ group: 'conflicts', ids: new Set(['X0001']) });
        expect(decideOtherGroup(R, 'hypotheses')).toBe(true);
        expect(decideOtherGroup(R, 'conflicts')).toBe(false);
        // The last one dropped frees the other group.
        toggleDecideSelection(R, 'conflicts', 'X0001', false);
        expect(decideSelection(R).group).toBeNull();
        expect(toggleDecideSelection(R, 'hypotheses', 'H0001', true)).toBe(true);
    });

    it('holds at most 50', () => {
        const ids = Array.from({ length: DECIDE_BULK_MAX + 1 }, (_, i) => `X${String(i + 1).padStart(4, '0')}`);
        selectAllDecide(R, 'conflicts', ids);
        expect(decideSelection(R).ids.size).toBe(DECIDE_BULK_MAX);
        expect(decideSelectionFull(R)).toBe(true);
        expect(toggleDecideSelection(R, 'conflicts', ids[DECIDE_BULK_MAX]!, true)).toBe(false);
        toggleDecideSelection(R, 'conflicts', ids[0]!, false);
        expect(decideSelectionFull(R)).toBe(false);
    });

    it('drops the picked ones no longer waiting', () => {
        selectAllDecide(R, 'conflicts', ['X0001', 'X0002', 'X0003']);
        pruneDecideSelection(R, 'conflicts', new Set(['X0002']));
        expect([...decideSelection(R).ids]).toEqual(['X0002']);
        pruneDecideSelection(R, 'conflicts', new Set());
        expect(decideSelection(R).group).toBeNull();
    });

    it('is the same selection as the hypotheses accepted by the link', () => {
        toggleAcceptSelection(R, 'H0007', true);
        expect(decideSelection(R)).toEqual({ group: 'hypotheses', ids: new Set(['H0007']) });
        expect(toggleDecideSelection(R, 'conflicts', 'X0001', true)).toBe(false);
        clearDecideSelection(R, 'hypotheses');
        toggleDecideSelection(R, 'conflicts', 'X0001', true);
        expect(acceptSelection(R).size).toBe(0);
    });

    it('is kept per research', () => {
        toggleDecideSelection(R, 'conflicts', 'X0001', true);
        expect(decideSelection('research-b').group).toBeNull();
        expect(decideSelection(R.toUpperCase()).ids.has('X0001')).toBe(true);
    });
});

describe('decideBatchSummary', () => {
    const entries = [
        conflict('X0001', 'FAMC'), conflict('X0002', 'FAMC'),
        conflict('X0003', 'PERSON', { sides: { user: 'keep', research: 'remove' }, name: 'Ida Example' }),
        conflict('X0004', 'BIRT'),
    ];

    it('the app side: children kept where they are, the person kept, no backup', () => {
        const sum = decideBatchSummary(entries, 'keep');
        expect(sum).toMatchObject({ children: 2, removed: [], kept: ['Ida Example'], values: 1, backup: false, of: 4 });
        const text = decideBatchSummaryText(sum);
        expect(text).toContain('Ida Example');
        expect(text.endsWith('.')).toBe(true);
    });

    it('the research side: the person deleted, a backup said', () => {
        const sum = decideBatchSummary(entries, 'take');
        expect(sum).toMatchObject({ children: 2, removed: ['Ida Example'], kept: [], values: 1, backup: true });
        expect(decideBatchSummaryText(sum)).toContain('Ida Example');
    });

    it('the agent\'s proposals: those without one are skipped and said', () => {
        const sum = decideBatchSummary([hypo('H0001', true), hypo('H0002', false), hypo('H0003', false)], 'accept');
        expect(sum).toMatchObject({ skipped: 2, of: 3, backup: false });
        expect(decideBatchSummaryText(sum)).not.toBe('');
        expect(decideBatchSummaryText(decideBatchSummary([hypo('H0001', true)], 'accept'))).toBe('');
        expect(decideBatchSummaryText(decideBatchSummary([hypo('H0002', false)], 'leave'))).toBe('');
    });
});

describe('decideBulkItems', () => {
    it('a person deleted goes with confirm "remove"; the rest as chosen', () => {
        const items = decideBulkItems([
            conflict('X0001', 'PERSON', { sides: { user: 'keep', research: 'remove' } }),
            conflict('X0002', 'NAME'),
        ], 'take');
        expect(items).toEqual([
            { kind: 'conflict', id: 'X0001', body: { take: 'research', confirm: 'remove' } },
            { kind: 'conflict', id: 'X0002', body: { take: 'research' } },
        ]);
        expect(decideBulkItems([conflict('X0001', 'PERSON', { sides: { user: 'keep', research: 'remove' } })], 'keep'))
            .toEqual([{ kind: 'conflict', id: 'X0001', body: { take: 'user' } }]);
    });

    it('hypotheses: the proposal (none skipped) or left open', () => {
        const hs = [hypo('H0001', true), hypo('H0002', false)];
        expect(decideBulkItems(hs, 'accept')).toEqual([{ kind: 'hypothesis', id: 'H0001', body: { proposed: true } }]);
        expect(decideBulkItems(hs, 'leave')).toEqual([
            { kind: 'hypothesis', id: 'H0001', body: { keepOpen: true } },
            { kind: 'hypothesis', id: 'H0002', body: { keepOpen: true } },
        ]);
    });
});

describe('what became of each', () => {
    it('reads each answer', () => {
        expect(decideItemOutcome(done('X0001')).state).toBe('done');
        expect(decideItemOutcome(refused('conflict.decided', { decided: { by: 'terminal', at: '' } }))).toMatchObject({ state: 'already', decided: { by: 'terminal' } });
        expect(decideItemOutcome(refused('hypothesis.none')).state).toBe('already');
        expect(decideItemOutcome(refused('conflict.refused', { reason: 'The parents would form a loop.' }))).toEqual({ state: 'refused', reason: 'The parents would form a loop' });
        expect(decideItemOutcome(refused('hypothesis.stays')).state).toBe('refused');
        expect(decideItemOutcome(refused('busy', { status: 503 })).state).toBe('failed');
        expect(decideItemOutcome(refused('network', { status: 0 })).state).toBe('failed');
    });

    it('a run: only the failed ones stay picked, for another try', () => {
        const ids = ['X0001', 'X0002', 'X0003', 'X0004'];
        selectAllDecide(R, 'conflicts', ids);
        startDecideBatchRun(R, 'conflicts', 'keep', ids);
        const run = finishDecideBatchRun(R, [
            { kind: 'conflict', id: 'X0001', result: done('X0001') },
            { kind: 'conflict', id: 'X0002', result: refused('conflict.decided') },
            { kind: 'conflict', id: 'X0003', result: refused('conflict.refused') },
        ])!;
        expect(decideBatchCounts(run)).toEqual({ done: 1, already: 1, refused: 1, failed: 1, of: 4 });
        expect([...decideSelection(R).ids]).toEqual(['X0004']);
        expect(run.running).toBe(false);
    });

    it('what of an ended run did not go through: said until the overview closes', () => {
        startDecideBatchRun(R, 'conflicts', 'keep', ['X0001', 'X0002', 'X0003'], new Map([['X0001', 'Narození Jana'], ['X0002', 'Jméno Jana']]));
        // On its way: nothing yet.
        expect(decideBatchProblems(R)).toEqual([]);
        const run = finishDecideBatchRun(R, [
            { kind: 'conflict', id: 'X0001', result: done('X0001') },
            { kind: 'conflict', id: 'X0002', result: done('X0002') },
            { kind: 'conflict', id: 'X0003', result: refused('busy', { status: 503 }) },
        ])!;
        expect(run.labels.get('X0001')).toBe('Narození Jana');
        // Only what did not go through; another research says nothing.
        expect(decideBatchProblems(R)).toEqual(['X0003']);
        expect(decideBatchProblems('research-b')).toEqual([]);
        closeDecideBatchRuns();
        expect(decideBatchProblems(R)).toEqual([]);
        // The run itself stays (its rows still in "What waits" keep their lines).
        expect(decideBatchCounts(run)).toEqual({ done: 2, already: 0, refused: 0, failed: 1, of: 3 });
    });

    it('a run written whole leaves nothing to say; decided elsewhere, refused and failed ones are said in its order (B098)', () => {
        startDecideBatchRun(R, 'conflicts', 'keep', ['X0001', 'X0002']);
        finishDecideBatchRun(R, [{ kind: 'conflict', id: 'X0001', result: done('X0001') }, { kind: 'conflict', id: 'X0002', result: done('X0002') }]);
        expect(decideBatchProblems(R)).toEqual([]);
        startDecideBatchRun(R, 'conflicts', 'keep', ['X0001', 'X0002', 'X0003', 'X0004']);
        finishDecideBatchRun(R, [
            { kind: 'conflict', id: 'X0001', result: refused('busy', { status: 503 }) },
            { kind: 'conflict', id: 'X0002', result: done('X0002') },
            { kind: 'conflict', id: 'X0003', result: refused('conflict.decided') },
            { kind: 'conflict', id: 'X0004', result: refused('conflict.refused', { status: 422 }) },
        ]);
        expect(decideBatchProblems(R)).toEqual(['X0001', 'X0003', 'X0004']);
    });

    it('a run refused as a whole: every item failed', () => {
        startDecideBatchRun(R, 'hypotheses', 'accept', ['H0001', 'H0002']);
        const run = finishDecideBatchRun(R, null, refused('locked', { status: 423 }))!;
        expect(decideBatchCounts(run)).toEqual({ done: 0, already: 0, refused: 0, failed: 2, of: 2 });
    });
});

// spec 194 U4 §3: the tasks to reconsider as a group of the selection, "All as proposed" and the bar.
describe('tasks to reconsider', () => {
    it('their choices: as proposed first, keep, give up', () => {
        expect(decideChoices('review')).toEqual(['proposal', 'keep', 'drop']);
    });

    it('one group at a time with the hypotheses and conflicts', () => {
        toggleDecideSelection(R, 'review', 'T0412', true);
        expect(decideOtherGroup(R, 'hypotheses')).toBe(true);
        expect(toggleDecideSelection(R, 'hypotheses', 'H0001', true)).toBe(false);
        expect(decideSelection(R).group).toBe('review');
    });

    it('a person\'s task is given up or merged only one by one; as proposed skips one without a proposal', () => {
        expect(reviewEntryAct(task('T1', 'drop', true) as never, 'proposal')).toEqual({ skip: 'review.human' });
        expect(reviewEntryAct(task('T1', 'merge', true) as never, 'proposal')).toEqual({ skip: 'review.human' });
        expect(reviewEntryAct(task('T1', 'reword', true) as never, 'proposal')).toEqual({ act: 'reword' });
        expect(reviewEntryAct(task('T1', null) as never, 'proposal')).toEqual({ skip: 'review.no-proposal' });
        expect(reviewEntryAct(task('T1', null, true) as never, 'drop')).toEqual({ skip: 'review.human' });
        expect(reviewEntryAct(task('T1', null, true) as never, 'keep')).toEqual({ act: 'keep' });
    });

    it('as proposed: counted by what each becomes, the skipped ones apart', () => {
        const entries = [task('T0401', 'keep'), task('T0402', 'reword'), task('T0403', 'drop'), task('T0404', 'merge'), task('T0470', null, true)];
        const sum = decideBatchSummary(entries, 'proposal');
        expect(sum.review).toEqual({ by: { keep: 1, reword: 1, drop: 1, merge: 1 }, tasks: ['T0401', 'T0402', 'T0403', 'T0404'], human: [], none: ['T0470'] });
        expect(reviewPartsText(sum.review!.by)).toBe('Keep 1 · Reword 1 · Drop 1 · Merge 1');
        expect(decideBatchSummaryText(sum)).toBe('Keep 1 · Reword 1 · Drop 1 · Merge 1. 1 of 5 has no proposal and is skipped.');
    });

    it('give up the selected: a person\'s task skipped and named', () => {
        const sum = decideBatchSummary([task('T0401', 'keep'), task('T0470', 'drop', true)], 'drop');
        expect(sum.review).toMatchObject({ by: { drop: 1 }, tasks: ['T0401'], human: ['T0470'] });
        const text = decideBatchSummaryText(sum);
        expect(text.startsWith('Drop 1. ')).toBe(true);
        expect(text).toContain('T0470');
    });

    it('keep the selected: every one kept, none skipped', () => {
        const sum = decideBatchSummary([task('T0401', 'drop'), task('T0470', 'drop', true)], 'keep');
        expect(sum.review).toMatchObject({ by: { keep: 2 }, tasks: ['T0401', 'T0470'], human: [], none: [] });
        expect(decideBatchSummaryText(sum)).toBe('Keep 2');
    });

    it('no items go to the conflicts\' and hypotheses\' write', () => {
        expect(decideBulkItems([task('T0401', 'keep')], 'proposal')).toEqual([]);
    });
});
