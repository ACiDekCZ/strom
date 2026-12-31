/**
 * Verifying facts for a person and for the tree (spec 065, kolo 3, §10 h–m):
 * "Verify facts (N)" in the card mark's tip and "Verify facts · N" in the
 * person menu, the person's preview before a start (one row per fact the
 * research would verify, each with how and how costly), the "Verifying"
 * section of "What the research knows" (waiting facts, Stop, the bulk
 * verification), the bulk dialog (line, lineage or the whole tree, the order,
 * a first try on a few people), and the toast once per run of re-verification
 * the research reports.
 *
 * Everything goes through the research's bridge, no terminal: verifying
 * carries the AI badge alone, stopping nothing (RESEARCH_BRIDGE_MARKS).
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { formatFlexDate } from '../dates.js';
import { shownName } from '../person-name.js';
import type { LifeEvent, Partnership, PartnershipId, PersonId } from '../types.js';
import { QUEUE_KIND_FEATURE, type LiveStatus } from '../research-link.js';
import { FactHolder, factCitations, factsOf, isPartnership } from '../import-origin.js';
import { factReliability, ReliabilityStepName } from '../reliability.js';
import {
    VERIFY_BULK_FEATURE, VERIFY_FEATURE, VERIFY_STOP_FEATURE, VERIFY_TRY_FIRST_FEATURE, factResearchEid, factVerifyInfo, personResearchRef,
} from '../verify.js';
import {
    VERIFY_SEEN_FEATURE, VerifyBulkDone, VerifyBulkOrder, VerifyBulkResult, VerifyFact, VerifyTarget, bridgeVerifies, postVerify, postVerifyBulk,
    postVerifyStop, verifyBulkStartedKind,
} from '../research-verify.js';
import {
    BulkScopeOption, FactOffer, PersonPreviewPlanRow, VERIFY_TRY_PEOPLE, bulkScopeOptions, factOffer, personPreviewPlan, personVerifyAskCount,
    personVerifyAskFacts, personVerifyCounts, queuedToastDue, verifyCostSplit, verifyFactKind, verifyRecordText,
} from '../verify-ui-model.js';
import { VerifyResearch, researchVerifies, verifyFeaturesHere } from '../verify-offer.js';
import { closeStatusTip, openStatusTip, refreshStatusTip, registerStatusTipExtension } from './status-tip.js';
import { reliabilityLabel } from './fact-status.js';
import { researchBridgeActionLabel, researchLinkFlags } from './research-open-mark.js';
import { activeResearchId, bridgeBase } from './history-ui.js';
import { onBridgeStatus } from './research-sync-ui.js';
import { liveSession } from './research-ui.js';
import { rodIndex } from './rod-view.js';
import { uiModule } from './module.js';
import { runBusy } from './busy.js';
import { factVerifyStartedHere, factWaitsForVerify, markVerifyPending, verifyKindName } from './verify-ui.js';
import { verifyRefusalText } from '../verify-refusal.js';
import { runChoicesOf } from '../run-choices.js';
import { VERIFY_PERSON_ACTION, satMainForward } from '../windows/window-sat-research.js';

export const VERIFY_PERSON_DIALOG_ID = 'verify-person-modal';
export const VERIFY_BULK_DIALOG_ID = 'verify-bulk-modal';
export const VERIFY_TREE_DIALOG_ID = 'verify-tree-modal';

/** How long the toast after a run of re-verification stands. */
const QUEUED_TOAST_MS = 10_000;
/** How long the toast after a try at the head of the queue stands (with "Process now": longer, closable). */
const BULK_STARTED_MS = 5000;
const BULK_PROCESS_MS = 15_000;
const TOAST_KEY = (treeId: string): string => `strom-verify-toast:${treeId}`;

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ==================== Started here ====================

/** One fact a start here asked the research to verify. */
interface StartedFact {
    holderId: string;
    fact: string;
}

/**
 * The facts a start sent wait at once (their pills' clock, their tips'
 * waiting row) until the tree holds the research's version (verify-ui.ts).
 */
function noteStarted(facts: readonly StartedFact[], position?: number): void {
    const byHolder = new Map<string, string[]>();
    for (const f of facts) byHolder.set(f.holderId, [...(byHolder.get(f.holderId) ?? []), f.fact]);
    for (const [holderId, list] of byHolder) {
        const target = DataManager.getPartnership(holderId as PartnershipId) ? { partnershipId: holderId } : { personId: holderId };
        markVerifyPending(target, list, position);
    }
}

// ==================== The person's facts ====================

/** One fact of a person (or of their couple) as the verification sees it. */
interface PersonFact {
    holder: FactHolder;
    fact: string;
    offer: FactOffer;
    kind: string | null;
    step: ReliabilityStepName | null;
}

/** What a person offers to verify now. */
export interface PersonVerifyState {
    research: VerifyResearch | null;
    facts: PersonFact[];
    /** Facts "Verify facts (N)" would take, as the research's /verify {person} does (only with its `verify`; see personVerifyAskCount). */
    verify: number;
    /** Facts waiting for re-verification. */
    pending: number;
}

/** The value of a fact as the preview names it ("3 Feb 1850, Horní Bříza"; a name as shown). */
function factValueText(holder: FactHolder, fact: string): string {
    const join = (date?: string, place?: string): string => [date ? formatFlexDate(date) : '', place ?? ''].filter(Boolean).join(', ');
    if (isPartnership(holder)) return fact === 'marriage' ? join(holder.startDate, holder.startPlace) : '';
    if (fact === 'name') return shownName(holder);
    if (fact === 'birth') return join(holder.birthDate, holder.birthPlace);
    if (fact === 'death') return join(holder.deathDate, holder.deathPlace);
    if (fact.startsWith('event:')) {
        const ev = (holder.events ?? []).find(e => e?.id === fact.slice(6)) as LifeEvent | undefined;
        return ev ? join(ev.date, ev.place) : '';
    }
    return '';
}

/** The fact's name and value ("Birth · 3 Feb 1850, Horní Bříza"). */
function factTitle(kind: string, holder: FactHolder, fact: string): string {
    const name = verifyKindName(kind);
    const value = factValueText(holder, fact);
    return value ? `${name} · ${value}` : name;
}

// ==================== The preview and the bulk dialog ====================

interface PreviewRow {
    eid: string;
    holderId: string;
    fact: string;
    title: string;
    sub: string;
    how: VerifyFact['how'];
    on: boolean;
    /** As personPreviewPlan says (`name`: a link to the name's own "Verify", no checkbox). */
    state: PersonPreviewPlanRow['state'];
    /** From the answer's `left` (proven or seen already): reading it takes `again`. */
    left: boolean;
}

interface PersonPreviewState {
    personId: PersonId;
    rid: string;
    loading: boolean;
    error: string | null;
    rows: PreviewRow[];
    busy: boolean;
    opener: HTMLElement | null;
    /** "Verify first": the facts waiting further down the research's queue, moved to its head. */
    prioritize?: boolean;
    /** The research's /verify {person} would take facts the dialog leaves out (a residence): a start names each fact. */
    others?: boolean;
    /** The facts not proven (the sub), as the card's "Verify facts (N)" counts them (066 K7.3). */
    count: number;
}

let preview: PersonPreviewState | null = null;

interface BulkScopeRow extends BulkScopeOption {
    /** Facts the scope takes (a dry run without a try); null: not known yet. */
    count: number | null;
}

