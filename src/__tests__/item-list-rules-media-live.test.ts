/**
 * spec 202: automatic lists of materials over the open tree. The files come from the tree and from the research's list as
 * last read (item-lists-ui.ts mediaFactsNow, nothing asked for it); while it is not read the last content stays; its
 * coming draws and stores nothing; freezing, keeping by the rule and the limits; GEDCOM, JSON and what goes out.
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
import { noteFilesChanged, toldDifferences } from '../files-told.js';
import { convertToStrom, parseGedcom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { setHouseFactsSource } from '../item-list-rules.js';
import { setMediaFilesSource } from '../item-list-rules-media.js';
import { itemListBytes, MAX_LIST_BYTES, MAX_LIST_ITEMS } from '../item-lists.js';
import { saveMaterialList, setMaterialsBackend, type MaterialList } from '../materials.js';
import { protectForOutput, type OutputKind } from '../output-privacy.js';
import type { PrivacyMode } from '../privacy.js';
import { SettingsManager } from '../settings.js';
import { setLanguage, strings } from '../strings.js';
import { TreeManager } from '../tree-manager.js';
import type { Attachment, CustomRule, HouseId, PersonId, PersonList, RuleCond, RuleGroup, StromData, TreeId, TreeMetadata } from '../types.js';
import { itemListRows } from '../ui/item-list-rule-houses.js';
import { countShown, itemListDetailHtml, itemListMeta, itemListsMethods, itemRows, resetItemRows, type ItemDetailState } from '../ui/item-lists-ui.js';
import { itemListTargets } from '../ui/item-list-add.js';
import { materialListsKey } from '../ui/material-list-add.js';
import { itemRuleRows } from '../ui/person-list-hooks.js';
import { buildItems } from '../slideshow-items.js';
import { STROM_DATA_VERSION } from '../version.js';
import { village } from './helpers/house-village-fixture.js';

const AT = '2026-06-01T10:00:00.000Z';
const T = 't-202-media' as TreeId;
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const sha = (c: string): string => c.repeat(64);
const cond = (c: string, p: object, not = false): RuleCond => ({ t: 'cond', c, p, ...(not ? { not: true } : {}) } as unknown as RuleCond);
const all = (...items: RuleCond[]): RuleGroup => ({ t: 'group', op: 'all', items });
const auto = (root: RuleGroup, on = true): CustomRule & { auto: boolean } => ({ v: 1, root, auto: on });
const media = (id: string, more: object): PersonList =>
    ({ id, kind: 'media', name: id, dynamic: false, sort: 'date', updated: AT, personIds: [], media: [], ...more } as unknown as PersonList);
const PHOTOS = all(cond('mKind', { kinds: ['photo'] }));
const copy = <V>(v: V): V => JSON.parse(JSON.stringify(v)) as V;

const own = (id: string, more: object = {}): Attachment =>
    ({ id, name: `${id}.png`, mimeType: 'image/png', dataUrl: PNG, sizeBytes: 8, kind: 'photo', places: [{ personId: 'lubor' as PersonId }], ...more } as unknown as Attachment);

function tree(): StromData {
    const d = village();
    Object.assign(d.persons['hostivit' as PersonId], { refn: 'P0001' });
    d.media = { a1: own('a1') };
    d.personLists = [
        media('pl-fotky', { custom: auto(PHOTOS), media: [{ att: 'a1', name: 'a1.png' }] }),
        media('pl-pevny', { media: [{ att: 'a1', name: 'a1.png', note: 'klíče u souseda' }] }),
        media('pl-dum', { custom: auto(all(cond('mHouse', { by: 'house', house: 'mlynkovice|8', houseName: 'Mlýnkovice 8' }))) }),
    ];
    return { ...d, version: STROM_DATA_VERSION };
}
const listOf = (d: Pick<StromData, 'personLists'>, id: string): PersonList => d.personLists!.find(l => l.id === id)!;
const file = (id: string, more: object = {}): object => ({ id, name: `${id}.jpg`, sha: sha(id.slice(-1)), persons: [], kind: 'photo', ...more });
const answer = (...files: object[]): MaterialList => ({ files, batches: [], people: {}, fetchedAt: 1 } as unknown as MaterialList);

/** The window's methods beside a research (`features`; null: not heard yet) or none. */
function app(features: string[] | null | 'none') {
    const ui = {
        ...itemListsMethods, features, houseKeys: null as Map<HouseId, string> | null, off: new Map(),
        materialsContext() {
            const f = this.features;
            return f === 'none' ? null : { treeId: T, researchId: 'rs-1', base: null, env: { features: f, linked: true, onComputer: true, bridgeUp: false }, caps: { list: !!f?.includes('material.list') } };
        },
        materialsUnsentOff() { return this.off; }, houseRowKeysNow() { return this.houseKeys; },
        ruleBuilderFactsChanged: vi.fn(), newPersonListFactsChanged: vi.fn(), isPersonListsOpen: () => true, queuePersonListsRender: vi.fn(), refreshMaterialsWindow: vi.fn(),
    };
    setMediaFilesSource(data => ui.mediaFactsNow.call(ui as never, data));
    return ui;
}
const changed = (ui: ReturnType<typeof app>): number => {
    ui.queuePersonListsRender.mockClear();
    ui.mediaListFactsChanged.call(ui as never);
    return ui.queuePersonListsRender.mock.calls.length;
};
const live = (id: string): string[] => DataManager.liveItemList(DataManager.getItemList(id)!).media!.map(i => (i.file ?? i.att)!);
const stored = (id: string): string[] => DataManager.getItemList(id)!.media!.map(i => (i.file ?? i.att)!);

