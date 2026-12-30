/**
 * The card of a conflict the app can decide by a side ("What the research
 * knows"): its states and what each shows, and whether the field's value here
 * moved since it was last sent (then sending comes before the decision).
 * Pure: no DOM, no storage. The card's own state lives in the page only
 * (src/ui/conflict-decide-ui.ts) — a decision is no change of the tree.
 */

import { Partnership, Person, PersonId, ResearchConflict, StromData } from './types.js';
import { ResearchConflictTake } from './research-link.js';
import { ChangedClaim, ConflictDecideMode } from './research-decide.js';
import { gedcomTagEventType, parseGedcomDate, gedcomDatePhrase } from './ged-parser.js';
import { formatGedcomDate } from './ged-exporter.js';
import { formatFlexDate } from './dates.js';
import { stable, ValueChange, ValueDiff, ValueField } from './research-changes.js';

/** What the card shows of a decided conflict, as it read when it was decided (the data may move on). */
export interface ConflictDecidedValues {
    /** The app's side, as shown. */
    user: string;
    /** The research's side, as shown. */
    research: string;
    /** The research's source title ('' = none). */
    source: string;
}

/**
 * Why a decision did not go through, as the card says it: busy, locked, no
 * answer (try again), or `noEdit` — the research cannot decide it by a side
 * (422 conflict.no-edit; asking again never helps, it is decided there).
 */
export type ConflictCardError = 'busy' | 'locked' | 'network' | 'noEdit' | 'refused';

/** Who decided meanwhile elsewhere (409 `decided`): the terminal, an app paired here, a device (its name), an agent. */
export interface ConflictDecidedBy {
    by: 'terminal' | 'app' | 'device' | 'agent' | '';
    /** The device's name (by: device; '' not said). */
    device?: string;
    /** When (ISO; '' not said). */
    at: string;
}

/**
 * A card pairing this page with the research (spec 174 U4 §7, D1), while the choice and the reason wait:
 * - `asking`: the pairing asked, the research not answered yet;
 * - `code`: the code shown in the research's window to be typed here — `left` the tries left after a wrong one,
 *   `checking` the code typed being checked, `typed` what is typed so far (kept across the card's redraws);
 * - `expired`: the code expired or was typed wrong too often (ask again);
 * - `noWindow`: the research's computer cannot show the window with the code (decided in the terminal);
 * - `failed`: not asked — another pairing waits for its code (`busy`), or no answer (`network`);
 * - `lost`: the research forgot this page's pairing (401 while deciding): pair again, nothing was sent.
 */
export type ConflictPairStep =
    | { step: 'asking' }
    | { step: 'code'; left?: number; checking?: boolean; typed?: string }
    | { step: 'expired' }
    | { step: 'noWindow' }
    | { step: 'failed'; why: 'busy' | 'network' }
    | { step: 'lost' };

/**
 * The card's state in this page (none: as the data say — open):
 * - `busy`: asked, the answer not here yet;
 * - `kept`: the research wrote the app's value (200, take user);
 * - `taken`: decided for the research's value (200, take research); `loaded`: its version was loaded since
 *   (the value it had here before), until then the decision alone;
 * - `takenPending`: decided for the research's value, its version not loaded ("Later") — while the tree
 *   still builds on `base` (the research's head then; a load since makes it the data's again);
 * - `elsewhere`: decided meanwhile in the research (409 conflict.decided) — its decision and side when said;
 * - `error`: not decided (busy, locked, no answer) — the side asked, to try again; or not decidable from
 *   the app at all (`noEdit`); or refused by the research (`refused`, its words in `reason`, why in `reasonCode`);
 * - `gone`: the research has no such conflict (404): the card goes;
 * - `draft`: not decided yet — the side chosen (none yet) and the reason typed, kept across the card's
 *   redraws until Send (spec 174 U4 §1). Busy, an error and decided elsewhere keep the reason sent (`note`).
 *
 * A conflict of the sources (spec 177) has the claim chosen (`claim`, its order in the research from 1, or `other`:
 * a conclusion in own words `own`), the reason typed (`note`, needed) and its own kinds: `claimsBusy`, `claimsError`,
 * `claimed` (written, the person's fact unchanged), `claimsElsewhere` (decided meanwhile in the research); `gone` as
 * any. A draft says which field is missing (`field`) and, after 409 conflict.changed, the claims the research has now
 * (`changed`; true: none said).
 */
