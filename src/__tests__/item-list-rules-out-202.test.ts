/**
 * Spec 202: automatic lists of houses and the lists of people that lead to them — what goes out (K3.3: fixed with the
 * people of now, no rule, no name of a list that stays home), what comes back with a share, what the research is told,
 * the backup, a part of the tree, and the changes that must not lose a rule or cut a list. Every name is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
import { AppExporter } from '../export.js';
import { convertToStrom, parseGedcom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { noteFilesChanged, toldDifferences } from '../files-told.js';
import { mergeListsIn } from '../ged-lists.js';
import { planGiftAlerts } from '../gift-alerts.js';
import { evalItemNode, itemCustomLabel, liveItemList, setHouseFactsSource } from '../item-list-rules.js';
import { MAX_LIST_ITEMS } from '../item-lists.js';
import type { ItemList } from '../list-kinds.js';
import { protectForOutput, type OutputKind } from '../output-privacy.js';
import type { PrivacyMode } from '../privacy.js';
import { customMissing } from '../person-list-rules.js';
import { lineageIndexOf, listPersonIds } from '../person-lists.js';
import { applyPacketOntoData, buildProtectedChangePacket, isEmptyPacket } from '../share-diff.js';
import { strings, setLanguage } from '../strings.js';
import { extractSubtree } from '../subtree.js';
import { sayItemListRefused } from '../ui/item-list-add.js';
import { STROM_DATA_VERSION } from '../version.js';
import type { CustomRule, PersonId, PersonList, RuleCond, RuleGroup, StromData, TreeId, TreeMetadata } from '../types.js';
import { person, village } from './helpers/house-village-fixture.js';

const AT = '2026-06-01T10:00:00.000Z';
const YEAR = 2026;
const T = 't-202' as TreeId;
/** The names and words of what stays home. */
const HOME = ['Vyhlídnuté', 'Dřívější jméno', 'hText', 'livedInHouseList', 'pl-domy', 'pl-soubory', 'klíče u souseda', 'Skeny z půdy'];

const cond = (c: string, p: object, not = false): RuleCond => ({ t: 'cond', c, p, ...(not ? { not: true } : {}) } as unknown as RuleCond);
const all = (...items: RuleCond[]): RuleGroup => ({ t: 'group', op: 'all', items });
const auto = (root: RuleGroup, on = true): CustomRule & { auto: boolean } => ({ v: 1, root, auto: on });
const people = (id: string, name: string, more: object): PersonList => ({ id, name, dynamic: false, sort: 'old', updated: AT, personIds: [], ...more } as unknown as PersonList);
const inList = (listId = 'pl-domy', listName = 'Vyhlídnuté'): RuleCond => cond('livedInHouseList', { listId, listName });
/** The people of Bělokamen's houses, the living Ctirad among them. */
const LIVED = ['ctirad', 'hostivit', 'kunhuta', 'lubor', 'radegunda', 'svatobor'];

