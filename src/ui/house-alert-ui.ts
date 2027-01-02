/**
 * The highlight of a house (spec 191 §6): the symbols of the lists of houses
 * that highlight it, after its number in the Houses window, in the gallery,
 * on its page and in the Table's houses; a press on them opens the panel with
 * the list, its note and the note on the house. To read only: the lists and
 * their notes are changed in the Lists window. A person's highlight is
 * ./person-list-alert-ui.ts; the panel's looks are shared.
 */

import { DataManager } from '../data.js';
import { getCurrentLanguage, strings } from '../strings.js';
import type { HouseId, StromData } from '../types.js';
import { shownHouses } from '../item-lists.js';
import { houseTitle, type TreeHouse } from '../houses.js';
import { treeHousesOf } from '../tree-held.js';
import { alertHouseSymsHtml, houseAlertIndex, type AlertMark } from '../person-list-alerts.js';
import { alertPanelHeadHtml, alertPanelTabsHtml, isSheetView } from './person-list-alert-ui.js';
import { closeStatusTip, openPanelTip, statusTipTrigger } from './status-tip.js';
import type { UIClass } from './index.js';

const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

let cache: { data: StromData; key: string; index: Map<HouseId, AlertMark[]> } | null = null;

/** The highlighted houses of the tree as it is now. */
function marksNow(): Map<HouseId, AlertMark[]> {
    const data = DataManager.getData();
    const key = `${DataManager.getRevision()}|${getCurrentLanguage()}`;
    if (!cache || cache.data !== data || cache.key !== key) cache = { data, key, index: houseAlertIndex(data, [], undefined, () => DataManager.getLineageIndex()) };
    return cache.index;
}

/** The lists hold other houses though the tree is the same (what the research knows of them came, spec 202). */
export function resetHouseAlertMarks(): void {
    cache = null;
}

/** The symbols after a house's number ('' none). */
export function houseAlertSymsHtml(id: HouseId): string {
    return alertHouseSymsHtml(id, marksNow().get(id) ?? []);
}

interface HousePanel {
    id: HouseId;
    listId: string;
    /** Where the symbols pressed are: the panel goes to the next house's in the same window. */
    root: HTMLElement | null;
    trigger: HTMLElement;
    sheet: boolean;
}
let panel: HousePanel | null = null;

/** The houses a list shows (joined ones once), in its order. */
function listHouses(listId: string): TreeHouse[] {
    const list = DataManager.getItemList(listId);
    if (!list) return [];
    const data = DataManager.getData();
    return shownHouses(data, DataManager.liveItemList(list), [], treeHousesOf(data)).flatMap(r => (r.house ? [r.house] : []));
}

function panelHtml(st: HousePanel, marks: readonly AlertMark[], houses: readonly TreeHouse[]): string {
    const a = strings.lists.items.alert;
    const mark = marks.find(m => m.listId === st.listId) ?? marks[0];
    const i = houses.findIndex(h => h.id === st.id);
    const note = mark.personNote ?? '';
    return alertPanelTabsHtml(marks, mark.listId)
        + alertPanelHeadHtml(mark, i, houses.length, a.prevHouse, a.nextHouse)
        + (mark.note ? `<div class="ua-p-lnote">${esc(mark.note)}</div>` : '')
        + `<div class="ua-p-person"><span class="ua-p-name">${esc(houses[i] ? houseTitle(houses[i]) : '')}</span>`
        + `<div class="ua-p-pnote${note ? '' : ' is-empty'}">${esc(note || a.noHouseNote)}</div></div>`
        + `<div class="ua-p-acts"><button type="button" class="st-link" data-ua="list">${esc(strings.lists.alert.openList)}</button></div>`;
}

/** The house's symbols in the window the panel was opened from, when they are drawn there. */
function symsIn(root: HTMLElement | null, id: HouseId): HTMLElement | null {
    const all = (root?.isConnected ? root : document).querySelectorAll<HTMLElement>(`.ua-cellsyms[data-house-alert="${CSS.escape(id)}"]`);
    return [...all].find(el => el.getClientRects().length > 0) ?? null;
}

/** The highlight's panel at a house's symbols; a sheet from below on a phone. */
export function openHouseAlertPanel(ui: UIClass, trigger: HTMLElement): void {
    const id = trigger.dataset.houseAlert as HouseId | undefined;
    if (!id) return;
    // A second press on the same symbols closes it.
    if (panel && !panel.sheet && panel.id === id && statusTipTrigger() === trigger) { closeHousePanel(ui); return; }
    const marks = marksNow().get(id);
    if (!marks?.length) return;
    panel = { id, listId: marks[0].listId, root: trigger.closest<HTMLElement>('.modal-overlay, .table-view'), trigger, sheet: isSheetView() };
    draw(ui);
}

function closeHousePanel(ui: UIClass): void {
    const st = panel;
    panel = null;
    if (!st) return;
    if (st.sheet) ui.hideBottomSheet(); else closeStatusTip();
}

function draw(ui: UIClass, focus?: string): void {
    const st = panel;
    const marks = st ? marksNow().get(st.id) : undefined;
    if (!st || !marks?.length) { closeHousePanel(ui); return; }
    const head = strings.lists.alert.head;
    const html = panelHtml(st, marks, listHouses(st.listId));
    let box: HTMLElement | null;
    if (st.sheet) {
        box = document.querySelector<HTMLElement>('.bottom-sheet .ua-panel.ua-sheet');
        if (!box) {
            const body = ui.presentPortraitSheet(esc(head), { label: head, onClose: () => { if (panel === st) panel = null; } });
            box = document.createElement('div');
            box.className = 'ua-panel ua-sheet';
            body.appendChild(box);
            bind(ui, box);
        }
        box.innerHTML = html;
    } else {
        // The next house's own symbols where they are drawn, else the panel stays where it is.
        const at = symsIn(st.root, st.id);
        if (at) { st.trigger = at; at.scrollIntoView({ block: 'nearest' }); }
        if (!st.trigger.isConnected) { closeHousePanel(ui); return; }
        box = openPanelTip(st.trigger, 'ua-panel', head, html);
        if (box) bind(ui, box);
    }
    if (focus) box?.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
}

function step(ui: UIClass, dir: -1 | 1): void {
    const st = panel;
    if (!st) return;
    const houses = listHouses(st.listId);
    const next = houses[houses.findIndex(h => h.id === st.id) + dir];
    if (!next) return;
    st.id = next.id;
    draw(ui, `[data-ua="${dir < 0 ? 'prev' : 'next'}"]`);
}

const bound = new WeakSet<HTMLElement>();
function bind(ui: UIClass, box: HTMLElement): void {
    if (bound.has(box)) return;
    bound.add(box);
    box.addEventListener('click', (e) => {
        const el = (e.target as HTMLElement).closest<HTMLElement>('[data-ua]');
        const st = panel;
        if (!el || !st) return;
        e.stopPropagation();
        const act = el.dataset.ua;
        if (act === 'tab') {
            st.listId = el.dataset.list ?? st.listId;
            draw(ui, `[data-ua="tab"][data-list="${CSS.escape(st.listId)}"]`);
        } else if (act === 'prev' || act === 'next') {
            if (el.getAttribute('aria-disabled') !== 'true') step(ui, act === 'prev' ? -1 : 1);
        } else if (act === 'list') {
            const listId = st.listId;
            closeHousePanel(ui);
            ui.showPersonLists({ listId });
        }
    });
    box.addEventListener('keydown', (e) => {
        if (!panel || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault();
        step(ui, e.key === 'ArrowLeft' ? -1 : 1);
    });
}
