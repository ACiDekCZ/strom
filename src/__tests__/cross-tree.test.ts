/**
 * Cross-tree "Also in" matching (T22): a namesake sister in another tree is
 * not offered as the same person; a real match says what it was found by.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { findCrossTreeMatches, invalidateCache, matchReasonsText, crossTreeCount, groupCrossTreeMatches, crossTreeBubbleHtml } from '../cross-tree.js';
import { quickMatch, findMatches } from '../merge/matching.js';
import { setLanguage } from '../strings.js';
import { Person, PersonId, PartnershipId, StromData, TreeId } from '../types.js';

function person(id: string, firstName: string, lastName: string, gender: 'male' | 'female', extra: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName, lastName, gender,
        isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
        ...extra
    } as Person;
}

/** A tree of one person and, optionally, her parents Jan and Marie Lipa. */
function tree(prefix: string, subject: Partial<Person>, parents: { father?: string; mother?: string; fatherSurname?: string } | null): StromData {
    const persons: Record<string, Person> = {};
    const partnerships: StromData['partnerships'] = {};
    const subjectId = `${prefix}-b` as PersonId;
    const s = person(subjectId, 'Anežka', 'Lipová', 'female', subject);
    persons[subjectId] = s;
    if (parents) {
        const f = person(`${prefix}-f`, parents.father ?? 'Jan', parents.fatherSurname ?? 'Lipa', 'male', { birthDate: '1850' });
        const m = person(`${prefix}-m`, parents.mother ?? 'Marie', 'Lipová', 'female', { birthDate: '1855' });
        const uid = `${prefix}-u` as PartnershipId;
        f.partnerships = [uid];
        m.partnerships = [uid];
        f.childIds = [subjectId];
        m.childIds = [subjectId];
        s.parentIds = [f.id, m.id];
        partnerships[uid] = { id: uid, person1Id: f.id, person2Id: m.id, childIds: [subjectId], status: 'married' } as never;
        persons[f.id] = f;
        persons[m.id] = m;
    }
    return { persons, partnerships } as StromData;
}

/** Anežka married to Karel Novák. */
function withHusband(d: StromData, prefix: string): StromData {
    const uid = `${prefix}-pu` as PartnershipId;
    const husband = person(`${prefix}-h`, 'Karel', 'Novák', 'male', { partnerships: [uid] });
    d.persons[husband.id] = husband;
    d.persons[`${prefix}-b` as PersonId].partnerships = [uid];
    d.partnerships[uid] = { id: uid, person1Id: husband.id, person2Id: `${prefix}-b`, childIds: [], status: 'married' } as never;
    return d;
}

function matchesOf(a: StromData, b: StromData) {
    const trees = new Map<TreeId, { name: string; data: StromData }>([
        ['ta' as TreeId, { name: 'Tree A', data: a }],
        ['tb' as TreeId, { name: 'Tree B', data: b }],
    ]);
    const subject = Object.values(a.persons).find(p => p.firstName === 'Anežka')!;
    invalidateCache();   // results are cached per person id, and the fixtures reuse ids
    return findCrossTreeMatches('ta' as TreeId, subject, trees);
}

