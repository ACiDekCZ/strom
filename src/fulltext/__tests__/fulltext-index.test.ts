import { describe, it, expect } from 'vitest';
import { buildFtIndex, buildFtIndexAsync, ftIndexFor, peekFtIndex, resetFtIndexCache, type FtDoc, type FtIndex } from '../fulltext-index.js';
import { searchFt } from '../fulltext-search.js';
import { parseQuery } from '../fulltext-query.js';
import { setLanguage } from '../../strings.js';
import { applyOutputPrivacy } from '../../privacy.js';
import { hrotekTree, VAVRINEC, MARIE, JAN, ELISKA, KAREL, U1 } from './ft-fixture.js';

const YEAR = 2026;

function personDoc(index: FtIndex, id: string): FtDoc {
    return index.byType.get('person')!.find(d => d.id === id)!;
}

function find(index: FtIndex, q: string, type = 'person'): string[] {
    return (searchFt(index, parseQuery(q)).find(g => g.type === type)?.hits ?? []).map(h => h.id);
}

// The labels of roles and events are Czech here (set before the indexes below are built).
setLanguage('cs');

describe('buildFtIndex: what a person is found by (spec 165 inventory, spec 166 C22)', () => {
    const index = buildFtIndex(hrotekTree(), 1);

    it('the names: given names after marriage, the married surname, the other forms', () => {
        expect(find(index, 'Mariana')).toEqual([MARIE]);
        expect(find(index, 'Hrotková')).toContain(MARIE);
        expect(find(index, 'quellmayer')).toEqual([MARIE]);
    });
    it('the occupation is a person\'s, never a note', () => {
        const d = personDoc(index, VAVRINEC);
        expect(d.fields.find(f => f.key === 'occupation')?.text).toBe('Mlynář v Brodci');
        expect(find(index, 'mlynar v brodci')).toEqual([VAVRINEC]);
        // Only Karel's note says it; Vavřinec's occupation is not among the notes.
        expect(find(index, 'Mlynář v Brodci', 'note')).toEqual([`${KAREL}:notes`]);
    });
    it('the places of baptism and burial, the marriage\'s date and place', () => {
        expect(find(index, 'Kvělín')).toEqual(expect.arrayContaining([VAVRINEC]));
        expect(find(index, 'Hřbitov v Talvíně')).toEqual([VAVRINEC]);
        const marriage = personDoc(index, MARIE).fields.find(f => f.key === 'marriage');
        expect(marriage).toMatchObject({ text: '1825-11-20 Talvín', ref: U1 });
        expect(find(index, '1825')).toEqual([MARIE, VAVRINEC].sort((a, b) => index.byType.get('person')!.find(d => d.id === a)!.title.localeCompare(index.byType.get('person')!.find(d => d.id === b)!.title, 'cs')));
    });
    it('a godparent and a witness: the role, whose event, the people around one\'s own event', () => {
        const role = personDoc(index, JAN).fields.find(f => f.key === 'role')!;
        expect(role.ref).toBe('e-god');
        expect(role.text).toContain('Tomáš Talvenský');
        expect(find(index, 'kmotr Talvensky')).toContain(JAN);
        // Josef Talvenský, not in the tree, the godparent at Vavřinec's baptism.
        expect(find(index, 'Josef Talvenský')).toEqual([VAVRINEC]);
        expect(find(index, 'kovar')).toEqual([VAVRINEC]);
    });
    it('the cause, the house, the open question, the reference number, a custom event\'s name', () => {
        expect(find(index, 'cholera')).toEqual([VAVRINEC]);
        expect(find(index, 'čp. 12')).toEqual([VAVRINEC]);
        expect(find(index, 'kmotrem')).toEqual([VAVRINEC]);
        expect(find(index, 'P0012')).toEqual([VAVRINEC]);
        expect(find(index, 'převzetí mlýna')).toEqual([VAVRINEC]);
    });
    it('no titles of the name (as today)', () => {
        const t = hrotekTree();
        t.persons[VAVRINEC].titleBefore = 'Ing.';
        expect(find(buildFtIndex(t, 1), 'Ing.')).toEqual([]);
    });
});

