/**
 * Spec 178 §15 (K9): the groups of "Reassign…" (the other parent's partners,
 * a fitting age, the others, born after the child last), the couples of
 * "Move to another couple…" (nearby first, the others by the wedding's year,
 * the search) and DataManager.moveChildToCouple (both sides of the links, the
 * couple's children, the kinds of the links, one undo step, the refusals).
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { StromData, PersonId, PartnershipId, TreeId, Gender, Person } from '../types.js';
import { reassignGrouping, moveCoupleOptions, filterCouples, currentCouple } from '../relink-candidates.js';

const TREE = 'relink-test-tree' as TreeId;

function reset(): void {
    vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
    vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
    const dm = DataManager as unknown as {
        data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null;
    };
    dm.data = { persons: {}, partnerships: {} };
    dm.currentTreeId = TREE;
    dm.viewMode = false;
    dm.pendingBefore = null;
    UndoManager.setActiveTree(null);
    UndoManager.setActiveTree(TREE);
}

beforeEach(reset);

function add(firstName: string, gender: Gender, birthDate?: string): PersonId {
    return DataManager.createPerson({ firstName, lastName: 'Test', gender, ...(birthDate ? { birthDate } : {}) }).id;
}

/**
 * Grandparents G ⚭ H (1850) with children F (the father) and U (his sister);
 * U ⚭ V (1885); F ⚭ M (the mother, 1878) with the child C (*1880) and F ⚭ R
 * (1886, the second wife); an unrelated couple P ⚭ Q (1906) and S ⚭ T (no
 * year); C's own child K; Y born after C, O far older.
 */
function family() {
    const G = add('G', 'male', '1825'); const H = add('H', 'female', '1830');
    const F = add('F', 'male', '1851'); const U = add('U', 'female', '1855');
    const V = add('V', 'male', '1850');
    const M = add('M', 'female', '1856'); const R = add('R', 'female', '1862');
    const C = add('C', 'male', '1880'); const K = add('K', 'male', '1910');
    const P = add('P', 'male', '1870'); const Q = add('Q', 'female', '1874');
    const S = add('S', 'male'); const T = add('T', 'female');
    const Y = add('Y', 'female', '1888'); const O = add('O', 'male', '1800');
    const union = (a: PersonId, b: PersonId, startDate?: string): PartnershipId => {
        const id = DataManager.createPartnership(a, b)!.id;
        if (startDate) DataManager.updatePartnership(id, { startDate });
        return id;
    };
    const uGH = union(G, H, '1850');
    const uFM = union(F, M, '1878');
    const uFR = union(F, R, '1886');
    const uUV = union(V, U, '1885');
    const uPQ = union(P, Q, '1906');
    const uST = union(S, T);
    for (const ch of [F, U]) { DataManager.addParentChild(G, ch, uGH); DataManager.addParentChild(H, ch, uGH); }
    DataManager.addParentChild(F, C, uFM); DataManager.addParentChild(M, C, uFM);
    DataManager.addParentChild(C, K);
    // K's unknown other parent: its "?" family, as on loading a tree.
    DataManager.ensureSingleParentFamilies();
    return { G, H, F, U, V, M, R, C, K, P, Q, S, T, Y, O, uGH, uFM, uFR, uUV, uPQ, uST };
}

const persons = (): Person[] => DataManager.getAllPersons();
const nameOf = (p: Person): string => p.firstName;

describe('Reassign… groups (spec 178 §15)', () => {
    it('the other parent\'s partners first with their marriage, then a fitting age, the others, born after the child last', () => {
        const f = family();
        const data = DataManager.getData();
        // Moving C's link to its mother M: F stays.
        const g = reassignGrouping(data, f.C, f.M, persons().filter(p => p.id !== f.C && p.id !== f.F && p.id !== f.M));
        expect(g.groupOf(f.R)).toBe('partnersOfOther');
        expect(g.marriedTo.get(f.R)).toEqual({ partnerId: f.F, year: 1886 });
        // Born 15–50 years before 1880.
        expect(g.groupOf(f.H)).toBe('fitAge');   // 1830: 50 years
        expect(g.groupOf(f.U)).toBe('fitAge');   // 1855
        expect(g.groupOf(f.Q)).toBe('other');    // 1874: 6 years
        expect(g.groupOf(f.O)).toBe('other');    // 1800: 80 years
        expect(g.groupOf(f.S)).toBe('other');    // no birth year
        expect(g.groupOf(f.Y)).toBe('bornAfter');
        expect(g.groupOf(f.K)).toBe('bornAfter');
    });

    it('a partner of the parent who stays born after the child is still last', () => {
        const f = family();
        DataManager.updatePerson(f.R, { birthDate: '1890' });
        const g = reassignGrouping(DataManager.getData(), f.C, f.M, persons());
        expect(g.groupOf(f.R)).toBe('bornAfter');
    });

    it('a child without a birth year: only the other parent\'s partners stand out', () => {
        const f = family();
        DataManager.updatePerson(f.C, { birthDate: '' });
        const g = reassignGrouping(DataManager.getData(), f.C, f.M, persons());
        expect(g.groupOf(f.R)).toBe('partnersOfOther');
        expect(g.groupOf(f.U)).toBe('other');
        expect(g.groupOf(f.Y)).toBe('other');
    });
});

