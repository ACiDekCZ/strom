/**
 * spec 202: the rule builder of a list of materials — its catalog, editors, counts and words, what is not known of the
 * files yet, a loop over the lists of houses, and the tiles of New list. Invented names only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {}, async get() { return null; }, async set() {}, async setTogether() {}, async delete() {},
        async heldKeys(store: string, ids: string[]): Promise<Set<string>> {
            const all = new Set<string>(await (this as unknown as { keys(s: string): Promise<string[]> }).keys(store));
            return new Set(ids.filter(id => all.has(id)));
        },
        async keys() { return []; }, async getAll() { return []; }, async flush() {},
    },
}));

import { DataManager } from '../data.js';
import { mediaFactsOf, mediaFactsText } from '../item-list-media-files.js';
import { setMediaFilesSource } from '../item-list-rules-media.js';
import type { ItemList } from '../list-kinds.js';
import { overviewItems } from '../materials-overview.js';
import type { MaterialList } from '../materials.js';
import { TreeRenderer } from '../renderer.js';
import { setLanguage, strings } from '../strings.js';
import type { CustomRule, HouseId, PersonId, PersonList, RuleCond, RuleGroup, StromData } from '../types.js';
import { newRuleCond, ruleCatalog, ruleCondsOffered, ruleCondStart } from '../ui/person-list-rule-editors.js';
import { newRuleBuilder, ruleBuilderBlock, ruleBuilderCountsNow, ruleBuilderKnown } from '../ui/person-list-rule-ui.js';
import { STROM_DATA_VERSION } from '../version.js';
import { village } from './helpers/house-village-fixture.js';
import { ctl, editor, fakeCtx, fakePage, keepSwitch } from './helpers/rule-builder-page.js';

const H9 = 'belokamen|9' as HouseId;
const H16 = 'belokamen|16' as HouseId;
const cond = (c: string, p: object, not = false): RuleCond => ({ t: 'cond', c, p, ...(not ? { not: true } : {}) } as unknown as RuleCond);
const all = (...items: RuleCond[]): RuleGroup => ({ t: 'group', op: 'all', items });
const auto = (root: RuleGroup): CustomRule & { auto: boolean } => ({ v: 1, root, auto: true });
const list = (id: string, kind: 'people' | 'houses' | 'media', root: RuleGroup | null, more: object = {}): PersonList => ({
    id, name: id, dynamic: false, sort: kind === 'media' ? 'date' : 'manual', updated: '2026-06-01', personIds: [],
    ...(kind === 'people' ? {} : { kind, [kind]: [] }), ...(root ? { custom: auto(root) } : {}), ...more,
} as unknown as PersonList);
const KIN = list('Kin', 'people', null, { personIds: ['hostivit'] });
const sha = (c: string): string => c.repeat(64);

/** A letter, a photo of a batch and of a house (twice the same content), a hidden file, a dated page. */
const MATERIAL = {
    files: [
        { id: 'I1', name: 'dopis.jpg', title: 'Dopis z Bělokamene', sha: sha('1'), persons: ['P0001'], kind: 'document', date: '3 MAY 1924', at: '2026-06-14T10:00:00Z' },
        { id: 'I2', name: 'foto.jpg', sha: sha('2'), persons: [], batch: 'B1', kind: 'photo', at: '2026-01-10T10:00:00Z', houses: [{ key: H9 }] },
        { id: 'I3', name: 'foto2.jpg', sha: sha('2'), persons: [], batch: 'B1', kind: 'photo', at: '2026-01-10T10:00:00Z' },
        { id: 'I4', name: 'skryty.jpg', sha: sha('4'), persons: ['P0001'], kind: 'record', hidden: { reason: 'unrelated' } },
        { id: 'I6', name: 'volny.jpg', title: 'Volný list', sha: sha('6'), persons: [], date: '1905' },
    ],
    batches: [{ id: 'B1', name: 'Skeny z půdy', files: 2, persons: [], at: '2026-01-10T10:00:00Z' }, { id: 'B2', name: 'Album', files: 0, persons: [], at: '2026-05-10T10:00:00Z' }],
    people: {}, fetchedAt: 1,
} as unknown as MaterialList;

