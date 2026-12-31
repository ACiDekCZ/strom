/**
 * The names of the living in the tree's places, addresses and ages of a
 * protected output (B078): only a whole name of a protected person changes a
 * place; its key, location, house and lists go with it; a village called as
 * someone's surname or given name stays; a share that comes back never puts
 * a shortened place into the tree. Invented names, fixed clock.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Gender, Person, PersonId, PartnershipId, StromData } from '../types.js';
import { protectForOutput, type OutputKind } from '../output-privacy.js';
import { applyChangePacket, applyPacketOntoData, buildProtectedChangePacket, restoreReply, sharedProtections, summarizeChangePacket, type KeptByTree } from '../share-diff.js';
import { restoreSharedTexts } from '../living-texts.js';
import { executeMerge } from '../merge/executor.js';
import type { MergeState } from '../merge/types.js';
import { StorageManager } from '../storage.js';
import { shownHouse } from '../living-places.js';
import { exportToGedcom } from '../ged-exporter.js';
import { buildFamilyBook } from '../book.js';
import { autoBookTitle } from '../book-options.js';
import { selection } from '../lineage.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { collectHouses, houseIdOf, type TreeHouse } from '../houses.js';
import { buildHousePageDocument, housePageFileName, housePageNames } from '../house-page.js';
import { placeKey } from '../places.js';

const NOW = new Date('2026-06-15T12:00:00Z');
const YEAR = 2026;
const MODES = ['initials', 'minimal', 'anonymous', 'omit'] as const;
const KINDS: OutputKind[] = ['html', 'share', 'sharePacket', 'gedcom', 'csv', 'gift', 'book', 'personPage', 'familyPages', 'table', 'print', 'poster', 'housePage', 'statsCsv', 'treeHealth'];
const D = 'd1' as PersonId, U = 'u1' as PartnershipId;
const PLACE = 'u Jitky Kvrdlišové, Quenby', ADDRESS = 'chalupa Jitky Kvrdlišové 16';
/** The name as it is written, in a key (without accents), an anchor or a file name. */
const NAMED = /jitk\w*[^a-z0-9]{1,3}kvrdli/i;

const person = (id: string, firstName: string, lastName: string, gender: Gender, more: object = {}): Person => ({
    id: id as PersonId, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...more,
} as Person);

/** Every field of a place, an address and an age of the deceased Orvald and his couple. */
function placed(place = PLACE, address = ADDRESS, age = 'jako Jitka Kvrdlišová'): StromData {
    const at = { place, address };
    return {
        version: 28,
        persons: {
            d1: person('d1', 'Orvald', 'Tarnweck', 'male', {
                birthDate: '1840', deathDate: '1890', partnerships: [U], sourceIds: ['s1'],
                birthPlace: place, birthAddress: address, birthAge: age, deathPlace: place, deathAddress: address, deathAge: age,
                events: [{ id: 'e1', type: 'residence', date: '1870', ...at, age, gedcomAddress: { value: address, lines: [`2 ADDR ${address}`] } }],
                importedValues: { birthPlace: { value: place } },
            }),
            d3: person('d3', 'Ilvaine', 'Ashgrove', 'female', { birthDate: '1844', deathDate: '1900', partnerships: [U] }),
            l1: person('l1', 'Jitka', 'Kvrdlišová', 'female', { birthDate: '1961-03-04', refn: 'P0103' }),
        },
        partnerships: {
            u1: {
                id: U, person1Id: D, person2Id: 'd3', status: 'married', childIds: [], startDate: '1865', startPlace: place, endPlace: place, address, ages: { d1: age },
                events: [{ id: 'c1', type: 'banns', date: '1865', ...at, ages: { d3: age } }],
            },
        },
        sources: { s1: { id: 's1', title: 'Matrika', repository: `soukromý archiv ${'Jitky Kvrdlišové'}`, callNumber: 'sign. Jitka Kvrdlišová 3', folio: 'Jitka Kvrdlišová 7' } },
    } as unknown as StromData;
}