describe('Move to another couple… candidates (spec 178 §15)', () => {
    it('nearby: the parents\' other unions, their siblings\' unions, the grandparents\'; others by the wedding\'s year, none last', () => {
        const f = family();
        const data = DataManager.getData();
        const c = moveCoupleOptions(data, f.C, nameOf);
        expect(c.current?.id).toBe(f.uFM);
        expect(new Set(c.parents)).toEqual(new Set([f.F, f.M]));
        expect(c.near.map(x => x.id)).toEqual([f.uFR, f.uUV, f.uGH]);
        expect(c.other.map(x => x.id)).toEqual([f.uPQ, f.uST]);
        // The man first, the wedding's year, the children counted.
        const fr = c.near[0];
        expect(fr.label).toBe('F + R');
        expect(fr.year).toBe(1886);
        expect(fr.children).toBe(0);
        const uv = c.near[1];
        expect(uv.label).toBe('V + U');
        expect(c.near[2].children).toBe(2);
    });

    it('never the current couple, the child\'s descendants, a "?" stand-in or a locked person', () => {
        const f = family();
        const K2 = add('L', 'female', '1912');
        const uKL = DataManager.createPartnership(f.K, K2)!.id;
        // A child of P with an unknown other parent gets a "?" family.
        const W = add('W', 'male', '1900');
        DataManager.addParentChild(f.P, W);
        DataManager.ensureSingleParentFamilies();
        const data = DataManager.getData();
        const ids = (c: ReturnType<typeof moveCoupleOptions>) => [...c.near, ...c.other].map(x => x.id);
        const all = ids(moveCoupleOptions(data, f.C, nameOf));
        expect(all).not.toContain(f.uFM);
        expect(all).not.toContain(uKL);
        expect(all.some(id => data.partnerships[id].person1Id === f.P && data.partnerships[id].person2Id !== f.Q)).toBe(false);
        const locked = ids(moveCoupleOptions(data, f.C, nameOf, id => id === f.R));
        expect(locked).not.toContain(f.uFR);
    });

    it('the search: every word in the names or the year, accents and case aside', () => {
        const f = family();
        DataManager.updatePerson(f.R, { firstName: 'Růžena' });
        const c = moveCoupleOptions(DataManager.getData(), f.C, nameOf);
        const all = [...c.near, ...c.other];
        expect(filterCouples(all, 'ruzena').map(x => x.id)).toEqual([f.uFR]);
        expect(filterCouples(all, 'f 1886').map(x => x.id)).toEqual([f.uFR]);
        expect(filterCouples(all, '1906').map(x => x.id)).toEqual([f.uPQ]);
        expect(filterCouples(all, '  ')).toHaveLength(all.length);
    });

    it('a child with one parent and its "?" family: that family is the current one, never offered', () => {
        const f = family();
        const W = add('W', 'male', '1900');
        DataManager.addParentChild(f.P, W);
        DataManager.ensureSingleParentFamilies();
        const data = DataManager.getData();
        const c = moveCoupleOptions(data, W, nameOf);
        expect(c.parents).toEqual([f.P]);
        expect(c.current).not.toBeNull();
        expect(c.near.map(x => x.id)).toEqual([f.uPQ]);
        expect(currentCouple(data, data.persons[W])?.id).toBe(c.current?.id);
    });
});

