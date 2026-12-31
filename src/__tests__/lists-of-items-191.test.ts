/**
 * Spec 191 K5.2–K5.4: lists of houses and of files among the tree's lists (data version 34) — kept whole by the data,
 * the GEDCOM and the merge with the research, unseen by whatever works with lists of people, left out of what goes to
 * others, narrowed with a part of the tree, and right after a house or a file changed. Every name is invented; the files
 * research-1.46.0.*.ged were made by strom-research 1.46.0.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const stores = new Map<string, Map<string, unknown>>();
function st(name: string): Map<string, unknown> {
    let m = stores.get(name);
    if (!m) { m = new Map(); stores.set(name, m); }
    return m;
}
vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get<T>(store: string, key: string): Promise<T | null> {
            const v = st(store).get(key);
            return v === undefined ? null : structuredClone(v) as T;
        },
        set(store: string, key: string, value: unknown): Promise<void> { st(store).set(key, structuredClone(value)); return Promise.resolve(); },
        setTogether(writes: { store: string; key: string; value: unknown }[]): Promise<void> {
            for (const w of writes) st(w.store).set(w.key, structuredClone(w.value));
            return Promise.resolve();
        },
        async delete(store: string, key: string): Promise<void> { st(store).delete(key); },
        async heldKeys(store: string, ids: string[]): Promise<Set<string>> {
            const all = new Set<string>(await (this as unknown as { keys(s: string): Promise<string[]> }).keys(store));
            return new Set(ids.filter(id => all.has(id)));
        },
        async keys(store: string): Promise<string[]> { return [...st(store).keys()]; },
        async getAll<T>(store: string): Promise<T[]> { return [...st(store).values()] as T[]; },
        async flush(): Promise<void> {},
    },
}));

import { DataManager, migrateData } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { SettingsManager } from '../settings.js';
import { convertToStrom, parseGedcom } from '../ged-parser.js';
import { AppExporter } from '../export.js';
import { exportToGedcom } from '../ged-exporter.js';
import { mergeListsIn } from '../ged-lists.js';
import { allListsOf, personListsOf } from '../person-lists-data.js';
import { listKindOf } from '../list-kinds.js';
import {
    itemListAlert, itemListBytes, itemListOver, MAX_LIST_BYTES, MAX_LIST_ITEMS, refreshedFiles, refreshedHouses, shownFiles, shownHouses,
} from '../item-lists.js';
import { houseAlertIndex } from '../person-list-alerts.js';
import { protectForOutput, type OutputKind } from '../output-privacy.js';
import { applyLivingPrivacy, stripNotes } from '../privacy.js';
import { buildChangePacket } from '../share-diff.js';
import { extractSubtree } from '../subtree.js';
import { noteFilesChanged, toldDifferences } from '../files-told.js';
import { collectHouses, houseIdsOf } from '../houses.js';
import { listSnapshots, getSnapshotJson } from '../snapshots.js';
import { STROM_DATA_VERSION } from '../version.js';
import type { ItemList } from '../list-kinds.js';
import type { PersonId, PersonList, StromData, TreeId, TreeMetadata } from '../types.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'lists-191');
const T1 = 't1' as TreeId, T2 = 't2' as TreeId;
const AT = '2026-12-20T10:00:00.000Z', LATER = '2026-12-21T10:00:00.000Z';
const SHA = (c: string): string => c.repeat(64);
const EMOJI = '👨‍👩‍👧‍👦🏡', COMBINING = 'e\u0301', CJK = '漢字';

const person = (id: string, first: string, place?: string, extra: object = {}): object => ({
    id, firstName: first, lastName: 'Ostrovid', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
    ...(place ? { birthPlace: place.split(' ')[0], birthAddress: place.split(' ')[1] } : {}), birthDate: '1880', deathDate: '1950', ...extra,
});

/** Three houses (Kopřivná 4, Kopřivná 9, Bělokamen 3), a living person, two files; one list of each kind. */
function tree(): StromData {
    return {
        version: 34,
        persons: {
            p1: person('p1', 'Hostivít', 'Kopřivná 4'), p2: person('p2', 'Radegund', 'Kopřivná 9'), p3: person('p3', 'Vratislav', 'Bělokamen 3'),
            p4: { ...person('p4', 'Živomír', 'Kopřivná 4'), birthDate: '2015', deathDate: undefined },
        },
        partnerships: {},
        media: {
            'att-1': { id: 'att-1', name: 'Svatba', dataUrl: 'data:image/png;base64,AAAA', places: [{ personId: 'p1' }], original: { sha256: SHA('a'), size: 3, type: 'image/png', name: 'a.png' } },
            'att-2': { id: 'att-2', name: 'Statek', dataUrl: 'data:image/png;base64,AAAB', places: [{ personId: 'p3' }], original: { sha256: SHA('b'), size: 3, type: 'image/png', name: 'b.png' } },
        },
        personLists: [
            { id: 'pl-lide', name: 'Lidé', dynamic: false, sort: 'manual', updated: AT, personIds: ['p1', 'p4'] },
            {
                id: 'pl-domy', name: 'K návštěvě', dynamic: false, sort: 'manual', updated: AT, personIds: [], kind: 'houses',
                alert: { on: true, symbol: { t: 'emoji', v: '🏠' }, where: { card: true, table: true }, gift: false, note: 'Objet v létě' },
                houses: [{ house: 'belokamen|3', name: 'Bělokamen 3', note: 'klíče u souseda' }, { house: 'koprivna|4', name: 'Kopřivná 4', id: 'A0007' }, { house: 'zanikla|1', name: 'Zaniklá 1' }],
            },
            {
                id: 'pl-svatby', name: 'Svatby', dynamic: false, sort: 'date', updated: AT, personIds: [], kind: 'media',
                media: [{ sha: SHA('b'), att: 'att-2', file: 'I0002', name: 'Statek', note: 'pro babičku' }, { sha: SHA('a'), att: 'att-1', name: 'Svatba' }],
            },
        ],
    } as unknown as StromData;
}
const listOf = (d: Pick<StromData, 'personLists'>, id: string): PersonList => d.personLists!.find(l => l.id === id)!;
const itemsOf = (d: Pick<StromData, 'personLists'>): PersonList[] => (d.personLists ?? []).filter(l => l.kind);
/** The same but the files' attachments: a file read gives them new ids, the items follow (lists-files-follow-1225). */
const saidOf = (d: Pick<StromData, 'personLists'>): unknown[] => itemsOf(d).map(l => (l.media ? { ...l, media: l.media.map(({ att: _att, ...i }) => i) } : l));
const read = (ged: string): StromData => convertToStrom(parseGedcom(ged)).data;
const noKind = ({ kind: _k, houses: _h, media: _m, ...rest }: PersonList): PersonList => rest;
const meta = (id: TreeId, name: string): TreeMetadata => ({ id, name, createdAt: '2026-01-01', lastModifiedAt: '2026-01-01', personCount: 0, partnershipCount: 0, sizeBytes: 0 });

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T12:00:00Z') });
    stores.clear();
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    vi.stubGlobal('window', new EventTarget());
    Object.assign(TreeManager as unknown as Record<string, unknown>, {
        index: { version: 1, activeTreeId: T1, trees: [meta(T1, 'Other'), meta(T2, 'Lists')] },
        initialized: true, saveQueues: new Map(), unreadableTrees: new Set(), preMigrationStates: new Map(),
    });
    st('trees').set(T1, { version: STROM_DATA_VERSION, persons: {}, partnerships: {} });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function open(data: StromData = tree()): Promise<void> {
    st('trees').set(T2, structuredClone(data));
    expect(await DataManager.switchTree(T2)).toBe(true);
}

