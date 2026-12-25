/**
 * Where the dialog Lists of people (src/ui/person-lists-ui.ts) hands over to
 * the parts built beside it (spec 084): one object of entry points, each
 * replaced by its own part when it comes.
 *
 *   newList      "+ New list…" in the dialog's head and its empty state:
 *                the dialog New list (§3, src/ui/person-list-new-ui.ts).
 *   editRule     "Edit rule…" of an automatic list (§3, §7): the same dialog
 *                with the list's rule. A rule of a Table filter opens the
 *                Table with the rule's filter; its ⋯ offers "Save to the
 *                list". null: no link.
 *   addPerson    "+ Add person…" of a fixed list (§4, the dialog in
 *                src/ui/person-list-add.ts). null: no link.
 *   openInTable  "Open in Table" and the "N without citation ›" tile (§9):
 *                the Table in the list's scope, with the chip of people
 *                without a source when asked.
 *   listMenu     more rows of a list's ⋯, after Duplicate (§7 Freeze, §13
 *                Tick off done, §12 Export ›, spec 190 Give to the agent…). Each returns its rows for the
 *                list (none when they do not apply).
 */

import type { ItemList, ItemListKind } from '../list-kinds.js';
import { itemListSort, listItems } from '../item-lists.js';
import { houseIdsOfList, itemRuleItems, itemRuleKnown } from '../item-list-rules.js';
import { sayItemListRefused } from './item-list-add.js';
import type { PersonList } from '../types.js';
import { DataManager } from '../data.js';
import { listIsAuto } from '../person-lists-data.js';
import { keptByRuleLoss } from '../person-lists.js';
import { strings } from '../strings.js';
import type { UIClass } from './index.js';
import { isPhoneBar } from '../breakpoints.js';

/** A row of a list's ⋯ menu (the same rows in the popup and in the phone's sheet). */
export interface ListMenuRow {
    id: string;
    label: string;
    /** A quiet second line ("Becomes fixed with the people it has now"). */
    sub?: string;
    /** A ✓ at the row's end (a switch that is on). */
    checked?: boolean;
    danger?: boolean;
    /** A second level ("Export ›"): its rows open beside the row (a page of the phone's sheet); `run` is not used. */
    children?: ListMenuRow[];
    /** Offered but not working now (a satellite without its main window): `why` as its tooltip. */
    disabled?: boolean;
    why?: string;
    run: () => void;
}

export interface PersonListHooks {
    /** `kind`: the kind of list chosen at the start (default people). */
    newList(ui: UIClass, kind?: ItemListKind): void;
    editRule: ((ui: UIClass, listId: string) => void) | null;
    addPerson: ((ui: UIClass, listId: string) => void) | null;
    openInTable(ui: UIClass, listId: string, opts?: { noSource?: boolean }): void;
    /** "On the map" (spec 098 §6): the list as the window's selection on the Map in the scope Selection. */
    showOnMap(ui: UIClass, listId: string): void;
    listMenu: Array<(ui: UIClass, list: PersonList) => ListMenuRow[]>;
}

export const personListHooks: PersonListHooks = {
    newList(ui, kind) {
        ui.showNewPersonList(kind ? { kind } : {});
    },
    editRule(ui, listId) {
        const list = DataManager.getPersonList(listId) ?? DataManager.getItemList(listId);
        if (!list?.rule && !list?.custom) return;
        if (list.rule?.kind === 'tableFilter') {
            ui.closePersonLists();
            ui.openTableForRule(listId);
        } else ui.showNewPersonList({ listId });
    },
    addPerson(ui, listId) {
        ui.showAddPersonsToList(listId);
    },
    openInTable(ui, listId, opts) {
        ui.closePersonLists();
        ui.openTableInScope(listId, opts ?? {});
    },
    showOnMap(ui, listId) {
        if (ui.showOnMapState().disabled) return;
        ui.closePersonLists();
        ui.showSelectionOnMap({ kind: 'list', listId });
    },
    listMenu: [freezeAndChecklistRows, exportRows, agentRows, giftRows],
};

/**
 * §7 and §13: an automatic list offers Freeze (fixed with the people it has
 * now, a toast with Undo); a fixed list switches "Tick off done" on and off
 * (off keeps what is done for the next time it is on).
 */
function freezeAndChecklistRows(ui: UIClass, list: PersonList): ListMenuRow[] {
    const t = strings.lists;
    const rows: ListMenuRow[] = [];
    // Add condition… (spec 136 §9): a list with a rule.
    if (list.rule || list.custom) {
        rows.push({ id: 'add-condition', label: t.addCondition, run: () => { ui.showNewPersonList({ listId: list.id, startWith: 'addCondition' }); } });
    }
    if (listIsAuto(list)) {
        rows.push({ id: 'freeze', label: t.menu.freeze, sub: t.freezeSub, run: () => { DataManager.freezePersonList(list.id); } });
        return rows;
    }
    rows.push({
        id: 'work', label: t.menu.work, checked: !!list.checklist,
        run: () => { DataManager.setPersonListChecklist(list.id, !list.checklist); },
    });
    // Keep by the rule (§10): a fixed list with a rule; a checklist is switched off first.
    if (list.rule || list.custom) {
        rows.push({
            id: 'keep-by-rule', label: t.menu.keepByRule,
            ...(list.checklist ? { sub: t.keepByRule.checklistFirst, disabled: true, why: t.keepByRule.checklistFirst } : { sub: t.menu.keepByRuleSub }),
            run: () => { keepByRule(ui, list.id); },
        });
    }
    return rows;
}