describe('cross-tree matching (T22)', () => {
    beforeEach(() => { invalidateCache(); setLanguage('en'); });
    afterEach(() => setLanguage('en'));

    it('two namesakes born a year apart with nothing else in common are no match', () => {
        const m = matchesOf(tree('a', { birthDate: '1885' }, null), tree('b', { birthDate: '1884' }, null));
        expect(m).toHaveLength(0);
    });

    it('a name and a death year alone are no match', () => {
        const m = matchesOf(tree('a', { deathDate: '1950' }, null), tree('b', { deathDate: '1950' }, null));
        expect(m).toHaveLength(0);
    });

    it('sisters of one name whose full birth dates differ are no match, even with the same parents', () => {
        const m = matchesOf(
            tree('a', { birthDate: '1885-03-12' }, {}),
            tree('b', { birthDate: '1884-06-02' }, {}));
        expect(m).toHaveLength(0);
        // The same year does not help when the days disagree.
        const sameYear = matchesOf(
            tree('a', { birthDate: '1885-03-12' }, {}),
            tree('b', { birthDate: '1885-11-20' }, {}));
        expect(sameYear).toHaveLength(0);
    });

    it('birth years far apart rule the match out', () => {
        expect(matchesOf(tree('a', { birthDate: '1885' }, {}), tree('b', { birthDate: '1910' }, {}))).toHaveLength(0);
    });

    it('the same full birth date is a match found by name and birth', () => {
        const m = matchesOf(tree('a', { birthDate: '1885-03-12' }, null), tree('b', { birthDate: '1885-03-12' }, null));
        expect(m).toHaveLength(1);
        expect(m[0].reasons).toEqual(['name', 'birth']);
        expect(matchReasonsText(m[0])).toBe('Matched by: name, birth');
    });

    it('the same birth year and the same parents is a match found by name, birth and parents', () => {
        const m = matchesOf(tree('a', { birthDate: '1885' }, {}), tree('b', { birthDate: '1885-03-12' }, {}));
        expect(m).toHaveLength(1);
        expect(m[0].reasons).toEqual(['name', 'birth', 'parents']);
        expect(matchReasonsText(m[0])).toBe('Matched by: name, birth, parents');
        setLanguage('cs');
        expect(matchReasonsText(m[0])).toBe('Shoda: jméno, narození, rodiče');
        setLanguage('de');
        expect(matchReasonsText(m[0])).toBe('Übereinstimmung: Name, Geburt, Eltern');
    });

    it('parents count by name, not by id, and only when their names agree', () => {
        // Same ids on both sides, but different parents: no parent bonus.
        const other = matchesOf(tree('x', { birthDate: '1885' }, {}), tree('x', { birthDate: '1884' }, { father: 'Václav', mother: 'Anna' }));
        expect(other).toHaveLength(0);
    });

    it('namesake sisters a year apart with the same parents are no match (the T22 pair)', () => {
        const parents = { father: 'Josef', mother: 'Kateřina' };
        expect(matchesOf(tree('a', { birthDate: '1885' }, parents), tree('b', { birthDate: '1884' }, parents))).toHaveLength(0);
        expect(matchesOf(tree('a', { birthDate: '1885-03-12' }, parents), tree('b', { birthDate: '1884' }, parents))).toHaveLength(0);
        // The same year with the same parents stays a match.
        const same = matchesOf(tree('a', { birthDate: '1885' }, parents), tree('b', { birthDate: '1885' }, parents));
        expect(same).toHaveLength(1);
        expect(same[0].reasons).toEqual(['name', 'birth', 'parents']);
    });

    it('a year apart with the same partner is a match found by name and partner', () => {
        const a = withHusband(tree('a', { birthDate: '1885' }, null), 'a');
        const b = withHusband(tree('b', { birthDate: '1884' }, null), 'b');
        const m = matchesOf(a, b);
        expect(m).toHaveLength(1);
        expect(m[0].reasons).toEqual(['name', 'partner']);
    });

    it('one other tree holding the same person twice counts as one tree, both people in the bubble', () => {
        // Tree B has Anežka twice: once with her parents, once alone (another import of her).
        const b = tree('b', { birthDate: '1885-03-12' }, {});
        const twice = person('b2-b', 'Anežka', 'Lipová', 'female', { birthDate: '1885-03-12' });
        b.persons[twice.id] = twice;
        const m = matchesOf(tree('a', { birthDate: '1885-03-12' }, {}), b);
        expect(m).toHaveLength(2);
        expect(crossTreeCount(m)).toBe(1);
        const groups = groupCrossTreeMatches(m);
        expect(groups).toHaveLength(1);
        expect(groups[0].treeName).toBe('Tree B');
        expect(groups[0].matches.map(x => x.personId).sort()).toEqual(['b-b', 'b2-b']);
        const esc = (t: string) => t;
        const html = crossTreeBubbleHtml(m, esc);
        expect(html).toContain('Found in 1 other tree<');
        // The tree's name once (header + twice note aside), both people under it.
        expect(html.match(/cross-tree-tooltip-tree/g)).toHaveLength(1);
        expect(html.match(/cross-tree-tooltip-person/g)).toHaveLength(2);
        expect(html).toContain('In the tree Tree B 2 matches – perhaps one person twice');
        setLanguage('cs');
        const cs = crossTreeBubbleHtml(m, esc);
        expect(cs).toContain('Nalezeno v 1 jiném stromu<');
        expect(cs).toContain('Ve stromu Tree B 2 shody – možná jedna osoba dvakrát');
    });

    it('matches from two trees count two trees and show no twice note', () => {
        const a = tree('a', { birthDate: '1885-03-12' }, null);
        const trees = new Map<TreeId, { name: string; data: StromData }>([
            ['ta' as TreeId, { name: 'Tree A', data: a }],
            ['tb' as TreeId, { name: 'Tree B', data: tree('b', { birthDate: '1885-03-12' }, null) }],
            ['tc' as TreeId, { name: 'Tree C', data: tree('c', { birthDate: '1885-03-12' }, null) }],
        ]);
        invalidateCache();
        const m = findCrossTreeMatches('ta' as TreeId, a.persons['a-b' as PersonId], trees);
        expect(crossTreeCount(m)).toBe(2);
        const html = crossTreeBubbleHtml(m, t => t);
        expect(html).toContain('Found in 2 other trees<');
        expect(html).not.toContain('cross-tree-tooltip-twice');
    });

    it('a matching partner adds to the score and the reasons', () => {
        const a = withHusband(tree('a', {}, null), 'a');
        const b = withHusband(tree('b', {}, null), 'b');
        const r = quickMatch(a.persons['a-b' as PersonId], b.persons['b-b' as PersonId], a, b);
        expect(r.reasons).toEqual(['name', 'partner']);
        expect(r.score).toBeGreaterThanOrEqual(50);
    });
});

