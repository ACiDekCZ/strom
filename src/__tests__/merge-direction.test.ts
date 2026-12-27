/**
 * Swap direction (spec 204 §4): what was decided in one direction of two
 * trees is put aside with it, never read the other way round, comes back
 * with it, and lives through Save for later.
 */
import { describe, expect, it } from 'vitest';
import type { PersonId, StromData, TreeId } from '../types.js';
import type { MatchDecision, MergeState } from '../merge/types.js';
import type { WizardChoices } from '../merge/plan.js';
import { parkDirection, restoreDirection, withoutDirection } from '../merge/direction.js';
import { createMergeState, findMatches } from '../merge/matching.js';

const pid = (s: string): PersonId => s as PersonId;
const A = 'tree-a' as TreeId;
const B = 'tree-b' as TreeId;

const BORN: Record<string, string> = { Amos: '1901', Kvido: '1838', Teofil: '1955' };

function tree(prefix: string, names: string[]): StromData {
    const persons: StromData['persons'] = {};
    for (const n of names) {
        const id = pid(`${prefix}_${n}`);
        persons[id] = { id, firstName: n, lastName: 'Jilm', gender: 'male', birthDate: BORN[n], isPlaceholder: false, parentIds: [], childIds: [], partnerships: [] };
    }
    return { persons, partnerships: {} };
}

const DATA = { a: tree('a', ['Amos', 'Kvido']), b: tree('b', ['Amos', 'Teofil']) };

const choices = (): WizardChoices => ({
    mode: 'add', scope: 'b', targetTreeId: A, targetName: 'A', source: { kind: 'tree', label: 'B', persons: 2 },
    rules: { all: 'import' }, variant: 'all', leftOut: ['b_Teofil'], groups: { g1: 'keep' },
} as unknown as WizardChoices);

function state(existing: StromData, incoming: StromData, c: WizardChoices): MergeState {
    const s = createMergeState(existing, incoming);
    s.wizard = { step: 3, reached: 3, compared: true, choices: c } as MergeState['wizard'];
    return s;
}

describe('the two directions of a merge', () => {
    it('leave nothing of the first direction in the second, and give it back when turned again', () => {
        const first = state(DATA.a, DATA.b, choices());
        first.matches = findMatches(DATA.a, DATA.b);
        expect(first.matches.map(m => m.incomingId)).toEqual([pid('b_Amos')]);
        first.decisions = new Map<PersonId, MatchDecision>([[pid('b_Amos'), { type: 'confirm' }], [pid('b_Teofil'), { type: 'reject' }]]);

        const second = state(DATA.b, DATA.a, withoutDirection(first.wizard!.choices));
        second.matches = [];
        second.decisions = new Map();
        second.wizard!.parked = parkDirection(first, B, A);
        restoreDirection(second, A, B);
        expect(second.decisions.size).toBe(0);
        expect(second.wizard!.choices.rules).toBeUndefined();
        expect(second.wizard!.choices.leftOut).toBeUndefined();
        expect(second.wizard!.choices.groups).toBeUndefined();
        // What says nothing of people goes along.
        expect(second.wizard!.choices.scope).toBe('b');

        // Decided the other way round, saved for later (plain data), turned back.
        second.decisions.set(pid('a_Kvido'), { type: 'reject' });
        const parked = JSON.parse(JSON.stringify(parkDirection(second, A, B)));
        const third = state(DATA.a, DATA.b, withoutDirection(second.wizard!.choices));
        third.matches = [];
        third.wizard!.parked = parked;
        restoreDirection(third, B, A);
        expect([...third.decisions]).toEqual([[pid('b_Amos'), { type: 'confirm' }], [pid('b_Teofil'), { type: 'reject' }]]);
        expect(third.matches.map(m => [m.existingId, m.incomingId])).toEqual([[pid('a_Amos'), pid('b_Amos')]]);
        expect(third.wizard!.choices.leftOut).toEqual(['b_Teofil']);
        expect(third.wizard!.choices.rules).toEqual({ all: 'import' });
        // The other direction still waits aside, with its own decision.
        expect(third.wizard!.parked!.map(p => [p.source, p.decisions])).toEqual([[A, [['a_Kvido', { type: 'reject' }]]]]);
    });

    it('drop the pair of a person gone since', () => {
        const first = state(DATA.a, DATA.b, choices());
        first.matches = findMatches(DATA.a, DATA.b);
        first.decisions = new Map<PersonId, MatchDecision>([[pid('b_Amos'), { type: 'confirm' }]]);
        const parked = parkDirection(first, B, A);
        const back = state(tree('a', ['Kvido']), DATA.b, choices());
        back.wizard!.parked = parked;
        restoreDirection(back, B, A);
        expect(back.matches).toEqual([]);
    });
});
