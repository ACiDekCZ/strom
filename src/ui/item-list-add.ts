/**
 * "Add to list…" for houses and files (spec 191 §1): the lists of the kind,
 * the most recently changed first, and "New list…", which asks for the name
 * in the menu's place. One item: ✓ where it is, a click takes it out. More
 * items: a click adds those the list has not got. Every change is one undo
 * step said with Undo. The lists of people have their own rows
 * (./person-list-add.ts).
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { itemKeysIn, listItems, MAX_LIST_ITEMS, type ListItem } from '../item-lists.js';
import { itemsByRule } from '../person-lists-data.js';
import type { ItemList, ItemListKind } from '../list-kinds.js';
import { ITEM_LIST_ICON, listKindIcon } from './list-kind-icon.js';
import type { NameForm } from './name-form.js';
import type { MenuEntry } from './table-view/table-headmenu.js';
import type { UIClass } from './index.js';

/** At most this many lists in a menu; the rest behind "More lists…". */
const MENU_LISTS = 8;

export interface ItemListAsk {
    kind: ItemListKind;
    items: readonly ListItem[];
    /** The name a new list is offered with (the batch the files are of). */
    newName?: string;
}

/** Whether "Add to list…" is offered at all (not in a read-only tree nor in view mode). */
export function canListItems(): boolean {
    return !DataManager.listsReadOnly() && !DataManager.isViewMode() && !DataManager.isBrowse();
}

/** The lists of one kind a menu offers (never an automatic one: its rule fills it), the most recently changed first; `more` when some did not fit. */
export function itemListTargets(kind: ItemListKind): { lists: ItemList[]; more: boolean } {
    const lists = DataManager.getItemLists(kind).filter(l => !itemsByRule(l)).sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0));
    return { lists: lists.slice(0, MENU_LISTS), more: lists.length > MENU_LISTS };
}

/** Why a change was refused, in words ('' when it was not, or there is nothing to say). */
export function itemListRefusal(list: ItemList | null, result: { ok: boolean; why?: string; byRule?: true }): string {
    if (result.ok) return '';
    const t = strings.lists.items;
    if (result.byRule) return t.ruleTooMany(MAX_LIST_ITEMS);
    switch (result.why) {
        case 'count': return t.full(Math.max(0, MAX_LIST_ITEMS - (list ? listItems(list).length : 0)));
        case 'size': return t.tooLarge;
        case 'rule': return t.ruleRefused;
        case 'offline': return t.ruleOffline;
        default: return '';
    }
}

/** Says why a change was refused; true when it was. */
export function sayItemListRefused(ui: UIClass, list: ItemList | null, result: { ok: boolean; why?: string; byRule?: true }): boolean {
    const text = itemListRefusal(list, result);
    if (text) ui.showToast(text);
    return !result.ok;
}

/** One item in the list goes out, else those not in it are added; all in it: only said. */
function putOrTake(ui: UIClass, listId: string, items: readonly ListItem[]): void {
    const t = strings.lists.items;
    const list = DataManager.getItemList(listId);
    if (!list) return;
    const one = items.length === 1 ? items[0]! : null;
    const had = one ? itemKeysIn(DataManager.getData(), list, one) : [];
    if (had.length) {
        DataManager.removeFromItemList(listId, had, l => t.removedOne(l.name));
        return;
    }
    const result = DataManager.addToItemList(listId, items, (l, added, already) => (one ? t.addedOne(l.name) : t.added(added, already)));
    if (!sayItemListRefused(ui, list, result) && !result.added) ui.showToast(t.allIn(list.name));
}

