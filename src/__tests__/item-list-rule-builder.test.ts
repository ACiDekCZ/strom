/**
 * spec 202: the rule builder of a list of houses — its catalog, editors, counts and words, what the research has not said
 * yet, loops over the kinds of lists, "Lived in the house" of a list of houses, and the dialog opened with a new and an
 * existing rule (showNewPersonList). The dialog is drawn into a stand-in for the page. Invented names only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {}, async get() { return null; }, async set() {}, async setTogether() {}, async delete() {},
        async keys() { return []; }, async getAll() { return []; }, async flush() {},
    },
}));

import { DataManager } from '../data.js';
import { setHouseFactsSource } from '../item-list-rules.js';
import type { ItemList } from '../list-kinds.js';
import { evalNode } from '../person-list-rules.js';
import { setLanguage, strings } from '../strings.js';
import { TreeRenderer } from '../renderer.js';
import type { CustomRule, HouseId, PersonId, PersonList, RuleCond, RuleGroup, StromData } from '../types.js';
import { houseHasChoices } from '../ui/item-list-rule-houses.js';
import {
    newRuleCond, ruleCatalog, ruleCondEditor, ruleCondsOffered, ruleCondStart, type RuleEditorCtx, type RulePickRow,
} from '../ui/person-list-rule-editors.js';
import { newRuleBuilder, personListRuleMethods, ruleBuilderBlock, ruleBuilderCounts, ruleBuilderCountsNow, ruleBuilderKnown } from '../ui/person-list-rule-ui.js';
import { personListNewMethods } from '../ui/person-list-new-ui.js';
import { itemListDetailHtml, itemListMeta, itemRows, type ItemDetailState } from '../ui/item-lists-ui.js';
import { itemListTargets } from '../ui/item-list-add.js';
import { itemRuleRows } from '../ui/person-list-hooks.js';
import { STROM_DATA_VERSION } from '../version.js';
import { village } from './helpers/house-village-fixture.js';

const H16 = 'belokamen|16' as HouseId;
const cond = (c: string, p: object, not = false): RuleCond => ({ t: 'cond', c, p, ...(not ? { not: true } : {}) } as unknown as RuleCond);
const all = (...items: RuleCond[]): RuleGroup => ({ t: 'group', op: 'all', items });
const auto = (root: RuleGroup): CustomRule & { auto: boolean } => ({ v: 1, root, auto: true });
const houseList = (id: string, root: RuleGroup | null, houses: string[] = []): PersonList =>
    ({ id, kind: 'houses', name: id, dynamic: false, sort: 'place', updated: '2026-06-01', personIds: [], houses: houses.map(house => ({ house, name: house })), ...(root ? { custom: auto(root) } : {}) } as unknown as PersonList);
const peopleList = (id: string, root: RuleGroup | null, personIds: string[] = []): PersonList =>
    ({ id, name: id, dynamic: false, sort: 'manual', updated: '2026-06-01', personIds, ...(root ? { custom: auto(root) } : {}) } as unknown as PersonList);

/** The open tree: the village with these lists. */
function open(lists: PersonList[] = [], data: StromData = village()): void {
    (DataManager as unknown as { data: StromData }).data = { ...data, version: STROM_DATA_VERSION, personLists: lists };
}
const index = () => DataManager.getLineageIndex();

function fakeCtx(listId: string | null = null) {
    const updates: RuleCond[] = [];
    const menus: Array<{ rows: RulePickRow[]; pick: (id: string) => void }> = [];
    const ctx: RuleEditorCtx = {
        path: '0', index: index(), focusId: 'hostivit' as PersonId, host: null, listId, key: name => `0:${name}`,
        update: c => { updates.push(c); },
        menu: (_a, _t, rows, pick) => { menus.push({ rows, pick }); },
        pickPerson: (_a, _s, pick) => pick('lubor' as PersonId),
    };
    return { ctx, updates, menus };
}
const ctl = (pc: string, value = '', v?: string) =>
    ({ dataset: { pc, ...(v !== undefined ? { v } : {}) }, value, checked: false, nextElementSibling: null }) as unknown as HTMLInputElement;
