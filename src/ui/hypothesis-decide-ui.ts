/**
 * A hypothesis decided here, without the terminal (spec 174 U4 §5, §7, §9):
 * the card's choices — the agent's proposal, a version, no version holds,
 * leave open — with the optional reason, then Send through the research's
 * bridge as the app paired here (postDecide; not paired yet: paired first, as
 * a conflict's card). The card says it is being written, then what the
 * research wrote on the tree and what not; the research's version loads after
 * (quietly when it changes nothing here but the links and the decision, else
 * through the Load dialog). The tree never changes before the research wrote.
 * The card's state is kept in this page only (nothing to undo).
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { strings } from '../strings.js';
import type { PersonId, ResearchHypothesis } from '../types.js';
import {
    HYPOTHESIS_ACCEPT, HYPOTHESIS_LEAVE, HYPOTHESIS_NONE, type HypothesisCardPlan, type HypothesisCardState, type HypothesisChoice,
    type HypothesisDirectPlan, hypothesisDraftOf,
} from '../research-hypothesis-card.js';
import { hypothesisVariantLinksNobody } from '../research-hypothesis-pick.js';
import { hypothesisResultLines } from '../research-hypotheses.js';
import { clipDecideText, type DecideResult, type HypothesisDecideBody } from '../research-decide.js';
import { diffValues } from '../research-changes.js';
import { otherLoadChanges } from '../research-conflict-card.js';
import { researchAutoState } from '../research-device.js';
import { decideReasonHtml } from './decide-reason.js';
import { researchActionLabel, researchBridgeActionLabel } from './research-open-mark.js';
import { researchLinkMark } from '../research-link.js';
import { startTreeLoad, currentTreeLoad } from './tree-load-progress.js';
import { researchDateLabel, researchSession } from './research-ui.js';
import { reviewItemsOf, reviewMarkedBy } from './review-waiting-ui.js';
import { inDeviceMode } from './device-mode-ui.js';
import { researchSendMode } from './research-sync-ui.js';
import { conflictShield, decidedByWords } from './conflict-decide-ui.js';
import { uiModule } from './module.js';

/** How long the notice of a decision stays. */
const TOAST_MS = 8000;

/** The cards' states in this page, by tree and hypothesis. */
const cardStates = new Map<string, HypothesisCardState>();