/** The name of a new list, asked for in the menu's place: the list is made with the items. */
export function newItemListForm(ui: UIClass, ask: ItemListAsk): NameForm {
    const t = strings.lists.items;
    return {
        title: t.newTitle[ask.kind], label: t.newName, create: t.create,
        value: ask.newName?.trim() ? DataManager.suggestPersonListName(ask.newName.trim()) : '',
        check: name => (DataManager.isPersonListNameTaken(name) ? strings.lists.save.dup(DataManager.suggestPersonListName(name)) : null),
        submit: name => {
            const result = DataManager.createItemList({ kind: ask.kind, name, items: ask.items }, n => strings.lists.toast.saved(n));
            sayItemListRefused(ui, null, result);
        },
    };
}

interface Row { id: string; label: string; iconHtml?: string; has?: boolean; count?: number; run(): void; form?: NameForm }

function listRows(ui: UIClass, ask: ItemListAsk, icon: number): { lists: Row[]; add: Row } {
    const { lists, more } = itemListTargets(ask.kind);
    const one = ask.items.length === 1 ? ask.items[0]! : null;
    const data = DataManager.getData();
    const rows: Row[] = lists.map(l => ({
        id: `list-${l.id}`, label: l.name, iconHtml: listKindIcon(ITEM_LIST_ICON[ask.kind], icon),
        has: !!one && itemKeysIn(data, l, one).length > 0, count: listItems(l).length,
        run: () => putOrTake(ui, l.id, ask.items),
    }));
    if (more) rows.push({ id: 'lists-more', label: strings.contextMenu.moreLists, run: () => ui.showPersonLists({ kind: ask.kind }) });
    return { lists: rows, add: { id: 'list-new', label: strings.lists.items.newList, form: newItemListForm(ui, ask), run: () => {} } };
}

/** The entries of a computer's menu (openHeadMenu); none in a read-only tree. */
export function itemListMenuEntries(ui: UIClass, ask: ItemListAsk): MenuEntry[] {
    if (!canListItems() || !ask.items.length) return [];
    const { lists, add } = listRows(ui, ask, 14);
    const out: MenuEntry[] = lists.length ? [{ heading: strings.lists.title }] : [];
    for (const r of lists) {
        out.push({
            id: r.id, label: r.label, icon: '', ...(r.iconHtml ? { iconHtml: r.iconHtml } : {}), run: r.run,
            ...(r.has ? { checked: true } : r.count !== undefined ? { hint: String(r.count) } : {}),
        });
    }
    if (lists.length) out.push(null);
    out.push({ id: add.id, label: add.label, icon: '+', run: add.run, ...(add.form ? { form: add.form } : {}) });
    return out;
}

/** The same as a page of a phone's sheet: `title` and its rows (presentMenuSheet's, or a row's `page`). */
export function itemListSheetPage(ui: UIClass, ask: ItemListAsk): {
    title: string;
    rows: Array<{ label: string; icon: string; iconHtml?: string; value?: string; ariaLabel?: string; id: string; form?: NameForm; run: () => void }>;
} {
    if (!canListItems() || !ask.items.length) return { title: strings.lists.items.toList, rows: [] };
    const { lists, add } = listRows(ui, ask, 16);
    return {
        title: strings.lists.items.toList,
        rows: [...lists.map(r => ({
            id: r.id, label: r.label, icon: '', run: r.run, ...(r.iconHtml ? { iconHtml: r.iconHtml } : {}),
            ...(r.has ? { value: '✓', ariaLabel: `${r.label}, ${strings.lists.inList}` } : r.count !== undefined ? { value: String(r.count) } : {}),
        })), { id: add.id, label: add.label, icon: '+', run: add.run, ...(add.form ? { form: add.form } : {}) }],
    };
}

/** Why the filter of a window cannot be saved as a list (spec 202 §7), naming the parts it is for. */
export function filterRefusal(why: 'cannot' | 'differs' | 'unknown', kind: ItemListKind, parts: readonly string[]): string {
    const no = strings.lists.items.filterNo;
    return why === 'unknown' ? no.unknown : (why === 'cannot' ? no.cannot : no.differs[kind])(parts.join(', '));
}