const editor = (c: RuleCond) => ruleCondEditor(c.c)! as unknown as {
    paramsHtml(c: RuleCond, x: RuleEditorCtx): string; hint?(c: RuleCond, x: RuleEditorCtx): string; hintHtml?(c: RuleCond, x: RuleEditorCtx): string;
    input(c: RuleCond, el: HTMLInputElement, x: RuleEditorCtx): object | null; click(c: RuleCond, el: HTMLElement, x: RuleEditorCtx): void;
};

/** A stand-in for the page: what the dialog draws, and the parts it writes to. */
function fakePage() {
    const parts = new Map<string, { textContent: string; innerHTML: string; disabled: boolean; hidden: boolean }>();
    const part = (sel: string) => {
        let p = parts.get(sel);
        if (!p) parts.set(sel, p = { textContent: '', innerHTML: '', disabled: false, hidden: false, classList: { toggle() {} }, setAttribute() {}, removeAttribute() {}, scrollTo() {}, scrollTop: 0 } as never);
        return p!;
    };
    const modal = {
        innerHTML: '', classList: { toggle() {} }, contains: () => false,
        querySelector: (sel: string) => (sel === '.pln-total' || sel.includes('"create"') ? part(sel) : null),
    };
    let shown = false;
    const overlay = { classList: {}, addEventListener() {}, querySelector: () => null, remove() { shown = false; } };
    vi.stubGlobal('document', {
        activeElement: null, createElement: () => overlay, body: { appendChild() { shown = true; } },
        querySelector: (sel: string) => (shown && sel.endsWith('.pln-modal') ? modal : null),
        getElementById: () => (shown ? overlay : null),
    });
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('HTMLInputElement', class {});
    const ui = {
        ...personListRuleMethods, ...personListNewMethods, dialogStack: [] as string[],
        clearDialogStack() {}, pushDialog() {}, isPersonListsOpen: () => false, newListAgentReset() {}, listAgentGate: () => null, showPersonLists: vi.fn(), showToast: vi.fn(),
        closeRuleMenu: () => false, activeResearchId: () => null,
    };
    return { ui: ui as unknown as typeof personListNewMethods & typeof ui, modal, total: () => part('.pln-total').textContent, isOpen: () => shown };
}

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00Z') });
    setLanguage('en');
    vi.stubGlobal('document', { querySelector: () => null, getElementById: () => null, querySelectorAll: () => [] });
    vi.spyOn(TreeRenderer, 'getFocusPersonId').mockReturnValue('hostivit' as PersonId);
    open();
});
afterEach(() => { setHouseFactsSource(null); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the catalog of a rule of houses', () => {
    const rows = (domain?: 'houses' | 'media') => ruleCatalog(index(), domain).map(x => (x.v ? `${x.c}:${x.v}` : x.c));

    it('has the conditions of houses only, in the order of their groups; people never see them', () => {
        open([houseList('kept', null, [H16])]);
        expect(rows('houses')).toEqual([
            'hPeople:rod', 'hPeople:list', 'hPeople:person', 'hMarriedIn', 'hHas', 'hHistory', 'hCount', 'hNear', 'hYears', 'hItem', 'hList', 'hText',
        ]);
        expect(rows().some(c => /^h[A-Z]/.test(c) && c !== 'hasHouse')).toBe(false);
        expect(rows('media')).toEqual([]);
    });

    it('leaves out another list without one, and everything without houses', () => {
        expect(rows('houses')).not.toContain('hList');
        open([], { ...village(), persons: {}, partnerships: {} });
        expect(rows('houses')).toEqual([]);
    });

    it('"Lived in the house" is one row for a house and a list of houses', () => {
        expect(rows()).toContain('livedInHouse');
        expect(rows()).not.toContain('livedInHouseList');
        expect(ruleCondsOffered(index()).has('livedInHouseList')).toBe(true);
    });

    it('a new condition starts by its form', () => {
        const at = { index: index(), focusId: 'hostivit' as PersonId };
        expect(newRuleCond('hPeople', at, 'person')!.p).toMatchObject({ by: 'person', personId: 'hostivit' });
        const byList = newRuleCond('hPeople', at, 'list')!;
        expect(byList.p).toEqual({ by: 'list', listId: '', listName: '' });
        expect(ruleCondStart(byList)).toMatchObject({ firstControl: 'list', openOnAdd: true });
        expect((newRuleCond('hPeople', at, 'rod')!.p as { rodIds: string[] }).rodIds).toHaveLength(1);
        expect(ruleCondStart(newRuleCond('hCount', at)!).openOnAdd).toBeUndefined();
    });
});

