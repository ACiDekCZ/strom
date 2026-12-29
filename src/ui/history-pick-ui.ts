/**
 * History of places — selecting several events (spec 171 §2): "Select" in a detail (a region's, a place's, the
 * research's findings) and on the Hidden and Deleted tabs, the boxes before the rows, "Select all (n)" counted from
 * the data (the filter's when one is on), and the footer with the selection's actions: hide in the tree or at the
 * place, delete (one bulk write, confirmed), show again, restore. The selection lives only while its detail or tab
 * stays open (never in the tree, its change log, export or undo).
 */

import { strings, getCurrentLanguage, joinAnd } from '../strings.js';
import { MQ_MOBILE } from '../breakpoints.js';
import { type HistoryHideOp, type EffectiveHidden } from '../history.js';
import { manageCan, detailOwner, regionName, hiddenRows, type DetailEvent } from '../history-manage.js';
import {
    postBridgeDelete, postBridgeHide, HISTORY_BULK_MAX,
    type HistoryRefusedEvent, type HistoryWriteRefusal, type HistoryHideBulkBody,
} from '../history-bridge.js';
import { bulkBoxState } from '../section-search-filter.js';
import { busyButtonHtml } from './busy.js';
import { HISTORY_MANAGE_DIALOG_ID } from './history-ui.js';
import type { Drawn } from './history-manage-ui.js';
import { uiModule } from './module.js';
import type { ToastWorkEnd } from './toast.js';
import { writeRefusedText } from './house-write-said.js';

/** The Hidden tab's selection key. */
export const PICK_HIDDEN = 'tab:hidden';
/** The Deleted tab's selection key. */
export const PICK_DELETED = 'tab:deleted';

interface PickState {
    /** A detail's key, or the tab's (PICK_HIDDEN, PICK_DELETED). */
    key: string;
    /** Picked: event ids (a detail, Deleted) or `hiddenPickId` (Hidden). */
    ids: Set<string>;
    /** A write of the selection on its way (the footer's action locked). */
    busy: string | null;
    /** The last write's sentence (an error: `is-error`). */
    msg: { text: string; error: boolean } | null;
}

let pick: PickState | null = null;
/** Deletes of a whole region or place on their way (one at a time each). */
const deleting = new Set<string>();

/** What the selection is counted over: every row of the scope and those the filter (the search) shows. */
export interface PickPool {
    all: string[];
    shown: string[];
    /** A filter or a search narrows the list ("Select all the filter shows (n)"). */
    filtered: boolean;
}

/** The selection of a scope (null: not selecting there). */
export function pickedIn(key: string): ReadonlySet<string> | null {
    return pick && pick.key === key ? pick.ids : null;
}

/** A row of the Hidden tab, the same across reads (its hiding's target). */
export function hiddenPickId(h: EffectiveHidden): string {
    return [h.event ?? '', h.region ?? '', h.tree ? 'tree' : '', h.place ?? '', h.person ?? h.personId ?? ''].join('|');
}

/** A row's box (its `data-pick-id` is on the row). */
export function pickBoxHtml(id: string, on: boolean): string {
    return `<input type="checkbox" class="hp2-box hd-pick" data-pick="one" data-id="${esc(id)}" data-hfocus="pk:${esc(id)}"`
        + ` aria-label="${esc(strings.history.pick)}"${on ? ' checked' : ''}>`;
}

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function nowIso(): string {
    return new Date().toISOString();
}

function media(query: string): boolean {
    return typeof matchMedia === 'function' && matchMedia(query).matches;
}

function chunks<T>(list: readonly T[]): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < list.length; i += HISTORY_BULK_MAX) out.push(list.slice(i, i + HISTORY_BULK_MAX));
    return out;
}

/** A refused event's words in "{k} of {n} deleted; {n-k} failed: {why}." (a phrase, no full stop). */
function phrase(text: string): string {
    const t = text.trim().replace(/[.。]+$/, '');
    return t ? t[0].toLocaleLowerCase(getCurrentLanguage()) + t.slice(1) : t;
}