function open(lists: PersonList[] = [], data: StromData = village()): void {
    if (data.persons['hostivit' as PersonId]) data.persons['hostivit' as PersonId].refn = 'P0001';
    (DataManager as unknown as { data: StromData }).data = { ...data, version: STROM_DATA_VERSION, personLists: lists };
}
function files(material: Partial<MaterialList> | null, houseKeys: ReadonlyMap<HouseId, string> | null = new Map()): void {
    const full = material && { ...MATERIAL, ...material };
    const made = mediaFactsOf(overviewItems(full, [], { sourceOf: !!full }), { archive: !!full, batches: full?.batches, houseKeys });
    const facts = { ...made, key: mediaFactsText(made, !!full) };
    setMediaFilesSource(() => facts);
}
const index = () => DataManager.getLineageIndex();
const rules = () => strings.lists.rules;

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00Z') });
    setLanguage('en');
    vi.stubGlobal('document', { querySelector: () => null, getElementById: () => null, querySelectorAll: () => [] });
    vi.spyOn(TreeRenderer, 'getFocusPersonId').mockReturnValue('hostivit' as PersonId);
    open();
    files({});
});
afterEach(() => { setMediaFilesSource(null); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the catalog of a rule of materials', () => {
    const rows = () => ruleCatalog(index(), 'media').map(x => (x.v ? `${x.c}:${x.v}` : x.c));

    it('has the conditions of materials only: people, houses, the file, other', () => {
        open([KIN, list('A', 'media', null), list('B', 'media', null)]);
        expect(rows()).toEqual([
            'mPeople:rod', 'mPeople:list', 'mPeople:person', 'mNoPerson', 'mHouse', 'mKind', 'mBatch', 'mYears', 'mAdded', 'mItem', 'mList', 'mText',
        ]);
        expect([...new Set(ruleCatalog(index(), 'media').map(x => x.group))].map(g => (rules().m.head as Record<string, string>)[g])).toEqual(['People', 'Houses', 'File', 'Other']);
        expect(ruleCatalog(index()).some(x => /^m[A-Z]/.test(x.c))).toBe(false);
        expect(ruleCatalog(index(), 'houses').some(x => /^m[A-Z]/.test(x.c))).toBe(false);
    });

    it('another list from two of them; a batch and a house only where the research has them', () => {
        open([list('A', 'media', null)]);
        expect(rows()).not.toContain('mList');
        files({ batches: [], files: MATERIAL.files.map(f => ({ ...f, houses: undefined })) } as Partial<MaterialList>);
        expect(rows()).not.toContain('mBatch');
        expect(rows()).not.toContain('mHouse');
        expect(rows()).not.toContain('mPeople:line');
    });

    it('a tree without a material offers nothing, a hidden one is none; not known yet is not "none"', () => {
        files(null);
        expect(rows()).toEqual([]);
        files({ files: MATERIAL.files.filter(f => f.id === 'I4') });
        expect(rows()).toEqual([]);
        setMediaFilesSource(() => null);
        expect(rows()).toContain('mKind');
        expect(rows()).not.toContain('mHouse');
    });

    it('every condition has its words in the catalog', () => {
        const m = rules().m;
        for (const c of ruleCondsOffered(index(), 'media')) if (c !== 'mPeople') expect([c, c in m.cond, c in m.sub]).toEqual([c, true, true]);
        expect(Object.keys(m.peopleSub)).toEqual(Object.keys(m.people));
    });

    it('the kinds are called in the catalog as in their choice', () => {
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            setLanguage(lang);
            const { photo, document, record } = strings.materials.kind;
            expect(strings.lists.rules.m.sub.mKind.toLowerCase()).toBe(`${photo}, ${document}, ${record}, …`.toLowerCase());
        }
    });

    it('a new condition starts by its form', () => {
        const at = { index: index(), focusId: 'hostivit' as PersonId };
        expect(newRuleCond('mPeople', at, 'person')!.p).toEqual({ by: 'person', personId: 'hostivit', personName: 'Hostivít Prouzal' });
        expect(ruleCondStart(newRuleCond('mPeople', at, 'list')!)).toMatchObject({ firstControl: 'list', openOnAdd: true });
        for (const c of ['mHouse', 'mKind', 'mBatch', 'mItem'] as const) expect(ruleCondStart(newRuleCond(c, at)!).openOnAdd).toBe(true);
        expect(newRuleCond('mAdded', at)!.p).toEqual({ days: 7 });
    });
});

