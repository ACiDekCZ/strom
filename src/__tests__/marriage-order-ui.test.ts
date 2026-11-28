/**
 * The shared parts of the editors of an order of marriages (spec 152 §1–§3,
 * src/ui/marriage-order-ui.ts): the move, the order an editor shows, what
 * Save writes, and Save inside the relationships editor's session as ONE
 * undo step named after the order when it is the only change. Invented data.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
    moveInOrder, reconcileMarriageOrder, marriageOrderByDates, marriageOrderShown, marriageOrderChange, saveMarriageOrder,
    clashingUnions, marriageOrderMoveHtml, marriageOrderStateHtml,
} from '../ui/marriage-order-ui.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { setLanguage } from '../strings.js';
import type { StromData, Person, PersonId, PartnershipId, Partnership, TreeId } from '../types.js';

const P = (id: string) => id as PersonId;
const U = (id: string) => id as PartnershipId;

/** Josef Ostružina and three wives, data order u2, u3, u1: u1 ⚭ 1866, u3 ⚭ 1880, u2 ⚭ 1908. */
function family(): StromData {
    const persons: Record<string, Person> = {};
    const partnerships: Record<string, Partnership> = {};
    const person = (id: string, firstName: string, lastName: string, gender: 'male' | 'female') => {
        persons[id] = { id: P(id), firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] };
    };
    const union = (id: string, a: string, b: string, startDate: string) => {
        partnerships[id] = { id: U(id), person1Id: P(a), person2Id: P(b), childIds: [], status: 'married', startDate };
        persons[a].partnerships.push(U(id));
        persons[b].partnerships.push(U(id));
    };
    person('H', 'Josef', 'Ostružina', 'male');
    person('W1', 'Anna', 'Kmínková', 'female');
    person('W2', 'Marie', 'Pomněnková', 'female');
    person('W3', 'Terezie', 'Jeřabinová', 'female');
    union('u2', 'H', 'W2', '1908');
    union('u3', 'H', 'W3', '1880');
    union('u1', 'H', 'W1', '1866');
    return { version: 28, persons, partnerships } as unknown as StromData;
}

describe('moveInOrder', () => {
    const order = [U('a'), U('b'), U('c')];

    it('swaps the union with its neighbour above or below, a new array', () => {
        expect(moveInOrder(order, U('b'), 'up')).toEqual(['b', 'a', 'c']);
        expect(moveInOrder(order, U('b'), 'down')).toEqual(['a', 'c', 'b']);
        expect(order).toEqual(['a', 'b', 'c']);
    });

    it('at the end, or for a union not in the order, the same ids', () => {
        expect(moveInOrder(order, U('a'), 'up')).toEqual(order);
        expect(moveInOrder(order, U('c'), 'down')).toEqual(order);
        expect(moveInOrder(order, U('x'), 'up')).toEqual(order);
        expect(moveInOrder(order, U('a'), 'up')).not.toBe(order);
    });
});

describe('the order an editor shows', () => {
    beforeEach(() => setLanguage('en'));

    it('a union gone is left out, one new goes at the end (§6)', () => {
        expect(reconcileMarriageOrder([U('c'), U('a'), U('b')], [U('a'), U('b'), U('d')])).toEqual(['a', 'b', 'd']);
        expect(reconcileMarriageOrder([U('b'), U('a')], [U('a'), U('b'), U('d')])).toEqual(['b', 'a', 'd']);
    });

    it('by dates counts the dates typed and not saved yet, set by hand or not', () => {
        const data = family();
        expect(marriageOrderByDates(data, P('H'))).toEqual(['u1', 'u3', 'u2']);
        expect(marriageOrderByDates(data, P('H'), { [U('u2')]: { startDate: '1850' } })).toEqual(['u2', 'u1', 'u3']);
        data.persons[P('H')].marriageOrderManual = true;
        expect(marriageOrderByDates(data, P('H'))).toEqual(['u1', 'u3', 'u2']);
        // The data itself stays as it was.
        expect(data.persons[P('H')].marriageOrderManual).toBe(true);
        expect(data.partnerships[U('u2')].startDate).toBe('1908');
    });

    it('the session\'s state, else the stored one', () => {
        const data = family();
        expect(marriageOrderShown(data, P('H'), null, null)).toEqual({ order: ['u1', 'u3', 'u2'], manual: false });
        expect(marriageOrderShown(data, P('H'), [U('u3'), U('u1'), U('u2')], true)).toEqual({ order: ['u3', 'u1', 'u2'], manual: true });
        data.persons[P('H')].marriageOrderManual = true;
        expect(marriageOrderShown(data, P('H'), null, null)).toEqual({ order: ['u2', 'u3', 'u1'], manual: true });
        expect(marriageOrderShown(data, P('H'), null, false)).toEqual({ order: ['u1', 'u3', 'u2'], manual: false });
    });

    it('what Save writes: set, clear or nothing', () => {
        const data = family();
        expect(marriageOrderChange(data, P('H'), null, null)).toBeNull();
        expect(marriageOrderChange(data, P('H'), null, false)).toBeNull();
        // The first move sets the state by hand even when the order matches the dates (§3).
        expect(marriageOrderChange(data, P('H'), [U('u1'), U('u3'), U('u2')], true)).toBe('set');
        data.persons[P('H')].marriageOrderManual = true;
        expect(marriageOrderChange(data, P('H'), [U('u2'), U('u3'), U('u1')], true)).toBeNull();
        expect(marriageOrderChange(data, P('H'), [U('u3'), U('u2'), U('u1')], true)).toBe('set');
        expect(marriageOrderChange(data, P('H'), null, false)).toBe('clear');
    });

    it('the dot goes to both unions of each pair against the dates, never by dates', () => {
        const data = family();
        expect([...clashingUnions(data, P('H'), { order: [U('u1'), U('u2'), U('u3')], manual: true })].sort()).toEqual(['u2', 'u3']);
        expect(clashingUnions(data, P('H'), { order: [U('u1'), U('u2'), U('u3')], manual: false }).size).toBe(0);
    });

    it('the arrows say whom they move, the end ones disabled; "By dates" only set by hand and editable', () => {
        const first = marriageOrderMoveHtml('Anna Kmínková', 0, 3);
        expect(first).toContain('aria-label="Move Anna Kmínková up" disabled');
        expect(first).not.toContain('aria-label="Move Anna Kmínková down" disabled');
        expect(marriageOrderMoveHtml('Marie', 2, 3)).toContain('aria-label="Move Marie down" disabled');
        expect(marriageOrderMoveHtml('<b>', 1, 3)).toContain('Move &lt;b&gt; up');
        expect(marriageOrderStateHtml(true, true)).toContain('mo-bydates');
        expect(marriageOrderStateHtml(true, false)).not.toContain('mo-bydates');
        expect(marriageOrderStateHtml(false, true)).not.toContain('mo-bydates');
        expect(marriageOrderStateHtml(false, true)).toContain('tabindex="-1"');
    });
});

