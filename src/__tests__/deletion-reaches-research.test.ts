/**
 * Every deletion in the app reaches the research (package 1222): for each
 * thing a person can take off or empty, the tree reads as having something
 * to send (its fingerprint, or what is noted as told), the file sent differs,
 * and "What will be sent" names it. All data is invented.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { contentFingerprint } from '../research-link.js';
import { exportToGedcom } from '../ged-exporter.js';
import { noteFilesChanged, toldDifferences } from '../files-told.js';
import { deletedThings } from '../deleted-things.js';
import { researchBaseStands, researchSendAfter } from '../research-sync.js';
import type { ResearchLink, ResearchSend, StromData, Person, Partnership, Source } from '../types.js';

const IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

function tree(): StromData {
    const src = (id: string, more: Partial<Source> = {}): Source => ({ id, title: `Kniha ${id}`, refn: `S000${id.slice(1)}`, ...more });
    const p = (id: string, first: string, gender: 'male' | 'female', more: Partial<Person> = {}): Person => ({
        id, firstName: first, lastName: 'Brambůrka', gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], refn: `P000${id.slice(1)}`, ...more,
    }) as unknown as Person;
    return {
        persons: {
            p1: p('p1', 'Vavřinec', 'male', { partnerships: ['u1'], childIds: ['p3'] } as never),
            p2: p('p2', 'Apolena', 'female', { partnerships: ['u1'], childIds: ['p3'] } as never),
            p3: p('p3', 'Kryšpín', 'male', {
                parentIds: ['p1', 'p2'], parentRelTypes: { p1: 'adoptive', p2: 'adoptive' },
                titleBefore: 'Ing.', titleAfter: 'CSc.', birthDate: '1850-03-02', birthPlace: 'Dolní Lhotka', birthAddress: 'čp. 12', birthAge: '0',
                deathDate: '1910-04-05', deathPlace: 'Horní Lhotka', deathAddress: 'čp. 3', deathCause: 'souchotiny', deathAge: '60', isDeceased: true,
                notes: 'Mlynář.', question: 'Kde žil roku 1880?', emails: ['a@example.org', 'b@example.org'], nameVariants: ['Krišpín', 'Kryšp'],
                story: { text: 'Příběh mlynáře.' }, photo: IMG, sourceIds: ['s1'], birthSourceIds: ['s1', 's2'], deathSourceIds: ['s2'],
                citationMain: { birthSourceIds: 's2' },
                events: [{ id: 'e1', type: 'occupation', date: '1880', place: 'Lhotka', address: 'čp. 5', cause: 'x', age: '30', note: 'mlynář', sourceIds: ['s1'],
                    participants: [{ id: 'q1', role: 'witness', name: 'Matouš Kvítek', note: 'soused' }] },
                { id: 'e2', type: 'residence', date: '1890', place: 'Lhotka', participants: [{ id: 'q2', role: 'witness', personId: 'p1' }] }],
            } as never),
            p4: p('p4', 'Otýlie', 'female', { marriedSurname: 'Kvítková', marriedFirstName: 'Otka', primaryName: 'married', partnerships: ['u2'] } as never),
            p5: p('p5', 'Šebestián', 'male', { partnerships: ['u2'] } as never),
        },
        partnerships: {
            u1: { id: 'u1', person1Id: 'p1', person2Id: 'p2', childIds: ['p3'], status: 'divorced', startDate: '1848-02-01', startPlace: 'Lhotka', address: 'čp. 1',
                endDate: '1860', endPlace: 'Lhotka', ages: { p1: '25', p2: '22' }, note: 'Svatba o masopustu.', story: { text: 'Jak se vzali.' }, photo: IMG,
                sourceIds: ['s1', 's2'], divorceSourceIds: ['s2'], participants: [{ id: 'w1', role: 'witness', name: 'Jiljí Kvítek', note: 'kovář' }],
                events: [{ id: 'c1', type: 'engagement', date: '1847', place: 'Lhotka', note: 'zásnuby', ages: { p1: '24' }, sourceIds: ['s1'] }] } as unknown as Partnership,
            u2: { id: 'u2', person1Id: 'p5', person2Id: 'p4', childIds: [], status: 'partners', participants: [{ id: 'w2', role: 'witness', name: 'Bonifác Kvítek' }] } as unknown as Partnership,
        },
        sources: {
            s1: src('s1', { repository: 'Archiv Lhotka', callNumber: 'L 12', folio: '12', image: '34', reference: 'vlevo', url: 'https://example.org/1', note: 'Pozn.',
                transcript: 'Přepis.', recordDate: '1850-03-03', excerpts: [{ id: 'x1', dataUrl: IMG, width: 1, height: 1, sizeBytes: 4 }] }),
            s2: src('s2'),
            s3: src('s3'),
        },
        media: {
            m1: { id: 'm1', name: 'foto.jpg', mimeType: 'image/jpeg', dataUrl: IMG, sizeBytes: 4, title: 'U mlýna', note: 'Léto', date: '1905', places: [{ personId: 'p1' }, { personId: 'p2' }] },
        },
        places: { 'dolni lhotka': { lat: 49.1, lon: 15.1 } },
        surnameVariants: [['Brambůrka', 'Bramburka']],
        lineageOverrides: { founders: ['p1'], notCarriers: [] },
        houses: { 'dolni lhotka|12': { name: 'U Mlýna', location: { lat: 49.1, lng: 15.1, how: 'manual' }, hideLocation: true } },
        personLists: [{ id: 'l1', name: 'Mlynáři', dynamic: false, personIds: ['p3'], sort: 'name', updated: '2026-12-01T10:00:00Z' }],
        tableViews: [{ id: 'v1', name: 'Moje', rowType: 'person', columns: [{ id: 'name' }], pinned: 0, collapsedGroups: [], coverageRow: false, filter: { op: 'and', items: [] }, sort: [], updated: '2026-12-01T10:00:00Z' }],
    } as unknown as StromData;
}

/** The file as a send to a research of today carries it. */
const file = (d: StromData): string => exportToGedcom(d, 'Lhotka', {
    research: { id: '0b4c7a52-1c1f-4d7e-9a53-2f4a3c1e8b10', head: 'a'.repeat(40) }, titles: 'line', readings: true, sourceFields: true, citationMain: true,
    appMedia: true, mediaDates: true, contacts: true, appRecords: true,
} as never).content;

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Case { name: string; off: (d: Any) => void; field: string | null }
const clear = (at: (d: Any) => Any, key: string, field: string): Case => ({ name: `${field} (${key})`, field, off: d => { delete at(d)[key]; } });
const p3 = (d: Any) => d.persons.p3, u1 = (d: Any) => d.partnerships.u1, s1 = (d: Any) => d.sources.s1;
const e1 = (d: Any) => p3(d).events[0], c1 = (d: Any) => u1(d).events[0], m1 = (d: Any) => d.media.m1;

