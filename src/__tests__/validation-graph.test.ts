/**
 * The graph checks of the data check (audit of 16 Dec 2026, points 2–5):
 * - the summary (counts of errors and warnings, as after an import or before
 *   a merge) skips the checks that give only information, so a tree full of
 *   people of one name builds no pairs, and gives the same errors and
 *   warnings as the full check;
 * - a cycle names only the people on it, whatever the order of the persons;
 * - the generation check walks every group of the tree, not only the first;
 * - the cycle walk visits every person once and does not exhaust the stack on
 *   a very deep line.
 *
 * All people are invented (the Test and Lhoták families).
 */

import { describe, it, expect } from 'vitest';
import { validateTreeData, findAncestorCycle, type ValidationIssue } from '../validation.js';
import { StromData, Person, PersonId, PartnershipId, Partnership } from '../types.js';

function person(id: string, parents: string[] = [], firstName = id, lastName = 'Test'): Person {
    return {
        id: id as PersonId, firstName, lastName, gender: 'male', isPlaceholder: false,
        parentIds: parents as PersonId[], childIds: [] as PersonId[], partnerships: [] as PartnershipId[],
    };
}

/** A tree of the people in the given order, with the child links filled in from the parent links. */
function tree(people: Person[], partnerships: Partnership[] = []): StromData {
    const persons = Object.fromEntries(people.map(p => [p.id, p])) as Record<PersonId, Person>;
    for (const p of people) {
        for (const parentId of p.parentIds) {
            const parent = persons[parentId];
            if (parent && !parent.childIds.includes(p.id)) parent.childIds.push(p.id);
        }
    }
    for (const u of partnerships) {
        persons[u.person1Id]?.partnerships.push(u.id);
        persons[u.person2Id]?.partnerships.push(u.id);
    }
    return { persons, partnerships: Object.fromEntries(partnerships.map(u => [u.id, u])) as Record<PartnershipId, Partnership> };
}

/** Every order of the items. */
function permutations<T>(items: T[]): T[][] {
    if (items.length <= 1) return [items];
    return items.flatMap((x, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [x, ...rest]));
}

/** Fresh people (the links are filled in by tree()), in the order of the given ids. */
function inOrder(spec: Record<string, string[]>, order: string[]): Person[] {
    return order.map(id => person(id, spec[id]));
}

const ofType = (issues: ValidationIssue[], type: string): ValidationIssue[] => issues.filter(i => i.type === type);
const key = (i: ValidationIssue): string => `${i.severity}|${i.type}|${(i.personIds ?? []).join(',')}|${(i.partnershipIds ?? []).join(',')}`;

describe('summary of the data check (audit point 2)', () => {
    it('builds no pairs of possible duplicates for many people of one name', () => {
        const people = Array.from({ length: 300 }, (_, i) => person(`P${i}`, [], 'Jan'));
        const data = tree(people);
        const full = validateTreeData(data);
        expect(ofType(full.issues, 'possibleDuplicate')).toHaveLength(300 * 299 / 2);

        const summary = validateTreeData(data, { summary: true });
        expect(summary.issues.filter(i => i.severity === 'info')).toEqual([]);
        expect(summary.stats).toEqual({ errors: full.stats.errors, warnings: full.stats.warnings, infos: 0 });
        // The full check is not changed by the summary.
        expect(validateTreeData(data).issues.map(key)).toEqual(full.issues.map(key));
    });

    it('gives the same errors and warnings as the full check on a tree with real problems', () => {
        const people = [
            person('A', ['B']), person('B', ['A']),                  // a cycle
            person('C', ['G1', 'G2', 'G3']),                         // three parents
            person('G1'), person('G2'), person('G3'),
            person('D', ['Missing']),                                // a parent who is not there
            person('E1', [], 'Jan', 'Lhoták'), person('E2', [], 'Jan', 'Lhoták'),   // possible duplicate
        ];
        people[7].birthDate = '1890';
        people[8].birthDate = '1890';
        people[7].events = [{ id: 'ev1', type: 'custom', date: 'nonsense' }];   // no label, bad date
        const data = tree(people, [
            { id: 'u1' as PartnershipId, person1Id: 'G1' as PersonId, person2Id: 'G1' as PersonId, childIds: [], status: 'married' },
        ]);
        const full = validateTreeData(data);
        const summary = validateTreeData(data, { summary: true });
        expect(full.stats.errors).toBeGreaterThan(0);
        expect(full.stats.warnings).toBeGreaterThan(0);
        expect(full.stats.infos).toBeGreaterThan(0);
        expect(summary.stats.errors).toBe(full.stats.errors);
        expect(summary.stats.warnings).toBe(full.stats.warnings);
        expect(summary.valid).toBe(full.valid);
        expect(summary.issues.map(key)).toEqual(full.issues.filter(i => i.severity !== 'info').map(key));
    });
});

