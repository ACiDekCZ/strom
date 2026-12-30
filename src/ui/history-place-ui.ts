/**
 * History of places — a place's own history on request (spec 1028 §6a,
 * research R6): the confirmation with the estimate before anything is spent,
 * and "Search again in the research" of a place done.
 *
 * The research starts a place's own history only in its terminal: `POST
 * /history/place {place: "L…"}` answers `403 history.link` with the link the
 * app opens (the terminal says the estimate and asks). Only a research that
 * says `history.place.direct` takes it over the bridge (200: first in line).
 *
 * spec 171 §4: a research with `history.plan` plans it over the bridge (`POST /history/plan {place, first?, redo?}`):
 * the same confirmation with the cost, "First" as a box, "Plan (AI)" — no terminal; "Search again" of a place done
 * likewise (`redo`). Without it, as before.
 */

import { researchActionLabel, researchMarkFlags, type ResearchNoteLink } from './research-open-mark.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { manageCan, manageSwitchOn, placeHistState, planSessions, tasksAtWork } from '../history-manage.js';
import { historyPlaceOfferable, historyWaiting, pickHistoryText } from '../history.js';
import { postBridgePlace, postBridgePlan, HISTORY_WRITE_TIMEOUT_MS, type HistoryWriteRefusal } from '../history-bridge.js';
import { HISTORY_PLACE_DIRECT_FEATURE, researchDeviceAllows, researchLinkMark, researchUrlMark } from '../research-link.js';
import { researchBridgeAgentLabel } from './research-open-mark.js';
import { uiModule } from './module.js';
import { inDeviceMode } from './device-mode-ui.js';
import { runBusy } from './busy.js';
import { onResearchCameUp } from './research-came-up.js';
import { writeRefusedText } from './house-write-said.js';

/** Places whose history is asked again and not answered yet (B192). */
const placeAgainAsking = new Set<string>();

export const HISTORY_PLACE_DIALOG_ID = 'history-place-modal';

interface PlaceFindState {
    /** The payload's place key. */
    key: string;
    /** The research's place record ("L0001"). */
    id: string;
    rid: string;
    name: string;
    /** The bridge takes it itself (`history.place.direct`) and has not said otherwise yet. */
    direct: boolean;
    /** The link the bridge answered with (the direct form switched to the terminal). */
    link: string;
    busy: boolean;
    /** spec 171 §4: planned over the bridge (`history.plan`); `redo` — a place done searched again; `first` — its box. */
    plan: boolean;
    redo: boolean;
    first: boolean;
    /** A refusal's sentence, with its link; `off`: the research not running (the mark says it, spec 172 §6). */
    note: { text: string; link?: ResearchNoteLink; off?: true } | null;
    /** Focus goes back here on close. */
    opener: HTMLElement | null;
}

let state: PlaceFindState | null = null;

