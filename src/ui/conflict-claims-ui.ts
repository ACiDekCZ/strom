/**
 * The card of a conflict of the sources decided in the app (spec 177): the
 * research's claims as choices in its order, "Another conclusion" in own
 * words, the reason (needed), Cancel and Send — then "Holds" with the reason,
 * the person's fact unchanged. The card shares its state, its foot (reason,
 * pairing, Send) and its redraw with the card of a conflict made by an edit
 * (conflict-decide-ui.ts); its own are the choices, the folded table with
 * "Decide" and the answers of the research to a claim. Nothing of the tree
 * changes and nothing goes to undo: the research writes the decision, the
 * person's fact stays as it is.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { PersonId, ResearchConflict, ResearchConflictValue } from '../types.js';
import { formatFlexDate } from '../dates.js';
import { researchConflictRef, researchLinkMark, researchSourceRef } from '../research-link.js';
import { researchClaimValue } from '../research-claim.js';
import { ChangedClaim, conflictFromEdit, ConflictClaimBody } from '../research-decide.js';
import {
    ClaimPick, ConflictCardState, ConflictCardView, ConflictDecidedBy, ConflictDraft, DECIDED_CARD_MS, claimsCardView,
} from '../research-conflict-card.js';
import { claimOwnHtml, decideFieldTyped, growDecideReasons, updateDecideReasonCount } from './decide-reason.js';
import { researchActionLabel } from './research-open-mark.js';
import { showcaseOffAttrs } from './sample-why.js';
import {
    conflictUnderReview, conflictValueHtml, researchConflictTitle, researchValueText, retractedSourceHtml, reviewTagHtml,
} from './person-research-ui.js';
import { decidedByWords } from './conflict-decide-ui.js';
import { satMainForward, personResearchArgs } from '../windows/window-sat-research.js';
import { uiModule } from './module.js';
import { inDeviceMode } from './device-mode-ui.js';
import { pairingNow } from '../device/device-store.js';

/**
 * Where this app decided a conflict of the sources, for the card's "Decided … " line: on a device of the research's
 * gateway (a paired phone) its own name, else "in the app" (1209; spec 177).
 */
export function claimsDecidedWhere(onDevice: boolean, deviceName: string): string {
    return onDevice ? strings.conflict.claimsOnDevice(deviceName.trim()) : strings.conflict.claimsInApp;
}

const DIALOG_ID = 'person-research-modal';

/** The cards opened by "Decide" in the dialog now (the first one opens by itself: `firstOpen`). */
const claimsOpen = new Set<string>();
/** The card that opened by itself with the dialog (the first decidable, or the one the dialog was opened at). */
let firstOpen = '';
/** Long claims shown whole ("Full text"): `X…:i`. */
const claimsOpenFull = new Set<string>();

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** A day as the app writes dates ("7. 12. 2026"; '' none). */
function dayOfTime(ts: number): string {
    const d = new Date(ts);
    if (!Number.isFinite(d.getTime())) return '';
    return formatFlexDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
}

function dayOfIso(iso: string | undefined): string {
    return iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? formatFlexDate(iso.slice(0, 10)) : '';
}

/** The kinds of a card's state that are a conflict of the sources' own. */
function isClaimsState(state: ConflictCardState | undefined | null): boolean {
    return state?.kind === 'claimsBusy' || state?.kind === 'claimsError' || state?.kind === 'claimed' || state?.kind === 'claimsElsewhere';
}

/** A draft of a conflict of the sources holds something chosen or typed. */
function draftTouched(d: ConflictDraft): boolean {
    return (d.claim !== null && d.claim !== undefined) || !!d.own?.trim() || !!d.note.trim();
}

/** The app's source of a research number (S…), when the file has it. */
function sourceIdOfRef(ref: string): string | null {
    const sources = DataManager.getData().sources ?? {};
    if (sources[ref]) return ref;
    const found = Object.values(sources).find(s => researchSourceRef(s.refn) === ref);
    return found?.id ?? null;
}

/** The claims the research has now (409 conflict.changed) as the card's values. */
function changedValues(claims: ChangedClaim[]): ResearchConflictValue[] {
    return claims.map(cl => {
        const shown = researchClaimValue(cl.value);
        const sid = cl.source ? sourceIdOfRef(cl.source) : null;
        return {
            value: shown,
            ...(shown !== cl.value ? { asWritten: cl.value } : {}),
            ...(sid && !cl.retracted ? { sourceIds: [sid] } : {}),
            ...(cl.source && !sid && !cl.retracted ? { missingSourceIds: [cl.source] } : {}),
            ...(cl.retracted && cl.source ? { retracted: [cl.source] } : {}),
        };
    });
}

