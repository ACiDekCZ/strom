/**
 * The app's own records in GEDCOM (spec 168 U3, src/ged-lists.ts): the
 * lists of people (`_STROM_LIST`), the saved views (`_STROM_VIEW`), each
 * portrait's crop (`_STROM_CROP`) and the "not an error" marks
 * (`_STROM_NOTERR`) written by the exporter and read back by the parser,
 * merged item by item with the tree's own, and never in a protected output,
 * a gift or "Back to {prog}". A fictional family of Bělokamen: Svatobor
 * Prouzal, his wife Dobromila and their son Hostivít.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom, pushRawValue } from '../ged-exporter.js';
import {
    appItemsChanged, decodeRefs, encodeRefs, mergeAppItems, mergeListsIn, mergeViewsIn, MISSING_PERSON_ID, rawLineValue, readAppItemLine, openAppItem,
    withDeletedMark, sanitizeDeletedMarks,
} from '../ged-lists.js';
import { keepPersonListData } from '../person-lists-data.js';
import { keepTableViews } from '../table-views-data.js';
import { carryOverMedia, researchMediaOut, NO_MEDIA_FEATURES } from '../research-link.js';
import { migrateData, DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, type GiftSettings } from '../gift-tree.js';
import { buildGiftPackage } from '../gift-package.js';
import { researchGedcom } from '../ui/research-ui.js';
import { applyImageFills, noteOf, pendingFromNotes, takePendingImages } from '../image-loads.js';
import { findImageRefs } from '../research-image-refs.js';
import { createHash } from 'node:crypto';
import { blobBytes, readZipEntries } from './helpers/zip-read.js';
import type { Attachment, DeletedItemMark, Partnership, PartnershipId, Person, PersonId, PersonList, StromData, TableView, TreeId } from '../types.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PNG2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
/** A portrait: a cut of its original, never the original's own image. */
const FACE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SHA = 'a'.repeat(64);

const SVATOBOR = 'p_svatobor' as PersonId;
const DOBROMILA = 'p_dobromila' as PersonId;
const HOSTIVIT = 'p_hostivit' as PersonId;
const UNION = 'u_prouzal' as PartnershipId;

function person(id: PersonId, first: string, gender: Person['gender'], o: Partial<Person> = {}): Person {
    return { id, firstName: first, lastName: 'Prouzal', gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...o };
}

function list(id: string, name: string, updated: string, o: Partial<PersonList> = {}): PersonList {
    return { id, name, dynamic: false, personIds: [SVATOBOR, HOSTIVIT], sort: 'manual', updated, ...o };
}

function view(id: string, name: string, updated: string, o: Partial<TableView> = {}): TableView {
    return {
        id, name, rowType: 'persons', columns: [{ id: 'name' }], pinned: 0, collapsedGroups: [], coverageRow: false,
        filter: { op: 'and', items: [] }, sort: [{ col: 'name', dir: 1 }], updated, ...o,
    } as TableView;
}

function family(extra: Partial<StromData> = {}): StromData {
    const union: Partnership = { id: UNION, person1Id: SVATOBOR, person2Id: DOBROMILA, childIds: [HOSTIVIT], status: 'married', photo: PNG2 } as Partnership;
    const original: Attachment = {
        id: 'att_orig', places: [{ personId: SVATOBOR }], name: 'svatba.png', mimeType: 'image/png', dataUrl: PNG, sizeBytes: 70,
        original: { sha256: SHA, name: 'svatba.tif', mimeType: 'image/tiff', bytes: 9000 },
    };
    const plain: Attachment = { id: 'att_plain', places: [{ personId: HOSTIVIT }], name: 'skola.png', mimeType: 'image/png', dataUrl: PNG2, sizeBytes: 70 };
    return {
        version: 29,
        persons: {
            [SVATOBOR]: person(SVATOBOR, 'Svatobor', 'male', {
                partnerships: [UNION], childIds: [HOSTIVIT], photo: FACE,
                photoSource: { attachmentId: 'att_orig', region: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, quarterTurns: 1, angle: -2.5 },
            }),
            [DOBROMILA]: person(DOBROMILA, 'Dobromila', 'female', {
                partnerships: [UNION], childIds: [HOSTIVIT], photo: FACE,
                photoSource: { partnershipId: UNION, region: { x: 0.5, y: 0, w: 0.5, h: 1 }, mirror: true },
            }),
            [HOSTIVIT]: person(HOSTIVIT, 'Hostivít', 'male', {
                parentIds: [SVATOBOR, DOBROMILA], photo: FACE,
                photoSource: { attachmentId: 'att_plain', region: { x: 0, y: 0, w: 1, h: 1 } },
            }),
        },
        partnerships: { [UNION]: union },
        media: { att_orig: original, att_plain: plain },
        personLists: [
            list('pl-rod', '@Rod Prouzalů', '2026-12-01T10:00:00.000Z'),
            list('pl-auto', 'Prouzalové', '2026-12-02T10:00:00.000Z', { dynamic: true, personIds: undefined, rule: { kind: 'descendants', personId: SVATOBOR } as PersonList['rule'] }),
        ],
        personListsDeleted: [{ id: 'pl-old', at: '2026-11-30T08:00:00.000Z' }],
        personListsDropped: ['added30'],
        tableViews: [view('tv-1', 'Narození', '2026-12-03T10:00:00.000Z')],
        tableViewsDeleted: [{ id: 'tv-gone', at: '2026-11-29T08:00:00.000Z' }],
        qualityDismissed: [{ kind: 'possibleDuplicate', persons: [HOSTIVIT, SVATOBOR].sort(), at: '2026-11-28T08:00:00.000Z' }],
        ...extra,
    } as StromData;
}