export type ConflictCardState =
    | { kind: 'busy'; take: ResearchConflictTake; note?: string }
    | { kind: 'kept'; at: number; values: ConflictDecidedValues }
    | { kind: 'taken'; at: number; values: ConflictDecidedValues; loaded?: { from: string } }
    | { kind: 'takenPending'; values: ConflictDecidedValues; base?: string }
    | { kind: 'elsewhere'; resolution: string; take?: ResearchConflictTake; values: ConflictDecidedValues; loaded?: { from: string }; note?: string; decided?: ConflictDecidedBy }
    | { kind: 'error'; take: ResearchConflictTake; error: ConflictCardError; note?: string; reason?: string; reasonCode?: string }
    | { kind: 'gone' }
    | { kind: 'draft'; take?: ResearchConflictTake; claim?: ClaimPick; own?: string; field?: ClaimsField; changed?: ChangedClaim[] | true; note: string }
    | { kind: 'claimsBusy'; claim: ClaimPick; own?: string; note: string; changed?: ChangedClaim[] }
    | { kind: 'claimsError'; claim: ClaimPick; own?: string; note: string; error: 'busy' | 'locked' | 'network' | 'refused'; reason?: string; changed?: ChangedClaim[] }
    | { kind: 'claimed'; at: number; resolution: string; claim?: number; own?: string; note: string; device?: string }
    | { kind: 'claimsElsewhere'; resolution: string; note?: string; decided?: ConflictDecidedBy };

/** A claim chosen on a card of a conflict of the sources: its order in the research (from 1), or a conclusion in own words. */
export type ClaimPick = number | 'other';
/** The field a Send of a conflict of the sources found empty: the reason, or the own conclusion. */
export type ClaimsField = 'reason' | 'own';

/**
 * What is chosen and typed on an open card: the side (none yet) and the reason; a conflict of the sources the claim
 * (none yet), the own conclusion, the empty field Send found and the claims the research has now (409 changed).
 */
export interface ConflictDraft {
    take: ResearchConflictTake | null;
    note: string;
    claim?: ClaimPick | null;
    own?: string;
    field?: ClaimsField;
    changed?: ChangedClaim[] | true;
}

/** The choice and the reason a card in this state shows (a draft, or what was asked when busy or not through). */
export function conflictDraftOf(state: ConflictCardState | null | undefined): ConflictDraft {
    if (state?.kind === 'draft') {
        return { take: state.take ?? null, note: state.note, ...(state.claim ? { claim: state.claim } : {}), ...(state.own ? { own: state.own } : {}),
            ...(state.field ? { field: state.field } : {}), ...(state.changed ? { changed: state.changed } : {}) };
    }
    if (state?.kind === 'busy' || state?.kind === 'error') return { take: state.take, note: state.note ?? '' };
    if (state?.kind === 'claimsBusy' || state?.kind === 'claimsError') {
        return { take: null, note: state.note, claim: state.claim, own: state.own ?? '', ...(state.changed ? { changed: state.changed } : {}) };
    }
    return { take: null, note: '' };
}

/** The row of the card's states (DEV §3) a card shows. */
export type ConflictCardRow =
    | 'open' | 'busy' | 'kept' | 'taken' | 'takenPending' | 'sendFirst' | 'elsewhere' | 'link' | 'none' | 'error' | 'noEdit' | 'gone'
    | 'pair' | 'refused' | 'down' | 'away' | 'claimed' | 'changed';

export type ConflictNoticeText = 'sendFirst' | 'remote' | 'alreadyDecided' | 'takenPending' | 'errBusy' | 'errLocked' | 'errNet' | 'noEdit'
    | 'decideDown' | 'decideAway';

/** The sentence in the foot of a card of two steps, by Send (spec 174 U4 §7): the pairing's step, why it did not go through. */
export type ConflictLineText = 'pairNote' | 'pairAsking' | 'pairCode' | 'pairWrong' | 'pairExpired' | 'pairNoWindow' | 'pairBusy'
    | 'pairFailed' | 'pairLost' | 'decideBusy' | 'errNet' | 'refused';

