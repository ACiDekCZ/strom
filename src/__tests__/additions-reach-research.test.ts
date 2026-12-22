/**
 * Every addition and edit in the app reaches the research (package 1222), as
 * every deletion does (deletion-reaches-research.test.ts): for each kind of
 * thing a person can add or change, a send is due (the fingerprint, or what is
 * noted as told), the file sent differs, and "What will be sent" has a row of
 * it. A tree nothing was changed in has nothing due. All data is invented.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { contentFingerprint, researchFilesChanged, researchMediaKeys } from '../research-link.js';
import { exportToGedcom } from '../ged-exporter.js';
import { filesToldAfterSend, noteFilesChanged, toldDifferences, type FilesTold, type ToldKind, type ToldKinds } from '../files-told.js';
import { baseCopy, diffByPerson, diffOther, stable } from '../research-changes.js';
import { pendingImageUrl } from '../research-image-refs.js';
import { toldRowText } from '../ui/deleted-things-ui.js';
import type { StromData } from '../types.js';

const IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const IMG2 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD=';
const KINDS: ToldKind[] = ['file', 'text', 'house', 'list'];
const ALL: ToldKinds = { put: KINDS, off: KINDS };
const HOUSE = 'dolni lhotka|12';

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function tree(): StromData {
    const p = (id: string, first: string, gender: string, more: Any = {}) => ({
        id, firstName: first, lastName: 'Brambůrka', gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], refn: `P000${id.slice(1)}`, ...more });
    return {
        persons: {
            p1: p('p1', 'Vavřinec', 'male', { partnerships: ['u1'], childIds: ['p3'] }),
            p2: p('p2', 'Apolena', 'female', { partnerships: ['u1'], childIds: ['p3'] }),
            p3: p('p3', 'Kryšpín', 'male', { parentIds: ['p1', 'p2'], birthDate: '1850', birthPlace: 'Dolní Lhotka', sourceIds: ['s1'],
                events: [{ id: 'e1', type: 'occupation', date: '1880', place: 'Lhotka' }] }),
        },
        partnerships: { u1: { id: 'u1', person1Id: 'p1', person2Id: 'p2', childIds: ['p3'], status: 'married', startDate: '1848',
            events: [{ id: 'c1', type: 'engagement', date: '1847' }] } },
        sources: { s1: { id: 's1', title: 'Kniha 1', refn: 'S0001' } },
        media: {
            m1: { id: 'm1', name: 'foto.jpg', mimeType: 'image/jpeg', dataUrl: IMG, sizeBytes: 4, title: 'U mlýna', note: 'Léto', date: '1905', places: [{ personId: 'p1' }] },
            m2: { id: 'm2', name: 'list.jpg', mimeType: 'image/jpeg', dataUrl: IMG, sizeBytes: 4, places: [{ personId: 'p2' }] },
        },
        houses: { [HOUSE]: { name: 'U Mlýna', location: { lat: 49.1, lng: 15.1, how: 'manual' } }, 'horni lhotka|3': { merged: ['horni lhotka|4'] } },
        personLists: [{ id: 'l1', name: 'Mlynáři', dynamic: false, personIds: ['p3'], sort: 'name', updated: '2026-12-01T10:00:00Z' }],
        tableViews: [{ id: 'v1', name: 'Moje', rowType: 'person', columns: [{ id: 'name' }], pinned: 0, collapsedGroups: [], coverageRow: false, filter: { op: 'and', items: [] }, sort: [], updated: '2026-12-01T10:00:00Z' }],
    } as unknown as StromData;
}

const file = (d: StromData): string => exportToGedcom(d, 'Lhotka', {
    research: { id: '0b4c7a52-1c1f-4d7e-9a53-2f4a3c1e8b10', head: 'a'.repeat(40) }, titles: 'line', readings: true, sourceFields: true, citationMain: true,
    appMedia: true, mediaDates: true, contacts: true, appRecords: true,
} as never).content;

const p3 = (d: Any) => d.persons.p3, u1 = (d: Any) => d.partnerships.u1, s1 = (d: Any) => d.sources.s1, m1 = (d: Any) => d.media.m1, m2 = (d: Any) => d.media.m2;
const newFile = (places: Any[]) => (d: Any) => { d.media.m9 = { id: 'm9', name: 'nova.jpg', mimeType: 'image/jpeg', dataUrl: IMG2, sizeBytes: 5, title: 'Nová', places }; };
const set = (at: (d: Any) => Any, key: string, value: unknown) => (d: Any) => { at(d)[key] = value; };
const LATER = '2026-12-20T10:00:00Z';

const CASES: Record<string, (d: Any) => void> = {
    // The things the fingerprint does not count.
    'a file at a person': newFile([{ personId: 'p3' }]),
    'a file at an event': newFile([{ personId: 'p3', eventId: 'e1' }]),
    'a file at a birth': newFile([{ personId: 'p3', fact: 'birth' }]),
    'a file at a couple': newFile([{ partnershipId: 'u1' }]),
    'a file at a wedding': newFile([{ partnershipId: 'u1', fact: 'marriage' }]),
    'a file at a source': newFile([{ sourceId: 's1' }]),
    'a file put at one more person': d => { m1(d).places.push({ personId: 'p3' }); },
    'a file moved to another person': d => { m1(d).places = [{ personId: 'p3' }]; },
    'a title added to a file': set(m2, 'title', 'Dopis'),
    'a title of a file changed': set(m1, 'title', 'Za mlýnem'),
    'a note added to a file': set(m2, 'note', 'Psáno doma'),
    'a note of a file changed': set(m1, 'note', 'Zima'),
    'a date added to a file': set(m2, 'date', '1910'),
    'a date of a file changed': set(m1, 'date', '1906'),
    'a kind of a file set': set(m1, 'kind', 'letter'),
    'a file renamed': set(m2, 'name', 'dopis.jpg'),
    'a file\'s picture replaced (turned, cut)': set(m1, 'dataUrl', IMG2),
    'a house\'s name added': d => { d.houses['nova ves|1'] = { name: 'Na Kopci' }; },
    'a house\'s name changed': d => { d.houses[HOUSE].name = 'U Potoka'; },
    'a house\'s location added': d => { d.houses['nova ves|1'] = { location: { lat: 49.2, lng: 15.2, how: 'manual' } }; },
    'a house\'s location moved': d => { d.houses[HOUSE].location = { lat: 49.3, lng: 15.1, how: 'manual' }; },
    'a house\'s location hidden': d => { d.houses[HOUSE].hideLocation = true; },
    'two houses joined': d => { d.houses[HOUSE].merged = ['dolni lhotka|13']; },
    'a list of people added': d => { d.personLists.push({ ...d.personLists[0], id: 'l2', name: 'Kováři' }); },
    'a person put in a list': d => { d.personLists[0] = { ...d.personLists[0], personIds: ['p3', 'p1'], updated: LATER }; },
    'a list renamed': d => { d.personLists[0] = { ...d.personLists[0], name: 'Sedláci', updated: LATER }; },
    'a view saved': d => { d.tableViews.push({ ...d.tableViews[0], id: 'v2', name: 'Druhý' }); },
    'a view changed': d => { d.tableViews[0] = { ...d.tableViews[0], columns: [{ id: 'name' }, { id: 'birthDate' }], updated: LATER }; },
    // Counted by the fingerprint.
    'a person': d => { d.persons.p9 = { ...d.persons.p1, id: 'p9', firstName: 'Matouš', partnerships: [], childIds: [], refn: undefined }; },
    'a birth date': set(p3, 'birthDate', '1851'), 'a birth address': set(p3, 'birthAddress', 'čp. 1'), 'a death': set(p3, 'deathDate', '1910'),
    'a note': set(p3, 'notes', 'Mlynář.'), 'a question': set(p3, 'question', 'Kde žil?'), 'a story': set(p3, 'story', { text: 'Příběh.' }),
    'a portrait': set(p3, 'photo', IMG), 'a title': set(p3, 'titleBefore', 'Ing.'), 'a contact': set(p3, 'emails', ['a@example.org']),
    'another form of the name': set(p3, 'nameVariants', ['Krišpín']), 'an event': d => { p3(d).events.push({ id: 'e2', type: 'residence', date: '1890' }); },
    'a note of an event': d => { p3(d).events[0].note = 'mlynář'; },
    'a witness': d => { u1(d).participants = [{ id: 'w1', role: 'witness', name: 'Jiljí Kvítek' }]; },
    'a wedding place': set(u1, 'startPlace', 'Lhotka'), 'a couple\'s note': set(u1, 'note', 'O masopustu.'), 'a couple\'s story': set(u1, 'story', { text: 'Jak se vzali.' }),
    'a couple\'s photo': set(u1, 'photo', IMG), 'a couple\'s event': d => { u1(d).events[0].note = 'zásnuby'; },
    'a source': d => { d.sources.s2 = { id: 's2', title: 'Kniha 2' }; }, 'a transcript': set(s1, 'transcript', 'Přepis.'), 'a source\'s note': set(s1, 'note', 'Pozn.'),
    'an excerpt': set(s1, 'excerpts', [{ id: 'x1', dataUrl: IMG, width: 1, height: 1, sizeBytes: 4 }]), 'a citation': set(p3, 'birthSourceIds', ['s1']),
    'a place\'s location': d => { d.places = { 'dolni lhotka': { lat: 49.1, lon: 15.1 } }; },
    'a group of surnames': d => { d.surnameVariants = [['Brambůrka', 'Bramburka']]; },
    'a line\'s founder': d => { d.lineageOverrides = { founders: ['p1'], notCarriers: [] }; },
};

describe('every addition and edit in the app reaches the research', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-22T10:00:00Z')); });
    afterEach(() => { vi.useRealTimers(); });

    it.each(Object.entries(CASES))('%s', (_name, change) => {
        const before = tree(), after = tree();
        change(after as unknown as Any);
        const told = noteFilesChanged(undefined, before, after);
        const rows = toldDifferences(told, after, ALL);
        const base = baseCopy(before);
        const own = rows.filter(r => /^~[hlv]\|/.test(r.key)).map(r => toldRowText(r, after, before));
        expect({
            due: contentFingerprint(before) !== contentFingerprint(after) || rows.length > 0,
            sent: file(before) !== file(after),
            named: own.some(r => r?.name && r.what) || diffByPerson(base, after).length > 0 || diffOther(base, after) !== null,
        }).toEqual({ due: true, sent: true, named: true });
        // Sent: nothing is due, and nothing kept of it. Undone before a send: nothing is due either.
        expect(toldDifferences(filesToldAfterSend(told, after, after, ALL), after, ALL)).toEqual([]);
        expect(toldDifferences(noteFilesChanged(told, after, before), before, ALL)).toEqual([]);
        // Undone after the send: due again.
        const back = noteFilesChanged(filesToldAfterSend(told, after, after, ALL), after, before);
        expect(toldDifferences(back, before, ALL).length > 0).toBe(rows.length > 0);
    });
});

describe('what the research was told of the things beside the fingerprint', () => {
    const step = (told: FilesTold | undefined, a: StromData, change: (d: Any) => void): { told: FilesTold | undefined; data: StromData } => {
        const data = structuredClone(a);
        change(data as unknown as Any);
        return { told: noteFilesChanged(told, a, data), data };
    };

    it('a tree linked by an older app, nothing changed: nothing noted, nothing due', () => {
        expect(noteFilesChanged(undefined, tree(), tree())).toBeUndefined();
        expect(toldDifferences(undefined, tree(), ALL)).toEqual([]);
        expect(stable(tree())).toBe(stable(tree()));
    });

    it('what an older app noted (only taken off) is read as it was', () => {
        const data = tree();
        delete (data.media as Any).m1;
        expect(toldDifferences({ 'm1|': true, 'm1|p:p1': true, 'm2|': true, [`~h|${HOUSE}|name`]: true }, data, ALL).map(d => d.key)).toEqual(['m1|', 'm1|p:p1']);
    });

    it('a name taken off, then another written before a send: the change goes', () => {
        const a = step(undefined, tree(), d => { delete d.houses[HOUSE].name; });
        const b = step(a.told, a.data, d => { d.houses[HOUSE].name = 'U Lípy'; });
        expect(toldDifferences(b.told, b.data, ALL)).toEqual([{ key: `~h|${HOUSE}|name`, how: 'edit' }]);
        const c = step(b.told, b.data, d => { d.houses[HOUSE].name = 'U Mlýna'; });
        expect(toldDifferences(c.told, c.data, ALL)).toEqual([]);
    });

    it('changed again while the send was on its way: still due', () => {
        const sent = step(undefined, tree(), newFile([{ personId: 'p3' }]));
        const later = step(sent.told, sent.data, d => { d.media.m9.title = 'Jiná'; });
        const told = filesToldAfterSend(later.told, sent.data, later.data, ALL);
        // The file itself went; its title written since is told by the step's own note only when the file was noted: it goes.
        expect(toldDifferences(told, later.data, ALL)).toEqual([{ key: 'm9|~title', how: 'edit' }]);
    });

    it('a new file taken off again before a send: nothing is due', () => {
        const a = step(undefined, tree(), newFile([{ personId: 'p3' }]));
        const b = step(a.told, a.data, d => { delete d.media.m9; });
        expect(toldDifferences(b.told, b.data, ALL)).toEqual([]);
    });

    it('a picture on its way is no change', () => {
        const a = step(undefined, tree(), d => { d.media.m1.dataUrl = ''; });
        expect(a.told).toBeUndefined();
    });

    it('a research that takes no files or lists is told of none; a removal only when the send says the kind whole', () => {
        const a = step(undefined, tree(), d => { newFile([{ personId: 'p3' }])(d); d.personLists.push({ ...d.personLists[0], id: 'l2' }); delete d.media.m1; d.houses = {}; });
        expect(toldDifferences(a.told, a.data, { put: ['house'], off: [] })).toEqual([]);
        const told = filesToldAfterSend(a.told, a.data, a.data, { put: ['file', 'text', 'house'], off: [] });
        expect(told?.['m9|']).toBeUndefined();
        expect(told?.['m1|']).toBe(true);
        expect(told?.['~l|l2']).toBe(false);
    });

    it('noted values are short, never what was written', () => {
        const a = step(undefined, tree(), d => { d.houses[HOUSE].name = 'U Potoka'; m1(d).note = 'x'; d.personLists[0].name = 'y'; });
        const values = Object.values(a.told!);
        expect(values).toHaveLength(3);
        for (const v of values) expect(String(v)).toMatch(/^[0-9a-z]+(\.[0-9a-z]+){2}$/);
    });
});

describe('the row of a house in what will be sent (its id has a "|" of its own)', () => {
    const row = (key: string, how: 'add' | 'edit' | 'off') => toldRowText({ key, how }, tree(), null);
    it('says the house and what of it', () => {
        expect(row(`~h|${HOUSE}|name`, 'edit')).toEqual({ type: 'House', name: 'U Mlýna', what: 'name: changed' });
        expect(row(`~h|${HOUSE}|location`, 'off')).toEqual({ type: 'House', name: 'U Mlýna', what: 'position: removed' });
        expect(row('~h|horni lhotka|3|merged horni lhotka|4', 'add')).toEqual({ type: 'House', name: 'horni lhotka 3', what: 'joined house: added' });
    });
});

describe('a version of the research that changes only the files is one to load (1222 N3)', () => {
    const base = () => new Set(researchMediaKeys(tree()));
    const changed = (change: (d: Any) => void, mine: (d: Any) => void = () => undefined) => {
        const here = tree(), there = tree();
        mine(here as unknown as Any);
        change(there as unknown as Any);
        return researchFilesChanged(there, here, base(), noteFilesChanged(undefined, tree(), here));
    };

    it('the same files: only its head is taken, also with changes of the tree\'s own not sent yet', () => {
        expect(changed(() => undefined)).toBe(false);
        expect(changed(() => undefined, newFile([{ personId: 'p3' }]))).toBe(false);
        expect(changed(() => undefined, d => { delete d.media.m1; })).toBe(false);
        expect(changed(() => undefined, d => { m1(d).title = 'Jiný'; d.houses[HOUSE].name = 'U Potoka'; })).toBe(false);
        expect(researchFilesChanged(tree(), tree(), null, undefined)).toBe(false);
    });

    it('a file taken off or added in another browser, its title or a house\'s name changed there: loaded', () => {
        expect(changed(d => { delete d.media.m1; })).toBe(true);
        expect(changed(newFile([{ personId: 'p3' }]))).toBe(true);
        expect(changed(d => { m1(d).title = 'Jiný'; })).toBe(true);
        expect(changed(d => { d.houses[HOUSE].name = 'U Potoka'; })).toBe(true);
    });

    it('images still on their way: the files are counted', () => {
        const wait = (d: Any) => { for (const a of Object.values(d.media) as Any[]) a.dataUrl = pendingImageUrl({ sha: 'a'.repeat(63) + a.id.slice(1), mime: 'image/jpeg', bytes: 4 }); };
        expect(changed(wait)).toBe(false);
        expect(changed(d => { delete d.media.m1; wait(d); })).toBe(true);
    });
});