const full = { appRecords: true, noErrMarks: true } as const;
const read = (ged: string): StromData => convertToStrom(parseGedcom(ged)).data;
const byName = (d: StromData): Record<string, Person> => Object.fromEntries(Object.values(d.persons).map(p => [p.firstName, p]));

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('_STROM_ records written', () => {
    it('the header marks, the records and the crops under the portraits', () => {
        const ged = exportToGedcom(family(), 'Prouzalové', full).content;
        const lines = ged.split('\n');
        const head = lines.slice(0, lines.findIndex((l, i) => i > 0 && l.startsWith('0 ')));
        expect(head).toEqual(expect.arrayContaining(['1 _STROM_LISTS Y', '2 _DROP added30', '1 _STROM_VIEWS Y', '1 _STROM_CROPS Y', '1 _STROM_NOTERRS Y']));
        expect(lines).toContain('2 _STROM_CROP 0.1000,0.2000,0.5000,0.4000');
        expect(lines).toContain(`3 _STROM_SHA ${SHA}`);
        expect(lines).toContain('3 _TURN 1');
        expect(lines).toContain('3 _ANGLE -2.5');
        expect(lines).toContain('3 _MIRROR Y');
        expect(lines.some(l => /^3 _FAM @F\d+@$/.test(l))).toBe(true);
        expect(lines.some(l => /^3 _STROM_DATA [0-9a-f]{64}$/.test(l))).toBe(true);
        // A deletion: id and time, no _DATA.
        const del = lines.findIndex(l => l === '1 _STROM_ID pl-old');
        expect(lines.slice(del - 1, del + 3)).toEqual([expect.stringMatching(/^0 @L\d+@ _STROM_LIST$/), '1 _STROM_ID pl-old', '1 _UPD 2026-11-30T08:00:00.000Z', '1 _DEL Y']);
        // People as the file's xrefs, another '@' string with one more '@', no GEDCOM @@ escaping of the JSON otherwise.
        const data = lines.find(l => l.startsWith('1 _DATA {"id":"pl-rod"'))!;
        expect(data).toContain('"name":"@@Rod Prouzalů"');
        expect(data).toMatch(/"personIds":\["@I\d+@","@I\d+@"\]/);
        const noerr = lines.findIndex(l => / _STROM_NOTERR$/.test(l));
        expect(lines.slice(noerr + 1, noerr + 5)).toEqual(['1 TYPE possibleDuplicate', expect.stringMatching(/^1 _PERS @I\d+@$/), expect.stringMatching(/^1 _PERS @I\d+@$/), '1 _AT 2026-11-28T08:00:00.000Z']);
    });

    it('a research gets them only when its bridge says app.records', () => {
        expect(researchMediaOut({ features: ['app.records'] }).appRecords).toBe(true);
        expect(researchMediaOut({ features: [] }).appRecords).toBe(false);
        expect(NO_MEDIA_FEATURES.appRecords).toBe(false);
        expect(exportToGedcom(family(), 'P', { ...NO_MEDIA_FEATURES }).content).not.toContain('_STROM_LIST');
        expect(exportToGedcom(family(), 'P', { ...researchMediaOut({ features: ['app.records'] }) }).content).toContain('_STROM_LISTS Y');
    });

    it('a file for other programs, a protected output and "Back to {prog}" carry none of them', () => {
        const plain = exportToGedcom(family(), 'P').content;
        expect(plain).not.toMatch(/_STROM_(LIST|VIEW|CROP|NOTERR)/);
        const guarded = exportToGedcom(family(), 'P', { ...full, privacy: { mode: 'initials', living: 1 } }).content;
        expect(guarded).not.toMatch(/_STROM_(LIST|VIEW|CROP|NOTERR)/);
        const back = exportToGedcom(family(), 'P', { ...full, backTo: 'imp1' }).content;
        expect(back).not.toMatch(/_STROM_(LIST|VIEW|CROP|NOTERR)/);
    });
});