/**
 * Matching between trees asks more of a weak match than merging does: a name
 * with one parent and no date, a father of another surname, a merely similar
 * surname with only the birth year are no match (all names invented).
 */
describe('cross-tree matching is stricter than merging', () => {
    beforeEach(() => { invalidateCache(); setLanguage('en'); });

    const subject = (d: StromData, prefix: string) => d.persons[`${prefix}-b` as PersonId];
    const plain = (a: StromData, b: StromData) => quickMatch(subject(a, 'a'), subject(b, 'b'), a, b);

    it('a similar surname, a father of the same first name but another surname, no date: no match', () => {
        // Lipová / Lisová (similarity 0.83), father Jan Lipa / Jan Brož, the mothers differ.
        const a = tree('a', {}, {});
        const b = tree('b', { lastName: 'Lisová' }, { fatherSurname: 'Brož', mother: 'Ludmila' });
        expect(matchesOf(a, b)).toHaveLength(0);
        // Merging keeps its rules: the same pair still scores a match there.
        expect(plain(a, b).score).toBeGreaterThanOrEqual(50);
        expect(plain(a, b).reasons).toEqual(['name', 'parents']);
    });

    it('the same name and one parent with no date is no match; both parents are', () => {
        const a = tree('a', {}, {});
        expect(matchesOf(a, tree('b', {}, { mother: 'Ludmila' }))).toHaveLength(0);
        expect(plain(a, tree('b', {}, { mother: 'Ludmila' })).score).toBeGreaterThanOrEqual(50);
        const both = matchesOf(a, tree('b', {}, {}));
        expect(both).toHaveLength(1);
        expect(both[0].reasons).toEqual(['name', 'parents']);
    });

    it('a father counts only with his surname; a mother by her first name', () => {
        // The same birth year carries the date part: only the parents differ.
        const a = tree('a', { birthDate: '1885' }, {});
        const otherFather = matchesOf(a, tree('b', { birthDate: '1885', lastName: 'Kostová' }, { fatherSurname: 'Brož', mother: 'Ludmila' }));
        expect(otherFather).toHaveLength(0);
        // A mother of another surname (her married one) still counts.
        const b = tree('b', { birthDate: '1885', lastName: 'Kostová' }, { father: 'Václav' });
        b.persons['b-m' as PersonId].lastName = 'Habrová';
        const m = matchesOf(a, b);
        expect(m).toHaveLength(1);
        expect(m[0].reasons).toEqual(['name', 'birth', 'parents']);
    });

    it('the same first name, a surname of similarity about 0.4 and only the same birth year: no match', () => {
        for (const other of ['Kostová', 'Topinková']) {
            const a = tree('a', { birthDate: '1885' }, null);
            const b = tree('b', { birthDate: '1885', lastName: other }, null);
            expect(matchesOf(a, b)).toHaveLength(0);
            expect(plain(a, b).score).toBe(50);
        }
    });

    it('another surname passes with the same birth day', () => {
        const m = matchesOf(tree('a', { birthDate: '1885-03-12' }, null), tree('b', { birthDate: '1885-03-12', lastName: 'Kostová' }, null));
        expect(m).toHaveLength(1);
        expect(m[0].reasons).toEqual(['name', 'birth']);
    });

    it('a similar surname gets 35 for the name, the same surname or its form 45', () => {
        const a = tree('a', { birthDate: '1885-03-12' }, null);
        const similar = matchesOf(a, tree('b', { birthDate: '1885-03-12', lastName: 'Lisová' }, null));
        expect(similar.map(x => x.confidence)).toEqual([75]);
        const accent = matchesOf(a, tree('b', { birthDate: '1885-03-12', lastName: 'Lípová' }, null));
        expect(accent.map(x => x.confidence)).toEqual([85]);
        // Lipa / Lipová is one family by the surname rules (a woman written with the masculine form).
        const form = matchesOf(a, tree('b', { birthDate: '1885-03-12', lastName: 'Lipa' }, null));
        expect(form.map(x => x.confidence)).toEqual([85]);
    });

    it('strong matches stay: name with the birth day, with both parents, with the death day', () => {
        expect(matchesOf(tree('a', { birthDate: '1885-03-12' }, null), tree('b', { birthDate: '1885-03-12' }, null))).toHaveLength(1);
        expect(matchesOf(tree('a', {}, {}), tree('b', {}, {}))).toHaveLength(1);
        const death = matchesOf(tree('a', { deathDate: '1950-07-04' }, null), tree('b', { deathDate: '1950-07-04' }, null));
        expect(death).toHaveLength(1);
        expect(death[0].reasons).toEqual(['name', 'death']);
    });

    it('merging (findMatches) still pairs the weak cases', () => {
        const a = tree('a', {}, {});
        const b = tree('b', {}, { mother: 'Ludmila' });
        const found = findMatches(a, b);
        expect(found.some(m => m.existingId === 'a-b' && m.incomingId === 'b-b')).toBe(true);
    });
});