describe('the editors of the conditions of houses', () => {
    it('another line or person keeps the number of people and the years', () => {
        const { ctx, updates } = fakeCtx();
        const c = cond('hPeople', { by: 'person', personId: 'hostivit', personName: 'x', min: 2, years: { from: 1850 } }, true);
        editor(c).click(c, ctl('person'), ctx);
        expect(updates[0]).toMatchObject({ not: true, p: { by: 'person', personId: 'lubor', min: 2, years: { from: 1850 } } });
    });

    it('the number of people and the years: under a link, 1 and empty are not stored, a wrong number is', () => {
        const { ctx, updates } = fakeCtx();
        const c = cond('hPeople', { by: 'person', personId: 'dobromil', personName: 'x' });
        const e = editor(c);
        expect(e.paramsHtml(c, ctx)).not.toContain('data-pc="min"');
        expect(e.hintHtml!(c, ctx)).toContain(strings.lists.rules.peopleMore);
        e.click(c, ctl('more'), ctx);
        expect(updates).toEqual([c]);
        expect(e.paramsHtml(c, ctx)).toContain('data-pc="min"');
        expect(e.hintHtml!(c, ctx)).toContain(strings.lists.rules.peopleLess);
        expect(e.input(c, ctl('min', '3'), ctx)).toMatchObject({ min: 3 });
        expect(e.input({ ...c, p: { ...c.p, min: 3 } } as RuleCond, ctl('min', '1'), ctx)).not.toHaveProperty('min');
        expect(e.input(c, ctl('min', '0'), ctx)).toMatchObject({ min: NaN });
        const dated = { ...c, p: { ...c.p, years: { from: 1850 } } } as RuleCond;
        expect(e.hintHtml!(dated, ctx)).toBe('');
        expect(e.input(dated, ctl('from', ''), ctx)).not.toHaveProperty('years');
    });

    it('the towns with houses come first, with their houses', () => {
        const { ctx, menus, updates } = fakeCtx();
        const c = cond('hNear', { placeKey: '', placeName: '', km: 0 });
        editor(c).click(c, ctl('place'), ctx);
        expect(menus[0]!.rows.map(r => [r.label, r.value])).toEqual([['Bělokamen', '1 house'], ['Mlýnkovice', '1 house'], ['Zálesí', '1 person']]);
        menus[0]!.pick('belokamen');
        expect(updates[0]!.p).toEqual({ placeKey: 'belokamen', placeName: 'Bělokamen', km: 0 });
    });

    it('a house by number and town, and the facts of the research only in a research tree', () => {
        const { ctx, menus, updates } = fakeCtx();
        const c = cond('hItem', { house: '', houseName: '' });
        editor(c).click(c, ctl('house'), ctx);
        expect(menus[0]!.rows.map(r => r.id)).toContain(H16);
        menus[0]!.pick(H16);
        expect(updates[0]!.p).toMatchObject({ house: H16 });
        expect(houseHasChoices(false)).toEqual(['portrait', 'location', 'name']);
        expect(houseHasChoices(false, 'story')).toContain('story');
        expect(houseHasChoices(true)).toEqual(['portrait', 'location', 'name', 'story', 'research']);
    });
});