interface BulkState {
    rid: string;
    scopes: BulkScopeRow[];
    scope: number;
    order: VerifyBulkOrder;
    tryFirst: boolean;
    /** The dry run of the chosen scope, order and try (null: being asked). */
    estimate: VerifyBulkDone | null;
    /** Each ask of the estimate gets the next number: a late answer to an older one is dropped. */
    ask: number;
    /** The dialog's requests to the bridge, one after another (the research takes one at a time). */
    queue: Promise<void>;
    busy: boolean;
    error: string | null;
    opener: HTMLElement | null;
}

let bulk: BulkState | null = null;

/** Run `job` after the dialog's requests before it (the research's bridge takes one at a time). */
function bulkQueued(st: BulkState, job: () => Promise<void>): Promise<void> {
    const next = st.queue.then(job, job);
    st.queue = next.catch(() => { /* a failed request does not hold up the next */ });
    return next;
}

const ORDERS: readonly VerifyBulkOrder[] = ['ancestors', 'weakest', 'oldest'];

function orderLabel(o: VerifyBulkOrder): string {
    const v = strings.verify;
    return o === 'ancestors' ? v.orderAncestors : o === 'weakest' ? v.orderWeakest : v.orderOldest;
}

function scopeLabel(s: BulkScopeOption): string {
    const v = strings.verify;
    return s.scope === 'line' ? v.scopeLine(s.name ?? '') : s.scope === 'lineage' ? v.scopeSurname(s.name ?? '') : v.scopeTree;
}

/** USD as the language writes it ("$1.20", "1,20 US$"). */
function usdText(usd: number | undefined): string {
    if (usd === undefined) return '';
    try {
        return new Intl.NumberFormat(getCurrentLanguage(), { style: 'currency', currency: 'USD', maximumFractionDigits: usd < 10 ? 2 : 0 }).format(usd);
    } catch {
        return `$${usd.toFixed(2)}`;
    }
}

/**
 * Before a dialog's content is drawn again: the control that has the focus,
 * so the new content gives it back (else the dialog's Cancel/Close), and Esc
 * keeps closing the dialog. Focus outside the dialog stays where it is.
 */
function keepFocus(modal: HTMLElement): () => void {
    const el = document.activeElement;
    const inside = el instanceof HTMLElement && modal.contains(el);
    if (!inside && el && el !== document.body) return () => { /* the focus is elsewhere */ };
    let key = '';
    if (inside) {
        for (const a of ['data-row', 'data-dismiss', 'data-vfy', 'data-act']) {
            const v = el.getAttribute(a);
            if (v !== null) { key = v ? `[${a}="${CSS.escape(v)}"]` : `[${a}]`; break; }
        }
        const input = el as HTMLInputElement;
        if (!key && input.name) key = `[name="${CSS.escape(input.name)}"][value="${CSS.escape(input.value)}"]`;
    }
    return () => {
        const target = key ? modal.querySelector<HTMLElement>(key) : null;
        target?.focus({ preventScroll: true });
        if (!modal.contains(document.activeElement)) modal.querySelector<HTMLElement>('[data-dismiss]')?.focus({ preventScroll: true });
    };
}

/** Close a dialog of this module and give the focus back. */
function removeDialog(id: string, opener: HTMLElement | null, ui: { dialogStack: string[] }): void {
    document.getElementById(id)?.remove();
    ui.dialogStack = ui.dialogStack.filter(d => d !== id);
    if (opener?.isConnected) opener.focus({ preventScroll: true });
}

let listening = false;
/** What the last status said of the verification (noteVerifyStatus). */
let verifySaid = '';

