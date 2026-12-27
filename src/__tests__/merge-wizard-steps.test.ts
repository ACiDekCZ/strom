/**
 * Which steps of the import and merge guide can be entered (spec 134 §1):
 * a new tree skips steps 2 and 4; scopes a) and b) skip step 4 unless the
 * plan has a conflict of relations (then step 4 shows only those, §7 7e);
 * scopes c) and d) always go through it; an undecided pair locks the steps
 * after step 2. A new tree goes past step 3 unless people are picked.
 * And which steps are on the merge's way (spec 204 §1, `wizardPath`): only
 * those with something to do, a step on the way stays on it.
 */

import { describe, it, expect } from 'vitest';
import type { MergePlan, PlanItem, PlanScope, WizardChoices } from '../merge/plan.js';
import type { PersonId } from '../types.js';
import * as steps from '../merge/wizard-steps.js';

type Choices = Pick<WizardChoices, 'mode' | 'scope' | 'pickPeople' | 'writtenAt'>;

function plan(o: { pending?: boolean; relation?: boolean; differences?: number; groupPending?: boolean; scope?: PlanScope; mode?: MergePlan['mode'] } = {}): MergePlan {
    const items: PlanItem[] = [{ kind: 'person-join', id: 'i1' as PersonId, target: 't1' as PersonId, on: true }];
    if (o.pending) items.push({ kind: 'person-pending', id: 'i2' as PersonId, candidate: 't2' as PersonId, score: 60 });
    if (o.groupPending) items.push({ kind: 'group-pending', id: 'i3' as PersonId, group: 'singles' });
    if (o.relation) items.push({ kind: 'relation', key: 'parents:t1', rel: 'parents', choice: 'mine' });
    return {
        id: 'mp-test', mode: o.mode ?? 'add', scope: o.scope ?? 'a',
        source: { kind: 'ged', label: 'rodokmen-Jilmovi.ged', persons: 2 },
        target: { treeId: null, name: 'Modřínovi', persons: 2, fingerprint: 'fp', research: false },
        items, notTaken: [], rules: { all: 'mine' }, createdAt: '2026-05-04T10:00:00.000Z',
        conflicts: { differences: o.differences ?? 0, unions: o.relation ? 1 : 0 },
    };
}

describe('stepAvailability', () => {
    const { stepAvailability, stepInfo } = steps;

    it('keeps the rules every way shares', () => {
        const add: Choices = { mode: 'add', scope: 'c' };

        // Before the comparison: only step 1 (and the skipped ones).
        const before = stepAvailability(add, null);
        expect(before[1]).toBe('ok');
        expect(before[2]).toBe('locked');
        expect(before[5]).toBe('locked');
        expect(before[6]).toBe('locked');

        // A new tree: steps 2 and 4 skipped as "new tree".
        const info = stepInfo({ mode: 'new', scope: 'a' }, plan({ mode: 'new' }));
        expect(info[2]).toEqual({ state: 'skip', reason: 'newTree' });
        expect(info[4]).toEqual({ state: 'skip', reason: 'newTree' });
        expect(info[3]).toEqual({ state: 'skip', reason: 'allNew' });
        expect(info[5].state).toBe('ok');

        // An undecided pair: step 2 open, steps 3–5 locked.
        const open = stepAvailability(add, plan({ pending: true, scope: 'c' }));
        expect(open[2]).toBe('ok');
        expect([open[3], open[4], open[5]]).toEqual(['locked', 'locked', 'locked']);

        // Step 6 only after the write; never in Only compare.
        expect(stepAvailability({ ...add, writtenAt: '2026-05-04T10:05:00.000Z' }, plan({ scope: 'c' }))[6]).toBe('ok');
        expect(stepInfo({ mode: 'compare', scope: 'c' }, plan({ scope: 'c', mode: 'compare' }))[6]).toEqual({ state: 'skip', reason: 'compare' });
    });

    it('scopes a) and b) skip step 4 by the scope; a conflict of relations brings it back', () => {
        for (const scope of ['a', 'b'] as const) {
            // Differing details do not matter in a) and b): the tree's values stay.
            expect(stepInfo({ mode: 'add', scope }, plan({ scope }))[4]).toEqual({ state: 'skip', reason: 'scope' });
            expect(stepInfo({ mode: 'add', scope }, plan({ scope, differences: 4 }))[4]).toEqual({ state: 'skip', reason: 'scope' });
            expect(stepAvailability({ mode: 'add', scope }, plan({ scope, relation: true }))[4]).toBe('ok');
        }
        // Scopes c) and d) always go through step 4, Only compare too.
        for (const scope of ['c', 'd'] as const) expect(stepAvailability({ mode: 'add', scope }, plan({ scope }))[4]).toBe('ok');
        expect(stepAvailability({ mode: 'compare', scope: 'c' }, plan({ scope: 'c', mode: 'compare' }))[4]).toBe('ok');
        expect(steps.step4Need(plan({ scope: 'c', mode: 'compare' }))).toBe('full');
        expect(steps.step4Need(plan({ scope: 'b', relation: true }))).toBe('relations-only');
    });

    it('an unlinked group left to decide (§6) locks only what comes after step 3', () => {
        const way = stepAvailability({ mode: 'add', scope: 'a' }, plan({ groupPending: true }));
        expect(way[3]).toBe('ok');
        expect(way[5]).toBe('locked');
    });

    it('a new tree goes past step 3 unless people are picked (step 5\'s "Choose people…")', () => {
        expect(stepInfo({ mode: 'new', scope: 'a' }, plan({ mode: 'new' }))[3]).toEqual({ state: 'skip', reason: 'allNew' });
        const picked = stepAvailability({ mode: 'new', scope: 'a', pickPeople: true }, plan({ mode: 'new' }));
        expect(picked[3]).toBe('ok');
    });
});

