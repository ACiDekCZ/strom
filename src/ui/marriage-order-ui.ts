/**
 * The order of a person's marriages set by hand (spec 152 §1–§3, §7): the
 * parts the relationships editor (Relationships › Partners) and the person
 * page's small dialog share. Up / down buttons on each union (no dragging),
 * the move itself (neighbours swapped), the focus after a move (the same
 * arrow, or the other one when it became the end), the live region that
 * reads the new place ("Marie Nováková: 1 of 3"), the state ("Order: by
 * dates" / "Order: arranged by hand") with "By dates", the quiet note when
 * the order goes against the dates and its dot, and what Save writes
 * (setMarriageOrder / clearMarriageOrder).
 *
 * The rows are the caller's: each union's row (or item head) carries
 * `data-mo-id="<union id>"`; marriageOrderMoveHtml goes inside it. A list
 * holds the marriages only — the "?" stand-in families stand after them with
 * no number and no arrows (marriageOrder `standIns: 'last'`).
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import type { PartnershipId, Person, PersonId, StromData } from '../types.js';
import { isMarriageOrderManual, marriageOrder, marriageOrderClash, type MarriageDateOverrides } from '../marriage-order.js';
import { yearOf } from '../dates.js';
import { shownNameOrEmpty } from '../person-name.js';
import { TreeRenderer } from '../renderer.js';
import { uiModule } from './module.js';

/** A move of one union in the order. */
export type MarriageOrderDir = 'up' | 'down';

const esc = (text: string): string => text.replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/**
 * `order` with union `id` swapped with its neighbour above (`'up'`) or below
 * (`'down'`); a new array. At the end it cannot go further, or not in the
 * order at all: the same ids (a copy).
 */
export function moveInOrder(order: readonly PartnershipId[], id: PartnershipId, dir: MarriageOrderDir): PartnershipId[] {
    const next = [...order];
    const i = next.indexOf(id);
    const j = dir === 'up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= next.length) return next;
    [next[i], next[j]] = [next[j], next[i]];
    return next;
}

/**
 * The up / down buttons of the union at index `i` (from 0) of `n` marriages,
 * `name` its partner's name (the buttons' labels say whom they move). The end
 * arrows are disabled. The row around it carries `data-mo-id`.
 */
export function marriageOrderMoveHtml(name: string, i: number, n: number): string {
    const o = strings.marriageOrder;
    return `<div class="card-field-move mo-move">`
        + `<button type="button" class="card-field-up" data-mo-dir="up" aria-label="${esc(o.moveUp(name))}"${i <= 0 ? ' disabled' : ''}>↑</button>`
        + `<button type="button" class="card-field-down" data-mo-dir="down" aria-label="${esc(o.moveDown(name))}"${i >= n - 1 ? ' disabled' : ''}>↓</button>`
        + `</div>`;
}

/**
 * The state of the order and, set by hand and editable, "By dates". The state
 * takes the focus after "By dates" (tabindex -1), so a screen reader reads the
 * new state.
 */
export function marriageOrderStateHtml(manual: boolean, canEdit: boolean): string {
    const o = strings.marriageOrder;
    return `<span class="mo-state" tabindex="-1">${esc(manual ? o.stateManual : o.stateAuto)}</span>`
        + (manual && canEdit ? `<button type="button" class="secondary mo-bydates">${esc(o.byDates)}</button>` : '');
}

/** The dot of a union in a pair that goes against the dates ("to check", --warning). */
export function marriageOrderDotHtml(): string {
    const t = esc(strings.marriageOrder.clash);
    return `<span class="mo-dot" role="img" aria-label="${t}" title="${t}"></span>`;
}

/** The quiet note under the state when the order goes against the dates; '' otherwise. */
export function marriageOrderNoteHtml(clash: boolean): string {
    return clash
        ? `<p class="mo-note"><span class="mo-dot" aria-hidden="true"></span>${esc(strings.marriageOrder.clash)}</p>`
        : '';
}