describe('the editors of the conditions of materials', () => {
    const pick = (c: RuleCond, pc: string, ids: string[], listId: string | null = null) => {
        const at = fakeCtx(listId);
        editor(c).click(c, ctl(pc), at.ctx);
        for (const id of ids) at.menus[0]!.pick(id);
        return { rows: at.menus[0]!.rows, updates: at.updates, close: at.menus[0]!.close };
    };

    it('of a person or a list: without a number of people and years', () => {
        const c = cond('mPeople', { by: 'person', personId: 'hostivit', personName: 'x' }, true);
        const { ctx, updates } = fakeCtx();
        editor(c).click(c, ctl('person'), ctx);
        expect(updates[0]).toEqual({ ...c, p: { by: 'person', personId: 'lubor', personName: 'Lubor Prouzal' } });
        expect(editor(c).paramsHtml(c, ctx)).not.toMatch(/data-pc="(min|from)"/);
        expect(editor(c).hint!(c, ctx)).toBe('');
    });

    it('belongs to a house: the lists of houses first, any house, then the houses', () => {
        open([list('Mills', 'houses', null, { houses: [{ house: H16 }] })]);
        const c = cond('mHouse', { by: 'house', house: '', houseName: '' });
        const { rows, updates } = pick(c, 'house', ['list:Mills', 'any', `house:${H16}`]);
        expect(rows[0]).toMatchObject({ id: 'list:Mills', head: rules().pick.fromHouseList, value: '1 house' });
        expect(rows[1]).toMatchObject({ id: 'any', sep: true });
        expect(rows[2]!.head).toBe(rules().pick.oneHouse);
        expect(rows.find(r => r.id === `house:${H16}`)!.value).toMatch(/^\d+ people$/);
        expect(updates.map(u => u.p)).toEqual([
            { by: 'list', listId: 'Mills', listName: 'Mills' }, { by: 'any' }, { by: 'house', house: H16, houseName: rows.find(r => r.id === `house:${H16}`)!.label },
        ]);
    });

    it('a list of houses that leads back here is off, with the path', () => {
        open([
            list('Papers', 'media', all(cond('mText', { query: 'a' }))),
            list('Farms', 'houses', all(cond('hList', { listId: 'Loop', listName: 'Loop' }))),
            list('Loop', 'houses', all(cond('hList', { listId: 'Farms', listName: 'Farms' }))),
            list('Other', 'media', all(cond('mList', { listId: 'Papers', listName: 'Papers' }))),
        ]);
        const why = rules().cycle('Papers → Other → Papers');
        expect(pick(cond('mList', { listId: '', listName: '' }), 'list', [], 'Papers').rows).toEqual([expect.objectContaining({ id: 'Other', disabled: true, why, sub: why })]);
        const st = newRuleBuilder(all(cond('mList', { listId: 'Other', listName: 'Other' })), 'Papers', null, 'media');
        expect(ruleBuilderBlock(st)).toBe(rules().cantSave);
        const { ui } = fakePage();
        ui.ruleBuilderAttach(st, { changed() {} });
        expect(ui.ruleBuilderHtml()).toContain(why);
        ui.ruleBuilderDetach();
    });

    it('kinds: those there are, several at once, written when the choice closes', () => {
        const c = cond('mKind', { kinds: ['record'] });
        const { rows, updates, close } = pick(c, 'kinds', ['document', 'photo', 'record']);
        // The hidden record is counted nowhere; it is offered only because it was chosen.
        expect(rows.map(r => [r.id, r.value, r.checked])).toEqual([['photo', '2 materials', false], ['document', '1 material', false], ['record', '0 materials', true], ['none', '1 material', false]]);
        close();
        expect(updates[updates.length - 1]!.p).toEqual({ kinds: ['photo', 'document'] });
    });

    it('batches: the newest first', () => {
        const { rows, updates } = pick(cond('mBatch', { batch: '', batchName: '' }), 'batch', ['B1']);
        expect(rows.map(r => [r.label, r.value])).toEqual([['Album', '0 materials'], ['Skeny z půdy', '2 materials']]);
        expect(updates[0]!.p).toEqual({ batch: 'B1', batchName: 'Skeny z půdy' });
    });

    it('a particular file: each content once, no hidden one', () => {
        const { rows, updates } = pick(cond('mItem', { name: '' }), 'file', []);
        expect(rows.map(r => r.label).sort()).toEqual(['Dopis z Bělokamene', 'Volný list', 'foto.jpg']);
        expect(updates).toEqual([]);
        const id = rows.find(r => r.label === 'Volný list')!.id;
        expect(pick(cond('mItem', { name: '' }), 'file', [id]).updates[0]!.p).toEqual({ sha: sha('6'), file: 'I6', name: 'Volný list' });
        expect(pick(cond('mItem', { file: 'I6', name: 'x' }), 'file', []).rows.find(r => r.checked)!.id).toBe(id);
    });

    it('a date says that what has none is left out; a period of adding says nothing of people', () => {
        const { ctx } = fakeCtx();
        const dated = cond('mYears', { from: 1900 }), added = cond('mAdded', { days: 7 });
        expect(editor(dated).hint!(dated, ctx)).toBe(rules().m.noDate);
        expect(editor(dated).input(dated, ctl('to', '1950'), ctx)).toEqual({ from: 1900, to: 1950 });
        expect(editor(added).hint!(added, ctx)).toBe('');
        expect(editor(added).paramsHtml(added, ctx)).toContain(rules().periodSeg.d30);
    });
});