/** The hiding a row of the Hidden tab undoes (its Undo hides it again the same way). */
function hideOpOf(h: EffectiveHidden, at: string, show: boolean): HistoryHideOp {
    const d = show ? { do: 'show' as const } : {};
    if (h.region && !h.event) return { region: h.region, at, ...d };
    if (h.tree) return { event: h.event, tree: true, at, ...d };
    if (h.place) return { event: h.event, place: h.place, at, ...d };
    return { event: h.event, ...(h.personId ? { personId: h.personId } : {}), ...(h.person ? { personRefn: h.person } : {}), at, ...d };
}

export const historyPickMethods = uiModule({
    /** The selection ends (the dialog closes, another detail or tab opens). */
    historyPickReset(): void {
        pick = null;
    },

    /** Selecting goes in a scope: a detail hides (and maybe deletes), Hidden shows again, Deleted restores in bulk. */
    historyPickCan(d: Drawn, key: string): boolean {
        if (key === PICK_HIDDEN) return manageCan(d.env, 'hide') || manageCan(d.env, 'hideAll');
        if (key === PICK_DELETED) return manageCan(d.env, 'deleteBulk') && !!d.base;
        return manageCan(d.env, 'hide');
    },

    /** "Select" / "Done" of a scope with rows ('' none). */
    historyPickButtonHtml(d: Drawn, key: string, has: boolean): string {
        if (!has || !this.historyPickCan(d, key)) return '';
        const on = pick?.key === key;
        return `<button type="button" class="secondary hm-pick-btn" data-hm="pick" data-key="${esc(key)}" aria-pressed="${on}" data-hfocus="pick">`
            + `${esc(on ? strings.history.pickDone : strings.history.pick)}</button>`;
    },

    /** The rows the selection is counted over (null: not selecting). */
    historyPickPool(d: Drawn): PickPool | null {
        if (!pick || !d.payload) return null;
        if (pick.key === PICK_HIDDEN || pick.key === PICK_DELETED) return this.historyManagePickPool(d, pick.key);
        return this.historyDetailPickPool(d, pick.key);
    },

    /** "Select all (n)" over the rows (with a filter on: "Select all the filter shows (n)"); '' not selecting there. */
    historyPickHeadHtml(d: Drawn, key: string): string {
        if (pick?.key !== key) return '';
        const pool = this.historyPickPool(d);
        if (!pool || !pool.shown.length) return '';
        const h = strings.history;
        const state = bulkBoxState(pool.shown, pick.ids);
        return '<div class="hm-pick-head"><label class="hp2-all">'
            + `<input type="checkbox" class="hp2-all-box" data-pick="all" data-hfocus="pickAll"${state === 'all' ? ' checked' : ''}`
            + `${state === 'some' ? ' data-mixed="1" aria-checked="mixed"' : ''}>`
            + `<span class="hp2-all-text">${esc(pool.filtered ? h.pickAllShown(pool.shown.length) : h.pickAll(pool.shown.length))}</span></label></div>`;
    },

    /** "Select" / "Done". */
    historyPickToggle(key: string): void {
        pick = pick?.key === key ? null : { key, ids: new Set(), busy: null, msg: null };
        this.renderHistoryManage();
        this.historyPickRefocus('pick');
    },

    /** The focused control again after a redraw (`data-hfocus`, or the footer's `data-pf`). */
    historyPickRefocus(focus: string, footer = false): void {
        const sel = footer ? `[data-pf="${CSS.escape(focus)}"]` : `[data-hfocus="${CSS.escape(focus)}"]`;
        document.querySelector<HTMLElement>(`#${HISTORY_MANAGE_DIALOG_ID} ${sel}`)?.focus({ preventScroll: true });
    },

    /** A box changed: one row, or all the shown ones (all picked: they drop; else the rest are picked). */
    historyPickBox(input: HTMLInputElement): void {
        const d = this.historyManageDrawn();
        if (!pick || !d) return;
        if (input.dataset.pick === 'all') {
            const pool = this.historyPickPool(d);
            if (!pool) return;
            const state = bulkBoxState(pool.shown, pick.ids);
            for (const id of pool.shown) {
                if (state === 'all') pick.ids.delete(id); else pick.ids.add(id);
            }
        } else {
            const id = input.dataset.id ?? '';
            if (input.checked) pick.ids.add(id); else pick.ids.delete(id);
        }
        pick.msg = null;
        const focus = input.dataset.hfocus ?? '';
        this.renderHistoryManage();
        this.historyPickRefocus(focus);
    },

    /** A click on a row while selecting (not on its buttons and links): its box flips. True: taken. */
    historyPickRowClick(e: MouseEvent): boolean {
        if (!pick) return false;
        const t = e.target as HTMLElement;
        const row = t.closest<HTMLElement>('[data-pick-id]');
        if (!row || t.closest('button, a, input, select, label, textarea')) return false;
        const id = row.dataset.pickId ?? '';
        if (!pick.ids.delete(id)) pick.ids.add(id);
        pick.msg = null;
        this.renderHistoryManage();
        this.historyPickRefocus(`pk:${id}`);
        return true;
    },

    /**
     * The dialog's footer (§2): while selecting "{n} selected" (with those outside the filter), Clear selection, the
     * selection's actions and the last write's sentence — Close steps aside (× stays); else Close alone.
     */
    historyPickFoot(d: Drawn | null): void {
        const modal = document.getElementById(HISTORY_MANAGE_DIALOG_ID);
        const foot = modal?.querySelector<HTMLElement>('.history-manage-modal > .buttons');
        if (!modal || !foot) return;
        const active = document.activeElement as HTMLElement | null;
        const focus = active && foot.contains(active) ? active.dataset.pf ?? '' : '';
        foot.querySelectorAll('[data-pick-foot]').forEach(n => n.remove());
        const close = foot.querySelector<HTMLElement>('[data-dismiss]');
        const pool = d && pick ? this.historyPickPool(d) : null;
        // Selecting in a scope that is not on the screen any more (its detail or tab left): it ends.
        if (pick && d?.payload && !pool) pick = null;
        const on = !!(pick && d?.payload && pool);
        foot.classList.toggle('hm-foot-pick', on);
        if (close) close.hidden = on;
        modal.querySelectorAll<HTMLInputElement>('input[data-mixed="1"]').forEach(i => { i.indeterminate = true; });
        if (!on || !pick || !pool || !d) return;
        // Rows gone (deleted, restored, shown again) leave the selection.
        if (!pick.busy) {
            const all = new Set(pool.all);
            for (const id of [...pick.ids]) if (!all.has(id)) pick.ids.delete(id);
        }
        const h = strings.history;
        const n = pick.ids.size;
        const shown = new Set(pool.shown);
        const outside = [...pick.ids].filter(id => !shown.has(id)).length;
        const btn = (pf: string, label: string, cls: string, opts: { disabled?: boolean; busyLabel?: string } = {}): string => {
            const busy = pick!.busy === pf;
            const off = (opts.disabled || (!!pick!.busy && !busy)) ? ' disabled' : '';
            return `<button type="button" class="${cls}" data-hm="pf" data-pf="${pf}"${off}`
                + `${busy ? ' aria-busy="true" aria-disabled="true" data-busy="busy"' : ''}>`
                + (opts.busyLabel ? busyButtonHtml(esc(label), opts.busyLabel) : esc(label)) + '</button>';
        };
        const acts: string[] = [];
        let msg = pick.msg;
        if (pick.key === PICK_HIDDEN) {
            acts.push(btn('show', h.showPicked, 'primary', { disabled: !n, busyLabel: strings.busy.saving }));
        } else if (pick.key === PICK_DELETED) {
            acts.push(btn('restoreAll', h.restoreAll(pool.all.length), 'secondary', { busyLabel: strings.busy.saving }));
            acts.push(btn('restore', h.restorePicked, 'primary', { disabled: !n, busyLabel: strings.busy.saving }));
        } else {
            const owner = detailOwner(pick.key);
            const up = d.env.bridgeUp;
            const canTree = manageCan(d.env, 'hideAll');
            const canPlace = up && owner.kind === 'site' && manageCan(d.env, 'hide');
            const canDelete = manageCan(d.env, 'deleteBulk') && !!d.base;
            const m = owner.kind === 'site' ? d.names.place(owner.id) : '';
            const only = (canTree ? 1 : 0) + (canPlace ? 1 : 0) + (canDelete ? 1 : 0) === 1;
            if (canTree && canPlace && media(MQ_MOBILE)) {
                acts.push(btn('hideMenu', h.pickHide, 'secondary', { disabled: !n }));
            } else {
                if (canPlace) acts.push(btn('hidePlace', h.pickHidePlace(m), 'secondary', { disabled: !n }));
                if (canTree) acts.push(btn('hideTree', h.pickHideTree, only ? 'primary' : 'secondary', { disabled: !n }));
            }
            if (canDelete) acts.push(btn('delete', h.pickDelete, 'secondary hm-pick-danger', { disabled: !n, busyLabel: h.pickDeleting(n) }));
            if (!msg && !up) msg = { text: h.pickNoBridge, error: false };
            else if (!msg && !canDelete && d.features.includes('history.delete')) msg = { text: h.pickOlder, error: false };
        }
        const sum = outside
            ? `<p class="hm-pick-sum research-overview__bulk-hidden" data-pick-foot role="status">${esc(strings.live.bulkSelectedHidden(n, outside))}</p>`
            : `<p class="hm-pick-sum" data-pick-foot role="status">${esc(h.picked(n))}</p>`;
        const html = sum
            + (outside ? `<button type="button" class="link hm-pick-clear" data-pick-foot data-hm="pf" data-pf="clearOutside">${esc(h.pickOutsideClear)}</button>` : '')
            + (n ? `<button type="button" class="link hm-pick-clear" data-pick-foot data-hm="pf" data-pf="clear">${esc(h.pickClear)}</button>` : '')
            + `<span class="hm-pick-acts" data-pick-foot>${acts.join('')}</span>`
            + (msg ? `<p class="hm-pick-msg${msg.error ? ' is-error' : ''}" data-pick-foot role="status">${esc(msg.text)}</p>` : '');
        foot.insertAdjacentHTML('afterbegin', html);
        if (focus) this.historyPickRefocus(focus, true);
    },

    /** A footer action (`data-pf`). */
    historyPickAction(pf: string, el: HTMLElement): void {
        const d = this.historyManageDrawn();
        if (!pick || !d) return;
        switch (pf) {
            case 'clear':
                pick.ids.clear();
                pick.msg = null;
                this.renderHistoryManage();
                this.historyPickRefocus('pickAll');
                return;
            case 'clearOutside': {
                const pool = this.historyPickPool(d);
                const shown = new Set(pool?.shown ?? []);
                for (const id of [...pick.ids]) if (!shown.has(id)) pick.ids.delete(id);
                this.renderHistoryManage();
                this.historyPickRefocus('clear', true);
                return;
            }
            case 'hideTree': void this.historyPickHide('tree'); return;
            case 'hidePlace': void this.historyPickHide('place'); return;
            case 'hideMenu': this.historyPickHideSheet(el); return;
            case 'delete': void this.historyPickDelete(); return;
            case 'show': this.historyPickShow(); return;
            case 'restore': void this.historyPickRestore(false); return;
            case 'restoreAll': void this.historyPickRestore(true); return;
            default: return;
        }
    },

    /** Phone, a place's detail: "Hide…" — at the place, or in the whole tree. */
    historyPickHideSheet(anchor: HTMLElement): void {
        const d = this.historyManageDrawn();
        if (!pick || !d) return;
        const h = strings.history;
        const owner = detailOwner(pick.key);
        const m = d.names.place(owner.id);
        const head = h.picked(pick.ids.size);
        const sheet = this.showLifelineHistorySheet('hm-menu-sheet hm-pick-sheet', 'menu', head,
            `<div class="pm-lifeline-hsheet-head">${esc(head)}</div><div class="bottom-sheet-items">`
            + `<button type="button" role="menuitem" class="bottom-sheet-item pm-lifeline-hsheet-item" data-scope="place"><span class="pm-lifeline-hmenu-label">${esc(h.pickHideAtPlace(m))}</span></button>`
            + `<button type="button" role="menuitem" class="bottom-sheet-item pm-lifeline-hsheet-item" data-scope="tree"><span class="pm-lifeline-hmenu-label">${esc(h.pickHideWholeTree)}</span></button></div>`
            + `<button type="button" class="bottom-sheet-item pm-lifeline-hsheet-cancel">${esc(strings.buttons.cancel)}</button>`);
        sheet.addEventListener('click', (e) => {
            const target = e.target as HTMLElement;
            const row = target.closest<HTMLElement>('[data-scope]');
            if (row) {
                this.hideBottomSheet();
                void this.historyPickHide(row.dataset.scope === 'place' ? 'place' : 'tree');
            } else if (target.closest('.pm-lifeline-hsheet-cancel')) {
                this.hideBottomSheet();
                anchor.focus({ preventScroll: true });
            }
        });
        sheet.addEventListener('keydown', (e) => this.lifelineHistoryMenuKeys(e, sheet));
        sheet.querySelector<HTMLElement>('[data-scope]')?.focus({ preventScroll: true });
    },

    /**
     * Hide the selection in the tree or at the place: with `history.hide.bulk` one write per 500 events (its `hidden`
     * taken at once), else each into the queue as one hiding (sent one by one; without the bridge when it runs).
     */
    async historyPickHide(where: 'tree' | 'place'): Promise<void> {
        const d = this.historyManageDrawn();
        if (!pick || !d || pick.busy) return;
        const h = strings.history;
        const ids = [...pick.ids];
        if (!ids.length) return;
        const owner = detailOwner(pick.key);
        const place = where === 'place' ? d.names.place(owner.id) : '';
        const ok = await this.historyHideMany(d, ids, place, false);
        if (!ok) return;
        pick = null;
        this.renderHistoryManage();
        const text = where === 'place' ? h.hiddenNPlace(ids.length, place) : h.hiddenNTree(ids.length);
        this.showToast(text, 8000, {
            kind: 'history-hide',
            action: { label: h.undo, run: () => { void this.historyHideMany(this.historyManageDrawn() ?? d, ids, place, true); } },
        });
    },

    /** Hidings (or their show) of events in the tree (`place` '') or at a place: bulk where it goes, else queued. */
    async historyHideMany(d: Drawn, ids: string[], place: string, show: boolean): Promise<boolean> {
        const at = nowIso();
        const each = async (list: string[]): Promise<void> => {
            for (const event of list) {
                await this.applyHistoryHide(place ? { event, place, at, ...(show ? { do: 'show' } : {}) } : { event, tree: true, at, ...(show ? { do: 'show' } : {}) });
            }
        };
        if (!(manageCan(d.env, 'hideBulk') && d.base)) {
            await each(ids);
            return true;
        }
        if (pick) { pick.busy = place ? 'hidePlace' : 'hideTree'; this.renderHistoryManage(); }
        try {
            for (const part of chunks(ids)) {
                const body: HistoryHideBulkBody = place
                    ? { events: part, place, ...(show ? { do: 'show' as const } : {}) }
                    : { events: part, tree: true, ...(show ? { do: 'show' as const } : {}) };
                const before = this.researchHeadNow(d.rid);
                const r = await postBridgeHide(d.base, body, d.features);
                if (r.ok) {
                    if (r.head && r.head !== r.parent) this.researchTakeOwnWriteHead(d.rid, before, r.head, r.parent);
                    await this.historyTakeHidden(d.rid, r.hidden);
                    continue;
                }
                if (r.code === 'invalid') {
                    if (pick) pick.msg = { text: writeRefusedText(r, held => this.researchWriteHeldText(held, false).toast), error: true };
                    return false;
                }
                // Busy, held or no answer: the rest waits in the queue like any hiding.
                await each(part);
            }
            return true;
        } finally {
            if (pick) pick.busy = null;
            this.renderHistoryManage();
        }
    },

    /** The words of a bulk write's refused events ("the research removed them itself", "gone"). */
    historyPickRefusedWhy(refused: readonly HistoryRefusedEvent[]): string {
        const h = strings.history;
        return phrase(refused.every(r => r.code === 'history.retracted') ? h.errRetracted : h.errGone);
    },

    /**
     * "Delete…" of the selection (§2): confirmed with what goes where (the catalogue of the regions and every tree on
     * this computer; local events in this tree only), "Only hide" instead where it goes; one write per 500 events.
     */
    async historyPickDelete(): Promise<void> {
        const d = this.historyManageDrawn();
        if (!pick || !d?.payload || !d.base || pick.busy) return;
        const h = strings.history;
        const lang = getCurrentLanguage();
        const key = pick.key;
        const owner = detailOwner(key);
        const ids = new Set(pick.ids);
        const rows: DetailEvent[] = this.historyDetailRows(d, key).filter(r => ids.has(r.ev.id));
        if (!rows.length) return;
        const p = d.payload;
        const local = rows.filter(r => r.ev.scope === 'local').length;
        const shared = rows.length - local;
        const groups = [...new Set(rows.filter(r => r.ev.scope !== 'local').map(r => r.ev.scope === 'region' && r.ev.region
            ? regionName(p.regions?.[r.ev.region.id] ?? r.ev.region, lang) : r.ev.place ? d.names.place(r.ev.place.key) : ''))].filter(Boolean);
        const trees = Math.max(0, ...rows.map(r => r.ev.scope === 'region' && r.ev.region ? p.regions?.[r.ev.region.id]?.trees ?? 0
            : r.ev.scope === 'place' && r.ev.place ? p.places[r.ev.place.key]?.trees ?? 0 : 0));
        const body = [shared ? h.deleteNBody(shared, joinAnd(lang, groups), trees || undefined) : '', local ? h.deleteNLocal(local) : '']
            .filter(Boolean).join(' ');
        const site = owner.kind === 'site';
        const m = site ? d.names.place(owner.id) : '';
        const hideTree = !site && manageCan(d.env, 'hideAll');
        const hidePlace = site && manageCan(d.env, 'hide');
        const choices: { id: string; label: string; variant?: 'default' | 'danger' }[] = [];
        if (hidePlace) choices.push({ id: 'hide', label: h.hideAtPlaceOnly(m) });
        else if (hideTree) choices.push({ id: 'hide', label: h.deleteOnlyHide });
        choices.push({ id: 'delete', label: h.deleteConfirm, variant: 'danger' });
        const asked = this.showChoice(body, h.deleteNTitle(rows.length), choices);
        requestAnimationFrame(() => document.getElementById('confirm-cancel-btn')?.focus());
        const chosen = await asked;
        if (chosen === 'hide') { void this.historyPickHide(hidePlace ? 'place' : 'tree'); return; }
        if (chosen !== 'delete' || !pick || pick.key !== key) return;
        await this.historyPickWriteDelete(d, rows.map(r => r.ev.id));
    },

    /** The bulk delete's writes; done ones leave at once, the refused stay selected with the sentence why. */
    async historyPickWriteDelete(d: Drawn, ids: string[]): Promise<void> {
        if (!pick || !d.base) return;
        const h = strings.history;
        pick.busy = 'delete';
        pick.msg = null;
        this.renderHistoryManage();
        const done: string[] = [];
        const refused: HistoryRefusedEvent[] = [];
        let failed: HistoryWriteRefusal | null = null;
        for (const part of chunks(ids)) {
            const before = this.researchHeadNow(d.rid);
            const r = await postBridgeDelete(d.base, { events: part }, d.features);
            if (!r.ok) { failed = r; break; }
            const partDone = r.done ?? part.filter(id => !(r.refused ?? []).some(x => x.event === id));
            done.push(...partDone);
            refused.push(...(r.refused ?? []));
            this.historyDetailMarkGone(partDone, true);
            this.historyManageWritten(d.rid, before, r);
        }
        if (!pick) return;
        pick.busy = null;
        for (const id of done) pick.ids.delete(id);
        if (failed && !done.length) {
            pick.msg = { text: this.historyDetailRefusedText(failed), error: true };
            if (failed.code === 'gone') void this.readBridgeHistory(d.rid);
        } else if (failed || refused.length) {
            const why = failed ? phrase(this.historyDetailRefusedText(failed)) : this.historyPickRefusedWhy(refused);
            pick.msg = { text: h.deletedPartly(done.length, ids.length, why), error: true };
        } else {
            pick = null;
        }
        this.renderHistoryManage();
        if (pick) this.historyPickRefocus('delete', true);
        if (done.length) this.historyDeletedToast(d, done);
    },

    /** "{n} events deleted." with Undo (the same events restored, its end in the toast). */
    historyDeletedToast(d: Drawn, done: string[]): void {
        const h = strings.history;
        this.showToast(h.deletedN(done.length), 8000, {
            action: {
                label: h.undo,
                run: () => this.historyRestoreMany(this.historyManageDrawn() ?? d, done),
                work: { label: strings.busy.reverting },
            },
        });
    },

    /** Restore events (Undo of a bulk delete): the toast's end. */
    async historyRestoreMany(d: Drawn, ids: string[]): Promise<ToastWorkEnd> {
        const h = strings.history;
        if (!d.base) return { ok: false, text: strings.live.waitingWrite.writeFailed, whole: true };
        let n = 0;
        for (const part of chunks(ids)) {
            const before = this.researchHeadNow(d.rid);
            const r = await postBridgeDelete(d.base, { events: part, do: 'restore' }, d.features);
            if (!r.ok) {
                this.renderHistoryManage();
                return { ok: false, text: this.historyDetailRefusedText(r), whole: true, retry: r.code !== 'gone' };
            }
            const back = r.done ?? part;
            n += back.length;
            this.historyDetailMarkGone(back, false);
            this.historyManageWritten(d.rid, before, r);
        }
        this.renderHistoryManage();
        return { ok: true, text: h.restoredN(n) };
    },

    /** The Hidden tab: the selected hidings undone (tree and place ones in bulk where it goes), Undo hides them again. */
    historyPickShow(): void {
        const d = this.historyManageDrawn();
        if (!pick || !d?.payload || pick.busy) return;
        const h = strings.history;
        const ids = pick.ids;
        const hides = hiddenRows(d.payload, d.env, d.names).map(r => r.hide).filter(x => ids.has(hiddenPickId(x)));
        if (!hides.length) return;
        const run = async (show: boolean): Promise<void> => {
            const dd = this.historyManageDrawn() ?? d;
            const at = nowIso();
            const bulk = manageCan(dd.env, 'hideBulk') && !!dd.base;
            const tree = hides.filter(x => x.event && x.tree).map(x => x.event!);
            const byPlace = new Map<string, string[]>();
            for (const x of hides) if (x.event && !x.tree && x.place) byPlace.set(x.place, [...(byPlace.get(x.place) ?? []), x.event]);
            const rest = hides.filter(x => !(x.event && (x.tree || x.place)));
            if (bulk) {
                if (tree.length) await this.historyHideMany(dd, tree, '', show);
                for (const [place, evs] of byPlace) await this.historyHideMany(dd, evs, place, show);
                for (const x of rest) await this.applyHistoryHide(hideOpOf(x, at, show));
            } else {
                for (const x of hides) await this.applyHistoryHide(hideOpOf(x, at, show));
            }
        };
        pick = null;
        void run(true).then(() => this.renderHistoryManage());
        this.renderHistoryManage();
        this.showToast(h.shownN(hides.length), 8000, {
            kind: 'history-hide',
            action: { label: h.undo, run: () => { void run(false); } },
        });
    },

    /** The Deleted tab: the selected (or all) events restored; Undo deletes them again. */
    async historyPickRestore(all: boolean): Promise<void> {
        const d = this.historyManageDrawn();
        if (!pick || !d?.base || pick.busy) return;
        const h = strings.history;
        const ids = [...pick.ids];
        if (!all && !ids.length) return;
        pick.busy = all ? 'restoreAll' : 'restore';
        pick.msg = null;
        this.renderHistoryManage();
        const before = this.researchHeadNow(d.rid);
        const r = all ? await postBridgeDelete(d.base, { all: true, do: 'restore' }, d.features) : null;
        let done: string[] = [];
        let failed: HistoryWriteRefusal | null = null;
        if (r) {
            if (r.ok) { done = r.done ?? []; this.historyManageWritten(d.rid, before, r); } else failed = r;
        } else {
            for (const part of chunks(ids)) {
                const b = this.researchHeadNow(d.rid);
                const x = await postBridgeDelete(d.base, { events: part, do: 'restore' }, d.features);
                if (!x.ok) { failed = x; break; }
                done.push(...(x.done ?? part));
                this.historyManageWritten(d.rid, b, x);
            }
        }
        if (!pick) return;
        pick.busy = null;
        this.historyDetailMarkGone(done, false);
        if (failed) {
            pick.msg = { text: this.historyDetailRefusedText(failed), error: true };
            this.renderHistoryManage();
            return;
        }
        pick = null;
        this.renderHistoryManage();
        this.showToast(h.restoredN(done.length), 8000, {
            action: {
                label: h.undo,
                run: async (): Promise<ToastWorkEnd> => {
                    const dd = this.historyManageDrawn() ?? d;
                    if (!dd.base) return { ok: false, text: strings.live.waitingWrite.writeFailed, whole: true };
                    const b = this.researchHeadNow(dd.rid);
                    const x = await postBridgeDelete(dd.base, { events: done }, dd.features);
                    if (!x.ok) return { ok: false, text: this.historyDetailRefusedText(x), whole: true, retry: x.code !== 'gone' };
                    this.historyManageWritten(dd.rid, b, x);
                    this.renderHistoryManage();
                    return { ok: true, text: h.deletedN((x.done ?? done).length) };
                },
                work: { label: strings.busy.reverting },
            },
        });
    },

    /** "Delete everything of the region…" (§2): always confirmed with its count; one write `{region}`. */
    async historyDeleteAllRegion(key: string): Promise<void> {
        const d = this.historyManageDrawn();
        if (!d?.payload || !d.base || deleting.has(key)) return;
        const h = strings.history;
        const p = d.payload;
        const n = p.events.filter(e => e.scope === 'region' && e.region?.id === key).length;
        if (!n) return;
        const r = regionName(p.regions?.[key] ?? { id: key }, getCurrentLanguage());
        const asked = this.showChoice(h.deleteAllRegionBody(r, p.regions?.[key]?.trees || undefined), h.deleteAllRegionTitle(n, r),
            [{ id: 'delete', label: h.deleteConfirm, variant: 'danger' }]);
        requestAnimationFrame(() => document.getElementById('confirm-cancel-btn')?.focus());
        if (await asked !== 'delete') return;
        await this.historyDeleteAllWrite(d, key, { region: key }, key);
    },

    /**
     * "Delete everything at the place…" (§2, O-A): its own history and the tree's local events there; the regions'
     * events stay (said with their count). Always confirmed; one write `{place: <its record id>}`.
     */
    async historyDeleteAllPlace(key: string): Promise<void> {
        const d = this.historyManageDrawn();
        const place = d?.payload?.places[key];
        if (!d?.payload || !d.base || !place?.id || deleting.has(`place:${key}`)) return;
        const h = strings.history;
        const lang = getCurrentLanguage();
        const p = d.payload;
        const byId = new Map(p.events.map(e => [e.id, e]));
        const evs = place.events.map(id => byId.get(id)).filter(e => !!e);
        const mine = evs.filter(e => e.scope !== 'region').length;
        const kept = evs.filter(e => e.scope === 'region');
        if (!mine) return;
        const m = d.names.place(key);
        const keptNames = [...new Set(kept.map(e => regionName(p.regions?.[e.region?.id ?? ''] ?? e.region ?? { id: '' }, lang)))].filter(Boolean);
        const body = [h.deleteAllPlaceBody(m, mine), kept.length ? h.deleteAllPlaceKeep(joinAnd(lang, keptNames), kept.length) : ''].filter(Boolean).join(' ');
        const asked = this.showChoice(body, h.deleteAllPlaceTitle(m), [{ id: 'delete', label: h.deleteConfirm, variant: 'danger' }]);
        requestAnimationFrame(() => document.getElementById('confirm-cancel-btn')?.focus());
        if (await asked !== 'delete') return;
        await this.historyDeleteAllWrite(d, `place:${key}`, { place: place.id }, `place:${key}`);
    },

    /** The write of "Delete everything…": a toast with Undo (the events done restored), a refusal by the row's rules. */
    async historyDeleteAllWrite(d: Drawn, lock: string, body: { region: string } | { place: string }, rowKey: string): Promise<void> {
        if (!d.base) return;
        deleting.add(lock);
        try {
            const before = this.researchHeadNow(d.rid);
            const r = await postBridgeDelete(d.base, body, d.features);
            if (!r.ok) { this.historyManageRefused(rowKey, r); return; }
            const done = r.done ?? [];
            this.historyDetailMarkGone(done, true);
            this.historyManageWritten(d.rid, before, r);
            this.renderHistoryManage();
            if (done.length) this.historyDeletedToast(d, done);
        } finally {
            deleting.delete(lock);
        }
    },
});