describe('data version 34', () => {
    it('reads every field as it came, twice in a row too', () => {
        const raw = tree();
        Object.assign(listOf(raw, 'pl-domy'), { future: { a: 1 } });
        Object.assign(listOf(raw, 'pl-domy').houses![0]!, { colour: 'red' });
        const once = migrateData(structuredClone(raw));
        expect(once.personLists).toEqual(raw.personLists);
        expect(migrateData(structuredClone(once))).toEqual(once);
    });

    it('a tree of v33 turns into v34 with nothing else changed; its state is backed up once', async () => {
        const v33 = { ...migrateData({ ...tree(), personLists: [listOf(tree(), 'pl-lide')] }), version: 33 };
        await open(v33);
        expect({ ...DataManager.getData(), version: 33 }).toEqual(v33);
        expect(DataManager.getData().personLists![0]).not.toHaveProperty('kind');
        DataManager.createPerson({ firstName: 'Radegunda', lastName: 'Ostrovid', gender: 'female' });
        await TreeManager.flush();
        expect((st('trees').get(T2) as StromData).version).toBe(STROM_DATA_VERSION);
        const backups = (await listSnapshots(T2)).filter(m => m.reason === 'pre-migration');
        expect(backups).toHaveLength(1);
        expect(JSON.parse((await getSnapshotJson(backups[0]!.id))!)).toEqual(v33);
    });

    it('an item without a key and a repeated one go; a list of a kind not known here stays as it came', () => {
        const raw = tree();
        listOf(raw, 'pl-domy').houses!.push({ house: 'belokamen|3', name: 'again' }, { name: 'none' } as never, 'x' as never);
        const strange = { id: 'pl-x', name: 'Cesty', kind: 'trips', updated: AT, stops: [1, 2], dynamic: false, sort: 'manual', personIds: [] };
        raw.personLists!.push(strange as never);
        const d = migrateData(raw);
        expect(listOf(d, 'pl-domy').houses).toEqual(listOf(tree(), 'pl-domy').houses);
        expect(listOf(d, 'pl-x')).toEqual(strange);
        expect(listKindOf(listOf(d, 'pl-x'))).toBe('other');
    });

    it('an empty list of houses stays', () => {
        const raw = tree();
        listOf(raw, 'pl-domy').houses = [];
        expect(listOf(migrateData(raw), 'pl-domy').houses).toEqual([]);
    });
});