describe('wizardPath', () => {
    const { wizardPath, nextStep, previousStep } = steps;
    const add: Choices = { mode: 'add', scope: 'a' };
    const none = plan();
    none.items = [{ kind: 'person-add', id: 'i1' as PersonId, on: true } as PlanItem];

    it('most merges have three steps; before the comparison the same three are promised', () => {
        expect(wizardPath(add, null)).toEqual([1, 2, 5]);
        expect(wizardPath(add, plan({ pending: true }))).toEqual([1, 2, 5]);
        expect(wizardPath({ mode: 'compare', scope: 'c' }, plan({ mode: 'compare', scope: 'c', differences: 3 }))).toEqual([1, 2, 5]);
    });

    it('nobody to pair: no step 2; a new tree: from where to where and the summary', () => {
        expect(wizardPath(add, none)).toEqual([1, 5]);
        expect(wizardPath({ mode: 'new', scope: 'a' }, plan({ mode: 'new' }))).toEqual([1, 5]);
        expect(wizardPath({ mode: 'new', scope: 'a', pickPeople: true }, plan({ mode: 'new' }))).toEqual([1, 3, 5]);
    });

    it('step 3 for an unlinked group, once no pair waits; step 4 only with something to decide', () => {
        expect(wizardPath(add, plan({ groupPending: true }))).toEqual([1, 2, 3, 5]);
        expect(wizardPath(add, plan({ groupPending: true, pending: true }))).toEqual([1, 2, 5]);
        expect(wizardPath(add, plan({ relation: true }))).toEqual([1, 2, 4, 5]);
        expect(wizardPath({ mode: 'add', scope: 'c' }, plan({ scope: 'c' }))).toEqual([1, 2, 5]);
        expect(wizardPath({ mode: 'add', scope: 'c' }, plan({ scope: 'c', differences: 2 }))).toEqual([1, 2, 4, 5]);
        expect(wizardPath({ mode: 'add', scope: 'd' }, plan({ scope: 'd', differences: 2 }))).toEqual([1, 2, 5]);
    });

    it('a step on the way stays on it when a decision empties it', () => {
        expect(wizardPath(add, none, [1, 2, 5])).toEqual([1, 2, 5]);
        expect(wizardPath(add, plan(), [1, 2, 3, 5])).toEqual([1, 2, 3, 5]);
        expect(wizardPath({ mode: 'new', scope: 'a' }, plan({ mode: 'new' }), [1, 2, 4, 5])).toEqual([1, 5]);
    });

    it('goes along the way in both directions, also from a step beside it', () => {
        expect(nextStep(1, [1, 5])).toBe(5);
        expect(previousStep(5, [1, 5])).toBe(1);
        expect(nextStep(2, [1, 2, 4, 5])).toBe(4);
        expect(nextStep(3, [1, 2, 5])).toBe(5);
        expect(nextStep(5, [1, 2, 5])).toBeNull();
        expect(previousStep(1, [1, 2, 5])).toBeNull();
    });
});