describe('a gift (Dárek) carries none of them', () => {
    it('its GEDCOM for other programs has no _STROM_ record, mark or crop', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-07T10:00:00.000Z'));
        const settings: GiftSettings = {
            cut: { recipients: [HOSTIVIT], depth: 'all', branches: {} }, privacy: defaultGiftPrivacy(),
            parts: { ...defaultGiftParts(), app: false, fan: false, pages: false, book: false, gedcom: true },
            photos: true, fan: defaultGiftFan(), cards: 'detailed',
            letter: { lang: 'en', motif: 'none', salutation: 'Dear', message: 'For [name].', signature: 'Aunt', date: '2026-12-20' },
        };
        const result = await buildGiftPackage({ data: family(), settings, treeName: 'Prouzal', env: { now: new Date('2026-12-07T10:00:00.000Z'), pause: async () => {} } });
        const geds = readZipEntries(await blobBytes(result.blob)).filter(e => e.path.endsWith('.ged')).map(e => new TextDecoder().decode(e.data));
        expect(geds.length).toBe(1);
        expect(geds[0]).toContain('INDI');
        expect(geds[0]).not.toMatch(/_STROM_(LIST|VIEW|CROP|NOTERR)/);
    });
});

describe('_STROM_ records read back', () => {
    it('round trip: lists, views, deletions, the dropped list, crops and "not an error" marks', () => {
        const src = family();
        const out = read(exportToGedcom(src, 'P', full).content);
        const p = byName(out);
        expect(out.personLists?.map(l => [l.id, l.name, l.updated])).toEqual([
            ['pl-rod', '@Rod Prouzalů', '2026-12-01T10:00:00.000Z'],
            ['pl-auto', 'Prouzalové', '2026-12-02T10:00:00.000Z'],
        ]);
        expect(out.personLists?.[0].personIds).toEqual([p.Svatobor.id, p['Hostivít'].id]);
        expect((out.personLists?.[1].rule as { personId: string }).personId).toBe(p.Svatobor.id);
        expect(out.personListsDeleted).toEqual(src.personListsDeleted);
        expect(out.personListsDropped).toEqual(['added30']);
        expect(out.tableViews).toEqual(src.tableViews);
        expect(out.tableViewsDeleted).toEqual(src.tableViewsDeleted);
        expect(out.appRecordsIn).toEqual({ lists: true, views: true, crops: true, notErrs: true });
        expect(out.qualityDismissed).toEqual([{ kind: 'possibleDuplicate', persons: [p.Svatobor.id, p['Hostivít'].id].sort(), at: '2026-11-28T08:00:00.000Z' }]);
        // Crops: by the original's hash, by the couple, by the working copy's hash.
        const orig = Object.values(out.media ?? {}).find(a => a.original?.sha256 === SHA)!;
        expect(p.Svatobor.photoSource).toEqual({ attachmentId: orig.id, region: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, quarterTurns: 1, angle: -2.5 });
        expect(p.Dobromila.photoSource).toEqual({ partnershipId: p.Dobromila.partnerships[0], region: { x: 0.5, y: 0, w: 0.5, h: 1 }, mirror: true });
        const plain = Object.values(out.media ?? {}).find(a => a.places.some(pl => 'personId' in pl && pl.personId === p['Hostivít'].id))!;
        expect(p['Hostivít'].photoSource).toEqual({ attachmentId: plain.id, region: { x: 0, y: 0, w: 1, h: 1 } });
        // Stored, the transient marks go.
        expect(migrateData(structuredClone(out)).appRecordsIn).toBeUndefined();
    });

    it('a person the file does not have: dropped from a list of people, a rule keeps its place as missing', () => {
        const refs = { person: (x: string) => x === '@I1@' ? 'p1' : undefined, family: () => undefined };
        expect(decodeRefs({ personIds: ['@I1@', '@I9@'], rule: { personId: '@I9@' }, rodIds: ['@I9@', '@I1@'], note: '@@x' }, refs))
            .toEqual({ personIds: ['p1'], rule: { personId: MISSING_PERSON_ID }, rodIds: [MISSING_PERSON_ID, 'p1'], note: '@x' });
        const outRefs = { person: (id: string) => id === 'p1' ? '@I1@' : undefined, family: () => undefined, isTreeId: (id: string) => id === 'p1' || id === 'p2' };
        expect(encodeRefs({ a: ['p1', 'p2', '@x', 'plain'] }, outRefs)).toEqual({ a: ['@I1@', null, '@@x', 'plain'] });
    });

    it('an unreadable item is left out, the others come', () => {
        const ged = exportToGedcom(family(), 'P', full).content.replace('1 _DATA {"id":"pl-rod"', '1 _DATA {broken');
        const out = read(ged);
        expect(out.personLists?.map(l => l.id)).toEqual(['pl-auto']);
    });

    it('a crop whose source is not in the file: the portrait stays, without the crop', () => {
        const ged = exportToGedcom(family(), 'P', full).content.replace(`3 _STROM_SHA ${SHA}`, `3 _STROM_SHA ${'b'.repeat(64)}`);
        const p = byName(read(ged));
        expect(p.Svatobor.photo).toBeDefined();
        expect(p.Svatobor.photoSource).toBeUndefined();
    });
});