describe('the screens of today work with lists of people only', () => {
    it('they do not see the other kinds, names stay unique among all', async () => {
        await open();
        expect(DataManager.getPersonLists().map(l => l.id)).toEqual(['added30', 'pl-lide']);
        expect(DataManager.getPersonList('pl-domy')).toBeUndefined();
        expect(DataManager.renamePersonList('pl-domy', 'Jinak')).toBe(false);
        expect(DataManager.deletePersonList('pl-svatby')).toBe(false);
        expect(DataManager.isPersonListNameTaken('svatby')).toBe(true);
        expect(DataManager.createPersonList({ name: 'Svatby', dynamic: false, personIds: ['p1' as PersonId] })?.name).toBe('Svatby (2)');
        expect(itemsOf(DataManager.getData())).toEqual(itemsOf(tree()));
    });

    it('a person deleted leaves them alone; only lists of people are counted', async () => {
        const raw = tree();
        listOf(raw, 'pl-domy').personIds = ['p1' as PersonId];
        await open(raw);
        DataManager.deletePerson('p1' as PersonId);
        expect(listOf(DataManager.getData(), 'pl-lide').personIds).toEqual(['p4']);
        expect(listOf(DataManager.getData(), 'pl-domy').houses).toEqual(listOf(tree(), 'pl-domy').houses);
    });
});