describe('Save in the relationships editor\'s session (spec 152 §1, §3)', () => {
    const TREE = 'marriage-order-ui-test-tree' as TreeId;
    let logged: string[];

    beforeEach(() => {
        setLanguage('cs');
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        logged = [];
        vi.spyOn(AuditLogManager, 'log').mockImplementation((_t, _a, text) => { logged.push(text); });
        const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
        dm.data = family();
        dm.currentTreeId = TREE;
        dm.viewMode = false;
        dm.pendingBefore = null;
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree(TREE);
    });

    const h = () => DataManager.getData().persons[P('H')];

    /** What the panel's Save does: the field changes, then the order, in one batch of the open session. */
    const save = (changes: Array<[PartnershipId, Partial<Partnership>]>, order: PartnershipId[] | null, manual: boolean | null) => {
        DataManager.runBatch(null, () => {
            for (const [id, c] of changes) DataManager.updatePartnership(id, c);
            saveMarriageOrder(P('H'), order, manual);
        });
        DataManager.commitEditSession(null);
    };

    it('only the order moved: one undo step named after it, a line in the change log', () => {
        expect(DataManager.beginEditSession()).toBe(true);
        save([], [U('u3'), U('u1'), U('u2')], true);
        expect(h().partnerships).toEqual(['u3', 'u1', 'u2']);
        expect(h().marriageOrderManual).toBe(true);
        expect(UndoManager.peekUndoDescription()).toBe('Pořadí sňatků: Josef Ostružina');
        expect(logged).toContain('Aktualizace Josef Ostružina: Pořadí sňatků');
        DataManager.undo();
        expect(h().marriageOrderManual).toBeUndefined();
        expect(h().partnerships).toEqual(['u2', 'u3', 'u1']);
        expect(UndoManager.canUndo()).toBe(false);
    });

    it('with another change: today\'s name of the step, the order in it, one step back undoes both', () => {
        expect(DataManager.beginEditSession()).toBe(true);
        save([[U('u1'), { startPlace: 'Dolní Lhota' }]], [U('u3'), U('u1'), U('u2')], true);
        expect(UndoManager.peekUndoDescription()).not.toBe('Pořadí sňatků: Josef Ostružina');
        DataManager.undo();
        expect(h().marriageOrderManual).toBeUndefined();
        expect(DataManager.getData().partnerships[U('u1')].startPlace).toBeUndefined();
        expect(UndoManager.canUndo()).toBe(false);
    });

    it('a field change that changes nothing does not lose the step of the order', () => {
        expect(DataManager.beginEditSession()).toBe(true);
        save([[U('u1'), { startDate: '1866' }]], [U('u3'), U('u1'), U('u2')], true);
        expect(UndoManager.peekUndoDescription()).toBe('Pořadí sňatků: Josef Ostružina');
        DataManager.undo();
        expect(h().marriageOrderManual).toBeUndefined();
    });

    it('a person update that changes nothing inside the batch does not lose the step either', () => {
        expect(DataManager.beginEditSession()).toBe(true);
        DataManager.runBatch(null, () => {
            DataManager.updatePerson(P('H'), { firstName: h().firstName });
            saveMarriageOrder(P('H'), [U('u3'), U('u1'), U('u2')], true);
        });
        DataManager.commitEditSession(null);
        expect(UndoManager.peekUndoDescription()).toBe('Pořadí sňatků: Josef Ostružina');
        DataManager.undo();
        expect(h().marriageOrderManual).toBeUndefined();
    });

    it('"By dates" clears the mark in the same step, the list stays', () => {
        DataManager.setMarriageOrder(P('H'), [U('u3'), U('u1'), U('u2')]);
        expect(DataManager.beginEditSession()).toBe(true);
        save([], null, false);
        expect(h().marriageOrderManual).toBeUndefined();
        expect(h().partnerships).toEqual(['u3', 'u1', 'u2']);
        DataManager.undo();
        expect(h().marriageOrderManual).toBe(true);
    });
});
