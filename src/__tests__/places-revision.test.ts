/**
 * Spec 160 U2b: the tree's places without a quadratic check and the place
 * suggestions once per state of the data. Pure speed — the result, its order,
 * the people of each place and the suggestions are what they were.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { collectPlaces, forEachPlaceFact, placeKey, placeList } from '../places.js';
import { StromData, Person, PersonId, PartnershipId, Partnership } from '../types.js';
import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { getCurrentLanguage } from '../strings.js';

function person(id: string, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: id, lastName: 'X', gender: 'male',
        isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...o,
    };
}
function union(id: string, a: string, b: string, o: Partial<Partnership> = {}): Partnership {
    return { id: id as PartnershipId, person1Id: a as PersonId, person2Id: b as PersonId, childIds: [], status: 'married', ...o };
}
function tree(persons: Person[], unions: Partnership[] = []): StromData {
    return {
        persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'],
        partnerships: Object.fromEntries(unions.map(u => [u.id, u])) as StromData['partnerships'],
    };
}

/** The old way (includes on the array): the people of each place in the order they came. */
function referencePeople(data: StromData): Map<string, PersonId[]> {
    const out = new Map<string, PersonId[]>();
    forEachPlaceFact(data, fact => {
        const value = fact.place?.trim();
        if (!value) return;
        const key = placeKey(value);
        if (!key) return;
        const ids = out.get(key) ?? [];
        for (const id of fact.persons) if (!ids.includes(id)) ids.push(id);
        out.set(key, ids);
    });
    return out;
}

/** A village tree: many people, few places, repeated facts, weddings, empty places. */
function village(n: number): StromData {
    const places = ['Lhota', 'lhota', 'Kvetov', 'Květov ,', 'Brumlov', '  ', ''];
    const persons: Person[] = [];
    const unions: Partnership[] = [];
    for (let i = 0; i < n; i++) {
        persons.push(person(`p${i}`, {
            birthPlace: places[i % places.length],
            deathPlace: places[(i * 3) % places.length],
            events: [
                { id: `e${i}a`, type: 'residence', place: places[(i * 5) % places.length] },
                { id: `e${i}b`, type: 'residence', place: places[(i * 5) % places.length] },
            ],
        }));
        if (i % 2 === 1) unions.push(union(`u${i}`, `p${i - 1}`, `p${i}`, { startPlace: places[(i * 7) % places.length] }));
    }
    return tree(persons, unions);
}

describe('collectPlaces: the same result without the quadratic check (spec 160 U2b)', () => {
    it('the people of a place once each, in the order they came; count counts every use', () => {
        const data = tree([
            person('a', { birthPlace: 'Lhota', deathPlace: 'Lhota', events: [{ id: 'e1', type: 'residence', place: 'lhota' }] }),
            person('b', { birthPlace: 'Květov' }),
            person('c', { birthPlace: ' ', deathPlace: '' }),
        ], [union('u1', 'b', 'a', { startPlace: 'Lhota' })]);
        const places = collectPlaces(data);
        expect([...places.keys()]).toEqual(['lhota', 'kvetov']);
        const lhota = places.get('lhota')!;
        expect(lhota.personIds).toEqual(['a', 'b']);
        expect(lhota.count).toBe(4);
        expect(lhota.display).toBe('Lhota');
        for (const k of ['birth', 'death', 'wedding'] as const) expect(lhota.kinds.get('a' as PersonId)!.has(k)).toBe(true);
        expect(lhota.kinds.get('b' as PersonId)).toEqual(new Set(['wedding']));
        expect(places.get('kvetov')!.personIds).toEqual(['b']);
    });

    it('a village tree: every place has the people the old way had, in the same order', () => {
        const data = village(400);
        const got = collectPlaces(data);
        const want = referencePeople(data);
        expect([...got.keys()]).toEqual([...want.keys()]);
        for (const [key, ids] of want) expect(got.get(key)!.personIds).toEqual(ids);
    });

    it('with a person filter: only the people kept, still once each', () => {
        const data = village(60);
        const filter = new Set(['p1', 'p2', 'p9'] as PersonId[]);
        for (const entry of collectPlaces(data, filter).values()) {
            expect(entry.personIds.every(id => filter.has(id))).toBe(true);
            expect(new Set(entry.personIds).size).toBe(entry.personIds.length);
        }
    });
});