describe('GEDCOM and the research', () => {
    const own = (): StromData => migrateData(tree());
    const back = (d: StromData): StromData => read(exportToGedcom(d, 'Ostrovid', { appRecords: true }).content);

    it('the file carries them whole and they come back the same', () => {
        expect(saidOf(back(own()))).toEqual(saidOf(tree()));
    });

    it('any text comes back whole, wherever its record is cut (emoji, combining characters, CJK, @)', () => {
        for (let pad = 0; pad < 260; pad += 7) {
            const d = own();
            const note = 'x'.repeat(pad) + `${EMOJI}${COMBINING}${CJK} @I1@ `.repeat(12) + '\n@konec';
            const domy = listOf(d, 'pl-domy');
            domy.name = '@' + COMBINING + CJK;
            domy.houses = [{ house: 'лхота|7', name: EMOJI + CJK, note }];
            listOf(d, 'pl-svatby').media![0]!.note = note;
            expect(saidOf(back(d))).toEqual(saidOf(d));
        }
    });

    it('what 1.46.0 wrote is read, and nothing of the lists of people beside them is lost', () => {
        const d = read(readFileSync(join(DIR, 'research-1.46.0.kinds.ged'), 'utf8'));
        expect(itemsOf(d).map(l => [l.id, l.kind, (l.houses ?? l.media)!.length])).toEqual([['pl-domy', 'houses', 4], ['pl-svatby', 'media', 23]]);
        expect(listOf(d, 'pl-domy').houses![2]).toMatchObject({ house: 'лхота|7', name: 'Лхота 7' });
        expect(itemListAlert(listOf(d, 'pl-domy') as ItemList)?.symbol).toEqual({ t: 'emoji', v: '🏠' });
        expect(personListsOf(d).map(l => l.id)).toEqual(['pl-rucni', 'pl-auto', 'pl-pravidlo', 'added30', 'pl-ukol', 'pl-prazdny', 'pl-phpphfnv']);
        expect(itemsOf(back(d))).toEqual(itemsOf(d));
    });

    it('a file of the research without them (1.46.0 does not send them back) takes none away', () => {
        const mine = own();
        const next = read(readFileSync(join(DIR, 'research-1.46.0.back.ged'), 'utf8'));
        expect(itemsOf(next)).toEqual([]);
        expect(itemsOf(mergeListsIn(next, mine))).toEqual(itemsOf(mine));
    });

    describe('one side lost the kind (an app that drops what it does not know)', () => {
        const merge = (incoming: PersonList, local: PersonList): PersonList => {
            const next = { ...back(own()), personLists: [incoming] } as StromData;
            return listOf(mergeListsIn(next, { ...own(), personLists: [local] } as StromData), local.id);
        };
        const whole = (): PersonList => structuredClone(listOf(tree(), 'pl-domy'));

        it('at the same time: the research\'s, when it has the kind and this one does not', () => {
            expect(merge(whole(), noKind(whole()))).toEqual(whole());
        });
        it('at the same time: this one, when only it has the kind', () => {
            expect(merge(noKind(whole()), whole())).toEqual(whole());
        });
        it('the research\'s newer without it: its name, the items from here, a little newer so that they return', () => {
            const got = merge({ ...noKind(whole()), name: 'Nově', updated: LATER }, whole());
            expect(got).toEqual({ ...whole(), name: 'Nově', updated: '2026-12-21T10:00:00.001Z' });
        });
        it('this one newer without it: its name and time, the items from the research', () => {
            expect(merge(whole(), { ...noKind(whole()), name: 'Nově', updated: LATER })).toEqual({ ...whole(), name: 'Nově', updated: LATER });
        });
        it('a newer list emptied with its kind is emptied', () => {
            expect(merge({ ...whole(), houses: [], updated: LATER }, whole()).houses).toEqual([]);
        });
        it('lists of people merge as before', () => {
            const l = listOf(tree(), 'pl-lide');
            expect(merge({ ...l, name: 'Nově', updated: LATER }, l)).toEqual({ ...l, name: 'Nově', updated: LATER });
            expect(merge({ ...l, name: 'Jinak' }, l)).toEqual(l);
        });
    });

    it('an unchanged tree with them has nothing to tell; the merge of its own file neither', () => {
        const mine = own();
        const kinds = { put: ['list'], off: ['list'] } as const;
        const told = noteFilesChanged(undefined, mine, { ...mine, personLists: undefined });
        expect(Object.keys(told ?? {})).toHaveLength(3);
        const again = { ...mine, ...mergeListsIn({ ...back(mine), persons: mine.persons, partnerships: mine.partnerships }, mine) };
        expect(itemsOf(again)).toEqual(itemsOf(mine));
        expect(toldDifferences(told, migrateData(JSON.parse(JSON.stringify(mine))), kinds)).toEqual([]);
    });
});