export interface ConflictCardView {
    row: ConflictCardRow;
    /** The tag in the head: open / deciding / decided. */
    tag: 'open' | 'busy' | 'done';
    /** The sides (with or without choices), the decided block, the notice alone, or nothing (gone). */
    body: 'sides' | 'decided' | 'notice' | 'none';
    /** `decide`: "Decide in the research (research)" (a link into it, without a side). */
    notice: { tone: 'warn' | 'info' | 'error'; text: ConflictNoticeText; action: 'send' | 'retry' | 'load' | 'decide' | null } | null;
    /**
     * The choices: buttons deciding through the bridge, links into the research (the research mark), none, or
     * `pick` — two steps (spec 174 U4 §1): a choice (a radio) with the reason, then Send.
     */
    choices: 'pick' | 'buttons' | 'links' | 'none';
    /** Two steps: the side chosen (null: none yet) — the move it makes is previewed under the sides. */
    picked: ResearchConflictTake | null;
    /**
     * Two steps: Send (off until a side is chosen; busy while asked); null: no Send. `label`: Send, "Pair and send"
     * (not paired here yet: pairs, then sends), "Try again" (the same choice and reason once more).
     */
    send: { disabled: boolean; busy: boolean; label: 'send' | 'pair' | 'retry' } | null;
    /** Two steps: the sentence by Send (a plain line of text, no box). */
    line: { tone: 'info' | 'warn' | 'error'; text: ConflictLineText } | null;
    /** Pairing (mode `pair`): its step — `code` shows the code's field. */
    pair: ConflictPairStep | null;
    /** Two steps: the reason field (off while busy). */
    reason: { disabled: boolean } | null;
    /** Both choices off (sending comes first); a busy card has the asked one busy, the other off. */
    disabled: boolean;
    /** The side being decided. */
    busyTake: ResearchConflictTake | null;
    /** The sentence under each choice saying what follows. */
    notes: boolean;
    /** "Opens the research; it only asks to confirm." under the sides. */
    linkNote: boolean;
    /** The links into the research under the line ("Decide in the research (research)"). */
    researchLinks: boolean;
    /** "Leave it to the agent" under the line (with them, or alone when the notice has the other). */
    agent: boolean;
    /** The app's side shows its value now, "edited …, not sent" and what the research has. */
    unsent: boolean;
}

export interface ConflictCardInput {
    mode: ConflictDecideMode;
    state?: ConflictCardState | null;
    /** The chosen side and the reason typed (conflictDraftOf; the state's own when not given). */
    draft?: ConflictDraft | null;
    /** The field's value here differs from what was last sent (conflictSentChanged). */
    sendFirst: boolean;
    /** The research's links can be opened from here (`conflict` announced, a person of the research). */
    links: boolean;
    /** Nothing that leads to an agent (an archive, or its mode not known here). */
    noAgent: boolean;
    /** The card's pairing with the research (mode `pair`). */
    pair?: ConflictPairStep | null;
    /** One row of buttons deciding at once (a conflict of a kind, spec 066 §3), not the two steps. */
    buttons?: boolean;
    /**
     * The research decides in the app (its bridge said `decide.here` when it last answered): without its bridge now
     * the card says the research is not running (a link) or decided elsewhere (no link), not an older research's way.
     */
    knowsHere?: boolean;
}