describe('_DATA cut into CONC lines and joined back (fuzz)', () => {
    // Characters that a careless cut tears apart: a surrogate pair, a flag, a ZWJ family, a combining accent, CJK, '@'.
    const PIECES = ['👨‍👩‍👧', '🇨🇿', 'é', '漢字', '@', '@@', ' ', '"', '\\', 'ř', 'a', '𝔸', '👍🏽'];

    /** A list's JSON with `name` such that every piece falls on each byte offset around the 200-byte cut. */
    it('every cut joins back to the very same text', () => {
        let seed = 7;
        const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
        for (let pad = 150; pad < 260; pad++) {
            for (const piece of PIECES) {
                const tail = Array.from({ length: 40 }, () => PIECES[rnd(PIECES.length)]).join('');
                const text = JSON.stringify({ id: 'pl-x', name: 'x'.repeat(pad) + piece + tail });
                const lines: string[] = [];
                pushRawValue(lines, 1, '_DATA', text);
                const rec = openAppItem('list');
                for (const line of lines) {
                    const [level, tag] = line.split(' ');
                    readAppItemLine(rec, Number(level), tag, line.slice(level.length + tag.length + 2), rawLineValue(line));
                }
                expect(rec.data).toBe(text);
                // No line tears a character apart (each is valid on its own).
                for (const line of lines) expect(line).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
            }
        }
    });

    it('through the whole file: a list name with emoji, combining marks and CJK at the cut comes back whole', () => {
        for (let pad = 160; pad < 200; pad += 3) {
            const name = 'P'.repeat(pad) + '👨‍👩‍👧é漢字 @Rod  🇨🇿' + 'ž'.repeat(50);
            const src = family({ personLists: [list('pl-long', name, '2026-12-01T10:00:00.000Z')] });
            const ged = exportToGedcom(src, 'P', full).content;
            expect(ged).toMatch(/\n2 CONC /);
            expect(read(ged).personLists?.[0].name).toBe(name);
        }
    });
});