describe('outputs', () => {
    const words = ['K návštěvě', 'klíče u souseda', 'Objet v létě', 'zanikla', 'Svatby', 'pro babičku', SHA('b'), 'I0002'];

    it('the backup carries them whole, and so does the whole file of the tree', () => {
        const d = migrateData(tree());
        const was = structuredClone(d);
        for (const kind of ['html', 'gedcom'] as const) expect(protectForOutput(d, 'full', kind).personLists).toEqual(d.personLists);
        expect(d).toEqual(was);
    });

    it('no output without the living, no gift and no share has anything of them; the lists of people stay', () => {
        const d = migrateData(tree());
        const was = structuredClone(d);
        const cases: [OutputKind, 'full' | 'initials' | 'omit'][] = [
            ['html', 'omit'], ['html', 'initials'], ['gedcom', 'omit'], ['gedcom', 'initials'],
            ['gift', 'full'], ['gift', 'omit'], ['share', 'full'], ['share', 'omit'], ['sharePacket', 'full'],
        ];
        for (const [kind, mode] of cases) {
            const out = protectForOutput(d, mode as never, kind);
            const text = JSON.stringify({ ...out, media: undefined });
            for (const w of words) expect(text, `${kind} ${mode}: ${w}`).not.toContain(w);
            expect(out.personLists?.map(l => l.id), `${kind} ${mode}`).toEqual(['pl-lide']);
        }
        expect(d).toEqual(was);
    });

    it('the saved file (a tree, all trees, a view) has nothing of them; the JSON backup has them whole', async () => {
        await open();
        const files: string[] = [], downloads: Blob[] = [];
        const exporter = AppExporter as unknown as { isBuiltVersion(): boolean; getExportHtml(): string; downloadHtml(html: string | Blob, name: string): void };
        const written: (string | Blob)[] = [];
        vi.spyOn(exporter, 'isBuiltVersion').mockReturnValue(true);
        vi.spyOn(exporter, 'getExportHtml').mockReturnValue('<html><head></head><body></body></html>');
        vi.spyOn(exporter, 'downloadHtml').mockImplementation((html: string | Blob) => { written.push(html); });
        vi.stubGlobal('document', { createElement: () => ({ click() {}, href: '', download: '' }) });
        vi.spyOn(URL, 'createObjectURL').mockImplementation((b: Blob | MediaSource) => { downloads.push(b as Blob); return 'blob:x'; });
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        await AppExporter.exportApp(T2);
        await AppExporter.exportAllAsApp();
        await AppExporter.exportFocusAsApp(structuredClone(DataManager.getData()), 'view.html');
        for (const w of written) files.push(typeof w === 'string' ? w : await w.text());
        expect(files).toHaveLength(3);
        for (const html of files) {
            expect(html).toContain('pl-lide');
            for (const w of ['pl-domy', 'pl-svatby', 'K návštěvě', 'klíče u souseda', 'pro babičku', 'zanikla']) expect(html).not.toContain(w);
        }
        await DataManager.exportJSON();
        await DataManager.exportTreeJSON(T2);
        for (const b of downloads) expect((JSON.parse(await b.text()) as StromData).personLists).toEqual(tree().personLists);
        expect(downloads).toHaveLength(2);
        expect(DataManager.getData().personLists).toEqual(tree().personLists);
    });

    it('changes sent with a share say nothing of them', () => {
        const base = migrateData(tree()), current = migrateData(tree());
        listOf(current, 'pl-domy').houses!.push({ house: 'koprivna|9', name: 'Kopřivná 9' });
        listOf(current, 'pl-svatby').name = 'Svatby a křtiny';
        expect(JSON.stringify(buildChangePacket(base, current, { baseExportId: 'x' } as never) ?? {})).not.toMatch(/pl-domy|pl-svatby|křtiny/);
    });

    it('an output without notes has none of the items', () => {
        const out = stripNotes(migrateData(tree()));
        expect(JSON.stringify(itemsOf(out))).not.toMatch(/souseda|babičku/);
        expect(listOf(out, 'pl-domy').houses).toHaveLength(3);
    });

    it('a part of the tree has only its own houses and files; a list with none left does not go along', () => {
        const d = migrateData(tree());
        const part = extractSubtree(d, new Set(['p1' as PersonId]));
        expect(listOf(part, 'pl-domy').houses).toEqual([{ house: 'koprivna|4', name: 'Kopřivná 4', id: 'A0007' }]);
        expect(listOf(part, 'pl-svatby').media!.map(m => m.att)).toEqual(['att-1']);
        expect(itemsOf(extractSubtree(d, new Set(['p2' as PersonId])))).toEqual([]);
        expect(d.personLists).toEqual(tree().personLists);
    });
});