function stateKey(id: string): string {
    return `${DataManager.getCurrentTreeId() ?? ''}|${id}`;
}

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The body of a choice (spec 174 U4, the research's 2.4): the reason as `decision`, never `was`. */
export function hypothesisDecideBody(choice: HypothesisChoice, note: string, stays = false): HypothesisDecideBody {
    if (choice === HYPOTHESIS_LEAVE) return { keepOpen: true };
    const decision = clipDecideText(note);
    const said = decision ? { decision } : {};
    if (choice === HYPOTHESIS_ACCEPT) return { proposed: true, ...said };
    if (choice === HYPOTHESIS_NONE) return { abandon: true, ...said };
    return { variant: choice, ...said, ...(stays ? { confirm: 'stays' as const } : {}) };
}

export const hypothesisDecideMethods = uiModule({
    /** A card's state in this page (none: as the data say). */
    researchHypothesisCardState(id: string): HypothesisCardState | null {
        return cardStates.get(stateKey(id)) ?? null;
    },

    /** Set (null: clear) a card's state; drawn again unless `redraw` is false. */
    setResearchHypothesisCardState(id: string, state: HypothesisCardState | null, redraw = true): void {
        if (state) cardStates.set(stateKey(id), state);
        else cardStates.delete(stateKey(id));
        if (redraw) this.refreshResearchHypothesisCards(id);
    },

    /** The choice and the reason a card shows now. */
    researchHypothesisDraft(id: string): { choice: HypothesisChoice | null; note: string } {
        return hypothesisDraftOf(this.researchHypothesisCardState(id));
    },

    /**
     * A choice made or the reason typed: kept as the card's draft (its redraws keep them). A new choice after a
     * failed Send starts afresh; the reason typed after one stays with it (Try again sends it).
     */
    setResearchHypothesisDraft(id: string, patch: { choice?: HypothesisChoice; note?: string }, redraw = true): void {
        const state = this.researchHypothesisCardState(id);
        if (state?.kind === 'busy') return;
        const now = hypothesisDraftOf(state);
        if (state?.kind === 'error' && patch.choice === undefined) {
            this.setResearchHypothesisCardState(id, { ...state, note: patch.note ?? state.note }, redraw);
            return;
        }
        this.setResearchHypothesisCardState(id, { kind: 'draft', choice: patch.choice ?? now.choice, note: patch.note ?? now.note }, redraw);
    },

    /** The results said here go when the dialog closes (the data say the decision from then on). */
    clearResearchHypothesisResults(): void {
        for (const [key, state] of [...cardStates]) {
            if (state.kind === 'done' || state.kind === 'elsewhere') cardStates.delete(key);
        }
    },

    /** The choice and the reason a card waits with: sent (after pairing). */
    async decideResearchHypothesisDraft(personId: PersonId, id: string): Promise<void> {
        const draft = this.researchHypothesisDraft(id);
        const state = this.researchHypothesisCardState(id);
        const stays = state?.kind === 'error' && state.error === 'stays';
        if (draft.choice) await this.decideResearchHypothesis(personId, id, draft.choice, draft.note, { stays });
    },

    /**
     * Decide a hypothesis here (spec 174 U4 §5): the card says it is being written (every choice off, it stays),
     * the research's bridge decides as the app paired here. `stays`: the old link staying was confirmed ("Decide
     * anyway", `confirm: "stays"`). The answer: the result on the card and the research's version loaded; decided
     * meanwhile elsewhere; the old link would stay (confirm first); the pairing forgotten (pair again, nothing
     * sent); busy, locked, no answer (Try again); refused (the research's words).
     */
    async decideResearchHypothesis(personId: PersonId, id: string, choice: HypothesisChoice, note = '', opts: { stays?: boolean } = {}): Promise<void> {
        if (this.researchHypothesisCardState(id)?.kind === 'busy') return;
        const h = (DataManager.getPerson(personId)?.research?.hypotheses ?? []).find(x => x.id === id);
        if (!h) return;
        const treeId = DataManager.getCurrentTreeId();
        const sentNote = choice === HYPOTHESIS_LEAVE ? '' : note;
        this.setResearchHypothesisCardState(id, { kind: 'busy', choice, note: sentNote });
        // No head taken before the version loads: a decision always changes the tree's record of the hypothesis
        // (and links), so its version is the research's news until loaded (researchHypothesisDecidedLoad).
        const result = await this.postDecide('hypothesis', id, hypothesisDecideBody(choice, sentNote, !!opts.stays));
        try {
            // Another tree opened meanwhile: its cards are not this one's.
            if (DataManager.getCurrentTreeId() !== treeId) {
                cardStates.delete(`${treeId ?? ''}|${id}`);
                return;
            }
            await this.researchHypothesisDecideAnswered(personId, h, choice, sentNote, result);
        } finally {
            // Its version loaded or left for later: from now on said as any (K1.5: never "newer" while it loads).
            if (result.ok) this.researchDecideLoadEnd(result.head);
        }
    },

    /** The bridge answered a decision of a hypothesis: the card's state, then what follows. */
    async researchHypothesisDecideAnswered(personId: PersonId, h: ResearchHypothesis, choice: HypothesisChoice, note: string,
        result: DecideResult): Promise<void> {
        const id = h.id ?? '';
        const r = strings.research;
        if (result.ok) {
            this.endResearchHypothesisChange(id);
            this.setResearchHypothesisCardState(id, { kind: 'done', choice, reply: result });
            const loaded = await this.researchHypothesisDecidedLoad(personId, id);
            const variant = result.variant ?? null;
            if (loaded && variant && !hypothesisVariantLinksNobody(h, variant)) {
                const treeId = DataManager.getCurrentTreeId();
                if (treeId) this.researchHypothesisUnlinkOthers(treeId, id, personId);
            }
            if (!this.researchHypothesisCardInSight(id)) {
                const text = variant ? r.hypoDecidedToast(id, variant) : result.state === 'abandoned' ? r.hypoNoneToast(id) : '';
                if (text) {
                    this.showToast(text, TOAST_MS, {
                        kind: 'hypothesis-decided',
                        action: { label: strings.conflict.show, run: () => this.showPersonResearchDialog(personId, { hypo: { id } }) },
                    });
                }
            }
            return;
        }
        if (result.code === 'hypothesis.decided') {
            this.endResearchHypothesisChange(id);
            this.setResearchHypothesisCardState(id, { kind: 'elsewhere', note: note.trim(), ...(result.decided ? { decided: result.decided } : {}) });
            // Its version brings the decision made there.
            await this.researchHypothesisDecidedLoad(personId, id);
            return;
        }
        if (result.code === 'unpaired') {
            // The research forgot this page's pairing (401; forgotten here too): nothing was sent — the choice and
            // the reason wait on the card, which offers to pair again (spec 174 U4 §7).
            this.setResearchHypothesisCardState(id, { kind: 'draft', choice, note }, false);
            this.setResearchConflictPairStep(id, { step: 'lost' });
            return;
        }
        if (result.code === 'hypothesis.stays') {
            this.setResearchHypothesisCardState(id, { kind: 'error', choice, note, error: 'stays' });
            return;
        }
        const error = result.code === 'busy' ? 'busy' : result.code === 'locked' ? 'locked'
            : result.code === 'network' || result.code === 'unknown' || result.code === 'replay' ? 'network' : 'refused';
        this.setResearchHypothesisCardState(id, { kind: 'error', choice, note, error, ...(error === 'refused' && result.reason ? { reason: result.reason } : {}) });
    },

    /** A hypothesis's card is in the open dialog. */
    researchHypothesisCardInSight(id: string): boolean {
        return !!document.querySelector(`.person-research-hypos [data-hypo="${CSS.escape(id)}"]`);
    },

    /**
     * The research's version after a decision of a hypothesis (spec 174 U4 §9): loaded quietly when it changes
     * nothing here but the links and the decisions (a backup first), else through the Load dialog with the
     * decision first ("Later": it waits as any newer version, the card says what was decided). True: loaded.
     */
    async researchHypothesisDecidedLoad(personId: PersonId, id: string): Promise<boolean> {
        const ctx = this.researchSyncLink();
        if (!ctx) return false;
        const { treeId, link } = ctx;
        // Another load is on its way: the version waits as any newer one.
        if (currentTreeLoad()) return false;
        const load = startTreeLoad({ treeId });
        try {
            const version = await this.researchVersionRead(true, load);
            if (!version || DataManager.getCurrentTreeId() !== treeId) return false;
            const here = DataManager.getData();
            const there = this.researchVersionAsLoaded(version.data);
            const quiet = otherLoadChanges(diffValues(here, there), []) === 0 && !this.researchReturning(there).length;
            if (!quiet) {
                const rows = this.researchHypothesisRowsFor(here, version.data, new Set([id]));
                const st = researchAutoState(treeId);
                const nw = st.notWritten && link.sent?.state === 'written' && st.notWritten.fingerprint === link.sent.fingerprint
                    ? st.notWritten.items.length + st.notWritten.unexplained : 0;
                const lead = rows.find(row => row.id === id)?.text ?? rows[0]?.text ?? '';
                const answer = await this.askResearchLoad(TreeManager.getTreeMetadata(treeId)?.name ?? '', researchDateLabel(version.header.date, version.header.asOf), here, there, {
                    off: researchSendMode(link) === 'off', notWritten: nw,
                    decided: { intro: strings.research.hypoLoadIntro(lead), later: strings.research.hypoLoadLater, rows: () => false },
                    hypotheses: rows,
                });
                if (!answer || DataManager.getCurrentTreeId() !== treeId) return false;
            }
            if (!await this.ensureLocalUnlocked()) return false;
            const done = await this.applyResearch(version.data, version.header, { force: true, quiet, ...(version.header.head ? { head: version.header.head } : {}) });
            if (done !== treeId) return false;
            this.syncPersonFormWithData();
            this.refreshResearchEdgeSection(personId);
            return true;
        } finally {
            load.done();
        }
    },

    /**
     * The choices of a card decided here that are no version (spec 174 U4 §5): "Accept the agent's proposal" first,
     * "No version holds" and "Leave open" after the versions — rows with a radio, as the versions'.
     */
    researchHypothesisChoiceRowHtml(h: ResearchHypothesis, choice: HypothesisChoice, plan: HypothesisDirectPlan): string {
        const r = strings.research;
        const id = h.id ?? '';
        let label: string;
        if (choice === HYPOTHESIS_ACCEPT) {
            const v = plan.accept ?? '';
            const title = v ? h.variants?.find(x => x.id === v)?.title ?? '' : '';
            label = v ? r.hypoAcceptRow(v, title) : r.hypoAcceptRowNone;
        } else {
            label = choice === HYPOTHESIS_NONE ? r.hypoNone : r.hypoLeave;
        }
        const picked = plan.picked === choice;
        return `<label class="person-research-variant sel-opt prv-choice-row prv-choosable${picked ? ' is-selected' : ''}" data-sel-form="row" role="listitem" data-choice="${esc(choice)}">
                    <input type="radio" class="prv-radio" name="hypo-choice-${esc(id)}" value="${esc(choice)}" data-hypo-choice data-focus="choice-${esc(choice)}"${picked ? ' checked' : ''}${plan.off ? ' disabled' : ''}>
                    <span class="prv-text"><span class="prv-title">${esc(label)}</span></span>
                </label>`;
    },

    /**
     * Under the box of a card decided here: a large link's sentence, the old link staying, the reason (or what
     * Leave open does), the pairing's line and code, and Send ("Pair and send", "Try again", "Decide anyway");
     * "Cancel the change" beside it while changing. Decided here: what the research wrote and what not.
     * Decided meanwhile elsewhere: how, the reason not sent and "Copy the reason".
     */
    researchHypothesisDirectFootHtml(h: ResearchHypothesis, plan: HypothesisCardPlan): string {
        const d = plan.direct;
        if (!d) return '';
        const r = strings.research;
        const k = strings.conflict;
        const id = h.id ?? '';
        const state = this.researchHypothesisCardState(id);
        if (d.result && state?.kind === 'done') {
            const lines = hypothesisResultLines(this.childMoveReply(state.reply), h, DataManager.getData(), conflictShield());
            // A child the version puts under other parents (spec 194 U4 §5): the offer to move it, under its line.
            return `
                    <div class="prh-result" role="status">${lines.map(l => l.kind === 'move' ? `
                        ${this.childMoveCardHtml(l, id, state.reply.variant ?? '')}` : `
                        <p class="prh-result-line${l.tone === 'warn' ? ' prh-result-line--warn' : ''}">${esc(l.text)}</p>`).join('')}
                    </div>`;
        }
        if (d.elsewhere && state?.kind === 'elsewhere') {
            const how = state.decided;
            const v = how?.variant ? h.variants?.find(x => x.id === how.variant) : undefined;
            const what = how?.variant ? (v?.title ? `${how.variant} – ${v.title}` : how.variant)
                : how?.state === 'abandoned' ? r.hypoNone : '';
            const words = decidedByWords(how && (how.by || how.at)
                ? { by: how.by, at: how.at, ...(how.device?.name ? { device: how.device.name } : {}) } as Parameters<typeof decidedByWords>[0] : undefined);
            const note = state.note ? `
                        <p class="prc-unsent">${esc(k.reasonNotSent(state.note))} <button type="button" class="link-button prc-copy" data-copy-reason>${esc(k.copyReason)}</button></p>` : '';
            return `
                    <div class="prh-elsewhere" role="status">
                        <p class="prc-line prc-line--info">${esc(k.decidedElsewhereBy(what, words.who, words.when))}</p>${note}
                    </div>`;
        }
        if (!d.choosing) return '';
        const lineId = `prc-line-h-${id}`;
        const pair = d.pair;
        const refused = state?.kind === 'error' && state.error === 'refused' ? state.reason || k.refusedPlain : '';
        const text = !d.line ? '' : ({
            pairNote: k.pairNote, pairAsking: k.pairAsking, pairCode: '', pairWrong: k.pairWrong(pair?.step === 'code' ? pair.left ?? 0 : 0),
            pairExpired: k.pairExpired, pairNoWindow: k.pairNoWindow, pairBusy: k.pairBusy, pairFailed: k.pairFailed, pairLost: k.pairLost,
            decideBusy: k.decideBusy, errNet: k.errNet, refused: k.notPossible(refused),
        } as const)[d.line.text];
        const line = text ? `<p class="prc-line prc-line--${d.line!.tone}" id="${esc(lineId)}" role="status">${esc(text)}</p>` : '';
        const codeStep = pair?.step === 'code' ? pair : null;
        const code = codeStep ? `
                    <div class="prc-pair">
                        <label class="prc-pair-label" for="prc-code-h-${esc(id)}">${esc(k.pairCode)}</label>
                        <input type="text" class="prc-code" id="prc-code-h-${esc(id)}" data-pair-code data-focus="code" inputmode="numeric"
                            autocomplete="one-time-code" maxlength="7" pattern="[0-9 ]*" spellcheck="false" aria-label="${esc(k.pairCodeLabel)}"
                            value="${esc(codeStep.typed ?? '')}"${codeStep.checking ? ' disabled' : ''}${line ? ` aria-describedby="${esc(lineId)}"` : ''}${codeStep.left !== undefined ? ' aria-invalid="true"' : ''}>
                    </div>` : '';
        const big = d.big && d.picked ? (() => {
            const v = d.picked === HYPOTHESIS_ACCEPT ? d.accept ?? '' : d.picked;
            return `
                    <p class="prh-big-line">${esc(r.hypoBigSum(id, v, d.big))}</p>`;
        })() : '';
        const stays = d.staysWarn ? `
                    <p class="prc-line prc-line--warn prh-stays-warn" role="status">${esc(r.hypoStaysWarn)}</p>` : '';
        const reason = d.reason ? decideReasonHtml(`h-${id}`, hypothesisDraftOf(state).note, { disabled: d.reason.disabled })
            : d.leaveLine ? `
                    <p class="prh-note prh-leave-line">${esc(r.hypoLeaveLine)}</p>` : '';
        const send = d.send;
        const label = send?.label === 'pair' ? k.pairSend : send?.label === 'retry' ? k.retry : send?.label === 'anyway' ? r.hypoDecideAnyway : k.send;
        // The marks come from the one map (research-link.ts): through the bridge, no terminal.
        const shown = researchBridgeActionLabel(label, send?.label === 'pair' ? 'here-pair' : 'hypothesis-decide');
        const kind = codeStep ? 'code' : send?.label ?? 'send';
        const button = send ? `<button type="button" class="prc-send${send.label === 'retry' ? ' prc-send--retry' : ''}" data-send="${kind}" data-focus="send"${send.busy ? ' aria-busy="true" aria-disabled="true"' : send.disabled ? ' disabled' : ''}>${send.busy
            ? `<i class="busy-spin s12" aria-hidden="true"></i>${send.label === 'pair' ? shown : esc(k.busy)}` : shown}</button>` : '';
        const cancel = codeStep ? `<button type="button" class="secondary prc-pair-cancel" data-pair-cancel data-focus="pair-cancel"${codeStep.checking ? ' disabled' : ''}>${esc(k.pairCancel)}</button>` : '';
        const cancelChange = plan.foot?.cancelChange
            ? `<button type="button" class="link-button prh-cancel-change" data-hypo-act="change-cancel" data-focus="change-cancel">${esc(r.hypoChangeCancel)}</button>` : '';
        // No research window to show the code (§7): decided in the research's terminal, as an older research's link.
        const toTerminal = pair?.step === 'noWindow' && this.researchLinkAvailable('hypothesis')
            ? `<button type="button" class="secondary prh-more-link" data-hypo-do="decide" data-focus="notice">${researchActionLabel(r.decide, researchLinkMark('hypothesis'))}</button>` : '';
        return `
                <div class="prc-foot prh-foot">${big}${stays}${reason}${codeStep ? code + line : line}${button || cancel || toTerminal || cancelChange ? `
                    <div class="prc-send-row">${cancelChange}${cancel}${toTerminal}${button}</div>` : ''}
                </div>`;
    },

    /**
     * "The decision marked n tasks to reconsider ›" (spec 194 U4 §4): the research's tasks to reconsider whose
     * change is this hypothesis, whoever decided it (here, in the terminal); a click opens the overview's group
     * searched for the hypothesis. None marked, a device (no overview) or a hypothesis without its H…: nothing.
     */
    researchHypothesisReviewHtml(h: ResearchHypothesis): string {
        if (!h.id || inDeviceMode()) return '';
        const n = reviewMarkedBy(reviewItemsOf(researchSession()), 'hypothesis', h.id).length;
        if (n === 0) return '';
        return `
                    <p class="mvc-review"><button type="button" class="link-button" data-review-hypo="${esc(h.id)}">${esc(strings.research.reconsider.cardLine(n))}</button></p>`;
    },

    /**
     * A click on a card decided here (true: handled): a row's free part picks it; Send (or "Decide anyway", "Try
     * again") sends the choice with the reason; "Pair and send" asks the research for its code, then checks the code
     * typed; Cancel ends the pairing; "Copy the reason" copies the reason a decision made elsewhere left unsent.
     */
    researchHypothesisDirectClick(personId: PersonId, id: string, target: HTMLElement): boolean {
        // A child's move offered by the result (spec 194 U4 §5).
        if (target.closest('[data-move-act]')) {
            const state = this.researchHypothesisCardState(id);
            if (state?.kind !== 'done') return true;
            const h = (DataManager.getPerson(personId)?.research?.hypotheses ?? []).find(x => x.id === id);
            const lines = hypothesisResultLines(this.childMoveReply(state.reply), h, DataManager.getData(), conflictShield());
            return this.childMoveCardClick(target, id, state.reply.variant ?? '', lines);
        }
        const copy = target.closest<HTMLElement>('[data-copy-reason]');
        if (copy) {
            const state = this.researchHypothesisCardState(id);
            const note = state?.kind === 'elsewhere' ? state.note : '';
            if (note) void navigator.clipboard?.writeText(note).then(() => this.showToast(strings.conflict.reasonCopied, 3000), () => undefined);
            return true;
        }
        if (target.closest('[data-pair-cancel]')) {
            this.setResearchConflictPairStep(id, null);
            return true;
        }
        const send = target.closest<HTMLButtonElement>('[data-send]');
        if (send) {
            if (send.disabled || send.getAttribute('aria-busy') === 'true') return true;
            const foot = send.closest('.prc-foot');
            const reason = foot?.querySelector<HTMLTextAreaElement>('textarea[data-reason]');
            if (reason) this.setResearchHypothesisDraft(id, { note: reason.value }, false);
            const draft = this.researchHypothesisDraft(id);
            if (send.dataset.send === 'code') {
                void this.researchConflictPairCode(personId, id, foot?.querySelector<HTMLInputElement>('input[data-pair-code]')?.value ?? '');
            } else if (send.dataset.send === 'pair' || (send.dataset.send === 'retry' && this.researchDecideMode('hypothesis') === 'pair')) {
                if (draft.choice) void this.researchConflictPair(id);
            } else if (draft.choice) {
                void this.decideResearchHypothesis(personId, id, draft.choice, draft.note, { stays: send.dataset.send === 'anyway' });
            }
            return true;
        }
        // A version's row picked by a click on its free part (not on its buttons, links or the "Show" switch).
        const row = target.closest<HTMLElement>('.person-research-variant.prv-choosable');
        if (row && !target.closest('button, a, input, label, summary, .view-link-switch')) {
            const radio = row.querySelector<HTMLInputElement>('input[data-hypo-choice]');
            if (radio && !radio.disabled && !radio.checked) {
                radio.checked = true;
                radio.dispatchEvent(new Event('change', { bubbles: true }));
                radio.focus({ preventScroll: true });
            }
            return true;
        }
        return false;
    },
});