/** What a decidable conflict's card shows, from its state, how it is decided here and the field's value. */
export function conflictCardView(input: ConflictCardInput): ConflictCardView {
    const { sendFirst } = input;
    // Decided in the app (sealed as paired here, or through a device's gateway); not paired yet (`pair`): the same
    // two steps, Send pairs first (spec 174 U4 §7).
    const direct = input.mode === 'here' || input.mode === 'device';
    // Paired here, to be paired, or a device's gateway (spec 174 U4 §8): a choice, the reason, then Send.
    const steps = !input.buttons && (input.mode === 'here' || input.mode === 'pair' || input.mode === 'device');
    const pairing = input.mode === 'pair';
    const mode = direct || pairing ? 'direct' : input.mode;
    const state = input.state ?? null;
    const draft = input.draft ?? conflictDraftOf(state);
    const links = input.links && mode !== 'none';
    const sendLabel = pairing ? 'pair' as const : 'send' as const;
    const base: ConflictCardView = {
        row: 'open', tag: 'open', body: 'sides', notice: null,
        choices: steps ? 'pick' : direct ? 'buttons' : mode === 'link' ? 'links' : 'none',
        picked: steps ? draft.take : null,
        send: steps ? { disabled: draft.take === null, busy: false, label: sendLabel } : null,
        reason: steps ? { disabled: false } : null,
        line: null, pair: null,
        disabled: false, busyTake: null, notes: mode !== 'none', linkNote: mode === 'link',
        researchLinks: links, agent: links && !input.noAgent, unsent: false,
    };
    const decided = { tag: 'done' as const, body: 'decided' as const, choices: 'none' as const, picked: null, send: null, reason: null,
        line: null, pair: null, notes: false, linkNote: false, researchLinks: false, agent: false };
    if (state?.kind === 'gone') return { ...base, ...decided, row: 'gone', body: 'none' };
    if (state?.kind === 'kept' || state?.kind === 'taken') return { ...base, ...decided, row: state.kind };
    if (state?.kind === 'elsewhere') {
        return { ...base, ...decided, row: 'elsewhere', notice: { tone: 'info', text: 'alreadyDecided', action: null } };
    }
    if (state?.kind === 'takenPending') {
        return { ...base, ...decided, row: 'takenPending', body: 'notice', notice: { tone: 'info', text: 'takenPending', action: 'load' } };
    }
    if (state?.kind === 'busy') {
        // The request runs on whatever the mode became meanwhile: its answer decides.
        if (steps) {
            return { ...base, row: 'busy', tag: 'busy', picked: state.take, send: { disabled: true, busy: true, label: 'send' }, reason: { disabled: true },
                disabled: true, notes: true, linkNote: false, busyTake: state.take, researchLinks: false, agent: false };
        }
        return { ...base, row: 'busy', tag: 'busy', choices: 'buttons', picked: null, send: null, reason: null, notes: true, linkNote: false, busyTake: state.take, researchLinks: false, agent: false };
    }
    if (state?.kind === 'error' && state.error === 'noEdit') {
        // The research cannot decide it by a side (422 conflict.no-edit): no "Try again", the choices off;
        // decided in the research — its link in the notice (not twice under the line), when there is one.
        return {
            ...base, row: 'noEdit', notice: { tone: 'info', text: 'noEdit', action: links ? 'decide' : null },
            disabled: true, notes: false, linkNote: false, researchLinks: false,
            ...(steps ? { send: { disabled: true, busy: false, label: 'send' as const }, reason: { disabled: true } } : {}),
        };
    }
    if (mode === 'none') {
        // A research that decides in the app, its bridge not here now: decided on its computer or a paired device.
        return { ...base, row: input.knowsHere ? 'away' : 'none', notice: { tone: 'info', text: input.knowsHere ? 'decideAway' : 'remote', action: null },
            researchLinks: false, agent: false };
    }
    if (mode === 'link' && input.knowsHere) {
        // Its bridge not running (the research decides in the app when it runs): the sides plain, decided in the terminal.
        return { ...base, row: 'down', choices: 'none', notice: { tone: 'info', text: 'decideDown', action: null }, notes: false, linkNote: false };
    }
    if (sendFirst) {
        return { ...base, row: 'sendFirst', notice: { tone: 'warn', text: 'sendFirst', action: 'send' }, disabled: true, notes: false, linkNote: false, unsent: true,
            ...(steps ? { send: { disabled: true, busy: false, label: sendLabel }, reason: { disabled: true } } : {}) };
    }
    if (steps && state?.kind === 'error') {
        // Not through (spec 174 U4 §7): a line by Send, the choice and the reason kept; busy, locked or no answer
        // "Try again" (the same once more), refused by the research Send again (another side may go through).
        if (state.error === 'refused') return { ...base, row: 'refused', line: { tone: 'error', text: 'refused' } };
        return { ...base, row: 'error', line: state.error === 'network' ? { tone: 'error', text: 'errNet' } : { tone: 'warn', text: 'decideBusy' },
            send: { disabled: draft.take === null, busy: false, label: pairing ? 'pair' : 'retry' } };
    }
    if (state?.kind === 'error' && direct) {
        const text: ConflictNoticeText = state.error === 'busy' ? 'errBusy' : state.error === 'locked' ? 'errLocked' : 'errNet';
        return { ...base, row: 'error', notice: { tone: 'error', text, action: 'retry' } };
    }
    if (pairing) return { ...base, ...conflictPairView(input.pair ?? null, draft.take !== null), row: 'pair' };
    return { ...base, row: mode === 'link' ? 'link' : 'open' };
}

export interface ClaimsCardInput {
    /** How it is decided here (researchClaimsDecideMode): `here`, `device`, `pair` the card; `link`/`none` only its states. */
    mode: ConflictDecideMode;
    state?: ConflictCardState | null;
    draft?: ConflictDraft | null;
    pair?: ConflictPairStep | null;
    /** Nothing that leads to an agent (an archive). */
    noAgent: boolean;
}

/**
 * What the card of a conflict of the sources shows (spec 177 §1–§8): the claims as choices, the reason (needed) and
 * Send — on once a claim is chosen (a missing reason is said by the field on Send) —, "Pair and send" while not
 * paired here; busy, not through (a line by Send, the choice and texts kept), written, decided elsewhere, gone.
 */
