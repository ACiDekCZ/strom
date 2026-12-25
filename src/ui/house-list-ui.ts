/**
 * "Add to list…" of a house (spec 191 §3): one row of the house's ⋯ in the
 * Houses window, on a gallery tile and on the house's page. A computer and a
 * tablet open the lists beside the menu, a phone in a sheet. The rows
 * themselves are ./item-list-add.ts.
 */

import { isPhoneBar } from '../breakpoints.js';
import { houseItem } from '../item-lists.js';
import { strings } from '../strings.js';
import { houseTitle, type TreeHouse } from '../houses.js';
import { canListItems, itemListMenuEntries, itemListSheetPage, type ItemListAsk } from './item-list-add.js';
import { openHeadMenu, type HeadMenuEnd } from './table-view/table-headmenu.js';
import type { HouseMenuItem } from './houses-ui.js';
import type { UIClass } from './index.js';

/** The lists come in a sheet from below: a phone, held sideways too. */
export const houseListsInSheet = (): boolean => isPhoneBar();

/** What the lists are asked for: these houses (each under its joined house). */
export function housesAsk(houses: readonly TreeHouse[]): ItemListAsk {
    return { kind: 'houses', items: houses.map(houseItem) };
}

/** The house's lists in a sheet of their own. */
export function openHouseListSheet(ui: UIClass, house: TreeHouse): void {
    const page = itemListSheetPage(ui, housesAsk([house]));
    if (!page.rows.length) return;
    ui.noteBottomSheetTrigger();
    ui.presentMenuSheet(page.title, [{ rows: page.rows }], { subtitle: houseTitle(house) });
}

/** The house's lists beside the menu (`beside`) whose `row` opened them. */
export function openHouseListFlyout(ui: UIClass, house: TreeHouse, row: HTMLElement, beside: HTMLElement,
    onEnd: (how: HeadMenuEnd) => void, focusBack?: () => HTMLElement | null): void {
    const menu = openHeadMenu(row, '', '', itemListMenuEntries(ui, housesAsk([house])), { beside, onEnd, ...(focusBack ? { focusBack } : {}) });
    menu.setAttribute('aria-label', strings.lists.items.toList);
}

/** The row "Add to list…" of a house's ⋯; none in a read-only tree nor in view mode. */
export function houseListItems(ui: UIClass, house: TreeHouse): HouseMenuItem[] {
    if (!canListItems()) return [];
    return [{
        key: 'toList', label: strings.lists.items.toList,
        ...(houseListsInSheet() ? {} : { flyout: (row, menu, onEnd) => openHouseListFlyout(ui, house, row, menu, onEnd) }),
        run: () => openHouseListSheet(ui, house),
    }];
}