describe('merging a research version item by item', () => {
    const at = (h: number): string => `2026-12-0${h}T10:00:00.000Z`;

    it('the newer item wins; a tie keeps the tree’s own; an item the version lacks stays', () => {
        const local = [list('a', 'A here', at(2)), list('b', 'B here', at(5)), list('c', 'C here', at(1))];
        const incoming = [list('a', 'A there', at(3)), list('b', 'B there', at(4)), list('d', 'D there', at(1))];
        const m = mergeAppItems(incoming, [], local, []);
        expect(m.items.map(l => l.name)).toEqual(['A there', 'B here', 'C here', 'D there']);
        expect(m.deleted).toEqual([]);
        const tie = mergeAppItems([list('a', 'A there', at(2))], [], [list('a', 'A here', at(2))], []);
        expect(tie.items.map(l => l.name)).toEqual(['A here']);
    });

    it('a deletion not yet sent survives the research’s older version and is remembered until given back', () => {
        const localDel: DeletedItemMark[] = [{ id: 'a', at: at(5) }];
        const stale = mergeAppItems([list('a', 'A there', at(3))], [], [], localDel);
        expect(stale.items).toEqual([]);
        expect(stale.deleted).toEqual(localDel);
        // The research gives the deletion back: no item, nothing more to remember.
        const confirmed = mergeAppItems([], [{ id: 'a', at: at(5) }], [], localDel);
        expect(confirmed).toEqual({ items: [], deleted: [] });
        // A list made there after the deletion comes back.
        const revived = mergeAppItems([list('a', 'A again', at(6))], [], [], localDel);
        expect(revived.items.map(l => l.name)).toEqual(['A again']);
        expect(revived.deleted).toEqual([]);
    });

    it('the research’s deletion takes away an older list here, not a newer one', () => {
        expect(mergeAppItems([], [{ id: 'a', at: at(4) }], [list('a', 'A', at(3))], []).items).toEqual([]);
        expect(mergeAppItems([], [{ id: 'a', at: at(4) }], [list('a', 'A', at(5))], []).items.map(l => l.id)).toEqual(['a']);
    });

    it('a version without the mark (an older research) deletes nothing and keeps the tree’s lists and views', () => {
        const previous = family();
        const older: StromData = { ...family(), personLists: undefined, personListsDeleted: undefined, personListsDropped: undefined, tableViews: undefined, tableViewsDeleted: undefined };
        const lists = mergeListsIn(older, previous);
        expect(lists.personLists).toEqual(previous.personLists);
        expect(lists.personListsDeleted).toEqual(previous.personListsDeleted);
        expect(lists.personListsDropped).toEqual(['added30']);
        expect(mergeViewsIn(older, previous)).toEqual({ tableViews: previous.tableViews, tableViewsDeleted: previous.tableViewsDeleted });
        // Through the very functions a research load runs: an older tree.ged read back.
        const ged = exportToGedcom(family({ personLists: [], tableViews: [], personListsDeleted: [], tableViewsDeleted: [] }), 'P', { appRecords: false }).content;
        const loaded = read(ged);
        expect(loaded.appRecordsIn).toBeUndefined();
        const kept = keepPersonListData(keepTableViews({ ...loaded, persons: previous.persons }, previous), previous, at(9));
        expect(kept.personLists).toEqual(previous.personLists);
        expect(kept.tableViews).toEqual(previous.tableViews);
        expect(kept.personListsDeleted).toEqual(previous.personListsDeleted);
    });

    it('a version with the mark: an item the research dropped stays, its deletion takes the item, the marks go', () => {
        const previous = family();
        const next: StromData = {
            ...family(),
            personLists: [list('pl-rod', 'Rod (výzkum)', '2026-12-04T10:00:00.000Z')],
            personListsDeleted: [{ id: 'pl-auto', at: '2026-12-05T10:00:00.000Z' }, { id: 'pl-old', at: '2026-11-30T08:00:00.000Z' }],
            personListsDropped: undefined,
            tableViews: [], tableViewsDeleted: [],
            appRecordsIn: { lists: true, views: true },
        };
        const kept = keepPersonListData(keepTableViews(next, previous), previous, '2026-12-09T10:00:00.000Z');
        expect(kept.personLists?.map(l => l.name)).toEqual(['Rod (výzkum)']);
        // pl-old given back by the research: forgotten here.
        expect(kept.personListsDeleted).toBeUndefined();
        expect(kept.personListsDropped).toEqual(['added30']);
        // Missing is no deletion: the view stays, and so does the deletion the research did not give back.
        expect(kept.tableViews).toEqual(previous.tableViews);
        expect(kept.tableViewsDeleted).toEqual(previous.tableViewsDeleted);
        expect(kept.appRecordsIn).toBeUndefined();
    });

    it('a crop: kept from the tree when the version says nothing of crops, taken as the version says with the mark', () => {
        const previous = family();
        const next: StromData = structuredClone(previous);
        for (const p of Object.values(next.persons)) delete p.photoSource;
        expect(carryOverMedia(next, previous).data.persons[SVATOBOR].photoSource).toEqual(previous.persons[SVATOBOR].photoSource);
        // With the mark, the version's word: Hostivít's crop still there, Svatobor's taken away.
        next.persons[HOSTIVIT].photoSource = structuredClone(previous.persons[HOSTIVIT].photoSource);
        const said = carryOverMedia({ ...next, appRecordsIn: { crops: true } }, previous).data;
        expect(said.persons[SVATOBOR].photoSource).toBeUndefined();
        expect(said.persons[HOSTIVIT].photoSource).toEqual(previous.persons[HOSTIVIT].photoSource);
    });

    it('a crop: a version with the mark and not one crop is a research that keeps none (D1: the mark only after a send with crops), the last one taken away stays away', () => {
        const previous = family();
        const next: StromData = structuredClone(previous);
        for (const p of Object.values(next.persons)) delete p.photoSource;
        const out = carryOverMedia({ ...next, appRecordsIn: { crops: true } }, previous).data;
        expect(out.persons[SVATOBOR].photoSource).toBeUndefined();
        expect(out.persons[DOBROMILA].photoSource).toBeUndefined();
    });
});