export function claimsCardView(input: ClaimsCardInput): ConflictCardView {
    const state = input.state ?? null;
    const draft = input.draft ?? conflictDraftOf(state);
    const chosen = draft.claim !== null && draft.claim !== undefined;
    const pairing = input.mode === 'pair';
    const base: ConflictCardView = {
        row: draft.changed ? 'changed' : 'open', tag: 'open', body: 'sides', notice: null, choices: 'pick', picked: null,
        send: { disabled: !chosen, busy: false, label: pairing ? 'pair' : 'send' }, reason: { disabled: false },
        line: null, pair: null, disabled: false, busyTake: null, notes: false, linkNote: false,
        researchLinks: false, agent: !input.noAgent, unsent: false,
    };
    const decided = { tag: 'done' as const, body: 'decided' as const, choices: 'none' as const, send: null, reason: null, agent: false };
    if (state?.kind === 'gone') return { ...base, ...decided, row: 'gone', body: 'none' };
    if (state?.kind === 'claimed') return { ...base, ...decided, row: 'claimed' };
    if (state?.kind === 'claimsElsewhere') return { ...base, ...decided, row: 'elsewhere' };
    if (state?.kind === 'claimsBusy') {
        return { ...base, row: 'busy', tag: 'busy', send: { disabled: true, busy: true, label: 'send' }, reason: { disabled: true }, disabled: true, agent: false };
    }
    if (state?.kind === 'claimsError') {
        if (state.error === 'refused') return { ...base, row: 'refused', line: { tone: 'error', text: 'refused' } };
        return { ...base, row: 'error', line: state.error === 'network' ? { tone: 'error', text: 'errNet' } : { tone: 'warn', text: 'decideBusy' },
            send: { disabled: !chosen, busy: false, label: pairing ? 'pair' : 'retry' } };
    }
    if (pairing) return { ...base, ...conflictPairView(input.pair ?? null, chosen), row: draft.changed ? 'changed' : 'pair' };
    return base;
}

/** A card not paired yet: its foot by the pairing's step (Send pairs, then sends; D1: the code typed here). */
/** The foot while pairing (a conflict's or a hypothesis's card): its line, Send and the step; `chosen` — a choice is made. */
export function conflictPairView(pair: ConflictPairStep | null, chosen: boolean): Pick<ConflictCardView, 'line' | 'send' | 'pair'> & { reason?: { disabled: boolean } } {
    const off = !chosen;
    switch (pair?.step) {
        case 'asking': return { line: { tone: 'info', text: 'pairAsking' }, send: { disabled: true, busy: true, label: 'pair' }, pair };
        case 'code': return {
            line: pair.left !== undefined ? { tone: 'error', text: 'pairWrong' } : { tone: 'info', text: 'pairCode' },
            send: { disabled: off, busy: !!pair.checking, label: 'pair' }, pair, ...(pair.checking ? { reason: { disabled: true } } : {}),
        };
        case 'expired': return { line: { tone: 'error', text: 'pairExpired' }, send: { disabled: off, busy: false, label: 'retry' }, pair };
        // No window for the code on the research's computer: decided in the terminal (its link under the line).
        case 'noWindow': return { line: { tone: 'info', text: 'pairNoWindow' }, send: null, pair };
        case 'failed': return { line: { tone: 'error', text: pair.why === 'busy' ? 'pairBusy' : 'pairFailed' }, send: { disabled: off, busy: false, label: 'retry' }, pair };
        case 'lost': return { line: { tone: 'warn', text: 'pairLost' }, send: { disabled: off, busy: false, label: 'pair' }, pair };
        default: return { line: { tone: 'info', text: 'pairNote' }, send: { disabled: off, busy: false, label: 'pair' }, pair: null };
    }
}

// ==================== THE FIELD'S VALUE AGAINST THE LAST SENDING ====================

const str = (v: unknown): string => typeof v === 'string' ? v.trim() : '';

/** A couple's facts whose value is the couple's start (the wedding) or end (the divorce). */
const COUPLE_START = new Set(['MARR']);
const COUPLE_END = new Set(['DIV', 'ANUL', 'DIVF']);
const COUPLE_OTHER = new Set(['MARB', 'MARC', 'MARL', 'MARS', 'ENGA']);

/**
 * What of its fact a conflict is about: the date (its values read as dates),
 * the place or the value in words, or the whole fact — a fact part of which
 * was deleted in the app (the research's side "23. 10. 1865, Žďár nad
 * Sázavou", the app's what is left of it: "Žďár nad Sázavou").
 */
export type ConflictScope = 'date' | 'place' | 'fact';

/**
 * The value(s) here that a conflict about `fact` is about, at one person —
 * the parts as stored (dates as flex dates), in a stable order; null: not one
 * the app keeps (or no such person). `scope` `fact`: each event's value, date
 * and place (in the research's order) joined by U+0000.
 */
