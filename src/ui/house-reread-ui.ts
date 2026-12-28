/**
 * A contradiction of a house (spec 208 K2): what was not found in a source is found elsewhere. "Read again…" on the
 * house page opens a dialog of the source and the years (the research's own, editable, both needed) with the
 * research's estimate; its button asks the bridge (`POST /houses/reread`, the AI badge: the agent's task in the queue,
 * no terminal). "Settled" and its undo write the person's own word at once, no dialog.
 */

import { strings } from '../strings.js';
import { DataManager } from '../data.js';
import { houseLabel, type TreeHouse } from '../houses.js';
import {
    HOUSE_WRITE_TIMEOUT_MS, houseFeature, previewHouseReread, requestHouseReread, rereadYearsOk, settleHouseContradiction, type HouseResearch, type HouseWriteResult,
} from '../house-bridge.js';
import { houseSourceTitle } from '../house-page.js';
import { researchBridgeMark } from '../research-link.js';
import { researchBridgeActionLabel } from './research-open-mark.js';
import { houseUsd, houseWorkDuration } from './houses-auto-view.js';
import { runBusy } from './busy.js';
import { uiModule } from './module.js';
import { guardEdit } from './browse-mode-ui.js';

const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const HOUSE_REREAD_DIALOG_ID = 'house-reread-modal';

interface RereadState {
    ref: string;
    unknown: string;
    opener: HTMLElement | null;
    busy: boolean;
}

let open: RereadState | null = null;

/**
 * The source that would be read again: the one gone through with nothing found (`against`), never the one that
 * contradicts it (`source` of the contradiction). Its title in the tree, else the research's line.
 */
export function rereadSourceName(research: HouseResearch, unknown: string): string {
    const u = research.unknown.find(x => x.id === unknown);
    const line = research.passed.find(p => p.id === u?.against);
    return houseSourceTitle(DataManager.getData(), line?.source) ?? line?.what ?? u?.text ?? '';
}

const yearsLabel = (from: number, to: number): string => (from === to ? String(from) : `${from}–${to}`);