/** `field`: what the send's preview names; null: named by a line or a row of its own (said beside). */
const CASES: Case[] = [
    ...['titleBefore', 'titleAfter', 'birthDate', 'birthPlace', 'birthAddress', 'birthAge', 'deathDate', 'deathPlace', 'deathAddress', 'deathAge', 'deathCause', 'notes', 'question', 'story', 'photo']
        .map(k => clear(p3, k, k)),
    { name: 'the name', field: 'name', off: d => { p3(d).firstName = ''; } },
    { name: 'the surname', field: 'name', off: d => { p3(d).lastName = ''; } },
    { name: 'the married surname', field: 'marriedSurname', off: d => { delete d.persons.p4.marriedSurname; delete d.persons.p4.primaryName; } },
    { name: 'the first name after the wedding', field: 'marriedFirstName', off: d => { delete d.persons.p4.marriedFirstName; } },
    { name: 'the name shown', field: 'primaryName', off: d => { delete d.persons.p4.primaryName; } },
    { name: 'one other form of the name', field: 'nameVariant', off: d => { p3(d).nameVariants.pop(); } },
    { name: 'one e-mail', field: 'email', off: d => { p3(d).emails.pop(); } },
    { name: 'deceased, with everything of the death', field: 'deathDate', off: d => { for (const k of ['deathDate', 'deathPlace', 'deathAddress', 'deathAge', 'deathCause', 'deathSourceIds', 'isDeceased']) delete p3(d)[k]; } },
    { name: 'a citation of the person', field: 'citation', off: d => { p3(d).sourceIds = []; } },
    { name: 'a citation of the birth', field: 'citation', off: d => { p3(d).birthSourceIds = ['s2']; } },
    { name: 'a citation of the death', field: 'citation', off: d => { p3(d).deathSourceIds = []; } },
    { name: 'the main citation of the birth', field: 'mainCitation', off: d => { delete p3(d).citationMain; } },
    { name: 'the kind of tie to both parents', field: 'relation', off: d => { delete p3(d).parentRelTypes; } },
    { name: 'the kind of tie to one parent', field: 'relation', off: d => { delete p3(d).parentRelTypes.p1; } },
    { name: 'one parent', field: 'parent', off: d => { p3(d).parentIds = ['p1']; u1(d).childIds = []; d.persons.p2.childIds = []; } },
    { name: 'the person', field: 'person', off: d => { delete d.persons.p4; delete d.partnerships.u2; d.persons.p5.partnerships = []; } },
    { name: 'the partnership', field: 'partner', off: d => { delete d.partnerships.u2; d.persons.p5.partnerships = []; d.persons.p4.partnerships = []; } },
    { name: 'an event', field: 'event', off: d => { p3(d).events.shift(); } },
    clear(e1, 'date', 'eventDate'), clear(e1, 'place', 'eventPlace'), clear(e1, 'address', 'eventAddress'), clear(e1, 'age', 'eventAge'),
    clear(e1, 'cause', 'eventCause'), clear(e1, 'note', 'eventNote'), clear(e1, 'sourceIds', 'citation'), clear(e1, 'participants', 'participant'),
    clear(d => e1(d).participants[0], 'note', 'participantNote'),
    { name: 'a person of the tree at an event', field: 'participant', off: d => { p3(d).events[1].participants = []; } },
    clear(u1, 'startDate', 'marriageDate'), clear(u1, 'startPlace', 'marriagePlace'), clear(u1, 'address', 'marriageAddress'), clear(u1, 'ages', 'marriageAge'),
    clear(u1, 'endDate', 'divorceDate'), clear(u1, 'endPlace', 'divorcePlace'), clear(u1, 'note', 'coupleNote'), clear(u1, 'story', 'story'), clear(u1, 'photo', 'photo'),
    clear(u1, 'participants', 'participant'), clear(d => u1(d).participants[0], 'note', 'participantNote'), clear(u1, 'divorceSourceIds', 'citation'),
    { name: 'a citation of the wedding', field: 'citation', off: d => { u1(d).sourceIds = ['s1']; } },
    clear(u1, 'events', 'event'), clear(c1, 'date', 'eventDate'), clear(c1, 'place', 'eventPlace'), clear(c1, 'note', 'eventNote'), clear(c1, 'ages', 'eventAge'), clear(c1, 'sourceIds', 'citation'),
    { name: 'a witness of partners without a wedding', field: 'participant', off: d => { d.partnerships.u2.participants = []; } },
    ...([['repository', 'sourceArchive'], ['callNumber', 'sourceCallNumber'], ['folio', 'sourceFolio'], ['image', 'sourceImage'], ['reference', 'sourceReference'], ['url', 'sourceUrl'],
        ['note', 'sourceNote'], ['transcript', 'sourceTranscript'], ['recordDate', 'sourceDate'], ['excerpts', 'sourceExcerpt']] as const).map(([k, f]) => clear(s1, k, f)),
    { name: 'a source', field: 'source', off: d => { delete d.sources.s3; } },
    { name: 'a file', field: 'attachment', off: d => { delete d.media.m1; } },
    { name: 'a file from one of its people', field: 'attachment', off: d => { m1(d).places.pop(); } },
    clear(m1, 'title', 'attachmentTitle'), clear(m1, 'note', 'attachmentNote'), clear(m1, 'date', 'attachmentDate'),
    // Rows and lines of their own in the preview: the places, the surnames, the line, houses, lists and views.
    { name: 'a place\'s location', field: null, off: d => { d.places = {}; } },
    { name: 'a group of surnames', field: null, off: d => { d.surnameVariants = []; } },
    { name: 'a line\'s founder', field: null, off: d => { d.lineageOverrides.founders = []; } },
    { name: 'a house\'s name', field: null, off: d => { delete d.houses['dolni lhotka|12'].name; } },
    { name: 'a house\'s location', field: null, off: d => { delete d.houses['dolni lhotka|12'].location; } },
    { name: 'all said of a house', field: null, off: d => { d.houses = {}; } },
    { name: 'a list of people', field: null, off: d => { d.personLists = []; d.personListsDeleted = [{ id: 'l1', at: '2026-12-22T10:00:00Z' }]; } },
    { name: 'a saved view', field: null, off: d => { d.tableViews = []; d.tableViewsDeleted = [{ id: 'v1', at: '2026-12-22T10:00:00Z' }]; } },
];