describe('loops over the kinds of lists', () => {
    const lists = (): PersonList[] => [
        peopleList('Dwellers', all(cond('livedInHouseList', { listId: 'Farms', listName: 'Farms' }))),
        houseList('Farms', all(cond('hHistory', {}))), houseList('Mills', null, [H16]),
    ];

    it('a list of people that leads back to the houses is off, with the path', () => {
        open(lists());
        const { ctx, menus } = fakeCtx('Farms');
        const c = cond('hPeople', { by: 'list', listId: '', listName: '' });
        editor(c).click(c, ctl('list'), ctx);
        const why = strings.lists.rules.cycle('Farms → Dwellers → Farms');
        expect(menus[0]!.rows.find(r => r.id === 'Dwellers')).toMatchObject({ disabled: true, why, sub: why });
        const st = newRuleBuilder(all(cond('hPeople', { by: 'list', listId: 'Dwellers', listName: 'Dwellers' })), 'Farms', null, 'houses');
        expect(ruleBuilderBlock(st)).toBe(strings.lists.rules.cantSave);
        const ui = fakePage().ui;
        ui.ruleBuilderAttach(st, { changed() {} });
        expect(ui.ruleBuilderHtml()).toContain(why);
        ui.ruleBuilderDetach();
    });

    it('a list of houses that leads back to the people is off in "Lived in the house"', () => {
        open([lists()[0]!, houseList('Farms', all(cond('hPeople', { by: 'list', listId: 'Dwellers', listName: '' }))), lists()[2]!]);
        const { ctx, menus } = fakeCtx('Dwellers');
        const c = cond('livedInHouse', { house: '', houseName: '' });
        editor(c).click(c, ctl('place'), ctx);
        expect(menus[0]!.rows.find(r => r.id === 'list:Farms')).toMatchObject({ disabled: true });
        expect(menus[0]!.rows.find(r => r.id === 'list:Mills')!.disabled).toBeUndefined();
    });
});

describe('"Lived in the house" of a list of houses', () => {
    it('offers the lists over the houses; the choice changes the condition both ways and keeps the years', () => {
        open([houseList('Mills', null, [H16])]);
        const { ctx, updates, menus } = fakeCtx();
        const one = cond('livedInHouse', { house: H16, houseName: 'x', years: { from: 1860 } }, true);
        editor(one).click(one, ctl('place'), ctx);
        expect(menus[0]!.rows[0]).toMatchObject({ id: 'list:Mills', head: strings.lists.rules.pick.fromHouseList, value: '1 house' });
        expect(menus[0]!.rows[1]).toMatchObject({ head: strings.lists.rules.pick.oneHouse });
        menus[0]!.pick('list:Mills');
        const many = updates[0]!;
        expect(many).toEqual(cond('livedInHouseList', { listId: 'Mills', listName: 'Mills', years: { from: 1860 } }));
        expect(editor(many).paramsHtml(many, ctx)).toMatch(/data-pc="list" data-key="0:place"/);
        expect(editor(many).hint!(many, ctx)).toBe(strings.houses.integration.rulePreview(evalNode(index(), many).size));
        editor(many).click(many, ctl('list'), ctx);
        menus[1]!.pick(H16);
        expect(updates[1]).toMatchObject({ c: 'livedInHouse', p: { house: H16, years: { from: 1860 } } });
    });

    it('is as before without a list of houses', () => {
        const { ctx, menus } = fakeCtx();
        const c = cond('livedInHouse', { house: '', houseName: '' });
        editor(c).click(c, ctl('place'), ctx);
        expect(menus[0]!.rows.every(r => !r.head && !r.id.startsWith('list:'))).toBe(true);
    });
});

