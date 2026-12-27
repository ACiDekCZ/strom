/**
 * The same name and dates, the sex differs (spec 204 §5, K2.2): the
 * comparison offers such a pair and never joins it by itself; the sex chosen
 * for it is written in every scope, counted and undone; without a choice the
 * sex never changes; nobody else's pair changes by it.
 * Invented persons only.
 */

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { candidatesFor, createMergeState, findMatches, findSimilarPersons, GENDER_DIFF_SCORE, updateMatchDecision } from '../merge/matching.js';
import { AUTO_CONFIRM_SCORE, existingTargetOf, isEffectivelyConfirmed } from '../merge/executor.js';
import { applyPlan, buildPlan, planCounts, type PlanRules, type PlanScope, type WizardChoices } from '../merge/plan.js';
import { withSexChoice } from '../merge/plan-rules.js';
import { applyUndo } from '../merge/undo-plan.js';
import type { MergeState } from '../merge/types.js';
import { planList } from '../merge/steps/step5-plan.js';
import { StorageManager } from '../storage.js';
import { strings } from '../strings.js';
import type { Person, PersonId, PlanSource, StromData, TreeId } from '../types.js';
import { mulberry32, sourceTree, targetTree } from './helpers/merge-trees.js';

const AT = '2026-06-15T12:00:00.000Z';
const SCOPES: readonly PlanScope[] = ['a', 'b', 'c', 'd', 's'];
const T1 = 't-marie' as PersonId;
const S1 = 's-marie' as PersonId;

function person(id: string, first: string, last: string, o: Partial<Person> = {}): Person {
    return { id: id as PersonId, firstName: first, lastName: last, gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...o };
}

function data(...people: Person[]): StromData {
    return { persons: Object.fromEntries(people.map(p => [p.id, p])), partnerships: {} } as StromData;
}

/** The tree has Marie as a man; the import as a woman, with a place the tree lacks. */
function trees(tree: Partial<Person> = {}, source: Partial<Person> = {}): { target: StromData; source: StromData } {
    return {
        target: data(
            person('t-marie', 'Marie', 'Klenovcová', { gender: 'male', birthDate: '1840-05-14', ...tree }),
            person('t-otakar', 'Otakar', 'Klenovec', { gender: 'male', birthDate: '1871-02-03' })),
        source: data(
            person('s-marie', 'Marie', 'Klenovcová', { birthDate: '1840-05-14', birthPlace: 'Bechyně', ...source }),
            person('s-otakar', 'Otakar', 'Klenovec', { gender: 'male', birthDate: '1871-02-03' })),
    };
}

const SOURCE: PlanSource = { kind: 'ged', label: 'klenovcovi.ged', persons: 2 };
function choices(scope: PlanScope, rules?: PlanRules): WizardChoices {
    return {
        mode: 'add', targetTreeId: 'tree-klenovec' as TreeId, scope, swapped: false, ...(rules ? { rules } : {}),
        source: scope === 's' ? { ...SOURCE, kind: 'share' } : SOURCE, targetName: 'Klenovcovi', targetFingerprint: 'fp', planId: 'mp-sex', createdAt: AT,
    };
}
const sexRule = (choice: 'import' | 'mine'): PlanRules => ({ all: 'mine', value: { [`${T1}|gender`]: choice } });

const offered = (state: MergeState) => state.matches.find(m => m.incomingId === S1);

