/**
 * A protected file merged into a tree (spec 151 §13, B6): the people the
 * file protects (living by the rule, their details shortened to initials or
 * hidden) never write their names or dates over the tree's person they join;
 * the links they bring (a child, a partner) still come, and the deceased of
 * the file write their details as any import. Both ways of writing: the
 * import guide's plan (buildPlan + applyPlan) and the executor alone
 * (MergeState.protectedIncoming). Invented persons only.
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createMergeState } from '../merge/matching.js';
import { executeMerge } from '../merge/executor.js';
import { applyPlan, buildPlan, type WizardChoices } from '../merge/plan.js';
import { newTreeName } from '../merge/write.js';
import { applyOutputPrivacy, protectedPersonIds, type PrivacyMode } from '../privacy.js';
import { StorageManager } from '../storage.js';
import { strings } from '../strings.js';
import type { Person, PersonId, PlanSource, StromData, TreeId } from '../types.js';

function person(id: string, first: string, last: string, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender: 'female', isPlaceholder: false,
        partnerships: [], parentIds: [], childIds: [], ...o,
    };
}

function parentOf(parent: Person, child: Person): void {
    parent.childIds.push(child.id);
    child.parentIds.push(parent.id);
}

/**
 * The tree: Vojslava (living, her surname not known here) and her grandfather
 * Hostivít (deceased, a bare record). `first`: her first name in the tree.
 */
function tree(first = 'Vojslava'): StromData {
    const data: StromData = { persons: {}, partnerships: {} };
    data.persons['t1' as PersonId] = person('t1', first, '', { birthDate: '1985-04-12', birthPlace: 'Kapradinov' });
    data.persons['t0' as PersonId] = person('t0', 'Hostivít', 'Řeřicha', { gender: 'male', birthDate: '1901', isDeceased: true });
    return data;
}

/**
 * The family's full tree, as the sender holds it: Vojslava (living) with her
 * son Bolemír (living), her grandfather Hostivít (deceased, with his death
 * and place) – written out under the mode, as a protected file is.
 */
function protectedFile(mode: Exclude<PrivacyMode, 'full'>): StromData {
    const data: StromData = { persons: {}, partnerships: {} };
    const r = person('s1', 'Vojslava', 'Řeřichová', { birthDate: '1985-04-12', birthPlace: 'Mechová u Lísku' });
    const c = person('s2', 'Bolemír', 'Řeřicha', { gender: 'male', birthDate: '2012-09-01' });
    const g = person('s0', 'Hostivít', 'Řeřicha', { gender: 'male', birthDate: '1901-02-03', deathDate: '1979-11-30', deathPlace: 'Kapradinov', isDeceased: true });
    data.persons[r.id] = r;
    data.persons[c.id] = c;
    data.persons[g.id] = g;
    parentOf(r, c);
    return applyOutputPrivacy(data, mode);
}

function choices(source: PlanSource, over: Partial<WizardChoices> = {}): WizardChoices {
    return {
        mode: 'add', targetTreeId: 'tree-rerich' as TreeId, scope: 'c', swapped: false,
        source, targetName: 'Řeřichovi', targetFingerprint: 'fp-target',
        planId: 'mp-protected', createdAt: '2026-06-15T12:00:00.000Z', ...over,
    };
}

/** The plan with `joins` (source id → target id) as the pairs, everyone else added. */
async function merged(t: StromData, s: StromData, source: PlanSource, joins: Record<string, string>): Promise<StromData> {
    const state = createMergeState(t, s);
    state.decisions.clear();
    for (const id of Object.keys(s.persons) as PersonId[]) {
        const to = joins[id];
        state.decisions.set(id, to ? { type: 'manual_match', targetId: to as PersonId } : { type: 'reject' });
    }
    delete state.updateOnly;
    const result = await applyPlan(buildPlan(state, choices(source)), t, s);
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
    return result.data;
}

beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
});
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
    vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never);
});

describe('the protected file itself', () => {
    it('its living are the ones it protects; the deceased are not among them', () => {
        const file = protectedFile('initials');
        expect(file.persons['s1' as PersonId].firstName).not.toBe('Vojslava');
        expect(new Set(protectedPersonIds(file))).toEqual(new Set(['s1', 's2']));
    });
});

