/**
 * What the card of a research hypothesis in "What the research knows" shows
 * (spec 074, DEV §1, §2, §5, §6): for each version its "Choose", its tag
 * ("chosen", "holds now") and its note on the tree; under the box "No
 * version holds", "Leave open", "Change", "Reopen" or why it cannot be
 * reopened; the way into the research, as the main action or below a line;
 * the wait for the research's confirmation (DEV §4). Pure: the offer
 * (hypothesisPickable), the change mode and the wait come in from the UI.
 */

import type { ResearchHypothesis, ResearchHypothesisVariant } from './types.js';
import { HYPOTHESIS_BIG_JOIN, HypothesisPick, hypothesisCannotReopen, hypothesisChoiceKeepsTree, hypothesisChoiceStays } from './research-hypothesis-pick.js';
import type { PendingHypothesis } from './research-hypothesis-wait.js';
import { isOpenHypothesis } from './view-links.js';
import type { DecideDone, DecidedHow, DecideMode } from './research-decide.js';
import { type ConflictLineText, type ConflictPairStep, conflictPairView } from './research-conflict-card.js';

/** A button of the card: drawn and working, drawn and switched off (a wait), or not drawn. */
export type HypothesisCardButton = 'on' | 'off' | null;

/** One version's row. */
export interface HypothesisVariantPlan {
    id: string;
    /** "Choose" (a link into the research's terminal). */
    pick: HypothesisCardButton;
    /** The decided version's tag: "chosen", or "holds now" while it is being changed. */
    tag: 'chosen' | 'holds' | null;
    /** Its title in the quieter colour: a version not chosen, or every one of an abandoned hypothesis. */
    dim: boolean;
    /**
     * The sentence under a version that can be chosen and changes nothing drawn: it links nobody
     * (`noLink`), the tree records it already (`inTree`), or choosing it leaves the old link (`stays`).
     */
    note: 'noLink' | 'inTree' | 'stays' | null;
    /** The agent proposes this version (its strip under the claim). */
    proposal: boolean;
    /** The wait for the research is at this version (Choose asked). */
    waiting: boolean;
    /** Decided here (`direct`): the row is a choice — working, switched off (busy, the version holding now), or none. */
    choose: HypothesisCardButton;
}

// ==================== DECIDED HERE (spec 174 U4 §5) ====================

/**
 * A choice of a card decided here: a version's letter, the agent's proposal (`proposed`), no version holds
 * (`abandon`), or leave it open (`keep-open`).
 */
export type HypothesisChoice = string;
export const HYPOTHESIS_ACCEPT = 'proposed';
export const HYPOTHESIS_NONE = 'abandon';
export const HYPOTHESIS_LEAVE = 'keep-open';

/** Why a decision did not go through, as the card says it (`stays`: the old link would stay — confirm first). */
export type HypothesisCardError = 'busy' | 'locked' | 'network' | 'refused' | 'stays';

/**
 * A card decided here, in this page only (none: as the data say):
 * - `draft`: the choice (none yet) and the reason typed, kept across the card's redraws until Send;
 * - `busy`: asked, the answer not here yet (the choices and the reason off, the card stays);
 * - `error`: not through — the choice and the reason kept (busy, locked, no answer: "Try again"; refused: the
 *   research's words; `stays`: "Decide anyway" confirms the old link staying);
 * - `elsewhere`: decided meanwhile elsewhere (409 hypothesis.decided) — how, and the reason not sent;
 * - `done`: decided here — the research's answer (what it wrote on the tree and what not), `loaded` once its
 *   version is in the tree.
 */
export type HypothesisCardState =
    | { kind: 'draft'; choice: HypothesisChoice | null; note: string }
    | { kind: 'busy'; choice: HypothesisChoice; note: string }
    | { kind: 'error'; choice: HypothesisChoice; note: string; error: HypothesisCardError; reason?: string }
    | { kind: 'elsewhere'; note: string; decided?: DecidedHow }
    | { kind: 'done'; choice: HypothesisChoice; reply: DecideDone };

/** The choice and the reason a card in this state shows. */
export function hypothesisDraftOf(state: HypothesisCardState | null | undefined): { choice: HypothesisChoice | null; note: string } {
    if (state?.kind === 'draft' || state?.kind === 'busy' || state?.kind === 'error') return { choice: state.choice, note: state.note };
    return { choice: null, note: '' };
}