describe('houses and files of a list', () => {
    it('a house gone stays under its last name, houses joined are one row with both notes', () => {
        const d = migrateData(tree());
        const l = listOf(d, 'pl-domy') as ItemList;
        l.houses!.push({ house: 'koprivna|9', name: 'Kopřivná 9', note: 'studna' });
        l.houses![1]!.note = 'půda';
        d.houses = { 'koprivna|4': { merged: ['koprivna|9'] } } as never;
        expect(collectHouses(d)).toHaveLength(2);
        const rows = shownHouses(d, l);
        expect(rows.map(r => [r.house?.id, r.note, r.keys])).toEqual([
            ['belokamen|3', 'klíče u souseda', ['belokamen|3']],
            ['koprivna|4', 'půda · studna', ['koprivna|4', 'koprivna|9']],
            [undefined, undefined, ['zanikla|1']],
        ]);
        expect(rows[2]!.name).toBe('Zaniklá 1');
    });

    it('highlighted houses: only lists of houses whose highlight is on, by name, houses joined under the one that stands for them', () => {
        const d = migrateData(tree());
        const l = listOf(d, 'pl-domy') as ItemList;
        l.houses!.push({ house: 'koprivna|9', name: 'Kopřivná 9', note: 'studna' });
        d.houses = { 'koprivna|4': { merged: ['koprivna|9'] } } as never;
        d.personLists!.push(
            { ...structuredClone(l), id: 'pl-archiv', name: 'Archiv', alert: { ...l.alert!, symbol: null, note: undefined }, houses: [{ house: 'koprivna|9', name: 'Kopřivná 9' }] } as PersonList,
            { ...structuredClone(l), id: 'pl-ticho', name: 'Bez symbolu', alert: { ...l.alert!, on: false } } as PersonList,
        );
        const marks = houseAlertIndex(d);
        expect([...marks.keys()].sort()).toEqual(['belokamen|3', 'koprivna|4']);
        expect(marks.get('koprivna|4')!.map(m => [m.listId, m.note, m.personNote])).toEqual([['pl-archiv', undefined, undefined], ['pl-domy', 'Objet v létě', 'studna']]);
        expect(marks.get('belokamen|3')![0]).toMatchObject({ name: 'K návštěvě', symbol: { t: 'emoji', v: '🏠' }, personNote: 'klíče u souseda' });
        expect(houseAlertIndex({ ...d, personLists: [listOf(d, 'pl-lide')] }).size).toBe(0);
    });

    it('a key changed by the research is found by its other keys, else by the record, and kept from then on', () => {
        const d = migrateData(tree());
        const items = [{ house: 'kop|4', name: 'Kopřivná 4' }, { house: 'jinde|1', name: 'Kopřivná 9', id: 'A0009' }, { house: 'nic|1', name: 'Nic 1' }];
        const rows = [{ id: 'A0007', key: 'koprivna|4', keys: ['kop|4'] }, { id: 'A0009', key: 'koprivna|9' }];
        expect(shownHouses(d, { ...(listOf(d, 'pl-domy') as ItemList), houses: items }, rows).map(r => r.house?.id)).toEqual(['koprivna|4', 'koprivna|9', undefined]);
        const next = refreshedHouses(d, items, rows);
        expect(next).toEqual([{ house: 'koprivna|4', name: 'Kopřivná 4', id: 'A0007' }, { house: 'koprivna|9', name: 'Kopřivná 9', id: 'A0009' }, items[2]]);
        expect(refreshedHouses(d, next, rows)).toBe(next);
        // Two houses name the old key and neither has a record: nothing is guessed.
        const vague = [{ key: 'koprivna|4', keys: ['kop|4'] }, { key: 'koprivna|9', keys: ['kop|4'] }];
        expect(refreshedHouses(d, items, vague)).toBe(items);
    });

    it('a file is found by its hash, its attachment, its number; hidden and deleted ones are not shown and stay in the list', () => {
        const l = {
            ...(listOf(tree(), 'pl-svatby') as ItemList), sort: 'manual' as const,
            media: [{ sha: SHA('1'), name: 'A' }, { sha: SHA('9'), att: 'att-2' }, { file: 'I0003' }, { sha: SHA('4') }, { sha: SHA('5'), name: 'gone' }],
        };
        const files = [{ sha: SHA('1'), name: 'Alfa', date: '1900' }, { att: 'att-2', name: 'Beta' }, { file: 'I0003', name: 'Aby', date: '1890' }, { sha: SHA('4'), hidden: true }];
        const names = (sort: string): string[] => shownFiles({ ...l, sort: sort as never }, files).map(f => f.name);
        expect(names('manual')).toEqual(['Alfa', 'Beta', 'Aby']);
        expect(names('date')).toEqual(['Aby', 'Alfa', 'Beta']);
        expect(names('name')).toEqual(['Aby', 'Alfa', 'Beta']);
        expect(l.media).toHaveLength(5);
    });

    it('the original\'s hash takes the place of the working copy\'s', () => {
        const items = [{ sha: SHA('c'), file: 'I0005', name: 'Foto', note: 'n' }];
        expect(refreshedFiles(items, [{ sha: SHA('d'), work: SHA('c'), file: 'I0005' }])).toEqual([{ sha: SHA('d'), file: 'I0005', name: 'Foto', note: 'n' }]);
        expect(refreshedFiles(items, [{ sha: SHA('d'), file: 'I0005' }])[0]!.sha).toBe(SHA('d'));
        expect(refreshedFiles(items, [{ sha: SHA('c'), file: 'I0005' }])).toBe(items);
    });
});