describe('counts and words', () => {
    const drawn = (root: RuleGroup): { html: string; st: ReturnType<typeof newRuleBuilder> } => {
        const { ui } = fakePage();
        const st = newRuleBuilder(root, null, null, 'houses');
        ui.ruleBuilderAttach(st, { changed() {} });
        const html = ui.ruleBuilderHtml();
        ui.ruleBuilderDetach();
        return { html, st };
    };

    it('are of houses; what is missing is said by its kind', () => {
        const { html } = drawn(all(cond('hHistory', {}), cond('hItem', { house: '', houseName: '' }), cond('hPeople', { by: 'rod', rodIds: [], rodName: '' })));
        expect(html).toMatch(/plr-k">2 houses</);
        expect(html).toContain(strings.lists.rules.fill.house);
        expect(html).toContain(strings.lists.rules.fill.rod);
        expect(html).not.toMatch(/\d (person|people)</);
    });

    it('what the research has not said yet has no count, never "0"; once it is said, it is counted', () => {
        const root = all(cond('hHas', { what: 'story', have: true }), cond('hHistory', {}));
        const { html, st } = drawn(root);
        expect(ruleBuilderKnown(st)).toBe(false);
        expect(ruleBuilderBlock(st)).toBeNull();
        expect(html).toContain('plr-k">–<');
        expect(html).toContain(strings.lists.rules.unknownHint);
        expect(html).not.toContain('0 houses');
        expect(html).not.toContain(strings.lists.rules.zeroHere);
        expect(ruleBuilderCounts(st).nodes.get('1')).toBe(2);
        setHouseFactsSource(() => ({ key: 'k1', story: new Set([H16]), research: new Set() }));
        expect(ruleBuilderCountsNow(st)).toMatchObject({ total: 1 });
        expect(ruleBuilderKnown(st)).toBe(true);
        expect(drawn(root).html).not.toContain(strings.lists.rules.unknownHint);
    });

    it('the rule of people is counted in people as ever', () => {
        const { ui } = fakePage();
        ui.ruleBuilderAttach(newRuleBuilder(all(cond('livedInHouse', { house: H16, houseName: '' })), null), { changed() {} });
        expect(ui.ruleBuilderHtml()).toMatch(/plr-k">\d+ people</);
        ui.ruleBuilderDetach();
    });
});

describe('the dialog opened with a rule of a list of houses', () => {
    const stored = (id: string): ItemList => DataManager.getItemList(id)!;

    it('a new one: the builder of houses without what is of people, saved as an automatic list', () => {
        const page = fakePage();
        const saved = vi.fn();
        page.ui.showNewPersonList({ kind: 'houses', custom: all(cond('hHistory', {})), name: 'Old farms', openLists: false, onSaved: saved });
        const { rules, items } = strings.lists;
        expect(page.modal.innerHTML).toContain(items.newTitle.houses);
        expect(page.modal.innerHTML).toContain(items.keepOn.houses);
        for (const no of ['data-act="templates"', 'data-act="by"', 'data-act="show-tree"', 'data-kind="people"']) expect(page.modal.innerHTML).not.toContain(no);
        expect(page.total()).toBe(rules.matchN.houses(2));
        page.ui.saveNewPersonList();
        const list = saved.mock.calls[0]![0] as ItemList;
        expect(stored(list.id)).toMatchObject({ kind: 'houses', name: 'Old farms', custom: { auto: true, root: all(cond('hHistory', {})) } });
        expect(stored(list.id).houses!.map(h => h.house).sort()).toEqual([H16, 'mlynkovice|8']);
        expect(page.isOpen()).toBe(false);
    });

    it('an existing one: its rule, saved into it; the same rule changes nothing', () => {
        open([houseList('Farms', all(cond('hHistory', {})))]);
        const page = fakePage();
        page.ui.showNewPersonList({ listId: 'Farms', openLists: false });
        expect(page.modal.innerHTML).toContain(strings.lists.rules.h.cond.hHistory);
        const before = JSON.stringify(stored('Farms'));
        page.ui.saveNewPersonList();
        expect(JSON.stringify(stored('Farms'))).toBe(before);
        page.ui.showNewPersonList({ listId: 'Farms', openLists: false });
        page.ui.ruleBuilderSet(all(cond('hText', { query: 'mlynk' })), null);
        page.ui.saveNewPersonList();
        expect(stored('Farms').custom!.root).toEqual(all(cond('hText', { query: 'mlynk' })));
        expect(stored('Farms').houses!.map(h => h.house)).toEqual(['mlynkovice|8']);
    });

    it('nothing matches, or it is not known: said differently; a fixed list cannot be made of the unknown', () => {
        const page = fakePage();
        page.ui.showNewPersonList({ kind: 'houses', custom: all(cond('hText', { query: 'nowhere' })), name: 'A' });
        expect(page.total()).toBe(strings.lists.rules.nobodyN.houses);
        page.ui.showNewPersonList({ kind: 'houses', custom: all(cond('hHas', { what: 'research', have: false })), name: 'B', dynamic: false });
        expect(page.total()).toBe(strings.lists.rules.unknownNow);
        page.ui.saveNewPersonList();
        expect(page.ui.showToast).toHaveBeenCalledWith(strings.lists.items.ruleOffline, undefined, expect.objectContaining({ kind: 'over-dialog' }));
        expect(page.isOpen()).toBe(true);
        expect(DataManager.getItemLists('houses')).toEqual([]);
        page.ui.closeNewPersonList(false);
    });

    it('a list of files has no rule to edit', () => {
        open([{ ...houseList('Papers', null), kind: 'media', houses: undefined, media: [] } as unknown as PersonList]);
        const page = fakePage();
        page.ui.showNewPersonList({ listId: 'Papers' });
        expect(page.isOpen()).toBe(false);
    });
});

describe('New list of houses: its tiles', () => {
    const tile = (html: string, opt: string): string => html.split('<div class="pln-opt ').find(x => x.includes(`data-opt="${opt}"`)) ?? '';
    const opened = (lists: PersonList[] = [peopleList('Kin', null, ['hostivit'])], data?: StromData) => {
        open(lists, data);
        const page = fakePage();
        page.ui.showNewPersonList({ kind: 'houses', openLists: false });
        return page;
    };

    it('Empty is chosen, the others have their houses counted; files have a name only', () => {
        const page = opened();
        const t = strings.lists.items;
        for (const word of [t.tile.emptySub.houses, t.tile.rod.houses, t.tile.list.houses, t.tile.pic]) expect(page.modal.innerHTML).toContain(word);
        expect(tile(page.modal.innerHTML, 'empty')).toContain('checked');
        for (const opt of ['iRod', 'iList', 'iPic']) expect(tile(page.modal.innerHTML, opt)).toMatch(/class="pln-count"[^>]*>\d+ houses?</);
        for (const no of ['data-act="templates"', 'data-opt="agent"', 'data-opt="ancestors"']) expect(page.modal.innerHTML).not.toContain(no);
        expect(page.modal.innerHTML).toContain(t.keepOff.houses);
        page.ui.setNewPersonListKind('media');
        expect(page.modal.innerHTML).toContain(t.empty.media);
        expect(page.modal.innerHTML).not.toContain('pln-opt ');
        expect(page.modal.innerHTML).not.toContain('data-act="keep"');
        page.ui.closeNewPersonList(false);
    });

    it('a list of people only where there is one; without houses only Empty', () => {
        const page = opened([]);
        expect(page.modal.innerHTML).not.toContain('data-opt="iList"');
        page.ui.closeNewPersonList(false);
        const bare = opened([], { persons: {}, partnerships: {} } as unknown as StromData);
        expect(bare.modal.innerHTML).toContain('data-opt="empty"');
        expect(bare.modal.innerHTML).not.toMatch(/data-opt="(iRod|iPic|custom)"/);
        bare.ui.closeNewPersonList(false);
    });

    it('a tile gives the name and the rule: fixed with the houses of now, or automatic', () => {
        for (const keep of [false, true]) {
            const page = opened();
            const st = page.ui;
            st.setNewPersonListOpt('iList');
            expect(page.modal.innerHTML).toContain(strings.lists.items.autoName.list.houses('Kin'));
            if (keep) st.onNewPersonListClick({ target: keepSwitch() } as unknown as MouseEvent);
            st.saveNewPersonList();
            const list = DataManager.getItemLists('houses')[0]!;
            expect(list.name).toBe(strings.lists.items.autoName.list.houses('Kin'));
            expect(list.custom).toEqual({ v: 1, auto: keep, root: all(cond('hPeople', { by: 'list', listId: 'Kin', listName: 'Kin' })) });
            expect(list.houses!.length).toBeGreaterThan(0);
        }
    });

    it('Empty has no rule, as before', () => {
        const page = opened();
        page.ui.onNewPersonListInput({ target: { id: 'pln-name', value: 'By hand', dataset: {}, classList: { contains: () => false }, closest: () => null } } as unknown as Event);
        page.ui.saveNewPersonList();
        const list = DataManager.getItemLists('houses')[0]!;
        expect(list).toMatchObject({ name: 'By hand', houses: [] });
        expect(list.custom).toBeUndefined();
    });

    it('each kind keeps its own choice: nothing is lost, nothing of one goes to the other', () => {
        const page = opened();
        page.ui.setNewPersonListOpt('iPic');
        page.ui.setNewPersonListOpt('custom');
        const { rules, new: n, items } = strings.lists;
        expect(page.modal.innerHTML).toContain(rules.h.cond.hHas);
        page.ui.setNewPersonListKind('people');
        expect(page.modal.innerHTML).toContain(n.anc);
        page.ui.setNewPersonListOpt('custom');
        expect(page.modal.innerHTML).not.toContain(rules.h.cond.hHas);
        page.ui.setNewPersonListKind('houses');
        expect(page.modal.innerHTML).toContain(rules.h.cond.hHas);
        expect(page.total()).toBe(rules.nobodyN.houses);
        page.ui.setNewPersonListOpt('iPic');
        expect(page.modal.innerHTML).toContain(items.autoName.pic);
        page.ui.closeNewPersonList(false);
    });
});

const keepSwitch = () => {
    const el = { dataset: { act: 'keep' }, getAttribute: () => null } as Record<string, unknown>;
    el.closest = (sel: string) => (sel === '[data-act]' ? el : null);
    return el;
};

describe('an automatic list of houses in the window Lists', () => {
    const H = 'belokamen|16';
    const unknownRule = { v: 9, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'hSomethingNew', p: {} }] } };
    const st: ItemDetailState = {
        ro: false, narrow: false, nameRow: acts => acts, ruleRow: '<p>RULE</p>', ruleNote: '', editRule: '<button>EDIT</button>', menuOpen: false, sortOpen: false,
        symOpen: false, uaOpen: false, noteDraft: null, menuRow: null, noteEdit: null, focusRow: null,
    };
    const get = (id: string): ItemList => DataManager.getItemList(id)!;
    const uiOf = (over: object = {}) => ({ showToast: vi.fn(), showConfirm: vi.fn(() => Promise.resolve(true)), showNewPersonList: vi.fn(), ...over });
    const rowsOf = (list: ItemList) => itemRows({} as never, list);
    const run = (ui: object, list: ItemList, id: string) => itemRuleRows(ui as never, list).find(r => r.id === id)!.run();

    it('the overview says how many and that it is automatic; what is missing after it', () => {
        open([houseList('A', all(cond('hHistory', {}))), houseList('B', all(cond('hList', { listId: 'gone', listName: 'Old mills' })))]);
        expect(itemListMeta(get('A'), rowsOf(get('A')))).toBe('Houses · 2 · automatic');
        expect(itemListMeta(get('B'), rowsOf(get('B')))).toBe(`Houses · 0 · automatic · ${strings.lists.rules.missingRef.list}`);
    });

    it('the detail: the rule fills it, the rows only open', () => {
        open([houseList('A', all(cond('hHistory', {})))]);
        const html = itemListDetailHtml(get('A'), rowsOf(get('A')), st);
        for (const word of [strings.lists.items.badgeAuto.houses, strings.lists.autoInfo, 'RULE', 'role="listitem"']) expect(html).toContain(word);
        for (const no of ['pl-handle', 'pl-person-dots', 'class="pl-x"', 'EDIT']) expect(html).not.toContain(no);
    });

    it('nothing matches: said, with Edit rule…', () => {
        open([houseList('A', all(cond('hText', { query: 'nowhere' })))]);
        const html = itemListDetailHtml(get('A'), rowsOf(get('A')), st);
        expect(html).toContain(strings.lists.items.emptyAuto.houses);
        expect(html).toContain('EDIT');
    });

    it('what only the research knows, not said yet: the last content, and never "no house" nor 0', () => {
        const root = all(cond('hHas', { what: 'research', have: true }));
        open([houseList('Last', root, [H]), houseList('None', root)]);
        const { items, rules } = strings.lists;
        expect(itemListDetailHtml(get('Last'), rowsOf(get('Last')), st)).toContain(items.offline);
        expect(itemListMeta(get('Last'), rowsOf(get('Last')))).toBe('Houses · 1 · automatic');
        expect(itemListMeta(get('None'), rowsOf(get('None')))).toBe('Houses · – · automatic');
        const none = itemListDetailHtml(get('None'), rowsOf(get('None')), st);
        expect(none).toContain(rules.unknownNow);
        expect(none).not.toContain(items.emptyAuto.houses);
        expect(none.replace(/<[^>]*>/g, ' ')).not.toMatch(/\b0\b/);
    });

    it('a rule of a newer app: its last content to read, nothing goes in or out by hand', () => {
        open([{ ...houseList('N', null, [H]), customUnknown: unknownRule } as unknown as PersonList]);
        const html = itemListDetailHtml(get('N'), rowsOf(get('N')), st);
        expect(html).toContain(strings.lists.items.newerRule);
        expect(html).not.toContain('class="pl-x"');
        expect(itemRuleRows({} as never, get('N'))).toEqual([]);
        const before = JSON.stringify(get('N'));
        DataManager.addToItemList('N', [{ house: 'mlynkovice|8' as HouseId, name: 'x' }]);
        DataManager.removeFromItemList('N', [H]);
        DataManager.setItemListNote('N', [H], 'note');
        expect(JSON.stringify(get('N'))).toBe(before);
    });

    it('"Add to list…" offers only the lists filled by hand', () => {
        open([houseList('Auto', all(cond('hHistory', {}))), houseList('Hand', null), { ...houseList('N', null), customUnknown: unknownRule } as unknown as PersonList]);
        expect(itemListTargets('houses').lists.map(l => l.id)).toEqual(['Hand']);
    });

    it('⋯: Freeze, then Keep by the rule, asked when something by hand would go; a list without a rule has neither', async () => {
        open([houseList('A', all(cond('hHistory', {}))), houseList('Plain', null)]);
        expect(itemRuleRows({} as never, get('Plain'))).toEqual([]);
        expect(itemRuleRows({} as never, get('A')).map(r => r.id)).toEqual(['add-condition', 'freeze']);
        const ui = uiOf();
        run(ui, get('A'), 'freeze');
        expect(get('A').custom!.auto).toBe(false);
        expect(itemRuleRows({} as never, get('A')).map(r => r.id)).toEqual(['add-condition', 'keep-by-rule']);
        DataManager.setItemListNote('A', [H], 'roof');
        run(ui, get('A'), 'keep-by-rule');
        expect(ui.showConfirm).toHaveBeenCalledWith(strings.lists.items.keepConfirm.houses(0, true, false), expect.anything(), expect.anything());
        await Promise.resolve();
        expect(get('A').custom!.auto).toBe(true);
    });

    it('Keep by the rule waits for what only the research knows', () => {
        open([{ ...houseList('A', null, [H]), custom: { v: 1, auto: false, root: all(cond('hHas', { what: 'research', have: true })) } } as unknown as PersonList]);
        const ui = uiOf();
        run(ui, get('A'), 'keep-by-rule');
        expect(ui.showToast).toHaveBeenCalledWith(strings.lists.items.ruleOffline);
        expect(get('A').custom!.auto).toBe(false);
    });
});
