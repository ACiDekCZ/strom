import { describe, it, expect } from 'vitest';
import { diffSourceValues, diffValues } from '../research-changes.js';
import { StromData, Person, PersonId } from '../types.js';

function person(id: string, first: string, extra: Partial<Person> = {}): Person {
    return { id: id as PersonId, firstName: first, lastName: 'Berg', gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra };
}

function tree(persons: Person[], sources: Record<string, { id: string; title: string }> = {}): StromData {
    return { version: 11, persons: Object.fromEntries(persons.map(p => [p.id, p])), partnerships: {}, sources } as unknown as StromData;
}

describe('values the research version would overwrite', () => {
    it('one row per value here that changes or goes; values only there are counted as added', () => {
        const here = tree([person('a', 'Ida', { birthDate: '1825-03-12', birthPlace: 'Voss', deathPlace: '' })]);
        const there = tree([person('a', 'Ida', { birthDate: '1825-03-12', birthPlace: 'Bergen', deathPlace: 'Oslo' })]);
        const d = diffValues(here, there);
        expect(d.rows).toEqual([{ personId: 'a', name: 'Ida Berg', field: 'birthPlace', here: 'Voss', there: 'Bergen' }]);
        expect(d.addedFacts).toBe(1);
        expect(d.addedPersons).toBe(0);
    });

    it('B18-1: a title the version takes away is a value it overwrites ("Nothing is overwritten" never hides it)', () => {
        const here = tree([person('a', 'Ida', { titleBefore: 'Ing.', titleAfter: 'st.' })]);
        const there = tree([person('a', 'Ida')]);
        expect(diffValues(here, there).rows).toEqual([{ personId: 'a', name: 'Ida Berg', field: 'name', here: 'Ing. Ida Berg st.', there: 'Ida Berg' }]);
        // A title the version adds changes the name as any name change does.
        expect(diffValues(there, here).rows).toEqual([{ personId: 'a', name: 'Ida Berg', field: 'name', here: 'Ida Berg', there: 'Ing. Ida Berg st.' }]);
    });

    it('a citation cited here and not there goes (V-J), with the source titles', () => {
        const sources = { s1: { id: 's1', title: 'Křest – Ida Berg · s. 112' }, s2: { id: 's2', title: 'Křest – Ida Berg · s. 113' } };
        const here = tree([person('a', 'Ida', { birthSourceIds: ['s1', 's2'] })], sources);
        const there = tree([person('a', 'Ida', { birthSourceIds: ['s1'] })], sources);
        expect(diffValues(here, there).rows).toEqual([
            { personId: 'a', name: 'Ida Berg', field: 'citation', of: 'birth', here: 'Křest – Ida Berg · s. 113', there: 'Křest – Ida Berg · s. 112' },
        ]);
    });

    it('a person missing there, events by id, an open conflict marked, added people and their facts', () => {
        const here = tree([
            person('a', 'Ole', { events: [{ id: 'e1', type: 'occupation', note: 'sedlák' }, { id: 'e2', type: 'residence', place: 'Voss' }] }),
            person('b', 'Karl'),
        ]);
        const there = tree([
            person('a', 'Ole', { events: [{ id: 'e1', type: 'occupation', note: 'chalupník' }],
                research: { conflicts: [{ id: 'X0001', fact: 'OCCU', status: 'open', values: [] }] } as never }),
            person('c', 'Nils', { birthDate: '1850' }),
        ]);
        const d = diffValues(here, there);
        expect(d.rows).toEqual([
            { personId: 'b', name: 'Karl Berg', field: 'person', here: 'Karl Berg', there: '' },
            { personId: 'a', name: 'Ole Berg', field: 'eventValue', here: 'sedlák', there: 'chalupník', of: 'occupation', conflict: true },
            { personId: 'a', name: 'Ole Berg', field: 'event', here: 'Voss', there: '', of: 'residence' },
        ]);
        expect(d.addedPersons).toBe(1);
        expect(d.addedFacts).toBe(1);
    });

    it('a parent here who is not one there, asked for by the dialog: one row with the parents here and there', () => {
        const id = (...ids: string[]) => ids as PersonId[];
        const parents = [person('o', 'Ole'), person('i', 'Ida'), person('m', 'Mari')];
        const here = tree([...parents, person('k', 'Karl', { parentIds: id('o', 'i') })]);
        const rows = (a: StromData, b: StromData) => diffValues(a, b, { parents: true }).rows;
        const row = { personId: 'k', name: 'Karl Berg', field: 'parents', here: 'Ole Berg, Ida Berg' };
        expect(rows(here, tree([...parents, person('k', 'Karl')]))).toEqual([{ ...row, there: '' }]);
        expect(rows(here, tree([...parents, person('k', 'Karl', { parentIds: id('o', 'm') })]))).toEqual([{ ...row, there: 'Ole Berg, Mari Berg' }]);
        // Only another order, a parent only there, a placeholder: nothing here goes.
        expect(rows(here, tree([...parents, person('k', 'Karl', { parentIds: id('i', 'o') })]))).toEqual([]);
        expect(rows(tree([...parents, person('k', 'Karl')]), here)).toEqual([]);
        const unknown = person('u', '', { isPlaceholder: true });
        expect(rows(tree([...parents, unknown, person('k', 'Karl', { parentIds: id('o', 'u') })]), tree([...parents, unknown, person('k', 'Karl', { parentIds: id('o') })]))).toEqual([]);
        // A parent the version does not have at all: their own row says it.
        expect(rows(here, tree([parents[0], parents[2], person('k', 'Karl', { parentIds: id('o') })])).map(r => r.field)).toEqual(['person']);
        // Not asked for: as before (what loads quietly does not change).
        expect(diffValues(here, tree([...parents, person('k', 'Karl')])).rows).toEqual([]);
    });

    it('nothing overwritten: no rows', () => {
        const here = tree([person('a', 'Ida')]);
        const there = tree([person('a', 'Ida', { birthDate: '1825' })]);
        expect(diffValues(here, there)).toEqual({
            rows: [], addedPersons: 0, addedFacts: 1,
            filled: [{ personId: 'a', name: 'Ida Berg', field: 'birthDate', here: '', there: '1825', date: true }],
            numbersAdded: { image: 0, folio: 0 },
        });
    });

    it('events read anew from the research\'s file (new ids each reading) pair by what they say: nothing goes that stays (the showcase round)', () => {
        const ev = (id: string, extra: object) => ({ id, ...extra }) as never;
        const here = tree([person('a', 'Ida', { events: [
            ev('h1', { type: 'baptism', date: '1931-01-18', place: 'Voss' }),
            ev('h2', { type: 'custom', customLabel: 'Pověst', note: 'Vodítko' }),
            ev('h3', { type: 'occupation', note: 'sedlák' }),
            ev('h4', { type: 'residence', place: 'Voss', date: '1950' }),
        ] })]);
        // The same file read again: other ids, the same events — nothing to say.
        const same = tree([person('a', 'Ida', { events: [
            ev('t1', { type: 'baptism', date: '1931-01-18', place: 'Voss' }),
            ev('t2', { type: 'custom', customLabel: 'Pověst', note: 'Vodítko' }),
            ev('t3', { type: 'occupation', note: 'sedlák' }),
            ev('t4', { type: 'residence', place: 'Voss', date: '1950' }),
        ] })]);
        expect(diffValues(here, same)).toEqual({ rows: [], addedPersons: 0, addedFacts: 0, filled: [], numbersAdded: { image: 0, folio: 0 } });
        // Changed there: the occupation's value (one of its type each side), the residence's place (same date);
        // the custom one gone; a new one added.
        const there = tree([person('a', 'Ida', { events: [
            ev('t1', { type: 'baptism', date: '1931-01-18', place: 'Voss' }),
            ev('t3', { type: 'occupation', note: 'chalupník' }),
            ev('t4', { type: 'residence', place: 'Bergen', date: '1950' }),
            ev('t5', { type: 'emigration', date: '1951' }),
        ] })]);
        const d = diffValues(here, there);
        expect(d.rows.map(r => [r.field, r.of, r.here, r.there])).toEqual([
            ['event', 'custom', 'Vodítko', ''],
            ['eventValue', 'occupation', 'sedlák', 'chalupník'],
            ['eventPlace', 'residence', 'Voss', 'Bergen'],
        ]);
        expect(d.addedFacts).toBe(1);
    });

    it('a note line an earlier import made of the age at the birth is no change where the research has that age (1109)', () => {
        // Stored before: BIRT > AGE became a line of the note, in the language of the import.
        const here = tree([person('a', 'Ida', { notes: 'Narození: Věk: 32 let\nKmotr z Voss' })]);
        const there = tree([person('a', 'Ida', { notes: 'Kmotr z Voss', birthAge: '32 years' })]);
        expect(diffValues(here, there).rows).toEqual([]);
        // Another age, or text the research does not have, is still a change.
        const other = tree([person('a', 'Ida', { notes: 'Kmotr z Voss', birthAge: '33 years' })]);
        expect(diffValues(here, other).rows.map(r => r.field)).toEqual(['notes']);
        const more = tree([person('a', 'Ida', { notes: 'Birth: Age: 32 years\nKmotr z Voss\nVlastní řádek' })]);
        expect(diffValues(more, there).rows).toEqual([
            { personId: 'a', name: 'Ida Berg', field: 'notes', here: 'Birth: Age: 32 years\nKmotr z Voss\nVlastní řádek', there: 'Kmotr z Voss' },
        ]);
        // Without the age there, the line is the user's note.
        const noAge = tree([person('a', 'Ida', { notes: 'Kmotr z Voss' })]);
        expect(diffValues(here, noAge).rows.map(r => r.field)).toEqual(['notes']);
    });
});