// Spec 172 §6: switched on from the mark, the open confirmation goes again (its button no longer greyed).
onResearchCameUp(function () {
    if (!state?.note?.off) return;
    state.note = null;
    this.renderHistoryPlaceFind();
});

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export const historyPlaceMethods = uiModule({
    /**
     * §6a.3: the confirmation of a place's own history (M3; M2 only with
     * `history.place.direct`) — `history.place`, the bridge running, the
     * research searching, the place with its record (`id`) and no history yet.
     */
    openHistoryPlaceFind(key: string, opts: { redo?: boolean } = {}): void {
        const d = this.historyManageDrawn();
        const place = d?.payload?.places[key];
        const plan = this.historyPlaceCanPlan(key, !!opts.redo);
        if (!d?.payload || !place?.id || (!plan && !this.historyPlaceCanFind(key))) return;
        this.closeLifelineHistoryPopups();
        const active = document.activeElement;
        state = {
            key, id: place.id, rid: d.rid, name: d.names.place(key),
            direct: d.features.includes(HISTORY_PLACE_DIRECT_FEATURE), link: '', busy: false, note: null,
            plan, redo: plan && !!opts.redo, first: false,
            opener: active instanceof HTMLElement ? active : null,
        };
        document.getElementById(HISTORY_PLACE_DIALOG_ID)?.remove();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = HISTORY_PLACE_DIALOG_ID;
        overlay.innerHTML = '<div class="modal hpf-modal" role="dialog" data-dialog-kind="info" aria-modal="true"'
            + ' aria-labelledby="hpf-title" aria-describedby="hpf-cost" data-skeleton="done"></div>';
        overlay.addEventListener('mousedown', e => { if (e.target === overlay) this.closeHistoryPlaceFind(); });
        overlay.addEventListener('click', e => this.historyPlaceClick(e));
        document.body.appendChild(overlay);
        this.pushDialog(HISTORY_PLACE_DIALOG_ID);
        this.renderHistoryPlaceFind();
        // Nothing starts without a click: Cancel is the default (Enter cancels).
        overlay.querySelector<HTMLElement>('[data-hpf="cancel"].secondary')?.focus({ preventScroll: true });
    },

    /** The place may be offered (§6a.2 / §6a.4): the gates of R6 and a place with no history of its own yet. */
    historyPlaceCanFind(key: string): boolean {
        const d = this.historyManageDrawn();
        const place = d?.payload?.places[key];
        // On a device: when its gateway takes it (spec 157 K3.2), and only written from here, never by the terminal's link.
        if (!d?.payload || !historyPlaceOfferable(place) || !researchDeviceAllows('history-place')) return false;
        if (inDeviceMode() && !d.env.features.includes(HISTORY_PLACE_DIRECT_FEATURE)) return false;
        return manageCan(d.env, 'place') && manageSwitchOn(d.payload, d.env, 'places') && !historyWaiting(d.payload, d.env.treeState);
    },

    /**
     * spec 171 §4: the place may be planned over the bridge (`history.plan`, the computer with the research, the places
     * searched, not an archive): not looked for yet or its task cancelled — or (`redo`) its history done.
     */
    historyPlaceCanPlan(key: string, redo: boolean): boolean {
        const d = this.historyManageDrawn();
        const place = d?.payload?.places[key];
        if (!d?.payload || !d.base || !place?.id || place.skip) return false;
        if (!manageCan(d.env, 'plan') || !manageSwitchOn(d.payload, d.env, 'places') || historyWaiting(d.payload, d.env.treeState)) return false;
        const own = manageCan(d.env, 'tasks') ? place.tasks?.find(t => t.what === 'place') : undefined;
        const hist = placeHistState(place, own);
        return redo ? hist === 'done' || hist === 'empty' : hist === 'none' || hist === 'dropped';
    },

    closeHistoryPlaceFind(): void {
        const opener = state?.opener;
        state = null;
        document.getElementById(HISTORY_PLACE_DIALOG_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== HISTORY_PLACE_DIALOG_ID);
        if (opener?.isConnected) opener.focus({ preventScroll: true });
    },

    renderHistoryPlaceFind(): void {
        const modal = document.querySelector<HTMLElement>(`#${HISTORY_PLACE_DIALOG_ID} .hpf-modal`);
        if (!modal || !state) return;
        const h = strings.history;
        const st = state;
        const d = this.historyManageDrawn();
        const place = d?.payload?.places[st.key];
        const area = pickHistoryText(place?.area, getCurrentLanguage(), d?.payload?.lang)?.text ?? '';
        const est = this.historyManageContext()?.status?.historyPlaceEstimate;
        const cost = !est ? h.placeCostNone
            : est.usd ? h.placeCostUsd(est.minutes[0], est.minutes[1], est.usd[0], est.usd[1])
                : h.placeCost(est.minutes[0], est.minutes[1]);
        const terminal = !st.plan && (!st.direct || !!st.link);
        // The research off (spec 172 §6): the mark instead of the sentence, the button greyed until it runs.
        const off = !!st.note?.off;
        const note = off ? `<p class="hpf-note" role="status">${this.historyOffMarkHtml(h.cardOffWhy, st.note!.text)}</p>`
            : st.note ? `<p class="hpf-note" role="status">${esc(st.note.text)}`
                + (st.note.link ? ` <button type="button" class="link hpf-note-link" data-hpf="noteLink">${researchActionLabel(st.note.link.label, st.note.link.mark ?? 'none', { size: 12 })}</button>` : '')
                + '</p>'
                : '';
        modal.innerHTML = '<div class="modal-header hpf-header">'
            + `<h2 id="hpf-title">${esc(st.plan ? h.planPlaceTitle(st.name) : h.placeConfirmTitle(st.name))}</h2>`
            + `<button type="button" class="close-btn" data-hpf="cancel" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
            + '<div class="modal-content hpf-body">'
            + `<p class="hpf-area"><strong>${esc(area ? h.placeArea(area) : h.placeAreaNone)}</strong></p>`
            + `<p class="hpf-cost" id="hpf-cost">${esc(cost)}</p>`
            + `<p class="hpf-mode">${esc(st.plan ? (st.first ? h.planPlaceModeFirst : h.planPlaceMode(null)) : terminal ? h.placeTerminal : h.placeShared)}</p>`
            + (st.plan ? `<label class="hp2-all hpf-first"><input type="checkbox" class="hp2-all-box" data-hpf="first"${st.first ? ' checked' : ''}>`
                + `<span>${esc(h.planFirstCheck)}</span></label>` : '')
            + note
            + '</div>'
            + '<div class="buttons hpf-foot">'
            + `<button type="button" class="secondary" data-hpf="cancel">${esc(strings.buttons.cancel)}</button>`
            + `<button type="button" class="primary" id="hpf-go" data-hpf="go"${st.busy || off ? ' aria-disabled="true"' : ''}>`
            // The terminal: the research opens and its agent searches (AI); the direct form writes from here.
            + `${st.plan ? researchBridgeAgentLabel(st.first ? h.planFirst : h.plan) : terminal ? researchActionLabel(h.placeGoTerminal, (st.link && researchUrlMark(st.link)) || researchLinkMark('history')) : esc(h.placeGo)}</button>`
            + '</div>';
    },

    historyPlaceClick(e: MouseEvent): void {
        const el = (e.target as HTMLElement).closest<HTMLElement>('[data-hpf]');
        if (!el || !state) return;
        switch (el.dataset.hpf) {
            case 'cancel': this.closeHistoryPlaceFind(); return;
            case 'go': void this.historyPlaceGo(); return;
            case 'first': {
                // The box and the button's words go together ("Plan first (AI)").
                state.first = (el as HTMLInputElement).checked;
                this.renderHistoryPlaceFind();
                document.querySelector<HTMLElement>(`#${HISTORY_PLACE_DIALOG_ID} [data-hpf="first"]`)?.focus({ preventScroll: true });
                return;
            }
            case 'noteLink': {
                const run = state.note?.link?.run;
                this.closeHistoryPlaceFind();
                run?.();
                return;
            }
            default: return;
        }
    },

    /**
     * The confirmation's button: the terminal's link (asked of the bridge,
     * or the one it already gave), or the direct form's write.
     */
    async historyPlaceGo(): Promise<void> {
        const st = state;
        if (!st || st.busy) return;
        if (st.plan) { await this.historyPlacePlan(st); return; }
        if (st.link) {
            const link = st.link;
            this.closeHistoryPlaceFind();
            this.launchResearchLink(link, 'terminal');
            return;
        }
        const ctx = this.historyManageContext();
        // A satellite writes it through the main window's bridge.
        if (!ctx || !ctx.base && !ctx.viaMain) {
            st.note = { text: strings.history.manageNoBridge, off: true };
            this.renderHistoryPlaceFind();
            return;
        }
        const base = ctx.base;
        const before = this.researchHeadNow(st.rid);
        // The button says "Sending…" from the click until the research answers (B191); its id keeps it through the redraw.
        const write = async () => {
            st.busy = true;
            st.note = null;
            this.renderHistoryPlaceFind();
            try {
                return base ? await postBridgePlace(base, st.id, ctx.features, this.historyOffCheck(st.rid, 'places'))
                    : await this.historyWriteViaMain({ step: 'place', place: st.id });
            } finally {
                st.busy = false;
            }
        };
        const el = document.getElementById('hpf-go');
        const r = el ? await runBusy(el, write, { label: strings.busy.sending, kind: 'write', timeoutMs: HISTORY_WRITE_TIMEOUT_MS + 5000 }) : await write();
        if (state !== st) return;
        if (!r) {
            this.renderHistoryPlaceFind();
            return;
        }
        if (r.ok) {
            // Only a research that says `history.place.direct`: first in line.
            this.closeHistoryPlaceFind();
            this.showToast(strings.history.placeToast(st.name), 6000, { kind: 'history-place' });
            // Through the main window: its new head taken and the history read there.
            if (base) this.historyManageWritten(st.rid, before, r);
            return;
        }
        if (r.code === 'link' && r.link) {
            if (inDeviceMode()) {
                // The terminal is the computer's: said, nothing opened.
                st.note = { text: strings.device.onlyComputer };
                this.renderHistoryPlaceFind();
                return;
            }
            if (st.direct) {
                // The bridge leaves it to the terminal after all: the same confirmation, its button opens the link.
                st.link = r.link;
                this.renderHistoryPlaceFind();
                document.querySelector<HTMLElement>(`#${HISTORY_PLACE_DIALOG_ID} [data-hpf="go"]`)?.focus({ preventScroll: true });
                return;
            }
            this.closeHistoryPlaceFind();
            this.launchResearchLink(r.link, 'terminal');
            return;
        }
        st.note = this.historyPlaceRefusalNote(r);
        this.renderHistoryPlaceFind();
        if (r.code === 'gone' || r.code === 'done') void this.readBridgeHistory(st.rid);
    },

    /**
     * spec 171 §4: "Plan (AI)" of the confirmation — `POST /history/plan {place, first?, redo?}`; done: closed, a toast
     * with the task; refused: one sentence in the dialog (nobody lived there, no shared history, without its region…).
     */
    async historyPlacePlan(st: PlaceFindState): Promise<void> {
        const d = this.historyManageDrawn();
        if (!d?.base) {
            st.note = { text: strings.history.manageNoBridge, off: true };
            this.renderHistoryPlaceFind();
            return;
        }
        const base = d.base;
        const before = this.researchHeadNow(st.rid);
        const write = async () => {
            st.busy = true;
            st.note = null;
            this.renderHistoryPlaceFind();
            try {
                return await postBridgePlan(base, { place: st.id, ...(st.first ? { first: true as const } : {}), ...(st.redo ? { redo: true as const } : {}) },
                    d.features, this.historyOffCheck(st.rid, 'places'));
            } finally {
                st.busy = false;
            }
        };
        const el = document.getElementById('hpf-go');
        const r = el ? await runBusy(el, write, { label: strings.busy.sending, kind: 'write', timeoutMs: HISTORY_WRITE_TIMEOUT_MS + 5000 }) : await write();
        if (state !== st) return;
        if (!r) { this.renderHistoryPlaceFind(); return; }
        if (r.ok) {
            this.closeHistoryPlaceFind();
            const t = r.task;
            this.showToast(t ? strings.history.toastPlannedPlace(st.name, t.id, planSessions(t.pos, tasksAtWork(this.researchStatusOf(st.rid)?.working))) : strings.history.placeToast(st.name), 6000, { kind: 'history-place' });
            this.historyManageWritten(st.rid, before, r);
            return;
        }
        st.note = this.historyPlacePlanRefusalNote(r);
        this.renderHistoryPlaceFind();
        if (r.code === 'gone' || r.code === 'done' || r.code === 'doing') void this.readBridgeHistory(st.rid);
    },

    /** A plan's refusal (spec 171 §4, the research's codes), else as every place's refusal. */
    historyPlacePlanRefusalNote(r: HistoryWriteRefusal): PlaceFindState['note'] {
        const h = strings.history;
        if (r.code === 'nobody') return { text: h.errNobody };
        if (r.code === 'shared') return { text: h.errShared };
        if (r.code === 'unlocated') return { text: h.errUnlocated };
        if (r.code === 'done') return { text: h.errTaskDone };
        if (r.code === 'doing') return { text: h.taskRunning };
        return this.historyPlaceRefusalNote(r);
    },

    /** §6a.4 refusals: off with the link to switch it on, archive with why, busy, anything else in the bridge's words. */
    historyPlaceRefusalNote(r: HistoryWriteRefusal): PlaceFindState['note'] {
        const h = strings.history;
        if (r.code === 'off') return this.historyOffNote(r, 'places');
        if (r.code === 'archive') return { text: h.findArchive(r.reason) };
        if (r.code === 'busy') return { text: h.errBusy };
        return { text: writeRefusedText(r, held => this.researchWriteHeldText(held, false).toast) };
    },

    /** §6a.6: a place's history again — the terminal decides; the bridge's link opens it (nothing starts here). */
    historyPlaceSearchAgainShown(key: string): boolean {
        const d = this.historyManageDrawn();
        const place = d?.payload?.places[key];
        if (!d?.payload || !place?.id || place.skip) return false;
        if (place.history !== 'done' && place.history !== 'empty') return false;
        if (this.historyPlaceCanPlan(key, true)) return true;
        return manageCan(d.env, 'place') && manageSwitchOn(d.payload, d.env, 'places') && !historyWaiting(d.payload, d.env.treeState);
    },

    async historyPlaceSearchAgain(key: string): Promise<void> {
        // spec 171 §4: with `history.plan` over the bridge (`redo`), confirmed with its cost like a plan.
        if (this.historyPlaceCanPlan(key, true)) { this.openHistoryPlaceFind(key, { redo: true }); return; }
        const d = this.historyManageDrawn();
        const id = d?.payload?.places[key]?.id;
        // Asked already and not answered (the detail drawn anew meanwhile has a new link): nothing more.
        // A satellite asks through the main window's bridge.
        const viaMain = !d?.base && !!this.historyManageContext()?.viaMain;
        if (!d || !d.base && !viaMain || !id || placeAgainAsking.has(key)) return;
        placeAgainAsking.add(key);
        let r: Awaited<ReturnType<typeof postBridgePlace>>;
        try {
            r = d.base ? await postBridgePlace(d.base, id, d.features, this.historyOffCheck(d.rid, 'places'))
                : await this.historyWriteViaMain({ step: 'place', place: id });
        } finally {
            placeAgainAsking.delete(key);
        }
        if (r.ok) {
            this.showToast(strings.history.placeToast(d.names.place(key)), 6000, { kind: 'history-place' });
            if (d.base) this.historyManageWritten(d.rid, this.researchHeadNow(d.rid), r);
            return;
        }
        if (r.code === 'link' && r.link) {
            if (inDeviceMode()) this.showToast(strings.device.onlyComputer, 6000);
            else this.launchResearchLink(r.link, 'terminal');
            return;
        }
        const note = this.historyPlaceRefusalNote(r);
        this.showToast(note?.text ?? '', 6000, note?.link ? { action: { label: note.link.label, run: note.link.run, ...researchMarkFlags(note.link.mark ?? 'none') } } : {});
        if (r.code === 'gone' || r.code === 'done') void this.readBridgeHistory(d.rid);
    },
});