/** The village with a living man in Bělokamen no. 16 and lists of every kind. */
function tree(): StromData {
    const d = village();
    d.persons['ctirad' as PersonId] = person('ctirad', 'Ctirad', 'Prouzal', 'male', { birthDate: '1999', birthPlace: 'Bělokamen', birthAddress: 'čp. 16' });
    d.houses = { 'belokamen|16': { location: { lat: 50.1234, lng: 14.2, how: 'manual' }, hideLocation: true } } as never;
    d.personLists = [
        people('pl-rucni', 'Ručně', { sort: 'manual', personIds: ['radegunda', 'ctirad'] }),
        people('pl-muzi', 'Muži', { custom: auto(all(cond('gender', { gender: 'male' }), cond('born', { from: 1800 }))) }),
        people('pl-lide', 'Žil(a) v domě ze seznamu Vyhlídnuté', { custom: auto(all(inList())), alert: { on: true, symbol: null, where: { card: true, table: false }, gift: true } }),
        people('pl-pres', 'Přes jiný seznam', { custom: auto(all(cond('list', { listId: 'pl-lide', listName: 'Žil(a) v domě ze seznamu Dřívější jméno' }))) }),
        people('pl-pevny', 'Zmrazený', { personIds: ['lubor'], custom: auto(all(inList()), false) }),
        people('pl-novejsi', 'Z novější aplikace', { personIds: ['svatobor'], customUnknown: { v: 9, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'future', p: { listId: 'pl-soubory', listName: 'Skeny z půdy' } }] } } }),
        { id: 'pl-domy', kind: 'houses', name: 'Vyhlídnuté', dynamic: false, sort: 'place', updated: AT, personIds: [], houses: [], custom: auto(all(cond('hText', { query: 'belokamen' }))) },
        { id: 'pl-dum', kind: 'houses', name: 'Ruční domy', dynamic: false, sort: 'manual', updated: AT, personIds: [], houses: [{ house: 'belokamen|9', name: 'Bělokamen 9', note: 'klíče u souseda' }] },
        { id: 'pl-soubory', kind: 'media', name: 'Skeny z půdy', dynamic: false, sort: 'date', updated: AT, personIds: [], media: [] },
    ] as unknown as PersonList[];
    return { ...d, version: STROM_DATA_VERSION };
}
const listOf = (d: Pick<StromData, 'personLists'>, id: string): PersonList => d.personLists!.find(l => l.id === id)!;
const sorted = (l: PersonList): string[] => [...(l.personIds ?? [])].sort();
const LEADING = ['pl-lide', 'pl-pres', 'pl-pevny', 'pl-novejsi'];
const copy = <V>(v: V): V => JSON.parse(JSON.stringify(v)) as V;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T12:00:00Z') });
    setLanguage('cs');
    stores.clear();
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    vi.stubGlobal('window', new EventTarget());
    const meta: TreeMetadata = { id: T, name: 'Bělokamen', createdAt: '2026-01-01', lastModifiedAt: '2026-01-01', personCount: 0, partnershipCount: 0, sizeBytes: 0 };
    Object.assign(TreeManager as unknown as Record<string, unknown>, {
        index: { version: 1, activeTreeId: null, trees: [meta] },
        initialized: true, saveQueues: new Map(), unreadableTrees: new Set(), preMigrationStates: new Map(),
    });
});
afterEach(() => { setHouseFactsSource(null); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function open(data: StromData = tree()): Promise<void> {
    st('trees').set(T, structuredClone(data));
    expect(await DataManager.switchTree(T)).toBe(true);
}

describe('outputs without the lists of houses and files (K3.3)', () => {
    const OUT: [OutputKind, PrivacyMode][] = [
        ['share', 'full'], ['share', 'initials'], ['share', 'omit'], ['sharePacket', 'full'], ['gift', 'full'],
        ['html', 'initials'], ['html', 'omit'], ['gedcom', 'initials'], ['personPage', 'full'], ['table', 'full'],
    ];

    for (const [kind, mode] of OUT) {
        it(`${kind} ${mode}: a list that leads to one is fixed with its people now, nothing names the list left home`, () => {
            const d = tree(), was = copy(d);
            const out = protectForOutput(d, mode, kind, { year: YEAR });
            const text = JSON.stringify(out.personLists);
            for (const w of HOME) expect(text, w).not.toContain(w);
            for (const id of LEADING) {
                const l = listOf(out, id);
                expect([l.dynamic, 'custom' in l, 'customUnknown' in l, 'rule' in l], id).toEqual([false, false, false, false]);
            }
            const lived = mode === 'omit' ? LIVED.filter(id => id !== 'ctirad') : LIVED;
            expect(sorted(listOf(out, 'pl-lide'))).toEqual(lived);
            expect(sorted(listOf(out, 'pl-pres'))).toEqual(lived);
            expect(listOf(out, 'pl-pevny').personIds).toEqual(['lubor']);
            expect(listOf(out, 'pl-novejsi').personIds).toEqual(['svatobor']);
            expect(listOf(out, 'pl-lide').name).toBe('Žil(a) v domě');
            // The other lists of people go as they always did.
            expect(listOf(out, 'pl-muzi').custom).toEqual(listOf(was, 'pl-muzi').custom);
            // The recipient's app reads it back whole and the same.
            const read = migrateData(copy(out));
            expect(sorted(listOf(read, 'pl-lide'))).toEqual(lived);
            expect(copy(d)).toEqual(was);
        });
    }

    it('the people are those of now, not the ones stored with the list nor of an index made before', () => {
        const d = tree();
        listOf(d, 'pl-lide').personIds = ['dobromil' as PersonId];
        lineageIndexOf(d);
        Object.assign(d.persons['vratislav' as PersonId], { birthPlace: 'Bělokamen', birthAddress: 'čp. 9' });
        expect(sorted(listOf(protectForOutput(d, 'full', 'share'), 'pl-lide'))).toEqual([...LIVED, 'vratislav']);
    });

    it('a rule to a list deleted meanwhile goes out the same way, in a tree without any list of houses too', () => {
        const d = tree();
        d.personLists = [listOf(d, 'pl-muzi'), listOf(d, 'pl-lide')];
        const out = protectForOutput(d, 'full', 'share');
        expect(listOf(out, 'pl-lide')).toMatchObject({ dynamic: false, personIds: [], name: 'Žil(a) v domě' });
        expect(JSON.stringify(out.personLists)).not.toMatch(/Vyhlídnuté|livedInHouseList/);
        expect(listOf(out, 'pl-muzi').custom).toBeDefined();
    });

    it('a list named after a list of houses renamed since does not tell its old name; two such names stay apart', () => {
        const d = tree();
        listOf(d, 'pl-domy').name = 'Mlýny';
        (listOf(d, 'pl-lide').custom!.root.items[0] as unknown as { p: { listName: string } }).p.listName = 'Mlýny';
        listOf(d, 'pl-pevny').name = 'žil(a) v domě ze seznamu Mlýny a narozen(a) 1800';
        const out = protectForOutput(d, 'full', 'share');
        expect(listOf(out, 'pl-lide').name).toBe('Žil(a) v domě');
        expect(listOf(out, 'pl-pevny').name).toBe('žil(a) v domě a narozen(a) 1800');
        listOf(d, 'pl-pevny').name = 'Žil(a) v domě ze seznamu Mlýny';
        expect(listOf(protectForOutput(d, 'full', 'share'), 'pl-pevny').name).toBe('Žil(a) v domě (2)');
    });

    it('the living and a hidden house do not come out through a list', () => {
        const d = tree();
        const text = JSON.stringify(protectForOutput(d, 'omit', 'share', { year: YEAR }));
        expect(text).not.toMatch(/ctirad|Ctirad|50\.1234/);
        const named = JSON.stringify(protectForOutput(d, 'initials', 'share', { year: YEAR }));
        expect(named).not.toMatch(/Ctirad|50\.1234/);
    });

    it('the research\'s point of a house whose location is hidden by hand is told by no list, known or stored', () => {
        const near = { placeKey: 'zalesi', placeName: 'Zálesí', km: 10 };
        for (const c of [cond('hHas', { what: 'location', have: true }), cond('hNear', near)]) {
            const d = tree();
            d.places = { belokamen: { name: 'Bělokamen', lat: 50, lon: 14 }, mlynkovice: { name: 'Mlýnkovice', lat: 50.5, lon: 14 }, zalesi: { name: 'Zálesí', lat: 50.2, lon: 14 } } as never;
            const list = listOf(d, 'pl-domy');
            list.custom = auto(all(c));
            // The content stored when the research's point was known.
            list.houses = [{ house: 'belokamen|16', name: 'Bělokamen 16' }] as never;
            const known = { key: 'k', located: new Set(['belokamen|16']), points: new Map([['belokamen|16', { lat: 50.2, lon: 14 }]]) } as never;
            const lived = (hidden: boolean, facts: (() => never) | null): string[] => {
                setHouseFactsSource(facts);
                d.houses = { 'belokamen|16': { merged: ['belokamen|9'], ...(hidden ? { hideLocation: true } : {}) } } as never;
                return sorted(listOf(protectForOutput(copy(d), 'full', 'share'), 'pl-lide'));
            };
            for (const facts of [() => known, () => null as never]) {
                expect(lived(true, facts), c.c).toEqual([]);
                expect(lived(false, facts), c.c).toEqual(LIVED);
            }
        }
    });

    it('the gift has the list with its people and without the name of the list of houses', () => {
        const d = tree();
        const [plan] = planGiftAlerts(d, d, new Set(['ctirad' as PersonId]));
        expect(plan!.list).toMatchObject({ name: 'Žil(a) v domě', dynamic: false });
        expect(sorted(plan!.list!)).toEqual(LIVED.filter(id => id !== 'ctirad'));
        for (const w of HOME) expect(JSON.stringify(plan!.list)).not.toContain(w);
    });

    it('the saved file fixes them; the backup (JSON, GEDCOM) keeps every rule and list', async () => {
        await open();
        const written: (string | Blob)[] = [], downloads: Blob[] = [];
        const exporter = AppExporter as unknown as { isBuiltVersion(): boolean; getExportHtml(): string; downloadHtml(html: string | Blob, name: string): void };
        vi.spyOn(exporter, 'isBuiltVersion').mockReturnValue(true);
        vi.spyOn(exporter, 'getExportHtml').mockReturnValue('<html><head></head><body></body></html>');
        vi.spyOn(exporter, 'downloadHtml').mockImplementation((html: string | Blob) => { written.push(html); });
        vi.stubGlobal('document', { createElement: () => ({ click() {}, href: '', download: '' }) });
        vi.spyOn(URL, 'createObjectURL').mockImplementation((b: Blob | MediaSource) => { downloads.push(b as Blob); return 'blob:x'; });
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        await AppExporter.exportApp(T);
        await AppExporter.exportAllAsApp();
        await AppExporter.exportFocusAsApp(structuredClone(DataManager.getData()), 'view.html');
        expect(written).toHaveLength(3);
        for (const w of written) {
            const html = typeof w === 'string' ? w : await w.text();
            expect(html).toContain('pl-lide');
            for (const word of HOME) expect(html, word).not.toContain(word);
        }
        await DataManager.exportJSON();
        const json = JSON.parse(await downloads[0]!.text()) as StromData;
        const ged = convertToStrom(parseGedcom(exportToGedcom(DataManager.getData(), 'Bělokamen', { appRecords: true }).content)).data;
        for (const back of [json, ged]) {
            expect(back.personLists!.map(l => l.id)).toEqual(tree().personLists!.map(l => l.id));
            for (const id of ['pl-lide', 'pl-pevny', 'pl-domy']) expect(listOf(back, id).custom, id).toEqual(listOf(tree(), id).custom);
            expect(listOf(back, 'pl-novejsi').customUnknown).toEqual(listOf(tree(), 'pl-novejsi').customUnknown);
        }
    });
});

describe('a share and what comes back', () => {
    const shared = (d: StromData, mode: PrivacyMode = 'full'): StromData => migrateData(copy(protectForOutput(d, mode, 'share', { year: YEAR })));

    for (const mode of ['full', 'initials', 'omit'] as PrivacyMode[]) {
        it(`${mode}: lists of every kind give nothing to send, from either side`, () => {
            const d = migrateData(tree());
            const file = shared(d, mode);
            expect(isEmptyPacket(buildProtectedChangePacket(file, copy(file), mode, { baseExportId: 'x' }, YEAR))).toBe(true);
            // The owner's: a list of houses renamed and one added say nothing either.
            const now = copy(d);
            listOf(now, 'pl-dum').name = 'Jinak';
            now.personLists!.push({ ...copy(listOf(d, 'pl-dum')), id: 'pl-dalsi', name: 'Další domy' });
            expect(buildProtectedChangePacket(file, now, mode, { baseExportId: 'x' }, YEAR, { addedWhole: false }).personLists).toBeUndefined();
        });
    }

    it('what the recipient does with the fixed list never replaces the owner\'s rule', () => {
        const d = migrateData(tree());
        const file = shared(d);
        const theirs = copy(file);
        const l = listOf(theirs, 'pl-lide');
        Object.assign(l, {
            name: 'Lidé z kopce', personIds: ['radegunda'], sort: 'manual', checklist: true, done: ['radegunda'],
            custom: auto(all(cond('gender', { gender: 'female' }))), updated: '2026-06-10T10:00:00.000Z',
        });
        listOf(theirs, 'pl-pres').personIds = ['radegunda' as PersonId];
        listOf(theirs, 'pl-pevny').personIds = ['lubor', 'radegunda'] as PersonId[];
        const packet = buildProtectedChangePacket(file, theirs, 'full', { baseExportId: 'x' }, YEAR);
        for (const base of [file, undefined]) {
            const out = applyPacketOntoData(d, copy(packet), base as StromData);
            const { name, updated: _at, ...rest } = listOf(out, 'pl-lide');
            const { name: _was, updated: _then, ...mine } = listOf(d, 'pl-lide');
            expect(name).toBe('Lidé z kopce');
            expect(rest).toEqual(mine);
            expect(listOf(out, 'pl-pres')).toEqual(listOf(d, 'pl-pres'));
            expect(listOf(out, 'pl-pevny')).toMatchObject({ custom: listOf(d, 'pl-pevny').custom, personIds: ['lubor', 'radegunda'] });
            expect(listOf(out, 'pl-domy')).toEqual(listOf(d, 'pl-domy'));
        }
    });

    it('a rule the recipient made over a list of houses of its own comes as a fixed list', () => {
        const file = shared(tree());
        const theirs = copy(file);
        theirs.personLists!.push(
            { ...copy(listOf(tree(), 'pl-domy')), id: 'pl-jejich', name: 'Jejich domy' },
            people('pl-novy', 'Nový', { custom: auto(all(inList('pl-jejich', 'Jejich domy'))) }));
        const packet = buildProtectedChangePacket(file, theirs, 'full', { baseExportId: 'x' }, YEAR);
        expect(packet.personLists!.added.map(l => [l.id, sorted(l), l.custom])).toEqual([['pl-novy', LIVED, undefined]]);
        expect(JSON.stringify(packet)).not.toMatch(/Jejich domy|pl-jejich/);
    });

    it('the research is told nothing when only the content of an automatic list of houses moved', () => {
        const d = migrateData(tree());
        const told = noteFilesChanged(undefined, d, { ...d, personLists: undefined });
        const kinds = { put: ['list'], off: ['list'] } as const;
        const now = copy(d);
        listOf(now, 'pl-domy').houses = listOf(now, 'pl-domy').houses!.slice(1);
        listOf(now, 'pl-lide').personIds = [];
        expect(toldDifferences(noteFilesChanged(told, d, now) ?? told, now, kinds)).toEqual([]);
        listOf(now, 'pl-domy').name = 'Jinak';
        expect(toldDifferences(told, now, kinds)).toHaveLength(1);
    });
});

describe('a list renamed and then deleted (its last name in the rules leading to it)', () => {
    const NEW = ['Nový název A', 'Nový název B', 'Nový název C'];
    const [HOUSES, PEOPLE, FILES] = ['pl-domy', 'pl-lide', 'pl-soubory'];
    const kinds = { put: ['list'], off: ['list'] } as const;

    function referring(): StromData {
        const d = tree();
        const item = (id: string, kind: 'houses' | 'media', ...conds: RuleCond[]): PersonList =>
            ({ id, kind, name: id, dynamic: false, sort: kind === 'houses' ? 'place' : 'date', updated: AT, personIds: [], [kind]: [], custom: auto(all(...conds)) } as unknown as PersonList);
        const of = (listId: string, by = false): object => ({ ...(by ? { by: 'list' } : {}), listId, listName: 'Dřívější jméno' });
        d.personLists!.push(
            item('pl-a', 'houses', cond('hList', of(HOUSES)), cond('hPeople', of(PEOPLE, true))),
            item('pl-b', 'media', cond('mHouse', of(HOUSES, true)), cond('mPeople', of(PEOPLE, true)), cond('mList', of(FILES), true)),
        );
        return migrateData(d);
    }
    const names = (d: StromData): string => JSON.stringify(d.personLists!.map(l => l.custom ?? null));
    function renameAndDelete(): void {
        [HOUSES, PEOPLE, FILES].forEach((id, i) => expect(DataManager.renamePersonList(id, NEW[i]) || DataManager.renameItemList(id, NEW[i]).ok).toBe(true));
        expect(DataManager.deleteItemList(HOUSES)).toBe(true);
        expect(DataManager.deletePersonList(PEOPLE)).toBe(true);
        expect(DataManager.deleteItemList(FILES)).toBe(true);
    }

    it('every kind is said as missing by its last name; the leading lists keep their time, a rule not read stays', async () => {
        await open(referring());
        const unread = copy(listOf(DataManager.getData(), 'pl-novejsi'));
        renameAndDelete();
        const d = DataManager.getData();
        const missing = (id: string): string[] => customMissing(lineageIndexOf(d), listOf(d, id).custom!).map(m => m.name);
        expect(missing('pl-a')).toEqual([NEW[0], NEW[1]]);
        expect(missing('pl-b')).toEqual(NEW);
        expect(missing('pl-pevny')).toEqual([NEW[0]]);
        expect(missing('pl-pres')).toEqual([NEW[1]]);
        expect(names(d)).not.toContain('Dřívější jméno');
        for (const id of ['pl-a', 'pl-b', 'pl-pevny', 'pl-pres']) expect(listOf(d, id).updated).toBe(AT);
        expect(listOf(d, 'pl-novejsi')).toEqual(unread);
    });

    it('one step back brings the list and the names in the rules', async () => {
        await open(referring());
        const before = copy(DataManager.getData().personLists);
        expect(DataManager.deleteItemList(HOUSES)).toBe(true);
        expect(names(DataManager.getData())).toContain('Vyhlídnuté');
        DataManager.undo();
        expect(DataManager.getData().personLists).toEqual(before);
    });

    it('the research is told of the deletion alone, not of the lists leading to it', async () => {
        await open(referring());
        const before = copy(DataManager.getData());
        renameAndDelete();
        const now = DataManager.getData();
        const told = noteFilesChanged(undefined, before, now)!;
        expect(Object.keys(told).sort()).toEqual([HOUSES, PEOPLE, FILES].map(id => `~l|${id}`).sort());
        expect(toldDifferences(told, now, kinds).map(x => x.how)).toEqual(['off', 'off', 'off']);
        // A research that is told no deletion: nothing is due.
        expect(toldDifferences(told, now, { put: ['list'], off: [] })).toEqual([]);
        // A real change of the rule still is.
        const other = copy(before);
        (listOf(other, 'pl-a').custom!.root.items[0] as { p: { listId: string } }).p.listId = 'pl-dum';
        expect(Object.keys(noteFilesChanged(undefined, before, other)!)).toEqual(['~l|pl-a']);
    });

    it('a merge with a version of the research: the names stay, a newer version of the list wins, a deletion there gives them here', async () => {
        await open(referring());
        const before = copy(DataManager.getData());
        renameAndDelete();
        const now = copy(DataManager.getData());
        const from = (d: StromData): StromData => ({ ...copy(d), appRecordsIn: { lists: true } }) as StromData;
        // The research has not read the deletion yet: its lists do not come back, nor the names.
        const old = mergeListsIn(from(before), now);
        expect(old.personLists).toEqual(now.personLists);
        expect(old.personListsDeleted).toEqual(now.personListsDeleted);
        // It has, and gives the same back: nothing to load.
        expect(mergeListsIn(from(now), now).personLists).toEqual(now.personLists);
        // A leading list changed there later.
        const newer = copy(now);
        Object.assign(listOf(newer, 'pl-a'), { name: 'Jinak', updated: '2026-06-20T10:00:00.000Z' });
        expect(listOf(mergeListsIn(from(newer), now), 'pl-a').name).toBe('Jinak');
        // Another device that still has the lists, renamed: the same names as here.
        const device = copy(before);
        [HOUSES, PEOPLE, FILES].forEach((id, i) => { listOf(device, id).name = NEW[i]; });
        expect(names(mergeListsIn(from(now), device) as StromData)).toBe(names(now));
    });
});

describe('the data keep the rule', () => {
    it('GEDCOM and JSON there and back; a rule of a newer app is kept and its houses are read', () => {
        const d = migrateData(tree());
        const wrong = { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'hFuture', p: { a: 1 } }] } };
        d.personLists!.push({ ...copy(listOf(d, 'pl-dum')), id: 'pl-budouci', name: 'Budoucí', custom: wrong as never });
        const viaJson = migrateData(copy(d));
        const viaGed = migrateData(convertToStrom(parseGedcom(exportToGedcom(viaJson, 'Bělokamen', { appRecords: true }).content)).data);
        for (const back of [viaJson, viaGed]) {
            expect(listOf(back, 'pl-domy')).toEqual(listOf(d, 'pl-domy'));
            // What an older app and the research show: the houses it held last.
            expect(listOf(back, 'pl-domy').houses!.map(h => h.house).sort()).toEqual(['belokamen|16', 'belokamen|9']);
            const l = listOf(back, 'pl-budouci');
            expect([l.custom, l.customUnknown, l.houses!.length]).toEqual([undefined, wrong, 1]);
            expect(liveItemList(lineageIndexOf(back), l as ItemList).houses).toEqual(l.houses);
        }
    });

    it('"has a picture" only asks whether there is one: no picture is read', () => {
        const d = tree();
        const portrait = {};
        Object.defineProperty(portrait, 'dataUrl', { enumerable: true, get() { throw new Error('a picture was read'); } });
        d.houses = { 'belokamen|9': { portrait } } as never;
        const fetched = vi.fn();
        vi.stubGlobal('fetch', fetched);
        expect([...evalItemNode(lineageIndexOf(d), cond('hHas', { what: 'portrait', have: true }))]).toEqual(['belokamen|9']);
        expect(fetched).not.toHaveBeenCalled();
    });

    it('a part of the tree keeps an automatic list with no house left and any list a rule leads to', () => {
        const d = migrateData(tree());
        listOf(d, 'pl-pevny').custom = auto(all(inList('pl-dum', 'Ruční domy')));
        const part = extractSubtree(d, new Set(['radegunda' as PersonId]));
        expect(listOf(part, 'pl-domy')).toMatchObject({ houses: [], custom: listOf(d, 'pl-domy').custom });
        expect(listOf(part, 'pl-dum').houses).toEqual([]);
        const index = lineageIndexOf(part);
        for (const l of part.personLists!) if (l.custom) expect(customMissing(index, l.custom), l.id).toEqual([]);
    });

    it('a copy of a list keeps its rule, one of a newer app too', async () => {
        const d = tree();
        d.personLists!.push({ ...copy(listOf(d, 'pl-dum')), id: 'pl-budouci', name: 'Budoucí', customUnknown: { v: 9, x: 1 } });
        await open(d);
        const a = DataManager.duplicateItemList('pl-domy'), b = DataManager.duplicateItemList('pl-budouci');
        expect(a.ok && a.list).toMatchObject({ name: 'Vyhlídnuté (2)', custom: listOf(d, 'pl-domy').custom });
        expect(b.ok && b.list.customUnknown).toEqual({ v: 9, x: 1 });
    });

    it('a change of a house or of the list of houses changes the people of the lists that lead to it', async () => {
        await open();
        const now = (id: string): string[] => [...DataManager.getPersonListIds(id)].sort();
        expect(now('pl-pres')).toEqual(LIVED);
        DataManager.updatePerson('lubor' as PersonId, { birthPlace: 'Mlýnkovice', deathPlace: 'Mlýnkovice' });
        expect(now('pl-pres')).toEqual(LIVED.filter(id => id !== 'lubor'));
        expect(sorted(listOf(DataManager.getData(), 'pl-pres'))).toEqual(LIVED.filter(id => id !== 'lubor'));
        expect(DataManager.setItemListCustomRule('pl-domy', auto(all(cond('hText', { query: 'belokamen 9' })))).ok).toBe(true);
        expect(now('pl-lide')).toEqual(['radegunda', 'svatobor']);
        expect(now('pl-pres')).toEqual(['radegunda', 'svatobor']);
        // The same index: the key names what the list leads to.
        const d = tree(), index = lineageIndexOf(d), l = listOf(d, 'pl-pres');
        expect(listPersonIds(index, l)).toHaveLength(LIVED.length);
        d.personLists = d.personLists!.map(x => (x.id === 'pl-domy' ? { ...x, custom: auto(all(cond('hText', { query: 'belokamen 9' }))) } : x));
        expect([...listPersonIds(index, l)].sort()).toEqual(['radegunda', 'svatobor']);
    });
});