/** The foot of a card decided here: the choices, the reason, what follows, and Send. */
export interface HypothesisDirectPlan {
    /** The choices are drawn (an open one, or a decided or abandoned one being changed). */
    choosing: boolean;
    /** Every choice switched off (asked, the answer not here yet). */
    off: boolean;
    /** "Accept the agent's proposal: {v} – {title}" first: the version proposed ('' = no version holds); null: none open. */
    accept: string | null;
    /** "No version holds" and "Leave open" after the versions. */
    none: boolean;
    leave: boolean;
    /** The choice made (null: none yet). */
    picked: HypothesisChoice | null;
    /** The reason (null: Leave open writes nothing — its sentence instead). */
    reason: { disabled: boolean } | null;
    /** "Nothing is written; …" under Leave open. */
    leaveLine: boolean;
    /** The large link's people of the version chosen (its sentence above Send); 0: none. */
    big: number;
    /** The old link stays when this version is chosen (_STAYS, or the research said so): a warning, Send "Decide anyway". */
    staysWarn: boolean;
    /** Send (off until a choice is made; busy while asked): Send, "Pair and send", "Try again", "Decide anyway". */
    send: { disabled: boolean; busy: boolean; label: 'send' | 'pair' | 'retry' | 'anyway' } | null;
    /** The sentence by Send (a plain line, no box). */
    line: { tone: 'info' | 'warn' | 'error'; text: ConflictLineText } | null;
    /** Pairing (mode `pair`): its step — `code` shows the code's field. */
    pair: ConflictPairStep | null;
    /** Decided here: what it wrote on the tree and what not, under the box. */
    result: boolean;
    /** Decided meanwhile elsewhere: its sentence and the reason not sent ("Copy the reason"). */
    elsewhere: boolean;
}

/** The whole card. */
export interface HypothesisCardPlan {
    pick: HypothesisPick;
    /**
     * The research's new marks are drawn (the sources for and against, the agent's proposal, the
     * decision before, "left open"): every card that knows deciding in the app but today's and
     * merging (their rows stay as they are).
     */
    extras: boolean;
    variants: HypothesisVariantPlan[];
    /** The agent proposes that no version holds (its strip under the box). */
    proposalNone: boolean;
    /** "Holds since {day}: {B} · {reason}" above the box in place of the reason (changing a decided one). */
    holdsSince: boolean;
    /** "No version holds" / "Leave open" / "Cancel the change" under the box. */
    foot: { none: HypothesisCardButton; leave: HypothesisCardButton; cancelChange: boolean } | null;
    /** "Change" and "Reopen" under the box of a decided or abandoned one, with what reopening does, or why it cannot be. */
    decided: { change: boolean; reopen: boolean; cannot: boolean; off: boolean } | null;
    /** The wait under the box (No version holds, Leave open, Reopen asked). */
    footWait: boolean;
    /** The sentence that the research's terminal asks for the reason of a change. */
    changeHint: boolean;
    /** The way into the research ("Decide / Change in the research"): the card's main action, or quiet below a line. */
    link: 'main' | 'faint' | null;
    /** The info line: away from the research's computer, or merging people is decided in the research. */
    info: 'remote' | 'merge' | null;
    /** Decided here (`direct`, spec 174 U4 §5): the choices' foot; null for any other card. */
    direct: HypothesisDirectPlan | null;
}

/** What a card decided here takes besides the hypothesis (hypothesisCardPlan's `opts`). */
export interface HypothesisDirectInput {
    /** `here`: paired; `pair`: Send pairs first. */
    mode: DecideMode;
    state?: HypothesisCardState | null;
    pair?: ConflictPairStep | null;
}

/**
 * A version that changes nothing drawn when it is chosen: it links nobody, or
 * the tree records it already. One that links nobody says so only when its
 * choice keeps the tree (a change away from a linked choice takes that link
 * out): the same sentence as the wait's.
 */
function variantNote(h: ResearchHypothesis, v: ResearchHypothesisVariant): 'noLink' | 'inTree' | null {
    if (v.links.length > 0 || (v.people ?? 0) > 0) return null;
    if (v.inTree?.length) return 'inTree';
    return hypothesisChoiceKeepsTree(h, v.id) ? 'noLink' : null;
}