/** "Keep by the rule": asked first only when something done by hand would go (§10). */
function keepByRule(ui: UIClass, listId: string): void {
    const list = DataManager.getPersonList(listId);
    if (!list) return;
    const loss = keptByRuleLoss(DataManager.getLineageIndex(), list, { now: Date.now() });
    if (!loss) return;
    if (!loss.added && !loss.removed && !loss.manual) { DataManager.keepPersonListByRule(listId); return; }
    const k = strings.lists.keepByRule;
    void ui.showConfirm(k.confirm(loss.added, loss.removed, loss.manual), k.title, { confirmLabel: strings.lists.menu.keepByRule }).then(ok => {
        if (ok) DataManager.keepPersonListByRule(listId);
    });
}

/** The rows of a list of houses or files with a rule (spec 202): Add condition…, then Freeze or Keep by the rule. */
export function itemRuleRows(ui: UIClass, list: ItemList): ListMenuRow[] {
    if (!list.custom) return [];
    const t = strings.lists;
    return [
        { id: 'add-condition', label: t.addCondition, run: () => { ui.showNewPersonList({ listId: list.id, startWith: 'addCondition' }); } },
        listIsAuto(list)
            ? { id: 'freeze', label: t.menu.freeze, sub: t.items.freezeSub[list.kind], run: () => { sayItemListRefused(ui, list, DataManager.freezeItemList(list.id)); } }
            : { id: 'keep-by-rule', label: t.menu.keepByRule, sub: t.menu.keepByRuleSub, run: () => { keepItemsByRule(ui, list.id); } },
    ];
}

/** "Keep by the rule" of a list of houses or files: asked first when something done by hand would go, refused while the rule cannot be worked out. */
function keepItemsByRule(ui: UIClass, listId: string): void {
    const list = DataManager.getItemList(listId);
    if (!list?.custom) return;
    const index = DataManager.getLineageIndex();
    if (!itemRuleKnown(index, list.custom)) { sayItemListRefused(ui, list, { ok: false, why: 'offline' }); return; }
    const found = new Set<string>(itemRuleItems(index, list.custom, {}, list.id).map(h => h.house));
    const added = [...houseIdsOfList(index, list)].filter(id => !found.has(id)).length;
    const notes = listItems(list).some(i => !!i.note);
    const manual = itemListSort(list) === 'manual';
    const keep = (): void => { sayItemListRefused(ui, list, DataManager.keepItemListByRule(listId)); };
    if (!added && !notes && !manual) { keep(); return; }
    const t = strings.lists;
    void ui.showConfirm(t.items.keepConfirm[list.kind](added, notes, manual), t.keepByRule.title, { confirmLabel: t.menu.keepByRule }).then(ok => { if (ok) keep(); });
}

/**
 * §12: Export › GEDCOM… opens the dialog Export on the list (its list scope),
 * CSV (list order) downloads the People table of the list at once. A list
 * without anyone has nothing to export.
 */
function exportRows(ui: UIClass, list: PersonList): ListMenuRow[] {
    const t = strings.lists;
    if (!DataManager.getPersonListIds(list.id).length) return [];
    return [{
        id: 'export', label: t.menu.export, run: () => {},
        children: [
            { id: 'export-ged', label: t.export.ged, run: () => { ui.closePersonLists(); ui.showExportDialogForList(list.id); } },
            { id: 'export-csv', label: t.export.csv, run: () => { ui.exportPersonListCsv(list.id); } },
        ],
    }];
}

/** "Give to the agent…" / "Edit the brief…" of a fixed list (spec 190 §1; src/ui/person-list-agent-ui.ts). */
function agentRows(ui: UIClass, list: PersonList): ListMenuRow[] {
    return ui.listAgentMenuRows(list);
}

/**
 * Give a family tree to each person… (spec 093 §1 [5], §7): after Export, a
 * package for each person of the list. Making many packages runs on a
 * computer only, so a phone does not offer it.
 */
function giftRows(ui: UIClass, list: PersonList): ListMenuRow[] {
    if (isPhoneBar() || DataManager.isReadOnly() || !DataManager.getPersonListIds(list.id).length) return [];
    return [{
        id: 'gift', label: strings.giftTree.menuList,
        run: () => { ui.closePersonLists(); ui.showGiftTree({ mode: 'list', listId: list.id }); },
    }];
}
