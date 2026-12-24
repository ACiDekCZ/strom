/**
 * What the research answers of deletions made in the app (package 1222):
 * taken away there, asked about first, kept by a decision; what is told as
 * not written stays told; what loading brings back. All data is invented.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { AuditLogManager } from '../audit-log.js';
import { DataManager } from '../data.js';
import { exportToGedcom } from '../ged-exporter.js';
import { getStringsForLang, setLanguage, strings } from '../strings.js';
import { TreeManager } from '../tree-manager.js';
import { sanitizeDeletedSaid, sentFieldGroups, waitingConflictFields, researchHeaderLines, type SyncAsk } from '../research-link.js';
import { personAskChanges, sameNotWritten, withAsksApart, writtenOf } from '../research-sync.js';
import { openDeletedAsks, deletedSaidKept, deletedSaidOf } from '../research-device.js';
import { filesToldAfterSend, noteFilesChanged, toldDifferences } from '../files-told.js';
import { sharedFactsOf, tellSharedNumber, withoutAsked, withoutAskedSources, withoutSharedNumber } from '../shared-number.js';
import { addDeletedSent, deletedThings, deletedThingsFrom, returningThings } from '../deleted-things.js';
import { returningText } from '../ui/research-load-ui.js';
import { canDecideInApp } from '../research-decide.js';
import { MERGED_MOST, mergedInFile, withMerged, withoutMerged } from '../merged-persons.js';
import type { NotWrittenItem, PersonChange } from '../research-changes.js';
import type { PersonId, ResearchLink, StromData, TreeId } from '../types.js';

const person = (id: string, more: object = {}) => ({ id, firstName: 'Kryšpín', lastName: 'Brambůrka', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], refn: `P000${id.slice(1)}`, ...more });
const tree = (persons: object[], more: object = {}): StromData => ({ persons: Object.fromEntries(persons.map(p => [(p as { id: string }).id, p])), partnerships: {}, ...more }) as unknown as StromData;

describe('fields the file says it speaks of, taken off in the research (_STROM_FIELDS)', () => {
    const WHATS = ['contact', 'main', 'source', 'mediaDate', 'place', 'house', 'cite'] as const;
    afterEach(() => setLanguage('en'));
    it('each is read by its own word and named in four languages, never as another detail', () => {
        for (const gone of WHATS) {
            expect(sanitizeDeletedSaid({ conflicts: [{ id: 'X0001', person: 'P0001', gone }] }).asks).toEqual([{ id: 'X0001', person: 'P0001', gone }]);
            for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
                const words = getStringsForLang(lang).changes.goneWhat;
                expect(words[gone], `${lang} ${gone}`).toBeTruthy();
                expect(words[gone]).not.toBe(words.other);
            }
        }
    });
    it('a place and a house keep which one it was', () => {
        expect(sanitizeDeletedSaid({ removed: [{ what: 'place', place: 'Lhota' }, { what: 'house', house: 'Lhota|12' }] }).removed)
            .toEqual([{ what: 'place', place: 'Lhota' }, { what: 'house', house: 'Lhota|12' }]);
    });
    it('a send that wrote nothing leaves the last write\'s questions; the next write has its own', () => {
        const before = deletedSaidOf({ asks: [{ id: 'X0001', person: 'P0001', gone: 'source' }] }, '2026-12-22T14:00:00Z', 'a')!;
        const waiting = deletedSaidOf({ waiting: ['X0001'] }, '2026-12-22T14:05:00Z', 'b');
        expect(deletedSaidKept(before, null, true)).toBe(before);
        expect(deletedSaidKept(before, waiting, true)).toBe(before);
        expect(deletedSaidKept(before, null, false)).toBeUndefined();
        expect(deletedSaidKept(before, waiting, false)).toBe(waiting);
        expect(deletedSaidKept(undefined, waiting, true)).toBe(waiting);
    });
    it('a transcript asked about is not said written at its source; another source and the title are', () => {
        const data = tree([person('p1', { birthSourceIds: ['s1'] })]);
        const rows = [{ type: 'source', id: 's1', kinds: ['title', 'transcript'] }, { type: 'source', id: 's2', kinds: ['transcript'] }];
        expect(withoutAskedSources(rows, [{ id: 'X1', person: 'P0001', fact: 'SOUR', gone: 'source' }], data))
            .toEqual([{ type: 'source', id: 's1', kinds: ['title'] }, rows[1]]);
        expect(withoutAskedSources(rows.slice(0, 1).map(r => ({ ...r, kinds: ['page'] })), [{ id: 'X1', person: 'P0001', gone: 'source' }], data)).toEqual([]);
        expect(withoutAskedSources(rows, [{ id: 'X1', person: 'P0001', fact: 'BIRT' }], data)).toEqual(rows);
    });
    it('witnesses without a wedding in the research are not said written at either partner; the couple\'s change is', () => {
        const data = tree([person('p1'), person('p2')], { partnerships: { u1: { id: 'u1', person1Id: 'p1', person2Id: 'p2', childIds: [], status: 'partners', researchId: 'F0002' } } });
        const list = [{ personId: 'p1', kinds: ['marriage', 'witness'] }, { personId: 'p2', kinds: ['witness'] }] as unknown as PersonChange[];
        const item = { person: '', family: 'F0002', fact: 'MARR', why: 'report', code: 'witness.noMarriage' } as NotWrittenItem;
        expect(withoutSharedNumber(list, [item], data)).toEqual([{ personId: 'p1', kinds: ['marriage'] }]);
    });
    it('a citation asked about is not said written; the rest of the row is', () => {
        const data = tree([person('p1')]);
        const list = [{ personId: 'p1', kinds: ['name', 'citation'] }] as unknown as PersonChange[];
        expect(withoutAsked(list, [{ id: 'X1', person: 'P0001', fact: 'SOUR', gone: 'cite' }], data)[0].kinds).toEqual(['name']);
        expect(withoutAsked(list, [{ id: 'X1', person: 'P0001', fact: 'PLAC', gone: 'place' }], data)).toEqual(list);
    });
});

describe('the answer of a research that takes deletions over', () => {
    const said = sanitizeDeletedSaid({
        removed: [{ what: 'fact', person: 'P0001', fact: 'OCCU' }, { what: 'something new', person: 'P0002' }, 'x'],
        conflicts: [{ id: 'X0001', person: 'P0001', fact: 'BIRT', take: true }, { id: 'X0002', person: 'P0002', gone: 'part', take: true }, { id: '<b>' }],
        waiting: ['X0003', 7], keptByDecision: ['X0004'],
    });
    it('reads what was removed, an unknown kind as another one, and the questions', () => {
        expect(said.removed).toEqual([{ what: 'fact', person: 'P0001', fact: 'OCCU' }, { what: 'other', person: 'P0002' }]);
        expect(said.asks).toEqual([{ id: 'X0001', person: 'P0001', fact: 'BIRT' }, { id: 'X0002', person: 'P0002', gone: 'part' }]);
        expect(said.waiting).toEqual(['X0003']);
        expect(said.keptByDecision).toEqual(['X0004']);
    });
    it('keeps only the questions about deleted things; one decided is no more open', () => {
        const kept = deletedSaidOf(said, '2026-12-22T10:00:00Z', 'f1')!;
        expect(kept.asks.map(a => a.id)).toEqual(['X0002']);
        expect(openDeletedAsks(kept, null).map(a => a.id)).toEqual(['X0002']);
        expect(openDeletedAsks(kept, new Set(['X0002']))).toEqual([]);
        expect(openDeletedAsks(kept, null, { count: 0 })).toEqual([]);
        expect(openDeletedAsks(kept, null, { count: 1, ids: ['X0009'] })).toEqual([]);
        expect(openDeletedAsks(undefined, null)).toEqual([]);
    });
    it('an older research says nothing of it', () => {
        expect(deletedSaidOf(sanitizeDeletedSaid({ applied: 3 }), 'x', 'f')).toBeNull();
    });
    it('a question is not counted as written, nor as a conflict of two values', () => {
        expect(writtenOf(3, 1)).toBe(2);
        expect(writtenOf(1, 2)).toBe(0);
        expect(writtenOf(null, 1)).toBeNull();
        const asks: SyncAsk[] = [{ id: 'X1', person: 'P1' }, { id: 'X2', person: 'P2', gone: 'fact' }, { id: 'X3', person: 'P1', gone: 'fact' }];
        expect(withAsksApart({ conflicts: 3, refs: ['P1', 'P2'], ids: ['X1', 'X2', 'X3'] }, asks)).toEqual({ conflicts: 1, asks: 2, refs: ['P1'], ids: ['X1'] });
        const plain = { conflicts: 1, refs: ['P1'] };
        expect(withAsksApart(plain, [asks[0]])).toBe(plain);
    });
    it('a waiting question about a deleted thing is read with its sides, one value enough', () => {
        const item = { take: true, fact: 'value', gone: 'part', sides: { user: 'remove', research: 'keep' }, values: { user: '', research: 'Matouš Kvítek' } };
        const read = waitingConflictFields({ ...item, fact: 'OCCU' }).conflict ?? waitingConflictFields(item).conflict;
        expect(read).toMatchObject({ gone: 'part', sides: { user: 'remove', research: 'keep' }, values: { user: '', research: 'Matouš Kvítek' } });
        expect(waitingConflictFields({ ...item, sides: undefined })).toEqual({});
    });
});

describe('a value emptied here, asked as two values (no `gone`)', () => {
    const answer = { conflicts: [
        { id: 'X0001', person: 'P0001', fact: 'BIRT', sides: { user: '', research: '1812, Lhotka' } },
        { id: 'X0002', person: 'P0001', fact: 'DEAT', sides: { user: '1870', research: '1871' } },
        { id: 'X0003', person: 'P0002', fact: 'PERSON', sides: { user: '', research: 'x' } },
        { id: 'X0004', person: 'P0002', fact: 'BIRT', sides: { user: '', research: '' } }] };
    it('waits for a decision like any deletion, also read back from storage; two values stay a conflict', () => {
        const kept = deletedSaidOf(sanitizeDeletedSaid(answer), '2026-12-22T10:00:00Z', 'f')!;
        expect(kept.asks).toEqual([{ id: 'X0001', person: 'P0001', fact: 'BIRT', emptied: true }]);
        expect(sanitizeDeletedSaid({ conflicts: JSON.parse(JSON.stringify(kept.asks)) }).asks).toEqual(kept.asks);
        expect(withAsksApart({ conflicts: 4, refs: ['P0001', 'P0002'], ids: ['X0001', 'X0002', 'X0003', 'X0004'] }, sanitizeDeletedSaid(answer).asks))
            .toEqual({ conflicts: 3, asks: 1, refs: ['P0001', 'P0002'], ids: ['X0002', 'X0003', 'X0004'] });
    });
});

describe('what is only asked about is not said written', () => {
    const data = tree([person('p1'), person('p2')], { partnerships: { u1: { id: 'u1', person1Id: 'p1', person2Id: 'p2', childIds: [], researchId: 'F0001' } } });
    const row = (id: string, ...kinds: string[]): PersonChange => ({ personId: id, name: 'x', kinds }) as never;
    it('its kind goes from the row, the row when nothing else is in it', () => {
        const list = [row('p1', 'birth', 'name'), row('p2', 'godparent')];
        expect(withoutAsked(list, [{ id: 'X1', person: 'P0001', fact: 'BIRT', emptied: true }, { id: 'X2', person: 'P0002', fact: 'CHR', gone: 'part' }], data)).toEqual([row('p1', 'name')]);
        expect(withoutAsked(list, [{ id: 'X3', person: 'P0001', fact: 'NOTE', gone: 'note' }], data)).toEqual(list);
        expect(withoutAsked([row('p1', 'marriage'), row('p2', 'marriage', 'note')], [{ id: 'X4', family: 'F0001', fact: 'MARR', gone: 'fact' }], data)).toEqual([row('p2', 'note')]);
    });
    it('a fact the research did not take leaves the rest of the person written', () => {
        const item = { why: 'report', code: 'gone', person: 'P0001', fact: 'RESI' } as never;
        expect(withoutSharedNumber([row('p1', 'event', 'name')], [item], data)).toEqual([row('p1', 'name')]);
    });
});

describe('a question about a deleted thing is decided in the app', () => {
    const conflict = { id: 'X0002', status: 'open', take: true, fact: '_STORY', values: [
        { value: '', source: 'user', side: 'user' }, { value: 'Mlynář', source: 'research', side: 'research' }] };
    it('whatever fact it is of, once the research says it is one', () => {
        const plain = canDecideInApp(conflict as never, { refn: 'P0001' } as never, []);
        const gone = canDecideInApp(conflict as never, { refn: 'P0001' } as never, [], true);
        expect([plain, gone]).toEqual([false, true]);
    });
});

describe('a change not written since two facts share a number (N5)', () => {
    const item: NotWrittenItem = { why: '', code: 'event.shared-number', person: '', fact: '', params: { facts: 'P0001 BIRT 1850, F0001 MARR 1835 (retracted)' } } as never;
    const data = tree([person('p1'), person('p2')], { partnerships: { u1: { id: 'u1', person1Id: 'p1', person2Id: 'p2', childIds: [], researchId: 'F0001' } } });
    const row = (id: string, ...kinds: string[]): PersonChange => ({ personId: id, name: 'x', kinds }) as never;
    it('names the person and the fact the send changed, and takes it off the written ones', () => {
        const told = tellSharedNumber(item, [row('p1', 'birth', 'note')], data);
        expect(told).toMatchObject({ person: 'P0001', fact: 'BIRT' });
        expect(withoutSharedNumber([row('p1', 'birth', 'note'), row('p2', 'name')], [told], data)).toEqual([row('p1', 'note'), row('p2', 'name')]);
    });
    it('both facts when the send does not tell which; neither is said written', () => {
        const sent = [row('p1', 'birth', 'marriage')];
        const told = tellSharedNumber(item, sent, data);
        expect(told.either).toEqual(sharedFactsOf('P0001 BIRT 1850, F0001 MARR 1835'));
        expect(withoutSharedNumber(sent, [told], data)).toEqual([]);
    });
    it('a later send without a row of it keeps what it was told as, and is nothing new', () => {
        const told = tellSharedNumber(item, [row('p1', 'birth')], data);
        const again = tellSharedNumber(item, [], data, [told]);
        expect(again).toMatchObject({ person: 'P0001', fact: 'BIRT' });
        expect(sameNotWritten([told], [again])).toBe(true);
        expect(sameNotWritten([told], [])).toBe(false);
        expect(sameNotWritten(undefined, [again])).toBe(false);
    });
});

describe('what was taken off beside the fingerprint', () => {
    const HOUSE = { put: ['house'], off: ['house'] } as const;
    const a = tree([], { houses: { h: { name: 'U Mlýna' } } });
    const b = tree([], { houses: {} });
    it('is due until sent, and due again when put back after that; back before a send, nothing', () => {
        const told = noteFilesChanged(undefined, a, b);
        expect(toldDifferences(told, b, HOUSE)).toEqual([{ key: '~h|h|name', how: 'off' }]);
        expect(toldDifferences(told, a, HOUSE)).toEqual([]);
        expect(toldDifferences(told, b, { put: ['file', 'text'], off: ['file', 'text'] })).toEqual([]);
        const after = filesToldAfterSend(told, b, b, HOUSE);
        expect(toldDifferences(after, b, HOUSE)).toEqual([]);
        expect(toldDifferences(after, a, HOUSE)).toEqual([{ key: '~h|h|name', how: 'add' }]);
    });
});

describe('loading brings back what the research kept', () => {
    const base = tree([person('p1', { notes: 'Mlynář.', birthPlace: 'Lhotka' })]);
    const here = tree([person('p1', { birthPlace: 'Lhotka' })]);
    it('only what was deleted here, from the kept version or an earlier send', () => {
        const there = tree([person('p1', { notes: 'Mlynář.', birthPlace: 'Lhotka', deathPlace: 'Praha' })]);
        expect(returningThings(here, there, base, undefined).map(t => t.field)).toEqual(['notes']);
        expect(returningThings(here, there, here, undefined)).toEqual([]);
        expect(returningThings(here, there, here, addDeletedSent(undefined, deletedThings(base, here))).map(t => t.field)).toEqual(['notes']);
        expect(returningThings(here, here, base, undefined)).toEqual([]);
    });
    it('the plain question before the load names them, a line each; nothing coming back, no line', () => {
        const there = tree([person('p1', { notes: 'Mlynář.', birthDate: '1812' })]);
        const text = returningText(deletedThings(there, tree([person('p1')])), there).split('\n');
        expect(text[0]).toBe(strings.deletedThings.returning);
        expect(text).toHaveLength(3);
        expect(text.slice(1).every(l => l.startsWith('– ') && l.includes('Brambůrka'))).toBe(true);
        expect(returningText([], there)).toBe('');
    });
    it('what is kept of a send survives storage; a broken record is dropped', () => {
        const kept = addDeletedSent(undefined, deletedThings(base, here))!;
        expect(deletedThingsFrom(JSON.parse(JSON.stringify([...kept, { field: 'x', value: '' }, null])))).toEqual(kept);
        expect(deletedThingsFrom('x')).toBeUndefined();
    });
});

describe('the head of a file for the research', () => {
    it('names the groups the file carries, none when it carries none', () => {
        const all = { contact: true, titles: true, 'source.fields': true, 'citation.main': true, 'media.date': true, houses: true, 'place.map': true };
        expect(sentFieldGroups(all)).toBe('1 _STROM_FIELDS contact,titles,source.fields,citation.main,media.date,houses,place.map');
        expect(sentFieldGroups({ ...all, titles: false, 'media.date': false })).toBe('1 _STROM_FIELDS contact,source.fields,citation.main,houses,place.map');
        expect(sentFieldGroups({ contact: false, titles: false, 'source.fields': false, 'citation.main': false, 'media.date': false, houses: false, 'place.map': false })).toBe('');
    });
    it('says who was merged into whom', () => {
        const lines = researchHeaderLines({ id: '0b4c7a52-1c1f-4d7e-9a53-2f4a3c1e8b10', merged: [{ from: 'P0002', into: 'P0001' }] } as never);
        const at = lines.indexOf('1 _STROM_MERGED P0002');
        expect(lines[at + 1]).toBe('2 _INTO P0001');
    });
});

describe('people merged here', () => {
    it('a chain leads to who is there; undone or the kept one gone: not told', () => {
        const list = withMerged(withMerged([], 'P0003', 'P0002'), 'P0002', 'P0001');
        expect(mergedInFile(list, tree([person('p1')]))).toEqual([{ from: 'P0003', into: 'P0001' }, { from: 'P0002', into: 'P0001' }]);
        expect(mergedInFile(list, tree([person('p1'), person('p2')]))).toEqual([{ from: 'P0003', into: 'P0002' }]);
        expect(mergedInFile(list, tree([person('p9')]))).toEqual([]);
        expect(withoutMerged(list, 'P2')).toEqual([{ from: 'P0003', into: 'P0002' }]);
    });
    it('one without a number of the research is none, a circle ends, the newest fifty stay', () => {
        expect(withMerged(undefined, undefined, 'P0001')).toEqual([]);
        expect(withMerged(undefined, 'P1', 'P0001')).toEqual([]);
        expect(mergedInFile([{ from: 'P0002', into: 'P0003' }, { from: 'P0003', into: 'P0002' }], tree([person('p1')]))).toEqual([]);
        let list = withMerged(undefined, 'P0100', 'P0001');
        for (let i = 101; i < 170; i++) list = withMerged(list, `P0${i}`, 'P0001');
        expect(list).toHaveLength(MERGED_MOST);
        expect(list[list.length - 1].from).toBe('P0169');
    });
});

describe('merging two people of a tree with a research', () => {
    afterEach(() => { vi.restoreAllMocks(); });
    it('is remembered on the research link; the kept one deleted later, or a person deleted, is no merge', () => {
        let link: ResearchLink = { id: '0b4c7a52-1c1f-4d7e-9a53-2f4a3c1e8b10', syncedAt: '2026-12-22T10:00:00Z' } as ResearchLink;
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        vi.spyOn(TreeManager, 'getTreeMetadata').mockImplementation(() => ({ research: link }) as never);
        vi.spyOn(TreeManager, 'patchResearchLink').mockImplementation((_id, patch) => { link = { ...link, ...patch } as ResearchLink; return true as never; });
        const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null };
        dm.data = tree([person('p1'), person('p2'), person('p3')]);
        dm.currentTreeId = 't1' as TreeId;
        expect(DataManager.mergePersons('p1' as PersonId, 'p2' as PersonId, {}, new Map())).toBe(true);
        expect(link.mergedPersons).toEqual([{ from: 'P0002', into: 'P0001' }]);
        DataManager.deletePerson('p3' as PersonId);
        expect(link.mergedPersons).toEqual([{ from: 'P0002', into: 'P0001' }]);
        const file = exportToGedcom(dm.data, 'x', { research: { id: link.id, merged: link.mergedPersons } } as never).content;
        expect(file).toContain('1 _STROM_MERGED P0002\n2 _INTO P0001');
        DataManager.deletePerson('p1' as PersonId);
        expect(exportToGedcom(dm.data, 'x', { research: { id: link.id, merged: link.mergedPersons } } as never).content).not.toContain('_STROM_MERGED');
        dm.currentTreeId = null;
    });
});

describe('questions whether a person comes back or goes (1224)', () => {
    const ask = (id: string, person: string, facts: string[] = []) => ({ id, person, user: '', research: '', facts });
    it('the changes they are: each with its own facts, those the answer names', () => {
        const got = personAskChanges([ask('X1', 'P1', ['X3']), ask('X2', 'P2')], ['X1', 'X2', 'X3', 'X4']);
        expect(got.changes).toBe(3);
        expect([...got.ids]).toEqual(['X1', 'X3', 'X2']);
        // The answer lists no ids: one each.
        expect(personAskChanges([ask('X1', 'P1')], []).changes).toBe(1);
        expect(personAskChanges([], ['X4']).changes).toBe(0);
    });
    it('five changes, three questions about deleted things and two about people: nothing written, five to decide', () => {
        const people = [ask('X1', 'P1'), ask('X2', 'P2')];
        const { changes } = personAskChanges(people, ['X1', 'X2', 'X3', 'X4', 'X5']);
        expect(writtenOf(5, 3 + changes)).toBe(0);
    });
});