export const verifyPersonMethods = uiModule({
    /** At startup: the card tip's button, the toast after a run of re-verification. */
    initVerifyPerson(): void {
        if (listening) return;
        listening = true;
        registerStatusTipExtension((ctx, slots) => {
            if (ctx.kind !== 'card' || !ctx.personId) return;
            this.verifyCardTipActions(ctx.personId as PersonId, slots.actions, ctx.facts);
        });
        onBridgeStatus((rid, status) => this.noteVerifyStatus(rid, status));
    },

    /** The research the open tree is linked to, as the offers need it (null: none, or its bridge is not answering). */
    verifyBridgeNow(): { rid: string; research: VerifyResearch; status: LiveStatus } | null {
        const rid = activeResearchId();
        if (!rid || !this.researchBridgeUp(rid)) return null;
        const status = this.researchStatusOf(rid);
        if (!status) return null;
        return { rid, status, research: { features: verifyFeaturesHere(status.features ?? []), ...(status.treeState ? { treeState: status.treeState } : {}) } };
    },

    /** A person's facts and their couples' marriages, each with its offer. */
    personVerifyState(personId: PersonId): PersonVerifyState | null {
        const data = DataManager.getData();
        const person = data.persons[personId];
        if (!person) return null;
        const now = this.verifyBridgeNow();
        const research = now?.research ?? null;
        const opts = this.reliabilityOptionsNow();
        const editable = !DataManager.isViewMode();
        const holders: FactHolder[] = [person, ...(person.partnerships ?? [])
            .map(id => data.partnerships[id as PartnershipId]).filter((p): p is Partnership => !!p)];
        const facts: PersonFact[] = [];
        for (const holder of holders) {
            for (const fact of factsOf(holder)) {
                const kind = verifyFactKind(holder, fact);
                const info = factVerifyInfo(holder, fact);
                const waits = factWaitsForVerify(holder, fact);
                // A fact the research holds (its id) is one /verify {person} takes too, whatever its kind.
                if (!kind && !waits && !factResearchEid(holder, fact)) continue;
                const step = factReliability(data, holder, fact, opts)?.step ?? null;
                const offer = factOffer(holder, fact, {
                    step, research, researchTree: opts.researchTree, cited: factCitations(data, holder, fact).length > 0, info,
                    localPending: factVerifyStartedHere(holder, fact), editable,
                });
                facts.push({ holder, fact, offer, kind, step });
            }
        }
        const counts = personVerifyCounts(facts.map(f => f.offer));
        return { research, facts, verify: researchVerifies(research) ? personVerifyAskCount(facts) : 0, pending: counts.pending };
    },

    /**
     * "Verify facts (N)" in a card mark's tip, else "N facts waiting to be verified";
     * and "The name in the person card ›" while the name holds the mark (`facts`) and
     * its own pill offers more (066 K6.3 §5.2).
     */
    verifyCardTipActions(personId: PersonId, actions: HTMLElement, facts: readonly string[] = []): void {
        this.verifyCardTipPersonActions(personId, actions);
        if (facts.includes('name') && this.verifyNameMovable(personId, actions)) {
            const link = document.createElement('button');
            link.type = 'button';
            link.className = 'st-link st-name-at-person';
            link.textContent = strings.verify.nameAtPerson;
            link.addEventListener('click', (e) => {
                e.stopPropagation();
                closeStatusTip();
                this.verifyOpenNameAtPerson(personId);
            });
            actions.appendChild(link);
        }
    },

    /**
     * The name's own pill on the person card offers Verify or the scan: the
     * same offer as its tip there (the name shown at its own pill, not only in
     * the origin row's one for all facts).
     */
    verifyNameMovable(personId: PersonId, trigger: HTMLElement): boolean {
        const person = DataManager.getData().persons[personId];
        const view = person ? this.personReliabilityView(person) : null;
        const r = view?.atFacts ? view.summary.facts.find(f => f.fact === 'name') : undefined;
        if (!r) return false;
        const v = this.verifyFactView({ kind: 'fact', personId, facts: ['name'], step: r.step, reliability: r, trigger });
        return !!v && (v.offer.scan || v.offer.verify);
    },

    /** The person card open, the tip of the name's pill pinned beside it (at the surname, else at the given name). */
    verifyOpenNameAtPerson(personId: PersonId): void {
        this.clearDialogStack();
        this.pushDialog('person-modal');
        this.showEditPersonModal(personId);
        const modal = document.getElementById('person-modal');
        const pill = modal?.querySelector<HTMLElement>('#lastname-label button.fact-status[data-fact="name"]')
            ?? modal?.querySelector<HTMLElement>('label[for="input-firstname"] button.fact-status[data-fact="name"]');
        if (pill) openStatusTip(pill, { pinned: true });
    },

    /** The card tip's person-wide actions: Verify facts (N), or what waits. */
    verifyCardTipPersonActions(personId: PersonId, actions: HTMLElement): void {
        const st = this.personVerifyState(personId);
        if (!st) return;
        if (st.verify > 0 && personResearchRef(DataManager.getData().persons[personId] ?? {})) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'st-v-btn st-verify-person';
            btn.innerHTML = researchBridgeActionLabel(strings.verify.personBtn(st.verify), 'verify');
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                closeStatusTip();
                this.showVerifyPersonDialog(personId);
            });
            actions.appendChild(btn);
        } else if (st.pending > 0) {
            const row = document.createElement('div');
            row.className = 'st-verify-pending';
            row.textContent = strings.verify.personPending(st.pending);
            actions.appendChild(row);
            if (this.personVerifyMenu(personId)?.prioritize) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'st-v-btn st-verify-first';
                btn.innerHTML = researchBridgeActionLabel(strings.verify.prioritize, 'verify');
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    closeStatusTip();
                    this.showVerifyPersonDialog(personId, { prioritize: true });
                });
                actions.appendChild(btn);
            }
        }
    },

    /**
     * The person menu's item: "Verify facts · N" (AI badge), "Verifying · N", or nothing.
     * `prioritize`: with "Verifying", some fact the research queued by itself is not next
     * ("Verify first" for the whole person: the person's preview, then /verify {person}).
     */
    personVerifyMenu(personId: PersonId): { kind: 'verify' | 'pending'; n: number; prioritize?: boolean } | null {
        const st = this.personVerifyState(personId);
        if (!st) return null;
        const ref = personResearchRef(DataManager.getData().persons[personId] ?? {});
        if (st.verify > 0 && ref) return { kind: 'verify', n: st.verify };
        if (st.pending <= 0) return null;
        return { kind: 'pending', n: st.pending, ...(ref && st.facts.some(f => f.offer.prioritize) ? { prioritize: true } : {}) };
    },

    /**
     * The person card's row above its events: "Verify facts (N)" (AI badge) as
     * in the card mark's tip and the person menu, else "N facts waiting to be
     * verified", else none. Null: the card of no saved person.
     */
    renderPersonVerifyRow(personId: PersonId | null): void {
        const events = document.getElementById('events-section');
        if (!events) return;
        let row = document.getElementById('pm-verify-row');
        const state = personId ? this.personVerifyMenu(personId) : null;
        if (!personId || !state) { row?.remove(); return; }
        if (!row) {
            row = document.createElement('div');
            row.id = 'pm-verify-row';
            row.className = 'form-group pm-verify-row';
        }
        if (row.nextElementSibling !== events) events.before(row);
        row.dataset.person = personId;
        row.dataset.kind = state.kind;
        if (state.kind === 'verify') {
            row.innerHTML = `<button type="button" class="secondary pm-verify-btn">${researchBridgeActionLabel(strings.verify.personBtn(state.n), 'verify')}</button>`;
            row.querySelector('button')!.addEventListener('click', () => this.showVerifyPersonDialog(personId));
        } else {
            row.innerHTML = '';
            const text = document.createElement('div');
            text.className = 'pm-verify-pending';
            text.textContent = strings.verify.personPending(state.n);
            row.appendChild(text);
        }
    },

    // ==================== The person's preview (10j) ====================

    /**
     * "Verify facts (N)": what the research would verify of the person, asked first (dry run).
     * `prioritize` ("Verify first"): the same, titled so — /verify {person} moves the tasks
     * that hold the person's waiting facts to the head of the queue.
     */
    showVerifyPersonDialog(personId: PersonId, opts: { prioritize?: boolean } = {}): void {
        // A window of its own (no bridge here: the preview could not be read): the main window's preview of
        // the person, through its bridge, the main window forward.
        const main = satMainForward();
        if (main) {
            this.hideContextMenu();
            main.run(VERIFY_PERSON_ACTION, { personId, ...(opts.prioritize ? { prioritize: true } : {}) }, true);
            return;
        }
        const now = this.verifyBridgeNow();
        const person = DataManager.getPerson(personId);
        const ref = person ? personResearchRef(person) : null;
        if (!now || !person || !ref) {
            this.showToast(strings.verify.failed, 5000);
            return;
        }
        this.hideContextMenu();
        const active = document.activeElement;
        preview = {
            personId, rid: now.rid, loading: true, error: null, rows: [], busy: false, opener: active instanceof HTMLElement ? active : null, count: 0,
            ...(opts.prioritize ? { prioritize: true } : {}),
        };
        document.getElementById(VERIFY_PERSON_DIALOG_ID)?.remove();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active vfy-overlay';
        overlay.id = VERIFY_PERSON_DIALOG_ID;
        overlay.innerHTML = '<div class="modal modal--sm vfy-modal vfy-person" role="dialog" data-dialog-kind="form" aria-modal="true"'
            + ' aria-labelledby="vfy-person-title" data-skeleton="done"></div>';
        overlay.addEventListener('click', (e) => this.verifyPersonClick(e));
        overlay.addEventListener('change', (e) => this.verifyPersonChange(e));
        overlay.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            this.closeVerifyPersonDialog();
        });
        document.body.appendChild(overlay);
        this.pushDialog(VERIFY_PERSON_DIALOG_ID);
        this.renderVerifyPerson();
        overlay.querySelector<HTMLElement>('[data-dismiss]')?.focus({ preventScroll: true });
        void this.verifyPersonRead(ref);
    },

    closeVerifyPersonDialog(): void {
        const opener = preview?.opener ?? null;
        preview = null;
        removeDialog(VERIFY_PERSON_DIALOG_ID, opener, this);
    },

    /** The dry run: the facts the research would verify, mapped onto the tree's facts by their ids. */
    async verifyPersonRead(ref: string): Promise<void> {
        const st = preview;
        if (!st) return;
        const base = bridgeBase(st.rid);
        const features = this.researchStatusOf(st.rid)?.features ?? null;
        const r = base ? await postVerify(base, { person: ref }, { features, dry: true }) : null;
        if (preview !== st) return;
        st.loading = false;
        if (!r || !r.ok) {
            st.error = r ? verifyRefusalText(r.code) : strings.verify.failed;
        } else {
            const state = this.personVerifyState(st.personId);
            const facts = state?.facts ?? [];
            const byEid = new Map<string, PersonFact>();
            for (const f of facts) if (f.offer.eid) byEid.set(f.offer.eid, f);
            // Only the main events (PERSON_VERIFY_KINDS), a residence goes by "Verify" at the fact; proven and
            // seen ones unchecked; the name the tree counts there even when the answer leaves it out (066 K7.3, K7.5).
            const plan = personPreviewPlan(r, facts.map(f => ({ eid: f.offer.eid, step: f.step })),
                personVerifyAskFacts(facts).map(f => ({ eid: f.offer.eid, kind: f.kind })));
            st.others = plan.others;
            st.count = plan.count;
            st.rows = plan.rows.map(p => this.verifyPreviewRow(p, byEid.get(p.eid)));
            if (st.rows.length === 0) st.error = strings.verify.nothing;
        }
        this.renderVerifyPerson();
    },

    /**
     * A row of the preview: the fact's name and value; under it how it would be read, or that it is proven
     * already, or its last verification (day, result, reason) — "read again" when checked (066 K7.3, K7.5).
     */
    verifyPreviewRow(p: PersonPreviewPlanRow, local: PersonFact | undefined): PreviewRow {
        const v = strings.verify;
        const base = { eid: p.eid, holderId: local?.holder.id ?? '', fact: local?.fact ?? '', how: p.how, on: p.on, state: p.state, left: p.left };
        if (p.state === 'name') return { ...base, title: v.nameRow, sub: local ? factValueText(local.holder, local.fact) : '' };
        const title = local ? factTitle(p.kind, local.holder, local.fact) : verifyKindName(p.kind);
        if (p.state === 'proven') return { ...base, title, sub: v.provenAgain };
        if (p.state === 'shared') return { ...base, title, sub: v.sharedNumber };
        const step = local?.step ? reliabilityLabel(local.step) : '';
        if (p.state === 'seen') {
            const seen = p.seen ? v.seenAt(formatFlexDate(p.seen.at), p.seen.result === 'kept') : step;
            return { ...base, title, sub: [seen, p.seen?.reason ?? '', v.readAgain].filter(Boolean).join(' · ') };
        }
        const record = verifyRecordText(p.record);
        const how = p.how === 'read' ? v.howRead(record) : v.howSearch(record);
        return { ...base, title, sub: [step, how].filter(Boolean).join(' · ') };
    },

    renderVerifyPerson(): void {
        const st = preview;
        const modal = document.querySelector<HTMLElement>(`#${VERIFY_PERSON_DIALOG_ID} .vfy-modal`);
        if (!st || !modal) return;
        const v = strings.verify;
        const person = DataManager.getPerson(st.personId);
        const name = person ? shownName(person) : '';
        const checked = st.rows.filter(r => r.on && r.state !== 'name');
        let body = '';
        if (st.loading) body = `<p class="vfy-loading" role="status">${esc(v.loading)}</p>`;
        else if (st.error) body = `<p class="vfy-error" role="alert">${esc(st.error)}</p>`;
        else {
            body = `<ul class="vfy-rows">${st.rows.map((r, i) => r.state === 'name' ? `
                <li><button type="button" class="vfy-row vfy-row--link" data-vfy="name"${st.busy ? ' disabled' : ''}>
                    <span class="vfy-row-main"><span class="vfy-row-title">${esc(r.title)}</span>${r.sub ? `<span class="vfy-row-sub">${esc(r.sub)}</span>` : ''}</span>
                </button></li>` : r.state === 'shared' ? `
                <li><div class="vfy-row vfy-row--said" data-state="shared">
                    <span class="vfy-row-main"><span class="vfy-row-title">${esc(r.title)}</span><span class="vfy-row-sub">${esc(r.sub)}</span></span>
                </div></li>` : `
                <li><label class="vfy-row" data-state="${r.state}">
                    <input type="checkbox" class="vfy-check" data-row="${i}"${r.on ? ' checked' : ''}${st.busy ? ' disabled' : ''}>
                    <span class="vfy-row-main"><span class="vfy-row-title">${esc(r.title)}</span>${r.sub ? `<span class="vfy-row-sub">${esc(r.sub)}</span>` : ''}</span>
                    <span class="vfy-cost${r.how === 'read' ? ' is-low' : ' is-high'}">${esc(r.how === 'read' ? v.low : v.high)}</span>
                </label></li>`).join('')}</ul>`;
            const split = verifyCostSplit(checked);
            // Nothing left unverified to read: no session unless a row is checked to be read again (066 K7.5).
            const done = !st.rows.some(r => r.state === 'ask' || r.state === 'shared') ? `<p class="vfy-est-left vfy-all-done">${esc(v.allDone)}</p>` : '';
            body += `<div class="vfy-est"><p class="vfy-est-head">${esc(v.estimate(split.low, split.high))}</p>${done}<p class="vfy-est-note">${esc(v.estimateNote)}</p></div>`;
        }
        const n = checked.length;
        const startOff = st.loading || !!st.error || n === 0 || st.busy;
        const restoreFocus = keepFocus(modal);
        modal.innerHTML = `
            <div class="modal-header vfy-header">
                <div class="vfy-heading"><h2 id="vfy-person-title">${esc(st.prioritize ? v.prioritize : v.personTitle)}</h2>
                <div class="vfy-sub">${esc(v.personSub(name, st.loading || st.error ? 0 : st.count))}</div></div>
                <button type="button" class="close-btn" data-vfy="close" aria-label="${esc(strings.buttons.close)}">&times;</button>
            </div>
            <div class="vfy-body">${body}</div>
            <div class="buttons vfy-foot">
                <button type="button" class="secondary" data-dismiss data-vfy="close">${esc(strings.buttons.cancel)}</button>
                <button type="button" class="primary" data-vfy="start"${startOff ? ' disabled' : ''}${st.busy ? ' aria-busy="true"' : ''}>${researchBridgeActionLabel(v.startN(n), 'verify')}</button>
            </div>`;
        // The sub says the count of the facts offered, not 0 while asking.
        if (st.loading || st.error) modal.querySelector('.vfy-sub')!.textContent = name;
        restoreFocus();
    },

    verifyPersonClick(e: Event): void {
        const t = e.target as HTMLElement;
        const act = t.closest<HTMLElement>('[data-vfy]')?.dataset.vfy;
        if (act === 'close') this.closeVerifyPersonDialog();
        else if (act === 'start') void this.verifyPersonStart();
        else if (act === 'name' && preview && !preview.busy) {
            // An older research leaves the name out of the person's answer: it goes by its own "Verify" (066 K7.3).
            const personId = preview.personId;
            this.closeVerifyPersonDialog();
            this.verifyOpenNameAtPerson(personId);
        }
    },

    verifyPersonChange(e: Event): void {
        const st = preview;
        const box = (e.target as HTMLElement).closest<HTMLInputElement>('input.vfy-check');
        if (!st || !box) return;
        const row = st.rows[Number(box.dataset.row)];
        if (!row) return;
        row.on = box.checked;
        // The estimate and the button follow; the checkbox keeps the focus.
        const modal = document.querySelector<HTMLElement>(`#${VERIFY_PERSON_DIALOG_ID} .vfy-modal`);
        const checked = st.rows.filter(r => r.on && r.state !== 'name');
        const split = verifyCostSplit(checked);
        const head = modal?.querySelector('.vfy-est-head');
        if (head) head.textContent = strings.verify.estimate(split.low, split.high);
        const start = modal?.querySelector<HTMLButtonElement>('[data-vfy="start"]');
        if (start) {
            start.innerHTML = researchBridgeActionLabel(strings.verify.startN(checked.length), 'verify');
            start.disabled = checked.length === 0 || st.busy;
        }
    },

    /**
     * Start: the whole person when the checked rows are what the research's /verify {person} takes (every fact
     * of its answer, none it left out, no other such as a residence), with `again` when every row is checked
     * and some were left out (proven or seen already, 066 K7.5); else each checked fact by its id (read as
     * asked, a proven one too; the research joins them into the person's task).
     */
    async verifyPersonStart(): Promise<void> {
        const st = preview;
        if (!st || st.busy) return;
        const person = DataManager.getPerson(st.personId);
        const ref = person ? personResearchRef(person) : null;
        const rows = st.rows.filter(r => r.state !== 'name');
        const checked = rows.filter(r => r.on);
        if (!ref || checked.length === 0) return;
        st.busy = true;
        this.renderVerifyPerson();
        const seenKnown = bridgeVerifies(this.researchStatusOf(st.rid)?.features ?? null, VERIFY_SEEN_FEATURE);
        const answerAll = rows.filter(r => !r.left).every(r => r.on);
        const leftOn = rows.filter(r => r.left && r.on).length;
        const asPerson = !st.others && answerAll && (leftOn === 0 || (seenKnown && checked.length === rows.length));
        const again = asPerson && leftOn > 0;
        const targets: VerifyTarget[] = asPerson ? [{ person: ref }] : checked.map(r => ({ fact: r.eid }));
        const started: StartedFact[] = [];
        /** The facts the research queued, by its answers (each target's checked rows when one names none). */
        const queued = new Set<string>();
        let failure = '';
        let position: number | undefined;
        // One write under the window lock; the research's new version follows quietly.
        const answer = await this.postResearchBridgeWrite<{ ok: boolean; head?: string }>(async (base, features) => {
            let last: { ok: boolean; head?: string } = { ok: false };
            for (const target of targets) {
                const r = await postVerify(base, target, { features, again });
                if (!r.ok) { failure = verifyRefusalText(r.code); break; }
                // Everything left out (proven or seen meanwhile): no task, nothing waits.
                if (!r.task && r.facts.length === 0 && r.left.length > 0) { last = r; continue; }
                const asked = new Set(r.facts.map(f => f.fact));
                const took = 'person' in target ? checked.filter(x => asked.size === 0 || asked.has(x.eid)) : checked.filter(x => 'fact' in target && x.eid === target.fact);
                started.push(...took.filter(x => x.holderId && x.fact).map(x => ({ holderId: x.holderId, fact: x.fact })));
                for (const id of asked.size ? asked : took.map(x => x.eid)) queued.add(id);
                if (r.position !== undefined) position = r.position;
                last = r;
            }
            return last;
        });
        if (!answer && !failure && started.length === 0 && queued.size === 0) failure = strings.verify.failed;
        const nothingNew = !!answer?.ok && !failure && started.length === 0 && queued.size === 0;
        noteStarted(started, targets.length === 1 ? position : undefined);
        if (preview !== st) return;
        if (failure && started.length === 0 && queued.size === 0) {
            st.busy = false;
            st.error = failure;
            this.renderVerifyPerson();
            return;
        }
        this.closeVerifyPersonDialog();
        // What the research says it queued: a fact it holds that the tree does not show counts too.
        this.showToast(failure || (nothingNew ? strings.verify.allDoneToast : strings.verify.bulkStarted(queued.size || started.length || checked.length)),
            5000, failure ? { alert: true } : {});
        this.afterVerifyStarted();
    },

    /** A start went through: the marks follow, and the research's new version is asked for. */
    afterVerifyStarted(): void {
        refreshStatusTip();
        this.refreshVerifySections();
        void this.pollResearchBridge();
    },

    // ==================== The "Verifying" section ====================

    /**
     * The tree's verification now: waiting facts, Stop, the bulk dialog and the way into the queue narrowed to
     * Verification (`queue.kind`) (null: the research does not verify).
     */
    treeVerifyNow(): { waiting: number; stop: boolean; bulk: boolean; queue?: boolean } | null {
        const now = this.verifyBridgeNow();
        if (!now || !researchVerifies(now.research, VERIFY_FEATURE) || DataManager.isViewMode()) return null;
        const v = now.status.verify;
        return {
            // The research's `asked` (and `images`, `permission`) are counted among its `waiting`.
            waiting: v?.waiting ?? 0,
            stop: researchVerifies(now.research, VERIFY_STOP_FEATURE),
            bulk: researchVerifies(now.research, VERIFY_BULK_FEATURE),
            // Said only when offered (a snapshot for the overview's own window carries it then).
            ...(researchVerifies(now.research, QUEUE_KIND_FEATURE) ? { queue: true } : {}),
        };
    },

    /**
     * The rows of "Verifying" (HTML): waiting facts with "Show in the queue" (stays in the app, no mark) and Stop,
     * the bulk verification. `pending`: the count said.
     */
    verifyRowsHtml(pending: number, opts: { stop: boolean; bulk: boolean; queue?: boolean }): string {
        const v = strings.verify;
        const rows: string[] = [];
        if (pending > 0) {
            // Stop's `data-action` is its identity: its "Stopping…" follows it when the section is drawn anew.
            rows.push(`<div class="vfy-sec-row vfy-sec-pending"><span class="vfy-sec-main"><span class="vfy-sec-title">${esc(v.pendingRow(pending))}</span>`
                + `<span class="vfy-sec-sub">${esc(v.pendingRowSub)}</span></span>`
                + (opts.queue ? `<button type="button" class="link-button vfy-sec-queue" data-verify-act="queue">${esc(v.pendingQueue)}</button>` : '')
                + (opts.stop ? `<button type="button" class="link-button vfy-sec-stop" data-verify-act="stop" data-action="verify-stop">${researchBridgeActionLabel(v.stop, 'verify-stop')}</button>` : '')
                + '</div>');
        }
        if (opts.bulk) {
            rows.push(`<button type="button" class="vfy-sec-row vfy-sec-bulk" data-verify-act="bulk"><span class="vfy-sec-main">`
                + `<span class="vfy-sec-title">${researchBridgeActionLabel(v.bulkRow, 'verify-bulk')}</span>`
                + `<span class="vfy-sec-sub">${esc(v.bulkRowSub)}</span></span></button>`);
        }
        return rows.join('');
    },

    /** The section in the person's "What the research knows" ('' when there is nothing to say). */
    personVerifySectionHtml(personId: PersonId): string {
        const st = this.personVerifyState(personId);
        const tree = this.treeVerifyNow();
        const pending = st?.pending ?? 0;
        // The person's own waiting facts; Stop drops the tree's whole queue, so it stays in the tree's place.
        const rows = this.verifyRowsHtml(pending, { stop: false, bulk: !!tree?.bulk });
        if (!rows || (pending === 0 && !tree)) return '';
        return `<section class="person-research-section vfy-section" data-verify-section="person"><h3 class="menu-section-header">${esc(strings.verify.section)}</h3>${rows}</section>`;
    },

    /**
     * The tree's "Verifying" block (DOM), or null when there is nothing to say. `onBulk`: before the bulk dialog
     * opens; `onQueue`: before the overview's queue is shown.
     */
    treeVerifyBlock(onBulk?: () => void, onQueue?: () => void): HTMLElement | null {
        const tree = this.treeVerifyNow();
        if (!tree || (tree.waiting === 0 && !tree.bulk)) return null;
        const block = document.createElement('div');
        block.className = 'vfy-section vfy-section--tree';
        block.dataset.verifySection = 'tree';
        block.innerHTML = `<h4 class="vfy-section-head">${esc(strings.verify.section)}</h4>${this.verifyRowsHtml(tree.waiting, tree)}`;
        this.bindVerifySection(block, onBulk, onQueue);
        return block;
    },

    /** The section's Stop, its way into the bulk dialog and into the queue narrowed to Verification. */
    bindVerifySection(host: HTMLElement, onBulk?: () => void, onQueue?: () => void): void {
        host.addEventListener('click', (e) => {
            const act = (e.target as HTMLElement).closest<HTMLElement>('[data-verify-act]');
            if (!act || !host.contains(act)) return;
            if (act.dataset.verifyAct === 'stop') void this.verifyStop(act as HTMLButtonElement);
            else if (act.dataset.verifyAct === 'queue') {
                onQueue?.();
                this.showOverviewQueueKind('verify');
            } else if (act.dataset.verifyAct === 'bulk') {
                onBulk?.();
                this.showVerifyBulkDialog();
            }
        });
    },

    /**
     * Stop: the research drops what it has not begun to verify. The button says "Stopping…" until the research's
     * answer (a second click asks nothing more), its refusal under it with "Try again" (B119); without the button
     * the outcome is a toast.
     */
    async verifyStop(btn: HTMLButtonElement | null): Promise<void> {
        if (!this.treeVerifyNow()?.stop) return;
        if (!btn?.isConnected) {
            const r = await this.writeVerifyStop();
            if (r.ok) this.showToast(strings.verify.stopped, 4000);
            else this.showToast(r.text, 5000, { alert: true });
            return;
        }
        await runBusy(btn, async ctl => {
            const r = await this.writeVerifyStop();
            if (!r.ok) {
                ctl.end({ ok: false, kind: 'error', text: r.text, retry: () => { void this.verifyStop(btn.isConnected ? btn : null); } });
                return;
            }
            this.showToast(strings.verify.stopped, 4000);
        }, { label: strings.busy.stopping, kind: 'write' });
    },

    /**
     * Stop written through the bridge, the marks and the research's version following it; the refusal's sentence.
     * The overview's own window asks its main window (its silence said as such).
     */
    async writeVerifyStop(): Promise<{ ok: true } | { ok: false; text: string }> {
        const r = await this.postResearchBridgeWrite((base, features) => postVerifyStop(base, { features }));
        if (!r || !r.ok) return { ok: false, text: r ? verifyRefusalText(r.code) : strings.verify.failed };
        this.afterVerifyStarted();
        return { ok: true };
    },

    /**
     * The open places that show the verification, drawn again (a start, a stop, a new status; `overview`: the
     * research's overview too).
     */
    refreshVerifySections(overview = true): void {
        const card = document.getElementById('person-modal');
        if (card?.classList.contains('active') && document.getElementById('events-section')) {
            this.renderPersonVerifyRow(DataManager.getPerson(this.currentId as PersonId) ? this.currentId as PersonId : null);
        }
        const person = document.querySelector<HTMLElement>('#person-research-modal[data-person]');
        const section = person?.querySelector<HTMLElement>('[data-verify-section="person"]');
        if (person && section) {
            const html = this.personVerifySectionHtml(person.dataset.person as PersonId);
            const tmp = document.createElement('template');
            tmp.innerHTML = html.trim();
            const next = tmp.content.firstElementChild as HTMLElement | null;
            if (next) {
                section.replaceWith(next);
                this.bindVerifySection(next, () => this.closePersonResearchDialog());
            } else section.remove();
        }
        const tree = document.getElementById(VERIFY_TREE_DIALOG_ID);
        if (tree) this.renderVerifyTreeDialog();
        if (overview && document.getElementById('research-overview')) this.renderResearchOverview();
    },

    /**
     * "Details" of the toast: the overview's "What the research knows" while
     * following the research; else a small dialog with the tree's "Verifying".
     */
    openVerifyDetails(): void {
        const s = liveSession();
        if (s && !s.ended) {
            this.unfoldOverviewSection('knows');
            this.openResearchOverview();
            const head = document.querySelector<HTMLElement>('#research-overview [data-verify-section="tree"]');
            head?.scrollIntoView({ block: 'nearest' });
            return;
        }
        this.showVerifyTreeDialog();
    },

    /** The tree's "What the research knows" with its "Verifying" section (no following). */
    showVerifyTreeDialog(): void {
        document.getElementById(VERIFY_TREE_DIALOG_ID)?.remove();
        const active = document.activeElement;
        const opener = active instanceof HTMLElement ? active : null;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active vfy-overlay';
        overlay.id = VERIFY_TREE_DIALOG_ID;
        overlay.innerHTML = '<div class="modal modal--sm vfy-modal vfy-tree" role="dialog" data-dialog-kind="info" aria-modal="true"'
            + ' aria-labelledby="vfy-tree-title" data-skeleton="done"></div>';
        const close = (): void => removeDialog(VERIFY_TREE_DIALOG_ID, opener, this);
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
        overlay.addEventListener('click', (e) => {
            if ((e.target as HTMLElement).closest('[data-vfy="close"]')) close();
        });
        overlay.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            close();
        });
        document.body.appendChild(overlay);
        this.pushDialog(VERIFY_TREE_DIALOG_ID);
        this.renderVerifyTreeDialog();
        overlay.querySelector<HTMLElement>('[data-dismiss]')?.focus({ preventScroll: true });
    },

    renderVerifyTreeDialog(): void {
        const modal = document.querySelector<HTMLElement>(`#${VERIFY_TREE_DIALOG_ID} .vfy-modal`);
        if (!modal) return;
        const treeId = DataManager.getCurrentTreeId();
        const name = treeId ? TreeManager.getTreeMetadata(treeId)?.name ?? '' : '';
        const restoreFocus = keepFocus(modal);
        modal.innerHTML = `
            <div class="modal-header vfy-header">
                <div class="vfy-heading"><h2 id="vfy-tree-title">${esc(strings.research.knows)}</h2>${name ? `<div class="vfy-sub">${esc(name)}</div>` : ''}</div>
                <button type="button" class="close-btn" data-vfy="close" aria-label="${esc(strings.buttons.close)}">&times;</button>
            </div>
            <div class="vfy-body"></div>
            <div class="buttons vfy-foot"><button type="button" class="secondary" data-dismiss data-vfy="close">${esc(strings.buttons.close)}</button></div>`;
        const close = (): void => removeDialog(VERIFY_TREE_DIALOG_ID, null, this);
        const block = this.treeVerifyBlock(close, close);
        const body = modal.querySelector<HTMLElement>('.vfy-body')!;
        if (block) body.appendChild(block);
        else body.innerHTML = `<p class="vfy-loading">${esc(strings.verify.nothing)}</p>`;
        restoreFocus();
    },

    // ==================== The bulk dialog (10l) ====================

    /** The bulk verification is offered now (the research's `verify.bulk`, its bridge answering, the tree editable). */
    verifyBulkAvailable(): boolean {
        const now = this.verifyBridgeNow();
        return !!now && researchVerifies(now.research, VERIFY_BULK_FEATURE) && !DataManager.isViewMode();
    },

    /** The scopes for the focused person: the research's direction they are in, their lineage, the whole tree. */
    verifyBulkScopes(rid: string): BulkScopeOption[] {
        const data = DataManager.getData();
        const focus = (TreeRenderer.getFocusPersonId() ?? this.currentId) as PersonId | null;
        const person = focus ? data.persons[focus] : undefined;
        let line: { id: string; name: string } | null = null;
        if (person) {
            const inLine = this.personInLine(person.id);
            const refn = personResearchRef(person);
            const status = this.researchStatusOf(rid);
            const direction = inLine[0] ?? (refn ? status?.researches?.find(d => d.focus === refn && d.state !== 'done') : undefined);
            if (direction) line = { id: direction.id, name: direction.name };
        }
        let lineage: { founderRef: string | null; surname: string } | null = null;
        if (person) {
            const { index } = rodIndex();
            const rodId = index.rodByPerson.get(person.id);
            const rod = rodId ? index.rods.get(rodId) : undefined;
            const founder = rod ? data.persons[rod.founderId] : undefined;
            if (rod && founder) lineage = { founderRef: personResearchRef(founder), surname: rod.name };
        }
        return bulkScopeOptions({ line, lineage });
    },

    /** "Verify facts in the tree…": the scope, the order and a first try, with the research's estimate. */
    showVerifyBulkDialog(): void {
        const now = this.verifyBridgeNow();
        if (!now || !researchVerifies(now.research, VERIFY_BULK_FEATURE)) {
            this.showToast(strings.verify.failed, 5000);
            return;
        }
        this.hideContextMenu();
        if (this.isResearchMenuOpen?.()) this.closeResearchMenu?.();
        const active = document.activeElement;
        bulk = {
            rid: now.rid, scopes: this.verifyBulkScopes(now.rid).map(s => ({ ...s, count: null })), scope: 0,
            order: 'ancestors', tryFirst: true, estimate: null, ask: 0, queue: Promise.resolve(), busy: false, error: null,
            opener: active instanceof HTMLElement ? active : null,
        };
        document.getElementById(VERIFY_BULK_DIALOG_ID)?.remove();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active vfy-overlay';
        overlay.id = VERIFY_BULK_DIALOG_ID;
        overlay.innerHTML = '<div class="modal modal--md vfy-modal vfy-bulk" role="dialog" data-dialog-kind="form" aria-modal="true"'
            + ' aria-labelledby="vfy-bulk-title" data-skeleton="done"></div>';
        overlay.addEventListener('click', (e) => {
            const act = (e.target as HTMLElement).closest<HTMLElement>('[data-vfy]')?.dataset.vfy;
            if (act === 'close') this.closeVerifyBulkDialog();
            else if (act === 'start') void this.verifyBulkStart();
        });
        overlay.addEventListener('change', (e) => this.verifyBulkChange(e));
        overlay.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            this.closeVerifyBulkDialog();
        });
        document.body.appendChild(overlay);
        this.pushDialog(VERIFY_BULK_DIALOG_ID);
        this.renderVerifyBulk();
        overlay.querySelector<HTMLElement>('input[name="vfy-scope"]:checked')?.focus({ preventScroll: true });
        // One request at a time: the estimate of the chosen scope first, then each scope's count.
        void this.verifyBulkEstimate();
        void this.verifyBulkCounts();
    },

    closeVerifyBulkDialog(): void {
        const opener = bulk?.opener ?? null;
        bulk = null;
        removeDialog(VERIFY_BULK_DIALOG_ID, opener, this);
    },

    /** Each scope's count of facts (dry runs, no try), one scope after another. */
    async verifyBulkCounts(): Promise<void> {
        const st = bulk;
        const base = st ? bridgeBase(st.rid) : null;
        if (!st || !base) return;
        const features = this.researchStatusOf(st.rid)?.features ?? null;
        await bulkQueued(st, async () => {
            for (const s of st.scopes) {
                // Closed, or started: the counts no longer matter.
                if (bulk !== st || st.busy) return;
                const r = await postVerifyBulk(base, { scope: s.scope, ...(s.of ? { of: s.of } : {}), dry: true }, { features });
                if (bulk !== st) return;
                s.count = r.ok ? r.facts : null;
                const count = document.querySelector<HTMLElement>(`#${VERIFY_BULK_DIALOG_ID} [data-scope-count="${s.scope}"]`);
                if (count) count.textContent = s.count !== null ? strings.verify.scopeCount(s.count) : '';
            }
        });
    },

    /** The estimate of the chosen scope, order and try (a dry run). */
    async verifyBulkEstimate(): Promise<void> {
        const st = bulk;
        const base = st ? bridgeBase(st.rid) : null;
        if (!st || !base) return;
        const ask = ++st.ask;
        st.estimate = null;
        st.error = null;
        this.renderVerifyBulkEstimate();
        await bulkQueued(st, async () => {
            // A newer choice asks its own estimate: this one is not sent at all.
            if (bulk !== st || st.ask !== ask || st.busy) return;
            const s = st.scopes[st.scope];
            const r = await postVerifyBulk(base, {
                scope: s.scope, ...(s.of ? { of: s.of } : {}), order: st.order, ...(st.tryFirst ? { try: VERIFY_TRY_PEOPLE } : {}), dry: true,
            }, { features: this.researchStatusOf(st.rid)?.features ?? null });
            if (bulk !== st || st.ask !== ask) return;
            if (r.ok) st.estimate = r;
            else st.error = verifyRefusalText(r.code);
            this.renderVerifyBulkEstimate();
        });
    },

    renderVerifyBulk(): void {
        const st = bulk;
        const modal = document.querySelector<HTMLElement>(`#${VERIFY_BULK_DIALOG_ID} .vfy-modal`);
        if (!st || !modal) return;
        const v = strings.verify;
        const scopes = st.scopes.map((s, i) => `
            <label class="vfy-opt">
                <input type="radio" name="vfy-scope" value="${i}"${i === st.scope ? ' checked' : ''}>
                <span class="vfy-opt-main"><span class="vfy-opt-title">${esc(scopeLabel(s))}</span></span>
                <span class="vfy-opt-count" data-scope-count="${s.scope}">${s.count !== null ? esc(v.scopeCount(s.count)) : ''}</span>
            </label>`).join('');
        const orders = ORDERS.map(o => `
            <label class="vfy-opt">
                <input type="radio" name="vfy-order" value="${o}"${o === st.order ? ' checked' : ''}>
                <span class="vfy-opt-main"><span class="vfy-opt-title">${esc(orderLabel(o))}</span></span>
            </label>`).join('');
        // The try's tasks go to the head of the queue only where the research says so (spec 065 K7.3).
        const tryHead = !!this.researchStatusOf(st.rid)?.features?.includes(VERIFY_TRY_FIRST_FEATURE);
        const restoreFocus = keepFocus(modal);
        modal.innerHTML = `
            <div class="modal-header vfy-header">
                <div class="vfy-heading"><h2 id="vfy-bulk-title">${esc(v.bulkTitle)}</h2><div class="vfy-sub">${esc(v.bulkSub)}</div></div>
                <button type="button" class="close-btn" data-vfy="close" aria-label="${esc(strings.buttons.close)}">&times;</button>
            </div>
            <div class="vfy-body">
                <fieldset class="vfy-group"><legend class="vfy-group-head">${esc(v.scope)}</legend>${scopes}</fieldset>
                <fieldset class="vfy-group"><legend class="vfy-group-head">${esc(v.order)}</legend>${orders}</fieldset>
                <label class="vfy-opt vfy-try">
                    <input type="checkbox" name="vfy-try"${st.tryFirst ? ' checked' : ''}>
                    <span class="vfy-opt-main"><span class="vfy-opt-title">${esc(v.tryFirst(VERIFY_TRY_PEOPLE))}</span>
                    <span class="vfy-opt-sub">${esc(tryHead ? v.tryFirstSubHead(VERIFY_TRY_PEOPLE) : v.tryFirstSub(VERIFY_TRY_PEOPLE))}</span></span>
                </label>
                <div class="vfy-est" aria-live="polite"></div>
            </div>
            <div class="buttons vfy-foot">
                <button type="button" class="secondary" data-dismiss data-vfy="close">${esc(strings.buttons.cancel)}</button>
                <button type="button" class="primary" data-vfy="start" disabled></button>
            </div>`;
        this.renderVerifyBulkEstimate();
        restoreFocus();
    },

    /** The estimate and the start button of the bulk dialog. */
    renderVerifyBulkEstimate(): void {
        const st = bulk;
        const modal = document.querySelector<HTMLElement>(`#${VERIFY_BULK_DIALOG_ID} .vfy-modal`);
        if (!st || !modal) return;
        const v = strings.verify;
        const est = modal.querySelector<HTMLElement>('.vfy-est');
        const start = modal.querySelector<HTMLButtonElement>('[data-vfy="start"]');
        const e = st.estimate;
        if (est) {
            if (st.error) est.innerHTML = `<p class="vfy-error" role="alert">${esc(st.error)}</p>`;
            else if (!e) est.innerHTML = `<p class="vfy-loading">${esc(v.loading)}</p>`;
            else {
                const head = [v.bulkEstimate(e.facts, e.people), e.estimate.sessions > 0 || e.estimate.usd !== undefined ? v.sessions(e.estimate.sessions, usdText(e.estimate.usd)) : '']
                    .filter(Boolean).join(' · ');
                est.innerHTML = `<p class="vfy-est-head">${esc(head)}</p>`
                    + (e.left > 0 ? `<p class="vfy-est-left">${esc(v.bulkLeft(e.left))}</p>` : '')
                    + `<p class="vfy-est-note">${esc(v.bulkNote(`${strings.live.knowsTitle} › ${v.section}`))}</p>`;
            }
        }
        if (start) {
            const scopeCount = st.scopes[st.scope]?.count;
            const n = e ? e.facts : scopeCount ?? 0;
            start.innerHTML = researchBridgeActionLabel(st.tryFirst ? v.tryN(VERIFY_TRY_PEOPLE) : v.startN(n), 'verify-bulk');
            start.disabled = !e || e.facts === 0 || st.busy;
            if (st.busy) start.setAttribute('aria-busy', 'true');
            else start.removeAttribute('aria-busy');
        }
    },

    verifyBulkChange(e: Event): void {
        const st = bulk;
        const input = e.target as HTMLInputElement;
        if (!st || !(input instanceof HTMLInputElement)) return;
        if (input.name === 'vfy-scope') st.scope = Number(input.value) || 0;
        else if (input.name === 'vfy-order' && (ORDERS as readonly string[]).includes(input.value)) st.order = input.value as VerifyBulkOrder;
        else if (input.name === 'vfy-try') st.tryFirst = input.checked;
        else return;
        void this.verifyBulkEstimate();
    },

    async verifyBulkStart(): Promise<void> {
        const st = bulk;
        if (!st || st.busy || !st.estimate) return;
        st.busy = true;
        this.renderVerifyBulkEstimate();
        const s = st.scopes[st.scope];
        // After the dialog's dry run under way (the counts still to come are not asked any more).
        const answer: { r: VerifyBulkResult | null } = { r: null };
        await bulkQueued(st, async () => {
            answer.r = await this.postResearchBridgeWrite((base, features) => postVerifyBulk(base, {
                scope: s.scope, ...(s.of ? { of: s.of } : {}), order: st.order, ...(st.tryFirst ? { try: VERIFY_TRY_PEOPLE } : {}),
            }, { features }));
        });
        const r = answer.r;
        if (bulk !== st) return;
        st.busy = false;
        if (!r || !r.ok) {
            st.error = r ? verifyRefusalText(r.code) : strings.verify.failed;
            this.renderVerifyBulkEstimate();
            return;
        }
        this.closeVerifyBulkDialog();
        this.showVerifyBulkStarted(st.rid, r);
        this.afterVerifyStarted();
    },

    /**
     * The toast after a start (spec 065 K7.2): a try at the head of the queue while the research is idle
     * offers "Process now" (the `work` link on exactly its tasks, as "Work on the queue" opens it); while it
     * works its tasks are next; without `verify.tryFirst` today's "N facts queued".
     */
    showVerifyBulkStarted(rid: string, r: VerifyBulkDone): void {
        const v = strings.verify;
        const kind = verifyBulkStartedKind(r, this.researchStatusOf(rid)?.features ?? null);
        if (kind === 'plain') { this.showToast(v.bulkStarted(r.facts), BULK_STARTED_MS); return; }
        if (kind === 'next') { this.showToast(v.bulkStartedNext(r.facts), BULK_STARTED_MS); return; }
        const url = kind === 'process' && !this.activeResearchNoAgent() && activeResearchId() === rid.toLowerCase()
            ? this.activeResearchLink('work', { workDo: 'tasks', workTasks: r.tasks }) : null;
        if (!url) { this.showToast(v.bulkStartedHead(r.facts), BULK_STARTED_MS); return; }
        // Its mark from the one map (RESEARCH_LINK_MARKS, `work`: the AI badge and the terminal mark). With the
        // research's offer of agents (`run.choose`, spec 181 §3, D1) the dialog of the start narrowed to its tasks.
        this.showToast(v.bulkStartedIdle(r.facts), BULK_PROCESS_MS, {
            closable: true, kind: 'verify-process',
            action: { label: v.processNow, run: () => this.showProcessNowDialog(rid, r.tasks, url), ...researchLinkFlags(url) },
        });
    },

    /**
     * "Process now" (spec 181 §3, D1): with the research's offer (`run.choose`) the dialog of a run's start on
     * exactly these tasks – what the run works with, changed for this run only; without it today's one click
     * (`url`, the link on the tasks).
     */
    showProcessNowDialog(rid: string, tasks: readonly string[], url: string): void {
        const at = this.queueWorkMenuState();
        const state = at && activeResearchId() === rid.toLowerCase() ? at.state : this.researchStatusOf(rid);
        if (!state || !runChoicesOf(state) || tasks.length === 0) {
            this.beginRunWork(url);
            return;
        }
        this.showWorkDialog(state, null, { tasks, researchId: rid });
    },

    // ==================== The toast after a run (10m) ====================

    /**
     * A status of the open tree's research: the toast once per run of
     * re-verification it reports (`verify.fix.at`, kept per tree), while
     * facts wait. The open places of the verification follow.
     */
    noteVerifyStatus(rid: string, status: LiveStatus): void {
        if (rid.toLowerCase() !== activeResearchId()) return;
        // The overview is drawn again only when the verification says something else (a large tree's takes long).
        const said = JSON.stringify([rid.toLowerCase(), DataManager.getCurrentTreeId(), status.verify ?? null, status.features ?? null]);
        if (document.querySelector('[data-verify-section]')) this.refreshVerifySections(said !== verifySaid);
        verifySaid = said;
        const v = status.verify;
        const treeId = DataManager.getCurrentTreeId();
        if (!v || !treeId) return;
        let shown: string | null = null;
        try { shown = localStorage.getItem(TOAST_KEY(treeId)); } catch { /* no storage: shown once per page */ }
        if (shown === null) shown = shownThisPage.get(treeId) ?? null;
        const waiting = v.waiting;
        if (!queuedToastDue(v.fix, waiting, shown)) return;
        const at = v.fix!.at;
        shownThisPage.set(treeId, at);
        try { localStorage.setItem(TOAST_KEY(treeId), at); } catch { /* kept for this page only */ }
        this.showToast(strings.verify.queuedToast(v.fix!.facts || waiting), QUEUED_TOAST_MS, {
            closable: true, kind: 'verify-queued',
            action: { label: strings.verify.details, run: () => this.openVerifyDetails() },
        });
    },
});

/** The run each tree's toast was shown for, when the browser keeps no storage. */
const shownThisPage = new Map<string, string>();