describe('every deletion in the app reaches the research', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-22T10:00:00Z')); });
    afterEach(() => { vi.useRealTimers(); });

    it('a tree unchanged has nothing to send, and its file is the same', () => {
        expect(contentFingerprint(tree())).toBe(contentFingerprint(tree()));
        expect(noteFilesChanged(undefined, tree(), tree())).toBeUndefined();
        expect(file(tree())).toBe(file(tree()));
        expect(deletedThings(tree(), tree())).toEqual([]);
    });

    it.each(CASES.map(c => [c.name, c] as const))('%s', (_name, c) => {
        const before = tree();
        const after = tree();
        c.off(after as unknown as Any);
        const told = toldDifferences(noteFilesChanged(undefined, before, after), after, { put: [], off: ['file', 'text', 'house', 'list'] });
        expect({
            due: contentFingerprint(before) !== contentFingerprint(after) || told.length > 0,
            sent: file(before) !== file(after),
            named: c.field === null || deletedThings(before, after).some(t => t.field === c.field) || deletedThings(before, after).map(t => t.field),
        }).toEqual({ due: true, sent: true, named: true });
    });

    /**
     * Something added after the research's version was loaded, sent, sent again (the research wrote nothing the second
     * time), then deleted: the tree is as the version loaded was, never "in step" with it (A3 of 3.41).
     */
    it.each(CASES.map(c => [c.name, c] as const))('added, sent twice, then taken off: %s', (_name, c) => {
        const loaded = tree();
        c.off(loaded as unknown as Any);
        const added = tree();
        const base = contentFingerprint(loaded), sentFp = contentFingerprint(added);
        const link: ResearchLink = { id: 'r', fingerprint: base, syncedAt: '2026-12-22T09:00:00.000Z' } as ResearchLink;
        const send = (fingerprint: string, at: string, changes: number): void => {
            link.sent = { fingerprint, at, changes, head: '', state: 'written', ...researchSendAfter(link, fingerprint) } as ResearchSend;
        };
        send(sentFp, '2026-12-22T09:10:00.000Z', 1);
        send(sentFp, '2026-12-22T09:20:00.000Z', 0);
        // Only what the fingerprint counts goes by it; a file, a house or a list by what was told.
        if (base !== sentFp) expect(researchBaseStands(link)).toBe(false);
        send(sentFp, '2026-12-22T09:30:00.000Z', 0);
        if (base !== sentFp) expect(researchBaseStands(link)).toBe(false);
        else expect(researchBaseStands(link)).toBe(true);
        // The deletion sent too, then a version loaded: it stands again.
        send(base, '2026-12-22T09:40:00.000Z', 1);
        link.syncedAt = '2026-12-22T09:50:00.000Z';
        expect(researchBaseStands(link)).toBe(true);
    });

    it('a tree only loaded, or sent once with nothing taken (an older app\'s send too), stands on the version loaded', () => {
        const link = { fingerprint: 'a', syncedAt: '2026-12-22T09:00:00.000Z' } as ResearchLink;
        expect(researchBaseStands(link)).toBe(true);
        expect(researchSendAfter(link, 'a')).toEqual({});
        link.sent = { fingerprint: 'a', at: '2026-12-22T09:10:00.000Z', changes: 0, head: '', state: 'written' };
        expect(researchBaseStands(link)).toBe(true);
        expect(researchSendAfter(link, 'a')).toEqual({});
        // A send the research took back: as before.
        link.sent = { ...link.sent, changes: 2, state: 'undone' };
        expect(researchBaseStands(link)).toBe(true);
    });

    it('the head says what the file speaks of, and nothing in a file not for a research', () => {
        expect(file(tree())).toContain('\n1 _STROM_FIELDS contact,titles,source.fields,citation.main,media.date,houses,place.map\n');
        expect(exportToGedcom(tree()).content).not.toContain('_STROM_FIELDS');
    });
});