describe('a research version alike but for its lists (spec 190 §4: the agent\'s list comes with it)', () => {
    const at = (h: number): string => `2026-12-0${h}T10:00:00.000Z`;
    const base = (o: Partial<StromData> = {}): StromData => ({ ...family(), personLists: [list('a', 'A', at(2))], tableViews: [view('v', 'V', at(2))], ...o });
    /** The version as a load takes it: its saved views (keepTreeOwn) and lists (carryOverMedia) merged into the tree's. */
    const merged = (next: StromData, previous: StromData): StromData => carryOverMedia(keepTableViews(next, previous), previous).data;

    it('a new list, a newer one or its deletion is a version to load, not only its head', () => {
        const previous = base();
        const agent = list('pl-agent', 'Soldiers', at(3), { request: { text: 'Soldiers of the war', at: at(3) } });
        const changed = (o: Partial<StromData>) => appItemsChanged(merged(base(o), previous), previous);
        expect(changed({ personLists: [list('a', 'A', at(2)), agent], appRecordsIn: { lists: true } })).toBe(true);
        expect(changed({ personLists: [list('a', 'A', at(3), { proposed: [{ person: SVATOBOR, at: at(3) }] })], appRecordsIn: { lists: true } })).toBe(true);
        expect(changed({ personLists: [], personListsDeleted: [{ id: 'a', at: at(4) }], appRecordsIn: { lists: true } })).toBe(true);
        expect(changed({ tableViews: [view('v', 'V there', at(3))], appRecordsIn: { views: true } })).toBe(true);
    });

    it('the same items, older ones or a version without the mark: nothing of its own (the head alone is taken)', () => {
        const previous = base();
        const changed = (o: Partial<StromData>) => appItemsChanged(merged(base(o), previous), previous);
        expect(changed({ appRecordsIn: { lists: true, views: true } })).toBe(false);
        expect(changed({ personLists: [list('a', 'A there', at(1))], appRecordsIn: { lists: true } })).toBe(false);
        expect(changed({ personLists: undefined, tableViews: undefined })).toBe(false);
    });
});

describe('deletions remembered here', () => {
    it('one mark per id, the newest last, kept by migrateData', () => {
        const marks = withDeletedMark(withDeletedMark([{ id: 'a', at: '2026-12-01T00:00:00.000Z' }], 'b', '2026-12-02T00:00:00.000Z'), 'a', '2026-12-03T00:00:00.000Z');
        expect(marks).toEqual([{ id: 'b', at: '2026-12-02T00:00:00.000Z' }, { id: 'a', at: '2026-12-03T00:00:00.000Z' }]);
        expect(sanitizeDeletedMarks([...marks, { id: '', at: 'x' }, null, { id: 'c', at: 'not a time' }])).toEqual(marks);
        const loaded = migrateData({ persons: {}, partnerships: {}, personListsDeleted: marks, tableViewsDeleted: marks, appRecordsIn: { lists: true } });
        expect(loaded.personListsDeleted).toEqual(marks);
        expect(loaded.tableViewsDeleted).toEqual(marks);
        expect(loaded.appRecordsIn).toBeUndefined();
    });

    it('deleting a list or a saved view leaves its mark with the time', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-07T09:30:00.000Z'));
        const TREE = 'lists-tree' as TreeId;
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        vi.spyOn(DataManager, 'isTreeLocked').mockReturnValue(false);
        const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
        dm.data = family();
        dm.currentTreeId = TREE;
        dm.viewMode = false;
        dm.pendingBefore = null;
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree(TREE);
        expect(DataManager.deletePersonList('pl-rod')).toBe(true);
        expect(DataManager.deleteTableView('tv-1')).toBe(true);
        const data = DataManager.getData();
        expect(data.personListsDeleted).toContainEqual({ id: 'pl-rod', at: '2026-12-07T09:30:00.000Z' });
        expect(data.tableViewsDeleted).toContainEqual({ id: 'tv-1', at: '2026-12-07T09:30:00.000Z' });
    });
});