/** The visually hidden live region a move speaks in (one per list). */
export function marriageOrderLiveHtml(): string {
    return `<div class="mo-live" role="status" aria-live="polite"></div>`;
}

/**
 * The order an editor shows and keeps: `order` (ids of the person's
 * marriages as the session has them) with a union no longer there left out
 * and one new since put at the end, in its order in `current` (§6).
 */
export function reconcileMarriageOrder(order: readonly PartnershipId[], current: readonly PartnershipId[]): PartnershipId[] {
    const now = new Set(current);
    const kept = order.filter(id => now.has(id));
    const had = new Set(kept);
    return [...kept, ...current.filter(id => !had.has(id))];
}

/**
 * The person's marriages by dates (marriageOrder as if not set by hand), the
 * dates of an editing session not saved yet (`overrides`) counted: what
 * "By dates" puts back. Stand-in families left out.
 */
export function marriageOrderByDates(data: StromData, personId: PersonId, overrides?: MarriageDateOverrides): PartnershipId[] {
    const person = data.persons[personId];
    if (!person) return [];
    const partnerships = { ...data.partnerships };
    for (const [id, o] of Object.entries(overrides ?? {}) as [PartnershipId, MarriageDateOverrides[PartnershipId]][]) {
        const union = partnerships[id];
        if (union && o) partnerships[id] = { ...union, ...o };
    }
    const { marriageOrderManual: _manual, ...byDates } = person;
    return marriageOrder({ ...data, persons: { ...data.persons, [personId]: byDates }, partnerships }, personId);
}

/** An editor's state of the order: the order (marriages only) and whether it is set by hand. */
export interface MarriageOrderState {
    order: PartnershipId[];
    manual: boolean;
}

/**
 * What an editor shows: the stored order and state, or the session's
 * (`pendingOrder` / `pendingManual`, null = untouched) — the session's order
 * reconciled with the unions there now; by dates the order follows the dates,
 * the session's dates counted.
 */
export function marriageOrderShown(
    data: StromData,
    personId: PersonId,
    pendingOrder: readonly PartnershipId[] | null,
    pendingManual: boolean | null,
    overrides?: MarriageDateOverrides,
): MarriageOrderState {
    const manual = pendingManual ?? isMarriageOrderManual(data, personId);
    if (!manual) return { order: marriageOrderByDates(data, personId, overrides), manual };
    const current = marriageOrder(data, personId);
    return { order: pendingOrder ? reconcileMarriageOrder(pendingOrder, current) : current, manual };
}

/**
 * What Save has to write for the session's state: 'set' (an order by hand,
 * new or changed), 'clear' (back to by dates) or null (nothing changed).
 */
export function marriageOrderChange(
    data: StromData,
    personId: PersonId,
    pendingOrder: readonly PartnershipId[] | null,
    pendingManual: boolean | null,
): 'set' | 'clear' | null {
    if (pendingManual === null) return null;
    const stored = isMarriageOrderManual(data, personId);
    if (!pendingManual) return stored ? 'clear' : null;
    if (!stored) return 'set';
    const current = marriageOrder(data, personId);
    const next = pendingOrder ? reconcileMarriageOrder(pendingOrder, current) : current;
    return next.some((id, i) => current[i] !== id) ? 'set' : null;
}

/**
 * Save the session's state (joins a running batch or edit session: one undo
 * step "Order of marriages: {name}" on its own). True when something changed.
 */
export function saveMarriageOrder(personId: PersonId, pendingOrder: readonly PartnershipId[] | null, pendingManual: boolean | null): boolean {
    const data = DataManager.getData();
    const change = marriageOrderChange(data, personId, pendingOrder, pendingManual);
    if (change === 'clear') return DataManager.clearMarriageOrder(personId);
    if (change === 'set') {
        const current = marriageOrder(data, personId);
        return DataManager.setMarriageOrder(personId, pendingOrder ? reconcileMarriageOrder(pendingOrder, current) : current);
    }
    return false;
}