describe('buildFtIndex: the other types', () => {
    const index = buildFtIndex(hrotekTree(), 1);
    const ids = (type: string): string[] => (index.byType.get(type as never) ?? []).map(d => d.id).sort();

    it('every note goes to Notes: the person\'s, an event\'s, the couple\'s, a couple event\'s, a story\'s', () => {
        expect(ids('note')).toEqual([`${VAVRINEC}:e-bapt`, `${VAVRINEC}:notes`, `${VAVRINEC}:story`, `${ELISKA}:notes`, `${KAREL}:notes`,
            `${U1}:ce1`, `${U1}:note`].sort());
    });
    it('stories of a person and of a couple, a couple by its places and events without the notes', () => {
        expect(ids('story')).toEqual([`couple:${U1}`, `person:${VAVRINEC}`]);
        const couple = index.byType.get('couple')![0];
        expect(couple.owners).toEqual([VAVRINEC, MARIE]);
        expect(couple.fields.some(f => f.text.includes('třikrát'))).toBe(false);
        expect(couple.fields.map(f => f.key)).toEqual(['place', 'participant', 'event']);
    });
    it('sources with who cites them, materials, research items with their numbers, places, lines and lists', () => {
        expect(ids('source')).toEqual(['s1', 's2']);
        expect(ids('media')).toEqual(['m1']);
        expect(index.byType.get('media')![0].owners).toEqual([VAVRINEC]);
        const research = index.byType.get('research')!;
        expect(research.map(d => d.kind).sort()).toEqual(['conflict', 'hypo', 'searched', 'waiting']);
        expect(research.find(d => d.kind === 'hypo')!.num).toEqual({ kind: 'h', n: 22 });
        expect(research.find(d => d.kind === 'conflict')!.num).toEqual({ kind: 'x', n: 5 });
        const place = index.byType.get('place')!;
        expect(place).toHaveLength(1);
        expect(place[0]).toMatchObject({ id: 'brodec', ref: 'L1', title: 'Brodec' });
        expect(place[0].fields.map(f => f.key)).toEqual(['name', 'name', 'alias', 'why']);
        expect(ids('list')).toEqual(['line:l1', 'list:pl1']);
    });
    it('the batched building gives the same index', async () => {
        const batched = await buildFtIndexAsync(hrotekTree(), 1, { batch: 3 });
        expect(batched.count).toBe(index.count);
        for (const [type, docs] of index.byType) expect(batched.byType.get(type)).toEqual(docs);
    });
    it('one index per revision: the same promise while it builds, a new one after a change', async () => {
        resetFtIndexCache();
        const data = hrotekTree();
        const a = ftIndexFor(data, 5, { batch: 2 });
        expect(ftIndexFor(data, 5)).toBe(a);
        expect(peekFtIndex(data, 5)).toBeNull();
        const built = await a;
        expect(peekFtIndex(data, 5)).toBe(built);
        expect(await ftIndexFor(data, 5)).toBe(built);
        const next = await ftIndexFor(data, 6);
        expect(next).not.toBe(built);
        expect(peekFtIndex(data, 5)).toBeNull();
        resetFtIndexCache();
    });
});

describe('a story read without markdown (spec 165 §2)', () => {
    it('a phrase over a bold run finds the story, the field keeps the text as written', () => {
        const data = hrotekTree();
        data.persons[MARIE].story = { title: 'Marie', text: 'Marie se narodila **14. ledna 1931** v [Brodci](https://example.org/b).' };
        const index = buildFtIndex(data, 1);
        expect(find(index, '"narodila 14. ledna 1931 v brodci"', 'story')).toEqual([`person:${MARIE}`]);
        const doc = index.byType.get('story')!.find(d => d.id === `person:${MARIE}`)!;
        expect(doc.fields.find(f => f.key === 'text')!.text).toContain('**14. ledna 1931**');
        expect(find(index, 'example', 'story')).toEqual([]);
    });
});

describe('a field that is not prose is folded as written (spec 165 §2, N1)', () => {
    it('a file\'s name, a REFN and a reference keep their underscores in the index', () => {
        const data = hrotekTree();
        data.media!.m1.name = '_scan_.jpg';
        data.persons[MARIE].refn = '__init__';
        data.sources!.s1.reference = 'https://example.org/_x_/kv-n-3';
        const index = buildFtIndex(data, 1);
        const fold = (type: string, id: string, key: string): string | undefined =>
            index.byType.get(type as 'media')!.find(d => d.id === id)!.fields.find(f => f.key === key)?.fold;
        expect(fold('media', 'm1', 'mediaName')).toBe('_scan_.jpg');
        expect(fold('person', MARIE, 'refn')).toBe('__init__');
        expect(fold('source', 's1', 'reference')).toBe('https://example.org/_x_/kv-n-3');
    });
});

describe('the protection of the living (spec 165 K1.6)', () => {
    // What a copy holds (an HTML export, a gift): the data protected by the export.
    const own = buildFtIndex(hrotekTree(), 1);
    const copy = buildFtIndex(applyOutputPrivacy(hrotekTree(), 'initials', YEAR), 1);
    const viaOption = buildFtIndex(hrotekTree(), 1, { privacy: 'initials', currentYear: YEAR });

    it('the own tree finds a living person by every detail', () => {
        expect(find(own, 'Mlynářka')).toEqual([ELISKA]);
        expect(find(own, 'Bydlí ve mlýně', 'note')).toEqual([`${ELISKA}:notes`]);
        expect(find(own, '1990')).toEqual([ELISKA]);
    });
    for (const [name, index] of [['a copy', copy], ['the privacy option', viaOption]] as const) {
        it(`${name}: a living person is found by nothing the copy hides`, () => {
            expect(find(index, 'Mlynářka')).toEqual([]);
            expect(find(index, 'Bydlí ve mlýně', 'note')).toEqual([]);
            expect(find(index, '1990-05')).toEqual([]);
            // Born in Brodec: the place is hidden too.
            expect(find(index, 'Brodec')).not.toContain(ELISKA);
        });
        it(`${name}: a deceased person is found as in the own tree`, () => {
            expect(find(index, 'Poslední mlynář', 'note')).toEqual([`${KAREL}:notes`]);
            expect(find(index, 'mlynar')).toEqual(expect.arrayContaining([KAREL, VAVRINEC]));
            expect(find(index, 'Brodec')).toEqual(expect.arrayContaining([KAREL, VAVRINEC]));
        });
    }
});