describe('refusals are said', () => {
    const toast = (list: ItemList | null, result: { ok: boolean; why?: string; byRule?: true }): unknown => {
        const showToast = vi.fn();
        expect(sayItemListRefused({ showToast } as never, list, result)).toBe(!result.ok);
        return showToast.mock.calls[0]?.[0];
    };

    it('a rule that cannot be kept, or whose content is not known now', async () => {
        await open();
        const loop = DataManager.setItemListCustomRule('pl-domy', auto(all(cond('hPeople', { by: 'list', listId: 'pl-lide', listName: '' }))));
        expect(loop).toEqual({ ok: false, why: 'rule' });
        expect(toast(null, loop)).toBe(strings.lists.items.ruleRefused);
        const story = all(cond('hHas', { what: 'story', have: true }));
        expect(DataManager.setItemListCustomRule('pl-domy', auto(story)).ok).toBe(true);
        const before = copy(DataManager.getItemList('pl-domy'));
        for (const r of [
            DataManager.freezeItemList('pl-domy'), DataManager.setItemListCustomRule('pl-domy', auto(story, false)),
            DataManager.createItemList({ kind: 'houses', name: 'S příběhem', custom: auto(story, false) }),
        ]) {
            expect(r).toEqual({ ok: false, why: 'offline' });
            expect(toast(null, r)).toBe(strings.lists.items.ruleOffline);
        }
        expect(DataManager.getItemList('pl-domy')).toEqual(before);
        expect(DataManager.getItemLists()).toHaveLength(3);
    });

    it('more than a fixed list holds: nothing is frozen or cut, and it is said', async () => {
        const d = tree();
        for (let i = 0; i <= MAX_LIST_ITEMS; i++) {
            d.persons[`x${i}` as PersonId] = person(`x${i}`, 'Vlastibor', 'Kvitelka', 'male', { birthDate: '1850', deathDate: '1900', birthPlace: 'Zálesí', birthAddress: `čp. ${i + 1}` });
        }
        const root = all(cond('hText', { query: 'zalesi' }));
        listOf(d, 'pl-domy').custom = auto(root);
        await open(d);
        const list = DataManager.getItemList('pl-domy')!;
        expect(list.houses).toHaveLength(MAX_LIST_ITEMS);
        expect(DataManager.liveItemList(list).houses!.length).toBeGreaterThan(MAX_LIST_ITEMS);
        for (const r of [
            DataManager.freezeItemList('pl-domy'), DataManager.setItemListCustomRule('pl-domy', auto(root, false)),
            DataManager.createItemList({ kind: 'houses', name: 'Zálesí', custom: auto(root, false) }),
        ]) {
            expect(r).toEqual({ ok: false, why: 'count', byRule: true });
            expect(toast(list, r)).toBe(strings.lists.items.ruleTooMany(MAX_LIST_ITEMS));
        }
        expect(DataManager.getItemList('pl-domy')!.custom!.auto).toBe(true);
        expect(itemCustomLabel(DataManager.getItemList('pl-domy')!.custom!)).not.toBe('');
    });
});