describe('the place suggestions: rebuilt for a new state of the data only (spec 160 U2b)', () => {
    let data: StromData;
    let revision = 1;
    let builds = 0;
    let values: string[] = [];
    let walks = 0;
    /** The tree, counting how often its people are read (a walk of the tree reads them). */
    const counted = (d: StromData): StromData => new Proxy(d, {
        get(t, k, r) { if (k === 'persons') walks++; return Reflect.get(t, k, r); },
    });
    const list = {
        childElementCount: 0,
        set innerHTML(html: string) {
            builds++;
            values = [...html.matchAll(/value="([^"]*)"/g)].map(m => m[1]);
            this.childElementCount = values.length;
        },
    };

    beforeEach(() => {
        data = counted(tree([person('a', { birthPlace: 'Lhota' }), person('b', { birthPlace: 'Lhota' }), person('c', { birthPlace: 'Brumlov' })]));
        walks = 0;
        revision = 1;
        builds = 0;
        values = [];
        list.childElementCount = 0;
        (TreeRenderer as unknown as Record<string, unknown>).placesDatalistOf = null;
        (TreeRenderer as unknown as Record<string, unknown>).placesDatalistSig = null;
        vi.stubGlobal('document', { getElementById: (id: string) => id === 'places-datalist' ? list : null });
        vi.spyOn(DataManager, 'getData').mockImplementation(() => data);
        vi.spyOn(DataManager, 'getRevision').mockImplementation(() => revision);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('by name in the language of the app', () => {
        TreeRenderer.updatePlacesDatalist();
        expect(values).toEqual(placeList(data, getCurrentLanguage()).map(p => p.display));
        expect(values).toEqual(['Brumlov', 'Lhota']);
    });

    it('the same revision: the tree is not walked again, even after a change without a new revision', () => {
        TreeRenderer.updatePlacesDatalist();
        data.persons['c' as PersonId].birthPlace = 'Kvetov';
        walks = 0;
        TreeRenderer.updatePlacesDatalist();
        TreeRenderer.updatePlacesDatalist();
        expect(walks).toBe(0);
        expect(builds).toBe(1);
        expect(values).toEqual(['Brumlov', 'Lhota']);
    });

    it('a place of a person changed (a new revision): the suggestions follow', () => {
        TreeRenderer.updatePlacesDatalist();
        data.persons['c' as PersonId].birthPlace = 'Kvetov';
        revision++;
        TreeRenderer.updatePlacesDatalist();
        expect(values).toEqual(['Kvetov', 'Lhota']);
        expect(builds).toBe(2);
    });

    it('a new revision with the same places: walked again, the list left as it is', () => {
        TreeRenderer.updatePlacesDatalist();
        data.persons['a' as PersonId].notes = 'a note';
        revision++;
        walks = 0;
        TreeRenderer.updatePlacesDatalist();
        expect(walks).toBeGreaterThan(0);
        expect(builds).toBe(1);
        expect(values).toEqual(['Brumlov', 'Lhota']);
    });

    it('another tree (other data, same revision number): its own places', () => {
        TreeRenderer.updatePlacesDatalist();
        data = tree([person('z', { birthPlace: 'Pecivalov' })]);
        TreeRenderer.updatePlacesDatalist();
        expect(values).toEqual(['Pecivalov']);
    });

    it('the list emptied from outside: filled again', () => {
        TreeRenderer.updatePlacesDatalist();
        list.childElementCount = 0;
        TreeRenderer.updatePlacesDatalist();
        expect(builds).toBe(2);
        expect(values).toEqual(['Brumlov', 'Lhota']);
    });
});