export const houseRereadMethods = uiModule({
    /** The dialog of a contradiction's reading; nothing where the research does not offer it. */
    openHouseReread(house: TreeHouse, unknown: string, opener?: HTMLElement | null): void {
        const b = this.houseResearchBridge();
        const research = this.housePageResearch(house);
        const u = research?.unknown.find(x => x.id === unknown);
        if (!b || !research || !u?.reread?.offer || !guardEdit('research') || DataManager.housesReadOnly()) return;
        if (!houseFeature(b.features, 'house.reread') || researchBridgeMark('house-reread') === 'none') return;
        this.closeHouseReread();
        const st: RereadState = { ref: research.id ?? research.key, unknown, opener: opener ?? null, busy: false };
        open = st;
        const P = strings.houses.page;
        const year = (id: 'from' | 'to', label: string): string => `<label class="hrr-year" for="hrr-${id}"><span>${esc(label)}</span>`
            + `<input type="text" inputmode="numeric" maxlength="4" autocomplete="off" id="hrr-${id}" value="${u.reread?.years?.[id] ?? ''}" required aria-describedby="hrr-error"></label>`;
        const overlay = document.createElement('div');
        overlay.id = HOUSE_REREAD_DIALOG_ID;
        overlay.className = 'modal-overlay active';
        overlay.innerHTML = '<form class="modal hpf-modal house-req-modal house-reread-modal" role="dialog" aria-modal="true" novalidate'
            + ' aria-labelledby="hrr-title" aria-describedby="hrr-what" data-skeleton="done">'
            + `<div class="modal-header hpf-header"><h2 id="hrr-title">${esc(strings.read.titleSource)} · ${esc(houseLabel(house.text))}</h2>`
            + `<button type="button" class="close-btn" data-hrr="cancel" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
            + '<div class="modal-content hpf-body">'
            + `<p class="hpf-area"><span class="hrr-label">${esc(P.rereadSource)}</span> <strong>${esc(rereadSourceName(research, unknown))}</strong></p>`
            + `<div class="hrr-years">${year('from', P.rereadFrom)}${year('to', P.rereadTo)}</div>`
            + '<p class="hmp-error" id="hrr-error" role="alert" hidden></p>'
            + `<p id="hrr-what">${esc(P.rereadWhat)}</p>`
            + `<p class="hpf-cost" id="hrr-cost" role="status">${esc(P.rereadCounting)}</p>`
            + '</div>'
            + `<div class="buttons hpf-foot"><button type="button" class="secondary" data-hrr="cancel">${esc(strings.buttons.cancel)}</button>`
            + `<button type="submit" class="primary" id="hrr-go">${researchBridgeActionLabel(P.rereadGo, 'house-reread')}</button></div></form>`;
        overlay.addEventListener('mousedown', e => { if (e.target === overlay) this.closeHouseReread(); });
        overlay.addEventListener('click', e => { if ((e.target as HTMLElement).closest('[data-hrr="cancel"]')) this.closeHouseReread(); });
        overlay.addEventListener('submit', e => { e.preventDefault(); void this.houseRereadGo(); });
        overlay.addEventListener('input', () => this.houseRereadError(''));
        document.body.appendChild(overlay);
        this.pushDialog(HOUSE_REREAD_DIALOG_ID);
        // Nothing starts without a click: Cancel has the focus.
        overlay.querySelector<HTMLElement>('.secondary')?.focus({ preventScroll: true });
        void this.houseRereadEstimate(st);
    },

    closeHouseReread(): void {
        const opener = open?.opener;
        const unknown = open?.unknown;
        open = null;
        document.getElementById(HOUSE_REREAD_DIALOG_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== HOUSE_REREAD_DIALOG_ID);
        // The page may have been drawn again meanwhile: its button of the same contradiction.
        const back = opener?.isConnected ? opener
            : unknown ? document.querySelector<HTMLElement>(`.hp-contra[data-unknown="${CSS.escape(unknown)}"] button`) : null;
        back?.focus({ preventScroll: true });
    },

    /** The estimate from the research's preview (nothing written): a refusal says why, and nothing can be sent. */
    async houseRereadEstimate(st: RereadState): Promise<void> {
        const b = this.houseResearchBridge();
        const r = b ? await previewHouseReread(b.base, st.ref, st.unknown, b.features) : null;
        const cost = document.getElementById('hrr-cost');
        if (open !== st || !cost) return;
        const P = strings.houses.page;
        if (r?.ok && !r.alive) {
            cost.textContent = strings.houses.req.cost(houseWorkDuration(r.estimate.minutes), houseUsd(r.estimate.usd));
            return;
        }
        cost.textContent = r?.ok ? P.rereadAlive : r ? this.houseRereadRefusal(r) : strings.live.waitingWrite.failed;
        document.getElementById('hrr-go')?.remove();
        // What the page offered is not so any more: read again.
        if (r?.ok || r?.code === 'reread-none' || r?.code === 'reread-settled') this.housePageStale(st.ref);
    },

    /** Why the research did not take it, in the app's words (the bridge's own sentence never shows). */
    houseRereadRefusal(r: Extract<HouseWriteResult, { ok: false }>): string {
        return r.code === 'unknown' ? strings.live.waitingWrite.writeFailed : this.houseFamilyError(r);
    },

    /** The sentence under the years ('' none), read with the fields. */
    houseRereadError(text: string): void {
        const el = document.getElementById('hrr-error');
        if (!el) return;
        el.textContent = text;
        el.hidden = !text;
        if (!text) document.querySelectorAll(`#${HOUSE_REREAD_DIALOG_ID} input[aria-invalid]`).forEach(i => i.removeAttribute('aria-invalid'));
    },

    async houseRereadGo(): Promise<void> {
        const st = open;
        const b = this.houseResearchBridge();
        const go = document.getElementById('hrr-go');
        if (!st || st.busy || !go) return;
        const field = (id: string) => document.getElementById(id) as HTMLInputElement;
        const from = field('hrr-from'), to = field('hrr-to');
        const year = (i: HTMLInputElement): number => (/^\d{3,4}$/.test(i.value.trim()) ? Number(i.value.trim()) : NaN);
        const range = { from: year(from), to: year(to) };
        const P = strings.houses.page;
        if (!rereadYearsOk(range.from, range.to)) {
            this.houseRereadError(P.rereadYears);
            const bad = Number.isNaN(range.from) ? from : to;
            bad.setAttribute('aria-invalid', 'true');
            bad.focus();
            return;
        }
        if (!b) { this.houseRereadError(strings.live.waitingWrite.failed); return; }
        st.busy = true;
        const r = await runBusy(go, () => requestHouseReread(b.base, st.ref, st.unknown, range, b.features),
            { label: strings.busy.sending, kind: 'write', timeoutMs: HOUSE_WRITE_TIMEOUT_MS + 5000 });
        st.busy = false;
        if (r?.ok) {
            this.housePageGot(r.house);
            this.showToast(r.made ? P.rereadToast(yearsLabel(range.from, range.to)) : P.rereadAlive, 5000);
            if (open === st) this.closeHouseReread();
            return;
        }
        if (!r) return;
        if (open === st) this.houseRereadError(this.houseRereadRefusal(r)); else this.showToast(this.houseRereadRefusal(r), 6000);
        if (r.code === 'reread-none' || r.code === 'reread-settled') this.housePageStale(st.ref);
    },

    /** "Settled" of a contradiction, or that taken back: the person's own word, written at once. */
    async settleHouseContradiction(house: TreeHouse, el: HTMLElement, settled: boolean): Promise<void> {
        const b = this.houseResearchBridge();
        const research = this.housePageResearch(house);
        const unknown = el.dataset.unknown ?? '';
        if (!b || !research || DataManager.housesReadOnly() || !guardEdit('research')) return;
        const ref = research.id ?? research.key;
        const r = await runBusy(el, () => settleHouseContradiction(b.base, ref, unknown, settled, b.features), { label: strings.busy.sending, kind: 'write' });
        if (!r) return;
        if (!r.ok) {
            this.showToast(this.houseRereadRefusal(r), 6000);
            if (r.code === 'reread-none') this.housePageStale(ref);
            return;
        }
        this.housePageGot(r.house);
        // The button changed its meaning in place: the focus stays at the contradiction.
        document.querySelector<HTMLElement>(`.hp-contra[data-unknown="${CSS.escape(unknown)}"] [data-hp-act="${settled ? 'unsettle' : 'settle'}"]`)?.focus({ preventScroll: true });
    },
});