/** The unions in a pair that goes against the dates (both of each pair get the dot), for an order set by hand. */
export function clashingUnions(
    data: StromData,
    personId: PersonId,
    state: MarriageOrderState,
    overrides?: MarriageDateOverrides,
): Set<PartnershipId> {
    if (!state.manual) return new Set();
    return new Set(marriageOrderClash(data, personId, state.order, overrides).pairs.flat());
}

/** What the arrows and "By dates" of one list do. */
export interface MarriageOrderHandlers {
    move(id: PartnershipId, dir: MarriageOrderDir): void;
    byDates(): void;
}

const handlersOf = new WeakMap<HTMLElement, MarriageOrderHandlers>();

/**
 * One delegated click handler on `root` (it stays while its content is drawn
 * anew): an arrow in a row with `data-mo-id` moves that union, `.mo-bydates`
 * goes back to the order by dates. Calling it again for the same root only
 * swaps the handlers.
 */
export function wireMarriageOrder(root: HTMLElement, handlers: MarriageOrderHandlers): void {
    const wired = handlersOf.has(root);
    handlersOf.set(root, handlers);
    if (wired) return;
    root.addEventListener('click', (e) => {
        const target = e.target as HTMLElement | null;
        const h = handlersOf.get(root);
        if (!target || !h) return;
        const arrow = target.closest<HTMLButtonElement>('button[data-mo-dir]');
        if (arrow && root.contains(arrow)) {
            const id = arrow.closest<HTMLElement>('[data-mo-id]')?.dataset.moId as PartnershipId | undefined;
            if (id && !arrow.disabled) h.move(id, arrow.dataset.moDir as MarriageOrderDir);
            return;
        }
        if (target.closest('.mo-bydates')) h.byDates();
    });
}

/**
 * Bring each row of `scope` (direct children, a row = an element with
 * `data-mo-id` and the elements after it up to the next row) into `order`,
 * moving the nodes only (typed values and listeners stay). Rows not in
 * `order` stay after them in place. Then the numbers (`.mo-n`, from
 * `ordinal`), the end arrows and the dots (`clash`) follow the order.
 */
export function arrangeMarriageRows(
    scope: HTMLElement,
    order: readonly PartnershipId[],
    clash: ReadonlySet<PartnershipId>,
    ordinal: (n: number) => string = strings.focus.unionOrdinal,
): void {
    const groups = new Map<PartnershipId, Element[]>();
    let current: Element[] | null = null;
    let end: Element | null = null;
    for (const el of [...scope.children]) {
        const id = (el as HTMLElement).dataset?.moId as PartnershipId | undefined;
        if (id) {
            current = [el];
            groups.set(id, current);
        } else if (current && !el.matches('.rel-add-btn, .mo-live')) {
            current.push(el);
        } else if (current) {
            end = end ?? el;
            current = null;
        }
    }
    const rows = order.map(id => groups.get(id)).filter((g): g is Element[] => !!g);
    // The first row of the list: rows go in front of it in turn.
    let cursor: Element | null = rows.length ? [...groups.values()][0][0] : null;
    for (const g of rows) {
        if (g[0] === cursor) {
            cursor = g[g.length - 1].nextElementSibling;
            continue;
        }
        for (const el of g) scope.insertBefore(el, cursor ?? end);
    }
    order.forEach((id, i) => {
        const row = groups.get(id)?.[0] as HTMLElement | undefined;
        if (!row) return;
        const n = row.querySelector('.mo-n');
        if (n) n.textContent = ordinal(i + 1);
        const up = row.querySelector<HTMLButtonElement>('button[data-mo-dir="up"]');
        const down = row.querySelector<HTMLButtonElement>('button[data-mo-dir="down"]');
        if (up) up.disabled = i === 0;
        if (down) down.disabled = i === order.length - 1;
        const dotAt = row.querySelector<HTMLElement>('.mo-dot-at');
        if (dotAt) dotAt.innerHTML = clash.has(id) ? marriageOrderDotHtml() : '';
    });
}