describe('the sources\' own texts the research version replaces (N4, N5)', () => {
    const src = (extra: Record<string, unknown> = {}, id = 's1') => ({ [id]: { id, title: 'Baptisms Voss', repository: 'Bergen archive', refn: 'S0001', ...extra } });
    const cited = (sources: Record<string, never>, id = 's1') => tree([person('a', 'Ida', { birthSourceIds: [id] })], sources);
    const note = { sourceId: 's1', title: 'Baptisms Voss', field: 'note' };

    it('a note edited, added or taken off here: a row of the source, never a citation gone', () => {
        const [here, there] = [cited(src({ note: 'Mine' }) as never), cited(src({ note: 'Theirs' }) as never)];
        expect(diffValues(here, there).rows).toEqual([]);
        expect(diffSourceValues(here, there)).toEqual([{ ...note, here: 'Mine', there: 'Theirs' }]);
        expect(diffSourceValues(here, cited(src() as never))).toEqual([{ ...note, here: 'Mine', there: '' }]);
        // A note only there replaces nothing.
        expect(diffSourceValues(cited(src() as never), there)).toEqual([]);
        expect(diffSourceValues(here, structuredClone(here))).toEqual([]);
    });

    it('a source without the research\'s number, read under another id as its note differs: still only the note', () => {
        const here = cited(src({ refn: undefined, note: 'Mine' }) as never);
        const there = cited(src({ refn: undefined, note: 'Theirs' }, 's9') as never, 's9');
        expect(diffValues(here, there).rows).toEqual([]);
        expect(diffSourceValues(here, there)).toEqual([{ ...note, here: 'Mine', there: 'Theirs' }]);
    });

    it('its title and transcript too; one cited by nobody and not there goes whole, one cited has its citation row', () => {
        expect(diffSourceValues(cited(src({ transcript: 'x' }) as never), cited(src({ title: 'Voss', transcript: 'y' }) as never)).map(r => r.field)).toEqual(['title', 'transcript']);
        const none = tree([person('a', 'Ida')]);
        expect(diffSourceValues(tree([person('a', 'Ida')], src() as never), none)).toEqual([{ ...note, field: 'source', here: 'Baptisms Voss', there: '' }]);
        expect(diffSourceValues(cited(src() as never), none)).toEqual([]);
        expect(diffValues(cited(src() as never), none).rows.map(r => r.field)).toEqual(['citation']);
    });
});
