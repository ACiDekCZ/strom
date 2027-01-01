/**
 * spec 202: the live content of automatic lists of houses. What the research knows of the houses comes from its list as
 * last read (house-state-ui.ts, nothing asked for it); the rows, the slideshow and the highlights show what the rule gives
 * now; only a save stores it; a fixed list is read as it always was.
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

import { DataManager } from '../data.js';
import type { HouseListRow } from '../house-bridge.js';
import { houseFactsOf, liveItemList, setHouseFactsSource } from '../item-list-rules.js';
import { alertIndex, alertsKey, alertsStale, houseAlertIndex, noteAlertsDrawn } from '../person-list-alerts.js';
import { lineageIndexOf, listPersonIds } from '../person-lists.js';
import { SettingsManager } from '../settings.js';
import { buildItems } from '../slideshow-items.js';
import { setLanguage } from '../strings.js';
import { TreeManager } from '../tree-manager.js';
import type { CustomRule, PersonId, PersonList, RuleCond, RuleGroup, StromData, TreeId, TreeMetadata } from '../types.js';
import { housePortraitSyncMethods } from '../ui/house-portrait-sync-ui.js';
import { houseStateMethods } from '../ui/house-state-ui.js';
import { mapHousesMethods } from '../ui/map-houses-ui.js';
import { itemRows } from '../ui/item-lists-ui.js';
import { STROM_DATA_VERSION } from '../version.js';
import { village } from './helpers/house-village-fixture.js';

const AT = '2026-06-01T10:00:00.000Z';
const T = 't-202-live' as TreeId;
const H16 = 'belokamen|16', M8 = 'mlynkovice|8';
const cond = (c: string, p: object): RuleCond => ({ t: 'cond', c, p } as unknown as RuleCond);
const all = (...items: RuleCond[]): RuleGroup => ({ t: 'group', op: 'all', items });
const auto = (root: RuleGroup): CustomRule & { auto: boolean } => ({ v: 1, root, auto: true });
const alert = { on: true, symbol: null, where: { card: true, table: true }, gift: false };
const houses = (id: string, more: object): PersonList =>
    ({ id, kind: 'houses', name: id, dynamic: false, sort: 'manual', updated: AT, personIds: [], houses: [], ...more } as unknown as PersonList);

function tree(): StromData {
    const d = village();
    d.personLists = [
        houses('pl-obec', { sort: 'place', custom: auto(all(cond('hText', { query: 'belokamen' }))), alert }),
        houses('pl-pribeh', { sort: 'place', custom: auto(all(cond('hHas', { what: 'story', have: true }))), alert, houses: [{ house: M8, name: 'Mlýnkovice 8' }] }),
        houses('pl-pevny', { alert, houses: [{ house: H16, name: 'Bělokamen 16', note: 'klíče u souseda' }, { house: 'zmizela|1', name: 'Zmizelá 1' }] }),
        { id: 'pl-lide', name: 'Lidé', dynamic: false, sort: 'old', updated: AT, personIds: [], alert, custom: auto(all(cond('livedInHouseList', { listId: 'pl-pribeh', listName: 'pl-pribeh' }))) },
    ] as unknown as PersonList[];
    return { ...d, version: STROM_DATA_VERSION };
}
const listOf = (d: StromData, id: string): never => d.personLists!.find(l => l.id === id) as never;
const row = (key: string, more: Partial<HouseListRow> = {}): object =>
    ({ key, place: { key: 'belokamen', name: 'Bělokamen' }, house: key.split('|')[1], state: 'none', persons: 1,
        summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 }, ...more });

const idOf = (key: string): string => `H000${key.split('|')[1]}`;

let port = 100;
/** The house methods over a bridge whose list says these rows. */
function research(features = ['house', 'house.storyState']) {
    const base = `http://127.0.0.1:${++port}/t`;
    const answer = { rev: 'r1', houses: [] as object[] };
    /** The houses' own results by key: their point, null none, 'down' no answer. */
    const results = new Map<string, { lat: number; lon: number } | null | 'down'>();
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
        const key = decodeURIComponent(/\/houses\/([^?]+)/.exec(String(input))?.[1] ?? '');
        if (!key) return new Response(JSON.stringify(answer), { status: 200 });
        const at = results.get(key);
        if (at === 'down') throw new TypeError('no answer');
        return new Response(JSON.stringify({ ...row(key, { id: idOf(key) }), numbers: [], ...(at ? { location: at } : {}) }), { status: 200 });
    });
    const nothing = (): void => {};
    const ui = {
        ...houseStateMethods, ...housePortraitSyncMethods, on: true,
        mapHouseResearch: mapHousesMethods.mapHouseResearch, readMapHouses: mapHousesMethods.readMapHouses,
        mapHousePointRead: mapHousesMethods.mapHousePointRead, retryMapHouses: mapHousesMethods.retryMapHouses, mapPathOn: () => false,
        ruleBuilderFactsChanged: nothing, mediaListFactsChanged: nothing,
        houseResearchBridge() { return this.on ? { researchId: 'rs-1', base, features } : null; },
        moveOldHouseKeys: nothing, queueAutoPortraits: nothing, refreshHousesWindow: nothing, refreshHousePage: nothing,
        refreshPlaceTownHouseStates: nothing, refreshPlaceHousesRows: nothing, refreshMapHouses: nothing, housesGalleryPortraitChanged: nothing, tableHousesChanged: nothing,
        refreshPlaceMenuHouses: nothing, materialSortProposalRefresh: nothing, isResearchOverviewOpen: () => true, renderResearchOverview: nothing,
        tableListMarksChanged: vi.fn(), isPersonListsOpen: () => true, queuePersonListsRender: vi.fn(), alertMarksChanged: vi.fn(), showToast: vi.fn(),
    };
    setHouseFactsSource(data => ui.houseFactsNow.call(ui as never, data), (data, points) => ui.houseFactsWanted.call(ui as never, data, points));
    const read = async (rev: string, ...rows: object[]): Promise<void> => {
        Object.assign(answer, { rev, houses: rows });
        await ui.loadHouseStates.call(ui as never, rev);
    };
    const asked = (): string[] => fetched.mock.calls.map(c => decodeURIComponent(/\/houses\/([^?]+)/.exec(String(c[0]))?.[1] ?? '')).filter(Boolean);
    return { ui, fetched, read, results, asked };
}

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T12:00:00Z') });
    setLanguage('cs');
    stores.clear();
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', { querySelector: () => null, getElementById: () => null, body: null });
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    const meta: TreeMetadata = { id: T, name: 'Bělokamen', createdAt: AT, lastModifiedAt: AT, personCount: 0, partnershipCount: 0, sizeBytes: 0 };
    Object.assign(TreeManager as unknown as Record<string, unknown>, {
        index: { version: 1, activeTreeId: null, trees: [meta] },
        initialized: true, saveQueues: new Map(), unreadableTrees: new Set(), preMigrationStates: new Map(),
    });
    st('trees').set(T, tree());
    expect(await DataManager.switchTree(T)).toBe(true);
});
afterEach(() => { setHouseFactsSource(null); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const live = (id: string): string[] => DataManager.liveItemList(DataManager.getItemList(id)!).houses!.map(h => h.house as string);
const rowsOf = (id: string): string[] => itemRows({} as never, DataManager.getItemList(id)!).map(r => r.id);
const shown = (id: string): string[] => buildItems(DataManager.getData(), { kind: 'houses', scope: 'list', listId: id },
    { living: 'full', livingIds: new Set<PersonId>(), index: DataManager.getLineageIndex() }).items.map(i => i.id);

describe('what the research knows of the houses', () => {
    it('comes from the list as last read, and asks the research for nothing', async () => {
        const r = research();
        expect(houseFactsOf(DataManager.getData())).toBeNull();
        expect(live('pl-pribeh')).toEqual([M8]);
        expect(r.fetched).not.toHaveBeenCalled();
        await r.read('r1', row(H16, { state: 'done', story: { status: 'final' } } as never), row(M8, { story: { status: null, task: 'queued' } } as never));
        const facts = houseFactsOf(DataManager.getData())!;
        expect([...facts.story!]).toEqual([H16]);
        expect([...facts.research!]).toEqual([H16]);
        expect(live('pl-pribeh')).toEqual([H16]);
        expect(r.fetched).toHaveBeenCalledTimes(1);
    });

    it('is not known of other data, in view mode and with the bridge down: the last content stays', async () => {
        const r = research();
        await r.read('r1', row(H16, { story: { status: 'draft' } } as never));
        const other = structuredClone(DataManager.getData());
        expect(houseFactsOf(other)).toBeNull();
        expect(liveItemList(lineageIndexOf(other), listOf(other, 'pl-pribeh')).houses!.map(h => h.house)).toEqual([M8]);
        const view = vi.spyOn(DataManager, 'isViewMode').mockReturnValue(true);
        expect(live('pl-pribeh')).toEqual([M8]);
        view.mockReturnValue(false);
        r.ui.on = false;
        // The open window goes back to the last content kept, and to what is known once the bridge answers again.
        const drawn = r.ui.queuePersonListsRender.mock.calls.length;
        r.ui.houseListFactsChanged.call(r.ui as never);
        expect(r.ui.queuePersonListsRender).toHaveBeenCalledTimes(drawn + 1);
        expect(rowsOf('pl-pribeh')).toEqual([M8]);
        r.ui.on = true;
        r.ui.houseListFactsChanged.call(r.ui as never);
        expect(r.ui.queuePersonListsRender).toHaveBeenCalledTimes(drawn + 2);
        expect(rowsOf('pl-pribeh')).toEqual([H16]);
    });

    it('a research that does not say the stories: only its history is known', async () => {
        const r = research(['house']);
        await r.read('r1', row(H16, { state: 'done' }));
        const facts = houseFactsOf(DataManager.getData())!;
        expect([facts.story, [...facts.research!]]).toEqual([null, [H16]]);
        expect(live('pl-pribeh')).toEqual([M8]);
    });

    it('new rows draw the lists again only when a house gained or lost its story or history', async () => {
        const r = research();
        await r.read('r1', row(H16, { story: { status: 'final' } } as never));
        const key = houseFactsOf(DataManager.getData())!.key;
        const drawn = r.ui.queuePersonListsRender.mock.calls.length;
        await r.read('r2', row(H16, { state: 'running', story: { status: 'final' } } as never));
        expect(houseFactsOf(DataManager.getData())!.key).toBe(key);
        expect(r.ui.queuePersonListsRender).toHaveBeenCalledTimes(drawn);
        expect(rowsOf('pl-pribeh')).toEqual([H16]);
        await r.read('r3', row(M8, { story: { status: 'final' } } as never));
        expect(r.ui.queuePersonListsRender).toHaveBeenCalledTimes(drawn + 1);
        expect(r.ui.tableListMarksChanged).toHaveBeenCalled();
        expect(rowsOf('pl-pribeh')).toEqual([M8]);
    });
});

describe('the point of a house from the research (as the map draws it)', () => {
    const PLACES = { belokamen: { name: 'Bělokamen', lat: 50, lon: 14 }, mlynkovice: { name: 'Mlýnkovice', lat: 50.5, lon: 14 }, zalesi: { name: 'Zálesí', lat: 50.2, lon: 14 } };
    const NEAR = { placeKey: 'zalesi', placeName: 'Zálesí', km: 10 };
    const located = (key: string, at = true, more: object = {}): object => {
        const r = row(key, { id: idOf(key), ...more }) as { summary: object };
        return { ...r, summary: { ...r.summary, located: at } };
    };
    /** The open tree with an automatic list of this condition and the content stored with it. */
    const withList = async (c: RuleCond, stored: string[] = [M8], linked = true, own?: object): Promise<void> => {
        const d = tree();
        d.places = structuredClone(PLACES) as never;
        if (own) d.houses = own as never;
        d.personLists = [houses('pl-bod', { sort: 'place', custom: auto(all(c)), alert, houses: stored.map(house => ({ house, name: house })) })];
        const meta = TreeManager.getTreeMetadata(T)!;
        if (linked) (meta as { research?: object }).research = { id: 'rs-1' }; else delete (meta as { research?: object }).research;
        (DataManager as unknown as { data: StromData }).data = d;
    };
    const has = (have: boolean): RuleCond => cond('hHas', { what: 'location', have });

    it('"has a location" and "has none" go by the research\'s list, and no house is asked about', async () => {
        for (const [have, want] of [[true, [H16]], [false, [M8]]] as const) {
            await withList(has(have), []);
            const r = research();
            await r.read('r1', located(H16), located(M8, false));
            expect(live('pl-bod'), String(have)).toEqual(want);
            expect(r.asked()).toEqual([]);
        }
    });

    it('a research that does not say which it placed is asked house by house', async () => {
        await withList(has(true), [M8]);
        const r = research();
        r.results.set(H16, { lat: 50.01, lon: 14 });
        await r.read('r1', row(H16, { id: idOf(H16) } as never), row(M8, { id: idOf(M8) } as never));
        expect(live('pl-bod')).toEqual([M8]);
        await vi.waitFor(() => expect(live('pl-bod')).toEqual([H16]));
        expect(r.asked().sort()).toEqual([H16, M8]);
    });

    it('"surroundings" measure from the research\'s point; until it is read the last content stays, then the open list follows', async () => {
        await withList(cond('hNear', NEAR), [M8]);
        const r = research();
        r.results.set(H16, { lat: 50.19, lon: 14 });
        await r.read('r1', located(H16), located(M8, false));
        expect(rowsOf('pl-bod')).toEqual([M8]);
        await vi.waitFor(() => expect(houseFactsOf(DataManager.getData())!.points).toBeTruthy());
        await vi.waitFor(() => expect(rowsOf('pl-bod')).toEqual([H16]));
        expect(r.asked()).toEqual([H16]);
        expect(r.ui.queuePersonListsRender).toHaveBeenCalled();
    });

    it('a person\'s point goes before the research\'s and is not asked for; a house without any goes by its town', async () => {
        await withList(cond('hNear', NEAR), []);
        DataManager.getData().houses = { [H16]: { merged: ['belokamen|9'], location: { lat: 50, lng: 14, how: 'manual' } } } as never;
        DataManager.getData().places!['mlynkovice' as never] = { name: 'Mlýnkovice', lat: 50.21, lon: 14 } as never;
        const r = research();
        r.results.set(H16, { lat: 50.19, lon: 14 });
        await r.read('r1', located(H16), located(M8, false));
        expect(live('pl-bod')).toEqual([M8]);
        expect(r.asked()).toEqual([]);
    });

    it('an answer that did not come keeps the last content and is not asked for in a loop; the next list asks again', async () => {
        await withList(cond('hNear', NEAR), [M8]);
        const r = research();
        r.results.set(H16, 'down');
        await r.read('r1', located(H16), located(M8, false));
        expect(live('pl-bod')).toEqual([M8]);
        await new Promise(resolve => setTimeout(resolve, 30));
        for (let i = 0; i < 3; i++) expect(live('pl-bod')).toEqual([M8]);
        expect(r.asked()).toEqual([H16]);
        r.results.set(H16, { lat: 50.19, lon: 14 });
        await r.read('r2', located(H16), located(M8, false));
        await vi.waitFor(() => expect(live('pl-bod')).toEqual([H16]));
        expect(r.asked()).toEqual([H16, H16]);
    });

    it('with the research off the last content stays; a tree without a research goes by its own points and towns', async () => {
        for (const c of [has(true), cond('hNear', NEAR)]) {
            await withList(c, [M8]);
            const r = research();
            r.ui.on = false;
            Object.assign(r.ui, { researchBridgeUp: () => false, researchStatusOf: () => null });
            expect(live('pl-bod')).toEqual([M8]);
            await withList(c, [M8], false);
            expect(live('pl-bod')).toEqual([]);
            await withList(c, [M8], false, { [H16]: { merged: ['belokamen|9'], location: { lat: 50.2, lng: 14, how: 'manual' } } });
            expect(live('pl-bod')).toEqual([H16]);
        }
    });

    it('a name the research knows is a name of the house', async () => {
        await withList(cond('hHas', { what: 'name', have: true }), []);
        const r = research();
        await r.read('r1', row(H16, { name: 'U Prouzalů' } as never), row(M8));
        expect(live('pl-bod')).toEqual([H16]);
    });

    it('a picture the research keeps is a picture of the house, as in the table', async () => {
        await withList(cond('hHas', { what: 'portrait', have: true }), []);
        const r = research(['house', 'house.lookImage']);
        const plain = row(H16) as { summary: object };
        await r.read('r1', { ...plain, summary: { ...plain.summary, lookImage: true } }, row(M8));
        expect(live('pl-bod')).toEqual([H16]);
    });

    it('the next save stores what the research made of it', async () => {
        await withList(has(true), [M8]);
        const r = research();
        await r.read('r1', located(H16), located(M8, false));
        DataManager.updatePerson('hostivit' as PersonId, { firstName: 'Hostislav' } as never);
        await vi.waitFor(() => expect(DataManager.getItemList('pl-bod')!.houses!.map(h => h.house)).toEqual([H16]));
    });
});

describe('live content', () => {
    it('the rows, the slideshow and the highlights take what the rule gives now', () => {
        DataManager.updatePerson('hostivit' as PersonId, { note: 'x' } as never);
        const data = DataManager.getData();
        // The stored content behind the rule (an older app, the time between two saves).
        data.personLists = data.personLists!.map(l => (l.id === 'pl-obec' ? { ...l, houses: [] } : l));
        const now = live('pl-obec');
        expect(now).toEqual([H16]);
        expect(rowsOf('pl-obec')).toEqual(now);
        expect(shown('pl-obec')).toEqual(now);
        const marks = houseAlertIndex(data, [], undefined, () => DataManager.getLineageIndex());
        expect(marks.get(H16 as never)!.find(m => m.listId === 'pl-obec')).toMatchObject({ auto: true });
        expect(houseAlertIndex(data).get(H16 as never)?.some(m => m.listId === 'pl-obec')).toBeFalsy();
    });

    it('a fixed list is read as before: its order, its notes, a house the tree has no more', () => {
        const list = DataManager.getItemList('pl-pevny')!;
        expect(DataManager.liveItemList(list)).toBe(list);
        expect(itemRows({} as never, list).map(r => [r.id, r.note, r.gone])).toEqual([[H16, 'klíče u souseda', false], ['zmizela|1', '', true]]);
        expect(shown('pl-pevny')).toEqual([H16]);
        const mark = houseAlertIndex(DataManager.getData(), [], undefined, () => DataManager.getLineageIndex()).get(H16 as never)!.find(m => m.listId === 'pl-pevny');
        expect(mark).toMatchObject({ auto: false, personNote: 'klíče u souseda' });
    });

    it('people highlighted through a list of houses follow it, without a word that they are new', async () => {
        const r = research();
        const ctx = { mode: 'edit', where: 'card' } as const;
        const marked = (): string[] => [...alertIndex(DataManager.getLineageIndex(), ctx).keys()].sort();
        noteAlertsDrawn(DataManager.getData());
        const before = marked(), key = alertsKey(DataManager.getData());
        await r.read('r1', row(H16, { story: { status: 'final' } } as never));
        expect(alertsKey(DataManager.getData())).not.toBe(key);
        expect(alertsStale(DataManager.getData())).toBe(true);
        expect(r.ui.alertMarksChanged).toHaveBeenCalled();
        const now = [...listPersonIds(DataManager.getLineageIndex(), listOf(DataManager.getData(), 'pl-lide'))].sort();
        expect(marked()).toEqual(now);
        expect(now).not.toEqual(before);
        expect(r.ui.showToast).not.toHaveBeenCalled();
    });

    it('showing stores and marks nothing; the next save stores what changed, a save without a change leaves the lists', async () => {
        const r = research();
        const saved = vi.spyOn(TreeManager, 'saveTreeData');
        const was = JSON.stringify(DataManager.getData()), rev = DataManager.getRevision();
        const fixed = DataManager.getItemList('pl-pevny');
        await r.read('r1', row(H16, { story: { status: 'final' } } as never));
        // The research's records (A…) are written to fixed lists alone, as before.
        expect(DataManager.refreshItemLists({ houses: [{ key: M8, id: 'A0008' }] as never })).toBe(false);
        expect(DataManager.getItemList('pl-pevny')).toBe(fixed);
        for (const id of ['pl-obec', 'pl-pribeh', 'pl-pevny']) { rowsOf(id); shown(id); }
        houseAlertIndex(DataManager.getData(), [], undefined, () => DataManager.getLineageIndex());
        expect(rowsOf('pl-pribeh')).toEqual([H16]);
        expect(saved).not.toHaveBeenCalled();
        expect(JSON.stringify(DataManager.getData())).toBe(was);
        expect(DataManager.getRevision()).toBe(rev);

        DataManager.updatePerson('hostivit' as PersonId, { firstName: 'Hostislav' } as never);
        const list = DataManager.getItemList('pl-pribeh')!;
        expect([list.houses!.map(h => h.house), list.updated]).toEqual([[H16], AT]);
        const lists = DataManager.getData().personLists;
        DataManager.updatePerson('hostivit' as PersonId, { firstName: 'Hostivít' } as never);
        expect(DataManager.getData().personLists).toBe(lists);
    });

    it('a house that begins to fit comes, one that stops goes', () => {
        DataManager.updatePerson('vratislav' as PersonId, { birthPlace: 'Bělokamen', birthAddress: 'čp. 77' } as never);
        expect(rowsOf('pl-obec')).toContain('belokamen|77');
        DataManager.updatePerson('vratislav' as PersonId, { birthAddress: 'čp. 78' } as never);
        expect(rowsOf('pl-obec')).toContain('belokamen|78');
        expect(rowsOf('pl-obec')).not.toContain('belokamen|77');
    });

    it('a house left out by its number stays left out when the number is corrected; undo takes the rule back too', () => {
        DataManager.updatePerson('vratislav' as PersonId, { birthPlace: 'Bělokamen', birthAddress: 'čp. 77' } as never);
        const without = (house: string): RuleCond => ({ ...cond('hItem', { house, houseName: 'Bělokamen čp. 77' }), not: true } as RuleCond);
        const made = DataManager.createItemList({ kind: 'houses', name: 'Bez jednoho', custom: auto(all(cond('hText', { query: 'belokamen' }), without('belokamen|77'))) as never });
        if (!made.ok) throw new Error(made.why);
        const id = made.list.id, excluded = (): unknown => (listOf(DataManager.getData(), id) as PersonList).custom!.root.items[1];
        expect(rowsOf(id)).toEqual([H16, 'belokamen|9'].filter(h => rowsOf('pl-obec').includes(h)));
        DataManager.updatePerson('vratislav' as PersonId, { birthAddress: 'čp. 78' } as never);
        expect(excluded()).toMatchObject({ not: true, p: { house: 'belokamen|78' } });
        expect(rowsOf('pl-obec')).toContain('belokamen|78');
        expect(rowsOf(id)).not.toContain('belokamen|78');
        DataManager.undo();
        expect(excluded()).toMatchObject({ not: true, p: { house: 'belokamen|77' } });
        expect(rowsOf(id)).not.toContain('belokamen|77');
    });
});

describe('the portrait of a house taken away', () => {
    it('takes the house out of the automatic list with a new time (both ways of storing); Undo brings both back', () => {
        setHouseFactsSource(() => ({ key: 'k', pictured: new Set() }));
        const d = tree();
        d.houses = { [M8]: { portrait: 'data:image/jpeg;base64,AA' }, [H16]: { portrait: 'data:image/jpeg;base64,BB' } } as never;
        d.personLists = [houses('pl-obraz', { sort: 'place', custom: auto(all(cond('hHas', { what: 'portrait', have: true }))) })];
        (DataManager as unknown as { data: StromData }).data = d;
        DataManager.setHousesUserData({ [H16]: { portrait: 'data:image/jpeg;base64,BB', name: 'U Lípy' } } as never, 'x');
        const list = (): PersonList => DataManager.getData().personLists![0];
        const ids = (): string[] => list().houses!.map(h => h.house as string).sort();
        expect([ids(), list().updated]).toEqual([[H16, M8].sort(), AT]);
        DataManager.setHousesUserData({ [M8]: undefined } as never, 'x');
        expect(ids()).toEqual([H16]);
        expect(list().updated > AT).toBe(true);
        DataManager.undo();
        expect(ids()).toEqual([H16, M8].sort());
        DataManager.setHousesUserDataQuiet({ [M8]: undefined } as never, 'x');
        expect(ids()).toEqual([H16]);
        expect(list().updated > AT).toBe(true);
    });
});