/** Put `text` in the live region of `root` (read by a screen reader). */
export function announceMarriageOrder(root: ParentNode, text: string): void {
    const live = root.querySelector<HTMLElement>('.mo-live');
    if (!live) return;
    // The same text twice is read again only after a change of the node.
    live.textContent = '';
    live.textContent = text;
}

/**
 * After a move of union `id` (its row drawn or moved): the focus on the same
 * arrow, or on the other one when it became the end; the row's head scrolled
 * into the view (nearest); the new place read ("Marie Nováková: 2 of 3").
 */
export function afterMarriageOrderMove(root: HTMLElement, id: PartnershipId, dir: MarriageOrderDir, name: string, n: number, m: number): void {
    const row = root.querySelector<HTMLElement>(`[data-mo-id="${CSS.escape(id)}"]`);
    if (row) {
        const same = row.querySelector<HTMLButtonElement>(`button[data-mo-dir="${dir}"]`);
        const other = row.querySelector<HTMLButtonElement>(`button[data-mo-dir="${dir === 'up' ? 'down' : 'up'}"]`);
        (same && !same.disabled ? same : other)?.focus({ preventScroll: true });
        row.scrollIntoView({ block: 'nearest' });
    }
    announceMarriageOrder(root, strings.marriageOrder.position(name, n, m));
}

/** After "By dates": the focus on the state (the button is gone), which a screen reader reads. */
export function afterMarriageOrderByDates(root: HTMLElement): void {
    root.querySelector<HTMLElement>('.mo-state')?.focus();
}

// ─── The small dialog "Order of marriages" (spec 152 §2) ──────────────────────

/** The overlay of the small dialog over the person page. */
export const MARRIAGE_ORDER_DIALOG_ID = 'marriage-order-modal';

/** The dialog's own order until Save (null = untouched, as the stored one). */
interface MarriageOrderDialog {
    personId: PersonId;
    pendingOrder: PartnershipId[] | null;
    pendingManual: boolean | null;
    onSaved?: () => void;
    opener: HTMLElement | null;
}

let dialog: MarriageOrderDialog | null = null;

const dialogEl = (): HTMLElement | null => document.getElementById(MARRIAGE_ORDER_DIALOG_ID);

/** The person may change the order here: not read-only, the person and the tree not locked. */
function canEditOrder(personId: PersonId): boolean {
    return !DataManager.isReadOnly() && !DataManager.isPersonLocked(personId);
}

/** "1842–1883", "* 1842", "† 1883" or ''. */
function lifeYears(p: Person | undefined): string {
    const b = yearOf(p?.birthDate), d = yearOf(p?.deathDate);
    if (b !== null && d !== null) return `${b}–${d}`;
    if (b !== null) return `* ${b}`;
    return d !== null ? `† ${d}` : '';
}

/** The partner of the person in union `id` (undefined for a missing one). */
function partnerOf(data: StromData, personId: PersonId, id: PartnershipId): Person | undefined {
    const u = data.partnerships[id];
    const other = u ? (u.person1Id === personId ? u.person2Id : u.person1Id) : undefined;
    return other ? data.persons[other] : undefined;
}

const nameOf = (p: Person | undefined): string => (p && shownNameOrEmpty(p)) || '?';

const partnerName = (data: StromData, personId: PersonId, id: PartnershipId): string => nameOf(partnerOf(data, personId, id));

/**
 * One marriage of the dialog: its number, "⚭ 1866" / "⚭ ?" with the dot of a
 * clash, the partner's name in the serif (whole in the title) with the years,
 * ↑ ↓ when the order may change.
 */