describe('1215: a crop whose original the tree does not hold as a picture', () => {
    const DATA_SHA = 'c'.repeat(64);
    /** A research's file (media=app): portraits cut from an original it names only, from a working copy it did not give and from a couple's photo it did not give. */
    const RESEARCH_GED = [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8', '1 _STROM_CROPS Y',
        '0 @I1@ INDI', '1 NAME Svatobor /Prouzal/', '1 SEX M', '1 FAMS @F1@',
        '1 OBJE', '2 FORM png', '2 _STROM_KIND photo', `2 FILE ${FACE}`,
        '2 _STROM_CROP 0.1000,0.2000,0.5000,0.4000', `3 _STROM_SHA ${SHA}`, '3 _TURN 1', '3 _ANGLE -2.5',
        '1 OBJE', '2 FILE IMG_0001.jpg', `2 _STROM_SHA ${SHA}`,
        '0 @I2@ INDI', '1 NAME Dobromila /Prouzal/', '1 SEX F', '1 FAMS @F1@',
        '1 OBJE', '2 FORM png', '2 _STROM_KIND photo', `2 FILE ${FACE}`,
        '2 _STROM_CROP 0.5000,0.0000,0.5000,1.0000', '3 _FAM @F1@', '3 _MIRROR Y',
        '0 @I3@ INDI', '1 NAME Hostivít /Prouzal/', '1 SEX M', '1 FAMC @F1@',
        '1 OBJE', '2 FORM png', '2 _STROM_KIND photo', `2 FILE ${FACE}`,
        '2 _STROM_CROP 0.0000,0.0000,1.0000,1.0000', `3 _STROM_DATA ${DATA_SHA}`,
        '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@', '1 CHIL @I3@',
        '0 TRLR',
    ].join('\n');
    /** Each person's crop lines (a `_STROM_CROP` and the lines under it), by name. */
    const cropLines = (ged: string): Record<string, string[]> => {
        const out: Record<string, string[]> = {};
        let name = '';
        let inCrop = false;
        for (const line of ged.split(/\r?\n/)) {
            if (/^0 /.test(line)) { name = ''; inCrop = false; continue; }
            const n = /^1 NAME (\S+)/.exec(line);
            if (n && !name) name = n[1];
            if (/^2 _STROM_CROP /.test(line)) inCrop = true;
            else if (!/^3 /.test(line)) inCrop = false;
            if (inCrop) (out[name] ??= []).push(line);
        }
        return out;
    };

    it('read: the portrait keeps the crop as the file gave it, without a source to edit it from', () => {
        const p = byName(read(RESEARCH_GED));
        expect(p.Svatobor.photo).toBe(FACE);
        expect(p.Svatobor.photoSource).toBeUndefined();
        expect(p.Svatobor.photoCropHeld).toEqual({ sha: SHA, region: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, quarterTurns: 1, angle: -2.5 });
        expect(p.Dobromila.photoSource).toBeUndefined();
        expect(p.Dobromila.photoCropHeld).toEqual({ partnershipId: p.Dobromila.partnerships[0], region: { x: 0.5, y: 0, w: 0.5, h: 1 }, mirror: true });
        expect(p['Hostivít'].photoCropHeld).toEqual({ dataSha: DATA_SHA, region: { x: 0, y: 0, w: 1, h: 1 } });
        // The original named only is the person's file, held as an original only.
        expect(Object.values(read(RESEARCH_GED).media ?? {}).some(a => a.originalOnly && a.original?.sha256 === SHA)).toBe(true);
    });

    it('sent back with nothing changed: the same crop lines under the same portraits, stored and loaded on the way', () => {
        const stored = migrateData(JSON.parse(JSON.stringify(read(RESEARCH_GED))));
        expect(byName(stored).Svatobor.photoCropHeld).toBeDefined();
        const sent = exportToGedcom(stored, 'P', full).content;
        expect(sent).toMatch(/\n1 _STROM_CROPS Y\n/);
        expect(cropLines(sent)).toEqual(cropLines(RESEARCH_GED));
        expect(Object.keys(cropLines(sent))).toEqual(['Svatobor', 'Dobromila', 'Hostivít']);
        // …and again, a second load and send.
        expect(cropLines(exportToGedcom(read(sent), 'P', full).content)).toEqual(cropLines(RESEARCH_GED));
        // A file for other programs carries no crop.
        expect(exportToGedcom(stored, 'P').content).not.toMatch(/_STROM_CROP/);
    });

    it('the send to the research (its bridge says app.media and app.records): the same crop lines, the mark with them', () => {
        const stored = migrateData(JSON.parse(JSON.stringify(read(RESEARCH_GED))));
        const sent = researchGedcom(stored, 'P', { id: 'r-1215' }, 'line', false, false, undefined, researchMediaOut({ features: ['app.media', 'app.records'] }));
        expect(sent).toMatch(/\n1 _STROM_CROPS Y\n/);
        expect(cropLines(sent)).toEqual(cropLines(RESEARCH_GED));
    });

    it('the research\'s next version over the held crops: they stay (carryOverMedia), and go to the send', () => {
        const previous = migrateData(JSON.parse(JSON.stringify(read(RESEARCH_GED))));
        const next = read(RESEARCH_GED);
        const { data } = carryOverMedia(next, previous);
        expect(cropLines(exportToGedcom(data, 'P', full).content)).toEqual(cropLines(RESEARCH_GED));
    });

    it('the working copy arrives: the crop is the portrait\'s source again, held no more', () => {
        const ged = RESEARCH_GED.replace('1 OBJE\n2 FILE IMG_0001.jpg', `1 OBJE\n2 FORM png\n2 FILE ${PNG}`);
        const p = byName(read(ged));
        expect(p.Svatobor.photoSource?.attachmentId).toBeDefined();
        expect(p.Svatobor.photoCropHeld).toBeUndefined();
    });

    it('first load over the bridge with the portraits still on their way (stand-ins): the held crops wait aside, come back with the portraits and go to the send unchanged', () => {
        const bytes = Buffer.from(FACE.slice(FACE.indexOf(',') + 1), 'base64');
        const faceSha = createHash('sha256').update(bytes).digest('hex');
        const ref = ['2 FILE strom-image:' + faceSha, '3 _MIME image/png', '3 _WIDTH 2', '3 _HEIGHT 2', `3 _BYTES ${bytes.length}`];
        const slim = RESEARCH_GED.split('\n').flatMap(l => l === `2 FILE ${FACE}` ? ref : [l]).join('\n');
        const refs = new Map(findImageRefs(slim).map(r => [r.sha, r]));
        const parsed = convertToStrom(parseGedcom(slim), { images: new Map(), pendingImages: refs }).data;
        expect(Object.values(parsed.persons).filter(p => p.photoCropHeld).length).toBe(3);
        // A new tree: no older portrait to keep meanwhile, so each portrait waits.
        const { data, pending } = takePendingImages(parsed, null, refs);
        expect(pending.filter(e => e.key.startsWith('person:')).length).toBe(3);
        const stored = migrateData(JSON.parse(JSON.stringify(data)));
        const held = (d: StromData): number => Object.values(d.persons).filter(p => p.photoCropHeld).length;
        expect(held(stored)).toBe(0);
        // Noted for the next session too (the index), not only this one.
        const notes = Object.fromEntries(pending.map(e => [e.key, noteOf(e, true)]));
        const later = migrateData(JSON.parse(JSON.stringify(data)));
        expect(applyImageFills(stored, pending.map(entry => ({ entry, url: FACE })))).toHaveLength(pending.length);
        const again = pendingFromNotes(later, JSON.parse(JSON.stringify(notes)));
        expect(applyImageFills(later, again.map(entry => ({ entry, url: FACE })))).toHaveLength(3);
        for (const d of [stored, later]) {
            expect(held(d)).toBe(3);
            const loaded = migrateData(JSON.parse(JSON.stringify(d)));
            expect(held(loaded)).toBe(3);
            expect(cropLines(exportToGedcom(loaded, 'P', full).content)).toEqual(cropLines(RESEARCH_GED));
            const sent = researchGedcom(loaded, 'P', { id: 'r-1215' }, 'line', false, false, undefined, researchMediaOut({ features: ['app.media', 'app.records'] }));
            expect(cropLines(sent)).toEqual(cropLines(RESEARCH_GED));
        }
    });

    it('a new portrait or a crop made here drops the held crop; a malformed one goes on load', () => {
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        vi.spyOn(DataManager, 'isTreeLocked').mockReturnValue(false);
        const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
        dm.data = migrateData(JSON.parse(JSON.stringify(read(RESEARCH_GED))));
        dm.currentTreeId = 'held-crop-tree' as TreeId;
        dm.viewMode = false;
        dm.pendingBefore = null;
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree('held-crop-tree' as TreeId);
        const p = byName(DataManager.getData());
        DataManager.updatePerson(p.Svatobor.id, { photo: PNG2 });
        DataManager.updatePerson(p['Hostivít'].id, { photoSource: undefined });
        const after = byName(DataManager.getData());
        expect(after.Svatobor.photoCropHeld).toBeUndefined();
        expect(after['Hostivít'].photoCropHeld).toBeUndefined();
        expect(after.Dobromila.photoCropHeld).toBeDefined();
        const sent = cropLines(exportToGedcom(DataManager.getData(), 'P', full).content);
        expect(Object.keys(sent)).toEqual(['Dobromila']);

        const bad = read(RESEARCH_GED);
        const q = byName(bad);
        (q.Svatobor.photoCropHeld as unknown as Record<string, unknown>).dataSha = DATA_SHA;
        (q['Hostivít'].photoCropHeld as unknown as Record<string, unknown>).region = { x: 0, y: 0, w: 'x', h: 1 };
        delete bad.persons[q.Dobromila.id].photo;
        const loaded = byName(migrateData(bad));
        expect([loaded.Svatobor.photoCropHeld, loaded['Hostivít'].photoCropHeld, loaded.Dobromila.photoCropHeld]).toEqual([undefined, undefined, undefined]);
    });
});