describe('changes of a list (DataManager)', () => {
    const domy = (): ItemList => DataManager.getItemList('pl-domy')!;

    it('each is one undo step and gets a new time; nothing changed is none', async () => {
        await open();
        const was = structuredClone(DataManager.getData().personLists);
        const steps: (() => unknown)[] = [
            () => DataManager.addToItemList('pl-domy', [{ house: 'koprivna|9', name: 'Kopřivná 9' }]),
            () => DataManager.removeFromItemList('pl-domy', ['koprivna|4']),
            () => DataManager.orderItemList('pl-domy', ['zanikla|1', 'koprivna|4', 'belokamen|3']),
            () => DataManager.setItemListNote('pl-domy', ['koprivna|4'], ' most '),
            () => DataManager.renameItemList('pl-domy', 'Výlet'),
            () => DataManager.sortItemList('pl-domy', 'name'),
            () => DataManager.setItemListAlert('pl-domy', null),
            () => DataManager.duplicateItemList('pl-domy'),
            () => DataManager.deleteItemList('pl-domy'),
            () => DataManager.changeItemListAlert('pl-domy', { on: true, preset: 'house', symbol: { t: 'emoji', v: '🏠' }, note: 'N' }, { name: 'Jiný' }),
            () => DataManager.createItemList({ kind: 'media', name: 'Svatby' }),
        ];
        for (const step of steps) {
            step();
            expect(DataManager.getData().personLists).not.toEqual(was);
            DataManager.undo();
            expect(DataManager.getData().personLists).toEqual(was);
        }
        const updated = domy().updated;
        for (const same of [() => DataManager.renameItemList('pl-domy', 'K návštěvě'), () => DataManager.sortItemList('pl-domy', 'date'),
            () => DataManager.addToItemList('pl-domy', [{ house: 'koprivna|4', name: 'x' }]), () => DataManager.removeFromItemList('pl-domy', ['x|1'])]) same();
        expect(domy().updated).toBe(updated);
    });

    it('the highlight: a taken name refuses it, a part of it goes on its own', () => {
        const name = DataManager.getItemLists('media')[0]!.name;
        expect(DataManager.changeItemListAlert('pl-domy', { on: true }, { name }).ok).toBe(false);
        DataManager.changeItemListAlert('pl-domy', { on: true, preset: 'house', symbol: { t: 'emoji', v: '🏠' }, note: 'N' });
        expect(domy().alert).toMatchObject({ on: true, preset: 'house', note: 'N' });
        DataManager.changeItemListAlert('pl-domy', { note: undefined });
        expect(domy().alert).toMatchObject({ on: true, preset: 'house' });
        expect(domy().alert).not.toHaveProperty('note');
        const media = DataManager.getItemLists('media')[0]!;
        expect(media.alert).toBeUndefined();
        DataManager.changeItemListAlert(media.id, { on: true });
        // Never for recipients by itself (spec 203).
        expect(DataManager.getItemList(media.id)!.alert).toMatchObject({ on: true, symbol: null, gift: false });
        DataManager.changeItemListAlert(media.id, { gift: true });
        expect(DataManager.getItemList(media.id)!.alert).toMatchObject({ on: true, gift: true });
    });

    it('the order dragged leaves an item not shown in its place, and is the manual one from then on', async () => {
        await open();
        const [b, a] = DataManager.getItemList('pl-svatby')!.media!;
        const r = DataManager.orderItemList('pl-svatby', [`sha:${SHA('a')}`, `sha:${SHA('b')}`]);
        expect(r.ok && [r.list.media, r.list.sort]).toEqual([[a, b], 'manual']);
        DataManager.orderItemList('pl-domy', ['zanikla|1', 'belokamen|3']);
        expect(domy().houses!.map(h => h.house)).toEqual(['zanikla|1', 'koprivna|4', 'belokamen|3']);
    });

    it('the same item is not added twice, a name of any other list is refused or numbered', async () => {
        await open();
        const r = DataManager.addToItemList('pl-svatby', [{ sha: SHA('A') }, { att: 'att-2' }, { sha: SHA('c'), name: 'Nová' }, { sha: SHA('c') }]);
        expect([r.ok, r.added, r.already]).toEqual([true, 1, 3]);
        expect(DataManager.renameItemList('pl-domy', 'LIDÉ')).toEqual({ ok: false, why: 'name' });
        const made = DataManager.createItemList({ kind: 'houses', name: 'Lidé', items: [{ house: 'koprivna|4', name: 'Kopřivná 4' }] });
        expect(made.ok && [made.list.name, made.list.kind, made.list.personIds, made.list.dynamic]).toEqual(['Lidé (2)', 'houses', [], false]);
        expect(new Set(allListsOf(DataManager.getData()).map(l => l.id)).size).toBe(allListsOf(DataManager.getData()).length);
    });

    it('over the limits nothing is stored', async () => {
        await open();
        const was = structuredClone(domy());
        const many = Array.from({ length: MAX_LIST_ITEMS }, (_, i) => ({ house: `ves|${i}`, name: `Ves ${i}` }));
        expect(DataManager.addToItemList('pl-domy', many)).toMatchObject({ ok: false, why: 'count', added: 0 });
        const long = Array.from({ length: 900 }, (_, i) => ({ house: `ves|${i}`, name: `Ves ${i}`, note: CJK.repeat(150) }));
        expect(DataManager.addToItemList('pl-domy', long)).toMatchObject({ ok: false, why: 'size' });
        expect(domy()).toEqual(was);
        // The limit counts bytes as the file has them: @ at the start of a text is doubled there.
        const l = { ...was, houses: [{ house: 'a|1', name: '@' }] };
        expect(itemListBytes(l) - itemListBytes({ ...l, houses: [{ house: 'a|1', name: '' }] })).toBe(2);
        const room = MAX_LIST_BYTES - itemListBytes({ ...l, future: '' } as ItemList);
        expect(itemListOver({ ...l, future: 'x'.repeat(room) } as ItemList)).toBeNull();
        expect(itemListOver({ ...l, future: 'x'.repeat(room + 1) } as ItemList)).toBe('size');
    });

    it('a corrected number or place takes the house in the list along, in the same undo step', async () => {
        const raw = tree();
        Object.assign(raw.persons['p4' as PersonId]!, { birthPlace: 'Bělokamen', birthAddress: '3' });
        await open(raw);
        DataManager.updatePerson('p1' as PersonId, { birthAddress: '14' });
        expect(houseIdsOf(DataManager.getData()).has('koprivna|14')).toBe(true);
        expect(domy().houses![1]).toMatchObject({ house: 'koprivna|14', id: 'A0007' });
        expect(domy().updated).toBe('2026-12-24T12:00:00.000Z');
        DataManager.undo();
        expect(domy()).toEqual(listOf(tree(), 'pl-domy'));
        // Two people of one house, one moved elsewhere: the house is still there.
        DataManager.updatePerson('p3' as PersonId, { birthPlace: 'Kopřivná', birthAddress: '9' });
        expect(domy()).toEqual(listOf(tree(), 'pl-domy'));
        // The rest scattered: nothing is guessed, the house stays under its last name.
        DataManager.updatePerson('p4' as PersonId, { birthPlace: '', birthAddress: '' });
        expect(domy().houses![0]!.house).toBe('belokamen|3');
    });

    it('what the research says of the houses is kept without a new time or an undo step', async () => {
        const raw = tree();
        listOf(raw, 'pl-domy').houses![1] = { house: 'kop|4', name: 'Kopřivná 4' };
        await open(raw);
        const rows = [{ id: 'A0007', key: 'koprivna|4', keys: ['kop|4'] }];
        const undo = DataManager.lastUndoDescription();
        expect(DataManager.refreshItemLists({ houses: rows })).toBe(true);
        expect(domy()).toEqual(listOf(tree(), 'pl-domy'));
        expect(DataManager.refreshItemLists({ houses: rows })).toBe(false);
        expect(DataManager.lastUndoDescription()).toBe(undo);
    });

    it('a deleted list is remembered as deleted, its houses and files stay in the tree', async () => {
        await open();
        expect(DataManager.deleteItemList('pl-svatby')).toBe(true);
        expect(DataManager.getData().personListsDeleted?.map(m => m.id)).toEqual(['pl-svatby']);
        expect(Object.keys(DataManager.getData().media ?? {})).toHaveLength(2);
    });
});