export function conflictFactParts(fact: string, scope: ConflictScope, personId: PersonId, data: Pick<StromData, 'persons' | 'partnerships'>): string[] | null {
    const p = (data.persons as Record<string, Person | undefined>)[personId];
    if (!p) return null;
    const tag = fact.trim().toUpperCase();
    const of = (value: unknown, date: unknown, place: unknown): string =>
        scope === 'date' ? str(date) : scope === 'place' ? (value === null ? str(place) : [str(place), str(value)].join('\u0000'))
        : [value === null ? '' : str(value), str(date), str(place)].join('\u0000');
    switch (tag) {
        case 'SEX': return [p.gender ?? ''];
        case 'NAME': return [str(p.firstName), str(p.lastName)];
        case 'NPFX': return [str(p.titleBefore)];
        case 'NSFX': return [str(p.titleAfter)];
        case 'BIRT': return [of(null, p.birthDate, p.birthPlace)];
        case 'DEAT': return [of(null, p.deathDate, p.deathPlace)];
    }
    if (COUPLE_START.has(tag) || COUPLE_END.has(tag) || COUPLE_OTHER.has(tag)) {
        const unions = Object.values(data.partnerships as Record<string, Partnership>)
            .filter(u => u.person1Id === personId || u.person2Id === personId)
            .sort((a, b) => a.id.localeCompare(b.id));
        return unions.map(u => COUPLE_START.has(tag) ? of(null, u.startDate, u.startPlace)
            : COUPLE_END.has(tag) ? of(null, u.endDate, u.endPlace)
            : stable(u.events ?? []));
    }
    const type = gedcomTagEventType(tag);
    if (!type) return null;
    return (p.events ?? []).filter(e => e.type === type).map(e => of(e.note, e.date, e.place)).sort();
}

/**
 * The fact a conflict is about has a value here other than what was last
 * sent (`sent`: the tree as the research last had it — the copy kept since
 * the last send or load, src/research-copy.ts), compared as stored, never
 * with the conflict's words. An event's (a person's or a couple's) compares
 * the whole fact — its date, place and value — whatever part the conflict's
 * words are about: a part typed again after the send (a deleted date) is a
 * move as much as the part the conflict names. Not known (no such person
 * there, a fact the app does not keep): no.
 */
export function conflictSentChanged(fact: string, personId: PersonId,
    here: Pick<StromData, 'persons' | 'partnerships'>, sent: Pick<StromData, 'persons' | 'partnerships'>): boolean {
    const now = conflictFactParts(fact, 'fact', personId, here);
    const then = conflictFactParts(fact, 'fact', personId, sent);
    if (!now || !then) return false;
    return stable(now) !== stable(then);
}

// ==================== LOADING THE RESEARCH'S VERSION AFTER A DECISION ====================

/** How long a decided card stays before it folds into the decided row (DEV §3). */
export const DECIDED_CARD_MS = 6000;

/** A conflict decided for the research's value, as the load's rows see it. */
export interface DecidedFact {
    /** The people it is shown at (a couple's conflict: both partners). */
    persons: readonly string[];
    /** Its fact (GEDCOM tag). */
    fact: string;
    /** What of the fact it is about: the date, the place or the value, or the whole fact. */
    scope: ConflictScope;
}

/** The rows of "Load the research version?" a conflict about `fact` is about. */
function factFields(fact: string, scope: ConflictScope): { fields: ValueField[]; of?: string } | null {
    const tag = fact.trim().toUpperCase();
    const pick = (date: ValueField, ...place: ValueField[]): ValueField[] =>
        scope === 'date' ? [date] : scope === 'place' ? place : [date, ...place];
    switch (tag) {
        case 'NAME': return { fields: ['name', 'marriedSurname', 'primaryName'] };
        case 'NPFX': case 'NSFX': return { fields: ['name'] };
        case 'SEX': return { fields: ['gender'] };
        case 'FAMC': return { fields: ['parents'] };
        case 'BIRT': return { fields: pick('birthDate', 'birthPlace') };
        case 'DEAT': return { fields: pick('deathDate', 'deathPlace') };
        case 'MARR': return { fields: pick('marriageDate', 'marriagePlace') };
    }
    const type = gedcomTagEventType(tag);
    return type ? { fields: pick('eventDate', 'eventPlace', 'eventValue'), of: type } : null;
}

/** A row of the load is one a decided conflict is about (its person, its fact). */
export function isDecidedRow(row: ValueChange, decided: readonly DecidedFact[]): boolean {
    return decided.some(d => {
        if (!d.persons.includes(row.personId)) return false;
        const f = factFields(d.fact, d.scope);
        return !!f && f.fields.includes(row.field) && (f.of === undefined || row.of === f.of);
    });
}

/**
 * What loading the research's version changes here besides the decided
 * conflicts' values: the other rows it overwrites or removes, the people and
 * facts it adds — a decided value coming into a field empty here (a date
 * deleted in the app) is the decided value, not an added fact. 0: the load
 * brings only the decided values (it goes quietly).
 */