describe('counts and words of materials', () => {
    const drawn = (root: RuleGroup): { html: string; st: ReturnType<typeof newRuleBuilder> } => {
        const { ui } = fakePage();
        const st = newRuleBuilder(root, null, null, 'media');
        ui.ruleBuilderAttach(st, { changed() {} });
        const html = ui.ruleBuilderHtml();
        ui.ruleBuilderDetach();
        return { html, st };
    };

    it('are of items; what is missing is said by its kind', () => {
        const { html, st } = drawn(all(cond('mNoPerson', {}), cond('mKind', { kinds: [] }), cond('mBatch', { batch: '', batchName: '' }), cond('mItem', { name: '' })));
        expect(html).toMatch(/plr-k">2 materials</);
        for (const need of ['kind', 'batch', 'file'] as const) expect(html).toContain(rules().fill[need]);
        expect(html).not.toMatch(/\d (person|people|house|houses)</);
        expect(ruleBuilderBlock(st)).toBe(rules().incomplete(2));
    });

    it('a batch and a file no longer there keep their name, as missing', () => {
        const { html } = drawn(all(cond('mBatch', { batch: 'gone', batchName: 'Krabice' }), cond('mItem', { file: 'I99', name: 'Ztracený list' })));
        for (const name of ['Krabice', 'Ztracený list']) expect(html).toMatch(new RegExp(`plr-gone[^>]*>\\s*<span class="plr-pick-t">${name}</span><span class="tag">`));
    });

    it('while the files are not known there is no count, never "0"; once they are, it is counted', () => {
        setMediaFilesSource(() => null);
        const { html, st } = drawn(all(cond('mNoPerson', {})));
        expect(ruleBuilderKnown(st)).toBe(false);
        expect(html).toContain('plr-k">–<');
        expect(html).toContain(rules().unknownHint);
        expect(html).not.toContain('0 materials');
        files({});
        expect(ruleBuilderCountsNow(st).total).toBe(2);
        expect(ruleBuilderKnown(st)).toBe(true);
        files({ files: MATERIAL.files.slice(0, 1) });
        expect(ruleBuilderCountsNow(st).total).toBe(0);
    });

    it('of a house, while its number at the research is not known: said so', () => {
        files({}, null);
        const { ctx } = fakeCtx();
        const c = cond('mHouse', { by: 'house', house: H9, houseName: 'x' });
        expect(editor(c).hint!(c, ctx)).toBe(rules().unknownHint);
        expect(editor(c).hint!(cond('mHouse', { by: 'any' }), ctx)).toBe('');
    });
});

describe('New list of materials', () => {
    const items = () => strings.lists.items;
    const stored = (): ItemList => DataManager.getItemLists('media')[0]!;
    const opened = (opts: object = {}, lists: PersonList[] = [KIN], data?: StromData) => {
        open(lists, data);
        const page = fakePage();
        page.ui.showNewPersonList({ kind: 'media', openLists: false, ...opts });
        return page;
    };
    const tile = (html: string, opt: string): string => html.split('<div class="pln-opt ').find(x => x.includes(`data-opt="${opt}"`)) ?? '';

    it('the tiles: Empty, of a family line, of people in a list, Custom rule; counted in items', () => {
        const page = opened();
        const html = page.modal.innerHTML;
        for (const word of [items().tile.emptySub.media, items().tile.rod.media, items().tile.list.media, items().keepOff.media]) expect(html).toContain(word);
        expect(tile(html, 'empty')).toContain('checked');
        expect(tile(html, 'iList')).toMatch(/class="pln-count"[^>]*>1 material</);
        expect(tile(html, 'custom')).not.toBe('');
        expect(html).not.toContain('data-opt="iPic"');
        expect(html).not.toContain('data-act="templates"');
        page.ui.closeNewPersonList(false);
    });

    it('without a material only Empty; without a list of people no tile of one', () => {
        const page = opened({}, []);
        expect(page.modal.innerHTML).not.toContain('data-opt="iList"');
        page.ui.closeNewPersonList(false);
        files(null);
        const bare = opened();
        expect(bare.modal.innerHTML).toContain('data-opt="empty"');
        expect(bare.modal.innerHTML).not.toMatch(/data-opt="(iRod|iList|custom)"/);
        bare.ui.closeNewPersonList(false);
    });

    it('a tile gives the name and the rule: fixed with the items of now, or automatic', () => {
        for (const keep of [false, true]) {
            const page = opened();
            page.ui.setNewPersonListOpt('iList');
            if (keep) page.ui.onNewPersonListClick({ target: keepSwitch() } as unknown as MouseEvent);
            page.ui.saveNewPersonList();
            expect(stored()).toMatchObject({
                name: items().autoName.list.media('Kin'), custom: { v: 1, auto: keep, root: all(cond('mPeople', { by: 'list', listId: 'Kin', listName: 'Kin' })) },
                media: [{ file: 'I1' }],
            });
        }
    });

    it('a tile not known yet says "–", a fixed list is refused and an automatic one is made', () => {
        setMediaFilesSource(() => null);
        const page = opened();
        expect(tile(page.modal.innerHTML, 'iList')).toMatch(/class="pln-count"[^>]*>–</);
        page.ui.setNewPersonListOpt('iList');
        page.ui.saveNewPersonList();
        expect(page.ui.showToast).toHaveBeenCalledWith(items().ruleOffline, undefined, expect.objectContaining({ kind: 'over-dialog' }));
        expect(page.isOpen()).toBe(true);
        page.ui.onNewPersonListClick({ target: keepSwitch() } as unknown as MouseEvent);
        page.ui.saveNewPersonList();
        expect(page.isOpen()).toBe(false);
        expect(stored().custom!.auto).toBe(true);
    });

    it('a custom rule, new and existing; the same rule changes nothing', () => {
        const root = all(cond('mNoPerson', {}));
        const page = opened({ custom: root, name: 'Nobody' });
        expect(page.modal.innerHTML).toContain(items().keepOn.media);
        expect(page.modal.innerHTML).not.toContain('data-act="show-tree"');
        expect(page.total()).toBe('Matching: 2 materials');
        page.ui.saveNewPersonList();
        // The two files of the same content are one item.
        expect(stored()).toMatchObject({ name: 'Nobody', custom: { auto: true, root } });
        const before = JSON.stringify(stored());
        page.ui.showNewPersonList({ listId: stored().id, openLists: false });
        page.ui.saveNewPersonList();
        expect(JSON.stringify(stored())).toBe(before);
        page.ui.showNewPersonList({ listId: stored().id, openLists: false });
        page.ui.ruleBuilderSet(all(cond('mText', { query: 'nowhere' })), null);
        page.ui.saveNewPersonList();
        expect(stored().custom!.root).toEqual(all(cond('mText', { query: 'nowhere' })));
    });

    it('each kind keeps its own choice', () => {
        const page = opened();
        page.ui.setNewPersonListOpt('iList');
        page.ui.setNewPersonListOpt('custom');
        expect(page.modal.innerHTML).toContain(rules().m.people.list);
        page.ui.setNewPersonListKind('houses');
        expect(tile(page.modal.innerHTML, 'empty')).toContain('checked');
        page.ui.setNewPersonListOpt('iPic');
        page.ui.setNewPersonListKind('media');
        expect(page.modal.innerHTML).toContain(rules().m.people.list);
        page.ui.setNewPersonListOpt('iList');
        expect(page.modal.innerHTML).toContain(items().autoName.list.media('Kin'));
        page.ui.closeNewPersonList(false);
    });
});