export function marriageOrderRowHtml(data: StromData, personId: PersonId, id: PartnershipId, i: number, n: number,
    clash: boolean, canEdit: boolean): string {
    const partner = partnerOf(data, personId, id);
    const name = nameOf(partner);
    const year = yearOf(data.partnerships[id]?.startDate);
    const years = lifeYears(partner);
    return `<div class="mo-row" role="listitem" data-mo-id="${esc(id)}">`
        + `<span class="mo-n">${esc(strings.focus.unionOrdinal(i + 1))}</span>`
        + `<span class="mo-when">⚭ ${year !== null ? year : '?'}<span class="mo-dot-at">${clash ? marriageOrderDotHtml() : ''}</span></span>`
        + `<span class="mo-who" title="${esc(name)}"><span class="mo-who-name">${esc(name)}</span>${years ? `<span class="mo-yrs">${esc(years)}</span>` : ''}</span>`
        + (canEdit ? marriageOrderMoveHtml(name, i, n) : '')
        + `</div>`;
}

/** The dialog's head: the state and, set by hand, "By dates" (wraps on a narrow width). */
function dialogHeadHtml(state: MarriageOrderState, canEdit: boolean): string {
    return marriageOrderStateHtml(state.manual, canEdit);
}

export const marriageOrderDialogMethods = uiModule({
    /**
     * "Order of marriages…" of the person page (spec 152 §2): a small dialog
     * on its own overlay over the page, which stays open. Its own order
     * until Save (one undo step "Order of marriages: {name}"); Cancel, × and
     * Esc drop it. `onSaved` after a Save that changed the order.
     */
    openMarriageOrderDialog(personId: PersonId, opts: { onSaved?: () => void } = {}): void {
        const data = DataManager.getData();
        const person = data.persons[personId];
        if (!person || !canEditOrder(personId) || marriageOrder(data, personId).length < 2) return;
        this.closeMarriageOrderDialog(false);
        const active = document.activeElement;
        dialog = {
            personId, pendingOrder: null, pendingManual: null, opener: active instanceof HTMLElement ? active : null,
            ...(opts.onSaved ? { onSaved: opts.onSaved } : {}),
        };
        const o = strings.marriageOrder;
        const st = marriageOrderShown(data, personId, null, null);
        const clash = clashingUnions(data, personId, st);
        const rows = st.order.map((id, i) => marriageOrderRowHtml(data, personId, id, i, st.order.length, clash.has(id), true)).join('');
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = MARRIAGE_ORDER_DIALOG_ID;
        overlay.innerHTML = `<div class="modal modal--sm mo-dlg" role="dialog" aria-modal="true" aria-labelledby="mo-dlg-title" data-skeleton="done">`
            + `<div class="modal-header"><h2 id="mo-dlg-title">${esc(o.dialogTitle(shownNameOrEmpty(person) || '?'))}</h2>`
            + `<button type="button" class="close-btn" data-mo-dlg="cancel" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
            + `<div class="modal-content">`
            + `<div class="mo-dlg-head">${dialogHeadHtml(st, true)}</div>`
            + marriageOrderNoteHtml(clash.size > 0)
            + `<div class="mo-list" role="list">${rows}</div>`
            + marriageOrderLiveHtml()
            + `</div>`
            + `<div class="buttons">`
            + `<button type="button" class="secondary" data-mo-dlg="cancel">${esc(strings.buttons.cancel)}</button>`
            + `<button type="button" class="primary" data-mo-dlg="save">${esc(strings.buttons.save)}</button>`
            + `</div></div>`;
        overlay.addEventListener('mousedown', e => { if (e.target === overlay) this.closeMarriageOrderDialog(); });
        overlay.addEventListener('click', e => {
            const act = (e.target as HTMLElement).closest<HTMLElement>('[data-mo-dlg]')?.dataset.moDlg;
            if (act === 'cancel') this.closeMarriageOrderDialog();
            else if (act === 'save') this.saveMarriageOrderDialog();
        });
        const modal = overlay.querySelector<HTMLElement>('.mo-dlg')!;
        wireMarriageOrder(modal, {
            move: (id, dir) => this.moveMarriageOrderDialog(id, dir),
            byDates: () => this.marriageOrderDialogByDates(),
        });
        document.body.appendChild(overlay);
        this.pushDialog(MARRIAGE_ORDER_DIALOG_ID);
        // The first arrow that can move (the order is what the dialog is for).
        modal.querySelector<HTMLButtonElement>('.mo-move button:not(:disabled)')?.focus({ preventScroll: true });
    },

    /** The dialog's head, note, rows and dots after a change of its order (the rows' nodes moved, the focus kept). */
    syncMarriageOrderDialog(): MarriageOrderState | null {
        const modal = dialogEl()?.querySelector<HTMLElement>('.mo-dlg');
        if (!modal || !dialog) return null;
        const data = DataManager.getData();
        const st = marriageOrderShown(data, dialog.personId, dialog.pendingOrder, dialog.pendingManual);
        const clash = clashingUnions(data, dialog.personId, st);
        const list = modal.querySelector<HTMLElement>('.mo-list');
        if (list) arrangeMarriageRows(list, st.order, clash);
        const head = modal.querySelector<HTMLElement>('.mo-dlg-head');
        if (head) head.innerHTML = dialogHeadHtml(st, true);
        modal.querySelector('.mo-note')?.remove();
        head?.insertAdjacentHTML('afterend', marriageOrderNoteHtml(clash.size > 0));
        return st;
    },

    /** ↑ / ↓ in the dialog: its order set by hand, the focus on the arrow, the new place read out. */
    moveMarriageOrderDialog(id: PartnershipId, dir: MarriageOrderDir): void {
        const modal = dialogEl()?.querySelector<HTMLElement>('.mo-dlg');
        if (!modal || !dialog || !canEditOrder(dialog.personId)) return;
        const data = DataManager.getData();
        const current = marriageOrderShown(data, dialog.personId, dialog.pendingOrder, dialog.pendingManual);
        const next = moveInOrder(current.order, id, dir);
        dialog.pendingOrder = next;
        dialog.pendingManual = true;
        this.syncMarriageOrderDialog();
        afterMarriageOrderMove(modal, id, dir, partnerName(data, dialog.personId, id), next.indexOf(id) + 1, next.length);
    },

    /** "By dates" in the dialog: back to the order by dates, the focus on the state. */
    marriageOrderDialogByDates(): void {
        const modal = dialogEl()?.querySelector<HTMLElement>('.mo-dlg');
        if (!modal || !dialog) return;
        dialog.pendingManual = false;
        dialog.pendingOrder = null;
        this.syncMarriageOrderDialog();
        afterMarriageOrderByDates(modal);
    },

    /** Save: the dialog's order written (one undo step), the tree and the page drawn anew. */
    saveMarriageOrderDialog(): void {
        const d = dialog;
        if (!d) return;
        const changed = canEditOrder(d.personId) && saveMarriageOrder(d.personId, d.pendingOrder, d.pendingManual);
        this.closeMarriageOrderDialog(false);
        if (changed) {
            TreeRenderer.render();
            d.onSaved?.();
        }
        focusBack(d.opener);
        // The change also redraws the page on the next frame (strom:user-change), which replaces the link:
        // the focus follows it to the link drawn anew, unless something else took it meanwhile.
        if (changed) requestAnimationFrame(() => requestAnimationFrame(() => {
            const at = document.activeElement;
            if (!at || at === document.body || !at.isConnected) focusBack(null);
        }));
    },

    /** Cancel, ×, Esc or a click outside: the dialog's order dropped. `focus`: back to what opened it. */
    closeMarriageOrderDialog(focus = true): void {
        const d = dialog;
        dialog = null;
        this.dialogStack = this.dialogStack.filter(id => id !== MARRIAGE_ORDER_DIALOG_ID);
        dialogEl()?.remove();
        if (focus && d) focusBack(d.opener);
    },
});

/** The focus back on the opener, or on the page's link drawn anew in its place. */
function focusBack(opener: HTMLElement | null): void {
    if (opener?.isConnected) { opener.focus({ preventScroll: true }); return; }
    document.querySelector<HTMLElement>('#person-page-modal [data-pp-action="marriage-order"]')?.focus({ preventScroll: true });
}