/**
 * What the card of a hypothesis shows (DEV §1–§6). `changing`: "Change"
 * was clicked (a mode of this page; a decided or abandoned hypothesis only);
 * `pending`: what was asked of the research and waits for its confirmation
 * (only a `pick` card waits; any other ignores it). `linkable`: the
 * hypothesis link is there for "Decide in the research" (today's way).
 * `held`: the research decided it already and its version is not loaded yet
 * ("Later" in the Load dialog): every choice is switched off as during a wait,
 * and the way into the research is not offered, until the version loads.
 * `direct`: a card decided here (spec 174 U4 §5) — its state in this page and
 * the pairing's step.
 */
export function hypothesisCardPlan(
    h: ResearchHypothesis, pick: HypothesisPick,
    opts: { changing?: boolean; pending?: PendingHypothesis | null; linkable?: boolean; held?: boolean; direct?: HypothesisDirectInput } = {},
): HypothesisCardPlan {
    if (pick === 'direct') return hypothesisDirectCardPlan(h, opts);
    const variants = h.variants ?? [];
    const open = isOpenHypothesis(h);
    const decided = h.status === 'decided';
    const extras = pick === 'pick' || pick === 'remote' || pick === 'readonly';
    const choosing = pick === 'pick';
    const pending = choosing ? opts.pending ?? null : null;
    // A wait, or a decision of the research not loaded yet: the choices are drawn switched off.
    const busy = !!pending || (choosing && !!opts.held);
    // Changing a decided or abandoned one: by "Change", or a version or "No version holds" asked from it.
    const changeWait = !open && !!pending && pending.do !== 'reopen';
    const changing = choosing && !open && (!!opts.changing || changeWait);
    const reopenWait = !open && pending?.do === 'reopen';
    const proposal = extras && open && !h.leftOpen ? h.proposal : undefined;
    const plan: HypothesisCardPlan = {
        pick, extras,
        variants: variants.map(v => {
            const chosen = decided && h.chosen === v.id;
            let pickBtn: HypothesisCardButton = null;
            if (choosing && open) pickBtn = busy ? 'off' : 'on';
            else if (changing) pickBtn = busy || chosen ? 'off' : 'on';
            const note = pickBtn !== 'on' ? null
                : changing && hypothesisChoiceStays(h, v.id) ? 'stays'
                : variantNote(h, v);
            return {
                id: v.id,
                pick: pickBtn,
                tag: chosen ? (changing ? 'holds' : 'chosen') : null,
                dim: extras && !open && !chosen,
                note,
                proposal: !!proposal && proposal.variant === v.id,
                waiting: !!pending && pending.do === 'decide' && pending.variant === v.id,
                choose: null,
            };
        }),
        proposalNone: !!proposal && proposal.variant === null,
        holdsSince: changing && decided && !!h.chosen,
        foot: null,
        decided: null,
        footWait: !!pending && (pending.do === 'abandon' || pending.do === 'keep-open' || pending.do === 'reopen'),
        changeHint: changing && !busy,
        link: null,
        info: pick === 'remote' ? 'remote' : pick === 'merge' ? 'merge' : null,
        direct: null,
    };
    if (choosing && open) {
        plan.foot = { none: busy ? 'off' : 'on', leave: h.leftOpen ? null : busy ? 'off' : 'on', cancelChange: false };
    } else if (changing) {
        plan.foot = { none: decided ? (busy ? 'off' : 'on') : null, leave: null, cancelChange: !busy };
    } else if (choosing && !reopenWait) {
        const cannot = !!hypothesisCannotReopen(h);
        plan.decided = { change: true, reopen: !cannot, cannot, off: busy };
    }
    // The way into the research: today's main action where nothing is chosen here; quiet below a
    // line beside the choice; not while a wait or a change goes on.
    if (opts.linkable !== false && h.id) {
        if (pick === 'old' || pick === 'merge') plan.link = 'main';
        else if (choosing && !busy && !changing) plan.link = 'faint';
    }
    return plan;
}

/**
 * A card decided here (spec 174 U4 §5, §7): an open hypothesis offers "Accept the agent's proposal: {v} –
 * {title}" (where the agent proposed one), its versions, "No version holds" and "Leave open" as choices; then
 * the optional reason (none for Leave open: its sentence instead) and Send. A large link says so above Send; a
 * version whose choice leaves the old link in the tree warns and Send becomes "Decide anyway" (`confirm:
 * "stays"`). Not paired yet: Send pairs first (the conflict's steps). Decided or abandoned: "Change" draws the
 * choices again (the version holding now switched off), "Reopen" stays the terminal's. Asked: everything off.
 */