async function open(data: StromData = tree()): Promise<void> {
    st('trees').set(T, structuredClone(data));
    expect(await DataManager.switchTree(T)).toBe(true);
}

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T12:00:00Z') });
    setLanguage('cs');
    stores.clear();
    resetItemRows();
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', { querySelector: () => null, getElementById: () => null, body: null });
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    setMaterialsBackend({ getList: async () => null, putList: async () => {}, deleteList: async () => {}, getThumb: async () => null, putThumb: async () => {}, thumbs: async () => [], deleteThumbs: async () => {} });
    const meta: TreeMetadata = { id: T, name: 'Bělokamen', createdAt: AT, lastModifiedAt: AT, personCount: 0, partnershipCount: 0, sizeBytes: 0 };
    Object.assign(TreeManager as unknown as Record<string, unknown>, {
        index: { version: 1, activeTreeId: null, trees: [meta] },
        initialized: true, saveQueues: new Map(), unreadableTrees: new Set(), preMigrationStates: new Map(),
    });
    await open();
});
afterEach(() => { setMediaFilesSource(null); setMaterialsBackend(null); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const RESEARCH = ['material.list'];

describe('where the files come from', () => {
    it('a tree without a research, or beside one that does not list materials: its own files, always known', () => {
        for (const f of ['none', []] as const) {
            app(f as never);
            expect(live('pl-fotky')).toEqual(['a1']);
            expect(DataManager.freezeItemList('pl-fotky').ok).toBe(true);
            DataManager.undo();
        }
    });

    it('a research not heard yet, a list not read or read in part, view mode and other data: not known, the last content stays', async () => {
        const ui = app(null);
        const now = (data = DataManager.getData()): unknown => ui.mediaFactsNow.call(ui as never, data);
        expect(now()).toBeNull();
        ui.features = RESEARCH;
        expect(now()).toBeNull();
        await saveMaterialList(T, answer(file('I1', { persons: ['P0001'] })), { kind: 'person', person: 'P0001' });
        expect(now()).toBeNull();
        expect(live('pl-fotky')).toEqual(['a1']);
        const list = DataManager.getItemList('pl-dum')!;
        expect(countShown(list, itemRows(ui as never, list))).toBe('–');
        await saveMaterialList(T, answer(file('I1')), { kind: 'all' });
        expect(now()).not.toBeNull();
        expect(now(copy(DataManager.getData()))).toBeNull();
        vi.spyOn(DataManager, 'isViewMode').mockReturnValue(true);
        expect(now()).toBeNull();
    });

    it('a tree loaded before its tie to the research is known keeps the content it came with', () => {
        const from = tree();
        listOf(from, 'pl-fotky').media = [{ sha: sha('b'), file: 'I1', name: 'I1.jpg' }] as never;
        app('none');
        DataManager.loadStromData(copy(from), { tiedAfter: true });
        expect(stored('pl-fotky')).toEqual(['I1']);
        // A tree with no research at all: only its own files.
        DataManager.loadStromData(copy(from));
        expect(stored('pl-fotky')).toEqual(['a1']);
    });

    it('the files are read once for a state of the tree and the list; the same said again keeps the key', async () => {
        const ui = app(RESEARCH);
        await saveMaterialList(T, answer(file('I1')), { kind: 'all' });
        const now = () => ui.mediaFactsNow.call(ui as never, DataManager.getData())!;
        const first = now();
        expect(now()).toBe(first);
        await saveMaterialList(T, answer(file('I1')), { kind: 'all' });
        expect(now().key).toBe(first.key);
        await saveMaterialList(T, answer(file('I1', { hidden: { reason: 'unrelated' } })), { kind: 'all' });
        expect(now().key).not.toBe(first.key);
    });

    it('a house only the research has a key of waits for its list of houses', async () => {
        const ui = app(RESEARCH);
        await saveMaterialList(T, answer(file('I1', { houses: [{ key: 'h:A77' }] }), file('I2', { houses: [{ key: 'mlynkovice|8' }] })), { kind: 'all' });
        expect(live('pl-dum')).toEqual([]);
        expect(DataManager.freezeItemList('pl-dum')).toEqual({ ok: false, why: 'offline' });
        ui.houseKeys = new Map([['mlynkovice|8' as HouseId, 'h:A77']]);
        expect(live('pl-dum').sort()).toEqual(['I1', 'I2']);
        await saveMaterialList(T, answer(file('I2', { houses: [{ key: 'mlynkovice|8' }] })), { kind: 'all' });
        ui.houseKeys = null;
        expect(live('pl-dum'), 'the tree has every key').toEqual(['I2']);
    });
});

describe('the coming of the research’s list', () => {
    it('draws the lists again only when it says something else, stores and marks nothing; the next change of the tree stores it', async () => {
        const ui = app(RESEARCH);
        const saved = vi.spyOn(TreeManager, 'saveTreeData');
        const fetched = vi.spyOn(globalThis, 'fetch');
        const was = JSON.stringify(DataManager.getData()), rev = DataManager.getRevision();
        changed(ui);
        await saveMaterialList(T, answer(file('I1'), file('I2', { kind: 'document' })), { kind: 'all' });
        const drawn = ui.refreshMaterialsWindow.mock.calls.length, key = materialListsKey();
        expect(changed(ui)).toBe(1);
        // The window Materials filtered by the list too.
        expect(ui.refreshMaterialsWindow.mock.calls.length).toBeGreaterThan(drawn);
        await saveMaterialList(T, answer(file('I1'), file('I2', { kind: 'document' })), { kind: 'all' });
        expect(changed(ui)).toBe(0);
        expect(materialListsKey()).toBe(key);
        expect(itemRows(ui as never, DataManager.getItemList('pl-fotky')!).map(r => r.name)).toEqual(['I1.jpg', 'a1.png']);
        expect(fetched).not.toHaveBeenCalled();
        expect(saved).not.toHaveBeenCalled();
        expect(JSON.stringify(DataManager.getData())).toBe(was);
        expect(DataManager.getRevision()).toBe(rev);
        DataManager.updatePerson('hostivit' as PersonId, { firstName: 'Hostislav' } as never);
        expect([stored('pl-fotky'), DataManager.getItemList('pl-fotky')!.updated]).toEqual([['I1', 'a1'], AT]);
        const lists = DataManager.getData().personLists;
        DataManager.updatePerson('hostivit' as PersonId, { firstName: 'Hostivít' } as never);
        expect(DataManager.getData().personLists).toBe(lists);
        // The research gone again: what was stored stays.
        ui.features = null;
        DataManager.updatePerson('hostivit' as PersonId, { firstName: 'Hostislav' } as never);
        expect(DataManager.getData().personLists).toBe(lists);
    });

    it('a new file of the tree comes to the list with its own save, one of another kind or deleted goes', () => {
        app('none');
        const { places: _p, id: _i, ...record } = own('a2', { dataUrl: 'data:image/png;base64,iVBORw0KGgoB' });
        const id = DataManager.addAttachment('hostivit' as PersonId, record)!.id;
        expect(stored('pl-fotky').sort()).toEqual(['a1', id].sort());
        DataManager.setMediaKind('a1', 'document');
        expect(stored('pl-fotky')).toEqual([id]);
        DataManager.removeMedia(id);
        expect(stored('pl-fotky')).toEqual([]);
        expect(DataManager.getItemList('pl-fotky')!.updated).toBe(AT);
    });

    it('the research is told nothing when only the content of an automatic list moved', () => {
        const d = migrateData(tree());
        const told = noteFilesChanged(undefined, d, { ...d, personLists: undefined });
        const now = copy(d);
        listOf(now, 'pl-fotky').media = [];
        const kinds = { put: ['list'], off: ['list'] } as const;
        expect(toldDifferences(noteFilesChanged(told, d, now) ?? told, now, kinds)).toEqual([]);
        listOf(now, 'pl-fotky').name = 'Jinak';
        expect(toldDifferences(told, now, kinds)).toHaveLength(1);
    });
});

describe('actions', () => {
    it('refused while the files are not known, and nothing changes', () => {
        app(RESEARCH);
        DataManager.getData();
        const was = copy(DataManager.getItemLists());
        const froze = { ok: false, why: 'offline' };
        expect(DataManager.freezeItemList('pl-fotky')).toEqual(froze);
        expect(DataManager.setItemListCustomRule('pl-fotky', auto(PHOTOS, false))).toEqual(froze);
        expect(DataManager.setItemListCustomRule('pl-pevny', auto(PHOTOS))).toEqual(froze);
        expect(DataManager.createItemList({ kind: 'media', name: 'Fotky', custom: auto(PHOTOS, false) })).toEqual(froze);
        expect(copy(DataManager.getItemLists())).toEqual(was);
    });

    it('made, frozen, filled, kept by the rule again and copied', async () => {
        const ui = app(RESEARCH);
        await saveMaterialList(T, answer(file('I1')), { kind: 'all' });
        const made = DataManager.createItemList({ kind: 'media', name: 'Fotky', custom: auto(PHOTOS) });
        const id = made.ok ? made.list.id : '';
        expect(made.ok && [made.list.sort, made.list.dynamic]).toEqual(['date', false]);
        expect(stored(id)).toEqual(['I1', 'a1']);
        expect(DataManager.freezeItemList(id).ok).toBe(true);
        expect(DataManager.getItemList(id)!.custom).toEqual(auto(PHOTOS, false));
        await saveMaterialList(T, answer(file('I1'), file('I2')), { kind: 'all' });
        expect(live(id)).toEqual(['I1', 'a1']);
        expect(DataManager.fillItemList(id)).toMatchObject({ ok: true, added: 1 });
        expect(stored(id)).toEqual(['I1', 'a1', 'I2']);
        expect(DataManager.fillItemList(id)).toMatchObject({ ok: true, added: 0 });
        ui.features = null;
        expect(DataManager.keepItemListByRule(id)).toEqual({ ok: false, why: 'offline' });
        expect(DataManager.fillItemList(id)).toMatchObject({ ok: false, why: 'offline' });
        ui.features = RESEARCH;
        expect(DataManager.keepItemListByRule(id).ok).toBe(true);
        expect(DataManager.getItemList(id)!.custom!.auto).toBe(true);
        const twin = DataManager.duplicateItemList(id);
        expect(twin.ok && [twin.list.name, twin.list.custom, twin.list.media!.length]).toEqual(['Fotky (2)', auto(PHOTOS), 3]);
        expect(DataManager.setItemListCustomRule(id, auto(all(cond('mList', { listId: id, listName: '' }))))).toEqual({ ok: false, why: 'rule' });
        expect(DataManager.setItemListCustomRule(id, auto(all(cond('hText', { query: 'x' }))))).toEqual({ ok: false, why: 'rule' });
    });

    it('more than a list holds: the automatic one shows all and stores what fits, freezing is refused', async () => {
        app(RESEARCH);
        const many = Array.from({ length: MAX_LIST_ITEMS + 20 }, (_, i) => file(`I${i}`, { sha: i.toString(16).padStart(64, '0') }));
        await saveMaterialList(T, answer(...many), { kind: 'all' });
        const byRule = { ok: false, byRule: true };
        expect(live('pl-fotky')).toHaveLength(many.length + 1);
        expect(DataManager.setItemListCustomRule('pl-fotky', auto(PHOTOS)).ok).toBe(true);
        const kept = DataManager.getItemList('pl-fotky')!.media!.length;
        expect(kept).toBeGreaterThan(1000);
        expect(kept).toBeLessThanOrEqual(MAX_LIST_ITEMS);
        expect(DataManager.freezeItemList('pl-fotky')).toMatchObject(byRule);
        expect(DataManager.createItemList({ kind: 'media', name: 'Fotky', custom: auto(PHOTOS, false) })).toMatchObject(byRule);
        DataManager.updatePerson('lubor' as PersonId, { firstName: 'Lubomír' } as never);
        expect(DataManager.getItemList('pl-fotky')!.media).toHaveLength(kept);
    });
});

describe('the limit of 256 KiB', () => {
    const NAME = 'Křtinný list s velmi dlouhým názvem '.repeat(6);
    const long = (n: number): object[] => Array.from({ length: n }, (_, i) => file(`I${i}`, { title: `${NAME}${i}`, sha: i.toString(16).padStart(64, '0') }));

    it('fewer files than a list may have, too large together: the automatic one shows all and stores what fits; freezing and a fixed one are refused', async () => {
        app(RESEARCH);
        await saveMaterialList(T, answer(...long(1000)), { kind: 'all' });
        expect(MAX_LIST_BYTES).toBe(256 * 1024);
        expect(live('pl-fotky')).toHaveLength(1001);
        expect(itemListBytes(DataManager.liveItemList(DataManager.getItemList('pl-fotky')!))).toBeGreaterThan(MAX_LIST_BYTES);
        expect(DataManager.setItemListCustomRule('pl-fotky', auto(PHOTOS)).ok).toBe(true);
        const list = DataManager.getItemList('pl-fotky')!;
        expect(list.media!.length).toBeGreaterThan(300);
        expect(list.media!.length).toBeLessThan(1001);
        expect(itemListBytes(list)).toBeLessThanOrEqual(MAX_LIST_BYTES);
        const before = JSON.stringify(DataManager.getItemLists());
        for (const refused of [DataManager.freezeItemList('pl-fotky'), DataManager.createItemList({ kind: 'media', name: 'Pevný', custom: auto(PHOTOS, false) })]) {
            expect(refused).toMatchObject({ ok: false, why: 'size', byRule: true });
        }
        // Cut, it is not a change to be written over and over.
        DataManager.updatePerson('lubor' as PersonId, { firstName: 'Lubomír' } as never);
        expect(JSON.stringify(DataManager.getItemLists())).toBe(before);
    });

    it('"Add from the rule" that would go over it adds nothing', async () => {
        app(RESEARCH);
        await saveMaterialList(T, answer(...long(2)), { kind: 'all' });
        expect(DataManager.freezeItemList('pl-fotky').ok).toBe(true);
        const before = stored('pl-fotky');
        await saveMaterialList(T, answer(...long(1000)), { kind: 'all' });
        expect(DataManager.fillItemList('pl-fotky')).toMatchObject({ ok: false, why: 'size', added: 0 });
        expect(stored('pl-fotky')).toEqual(before);
    });
});

describe('an automatic list of materials in the window Lists', () => {
    const st: ItemDetailState = {
        ro: false, narrow: false, nameRow: acts => acts, ruleRow: '<p>RULE</p>', ruleNote: '', editRule: '<button>EDIT</button>', menuOpen: false, sortOpen: false,
        symOpen: false, uaOpen: false, noteDraft: null, menuRow: null, noteEdit: null, focusRow: null,
    };
    const get = (id: string) => DataManager.getItemList(id)!;
    const words = (html: string): string => html.replace(/<[^>]*>/g, ' ');

    it('the overview and the detail: how many, automatic, the rule; the rows only open; no manual order, by date', async () => {
        const ui = app(RESEARCH);
        await saveMaterialList(T, answer(file('I1', { date: '3 MAY 1924' }), file('I2', { date: '12 JAN 1890' }), file('I3', { kind: 'letter' })), { kind: 'all' });
        const rows = itemRows(ui as never, get('pl-fotky'));
        expect(rows.map(r => r.item?.file?.id ?? 'a1')).toEqual(['I2', 'I1', 'a1']);
        expect(itemListMeta(get('pl-fotky'), rows)).toBe('Materiály · 3 · automatický');
        const html = itemListDetailHtml(get('pl-fotky'), rows, st);
        for (const word of ['Automatický seznam materiálů', strings.lists.autoInfo, 'RULE', 'role="listitem"', 'Podle data', 'Materiály v seznamu · 3']) expect(html).toContain(word);
        expect(words(html)).toMatch(/3 {2}materiály/);
        for (const no of ['pl-handle', 'pl-person-dots', 'class="pl-x"', 'EDIT', 'soubor']) expect(html).not.toContain(no);
        expect(DataManager.sortItemList('pl-fotky', 'manual').ok).toBe(true);
        expect(get('pl-fotky').sort).toBe('date');
        const fixed = itemListDetailHtml(get('pl-pevny'), itemRows(ui as never, get('pl-pevny')), st);
        for (const word of ['pl-handle', 'pl-person-dots', 'class="pl-x"', 'klíče u souseda', 'Materiály v seznamu · 1']) expect(fixed).toContain(word);
        expect(itemListMeta(get('pl-pevny'), itemRows(ui as never, get('pl-pevny')))).toBe('Materiály · 1');
    });

    it('the files not read or read in part: the count is of the last content, not of the files found here; without one “–”, in choices too', async () => {
        const from = tree();
        const has = { t: 'cond', c: 'hHas', p: { what: 'story', have: true } };
        listOf(from, 'pl-fotky').media = [{ att: 'a1', name: 'a1.png' }, { sha: sha('8'), file: 'I8', name: 'I8.jpg' }, { sha: sha('9'), file: 'I9', name: 'I9.jpg' }] as never;
        from.personLists!.push({ ...media('pl-pribehy', { custom: auto(all(has as never)) }), kind: 'houses', houses: [] } as never);
        const ui = app(RESEARCH);
        await open(from);
        setHouseFactsSource(() => null);
        try {
            const count = (id: string): number | '–' => countShown(get(id), itemRows(ui as never, get(id)));
            const choice = (kind: 'media' | 'houses', id: string) => itemListRows(kind, { listId: '' } as never, '').find(r => r.id === id)!.value;
            const list = get('pl-fotky');
            for (const part of [false, true]) {
                if (part) await saveMaterialList(T, answer(file('I8', { persons: ['P0001'] })), { kind: 'person', person: 'P0001' });
                resetItemRows();
                const rows = itemRows(ui as never, list);
                expect(rows).toHaveLength(part ? 2 : 1);
                expect(count('pl-fotky')).toBe(3);
                expect(itemListMeta(list, rows)).toBe('Materiály · 3 · automatický');
                const html = itemListDetailHtml(list, rows, st);
                expect(html).toContain('Materiály v seznamu · 3');
                expect(html).toContain(strings.lists.items.offline);
                expect([choice('media', 'pl-fotky'), choice('media', 'pl-dum'), choice('houses', 'pl-pribehy')]).toEqual(['3 materiály', '–', '–']);
                expect([count('pl-dum'), count('pl-pribehy')]).toEqual(['–', '–']);
            }
            // Known again: what the rule gives now.
            await saveMaterialList(T, answer(file('I8'), file('I9', { kind: 'letter' })), { kind: 'all' });
            resetItemRows();
            expect([count('pl-fotky'), choice('media', 'pl-fotky'), count('pl-dum')]).toEqual([2, '2 materiály', 0]);
        } finally { setHouseFactsSource(null); }
    });

    it('nothing matches: said, with Edit rule…; not known now: the last content, never "no material" nor 0', async () => {
        const ui = app(RESEARCH);
        await saveMaterialList(T, answer(file('I1')), { kind: 'all' });
        const none = itemListDetailHtml(get('pl-dum'), itemRows(ui as never, get('pl-dum')), st);
        expect(none).toContain('Pravidlu teď nevyhovuje žádný materiál.');
        expect(none).toContain('EDIT');
        ui.features = null;
        resetItemRows();
        const last = itemListDetailHtml(get('pl-fotky'), itemRows(ui as never, get('pl-fotky')), st);
        expect(last).toContain(strings.lists.items.offline);
        expect(last).toContain('Materiály v seznamu · 1');
        const unknown = itemListDetailHtml(get('pl-dum'), itemRows(ui as never, get('pl-dum')), st);
        expect(unknown).toContain(strings.lists.rules.unknownNow);
        expect(unknown).not.toContain(strings.lists.items.emptyAuto.media);
        expect(itemListMeta(get('pl-dum'), itemRows(ui as never, get('pl-dum')))).toContain('Materiály · – · automatický');
    });

    it('⋯ and "Add to list…": Freeze or Keep by the rule; only lists filled by hand are offered', () => {
        app('none');
        expect(itemRuleRows({} as never, get('pl-fotky')).map(r => [r.id, r.sub])).toEqual([['add-condition', undefined], ['freeze', 'Stane se pevným se současnými materiály']]);
        expect(itemRuleRows({} as never, get('pl-pevny'))).toEqual([]);
        expect(itemListTargets('media').lists.map(l => l.id)).toEqual(['pl-pevny']);
        expect(DataManager.freezeItemList('pl-fotky').ok).toBe(true);
        expect(itemRuleRows({} as never, get('pl-fotky')).map(r => r.id)).toEqual(['add-condition', 'keep-by-rule']);
        expect(itemListTargets('media').lists.map(l => l.id).sort()).toEqual(['pl-fotky', 'pl-pevny']);
    });

    it('a family tree file: a rule may give it, freezing keeps it', async () => {
        const ui = app(RESEARCH);
        await saveMaterialList(T, answer(file('I1'), file('I2', { kind: undefined, tree: true, name: 'rodokmen.ged' })), { kind: 'all' });
        const made = DataManager.createItemList({ kind: 'media', name: 'Rodokmeny', custom: auto(all(cond('mKind', { kinds: ['tree'] }))) });
        const id = made.ok ? made.list.id : '';
        expect(live(id)).toEqual(['I2']);
        expect(DataManager.freezeItemList(id).ok).toBe(true);
        expect(stored(id)).toEqual(['I2']);
        expect(itemRows(ui as never, get(id)).map(r => r.item?.tree)).toEqual([true]);
    });

    it('the slideshow of the list and what the Materials window draws follow what the rule gives now', () => {
        app('none');
        const show = () => buildItems(DataManager.getData(), { kind: 'photos', scope: 'list', listId: 'pl-fotky' }, { living: 'full', livingIds: new Set(), index: DataManager.getLineageIndex() }).items.map(i => i.id);
        expect(show()).toEqual(['a1']);
        const key = materialListsKey();
        expect(materialListsKey()).toBe(key);
        const added = DataManager.addAttachment('lubor' as PersonId, { name: 'b.png', mimeType: 'image/png', dataUrl: `${PNG}#b`, sizeBytes: 8, kind: 'photo' } as never)!;
        expect(show()).toEqual(['a1', added.id]);
        expect(materialListsKey()).not.toBe(key);
    });
});

describe('the data', () => {
    it('GEDCOM and JSON there and back; a condition of another kind or a newer app is kept unread', () => {
        const d = migrateData(tree());
        const every = all(
            cond('mPeople', { by: 'person', personId: 'lubor', personName: 'Lubor Prouzal' }), cond('mNoPerson', {}, true), cond('mHouse', { by: 'any' }),
            cond('mHouse', { by: 'house', house: 'belokamen|16', houseName: 'Bělokamen 16' }), cond('mHouse', { by: 'list', listId: 'pl-x', listName: 'Domy' }),
            cond('mKind', { kinds: ['photo', 'none', 'tree'] }), cond('mBatch', { batch: 'B1', batchName: 'Skeny' }), cond('mYears', { from: 1900, to: 1910 }),
            cond('mAdded', { days: 7 }), cond('mItem', { sha: sha('1'), name: 'I1.jpg' }), cond('mList', { listId: 'pl-pevny', listName: 'pl-pevny' }), cond('mText', { query: 'dopis' }));
        listOf(d, 'pl-fotky').custom = auto(every);
        const raw = (c: string): object => ({ v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c, p: { query: 'x' } }] } });
        d.personLists!.push(media('pl-novejsi', { custom: raw('mFuture'), media: [{ file: 'I1', name: 'x' }] }), media('pl-domova', { custom: raw('hText') }));
        const viaJson = migrateData(copy(d));
        const viaGed = migrateData(convertToStrom(parseGedcom(exportToGedcom(viaJson, 'Bělokamen', { appRecords: true }).content)).data);
        for (const back of [viaJson, viaGed]) {
            // GEDCOM gives the people new ids: the rule goes on with the same person.
            const lubor = Object.values(back.persons).find(p => p.firstName === 'Lubor')!.id;
            expect(listOf(back, 'pl-fotky').custom).toEqual(JSON.parse(JSON.stringify(auto(every)).replace('"lubor"', JSON.stringify(lubor))));
            expect(listOf(back, 'pl-fotky').media).toHaveLength(1);
            for (const [id, c] of [['pl-novejsi', 'mFuture'], ['pl-domova', 'hText']]) {
                expect([listOf(back, id).custom, listOf(back, id).customUnknown], id).toEqual([undefined, raw(c)]);
            }
            expect(listOf(back, 'pl-novejsi').media).toHaveLength(1);
        }
    });

    it('no list of materials nor its name goes out', () => {
        app('none');
        const d = tree();
        for (const [kind, mode] of [['share', 'full'], ['gift', 'full'], ['html', 'initials'], ['gedcom', 'initials'], ['table', 'full']] as [OutputKind, PrivacyMode][]) {
            const text = JSON.stringify(protectForOutput(d, mode, kind, { year: 2026 }).personLists ?? []);
            expect(text, kind).not.toMatch(/pl-fotky|mKind|klíče/);
        }
    });
});