export function otherLoadChanges(diff: ValueDiff, decided: readonly DecidedFact[]): number {
    const decidedFills = diff.filled.filter(r => isDecidedRow(r, decided)).length;
    return diff.rows.filter(r => !isDecidedRow(r, decided)).length + diff.addedPersons + diff.addedFacts - decidedFills;
}

// ==================== THE OFFER TO CORRECT THE FACT AFTER A DECISION (spec 196 K1.2) ====================

/**
 * How the offer to correct the person's fact is made (DEV oprava-po-rozporu §5): through the research's bridge (also a
 * device's gateway that allows it), a link into the research's terminal (the research not running here), not on this
 * device, only to read (view mode), greyed in the showcase.
 */
export type FixHow = 'bridge' | 'terminal' | 'away' | 'read' | 'showcase';

/**
 * The offer for one decided conflict: the person's fact now as people read it ('' missing), the decision's value
 * as people read it, the fact's name, whose fact it is (a couple: both partners), the chosen claim's source ('' none),
 * how it is made; `value` the research's value as written (_STROM_VALUE) and `expect` the person's fact as the
 * card showed it in its GEDCOM form ('' missing) — both go to the research as they are.
 */
export interface FixOffer {
    now: string;
    to: string;
    what: string;
    who: string;
    source: string;
    how: FixHow;
    value: string;
    expect: string;
}

/**
 * The offer's state in this page (none: the offer as the data say it):
 * - `confirm`: "Correct the fact to …" clicked, the confirmation shown in place;
 * - `busy`: sent, the research's answer not here yet;
 * - `done`: written in the research (`to` as shown), its version loading (`loading`) or not taken;
 * - `changed`: the person's fact in the research was not what the card showed (409 conflict.changed);
 * - `gone`: no such conflict (404 conflict.no-match); `reopened`: no longer decided (409 conflict.open);
 * - `retry`: the research busy (503 research.busy) or no answer: to send again;
 * - `refused`: the research refused it, its words in `reason` ('' none said); `why` the refusals the app says in
 *   its own words: no value to write (409 conflict.no-value), nothing writable here (403 conflict.readonly, why in `reasonCode`).
 */
export type FixState = { kind: 'confirm' } | { kind: 'busy' } | { kind: 'done'; to: string; loading: boolean }
    | { kind: 'changed' } | { kind: 'gone' } | { kind: 'reopened' } | { kind: 'retry'; error: 'busy' | 'net' | 'pair' }
    | { kind: 'refused'; reason: string; why?: 'noValue' | 'readonly'; reasonCode?: string };

/** The research's answer to a correction (`POST /conflict/apply`), as src/source-retract.ts reads it. */
export type ConflictApplyAnswer = { ok: true; head: string; parent: string }
    | { ok: false; status: number; code: string; reason: string; reasonCode?: string };

/** The words of the app for the research's refusal of a correction: its own for no value and a research not writable here. */
export function conflictFixRefusedText(state: { reason: string; why?: 'noValue' | 'readonly'; reasonCode?: string },
    k: { fixNoValue: string; fixReadonly: Record<string, string> & { plain: string }; refusedPlain: string }): string {
    if (state.why === 'noValue') return k.fixNoValue;
    if (state.why === 'readonly') return (state.reasonCode && Object.prototype.hasOwnProperty.call(k.fixReadonly, state.reasonCode) && k.fixReadonly[state.reasonCode]) || k.fixReadonly.plain;
    return state.reason || k.refusedPlain;
}

/** The facts an offer can correct: an event with a date and a place — a person's, a couple's wedding or divorce. */
export function conflictFixFact(fact: string): boolean {
    const tag = fact.trim().toUpperCase();
    if (tag === 'BIRT' || tag === 'DEAT' || tag === 'MARR' || tag === 'DIV') return true;
    // A name, its titles, the sex, a child's parents, a person removed, an event the research does not name: never.
    if (['NAME', 'NPFX', 'NSFX', 'SEX', 'FAMC', 'PERSON', 'EVEN'].includes(tag)) return false;
    return gedcomTagEventType(tag) !== null;
}

/** One line, the spaces joined (a place compared as written). */
const oneLine = (v: unknown): string => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';

/**
 * The fact's date or place a conflict is about, here: its stored value, the form the imported file wrote a date in
 * and the couple it belongs to. Null when the fact is not one place in the data: a person's event of that kind more
 * than once, a couple's fact of a person with more than one couple (which one is not known).
 */
