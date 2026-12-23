/**
 * The fingerprint a tree has right after a step is the one it has once the
 * page is opened again (1223): the load drops the marks of what is gone (the
 * research's origin of a deleted event…) and moves the kept ids and tags of a
 * file last, and a tree sent before it read as changed for good.
 * All data is invented.
 */

import { describe, it, expect } from 'vitest';
import { migrateData } from '../data.js';
import { contentFingerprint, fingerprintLike } from '../research-link.js';
import { noteFilesChanged, toldDifferences } from '../files-told.js';
import { STROM_DATA_VERSION, type StromData } from '../types.js';

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const base = (): StromData => migrateData({ version: STROM_DATA_VERSION, imports: [{ id: 'I1', name: 'a.ged', at: '2026-01-01', program: 'x' }],
  sources: { s1: { id: 's1', title: 'A', importId: 'I1', originalIds: [{ from: 'I1', xref: 'S1' }], gedcomExtra: [{ from: 'I1', lines: ['1 _FOO x'] }] }, s2: { id: 's2', title: 'B' } },
  persons: {
    r1: { id: 'r1', firstName: 'Vavřinec', lastName: 'Brambůrka', gender: 'male', isPlaceholder: false, partnerships: ['u1'], parentIds: ['r3'], childIds: [], refn: 'P0001', birthDate: '1900', birthPlace: 'X', deathDate: '1950',
      importedParents: { r3: 'I1' }, originalIds: [{ from: 'I1', xref: 'I5' }], gedcomExtra: [{ from: 'I1', lines: ['1 _FOO x'] }],
      events: [{ id: 'e1', type: 'occupation', note: 'smith', date: '1920', sourceIds: ['s1'] }, { id: 'e2', type: 'census', date: '1921' }],
      importedValues: { birthDate: { from: 'I1', value: '1900' }, 'event:e1.date': { from: 'I1', value: '1920' }, 'event:e1.value': { from: 'I1', value: 'smith' } },
      researchOrigins: { birth: { kind: 'research', sourceIds: ['s1'] }, death: { kind: 'research', sourceIds: ['s2'] }, 'event:e1': { kind: 'research', sourceIds: ['s1'] } },
      researchVerify: { 'event:e1': { confirmed: '2026-01-01', value: 'x', eid: 'E0001' }, birth: { confirmed: '2026-01-01' } }, confirmed: { 'event:e2': { at: '2026-02-02', value: '1921\u001f' } } },
    r2: { id: 'r2', firstName: 'Apolena', lastName: 'Kvítková', gender: 'female', isPlaceholder: false, partnerships: ['u1'], parentIds: [], childIds: [], refn: 'P0002' },
    r3: { id: 'r3', firstName: 'Kryšpín', lastName: 'Brambůrka', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: ['r1'], refn: 'P0003' } },
  partnerships: { u1: { id: 'u1', person1Id: 'r1', person2Id: 'r2', childIds: [], status: 'married', startDate: '1922', startPlace: 'Y', sourceIds: ['s1'], events: [{ id: 'ce1', type: 'banns', date: '1921' }],
      importedValues: { startDate: { from: 'I1', value: '1922' } }, researchOrigins: { marriage: { kind: 'research', sourceIds: ['s1'] }, 'event:ce1': { kind: 'research', sourceIds: ['s1'] } } } } } as never) as StromData;
const cases: Record<string, (d: Any) => void> = {
  "nothing": () => {}, 
  "an event deleted": d => d.persons.r1.events.shift(),
  "a confirmed event deleted": d => d.persons.r1.events.pop(),
  "all events deleted": d => { delete d.persons.r1.events; },
  "events emptied": d => { d.persons.r1.events = []; },
  "an event of another kind": d => { d.persons.r1.events[0].type = 'residence'; },
  "the birth deleted": d => { delete d.persons.r1.birthDate; delete d.persons.r1.birthPlace; },
  "the birth date emptied": d => { d.persons.r1.birthDate = ''; },
  "the birth date undefined": d => { d.persons.r1.birthDate = undefined; },
  "the death deleted": d => { delete d.persons.r1.deathDate; },
  "the wedding deleted": d => { delete d.partnerships.u1.startDate; delete d.partnerships.u1.startPlace; },
  "a couple's event deleted": d => { d.partnerships.u1.events = []; },
  "a couple's events gone": d => { delete d.partnerships.u1.events; },
  "a source deleted": d => { delete d.sources.s1; d.persons.r1.events[0].sourceIds = []; d.partnerships.u1.sourceIds = []; },
  "a person's fact added": d => { d.persons.r1.deathPlace = 'Z'; },
  "a source's note added": d => { d.sources.s1.note = 'Z'; },
  "a contact added": d => { d.persons.r1.contact = { emails: ['a@b.cz'] }; },
  "a contact emptied": d => { d.persons.r1.contact = {}; },
  "a parent unlinked": d => { d.persons.r1.parentIds = []; d.persons.r3.childIds = []; },
  "a note emptied": d => { d.persons.r1.notes = ''; },
  "citations emptied": d => { d.persons.r1.sourceIds = []; d.persons.r1.birthSourceIds = []; },
};

const reopened = (d: StromData): StromData => migrateData(JSON.parse(JSON.stringify(d))) as StromData;

describe('the fingerprint before and after the page is opened again (1223)', () => {
    for (const [name, step] of Object.entries(cases)) {
        it(name, () => {
            const d = structuredClone(base());
            step(d as Any);
            const kept = JSON.stringify(d);
            expect(contentFingerprint(d)).toBe(contentFingerprint(reopened(d)));
            // Only counted so: the tree itself is not touched.
            expect(JSON.stringify(d)).toBe(kept);
        });
    }

    it('a loaded tree keeps the fingerprint made before 3.41.0-beta.2', () => {
        expect(contentFingerprint(base())).toBe('v2-1cc-1mkaz7p-l6bbe3');
        expect(fingerprintLike(base(), 'v2-1cc-1mkaz7p-l6bbe3')).toBe('v2-1cc-1mkaz7p-l6bbe3');
    });

    it('a deleted event still counts as a change', () => {
        const d = structuredClone(base());
        (d as Any).persons.r1.events.shift();
        expect(contentFingerprint(d)).not.toBe(contentFingerprint(base()));
    });
});

describe('a list of the people added in the last 24 hours (1223)', () => {
    const list = (personIds: string[], more: object = {}) => ({ personLists: [{ id: 'l1', name: 'Noví', dynamic: false, personIds, sort: 'name', custom: { auto: true, days: 1 }, ...more }] }) as unknown as StromData;
    const kinds = { put: ['list'], off: ['list'] } as const;

    it('its people changed by the time alone: nothing to send; its name changed: due', () => {
        const told = noteFilesChanged(undefined, list(['p1', 'p2']), list(['p1']));
        expect(toldDifferences(told, list(['p1']), kinds)).toEqual([]);
        const named = noteFilesChanged(undefined, list(['p1']), list(['p1'], { name: 'Nedávno' }));
        expect(toldDifferences(named, list([], { name: 'Nedávno' }), kinds)).toEqual([{ key: '~l|l1', how: 'edit' }]);
        expect(toldDifferences(named, list([]), kinds)).toEqual([]);
    });
});
