/**
 * "Add to list…" for files (spec 191 §1): the selection bar of the Materials window, a file's ⋯ and the viewer open the
 * same menu above their button, a list from below on a phone. A family tree file never goes to a list (spec 117).
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { isPhoneBar } from '../breakpoints.js';
import type { MaterialItem } from '../materials.js';
import { listItemKey, listItems, type ItemFile } from '../item-lists.js';
import { listIsAuto } from '../person-lists-data.js';
import type { ListFileItem } from '../types.js';
import { canListItems, itemListMenuEntries, itemListSheetPage, type ItemListAsk } from './item-list-add.js';
import { openHeadMenu } from './table-view/table-headmenu.js';
import type { UIClass } from './index.js';

const shaOf = (item: MaterialItem): string | undefined => item.file?.sha ?? item.attachment?.original?.sha256;

/** A file of the window as a list finds it; `item`: its key in the window. */
export interface MaterialItemFile extends ItemFile { item: string }

export function materialItemFile(item: MaterialItem): MaterialItemFile {
    const sha = shaOf(item);
    return {
        item: item.key, name: item.title,
        ...(sha ? { sha: sha.toLowerCase() } : {}), ...(item.attachment ? { att: item.attachment.id } : {}), ...(item.file ? { file: item.file.id } : {}),
        ...(item.date ? { date: item.date } : {}), ...(item.hidden ? { hidden: true } : {}),
    };
}

/** A file as an item of a list; one only in the tree without its original's hash goes by its attachment. */
export function materialListItem(item: MaterialItem): ListFileItem {
    const { sha, att, file, name } = materialItemFile(item);
    return { ...(sha ? { sha } : {}), ...(att ? { att } : {}), ...(file ? { file } : {}), ...(name ? { name } : {}) };
}

/** Whether "Add to list…" is offered for these files at all. */
export function canListMaterials(items: readonly MaterialItem[]): boolean {
    return canListItems() && items.some(i => !i.tree);
}

/**
 * The menu "Add to list…" by `anchor` (on a phone a list from below). `newName`: what a new list is offered to be called;
 * `focusBack`: the button as drawn now, when a redraw replaced it; `manage`: how the window Lists opens ("More lists…").
 */
export function openMaterialListMenu(ui: UIClass, anchor: HTMLElement, items: readonly MaterialItem[],
    opts: { newName?: string; focusBack?: () => HTMLElement | null; manage?: () => void } = {}): void {
    const files = items.filter(i => !i.tree);
    if (!canListMaterials(files)) return;
    const ask: ItemListAsk = { kind: 'media', items: files.map(materialListItem), ...(opts.newName ? { newName: opts.newName } : {}) };
    const manage = opts.manage;
    const own = <T extends { id?: string; run?: () => void }>(e: T): T => (manage && e.id === 'lists-more' ? { ...e, run: manage } : e);
    if (isPhoneBar()) {
        const page = itemListSheetPage(ui, ask);
        const note = files.length === 1 ? files[0]!.title : strings.materials.selected(files.length);
        ui.presentMenuSheet(page.title, [{ rows: page.rows.map(own) }], { subtitle: note });
        return;
    }
    const entries = itemListMenuEntries(ui, ask).map(e => (e && 'id' in e ? own(e) : e));
    openHeadMenu(anchor, '', '', entries, opts.focusBack ? { focusBack: opts.focusBack } : {});
}

/** What of the lists of files is drawn: a change of it redraws the window. Of an automatic one also what its rule gives now (spec 202). */
export function materialListsKey(): string {
    return JSON.stringify(DataManager.getItemLists('media').map(l => [l.id, l.name, l.sort, l.updated,
        listIsAuto(l) ? listItems(DataManager.liveItemList(l)).map(listItemKey) : l.media?.length]));
}