/** The same with a location, references, other names, a house joined with another, a frame and a list by the place. */
function keyed(place = PLACE, address = ADDRESS): StromData {
    const key = placeKey(place), data = placed(place, address);
    const house = collectHouses(data).find(h => h.persons > 0)!.id;
    return {
        ...data,
        places: { [key]: { lat: 50.1, lon: 14.2, label: place } },
        placeAliases: { [key]: [`dům ${place}`] },
        houses: { [house]: { name: 'U Jitky Kvrdlišové', location: { lat: 50.11, lng: 14.21, how: 'manual' } } },
        media: { m1: { id: 'm1', name: 'a.jpg', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AAAA', sizeBytes: 3, places: [{ personId: D }], regions: [{ id: 'r1', x: 0, y: 0, w: 1, h: 1, houseId: house }] } },
    } as unknown as StromData;
}

const fieldsOf = (d: StromData): Record<string, string | undefined> => {
    const p = d.persons[D], e = p.events![0]!, u = d.partnerships[U], c = u.events![0]!, s = Object.values(d.sources!)[0]!;
    return {
        birthPlace: p.birthPlace, birthAddress: p.birthAddress, birthAge: p.birthAge, deathPlace: p.deathPlace, deathAddress: p.deathAddress, deathAge: p.deathAge,
        place: e.place, address: e.address, age: e.age, startPlace: u.startPlace, endPlace: u.endPlace, coupleAddress: u.address, ages: u.ages?.[D],
        couplePlace: c.place, coupleEventAddress: c.address, coupleAges: c.ages?.['d3' as PersonId],
        repository: s.repository, callNumber: s.callNumber, folio: s.folio,
    };
};
const theHouse = (d: StromData): TreeHouse => collectHouses(d).find(h => h.persons > 0)!;

beforeAll(() => { vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterAll(() => { vi.useRealTimers(); });

describe('every field of a place, an address and an age', () => {
    for (const kind of KINDS) {
        for (const mode of MODES) {
            it(`${kind}, ${mode}: the whole name of the living is nowhere`, () => {
                const data = keyed(), before = structuredClone(data);
                const out = protectForOutput(data, mode, kind, { year: YEAR });
                for (const [field, text] of Object.entries(fieldsOf(out))) {
                    expect(text, field).toBeTruthy();
                    expect(text, field).not.toMatch(NAMED);
                }
                expect(JSON.stringify(out)).not.toMatch(NAMED);
                expect(data).toEqual(before);
            });
        }
    }

    it('initials: the words around the name stay', () => {
        const out = fieldsOf(protectForOutput(placed(), 'initials', 'html', { year: YEAR }));
        expect(out).toMatchObject({ birthPlace: 'u J. K., Quenby', birthAddress: 'chalupa J. K. 16', birthAge: 'jako J. K.', repository: 'soukromý archiv [J. K.]' });
    });

    it('the place the research starts from at the edge of the tree', () => {
        const data = placed();
        data.persons[D].research = { edge: { missing: 'parents', est: { year: 1811, place: PLACE, basis: 'Jitka Kvrdlišová' }, hypos: [] } } as unknown as Person['research'];
        const before = structuredClone(data);
        for (const mode of MODES) for (const kind of KINDS) expect(JSON.stringify(protectForOutput(data, mode, kind, { year: YEAR }))).not.toMatch(NAMED);
        expect(protectForOutput(data, 'initials', 'html', { year: YEAR }).persons[D].research?.edge?.est?.place ?? 'u J. K., Quenby').toBe('u J. K., Quenby');
        expect(data).toEqual(before);
    });

    it('the mark of an imported value holds after', () => {
        const p = protectForOutput(placed(), 'initials', 'html', { year: YEAR }).persons[D];
        expect(p.importedValues!.birthPlace!.value).toBe(p.birthPlace);
    });

    it('a GEDCOM file says neither the place nor the address with the name', () => {
        for (const mode of MODES) {
            const text = JSON.stringify(exportToGedcom(protectForOutput(keyed(), mode, 'gedcom', { year: YEAR })));
            expect(text).not.toMatch(NAMED);
        }
        expect(JSON.stringify(exportToGedcom(protectForOutput(keyed(), 'full', 'gedcom', { year: YEAR })))).toMatch(NAMED);
    });

    it('full details change nothing', () => {
        const data = keyed();
        expect(fieldsOf(protectForOutput(data, 'full', 'share', { year: YEAR }))).toEqual(fieldsOf(data));
        expect(protectForOutput(data, 'full', 'share', { year: YEAR }).places).toEqual(data.places);
    });
});

describe('a place without a whole name of the living', () => {
    // A village called as her surname, her given name, a namesake's initial, the name of one who is dead.
    for (const place of ['Kvrdlišová', 'Jitka', 'Jitkov, Kvrdlišov', 'J. Kvrdlišová', 'Kvrdlišová 12, Quenby', 'u Orvalda Tarnwecka', 'P0103', 'Quenby  ,  Ashgrove']) {
        it(`"${place}" stays to the letter with its key`, () => {
            const data = keyed(place, 'čp. 16');
            data.houses = { [theHouse(data).id]: { name: 'U Kvrdlišů' } };
            data.placeAliases = { [placeKey(place)]: ['Jitčino'] };
            for (const mode of MODES) {
                const out = protectForOutput(data, mode, 'html', { year: YEAR });
                expect(out.persons[D]).toMatchObject({ birthPlace: place, deathPlace: place, birthAddress: 'čp. 16' });
                expect([out.places, out.placeAliases, out.houses]).toEqual([data.places, data.placeAliases, data.houses]);
            }
        });
    }
});

describe('the keys go with the text', () => {
    for (const mode of MODES) {
        it(`${mode}: the location, the other names, the house and its frame are under the new text`, () => {
            const out = protectForOutput(keyed(), mode, 'html', { year: YEAR });
            const place = out.persons[D].birthPlace!, house = theHouse(out).id;
            expect(out.places).toEqual({ [placeKey(place)]: expect.objectContaining({ lat: 50.1, lon: 14.2 }) });
            expect(Object.keys(out.placeAliases!)).toEqual([placeKey(place)]);
            expect(house).toBe(houseIdOf(place, out.persons[D].birthAddress!));
            expect(out.houses![house]!.location).toEqual({ lat: 50.11, lng: 14.21, how: 'manual' });
            expect((Object.values(out.media!)[0] as { regions?: { houseId?: string }[] }).regions![0]!.houseId).toBe(house);
        });
    }

    it('a key no fact has any more does not keep the name', () => {
        const data = keyed();
        data.places![placeKey('mlýn Jitky Kvrdlišové')] = { lat: 1, lon: 2 } as never;
        data.places!.quenby = { lat: 3, lon: 4 } as never;
        const out = protectForOutput(data, 'initials', 'html', { year: YEAR });
        expect(JSON.stringify(out)).not.toMatch(NAMED);
        expect(out.places!.quenby).toEqual({ lat: 3, lon: 4 });
    });

    it('two places made one by the names: a location only when both say the same', () => {
        const two = (lat: number): StromData => {
            const data = placed();
            data.persons['l2' as PersonId] = person('l2', 'Jorunn', 'Kelderwick', 'female', { birthDate: '1970' });
            data.persons[D].deathPlace = 'u Jorunn Kelderwick, Quenby';
            data.places = { [placeKey(PLACE)]: { lat: 50.1, lon: 14.2 }, [placeKey('u Jorunn Kelderwick, Quenby')]: { lat, lon: 14.2 } } as never;
            return data;
        };
        expect(protectForOutput(two(50.1), 'initials', 'html', { year: YEAR }).places).toEqual({ [placeKey('u J. K., Quenby')]: { lat: 50.1, lon: 14.2 } });
        expect(protectForOutput(two(49), 'initials', 'html', { year: YEAR }).places).toBeUndefined();
    });
});

describe('the outputs of a house', () => {
    it('the page, its title, anchors and file name', () => {
        const data = keyed(), house = theHouse(data);
        for (const privacyMode of MODES) {
            const names = housePageNames(data, { privacyMode, now: NOW, lang: 'en' });
            const html = buildHousePageDocument(data, house, null, { lang: 'en', now: NOW, privacyMode });
            expect(html).not.toMatch(NAMED);
            expect(html).toContain('Quenby');
            expect(housePageFileName(house, names)).not.toMatch(NAMED);
            expect(housePageFileName(house, names)).toContain('quenby');
        }
        expect(housePageFileName(house)).toMatch(NAMED);
    });

    it('the book: the chapter, the index, the title and the anchors', () => {
        const data = keyed(), spec = { kind: 'house', place: PLACE, house: ADDRESS } as const;
        for (const privacy of MODES) {
            const html = buildFamilyBook(data, { selection: spec, lang: 'en', privacy, parts: { houses: true, houseIndex: true } } as never, { now: NOW, dateLabel: 'x' });
            expect(html).toContain('Orvald');
            expect(html).toContain('book-house');
            expect(html).not.toMatch(NAMED);
            const tree = protectForOutput(data, privacy, 'book', { year: YEAR });
            expect(autoBookTitle(data, spec, 'en', { shown: tree })).not.toMatch(NAMED);
            // The choice by the tree's own address finds the house in the protected tree too (family pages).
            expect(selection(tree, spec).memberIds).toContain(D);
            expect(shownHouse(tree, theHouse(data)).id).toBe(theHouse(tree).id);
        }
    });
});

describe('family pages', () => {
    for (const mode of MODES) {
        it(`${mode}: the pages of the house's family, their slugs and titles`, () => {
            const set = buildPageSet(keyed(), { kind: 'house', place: PLACE, house: ADDRESS }, { lang: 'en', privacy: mode, now: NOW, houses: 'pages' } as never);
            expect(set.pages.some(p => p.kind === 'house')).toBe(true);
            expect(set.pages.some(p => p.kind === 'person')).toBe(true);
            expect(JSON.stringify(set.pages)).not.toMatch(NAMED);
            const html = buildPageSetHtml(set);
            expect(html).toContain('Orvald');
            expect(html).not.toMatch(NAMED);
        });
    }
});

describe('a share that comes back', () => {
    it('a new place of the sender under its own key', () => {
        const base = protectForOutput(keyed('Quenby', 'čp. 16'), 'initials', 'share', { year: YEAR }), now = structuredClone(base);
        now.places!.ashgrove = { lat: 1, lon: 2 } as never;
        const out = applyPacketOntoData(keyed('Quenby', 'čp. 16'), buildProtectedChangePacket(base, now, 'initials', { baseExportId: 'x1' }, YEAR));
        expect(out.places!.ashgrove).toEqual({ lat: 1, lon: 2 });
    });

    for (const mode of MODES) {
        const accept = (change: (d: StromData) => void): { out: StromData; kept: KeptByTree[] } => {
            const base = protectForOutput(keyed(), mode, 'share', { year: YEAR }), now = structuredClone(base), kept: KeptByTree[] = [];
            change(now);
            return { out: applyPacketOntoData(keyed(), buildProtectedChangePacket(base, now, mode, { baseExportId: 'x1' }, YEAR), null, kept), kept };
        };
        it(`${mode}, a change packet: the tree's own places, addresses and keys stay`, () => {
            const { out, kept } = accept(d => {
                d.persons[D].notes = 'nové'; d.persons[D].events![0]!.note = 'nové'; d.partnerships[U].note = 'nové'; Object.values(d.sources!)[0]!.note = 'nové';
            });
            expect(out.persons[D].notes).toBe('nové');
            expect(fieldsOf(out)).toEqual(fieldsOf(keyed()));
            expect([out.places, out.placeAliases, out.houses]).toEqual([keyed().places, keyed().placeAliases, keyed().houses]);
            expect(kept).toEqual([]);
        });

        it(`${mode}, a change packet: a place written anew over a shortened one is told, not taken; a moved location goes to the tree's own key`, () => {
            const { out, kept } = accept(d => {
                d.persons[D].deathPlace = 'Quenby';
                const key = Object.keys(d.places!)[0]!;
                d.places![key] = { ...d.places![key]!, lat: 51 };
            });
            expect(fieldsOf(out)).toEqual(fieldsOf(keyed()));
            expect(kept).toEqual([expect.objectContaining({ id: D, field: 'deathPlace', tree: PLACE, theirs: 'Quenby' })]);
            expect(Object.keys(out.places!)).toEqual([placeKey(PLACE)]);
            expect(out.places![placeKey(PLACE)]!.lat).toBe(51);
        });

        it(`${mode}, a whole file: the texts and the keys are the tree's own again`, () => {
            const incoming = protectForOutput(keyed(), mode, 'share', { year: YEAR });
            restoreSharedTexts(incoming, keyed(), sharedProtections(keyed(), mode));
            expect(fieldsOf(incoming)).toEqual(fieldsOf(keyed()));
            expect(Object.keys(incoming.places!)).toEqual(Object.keys(keyed().places!));
            expect(Object.keys(incoming.houses!)).toEqual(Object.keys(keyed().houses!));
        });
    }
});

const A = 'u Jitky Kvrdlišové, Quenby', B = 'u Jany Krtkové, Quenby';

/** Two places a share writes alike ("u J. K., Quenby"), each with a location, a house, a frame and a list of its own. */
function twins(): StromData {
    const data: StromData = {
        version: 28,
        persons: {
            d1: person('d1', 'Orvald', 'Tarnweck', 'male', { birthDate: '1840', deathDate: '1890', birthPlace: A, birthAddress: 'čp. 5' }),
            d2: person('d2', 'Ilvaine', 'Ashgrove', 'female', { birthDate: '1844', deathDate: '1900', birthPlace: B, birthAddress: 'čp. 5' }),
            l1: person('l1', 'Jitka', 'Kvrdlišová', 'female', { birthDate: '1961-03-04' }),
            l2: person('l2', 'Jana', 'Krtková', 'female', { birthDate: '1963-03-04' }),
        },
        partnerships: {},
    } as unknown as StromData;
    const [a, b] = [houseIdOf(A, 'čp. 5'), houseIdOf(B, 'čp. 5')];
    const near = (place: string, id: string): object => ({ id, name: id, personIds: [], createdAt: '2026-01-01T00:00:00Z', rule: { all: [{ near: { placeKey: placeKey(place), placeName: place, events: ['birth'], km: 5 } }] } });
    return {
        ...data,
        places: { [placeKey(A)]: { lat: 50.1, lon: 14.1, label: A }, [placeKey(B)]: { lat: 49.2, lon: 15.2, label: B } },
        placeAliases: { [placeKey(A)]: ['Horní'], [placeKey(B)]: ['Dolní'] },
        houses: {
            [a!]: { name: 'U Jitky Kvrdlišové', location: { lat: 50.11, lng: 14.11, how: 'manual' } },
            [b!]: { name: 'Mlýn', location: { lat: 49.21, lng: 15.21, how: 'manual' } },
        },
        media: Object.fromEntries([[1, a], [2, b]].map(([n, houseId]) => [`m${n}`, {
            id: `m${n}`, name: `${n}.jpg`, mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AAAA', sizeBytes: 3, places: [{ personId: `d${n}` }],
            regions: [{ id: 'r1', x: 0, y: 0, w: 1, h: 1, kind: 'house', houseId, by: 'user', state: 'confirmed' }],
        }])),
        personLists: [near(A, 'la'), near(B, 'lb')],
    } as unknown as StromData;
}

/** Of two places written alike only the first has a location, other names and a house described. */
function oneKnown(): StromData {
    const data = twins();
    delete data.places![placeKey(B)]; delete data.placeAliases![placeKey(B)]; delete data.houses![houseIdOf(B, 'čp. 5')!];
    return data;
}

/** One place only written otherwise. */
function single(): StromData {
    const data = twins(), b = houseIdOf(B, 'čp. 5')!;
    delete data.persons['l2' as PersonId];
    delete (data.persons as Record<string, unknown>).d2;
    delete data.places![placeKey(B)]; delete data.placeAliases![placeKey(B)]; delete data.houses![b]; delete data.media!.m2;
    data.personLists = data.personLists!.filter(l => l.id === 'la');
    return data;
}

const placesOf = (d: StromData): unknown => structuredClone({
    persons: Object.values(d.persons).filter(p => p.id.startsWith('d')).map(p => [p.id, p.birthPlace, p.birthAddress]),
    places: d.places, aliases: d.placeAliases, houses: d.houses,
    frames: Object.fromEntries(Object.values(d.media ?? {}).map(m => [m.id, m.regions])),
    rules: Object.fromEntries((d.personLists ?? []).map(l => [l.id, (l as { rule?: unknown }).rule])),
});

describe('the way back never guesses', () => {
    const TREES = { 'one shortened place': single, 'two places shortened alike': twins, 'of two alike one is known': oneKnown };
    for (const [what, tree] of Object.entries(TREES)) {
        for (const mode of MODES) {
            const send = (change: (d: StromData) => void): { base: StromData; now: StromData; packet: ReturnType<typeof buildProtectedChangePacket> } => {
                const base = protectForOutput(tree(), mode, 'share', { year: YEAR }), now = structuredClone(base);
                change(now);
                return { base, now, packet: buildProtectedChangePacket(base, now, mode, { baseExportId: 'x1' }, YEAR) };
            };
            /** Files and lists touched by the relative, their places not. */
            const touch = (d: StromData): void => {
                d.persons[D].notes = 'nové';
                for (const m of Object.values(d.media ?? {})) m.title = 'nový';
                for (const l of d.personLists ?? []) l.name += ' nový';
            };

            it(`${what}, ${mode}: a share accepted without a change changes nothing`, () => {
                for (const saved of [null, tree(), send(() => {}).base]) {
                    const kept: KeptByTree[] = [], { packet } = send(() => {});
                    expect(applyPacketOntoData(tree(), packet, saved, kept)).toEqual(tree());
                    expect(kept).toEqual([]);
                }
            });

            it(`${what}, ${mode}: a title and a list's name changed, the frames, rules, places and houses stay`, () => {
                for (const saved of [null, tree(), send(() => {}).base]) {
                    const kept: KeptByTree[] = [], { packet } = send(touch);
                    const out = applyPacketOntoData(tree(), packet, saved, kept);
                    expect(out.media!.m1!.title).toBe('nový');
                    expect(placesOf(out)).toEqual(placesOf(tree()));
                    expect(kept).toEqual([]);
                    // Review in detail: the rebuilt file is the tree's own there too.
                    const base = saved ?? tree(), whole = applyChangePacket(base, packet);
                    whole.placeAliases = tree().placeAliases;
                    if (mode === 'omit') whole.personLists ??= tree().personLists;
                    expect(restoreReply(whole, base, tree(), mode)!.untaken).toEqual([]);
                    expect(placesOf(whole)).toEqual(placesOf(tree()));
                }
            });

            it(`${what}, ${mode}: a whole file says the tree's own of each`, async () => {
                // No baseline, the tree itself, the copy as it was sent (what a share keeps); the protection known or not.
                for (const change of [() => {}, touch]) for (const saved of [null, tree(), send(() => {}).base]) for (const known of [mode, null]) {
                    const { now } = send(change), base = saved && structuredClone(saved);
                    const back = restoreReply(now, base, tree(), known)!;
                    const births = (d: StromData): unknown => Object.values(d.persons).filter(p => p.id.startsWith('d')).map(p => p.birthPlace);
                    if (base) expect(births(base)).toEqual(births(now));
                    expect(back.untaken).toEqual([]);
                    // A share that leaves the living out carries no list by a place at all.
                    expect(now.personLists === undefined).toBe(mode === 'omit');
                    expect(placesOf({ ...now, personLists: now.personLists ?? tree().personLists! })).toEqual(placesOf(tree()));
                    // Merged with the people joined, the tree has its own of each.
                    const state = {
                        existingData: tree(), incomingData: now, unmatchedExisting: [], unmatchedIncoming: [], decisions: new Map(), conflictResolutions: new Map(), phase: 'executing',
                        matches: Object.values(now.persons).map(p => ({ existingId: p.id, incomingId: p.id, confidence: 'high', reasons: [], score: 95, existingPerson: tree().persons[p.id], incomingPerson: p, conflicts: [] })),
                    } as unknown as MergeState;
                    const merged = await executeMerge(state);
                    expect(merged.success).toBe(true);
                    expect(placesOf(merged.mergedData)).toEqual(placesOf(tree()));
                }
            });
        }
    }

    const moved = (d: StromData, id: string): void => {
        d.places = { ...d.places, [placeKey('u J. K., Quenby')]: { lat: 1, lon: 2 } } as never;
        d.houses = { ...d.houses, [id]: { name: 'Nový dům', location: { lat: 1, lng: 2, how: 'manual' } } } as never;
    };
    const edited = (tree: StromData): StromData => {
        const now = protectForOutput(tree, 'initials', 'share', { year: YEAR });
        moved(now, now.media!.m1!.regions![0]!.houseId!);
        return now;
    };
    const packetOf = (tree: StromData) => buildProtectedChangePacket(protectForOutput(tree, 'initials', 'share', { year: YEAR }), edited(tree), 'initials', { baseExportId: 'x1' }, YEAR);

    it('a real change of a key of two places is told of both, not taken', () => {
        for (const saved of [null, twins()]) {
            const kept: KeptByTree[] = [], out = applyPacketOntoData(twins(), packetOf(twins()), saved, kept);
            expect(out).toEqual(twins());
            expect(kept.map(k => k.field).sort()).toEqual(['houseName', 'houseName', 'location', 'location', 'location', 'location']);
        }
        expect(summarizeChangePacket(twins(), packetOf(twins())).toDecide).toHaveLength(6);
        for (const saved of [null, twins(), protectForOutput(twins(), 'initials', 'share', { year: YEAR })]) {
            const now = edited(twins()), back = restoreReply(now, saved, twins(), 'initials')!;
            expect(placesOf(now)).toEqual(placesOf(twins()));
            expect(back.untaken).toHaveLength(6);
        }
    });

    it('a real change of the one shortened place goes under its own key', () => {
        const files = [null, single(), protectForOutput(single(), 'initials', 'share', { year: YEAR })].map(saved => {
            const now = edited(single());
            restoreReply(now, saved, single(), 'initials');
            return now;
        });
        for (const out of [applyPacketOntoData(single(), packetOf(single())), ...files]) {
            expect(Object.keys(out.places!)).toEqual([placeKey(A)]);
            expect(out.places![placeKey(A)]).toMatchObject({ lat: 1, lon: 2 });
            expect(Object.keys(out.houses!)).toEqual([houseIdOf(A, 'čp. 5')]);
            expect(Object.values(out.houses!)[0]).toMatchObject({ name: 'Nový dům', location: { lat: 1, lng: 2 } });
        }
    });

    /** What the sender did with the tree after the share; the shortened key then reads as of one place only. */
    const SINCE: Record<string, (d: StromData) => void> = {
        'a death written': d => { d.persons['l1' as PersonId].deathDate = '2026-01-05'; },
        'the living person renamed': d => { d.persons['l1' as PersonId].lastName = 'Nováčková'; },
        'the place written anew': d => { d.persons[D].birthPlace = 'Quenby, horní mlýn'; },
        'the place deleted': d => { delete d.persons[D].birthPlace; delete d.persons[D].birthAddress; },
        'the person deleted': d => { delete (d.persons as Record<string, unknown>).d1; delete d.media!.m1; },
        'both living renamed': d => { for (const id of ['l1', 'l2']) d.persons[id as PersonId].lastName = 'Nováčková'; },
    };
    for (const [what, since] of Object.entries(SINCE)) {
        for (const mode of MODES) {
            it(`${mode}, ${what} since the share: a change of a key two places had is told, not taken`, () => {
                // Without the given names two are alike only under one surname.
                const shared = (): StromData => mode !== 'minimal' ? twins()
                    : JSON.parse(JSON.stringify(twins()).replace(/Kvrdlišov/g, 'Krtkov').replace(/kvrdlisov/g, 'krtkov')) as StromData;
                const base = protectForOutput(shared(), mode, 'share', { year: YEAR }), now = structuredClone(base);
                const place = base.persons[D].birthPlace!, house = base.media!.m1!.regions![0]!.houseId!;
                expect(base.persons['d2' as PersonId].birthPlace).toBe(place);
                now.places = { ...now.places, [placeKey(place)]: { lat: 1, lon: 2 } } as never;
                now.houses = { ...now.houses, [house]: { name: 'Nový dům', location: { lat: 1, lng: 2, how: 'manual' } } } as never;
                now.persons['d2' as PersonId].notes = 'nové';
                const packet = buildProtectedChangePacket(base, now, mode, { baseExportId: 'x1' }, YEAR);
                const tree = (): StromData => { const d = shared(); since(d); return d; };
                // The share's stored copy, or the tree itself as an owner's change file keeps it.
                for (const sent of [base, shared()]) {
                    const kept: KeptByTree[] = [], out = applyPacketOntoData(tree(), packet, null, kept, sent);
                    expect(out.persons['d2' as PersonId].notes).toBe('nové');
                    expect(placesOf(out)).toEqual(placesOf(tree()));
                    expect(kept.filter(k => k.name === B).map(k => k.field).sort()).toEqual(['location']);
                    const summary = summarizeChangePacket(tree(), packet, null, sent);
                    expect([summary.placeCount, summary.houseCount]).toEqual([0, 0]);
                    expect(summary.toDecide).toHaveLength(kept.length);
                    // Review in detail and the whole file.
                    for (const whole of [applyChangePacket(sent, packet), structuredClone(now)]) {
                        const back = restoreReply(whole, structuredClone(sent), tree(), mode)!;
                        expect(whole.places![placeKey(B)]).toEqual(tree().places![placeKey(B)]);
                        expect(whole.houses![houseIdOf(B, 'čp. 5')]).toEqual(tree().houses![houseIdOf(B, 'čp. 5')]);
                        if (sent === base) expect(back.untaken.map(u => u.id)).toContain(placeKey(B));
                    }
                }
            });
        }
    }

    it('the one shortened place whose fact is gone since is told under the words of the share, never put into the tree', () => {
        const tree = single();
        delete tree.persons[D].birthPlace; delete tree.persons[D].birthAddress;
        const kept: KeptByTree[] = [], out = applyPacketOntoData(tree, packetOf(single()), null, kept, protectForOutput(single(), 'initials', 'share', { year: YEAR }));
        expect([out.places, out.houses]).toEqual([tree.places, tree.houses]);
        expect(kept.map(k => [k.name, k.field])).toContainEqual(['u J. K., Quenby', 'location']);
    });

    it('the one shortened place written anew since is told, never put to the new place', () => {
        for (const since of [(d: StromData) => { d.persons[D].birthPlace = 'Quenby'; }, (d: StromData) => { d.persons['l1' as PersonId].deathDate = '2026-01-05'; }]) {
            const tree = single();
            tree.places!.quenby = { lat: 48, lon: 16 } as never;
            since(tree);
            const kept: KeptByTree[] = [], out = applyPacketOntoData(tree, packetOf(single()), null, kept, protectForOutput(single(), 'initials', 'share', { year: YEAR }));
            expect([out.places, out.houses]).toEqual([tree.places, tree.houses]);
            expect(kept.map(k => [k.name, k.field])).toContainEqual([tree.persons[D].birthPlace, 'location']);
        }
    });

    it('a real change of the one shortened place goes under its own key also when the tree changed elsewhere', () => {
        const tree = single();
        tree.persons[D].notes = 'moje';
        (tree.persons as Record<string, unknown>).d4 = person('d4', 'Nerys', 'Ashgrove', 'female', { birthDate: '1850', deathDate: '1901', birthPlace: 'Quenby' });
        for (const sent of [protectForOutput(single(), 'initials', 'share', { year: YEAR }), single()]) {
            const kept: KeptByTree[] = [], out = applyPacketOntoData(tree, packetOf(single()), null, kept, sent);
            expect(out.places).toEqual({ [placeKey(A)]: expect.objectContaining({ lat: 1, lon: 2 }) });
            expect(Object.keys(out.houses!)).toEqual([houseIdOf(A, 'čp. 5')]);
            expect(kept).toEqual([]);
        }
    });

    it('a share of the versions that sent places whole comes back as before', () => {
        // Its places are under their own keys; one the sender wrote anew since takes nothing from the old one.
        const base = protectForOutput(twins(), 'initials', 'share', { year: YEAR, textsBefore: true }), now = structuredClone(base);
        expect(base.persons[D].birthPlace).toBe(A);
        now.places![placeKey(A)] = { lat: 1, lon: 2, label: A } as never;
        const packet = buildProtectedChangePacket(base, now, 'full', { baseExportId: 'x1' }, YEAR);
        for (const since of [() => {}, ...Object.values(SINCE)]) {
            const tree = twins();
            since(tree);
            const kept: KeptByTree[] = [], out = applyPacketOntoData(tree, packet, null, kept, base);
            expect(out).toEqual(applyPacketOntoData(tree, packet));
            expect(out.places).toEqual({ ...tree.places, [placeKey(A)]: { lat: 1, lon: 2, label: A } });
            expect(kept).toEqual([]);
        }
    });

    it("a tree's own place already written so counts as another place", () => {
        const tree = single();
        (tree.persons as Record<string, unknown>).d2 = person('d2', 'Ilvaine', 'Ashgrove', 'female', { birthDate: '1844', deathDate: '1900', birthPlace: 'u J. K., Quenby' });
        tree.places![placeKey('u J. K., Quenby')] = { lat: 49.2, lon: 15.2 } as never;
        const now = protectForOutput(tree, 'initials', 'share', { year: YEAR }), base = structuredClone(now);
        now.places![placeKey('u J. K., Quenby')] = { lat: 1, lon: 2 } as never;
        const kept: KeptByTree[] = [];
        expect(applyPacketOntoData(tree, buildProtectedChangePacket(base, now, 'initials', { baseExportId: 'x1' }, YEAR), null, kept).places).toEqual(tree.places);
        expect(kept).toHaveLength(2);
    });
});

describe('a name joined by a hyphen and the author of a picture', () => {
    const DASHED = 'dům Jitka-Kvrdlišová, Quenby';
    it('no key and no GEDCOM line keeps it', () => {
        for (const mode of MODES) {
            const out = protectForOutput(keyed(DASHED, 'dům Jitka-Kvrdlišová 16'), mode, 'gedcom', { year: YEAR });
            expect(JSON.stringify(out)).not.toMatch(NAMED);
            expect(JSON.stringify(exportToGedcom(out))).not.toMatch(NAMED);
            // A key no fact has.
            const data = keyed('Quenby', 'čp. 16');
            data.places![placeKey('mlýn Jitka-Kvrdlišová')] = { lat: 1, lon: 2 } as never;
            data.houses![houseIdOf(DASHED, 'čp. 7')!] = { name: 'x' };
            expect(JSON.stringify(protectForOutput(data, mode, 'share', { year: YEAR }))).not.toMatch(NAMED);
        }
    });

    it('a living author is shortened and comes back whole; the author of a licensed picture is named', () => {
        const data = keyed(), id = theHouse(data).id;
        const crop = { by: 'user' as const, from: { kind: 'own' as const }, region: { x: 0, y: 0, w: 1, h: 1 } };
        data.houses![id]!.portraitSource = { ...crop, credit: 'Jitka Kvrdlišová' };
        data.houses![id]!.topViewSource = { ...crop, credit: 'Jitka Kvrdlišová', license: 'CC BY 4.0' };
        for (const mode of MODES) {
            const out = protectForOutput(data, mode, 'share', { year: YEAR }), h = Object.values(out.houses!)[0]!;
            expect(h.portraitSource?.credit ?? '').not.toMatch(NAMED);
            expect(h.topViewSource?.credit).toBe('Jitka Kvrdlišová');
            restoreSharedTexts(out, data, sharedProtections(data, mode));
            expect(out.houses).toEqual(data.houses);
        }
    });
});