/** The claims a card shows: the research's now when a send found them changed, else the data's. */
function claimsOf(c: ResearchConflict, draft: ConflictDraft): ResearchConflictValue[] {
    return Array.isArray(draft.changed) ? changedValues(draft.changed) : c.values;
}

export const conflictClaimsMethods = uiModule({
    /**
     * A conflict of the sources drawn by this module in the dialog: one that is not from an edit nor of a kind, with
     * a card state of its own, or one the app can decide (folded or open). Others: today's table.
     */
    researchClaimsShowsCard(personId: PersonId, c: ResearchConflict): boolean {
        const id = researchConflictRef(c.id);
        if (!id || conflictFromEdit(c) || c.kind) return false;
        const state = this.researchConflictCardState(id);
        if (isClaimsState(state) || state?.kind === 'gone') return true;
        return c.status === 'open' && this.researchClaimsDecidable(c, DataManager.getPerson(personId));
    },

    /** The card is open (its choices shown): it has something going on, was opened by "Decide", or opened by itself. */
    researchClaimsExpanded(id: string): boolean {
        const state = this.researchConflictCardState(id);
        if (state) return true;
        if (claimsOpen.has(id) || firstOpen === id) return true;
        return draftTouched(this.researchConflictDraft(id));
    },

    /**
     * The dialog opens: which card opens by itself — the one asked for (from the card's "≠", What waits, the person's
     * page), else the first one the app can decide here. Opened by "Decide" earlier: forgotten (researchClaimsClosed).
     */
    researchClaimsDialogOpening(personId: PersonId, conflicts: ResearchConflict[], focus?: string): void {
        const person = DataManager.getPerson(personId);
        const mode = this.researchClaimsDecideMode();
        firstOpen = '';
        if (mode !== 'here' && mode !== 'pair' && mode !== 'device') return;
        const decidable = conflicts.filter(c => c.status === 'open' && this.researchClaimsDecidable(c, person));
        const asked = focus ? decidable.find(c => researchConflictRef(c.id) === focus) : undefined;
        firstOpen = researchConflictRef((asked ?? decidable[0])?.id) ?? '';
    },

    /** The dialog closed: what was opened by "Decide" and the claims shown whole are forgotten (drafts stay). */
    researchClaimsClosed(): void {
        claimsOpen.clear();
        claimsOpenFull.clear();
        firstOpen = '';
    },

    /**
     * A conflict of the sources in the dialog: its card with the choices (open), the folded table with "Decide", or
     * (the app cannot decide it here now) the table with the state's line and the research's links.
     */
    researchClaimsConflictHtml(personId: PersonId, c: ResearchConflict): string {
        const id = researchConflictRef(c.id);
        if (!id) return '';
        const mode = this.researchClaimsDecideMode();
        const state = this.researchConflictCardState(id);
        const card = isClaimsState(state) || state?.kind === 'gone'
            || ((mode === 'here' || mode === 'pair' || mode === 'device') && this.researchClaimsExpanded(id));
        return card ? this.researchClaimsCardHtml(personId, c) : this.researchClaimsFoldedHtml(personId, c);
    },

    /** The card's view now (its state, the draft, how it is decided here, the pairing). */
    researchClaimsCardView(id: string): ConflictCardView {
        return claimsCardView({
            mode: this.researchClaimsDecideMode(),
            state: this.researchConflictCardState(id) ?? null,
            draft: this.researchConflictDraft(id),
            pair: this.researchConflictPairStep(id),
            noAgent: this.activeResearchNoAgent(),
        });
    },

    /**
     * The folded conflict (today's table): with the app able to decide it here, "Decide" opens the card in place;
     * the research not running here, its line and the terminal's link; not on this device, its line alone.
     */
    researchClaimsFoldedHtml(personId: PersonId, c: ResearchConflict): string {
        const id = researchConflictRef(c.id) ?? '';
        const r = strings.research;
        const k = strings.conflict;
        const mode = this.researchClaimsDecideMode();
        const decidable = this.researchClaimsDecidable(c, DataManager.getPerson(personId));
        const review = conflictUnderReview(c);
        const toAgent = !this.activeResearchNoAgent();
        const canLink = this.researchLinkAvailable('conflict') && this.personConflictRef(personId) !== null;
        // The research decides them in the app, its bridge not here now: one line says where (not two sentences).
        const line = !decidable ? '' : mode === 'link' ? k.decideDown : mode === 'none' ? k.decideAway : '';
        const lead = line
            ? `<p class="prc-line prc-line--info" role="status">${esc(line)}</p>`
            : `<p class="person-research-sources-only">${esc(decidable ? k.claimsLead : k.sourcesOnly)}</p>`;
        const open = decidable && (mode === 'here' || mode === 'pair' || mode === 'device')
            ? `<button type="button" class="secondary prs-open" data-claims-open="${esc(id)}" data-focus="open">${esc(k.claimsOpen)}</button>` : '';
        const decideLink = !open && canLink && mode !== 'none'
            ? `<button type="button" class="link-button" data-conflict="${esc(id)}" data-do="decide" data-focus="link-decide"${showcaseOffAttrs('conflict', r.decide)}>${researchActionLabel(r.decide, researchLinkMark('conflict', { conflictDo: 'decide' }))}</button>` : '';
        const agent = toAgent && (open || (canLink && mode !== 'none'))
            ? `<button type="button" class="link-button person-research-agent" data-conflict="${esc(id)}" data-do="agent" data-focus="link-agent"${showcaseOffAttrs('conflict-agent', r.leaveToAgent)}
                            aria-label="${esc(`${r.leaveToAgent}, ${r.aiBadge}, ${r.opensInResearchSr}`)}">${researchActionLabel(r.leaveToAgent, researchLinkMark('conflict', { conflictDo: 'agent' }), { sr: false })}</button>` : '';
        return `
                <div class="person-research-conflict" data-claims-card="${esc(id)}" data-state="folded" tabindex="-1">
                    <div class="person-research-conflict-head">
                        <span class="person-research-fact">${esc(researchConflictTitle(c))}</span>
                        <span class="person-research-open-tag">${esc(r.conflictOpen)}</span>${review ? reviewTagHtml() : ''}
                    </div>
                    <table class="person-research-values">
                        <thead><tr><th scope="col">${esc(r.conflictValue)}</th><th scope="col">${esc(r.conflictSource)}</th></tr></thead>
                        <tbody>${c.values.map(v => `<tr><td>${conflictValueHtml(researchValueText(c.fact, v.value))}</td><td>${this.researchConflictSourceCell(v)}</td></tr>`).join('')}</tbody>
                    </table>
                    ${lead}${review ? `
                    <p class="person-research-review-note">${esc(r.review.reviewNote)}</p>` : ''}${open || decideLink || agent ? `
                    <div class="person-research-conflict-actions">${open}${decideLink}${agent}</div>` : ''}
                </div>`;
    },

    /** A claim's source as the choice says it: the source's link, "no source", retracted, or a number not in the file. */
    researchClaimSourceHtml(v: ResearchConflictValue, focus: string): string {
        const k = strings.conflict;
        const sources = DataManager.getData().sources ?? {};
        const sid = v.sourceIds?.find(s => sources[s]);
        const link = sid
            ? `<button type="button" class="link-button person-research-source prs-src" data-source="${esc(sid)}" data-focus="${esc(focus)}">${esc(sources[sid].title)}</button>` : '';
        const retracted = retractedSourceHtml(v, link);
        if (retracted) return retracted;
        if (link) return link;
        if (v.missingSourceIds?.length) return `<span class="prs-srcid">${esc(v.missingSourceIds.join(', '))}</span>`;
        return `<span class="prs-nosource">${esc(k.claimNoSource)}</span>`;
    },

    /**
     * The card with the choices (spec 177 §1–§7): the head with the state's tag, the lead (or "the claims changed"),
     * the claims and "Another conclusion", what the decision does, the foot (reason, Cancel, Send); written: "Holds",
     * the reason, the person's fact kept; decided elsewhere: its line, "Holds" and the reason left unsent; gone: a line.
     */
    researchClaimsCardHtml(personId: PersonId, c: ResearchConflict): string {
        const id = researchConflictRef(c.id);
        if (!id) return '';
        const k = strings.conflict;
        const r = strings.research;
        const view = this.researchClaimsCardView(id);
        const state = this.researchConflictCardState(id);
        const draft = this.researchConflictDraft(id);
        const title = researchConflictTitle(c);
        const review = conflictUnderReview(c);
        const tag = view.tag === 'busy'
            ? `<span class="person-research-open-tag prc-tag prc-tag--busy"><i class="busy-spin s12" aria-hidden="true"></i>${esc(k.busyTag)}</span>`
            : view.tag === 'done'
                ? `<span class="person-research-open-tag prc-tag prc-tag--done">${esc(k.decidedTag)}</span>`
                : `<span class="person-research-open-tag">${esc(r.conflictOpen)}</span>`;
        const values = claimsOf(c, draft);
        let body = '';
        if (view.row === 'gone') {
            body = `
                <p class="prc-line prc-line--info" role="status">${esc(k.claimsGone)}</p>`;
        } else if (state?.kind === 'claimed') {
            const v = state.claim ? values[state.claim - 1] ?? c.values[state.claim - 1] : undefined;
            const text = v ? researchValueText(c.fact, v.value) : state.own || state.resolution;
            const sources = DataManager.getData().sources ?? {};
            const sid = v?.sourceIds?.find(s => sources[s]);
            const side = sid ? sources[sid].title : '';
            body = `
                <div class="prc-decided">
                    <div class="prc-decided-row">
                        <span class="prc-valid">${esc(k.valid)}</span>
                        <span class="prc-value">${v ? conflictValueHtml(text) : esc(text)}</span>
                        ${side ? `<span class="prc-decided-side">${esc(side)}</span>` : ''}
                    </div>
                    <p class="prc-decided-line">${esc(k.claimsDecidedLine(dayOfTime(state.at), claimsDecidedWhere(inDeviceMode(), pairingNow()?.name ?? ''), state.note))}</p>
${this.researchConflictFixHtml(personId, c, 'card')}
                </div>`;
        } else if (state?.kind === 'claimsElsewhere') {
            const { who, when } = decidedByWords(state.decided);
            const what = state.resolution;
            const line = who || when ? k.decidedElsewhereBy(what, who, when) : k.alreadyDecided(what);
            // The decision's value differs from the person's fact: the offer under "Holds", once the research's version brings it.
            const fix = this.researchConflictFixHtml(personId, c, 'card', false);
            body = `
                <p class="prc-line prc-line--info" role="status">${esc(line)}</p>${what || fix ? `
                <div class="prc-decided">${what ? `
                    <div class="prc-decided-row">
                        <span class="prc-valid">${esc(k.valid)}</span>
                        <span class="prc-value">${esc(what)}</span>
                    </div>` : ''}${fix}
                </div>` : ''}${state.note ? `
                <p class="prc-line prc-line--info prc-unsent">${esc(k.reasonNotSent(state.note))} · <button type="button" class="link-button prc-copy" data-copy-reason data-focus="copy">${esc(k.copyReason)}</button></p>` : ''}`;
        } else {
            const off = view.disabled;
            const name = `prs-${id}`;
            const choice = (v: ResearchConflictValue, i: number): string => {
                const n = i + 1;
                const picked = draft.claim === n;
                const full = claimsOpenFull.has(`${id}:${i}`);
                const text = researchValueText(c.fact, v.value);
                const retracted = !!v.retracted?.length;
                return `
                    <div class="sel-opt prs-claim${picked ? ' is-selected' : ''}" data-sel-form="tile"${off ? ' aria-disabled="true"' : ''}>
                        <input type="radio" class="prv-radio" name="${esc(name)}" id="${esc(name)}-${i}" value="${n}" data-claim="${n}" data-focus="claim-${n}"${picked ? ' checked' : ''}${off ? ' disabled' : ''}>
                        <div class="prs-claim-main">
                            <label class="prs-claim-text${full ? '' : ' prs-clamp'}" for="${esc(name)}-${i}">${conflictValueHtml(text)}</label>
                            <span class="prs-claim-src">${this.researchClaimSourceHtml(v, `src-${n}`)}${full ? `<button type="button" class="link-button prs-more" data-claim-more="${i}" data-focus="more-${i}" aria-expanded="true">${esc(k.claimLess)}</button>` : ''}</span>${retracted ? `
                            <p class="prs-claim-note">${esc(k.claimRetractedNote)}</p>` : ''}
                        </div>
                    </div>`;
            };
            const otherPicked = draft.claim === 'other';
            const other = `
                    <div class="sel-opt prs-claim prs-claim--other${otherPicked ? ' is-selected' : ''}" data-sel-form="tile"${off ? ' aria-disabled="true"' : ''}>
                        <input type="radio" class="prv-radio" name="${esc(name)}" id="${esc(name)}-other" value="other" data-claim="other" data-focus="claim-other"${otherPicked ? ' checked' : ''}${off ? ' disabled' : ''}>
                        <div class="prs-claim-main">
                            <label class="prs-claim-text" for="${esc(name)}-other">${esc(k.claimOther)}</label>${claimOwnHtml(id, draft.own ?? '', { disabled: off, ...(draft.field === 'own' ? { error: k.claimOtherNeeded } : {}) })}
                        </div>
                    </div>`;
            const lead = draft.changed
                ? `<p class="prc-line prc-line--warn" role="status">${esc(k.claimsChanged)}</p>`
                : `<p class="prs-lead">${esc(k.claimsLead)}</p>`;
            body = `
                ${lead}
                <div class="prs-claims" role="radiogroup" aria-label="${esc(title)}">${values.map(choice).join('')}${other}
                </div>
                <p class="prs-keep">${esc(k.claimsKeep)}</p>${this.researchConflictFootHtml(id, view, { field: id, claims: true })}`;
        }
        const links = view.agent && view.body === 'sides' ? `
                <div class="person-research-conflict-actions prc-links">
                    <button type="button" class="link-button person-research-agent" data-conflict="${esc(id)}" data-do="agent" data-focus="link-agent"${showcaseOffAttrs('conflict-agent', r.leaveToAgent)}
                        aria-label="${esc(`${r.leaveToAgent}, ${r.aiBadge}, ${r.opensInResearchSr}`)}">${researchActionLabel(r.leaveToAgent, researchLinkMark('conflict', { conflictDo: 'agent' }), { sr: false })}</button>
                </div>` : '';
        return `
            <div class="person-research-conflict prc prs" data-claims-card="${esc(id)}" data-state="${view.row}" tabindex="-1">
                <div class="person-research-conflict-head">
                    <span class="person-research-fact">${esc(title)}</span>
                    ${tag}${review ? reviewTagHtml() : ''}
                </div>${body}${review && view.body === 'sides' ? `
                <p class="person-research-review-note">${esc(r.review.reviewNote)}</p>` : ''}${links}
            </div>`;
    },

    /**
     * Long claims after drawing (spec 177 §2): a claim cut at four lines gets "Full text" by its source; one that
     * fits gets nothing. Run on the dialog or a card drawn again.
     */
    researchClaimsMeasure(root: ParentNode): void {
        const k = strings.conflict;
        root.querySelectorAll<HTMLElement>('[data-claims-card] .prs-claim-text.prs-clamp').forEach(label => {
            const src = label.parentElement?.querySelector<HTMLElement>('.prs-claim-src');
            if (!src || src.querySelector('.prs-more')) return;
            if (label.scrollHeight <= label.clientHeight + 1) return;
            const input = label.closest('.prs-claim')?.querySelector<HTMLInputElement>('input[data-claim]');
            const n = Number(input?.dataset.claim);
            if (!Number.isInteger(n)) return;
            src.insertAdjacentHTML('beforeend', `<button type="button" class="link-button prs-more" data-claim-more="${n - 1}" data-focus="more-${n - 1}" aria-expanded="false">${esc(k.claimMore)}</button>`);
        });
    },

    /** Draw the conflict's card in the open dialog again (and measure its long claims). */
    refreshResearchClaimsCards(conflictId?: string): void {
        this.refreshResearchConflictCards(conflictId);
        const dialog = document.getElementById(DIALOG_ID);
        if (dialog) this.researchClaimsMeasure(dialog);
    },

    /**
     * "Decide" on a folded conflict: its card opens in place; another one open with nothing chosen or typed folds
     * (one being written stays open — two at once only then). The keyboard goes to its first claim.
     */
    researchClaimsOpen(conflictId: string): void {
        for (const other of [...claimsOpen]) {
            if (other !== conflictId && !draftTouched(this.researchConflictDraft(other)) && !this.researchConflictCardState(other)) claimsOpen.delete(other);
        }
        if (firstOpen && firstOpen !== conflictId && !draftTouched(this.researchConflictDraft(firstOpen)) && !this.researchConflictCardState(firstOpen)) firstOpen = '';
        claimsOpen.add(conflictId);
        this.refreshResearchClaimsCards();
        const card = document.querySelector<HTMLElement>(`#${DIALOG_ID} [data-claims-card="${CSS.escape(conflictId)}"]`);
        (card?.querySelector<HTMLElement>('input[data-claim]:not(:disabled)') ?? card)?.focus({ preventScroll: true });
        card?.scrollIntoView({ block: 'nearest' });
    },

    /** A claim chosen (a radio's change): kept, the ring moved, Send on — without drawing the card again (caret, focus). */
    researchClaimsPick(conflictId: string, input: HTMLInputElement): void {
        const raw = input.dataset.claim ?? '';
        const claim: ClaimPick | null = raw === 'other' ? 'other' : Number.isInteger(Number(raw)) && Number(raw) >= 1 ? Number(raw) : null;
        if (claim === null) return;
        this.setResearchConflictDraft(conflictId, { claim, field: undefined }, false);
        const card = input.closest<HTMLElement>('[data-claims-card]');
        if (!card) return;
        card.querySelectorAll('.prs-claim').forEach(el => el.classList.toggle('is-selected', el.contains(input)));
        const send = card.querySelector<HTMLButtonElement>('.prc-send');
        if (send && send.getAttribute('aria-busy') !== 'true') send.disabled = false;
        // Cancel comes with something chosen; the field of the own words grows once shown.
        if (!card.querySelector('[data-claims-cancel]')) this.refreshResearchClaimsCards(conflictId);
        if (claim === 'other') {
            const own = card.isConnected ? card.querySelector<HTMLTextAreaElement>('textarea[data-own]')
                : document.querySelector<HTMLTextAreaElement>(`#${DIALOG_ID} [data-claims-card="${CSS.escape(conflictId)}"] textarea[data-own]`);
            if (own) decideFieldTyped(own);
        }
    },

    /** Typed into the own conclusion or the reason: kept (the card not drawn again); a missing field's error goes. */
    researchClaimsTyped(conflictId: string, field: HTMLTextAreaElement): void {
        const own = field.hasAttribute('data-own');
        const draft = this.researchConflictDraft(conflictId);
        const clears = draft.field === (own ? 'own' : 'reason');
        this.setResearchConflictDraft(conflictId, own ? { own: field.value, ...(clears ? { field: undefined } : {}) }
            : { note: field.value, ...(clears ? { field: undefined } : {}) }, false);
        updateDecideReasonCount(field);
        decideFieldTyped(field);
        if (clears) {
            field.removeAttribute('aria-invalid');
            const err = field.parentElement?.querySelector('.prs-field-error');
            if (err) {
                field.setAttribute('aria-describedby', (field.getAttribute('aria-describedby') ?? '').split(' ').filter(x => x !== err.id).join(' '));
                err.remove();
            }
        }
        // Cancel comes with something typed.
        const card = field.closest<HTMLElement>('[data-claims-card]');
        if (card && !card.querySelector('[data-claims-cancel]') && field.value.trim()) this.refreshResearchClaimsCards(conflictId);
    },

    /**
     * A click on a card of a conflict of the sources (its foot, its claims): Cancel, "Full text"/"Less", "Copy the
     * reason", Send (a missing field said by it), "Pair and send", the pairing's code and its Cancel. True: handled.
     */
    researchClaimsFootClick(personId: PersonId, conflictId: string, target: HTMLElement): boolean {
        const more = target.closest<HTMLElement>('[data-claim-more]');
        if (more) {
            const key = `${conflictId}:${more.dataset.claimMore}`;
            if (claimsOpenFull.has(key)) claimsOpenFull.delete(key);
            else claimsOpenFull.add(key);
            this.refreshResearchClaimsCards(conflictId);
            return true;
        }
        const copy = target.closest<HTMLElement>('[data-copy-reason]');
        if (copy) {
            const state = this.researchConflictCardState(conflictId);
            const note = state?.kind === 'claimsElsewhere' ? state.note ?? '' : '';
            if (note) void navigator.clipboard?.writeText(note).then(() => this.showToast(strings.conflict.reasonCopied, 3000), () => undefined);
            return true;
        }
        if (target.closest('[data-claims-cancel]')) {
            // Everything chosen and typed goes; a card opened by "Decide" folds, one open by itself stays.
            this.setResearchConflictPairStep(conflictId, null);
            claimsOpen.delete(conflictId);
            this.setResearchConflictCardState(conflictId, null);
            this.refreshResearchClaimsCards(conflictId);
            const card = document.querySelector<HTMLElement>(`#${DIALOG_ID} [data-claims-card="${CSS.escape(conflictId)}"]`);
            (card?.querySelector<HTMLElement>('[data-claims-open], input[data-claim]') ?? card)?.focus({ preventScroll: true });
            return true;
        }
        if (target.closest('[data-pair-cancel]')) {
            this.setResearchConflictPairStep(conflictId, null);
            return true;
        }
        const send = target.closest<HTMLButtonElement>('[data-send]');
        if (!send) return false;
        if (send.disabled || send.getAttribute('aria-busy') === 'true') return true;
        const card = send.closest<HTMLElement>('[data-claims-card]');
        const reason = card?.querySelector<HTMLTextAreaElement>('textarea[data-reason]');
        const own = card?.querySelector<HTMLTextAreaElement>('textarea[data-own]');
        this.setResearchConflictDraft(conflictId, { ...(reason ? { note: reason.value } : {}), ...(own ? { own: own.value } : {}) }, false);
        if (send.dataset.send === 'code') {
            void this.researchConflictPairCode(personId, conflictId, card?.querySelector<HTMLInputElement>('input[data-pair-code]')?.value ?? '');
            return true;
        }
        if (!this.researchClaimsReady(conflictId)) return true;
        if (send.dataset.send === 'pair' || (send.dataset.send === 'retry' && this.researchClaimsDecideMode() === 'pair')) {
            void this.researchConflictPair(conflictId);
        } else {
            void this.decideResearchClaims(personId, conflictId);
        }
        return true;
    },

    /**
     * Everything Send needs is there (spec 177 §3, §4): a claim chosen, its own words when "Another conclusion", the
     * reason. Missing: the field says it, the keyboard goes there, nothing is sent.
     */
    researchClaimsReady(conflictId: string): boolean {
        const draft = this.researchConflictDraft(conflictId);
        if (draft.claim === null || draft.claim === undefined) return false;
        const missing = draft.claim === 'other' && !draft.own?.trim() ? 'own' as const : !draft.note.trim() ? 'reason' as const : null;
        if (!missing) {
            if (draft.field) this.setResearchConflictDraft(conflictId, { field: undefined }, false);
            return true;
        }
        this.setResearchConflictDraft(conflictId, { field: missing }, false);
        this.refreshResearchClaimsCards(conflictId);
        const card = document.querySelector<HTMLElement>(`#${DIALOG_ID} [data-claims-card="${CSS.escape(conflictId)}"]`);
        const field = card?.querySelector<HTMLTextAreaElement>(missing === 'own' ? 'textarea[data-own]' : 'textarea[data-reason]');
        field?.focus({ preventScroll: true });
        field?.scrollIntoView({ block: 'nearest' });
        return false;
    },

    /** The body a card's draft sends (null: not complete — no claim, no reason, no own words). */
    researchClaimsBody(c: ResearchConflict, draft: ConflictDraft): ConflictClaimBody | null {
        const reasoning = draft.note.trim();
        if (!reasoning || draft.claim === null || draft.claim === undefined) return null;
        const values = claimsOf(c, draft);
        if (draft.claim === 'other') {
            const resolution = draft.own?.trim() ?? '';
            return resolution ? { resolution, reasoning, claims: values.length } : null;
        }
        const v = values[draft.claim - 1];
        if (!v) return null;
        return { claim: draft.claim, claims: values.length, was: v.asWritten ?? v.value, reasoning };
    },

    /**
     * Decide a conflict of the sources through the research's bridge (paired here or a device's gateway): the card
     * busy (a second ask meanwhile does nothing), then the answer. Nothing of the tree changes.
     */
    async decideResearchClaims(personId: PersonId, conflictId: string): Promise<void> {
        const main = satMainForward();
        if (main) {
            main.run('person-research', personResearchArgs(personId, { conflict: conflictId }), true);
            return;
        }
        if (this.researchConflictCardState(conflictId)?.kind === 'claimsBusy') return;
        const c = this.researchConflictsShown(personId).find(x => researchConflictRef(x.id) === conflictId);
        if (!c) return;
        const draft = this.researchConflictDraft(conflictId);
        const body = this.researchClaimsBody(c, draft);
        if (!body || draft.claim === null || draft.claim === undefined) return;
        const treeId = DataManager.getCurrentTreeId();
        const changed = Array.isArray(draft.changed) ? draft.changed : undefined;
        this.setResearchConflictCardState(conflictId, {
            kind: 'claimsBusy', claim: draft.claim, ...(draft.own ? { own: draft.own } : {}), note: draft.note, ...(changed ? { changed } : {}),
        });
        const result = await this.postDecide('conflict', conflictId, body, { ownHead: true, claims: true });
        try {
            if (DataManager.getCurrentTreeId() !== treeId) {
                this.researchConflictForget(treeId ?? '', conflictId);
                return;
            }
            await this.researchClaimsAnswered(personId, c, draft, result);
        } finally {
            if (result.ok) this.researchDecideLoadEnd(result.head);
        }
    },

    /**
     * The bridge answered (spec 177 §6–§8): written — "Holds" on the card (no toast), the conflict settled, the
     * research's version taken quietly when it changes nothing here; decided meanwhile — its decision, the reason
     * left to copy; the claims changed — chosen again from the claims now, the reason kept; gone — its line; not
     * paired any more — the pairing offered again with everything kept; else not through, a line by Send.
     */
    async researchClaimsAnswered(personId: PersonId, c: ResearchConflict, draft: ConflictDraft,
        result: Awaited<ReturnType<typeof this.postDecide>>): Promise<void> {
        const id = researchConflictRef(c.id) ?? '';
        const claim = draft.claim ?? 'other';
        const own = draft.claim === 'other' ? draft.own?.trim() ?? '' : '';
        let state: ConflictCardState;
        if (result.ok) {
            state = {
                kind: 'claimed', at: Date.now(), resolution: result.resolution ?? '', note: draft.note.trim(),
                ...(typeof claim === 'number' ? { claim } : { own }),
            };
        } else if (result.code === 'conflict.decided') {
            const how = result.decided;
            const by: ConflictDecidedBy | undefined = how && (how.by || how.at)
                ? { by: how.by, at: how.at, ...(how.device?.name ? { device: how.device.name } : {}) } : undefined;
            state = { kind: 'claimsElsewhere', resolution: result.resolution ?? '', ...(draft.note.trim() ? { note: draft.note.trim() } : {}), ...(by ? { decided: by } : {}) };
        } else if (result.code === 'conflict.none') {
            state = { kind: 'gone' };
        } else if (result.code === 'conflict.changed') {
            // Nothing written: the claims as the research has them now, the choice and own words cleared, the reason kept.
            state = { kind: 'draft', note: draft.note, changed: result.claims ?? true };
        } else if (result.code === 'conflict.needs-reasoning') {
            state = { kind: 'draft', claim, ...(draft.own ? { own: draft.own } : {}), note: draft.note, field: 'reason',
                ...(draft.changed ? { changed: draft.changed } : {}) };
        } else if (result.code === 'unpaired') {
            this.researchConflictSetDraftState(id, { kind: 'draft', claim, ...(draft.own ? { own: draft.own } : {}), note: draft.note,
                ...(draft.changed ? { changed: draft.changed } : {}) });
            this.setResearchConflictPairStep(id, { step: 'lost' });
            if (!this.researchConflictCardInSight(id)) {
                this.showToast(strings.conflict.pairLost, 6000,
                    { action: { label: strings.conflict.show, run: () => this.showPersonResearchDialog(personId, { conflict: id }) } });
            }
            return;
        } else {
            const refused = result.code === 'conflict.refused' || result.code === 'conflict.no-edit' || result.code === 'device.body' || result.code === 'invalid';
            state = {
                kind: 'claimsError', claim, ...(draft.own ? { own: draft.own } : {}), note: draft.note,
                error: result.code === 'busy' ? 'busy' : result.code === 'locked' ? 'locked' : refused ? 'refused' : 'network',
                ...(refused && result.reason ? { reason: result.reason } : {}),
                ...(Array.isArray(draft.changed) ? { changed: draft.changed } : {}),
            };
        }
        this.setResearchConflictCardState(id, state);
        this.refreshResearchClaimsCards(id);
        const treeId = DataManager.getCurrentTreeId();
        if (treeId && (result.ok || result.code === 'conflict.decided' || result.code === 'conflict.none')) {
            await this.researchConflictSettle(treeId, id);
        }
        if (result.ok) {
            // The research's commit is the tree's own (nothing here changes): its version only brings the record decided.
            await this.researchConflictKeptLoad(result.head, true);
        } else if (state.kind === 'claimsError' && !this.researchConflictCardInSight(id)) {
            this.showToast(strings.conflict.errToast, 6000,
                { action: { label: strings.conflict.show, run: () => this.showPersonResearchDialog(personId, { conflict: id }) } });
        }
        if (state.kind === 'claimed' || state.kind === 'claimsElsewhere') this.researchClaimsFoldLater(id, state);
    },

    /**
     * A phone's keyboard (spec 177 §9): the own words or the reason focused stay above it — moved into sight once the
     * visible part of the page has shrunk (the field's scroll-margin keeps the sticky foot off it).
     */
    researchClaimsKeyboard(root: HTMLElement): void {
        root.addEventListener('focusin', (e) => {
            const field = (e.target as HTMLElement).closest<HTMLTextAreaElement>('[data-claims-card] textarea[data-own], [data-claims-card] textarea[data-reason]');
            const vv = window.visualViewport;
            if (!field || !vv || !window.matchMedia('(pointer: coarse)').matches) return;
            const into = (): void => field.scrollIntoView({ block: 'nearest' });
            vv.addEventListener('resize', into, { once: true });
            setTimeout(() => vv.removeEventListener('resize', into), 1000);
        });
    },

    /** A written card (or one decided elsewhere without a reason to copy) folds into the decided row after a while. */
    researchClaimsFoldLater(conflictId: string, state: ConflictCardState): void {
        if (state.kind === 'claimsElsewhere' && state.note) return;
        setTimeout(() => {
            if (this.researchConflictCardState(conflictId) !== state) return;
            // An offer to correct the person's fact (or one going on) keeps the card open till the dialog closes (N1):
            // the button would move under the hand. After a correction taken it folds (researchConflictFixLoaded).
            if (this.researchConflictFixHolds(conflictId)) return;
            claimsOpen.delete(conflictId);
            if (firstOpen === conflictId) firstOpen = '';
            this.setResearchConflictCardState(conflictId, null);
        }, DECIDED_CARD_MS);
    },
});