function conflictFixSlot(fact: string, scope: 'date' | 'place', personId: PersonId,
    data: Pick<StromData, 'persons' | 'partnerships'>): { stored: string; asWritten?: Record<string, string>; union?: Partnership } | null {
    const p = (data.persons as Record<string, Person | undefined>)[personId];
    if (!p) return null;
    const tag = fact.trim().toUpperCase();
    const pick = (date: unknown, place: unknown) => scope === 'date' ? str(date) : str(place);
    if (tag === 'BIRT') return { stored: pick(p.birthDate, p.birthPlace), ...(p.gedcomDates ? { asWritten: p.gedcomDates } : {}) };
    if (tag === 'DEAT') return { stored: pick(p.deathDate, p.deathPlace), ...(p.gedcomDates ? { asWritten: p.gedcomDates } : {}) };
    if (tag === 'MARR' || tag === 'DIV') {
        const unions = Object.values(data.partnerships as Record<string, Partnership>)
            .filter(u => u.person1Id === personId || u.person2Id === personId);
        if (unions.length !== 1) return null;
        const u = unions[0];
        return { stored: tag === 'MARR' ? pick(u.startDate, u.startPlace) : pick(u.endDate, u.endPlace), ...(u.gedcomDates ? { asWritten: u.gedcomDates } : {}), union: u };
    }
    const type = gedcomTagEventType(tag);
    if (!type) return null;
    const events = (p.events ?? []).filter(e => e.type === type);
    if (events.length > 1) return null;
    return { stored: events[0] ? pick(events[0].date, events[0].place) : '' };
}

/**
 * The person's fact and the decision's value of a decided conflict (spec 196 K1.2): `now` and `to` as people read
 * them ('' missing; a date in the app's style, a place as written), `expect` the fact in its GEDCOM form, `same` when
 * they say one value (a date written otherwise is the same date, a place compared by its words), `union` a couple's.
 * Null when there is nothing to offer: not decided, no value from the research (a conclusion in words, an older
 * research), not an event's date or place, a value that is not a date where a date is asked, the fact not one place
 * here.
 */
export function conflictFixValues(c: ResearchConflict, scope: ConflictScope, personId: PersonId,
    data: Pick<StromData, 'persons' | 'partnerships'>): { now: string; to: string; expect: string; same: boolean; union?: Partnership } | null {
    const value = typeof c.decided?.value === 'string' ? oneLine(c.decided.value) : '';
    if (c.status !== 'decided' || !value || !conflictFixFact(c.fact) || (scope !== 'date' && scope !== 'place')) return null;
    const slot = conflictFixSlot(c.fact, scope, personId, data);
    if (!slot) return null;
    const union = slot.union ? { union: slot.union } : {};
    if (scope === 'date') {
        // Only a date read whole (a phrase or a word not understood is no value to write).
        let date = '';
        try { date = gedcomDatePhrase(value) === null ? parseGedcomDate(value) : ''; } catch { date = ''; }
        if (!date) return null;
        const to = formatFlexDate(date);
        const now = slot.stored ? formatFlexDate(slot.stored) : '';
        return { now, to, expect: slot.stored ? formatGedcomDate(slot.stored, slot.asWritten) ?? slot.stored : '', same: now === to, ...union };
    }
    const now = oneLine(slot.stored);
    return { now, to: value, expect: slot.stored, same: now === value, ...union };
}

/**
 * The state the research's answer to a correction leaves (DEV §Společné): written — done, its version loading;
 * the fact changed meanwhile, the conflict gone or open again, the research busy, no answer (null: no bridge or the
 * send failed) or the pairing no longer known there (Try again, with the way to pair again), refused with its words.
 */
export function conflictFixStateOf(answer: ConflictApplyAnswer | null, to: string): FixState {
    if (!answer) return { kind: 'retry', error: 'net' };
    if (answer.ok) return { kind: 'done', to, loading: true };
    switch (answer.code) {
        case 'conflict.changed': return { kind: 'changed' };
        case 'conflict.no-match': case 'conflict.unknown': return { kind: 'gone' };
        case 'conflict.open': return { kind: 'reopened' };
        case 'research.busy': return { kind: 'retry', error: 'busy' };
        case 'device.unpaired': return { kind: 'retry', error: 'pair' };
    }
    if (answer.status === 0) return { kind: 'retry', error: 'net' };
    if (answer.status === 503) return { kind: 'retry', error: 'busy' };
    if (answer.code === 'conflict.no-value') return { kind: 'refused', reason: answer.reason, why: 'noValue' };
    if (answer.code === 'conflict.readonly') {
        return { kind: 'refused', reason: answer.reason, why: 'readonly', ...(answer.reasonCode ? { reasonCode: answer.reasonCode } : {}) };
    }
    return { kind: 'refused', reason: answer.reason };
}