function hypothesisDirectCardPlan(
    h: ResearchHypothesis, opts: { changing?: boolean; held?: boolean; linkable?: boolean; direct?: HypothesisDirectInput },
): HypothesisCardPlan {
    const variants = h.variants ?? [];
    const open = isOpenHypothesis(h);
    const decided = h.status === 'decided';
    const state = opts.direct?.state ?? null;
    const done = state?.kind === 'done';
    const elsewhere = state?.kind === 'elsewhere';
    const busy = state?.kind === 'busy' || !!opts.held;
    // Changing a decided or abandoned one ("Change"), or a decision of it asked here.
    const changing = !open && !done && !elsewhere && (!!opts.changing || state?.kind === 'busy' || state?.kind === 'error');
    const choosing = (open || changing) && !done && !elsewhere;
    const { choice, note } = hypothesisDraftOf(state);
    const proposal = open && !h.leftOpen ? h.proposal : undefined;
    const picked = choosing ? choice : null;
    // The version the choice means (the proposal's own version for "Accept the proposal").
    const pickedVariant = picked === HYPOTHESIS_ACCEPT ? proposal?.variant ?? null
        : picked && picked !== HYPOTHESIS_NONE && picked !== HYPOTHESIS_LEAVE ? picked : null;
    const variant = pickedVariant ? variants.find(v => v.id === pickedVariant) : undefined;
    const plan: HypothesisCardPlan = {
        pick: 'direct', extras: true,
        variants: variants.map(v => {
            const chosen = decided && h.chosen === v.id;
            const choose: HypothesisCardButton = !choosing ? null : busy || (changing && chosen) ? 'off' : 'on';
            return {
                id: v.id,
                pick: null,
                tag: chosen ? (changing ? 'holds' : 'chosen') : null,
                dim: !open && !chosen,
                note: choose === 'on' && !changing ? variantNote(h, v) : null,
                proposal: !!proposal && proposal.variant === v.id,
                waiting: false,
                choose,
            };
        }),
        proposalNone: !!proposal && proposal.variant === null,
        holdsSince: changing && decided && !!h.chosen,
        foot: changing ? { none: null, leave: null, cancelChange: !busy } : null,
        decided: null,
        footWait: false,
        changeHint: false,
        link: null,
        info: null,
        direct: null,
    };
    if (!choosing) {
        // Decided or abandoned (here, elsewhere, or before): Change and Reopen (the terminal's) under the box.
        if (!open) {
            const cannot = !!hypothesisCannotReopen(h);
            plan.decided = { change: true, reopen: !cannot, cannot, off: busy };
        }
        plan.direct = {
            choosing: false, off: busy, accept: null, none: false, leave: false, picked: null, reason: null, leaveLine: false,
            big: 0, staysWarn: false, send: null, line: null, pair: null, result: done, elsewhere,
        };
        return plan;
    }
    const leave = open && !h.leftOpen;
    const staysWarn = (state?.kind === 'error' && state.error === 'stays')
        || (!!pickedVariant && changing && hypothesisChoiceStays(h, pickedVariant));
    const people = variant?.people ?? 0;
    const direct: HypothesisDirectPlan = {
        choosing: true,
        off: busy,
        accept: proposal ? proposal.variant ?? '' : null,
        none: !open ? decided : true,
        leave,
        picked,
        reason: picked === HYPOTHESIS_LEAVE ? null : { disabled: busy },
        leaveLine: picked === HYPOTHESIS_LEAVE,
        big: people > HYPOTHESIS_BIG_JOIN ? people : 0,
        staysWarn,
        send: { disabled: busy || picked === null, busy: state?.kind === 'busy', label: staysWarn ? 'anyway' : 'send' },
        line: null,
        pair: null,
        result: false,
        elsewhere: false,
    };
    if (state?.kind === 'error' && state.error !== 'stays') {
        direct.send = { disabled: false, busy: false, label: 'retry' };
        direct.line = { tone: 'error', text: state.error === 'network' ? 'errNet' : state.error === 'refused' ? 'refused' : 'decideBusy' };
    } else if (opts.direct?.mode === 'pair' && !busy) {
        const view = conflictPairView(opts.direct.pair ?? null, picked !== null);
        direct.line = view.line;
        direct.send = view.send && { ...view.send, label: view.send.label === 'send' ? (staysWarn ? 'anyway' : 'send') : view.send.label };
        direct.pair = view.pair;
        if (view.reason && direct.reason) direct.reason = view.reason;
    }
    plan.direct = direct;
    return plan;
}