describe('members of a cycle (audit point 3)', () => {
    // Child → parent: D → A → B → A. Only A and B are on the cycle.
    const spec = { D: ['A'], A: ['B'], B: ['A'] };

    it.each(permutations(['D', 'A', 'B']).map(o => [o.join(', '), o]))('names only A and B for the order %s', (_l, order) => {
        const cycles = ofType(validateTreeData(tree(inOrder(spec, order as string[]))).issues, 'cycle');
        expect(cycles).toHaveLength(1);
        expect([...cycles[0].personIds!].sort()).toEqual(['A', 'B']);
        expect(cycles[0].message).toMatch(/^Cycle detected: (A Test → B Test → A Test|B Test → A Test → B Test)$/);
    });

    it('a person who is their own parent is the only member', () => {
        const cycles = ofType(validateTreeData(tree([person('D', ['A']), person('A', ['A'])])).issues, 'cycle');
        expect(cycles).toHaveLength(1);
        expect(cycles[0].personIds).toEqual(['A']);
    });

    it('a common ancestor of two lines is no cycle', () => {
        const people = [person('C', ['P1', 'P2']), person('P1', ['G']), person('P2', ['G']), person('G')];
        expect(ofType(validateTreeData(tree(people)).issues, 'cycle')).toEqual([]);
    });
});

describe('generation check of every group (audit point 4)', () => {
    // D → A → B → A (a cycle) and a separate pair X → Y.
    const spec = { D: ['A'], A: ['B'], B: ['A'], X: ['Y'], Y: [] };
    const conflicts = (order: string[]): string[] =>
        ofType(validateTreeData(tree(inOrder(spec, order))).issues, 'generationConflict')
            .map(i => i.personIds!.join(',')).sort();

    it('finds the same conflicts whatever the order of the persons', () => {
        const expected = conflicts(['D', 'A', 'B', 'X', 'Y']);
        expect(expected.length).toBeGreaterThan(0);
        for (const order of permutations(['D', 'A', 'B', 'X', 'Y'])) {
            expect(conflicts(order)).toEqual(expected);
        }
    });

    it('finds a conflict without a cycle in a group after a group without one', () => {
        // X → Y first; then C whose parents are P and G, where G is P's parent too.
        const people = [person('X', ['Y']), person('Y'), person('C', ['P', 'G']), person('P', ['G']), person('G')];
        const result = validateTreeData(tree(people));
        expect(ofType(result.issues, 'cycle')).toEqual([]);
        const found = ofType(result.issues, 'generationConflict').map(i => i.personIds!.join(','));
        expect(found.length).toBeGreaterThan(0);
        expect(found.every(id => ['C', 'P', 'G'].includes(id))).toBe(true);
    });

    it('reports one person once', () => {
        // Many lines of different length to one ancestor G.
        const people = [person('G'), person('L1', ['G']), person('L2', ['L1']), person('L3', ['L2'])];
        for (let i = 0; i < 6; i++) people.push(person(`C${i}`, ['G', 'L3']));
        const found = ofType(validateTreeData(tree(people)).issues, 'generationConflict').map(i => i.personIds!.join(','));
        expect(new Set(found).size).toBe(found.length);
    });
});

describe('walk of the cycle check (audit point 5)', () => {
    it('reads each person\'s parents once on a long line', () => {
        const n = 2000;
        const people = Array.from({ length: n }, (_, i) => person(`P${i}`, i > 0 ? [`P${i - 1}`] : []));
        const data = tree(people);
        let reads = 0;
        for (const p of Object.values(data.persons)) {
            const parents = p.parentIds;
            Object.defineProperty(p, 'parentIds', { get: () => { reads++; return parents; } });
        }
        expect(findAncestorCycle(data)).toBeNull();
        expect(reads).toBeLessThanOrEqual(n);
    });

    it('does not exhaust the stack on a very deep line', () => {
        const n = 20_000;
        const people = Array.from({ length: n }, (_, i) => person(`P${i}`, i > 0 ? [`P${i - 1}`] : []));
        const data = tree(people);
        expect(findAncestorCycle(data)).toBeNull();
        expect(ofType(validateTreeData(data, { summary: true }).issues, 'cycle')).toEqual([]);
        // The first person's parent is the last: one long cycle of all of them.
        data.persons['P0' as PersonId].parentIds = [`P${n - 1}` as PersonId];
        expect(findAncestorCycle(data)).toHaveLength(n);
    });
});