describe('the import guide\'s plan (buildPlan + applyPlan)', () => {
    const GED = (file: StromData): PlanSource => ({ kind: 'ged', label: 'rerichovi.ged', persons: 3, protectedIds: protectedPersonIds(file) });

    it('a protected living person joined with the tree\'s keeps the tree\'s names, dates and places, its gaps too', async () => {
        for (const mode of ['initials', 'minimal', 'anonymous'] as const) {
            for (const first of ['Vojslava', '']) {
                const file = protectedFile(mode);
                const after = await merged(tree(first), file, GED(file), { s1: 't1', s0: 't0' });
                const r = after.persons['t1' as PersonId];
                expect(r.firstName, `${mode} ${first}`).toBe(first);
                expect(r.lastName, mode).toBe('');
                expect(r.birthDate).toBe('1985-04-12');
                expect(r.birthPlace).toBe('Kapradinov');
            }
        }
    });

    it('the links come still: the protected son is added as protected, under the tree\'s person', async () => {
        const file = protectedFile('initials');
        const after = await merged(tree(), file, GED(file), { s1: 't1', s0: 't0' });
        const r = after.persons['t1' as PersonId];
        expect(r.childIds).toHaveLength(1);
        const son = after.persons[r.childIds[0]];
        expect(son.firstName).toBe(file.persons['s2' as PersonId].firstName);
        expect(son.firstName).not.toBe('Bolemír');
    });

    it('a deceased person of the file writes his details as any import does', async () => {
        const file = protectedFile('initials');
        const after = await merged(tree(), file, GED(file), { s1: 't1', s0: 't0' });
        const g = after.persons['t0' as PersonId];
        expect(g.deathDate).toBe('1979-11-30');
        expect(g.deathPlace).toBe('Kapradinov');
    });

    it('without the mark the same file would fill the gaps with its stand-ins (the guard is what keeps them)', async () => {
        const file = protectedFile('anonymous');
        const after = await merged(tree(''), file, { kind: 'ged', label: 'rerichovi.ged', persons: 3 }, { s1: 't1', s0: 't0' });
        expect(after.persons['t1' as PersonId].firstName).toBe(file.persons['s1' as PersonId].firstName);
        expect(after.persons['t1' as PersonId].firstName).not.toBe('');
    });

    it('a new tree from a protected file is named its protected copy', () => {
        const file = protectedFile('initials');
        const state = createMergeState({ persons: {}, partnerships: {} }, file);
        const plan = buildPlan(state, choices(GED(file), { mode: 'new', targetTreeId: undefined, targetName: undefined }));
        expect(newTreeName(plan)).toBe(strings.privacy.protectedCopyName('rerichovi'));
        const plain = buildPlan(state, choices({ kind: 'ged', label: 'rerichovi.ged', persons: 3 }, { mode: 'new', targetTreeId: undefined, targetName: undefined }));
        expect(newTreeName(plain)).toBe('rerichovi');
    });
});

describe('the executor alone (MergeState.protectedIncoming)', () => {
    const run = async (file: StromData, guarded: boolean) => {
        const state = createMergeState(tree(), file);
        state.decisions.clear();
        state.decisions.set('s1' as PersonId, { type: 'manual_match', targetId: 't1' as PersonId });
        state.decisions.set('s0' as PersonId, { type: 'manual_match', targetId: 't0' as PersonId });
        state.decisions.set('s2' as PersonId, { type: 'reject' });
        delete state.updateOnly;
        if (guarded) state.protectedIncoming = protectedPersonIds(file);
        return executeMerge(state);
    };

    it('without the guard the file\'s shortened surname fills the gap', async () => {
        const result = await run(protectedFile('minimal'), false);
        expect(result.mergedData.persons['t1' as PersonId].lastName).toBe('Řeřichová');
    });

    it('a joined protected person takes nothing of the file\'s details; the deceased take theirs', async () => {
        const result = await run(protectedFile('minimal'), true);
        expect(result.success).toBe(true);
        const r = result.mergedData.persons['t1' as PersonId];
        expect(r.firstName).toBe('Vojslava');
        expect(r.lastName).toBe('');
        expect(r.birthDate).toBe('1985-04-12');
        expect(r.birthPlace).toBe('Kapradinov');
        expect(result.mergedData.persons['t0' as PersonId].deathDate).toBe('1979-11-30');
    });
});
