/**
 * Spec 191 §1: "Add to list…" for houses and files — the rows of the menu, one item put in and taken out, more items
 * added with what was there already, a full list, a name that is taken, each change one undo step said once with Undo.
 * Every name is invented.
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
import { TreeManager } from '../tree-manager.js';
import { SettingsManager } from '../settings.js';
import { STROM_DATA_VERSION } from '../version.js';
import { strings, setLanguage } from '../strings.js';
import { itemListMenuEntries, itemListSheetPage, itemListTargets, newItemListForm, type ItemListAsk } from '../ui/item-list-add.js';
import type { HeadMenuItem } from '../ui/table-view/table-headmenu.js';
import type { UIClass } from '../ui/index.js';
import type { StromData, TreeId, TreeMetadata } from '../types.js';

const T1 = 't1' as TreeId, T2 = 't2' as TreeId;
const SHA = (c: string): string => c.repeat(64);
const house = (key: string, name: string) => ({ house: key as never, name });
const file = (c: string) => ({ sha: SHA(c), name: `File ${c}` });
const list = (id: string, kind: 'houses' | 'media', name: string, updated: string, items: object[]): object =>
    ({ id, name, dynamic: false, sort: 'manual', updated, personIds: [], kind, [kind]: items });
const tree = (lists: object[]): StromData => ({ version: STROM_DATA_VERSION, persons: {}, partnerships: {}, personLists: lists }) as unknown as StromData;
const meta = (id: TreeId, name: string): TreeMetadata => ({ id, name, createdAt: '2026-01-01', lastModifiedAt: '2026-01-01', personCount: 0, partnershipCount: 0, sizeBytes: 0 });

let toasts: string[], undoable: string[], opened: object[];
const ui = { showToast: (t: string) => toasts.push(t), showPersonLists: (o: object) => opened.push(o) } as unknown as UIClass;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T12:00:00Z') });
    stores.clear();
    toasts = []; undoable = []; opened = [];
    setLanguage('en');
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    vi.stubGlobal('window', new EventTarget());
    Object.assign(TreeManager as unknown as Record<string, unknown>, {
        index: { version: 1, activeTreeId: T1, trees: [meta(T1, 'Other'), meta(T2, 'Lists')] },
        initialized: true, saveQueues: new Map(), unreadableTrees: new Set(), preMigrationStates: new Map(),
    });
    st('trees').set(T1, { version: STROM_DATA_VERSION, persons: {}, partnerships: {} });
    DataManager.onMutationCommitted = (_d, toast) => { undoable.push(toast?.text ?? ''); };
});
afterEach(() => { DataManager.onMutationCommitted = null; vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function open(lists: object[]): Promise<void> {
    st('trees').set(T2, tree(lists));
    expect(await DataManager.switchTree(T2)).toBe(true);
}
const items = (ask: ItemListAsk): HeadMenuItem[] => itemListMenuEntries(ui, ask).filter((e): e is HeadMenuItem => !!e && 'label' in e);
const row = (ask: ItemListAsk, name: string): HeadMenuItem => items(ask).find(i => i.label === name)!;
const inList = (id: string): number => { const l = DataManager.getItemList(id)!; return (l.houses ?? l.media ?? []).length; };

describe('the rows', () => {
    it('without a list of the kind only "New list…", without a heading', async () => {
        await open([list('a', 'houses', 'To visit', '2026-12-01T00:00:00Z', [house('kopriva|1', 'Kopřiva 1')])]);
        expect(itemListMenuEntries(ui, { kind: 'media', items: [file('a')] }).map(e => e && ('label' in e ? e.label : 'heading' in e ? e.heading : ''))).toEqual(['New list…']);
    });

    it('lists of the kind by the last change, eight at most, the rest in the window of that kind', async () => {
        await open([
            list('x', 'media', 'Files', '2026-12-20T00:00:00Z', []),
            ...Array.from({ length: 9 }, (_, i) => list(`h${i}`, 'houses', `List ${i}`, `2026-12-0${i + 1}T00:00:00Z`, [])),
        ]);
        const { lists, more } = itemListTargets('houses');
        expect(lists.map(l => l.name)).toEqual(['List 8', 'List 7', 'List 6', 'List 5', 'List 4', 'List 3', 'List 2', 'List 1']);
        expect(more).toBe(true);
        row({ kind: 'houses', items: [house('a|1', 'A 1')] }, strings.contextMenu.moreLists).run();
        expect(opened).toEqual([{ kind: 'houses' }]);
    });

    it('one item: ✓ where it is, else the count; more items: always the count', async () => {
        await open([
            list('a', 'houses', 'Has', '2026-12-02T00:00:00Z', [house('a|1', 'A 1')]),
            list('b', 'houses', 'Has not', '2026-12-01T00:00:00Z', [house('b|1', 'B 1'), house('b|2', 'B 2')]),
        ]);
        const one = { kind: 'houses' as const, items: [house('a|1', 'A 1')] };
        expect([row(one, 'Has').checked, row(one, 'Has').hint, row(one, 'Has not').checked, row(one, 'Has not').hint]).toEqual([true, undefined, undefined, '2']);
        const two = { kind: 'houses' as const, items: [house('a|1', 'A 1'), house('c|1', 'C 1')] };
        expect([row(two, 'Has').checked, row(two, 'Has').hint]).toEqual([undefined, '1']);
        expect(itemListSheetPage(ui, one).rows.map(r => [r.label, r.value])).toEqual([['Has', '✓'], ['Has not', '2'], ['New list…', undefined]]);
    });

    it('a read-only tree offers nothing', async () => {
        await open([list('a', 'houses', 'Has', '2026-12-02T00:00:00Z', [])]);
        vi.spyOn(DataManager, 'listsReadOnly').mockReturnValue(true);
        const ask = { kind: 'houses' as const, items: [house('a|1', 'A 1')] };
        expect(itemListMenuEntries(ui, ask)).toEqual([]);
        expect(itemListSheetPage(ui, ask).rows).toEqual([]);
    });
});

describe('the changes, each one undo step said once', () => {
    it('one item goes in and out', async () => {
        await open([list('a', 'houses', 'To visit', '2026-12-02T00:00:00Z', [house('b|1', 'B 1')])]);
        const ask = { kind: 'houses' as const, items: [house('a|1', 'A 1')] };
        row(ask, 'To visit').run();
        expect(inList('a')).toBe(2);
        row(ask, 'To visit').run();
        expect(inList('a')).toBe(1);
        expect(undoable).toEqual(['Added to “To visit”.', 'Removed from “To visit”.']);
        DataManager.undo();
        expect(inList('a')).toBe(2);
        DataManager.undo();
        expect(inList('a')).toBe(1);
        expect(toasts).toEqual([]);
    });

    it('more items: the missing ones come, those there are counted; all there: only said', async () => {
        await open([list('m', 'media', 'Weddings', '2026-12-02T00:00:00Z', [file('a')])]);
        const ask = { kind: 'media' as const, items: [file('a'), file('b'), file('c')] };
        row(ask, 'Weddings').run();
        expect(undoable).toEqual(['2 added, 1 already in the list']);
        expect(inList('m')).toBe(3);
        row(ask, 'Weddings').run();
        expect(toasts).toEqual(['Everything selected is already in “Weddings”.']);
        expect(undoable).toHaveLength(1);
        DataManager.undo();
        expect(inList('m')).toBe(1);
    });

    it('over 1,500 nothing is added and the room is said', async () => {
        await open([list('h', 'houses', 'Many', '2026-12-02T00:00:00Z', Array.from({ length: 1499 }, (_, i) => house(`v|${i + 1}`, `V ${i + 1}`)))]);
        row({ kind: 'houses', items: [house('a|1', 'A 1'), house('a|2', 'A 2')] }, 'Many').run();
        expect(inList('h')).toBe(1499);
        expect([toasts, undoable]).toEqual([['A list holds up to 1,500 items. There is room for 1 more.'], []]);
    });

    it('a new list: the name offered is free, a taken one is refused, the list is made with the items', async () => {
        await open([list('h', 'houses', 'Weddings', '2026-12-02T00:00:00Z', [])]);
        const form = newItemListForm(ui, { kind: 'media', items: [file('a'), file('b')], newName: 'Weddings' });
        expect(form.title).toBe('New list of materials');
        expect(form.value).toBe('Weddings (2)');
        expect(form.check('weddings')).toBe(strings.lists.save.dup('weddings (2)'));
        expect(form.check('Old school')).toBeNull();
        form.submit('Old school');
        const made = DataManager.getItemLists('media');
        expect(made.map(l => [l.name, l.sort, l.media?.length])).toEqual([['Old school', 'date', 2]]);
        expect(undoable).toEqual([strings.lists.toast.saved('Old school')]);
        DataManager.undo();
        expect(DataManager.getItemLists('media')).toEqual([]);
    });
});