beforeAll(() => {
    vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(AT));
});
afterAll(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('the pair is offered, never joined by itself', () => {
    it('the same full birth date', () => {
        const { target, source } = trees();
        const state = createMergeState(target, source);
        expect(offered(state)).toMatchObject({ existingId: T1, score: GENDER_DIFF_SCORE, reasons: ['gender_differs'] });
        expect(GENDER_DIFF_SCORE).toBeLessThan(AUTO_CONFIRM_SCORE);
        expect(existingTargetOf(state, S1)).toBeUndefined();
        expect(planCounts(buildPlan(state, choices('a'))).pending).toBe(1);
        expect(candidatesFor(S1, state)[0]).toMatchObject({ existingId: T1, reasons: ['gender_differs'] });
    });

    it('the birth year and the full date of death', () => {
        const { target, source } = trees({ birthDate: '1840', deathDate: '1901-11-02' }, { birthDate: '1840-05-14', deathDate: '1901-11-02' });
        expect(offered(createMergeState(target, source))?.reasons).toEqual(['gender_differs']);
    });

    it('the surname after marriage', () => {
        const { target, source } = trees({ lastName: 'Jilmová', marriedSurname: 'Klenovcová' });
        expect(offered(createMergeState(target, source))?.existingId).toBe(T1);
    });

    it.each([
        ['only the birth year', { birthDate: '1840' }, { birthDate: '1840' }],
        ['another day', {}, { birthDate: '1840-05-15' }],
        ['another given name', { firstName: 'Anna' }, {}],
        ['another surname', { lastName: 'Jilmová' }, {}],
        ['no birth, the same death', { birthDate: undefined, deathDate: '1901-11-02' }, { birthDate: undefined, deathDate: '1901-11-02' }],
    ] as Array<[string, Partial<Person>, Partial<Person>]>)('not with %s', (_what, tree, source) => {
        const t = trees(tree, source);
        expect(offered(createMergeState(t.target, t.source))).toBeUndefined();
    });

    it('whatever its score, only an answer confirms it', () => {
        const { target, source } = trees();
        const state = createMergeState(target, source);
        const match = { ...offered(state)!, score: 100 };
        expect(isEffectivelyConfirmed(state, match)).toBe(false);
        updateMatchDecision(state, S1, 'confirm');
        expect(isEffectivelyConfirmed(state, match)).toBe(true);
    });

    it('in a reply to a share the person of the tree\'s id is asked about, whatever the details', () => {
        const { target } = trees();
        const reply = structuredClone(target);
        Object.assign(reply.persons[T1], { gender: 'female', firstName: 'M.', birthDate: '1841' });
        expect(findMatches(target, reply, { sameIds: true }).find(m => m.incomingId === T1)).toMatchObject({ existingId: T1, reasons: ['gender_differs'] });
        expect(findMatches(target, reply).find(m => m.incomingId === T1)).toBeUndefined();
    });

    it('a person being entered with another sex is no duplicate', () => {
        const { target } = trees();
        const found = findSimilarPersons(target, { firstName: 'Marie', lastName: 'Klenovcová', gender: 'female', birthDate: '1840-05-14' });
        expect(found.map(f => f.person.id)).not.toContain(T1);
    });
});

describe('the chosen sex in every scope', () => {
    const decided = (): { target: StromData; source: StromData; state: MergeState } => {
        const { target, source } = trees();
        const state = createMergeState(target, source);
        updateMatchDecision(state, S1, 'confirm');
        return { target, source, state };
    };

    it.each(SCOPES)('scope %s: the import\'s sex is written, counted and undone', async scope => {
        const { target, source, state } = decided();
        const without = planCounts(buildPlan(state, choices(scope))).fieldChanges;
        const plan = buildPlan(state, choices(scope, sexRule('import')));
        expect(planCounts(plan).fieldChanges).toBe(without + 1);
        // The list of the summary says the sex in the language of the app.
        const line = planList(plan, state).flatMap(g => g.lines).find(l => l.key.endsWith('|gender'))!;
        expect(line.text).toContain(`${strings.gender.male} → ${strings.gender.female}`);
        expect(line.text).not.toContain('male → female');
        const result = await applyPlan(plan, target, source);
        expect(result.issues).toEqual([]);
        expect(result.data.persons[T1].gender).toBe('female');
        // Nothing else of the person changes by it.
        expect(result.data.persons[T1].birthPlace).toBe(scope === 'a' ? undefined : 'Bechyně');
        expect(result.record.fields.some(f => f.person === T1 && f.field === 'gender')).toBe(true);
        result.data.merges = [result.record];
        expect(applyUndo(result.record, result.data, { at: AT }).data.persons[T1]).toEqual(target.persons[T1]);
    });

    it.each(SCOPES)('scope %s: the tree\'s sex chosen, or none: it stays', async scope => {
        for (const rules of [sexRule('mine'), undefined, { all: 'import' as const }, { all: 'import' as const, person: { [T1]: 'import' as const } }]) {
            const { target, source, state } = decided();
            const plan = buildPlan(state, choices(scope, rules));
            const result = await applyPlan(plan, target, source);
            expect(result.issues).toEqual([]);
            expect(result.data.persons[T1].gender).toBe('male');
        }
    });

    it('a rule of a pair of one sex adds nothing to the plan', () => {
        const { target, source } = trees({ gender: 'female' });
        const state = createMergeState(target, source);
        expect(buildPlan(state, choices('a', sexRule('import'))).items.filter(i => i.kind === 'field')).toEqual([]);
    });
});

it('no other pair changes: the pairs of random trees are the ones without it', () => {
    for (let seed = 1; seed <= 60; seed++) {
        const rnd = mulberry32(seed);
        const target = targetTree(rnd);
        const source = sourceTree(target, rnd);
        const before = findMatches(target, source);
        // A man of the tree is a woman in the import: only that one pair may come beside the others.
        target.persons[T1] = trees().target.persons[T1];
        source.persons[S1] = trees().source.persons[S1];
        const after = findMatches(target, source);
        const own = after.filter(m => m.incomingId === S1);
        expect(own.map(m => m.existingId), `seed ${seed}`).toEqual([T1]);
        const short = (list: typeof after) => list.map(m => [m.incomingId, m.existingId, m.score, m.reasons]);
        expect(short(after.filter(m => m.incomingId !== S1)), `seed ${seed}`).toEqual(short(before));
    }
});

describe('the sex chosen for a pair belongs to its decision', () => {
    it('is written beside the other rules and taken back without a trace', () => {
        const rules: PlanRules = { all: 'import', value: { [`${T1}|notes`]: 'mine' } };
        const chosen = withSexChoice(rules, T1, 'import');
        expect(chosen).toEqual({ all: 'import', value: { [`${T1}|notes`]: 'mine', [`${T1}|gender`]: 'import' } });
        expect(withSexChoice(chosen, T1, 'mine').value?.[`${T1}|gender`]).toBe('mine');
        expect(withSexChoice(chosen, T1, null)).toEqual(rules);
        expect(rules.value).toEqual({ [`${T1}|notes`]: 'mine' });
        // No rules yet: the tree's values stay, only the sex is said.
        expect(withSexChoice(undefined, T1, 'import')).toEqual({ all: 'mine', value: { [`${T1}|gender`]: 'import' } });
        expect(withSexChoice(withSexChoice(undefined, T1, 'import'), T1, null)).toEqual({ all: 'mine' });
    });
});