describe('DataManager.moveChildToCouple (spec 178 §15)', () => {
    it('unlinks the child from both parents and links it to both of the couple and its children', () => {
        const f = family();
        expect(DataManager.moveChildToCouple(f.C, f.uPQ)).toBe(true);
        const data = DataManager.getData();
        expect(new Set(data.persons[f.C].parentIds)).toEqual(new Set([f.P, f.Q]));
        expect(data.persons[f.P].childIds).toContain(f.C);
        expect(data.persons[f.Q].childIds).toContain(f.C);
        expect(data.persons[f.F].childIds).not.toContain(f.C);
        expect(data.persons[f.M].childIds).not.toContain(f.C);
        expect(data.partnerships[f.uPQ].childIds).toEqual([f.C]);
        expect(data.partnerships[f.uFM].childIds).toEqual([]);
        // The child's own child is untouched.
        expect(data.persons[f.K].parentIds).toContain(f.C);
    });

    it('a parent in both couples keeps the link and its kind; the new one takes the replaced parent\'s kind', () => {
        const f = family();
        DataManager.setParentRelType(f.C, f.F, 'adoptive');
        DataManager.setParentRelType(f.C, f.M, 'step');
        expect(DataManager.moveChildToCouple(f.C, f.uFR)).toBe(true);
        const c = DataManager.getPerson(f.C)!;
        expect(new Set(c.parentIds)).toEqual(new Set([f.F, f.R]));
        expect(c.parentRelTypes).toEqual({ [f.F]: 'adoptive', [f.R]: 'step' });
        expect(DataManager.getData().partnerships[f.uFR].childIds).toEqual([f.C]);
        expect(DataManager.getData().partnerships[f.uFM].childIds).toEqual([]);
    });

    it('the kinds the two replaced parents shared go to the new couple; mixed kinds give biological', () => {
        const f = family();
        DataManager.setParentRelType(f.C, f.F, 'foster');
        DataManager.setParentRelType(f.C, f.M, 'foster');
        expect(DataManager.moveChildToCouple(f.C, f.uPQ)).toBe(true);
        expect(DataManager.getPerson(f.C)!.parentRelTypes).toEqual({ [f.P]: 'foster', [f.Q]: 'foster' });
        reset();
        const g = family();
        DataManager.setParentRelType(g.C, g.F, 'adoptive');
        expect(DataManager.moveChildToCouple(g.C, g.uPQ)).toBe(true);
        expect(DataManager.getPerson(g.C)!.parentRelTypes).toBeUndefined();
    });

    it('one undo step that says the move and brings everything back', () => {
        const f = family();
        const before = JSON.stringify(DataManager.getData());
        expect(DataManager.moveChildToCouple(f.C, f.uPQ)).toBe(true);
        expect(UndoManager.peekUndoDescription()).toBe('moving C Test (*1880) from F Test (*1851) + M Test (*1856) to P Test (*1870) + Q Test (*1874)');
        DataManager.undo();
        expect(JSON.stringify(DataManager.getData())).toBe(before);
    });

    it('inside the relationships dialog\'s staged step: the step is named by the move', () => {
        const f = family();
        expect(DataManager.beginEditSession()).toBe(true);
        expect(DataManager.moveChildToCouple(f.C, f.uGH)).toBe(true);
        DataManager.commitEditSession(null);
        expect(UndoManager.peekUndoDescription()).toBe('moving C Test (*1880) from F Test (*1851) + M Test (*1856) to G Test (*1825) + H Test (*1830)');
    });

    it('a child with one parent and its "?" family: the stand-in goes, the child is under the couple', () => {
        const f = family();
        const W = add('W', 'male', '1900');
        DataManager.addParentChild(f.P, W);
        DataManager.ensureSingleParentFamilies();
        const stand = DataManager.getPerson(W)!.parentIds.find(id => id !== f.P)!;
        expect(DataManager.getPerson(stand)?.isPlaceholder).toBe(true);
        expect(DataManager.moveChildToCouple(W, f.uST)).toBe(true);
        const data = DataManager.getData();
        expect(new Set(data.persons[W].parentIds)).toEqual(new Set([f.S, f.T]));
        expect(data.persons[stand]).toBeUndefined();
        expect(Object.values(data.partnerships).some(u => u.person1Id === stand || u.person2Id === stand)).toBe(false);
        expect(data.persons[f.P].childIds).not.toContain(W);
    });

    it('refuses a cycle, a locked person and the couple the child has, touching nothing', () => {
        const f = family();
        const L = add('L', 'female', '1912');
        const uKL = DataManager.createPartnership(f.K, L)!.id;
        const before = JSON.stringify(DataManager.getData());
        expect(DataManager.moveChildToCouple(f.C, uKL)).toBe(false);
        expect(DataManager.moveChildToCouple(f.C, f.uFM)).toBe(false);
        expect(DataManager.moveChildToCouple(f.C, 'u_none' as PartnershipId)).toBe(false);
        const dm = DataManager as unknown as { isPersonLocked(id: PersonId): boolean };
        const spy = vi.spyOn(dm, 'isPersonLocked').mockImplementation((id: PersonId) => id === f.M);
        expect(DataManager.moveChildToCouple(f.C, f.uPQ)).toBe(false);
        spy.mockRestore();
        expect(JSON.stringify(DataManager.getData())).toBe(before);
    });
});
