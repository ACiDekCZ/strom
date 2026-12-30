/**
 * The card of a conflict decidable by a side in "What the research knows":
 * "From the app" and "In the research" side by side, each with its choice and
 * the sentence saying what follows, and the card's states (deciding, decided,
 * sending first, an error, decided elsewhere, by a link, not on this device).
 * The card's state is kept in this page only (no change of the tree, nothing
 * to undo); the decision itself goes through the research's bridge
 * (postDecide) or a link into the research. No shared parts with the
 * hypotheses: a conflict is amber and two sides, a hypothesis a ghost.
 */

import { activatedElement } from './busy.js';
import { startTreeLoad, currentTreeLoad, countGedcomPersons, type TreeLoadRun } from './tree-load-progress.js';
import { researchActionLabel, researchBridgeActionLabel } from './research-open-mark.js';
import { showcaseOffAttrs } from './sample-why.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { deviceComputerName, inDeviceMode } from './device-mode-ui.js';
import { FactPart, PartnershipId, Person, PersonId, ResearchConflict, ResearchConflictValue, StromData } from '../types.js';
import { formatFlexDate } from '../dates.js';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import {
    researchConflictRef, ResearchConflictTake, ResearchHeader, parseLiveBridge, readResearchHeader, stabilizeIds, researchHasTitles,
    researchLinkMark, researchPersonRef, inShowcase, researchDeviceAllows,
} from '../research-link.js';
import { keepTreeOwn } from '../research-keep.js';
import { storedResearchBridge, researchAutoState, researchConflictSides } from '../research-device.js';
import { conflictDeviceWords, conflictKeepWords, goneWhatWord, type ConflictDeviceWords } from '../conflict-devices.js';
import { diffValues } from '../research-changes.js';
import { conflictSides, DecideResult, DECIDE_HERE_FEATURE } from '../research-decide.js';
import { herePairingFor } from '../research-here.js';
import type { LiveStatus } from '../research-link.js';
import { conflictMoveText, conflictParentsText, personConflictSides, personConflictTake, type ConflictShield } from '../research-conflict-parents.js';
import { livingPersonIds, protectsLiving } from '../privacy.js';
import { shownName } from '../person-name.js';
import { decideReasonHtml, growDecideReasons } from './decide-reason.js';
import { otherRevertChanges, revertedFact, RevertResult } from '../research-revert.js';
import {
    ConflictCardState, ConflictCardView, ConflictDecidedBy, ConflictDecidedValues, ConflictDraft, ConflictPairStep, DecidedFact, DECIDED_CARD_MS, conflictCardView, conflictDraftOf, conflictFactParts, conflictSentChanged,
    isDecidedRow, otherLoadChanges, conflictFixStateOf, conflictFixRefusedText, conflictFixValues, type ConflictApplyAnswer, type FixHow, type FixOffer, type FixState,
} from '../research-conflict-card.js';
import { applyConflict, conflictApplyDown, conflictApplyOffered } from '../source-retract.js';
import {
    conflictScope, conflictUnderReview, conflictValueHtml, researchConflictTitle, researchFactLabel, researchValueText, retractedSourceHtml, reviewTagHtml,
} from './person-research-ui.js';
import { conflictValueSaid as said } from '../conflict-words.js';
import { readResearchTreeFile, researchDateLabel } from './research-ui.js';
import { lastBridgeStatus, researchSendMode } from './research-sync-ui.js';
import { uiModule } from './module.js';
import { personResearchArgs, satMainForward } from '../windows/window-sat-research.js';

const DIALOG_ID = 'person-research-modal';

/** Each card's state, by tree and conflict (a couple's conflict is one: both partners show the same). */
const cardStates = new Map<string, ConflictCardState>();

/** Each conflict as it was asked about, by the same key: the research sends a decided one without its sides. */
const askedConflicts = new Map<string, ResearchConflict>();

/** Researches just connected (installed or a tree handed over): pairing offered once at their next status (§7). */
const pairOffers = new Set<string>();

/** Offer pairing here when the research next answers (only once it says decide.here and this page is not paired). */
export function offerHerePairingSoon(researchId: string): void {
    pairOffers.add(researchId.toLowerCase());
}
/** What each card in the dialog was last drawn from: drawn again only when that changes. */
const drawn = new WeakMap<Element, string>();

/**
 * The card drawn anew is the one on the page: the same nodes, leaving out what growing the reason's field
 * set on it (its height and marks, growDecideReasons) — a card without a reason typed stays the same node.
 */
function sameCard(next: HTMLElement, card: HTMLElement): boolean {
    const live = card.cloneNode(true) as HTMLElement;
    const drawnNext = next.cloneNode(true) as HTMLElement;
    live.querySelectorAll<HTMLTextAreaElement>('textarea[data-reason]').forEach(el => {
        el.removeAttribute('data-autogrow');
        el.removeAttribute('data-autogrow-lines');
        el.removeAttribute('style');
    });
    // The pairing's code as typed so far (kept in its step): the field on the page has it already.
    for (const root of [live, drawnNext]) root.querySelectorAll('input[data-pair-code]').forEach(el => el.removeAttribute('value'));
    return drawnNext.isEqualNode(live);
}

/** Each card's pairing with the research while not paired here (spec 174 U4 §7, D1), by tree and conflict. */
const pairSteps = new Map<string, ConflictPairStep>();

/** The step a refused pairing leaves the card in (HerePairRefused.code). */
export function pairRefusedStep(code: string): ConflictPairStep {
    if (code === 'pair.no-window') return { step: 'noWindow' };
    if (code === 'pair.expired') return { step: 'expired' };
    return { step: 'failed', why: code === 'pair.asking' ? 'busy' : 'network' };
}

/** Who decided meanwhile elsewhere and when, as the card says it ("in the terminal", "7. 12. 2026, 10:41"). */
export function decidedByWords(d: ConflictDecidedBy | undefined): { who: string; when: string } {
    const b = strings.conflict.decidedBy;
    const who = d?.by === 'terminal' ? b.terminal : d?.by === 'app' ? b.app : d?.by === 'device' ? b.device(d.device ?? '')
        : d?.by === 'agent' ? b.agent : '';
    const ts = d?.at ? Date.parse(d.at) : NaN;
    return { who, when: Number.isFinite(ts) ? dayAndTime(ts) : '' };
}

/** The research's version as read from its bridge (for "The research has N more changes"), by research and head. */
/** `header.appMedia`: the file came with the tree's own files (spec 108 §5). */
interface ResearchVersion { key: string; data: StromData; header: ResearchHeader & { appMedia?: true } }
let versionRead: ResearchVersion | null = null;
/** A read on its way (one at a time, by the same key). */
let versionAsk: { key: string; job: Promise<ResearchVersion | null> } | null = null;
/** A key read and found unreadable: not asked again for the note (a decision reads afresh). */
let versionFailed = '';
/** "N more changes" per conflict, with what it was counted from. */
const takeCounts = new Map<string, { key: string; n: number }>();
/** Conflicts known to ask about something deleted here (stateKey): a decided one waits no more, its card says it still. */
const goneAsks = new Map<string, string>();
/** Conflicts known to be of a value an older window of the app sent over a newer one (stateKey), kept the same way. */
const olderAsks = new Set<string>();

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * A decision that leaves the tree's data as they are: the app's value kept (spec 174 U4 §9, K1.5) — the research's
 * commit of it is the tree's own. A child's parents (FAMC) are the tree's only after its version loads (the child in
 * its family as the research wrote it); the research's value comes only with its version too. Something deleted here
 * (`gone`) and taken off the research too: gone here already.
 */
function decisionKeepsTree(c: Pick<ResearchConflict, 'fact'>, take: ResearchConflictTake, gone: boolean): boolean {
    return take === 'user' && (gone || c.fact !== 'FAMC');
}

function stateKey(conflictId: string): string {
    return `${DataManager.getCurrentTreeId() ?? ''}|${conflictId}`;
}

/**
 * The offer to correct the person's fact after a decided conflict (spec 196 K1.2): its state in this page, by tree
 * and conflict (none: the offer as the data say it), and the offer as the confirmation showed it (what is sent).
 */
const fixStates = new Map<string, FixState>();
const fixOffers = new Map<string, FixOffer>();

/** A value of a side as people read it (the sex by its machine value when the research said it; '' = empty). */
function sideText(c: ResearchConflict, v: ResearchConflictValue): string {
    return researchValueText(c.fact, v.raw ?? v.value);
}

/** An ISO time's day in the app's date style ('' = none). */
function dayOf(iso: string | undefined): string {
    return iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? formatFlexDate(iso.slice(0, 10)) : '';
}

/** "9. 10. 2026, 14:32": the day and the time of a decision. */
function dayAndTime(ts: number): string {
    const d = new Date(ts);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const time = new Intl.DateTimeFormat(getCurrentLanguage(), { hour: '2-digit', minute: '2-digit' }).format(d);
    return `${formatFlexDate(iso)}, ${time}`;
}

/** The fact of a conflict as the card treats it: a value, a child's parents, a person removed on one side, something deleted here (`gone`). */
function conflictShape(c: Pick<ResearchConflict, 'fact'>, gone: boolean): 'value' | 'parents' | 'person' | 'gone' {
    if (gone) return 'gone';
    const f = c.fact.trim().toUpperCase();
    return f === 'FAMC' ? 'parents' : f === 'PERSON' ? 'person' : 'value';
}

/** Who is shown as a living person of a protected file (their label in place of the name). */
export function conflictShield(): ConflictShield {
    const protectedFile = protectsLiving(DataManager.getEmbeddedEnvelope()?.privacy);
    return { living: protectedFile ? livingPersonIds(DataManager.getData()) : new Set(), protectedFile };
}

/** A person's name as the card says it (a living person of a protected file by the file's label). */
export function shieldedName(p: Person, shield: ConflictShield): string {
    return shield.protectedFile && shield.living.has(p.id) ? strings.privacy.livingPerson : shownName(p);
}

/** The tree's person with this research number ("P0012"), or null. */
function personByRef(refn: string | undefined): Person | null {
    const ref = refn?.trim();
    if (!ref) return null;
    return DataManager.getAllPersons().find(p => p.refn?.trim() === ref) ?? null;
}

/** "A + B" with each name in the serif of names; the unknown parent in plain words. */
function parentsHtml(names: readonly string[]): string {
    const k = strings.conflict;
    return names.map(n => n === k.parentUnknownMother || n === k.parentUnknownFather
        ? esc(n) : `<span class="prc-name">${esc(n)}</span>`).join(' + ');
}

/** The open conflicts among `conflicts` by their numbers: what the open dialog was drawn with (a new one: drawn again). */
export function openConflictRefs(conflicts: readonly ResearchConflict[]): string {
    return conflicts.filter(c => c.status === 'open').map(c => researchConflictRef(c.id) ?? '').filter(Boolean).join(' ');
}

export const conflictDecideMethods = uiModule({
    /**
     * This conflict asks about something deleted in the app (not a person): the tree file does not say so, the
     * research's waiting item of the same number does (`gone`).
     */
    researchConflictGone(c: Pick<ResearchConflict, 'id'> | null | undefined): boolean {
        return this.researchConflictAsk(c) === 'gone';
    },

    /** This conflict is of a value an older window of the app sent over a newer one (its waiting item's `older`). */
    researchConflictOlder(c: Pick<ResearchConflict, 'id'> | null | undefined): boolean {
        return this.researchConflictAsk(c) === 'older';
    },

    /** What the conflict's waiting item says of it, remembered once said: a deletion, an older window's value, or neither. */
    researchConflictAsk(c: Pick<ResearchConflict, 'id'> | null | undefined): 'gone' | 'older' | null {
        const id = c ? researchConflictRef(c.id) : null;
        if (!id) return null;
        const key = stateKey(id);
        if (goneAsks.has(key)) return 'gone';
        if (olderAsks.has(key)) return 'older';
        const rid = this.activeResearchId();
        const waiting = rid ? (this.researchStatusOf(rid) ?? lastBridgeStatus(rid))?.waiting : undefined;
        const said = waiting?.find(w => w.conflict && researchConflictRef(w.id) === id)?.conflict;
        if (said?.gone) {
            goneAsks.set(key, said.gone);
            return 'gone';
        }
        if (!said?.older) return null;
        olderAsks.add(key);
        return 'older';
    },

    /** What was deleted here, in words ("Deleted in the app: main citation; …"). */
    researchConflictGoneLead(c: Pick<ResearchConflict, 'id'>): string {
        const id = researchConflictRef(c.id);
        return strings.conflict.goneLead(goneWhatWord(this.researchConflictGone(c) && id ? goneAsks.get(stateKey(id)) : undefined));
    },

    /**
     * What was deleted here is back: the research's version was loaded with the question still open. Taking it off
     * the research then changes the tree here too — by its version, never only its head taken as the tree's own.
     */
    researchConflictBackHere(personId: PersonId, c: ResearchConflict): boolean {
        const own = DataManager.getPerson(personId)?.research?.conflicts ?? [];
        if (!own.some(x => x.id === c.id && x.status === 'open')) return false;
        if (this.researchConflictGone(c)) return true;
        const sides = conflictSides(c);
        // An older window's value taken: a tree with the newer one takes it over from the research's version.
        if (sides && this.researchConflictOlder(c)) return sideText(c, sides.user) !== this.researchConflictValueNow(personId, c);
        return !!sides && !sides.user.value.trim() && !!this.researchConflictValueNow(personId, c);
    },

    /** The card's state in this page (undefined: as the data say). */
    researchConflictCardState(conflictId: string): ConflictCardState | undefined {
        const state = cardStates.get(stateKey(conflictId));
        // Left for later, and a version loaded since (by any way): the data say how it stands now.
        if (state?.kind === 'takenPending' && state.base !== undefined && state.base !== (this.researchSyncLink()?.link.head ?? '')) {
            cardStates.delete(stateKey(conflictId));
            return undefined;
        }
        // A choice not sent yet is no state of the decision (researchConflictDraft).
        return state?.kind === 'draft' ? undefined : state;
    },

    /** The side chosen and the reason typed on an open card (kept across its redraws; none: nothing chosen yet). */
    researchConflictDraft(conflictId: string): ConflictDraft {
        return conflictDraftOf(cardStates.get(stateKey(conflictId)));
    },

    /**
     * Choose a side or type the reason on an open card (or one whose decision did not go through): kept until
     * Send; `redraw`: its cards drawn again (a choice: Send on, the move previewed; not while typing).
     */
    setResearchConflictDraft(conflictId: string, patch: Partial<ConflictDraft>, redraw = true): void {
        const key = stateKey(conflictId);
        const state = cardStates.get(key);
        if (state && state.kind !== 'draft' && state.kind !== 'error' && state.kind !== 'claimsError') return;
        const now = conflictDraftOf(state);
        const take = patch.take !== undefined ? patch.take : now.take;
        const note = patch.note ?? now.note;
        // A conflict of the sources (spec 177): the claim, the own words, the field found missing, the claims now.
        const claim = 'claim' in patch ? patch.claim : now.claim;
        const own = patch.own ?? now.own ?? '';
        const field = 'field' in patch ? patch.field : now.field;
        const changed = now.changed;
        if (state?.kind === 'error') cardStates.set(key, { ...state, ...(take ? { take } : {}), note });
        else if (state?.kind === 'claimsError') cardStates.set(key, { ...state, ...(claim !== null && claim !== undefined ? { claim } : {}), own, note });
        else {
            cardStates.set(key, { kind: 'draft', ...(take ? { take } : {}), note, ...(claim !== null && claim !== undefined ? { claim } : {}),
                ...(own ? { own } : {}), ...(field ? { field } : {}), ...(changed ? { changed } : {}) });
        }
        if (redraw) this.refreshResearchConflictCards(conflictId);
    },

    /** A card's state set without drawing it again (the answer's own redraw follows). */
    researchConflictSetDraftState(conflictId: string, state: ConflictCardState): void {
        cardStates.set(stateKey(conflictId), state);
    },

    /** A card of another tree (opened meanwhile) forgotten: opened again, the data say it. */
    researchConflictForget(treeId: string, conflictId: string): void {
        cardStates.delete(`${treeId}|${conflictId}`);
    },

    /** Set (null: clear) a card's state and draw its cards in the open dialog again. */
    setResearchConflictCardState(conflictId: string, state: ConflictCardState | null): void {
        if (state) cardStates.set(stateKey(conflictId), state);
        else cardStates.delete(stateKey(conflictId));
        this.refreshResearchConflictCards(conflictId);
    },

    /**
     * The fact's value here moved since it was last sent (the copy the
     * research last had, research-changes-ui.ts): sending comes first — an
     * event's whole fact (its date, place or value), whatever part the
     * conflict names. Not known yet (the copy still loading): no — the cards
     * are drawn again once it is (refreshResearchSyncUi).
     */
    researchConflictSendFirst(personId: PersonId, c: ResearchConflict): boolean {
        // Something deleted here is no value edited since.
        if (this.researchConflictGone(c)) return false;
        const base = this.researchChangesBase();
        if (!base || base === 'same') return false;
        return conflictSentChanged(c.fact, personId, DataManager.getData(), base.base);
    },

    /** What the card shows, for this conflict at this person now. */
    researchConflictCardView(personId: PersonId, c: ResearchConflict): ConflictCardView {
        const id = researchConflictRef(c.id) ?? '';
        const state = this.researchConflictCardState(id) ?? null;
        const mode = this.researchConflictDecideMode();
        // Only an open card asks whether sending comes first (a decided one stays as decided).
        const sendFirst = (!state || state.kind === 'error') && mode !== 'none' && this.researchConflictSendFirst(personId, c);
        // A conflict of a kind (spec 066 §3) keeps its one row of buttons, deciding at once (paired here or a device).
        const kind = c.kind === 'import' || c.kind === 'user';
        return conflictCardView({
            mode: kind && mode === 'pair' ? 'link' : mode, buttons: kind, state, sendFirst, draft: this.researchConflictDraft(id),
            links: this.researchLinkAvailable('conflict') && this.personConflictRef(personId) !== null,
            noAgent: this.activeResearchNoAgent(),
            pair: pairSteps.get(stateKey(id)) ?? null,
            knowsHere: this.researchKnowsDecideHere(),
        });
    },

    /**
     * The active research decides in the app (its bridge said `decide.here` now or when it last answered in this
     * page): without its bridge the card says it is not running, not an older research's way. A device of the home
     * network decides through its gateway (spec 174 U4 §8): not through it now (away from home, or without its
     * right) it says where it is decided, never "only on the computer". Never in the showcase or in view mode.
     */
    researchKnowsDecideHere(): boolean {
        const id = this.activeResearchId();
        if (!id || inShowcase() || DataManager.isBrowse()) return false;
        if (inDeviceMode()) return true;
        return ((this.researchStatusOf(id) ?? lastBridgeStatus(id))?.features ?? []).includes(DECIDE_HERE_FEATURE);
    },

    /**
     * "Already decided in the research: …" of a card decided meanwhile elsewhere: the decision (the research's words,
     * else the side's value), with who and when when the research said them (409 `decided`).
     */
    researchConflictElsewhereText(state: ConflictCardState | undefined, values: ConflictDecidedValues): string {
        const k = strings.conflict;
        if (state?.kind !== 'elsewhere') return k.alreadyDecided('');
        const what = state.resolution || (state.take ? said(state.take === 'user' ? values.user : values.research) : '');
        const { who, when } = decidedByWords(state.decided);
        return who || when ? k.decidedElsewhereBy(what, who, when) : k.alreadyDecided(what);
    },

    /**
     * A status of a research just connected (offerHerePairingSoon): when it decides in the app and this page is not
     * paired, one quiet toast offers pairing (spec 174 U4 §7); an older research (no decide.here) offers nothing.
     */
    researchHerePairOffer(researchId: string, status: LiveStatus): void {
        const key = researchId.toLowerCase();
        if (!pairOffers.has(key)) return;
        pairOffers.delete(key);
        if (!(status.features ?? []).includes(DECIDE_HERE_FEATURE) || inDeviceMode() || inShowcase()) return;
        if (herePairingFor(researchId) || this.activeResearchId()?.toLowerCase() !== key) return;
        const k = strings.conflict;
        this.showToast(k.pairOffer, 15000, { closable: true, action: { label: k.pairOfferAction, run: () => void this.researchPairHereDialog() } });
    },

    /**
     * Pair this page here outside a card (the offer's "Pair"): the research shows its code, typed into a prompt;
     * a wrong code asks again with the tries left. Paired or why not: a toast.
     */
    async researchPairHereDialog(target?: { base: string; researchId: string }): Promise<boolean> {
        const k = strings.conflict;
        const start = await this.researchHerePairStart(target);
        const why = (code: string) => {
            const step = pairRefusedStep(code);
            return step.step === 'noWindow' ? k.pairNoWindow : step.step === 'expired' ? k.pairExpired
                : step.step === 'failed' && step.why === 'busy' ? k.pairBusy : k.pairFailed;
        };
        if (!start.ok) {
            this.showToast(why(start.code), 6000);
            return false;
        }
        let ask = k.pairCode;
        for (;;) {
            const typed = await this.showPrompt(ask, '');
            if (typed === null) return false;
            const r = await this.researchHerePairFinish(typed.replace(/\D/g, ''));
            if (r.ok) {
                this.showToast(k.pairedToast, 4000);
                return true;
            }
            if (r.code !== 'pair.code' || !r.left) {
                this.showToast(r.code === 'pair.code' ? k.pairExpired : why(r.code), 6000);
                return false;
            }
            ask = `${k.pairWrong(r.left)} ${k.pairCode}`;
        }
    },

    /** A card's pairing step (none: not pairing). */
    researchConflictPairStep(conflictId: string): ConflictPairStep | null {
        return pairSteps.get(stateKey(conflictId)) ?? null;
    },

    /** Set (null: clear) a card's pairing step and draw its cards again; one card pairs at a time. */
    setResearchConflictPairStep(conflictId: string, step: ConflictPairStep | null): void {
        const key = stateKey(conflictId);
        for (const other of [...pairSteps.keys()]) {
            if (other === key || !step) continue;
            pairSteps.delete(other);
            this.refreshResearchDecideCards(other.slice(other.indexOf('|') + 1));
        }
        if (step) pairSteps.set(key, step);
        else pairSteps.delete(key);
        this.refreshResearchDecideCards(conflictId);
    },

    /** A card of either kind drawn again: a hypothesis's ("H…", spec 174 U4 §5), else a conflict's. */
    refreshResearchDecideCards(id: string): void {
        if (/^H\d/.test(id)) this.refreshResearchHypothesisCards(id);
        else this.refreshResearchConflictCards(id);
    },

    /**
     * "Pair and send" (spec 174 U4 §7, D1): the research shows a code in its window, typed into the card; the choice
     * and the reason stay. Refused: why, on the card (no window: decided in the terminal).
     */
    async researchConflictPair(conflictId: string): Promise<void> {
        const step = this.researchConflictPairStep(conflictId);
        if (step?.step === 'asking' || (step?.step === 'code' && step.checking)) return;
        this.setResearchConflictPairStep(conflictId, { step: 'asking' });
        const r = await this.researchHerePairStart();
        if (this.researchConflictPairStep(conflictId)?.step !== 'asking') return;
        this.setResearchConflictPairStep(conflictId, r.ok ? { step: 'code' } : pairRefusedStep(r.code));
        if (r.ok) this.focusResearchConflictPairCode(conflictId);
    },

    /** The code typed on a card: checked by the research; paired, the decision chosen goes at once. */
    async researchConflictPairCode(personId: PersonId, conflictId: string, code: string): Promise<void> {
        const step = this.researchConflictPairStep(conflictId);
        if (step?.step !== 'code' || step.checking) return;
        const digits = code.replace(/\D/g, '');
        this.setResearchConflictPairStep(conflictId, { ...step, typed: digits, checking: true });
        const r = await this.researchHerePairFinish(digits);
        if (this.researchConflictPairStep(conflictId)?.step !== 'code') return;
        if (!r.ok) {
            this.setResearchConflictPairStep(conflictId, r.code === 'pair.code'
                ? { step: 'code', left: r.left ?? 0 } : pairRefusedStep(r.code));
            if (r.code === 'pair.code') this.focusResearchConflictPairCode(conflictId);
            return;
        }
        this.setResearchConflictPairStep(conflictId, null);
        // A hypothesis's card (spec 174 U4 §5): its choice and reason go the same way.
        if (/^H\d/.test(conflictId)) {
            await this.decideResearchHypothesisDraft(personId, conflictId);
            return;
        }
        const draft = this.researchConflictDraft(conflictId);
        // A conflict of the sources (spec 177 §4): its claim and reason go the same way.
        if (draft.claim !== null && draft.claim !== undefined) await this.decideResearchClaims(personId, conflictId);
        else if (draft.take) await this.decideResearchConflict(personId, conflictId, draft.take, draft.note);
    },

    /** The code as typed so far (kept across the card's redraws). */
    setResearchConflictPairTyped(conflictId: string, typed: string): void {
        const step = this.researchConflictPairStep(conflictId);
        if (step?.step === 'code') pairSteps.set(stateKey(conflictId), { ...step, typed });
    },

    /** The keyboard into a card's code field (the dialog's card, else the panel's). */
    focusResearchConflictPairCode(conflictId: string): void {
        const sel = `[data-conflict-card="${CSS.escape(conflictId)}"] input[data-pair-code], [data-claims-card="${CSS.escape(conflictId)}"] input[data-pair-code], [data-hypo="${CSS.escape(conflictId)}"] input[data-pair-code], .prc-panel input[data-pair-code]`;
        document.querySelector<HTMLInputElement>(sel)?.focus({ preventScroll: false });
    },

    /**
     * The foot of a card of two steps (and of the panel by the edit form's field): the reason, the line saying how
     * it stands (a plain sentence, no box), the pairing's code when asked, and Send — "Pair and send" while not paired
     * here, "Try again" after busy or no answer. `field`: the reason's id part; `off`: everything off (the panel's
     * form not saved).
     */
    researchConflictFootHtml(id: string, view: ConflictCardView, opts: { field: string; off?: boolean; panel?: boolean; claims?: boolean }): string {
        if (view.choices !== 'pick' || (!view.send && !view.line)) return '';
        const k = strings.conflict;
        const draft = this.researchConflictDraft(id);
        const state = this.researchConflictCardState(id);
        const pair = view.pair;
        const lineId = `prc-line-${opts.field}`;
        const refusedWhy = state?.kind === 'error' && state.error === 'refused'
            ? (state.reasonCode && k.refused[state.reasonCode]) || state.reason || k.refusedPlain
            : state?.kind === 'claimsError' && state.error === 'refused' ? state.reason || k.refusedPlain : '';
        const text = !view.line ? '' : ({
            pairNote: k.pairNote, pairAsking: k.pairAsking, pairCode: '', pairWrong: k.pairWrong(pair?.step === 'code' ? pair.left ?? 0 : 0),
            pairExpired: k.pairExpired, pairNoWindow: k.pairNoWindow, pairBusy: k.pairBusy, pairFailed: k.pairFailed, pairLost: k.pairLost,
            decideBusy: k.decideBusy, errNet: k.errNet, refused: k.notPossible(refusedWhy),
        } as const)[view.line.text];
        const line = text ? `<p class="prc-line prc-line--${view.line!.tone}" id="${lineId}" role="status">${esc(text)}</p>` : '';
        const codeStep = pair?.step === 'code' ? pair : null;
        const code = codeStep ? `
                    <div class="prc-pair">
                        <label class="prc-pair-label" for="prc-code-${esc(opts.field)}">${esc(k.pairCode)}</label>
                        <input type="text" class="prc-code" id="prc-code-${esc(opts.field)}" data-pair-code data-focus="code" inputmode="numeric"
                            autocomplete="one-time-code" maxlength="7" pattern="[0-9 ]*" spellcheck="false" aria-label="${esc(k.pairCodeLabel)}"
                            value="${esc(codeStep.typed ?? '')}"${codeStep.checking || opts.off ? ' disabled' : ''}${line ? ` aria-describedby="${lineId}"` : ''}${codeStep.left !== undefined ? ' aria-invalid="true"' : ''}>
                    </div>` : '';
        const send = view.send;
        const label = send?.label === 'pair' ? k.pairSend : send?.label === 'retry' ? k.retry : k.send;
        // The marks of these actions come from the one map (research-link.ts): through the bridge, no terminal.
        const shown = researchBridgeActionLabel(label, send?.label === 'pair' ? 'here-pair' : opts.claims ? 'conflict-claim' : 'conflict-decide');
        const kind = codeStep ? 'code' : send?.label ?? 'send';
        const button = send ? `<button type="button" class="prc-send${send.label === 'retry' ? ' prc-send--retry' : ''}" data-send="${kind}" data-focus="send"${send.busy ? ' aria-busy="true" aria-disabled="true"' : send.disabled || opts.off ? ' disabled' : ''}>${send.busy
            ? `<i class="busy-spin s12" aria-hidden="true"></i>${send.label === 'pair' ? shown : esc(k.busy)}` : shown}</button>` : '';
        const cancel = codeStep ? `<button type="button" class="secondary prc-pair-cancel" data-pair-cancel data-focus="pair-cancel"${codeStep.checking ? ' disabled' : ''}>${esc(k.pairCancel)}</button>`
            // A conflict of the sources (spec 177 §4): Cancel before Send once something is chosen or typed, not while busy.
            : opts.claims && !send?.busy && ((draft.claim !== null && draft.claim !== undefined) || !!draft.own?.trim() || !!draft.note.trim())
                ? `<button type="button" class="secondary prs-cancel" data-claims-cancel data-focus="cancel">${esc(strings.buttons.cancel)}</button>` : '';
        // No research window to show the code (§7): decided in the research's terminal, as an older research's link.
        const decideLabel = strings.research.decide;
        const toTerminal = pair?.step === 'noWindow' && this.researchLinkAvailable('conflict')
            ? `<button type="button" class="secondary prc-notice-action" data-notice-action="decide" data-focus="notice"${showcaseOffAttrs('conflict', decideLabel)}>${researchActionLabel(decideLabel, researchLinkMark('conflict', { conflictDo: 'decide' }))}</button>` : '';
        return `
                <div class="prc-foot${opts.panel ? ' prc-panel-foot' : ''}">${decideReasonHtml(opts.field, draft.note, { disabled: view.reason?.disabled || opts.off,
                    ...(opts.claims ? { required: true, ...(draft.field === 'reason' ? { error: k.reasonNeeded } : {}) } : {}) })}${codeStep ? code + line : line}${button || cancel || toTerminal ? `
                    <div class="prc-send-row">${cancel}${toTerminal}${button}</div>` : ''}
                </div>`;
    },

    /**
     * A click in a card's foot or on its decided notice (the dialog's and the panel's): Send (or Try again) decides the
     * side chosen with the reason typed; "Pair and send" asks the research for its code, then checks the code typed;
     * Cancel ends the pairing; "Copy the reason" copies the reason a decision made elsewhere left unsent. True: handled.
     */
    researchConflictFootClick(personId: PersonId, conflictId: string, target: HTMLElement): boolean {
        // A conflict of the sources (spec 177): its own choices, Cancel and Send.
        if (target.closest('[data-claims-card]')) return this.researchClaimsFootClick(personId, conflictId, target);
        const copy = target.closest<HTMLElement>('[data-copy-reason]');
        if (copy) {
            const state = this.researchConflictCardState(conflictId);
            const note = state?.kind === 'elsewhere' ? state.note ?? '' : '';
            if (note) {
                void navigator.clipboard?.writeText(note).then(() => this.showToast(strings.conflict.reasonCopied, 3000), () => undefined);
            }
            return true;
        }
        if (target.closest('[data-pair-cancel]')) {
            this.setResearchConflictPairStep(conflictId, null);
            return true;
        }
        const send = target.closest<HTMLButtonElement>('[data-send]');
        if (!send) return false;
        if (send.disabled || send.getAttribute('aria-busy') === 'true') return true;
        const foot = send.closest('.prc-foot');
        const reason = foot?.querySelector<HTMLTextAreaElement>('textarea[data-reason]');
        const draft = this.researchConflictDraft(conflictId);
        if (reason) this.setResearchConflictDraft(conflictId, { note: reason.value }, false);
        if (send.dataset.send === 'code') {
            void this.researchConflictPairCode(personId, conflictId, foot?.querySelector<HTMLInputElement>('input[data-pair-code]')?.value ?? '');
        } else if (send.dataset.send === 'pair' || (send.dataset.send === 'retry' && this.researchConflictDecideMode() === 'pair')) {
            if (draft.take) void this.researchConflictPair(conflictId);
        } else if (draft.take) {
            void this.decideResearchConflict(personId, conflictId, draft.take, reason?.value ?? draft.note);
        }
        return true;
    },

    /** Typing in a card's code field: kept; Enter checks it (as the button beside it). */
    researchConflictCodeKey(e: KeyboardEvent): void {
        const field = (e.target as HTMLElement).closest?.<HTMLInputElement>('input[data-pair-code]');
        if (!field || e.key !== 'Enter') return;
        e.preventDefault();
        field.closest('.prc-foot')?.querySelector<HTMLButtonElement>('[data-send="code"]')?.click();
    },

    /**
     * The devices of a conflict between two sends (spec 094 K2.4), as a send's answer named them
     * (research-device.ts conflictSent); null: a conflict with the research's own value, one of a kind,
     * or none known here — its sides read as before.
     */
    researchConflictDevices(c: ResearchConflict): ConflictDeviceWords | null {
        const id = researchConflictRef(c.id);
        const treeId = this.researchSyncLink()?.treeId ?? DataManager.getCurrentTreeId();
        if (!id || !treeId || c.kind === 'import' || c.kind === 'user' || this.researchConflictOlder(c)) return null;
        return conflictDeviceWords(researchConflictSides(treeId, id), undefined, inDeviceMode() ? deviceComputerName() : '');
    },

    /**
     * When each send of a conflict between two devices was made (spec 094 §9, 9.3), by the research's record of
     * the sends: the earlier one by the input it wrote, the later one as the newest send that met the conflict.
     * null: no side is a device of the gateway, or neither is known.
     */
    researchConflictSideTimes(c: ResearchConflict, devices: ConflictDeviceWords | null): { user: string; research: string } | null {
        const id = researchConflictRef(c.id);
        const ctx = this.researchSyncLink();
        if (!id || !ctx || !devices?.short) return null;
        const sides = researchConflictSides(ctx.treeId, id);
        const sends = this.researchStatusOf(ctx.link.id)?.sends ?? [];
        const at = (iso: string | undefined): string => {
            const ts = iso ? Date.parse(iso) : NaN;
            return Number.isFinite(ts) ? dayAndTime(ts) : '';
        };
        const earlier = sides?.earlier.input ? sends.find(r => r.input === sides.earlier.input) : undefined;
        const later = sends.filter(r => r.conflictIds?.includes(id)).sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))[0];
        const times = { user: at(later?.at), research: at(earlier?.at) };
        return times.user || times.research ? times : null;
    },

    /**
     * What deleting a person takes from the tree here (spec 174 U4 §2): their links (unions, parents, children)
     * and facts (birth, death, events), with "A backup is saved first."
     */
    researchPersonDeleteNote(personId: PersonId): string {
        const p = DataManager.getPerson(personId);
        const links = p ? p.partnerships.length + p.parentIds.length + p.childIds.length : 0;
        const facts = p ? (p.birthDate || p.birthPlace ? 1 : 0) + (p.deathDate || p.deathPlace ? 1 : 0) + (p.events?.length ?? 0) : 0;
        return strings.conflict.personDeleteNote(links, facts);
    },

    /** The values a decided card shows, as they read now. */
    researchConflictDecidedValues(c: ResearchConflict): ConflictDecidedValues {
        const sides = conflictSides(c);
        const sources = DataManager.getData().sources ?? {};
        const sid = sides?.research.sourceIds?.find(s => sources[s]);
        // A child's parents: each side as the parents by name.
        const text = (v: ResearchConflictValue): string => conflictShape(c, this.researchConflictGone(c)) === 'parents'
            ? conflictParentsText(v, DataManager.getData(), conflictShield()).text : sideText(c, v);
        return {
            user: sides ? text(sides.user) : '',
            research: sides ? text(sides.research) : '',
            source: sid ? sources[sid].title : '',
        };
    },

    /**
     * The field's value here now, as people read it ('' when empty); a
     * conflict of the whole fact the fact as the research says it (its
     * value, date and place).
     */
    researchConflictValueNow(personId: PersonId, c: ResearchConflict): string {
        const scope = conflictScope(c);
        const parts = conflictFactParts(c.fact, scope, personId, DataManager.getData()) ?? [];
        const fact = c.fact.toUpperCase();
        let text: string;
        if (fact === 'SEX') text = parts[0] ? researchValueText('SEX', parts[0] === 'male' ? 'M' : parts[0] === 'female' ? 'F' : 'U') : '';
        else if (fact === 'NAME') text = parts.filter(Boolean).join(' ');
        else if (scope === 'date') text = parts.map(p => formatFlexDate(p)).filter(Boolean).join('; ');
        else if (scope === 'fact') {
            text = parts.map(p => {
                const [value = '', date = '', place = ''] = p.split('\u0000');
                return [value, date ? formatFlexDate(date) : '', place].filter(Boolean).join(', ');
            }).filter(Boolean).join('; ');
        } else text = parts.map(p => p.split('\u0000').filter(Boolean).join(', ')).filter(Boolean).join('; ');
        return text;
    },

    // ==================== THE OFFER TO CORRECT THE FACT (spec 196 K1.2) ====================

    /**
     * How the person's fact is corrected here (DEV oprava-po-rozporu §5): the showcase, view mode, a device by its
     * gateway's right, the bridge with `conflict.apply`, the terminal while the research does not run here; null:
     * the research cannot correct it (an older one).
     */
    researchConflictFixHow(): FixHow | null {
        if (inShowcase()) return 'showcase';
        if (DataManager.isBrowse()) return 'read';
        if (inDeviceMode()) return researchDeviceAllows('conflict-apply') && conflictApplyOffered() ? 'bridge' : 'away';
        if (conflictApplyOffered()) return 'bridge';
        return conflictApplyDown() && this.researchLinkAvailable('conflict') ? 'terminal' : null;
    },

    /**
     * The offer to correct the person's fact to the decision's value (DEV §Společné): a decided conflict about an
     * event's date or place whose value the research wrote (_STROM_VALUE) and which differs from the person's fact;
     * null otherwise (or when the research cannot correct it).
     */
    researchConflictFixOffer(personId: PersonId, c: ResearchConflict): FixOffer | null {
        const scope = conflictScope(c);
        if (scope !== 'date' && scope !== 'place') return null;
        const data = DataManager.getData();
        const values = conflictFixValues(c, scope, personId, data);
        if (!values || values.same) return null;
        const how = this.researchConflictFixHow();
        if (!how) return null;
        const u = values.union;
        const a = u ? DataManager.getPerson(u.person1Id) : null;
        const b = u ? DataManager.getPerson(u.person2Id) : null;
        const person = DataManager.getPerson(personId);
        const who = a && b ? strings.conflict.fixCouple(shownName(a), shownName(b)) : person ? shownName(person) : '';
        const sources = data.sources ?? {};
        const sid = c.decision?.sourceIds?.find(x => sources[x]);
        return {
            now: values.now, to: values.to, what: researchFactLabel(c.fact), who, source: sid ? sources[sid].title : '', how,
            value: (c.decided?.value ?? '').trim(), expect: values.expect,
        };
    },

    /** Another conflict's correction is being confirmed or written in this tree: one at a time (DEV §Společné). */
    researchConflictFixLocked(conflictId: string): boolean {
        const own = stateKey(conflictId);
        const prefix = `${DataManager.getCurrentTreeId() ?? ''}|`;
        for (const [key, st] of fixStates) {
            if (key !== own && key.startsWith(prefix) && (st.kind === 'confirm' || st.kind === 'busy')) return true;
        }
        return false;
    },

    /** The card stays unfolded (N1): an offer to click, or a correction going on or said. */
    researchConflictFixHolds(conflictId: string): boolean {
        if (fixStates.has(stateKey(conflictId))) return true;
        const personId = document.getElementById(DIALOG_ID)?.dataset.person as PersonId | undefined;
        const c = personId ? this.researchConflictsShown(personId).find(x => researchConflictRef(x.id) === conflictId) : undefined;
        return !!personId && !!c && this.researchConflictFixOffer(personId, c) !== null;
    },

    /**
     * The person's fact under a decided card with nothing to offer: it matches the decision's value (fixMatches), or
     * today's sentence that it stayed as it was.
     */
    researchConflictFactLineHtml(personId: PersonId, c: ResearchConflict): string {
        const k = strings.conflict;
        const scope = conflictScope(c);
        const values = scope === 'date' || scope === 'place' ? conflictFixValues(c, scope, personId, DataManager.getData()) : null;
        if (values?.same) return `
                    <p class="prc-decided-line">${esc(k.fixMatches(values.to))}</p>`;
        const now = this.researchConflictValueNow(personId, c);
        return `
                    <p class="prc-decided-line">${esc(now ? k.claimsFactKept(now) : k.claimsFactKeptPlain)}</p>`;
    },

    /**
     * The offer to correct the person's fact and its state (DEV §1–§4): in a decided card (`card`: the values and
     * "Correct the fact to …"; without an offer today's sentence unless `plain` is false), in a decided row (`row`:
     * "The person's fact differs" with the link) or in a card to review (`review`: the sentence; its link among the
     * card's actions, researchConflictFixActionHtml). The confirmation, the progress and the answer take its place.
     * The other ways (§5): the research's terminal (a link with the terminal's mark), elsewhere than the computer with
     * the research (a sentence), view mode (the values only), the showcase (the offer greyed).
     */
    researchConflictFixHtml(personId: PersonId, c: ResearchConflict, where: 'card' | 'row' | 'review', plain = true): string {
        const id = researchConflictRef(c.id);
        const k = strings.conflict;
        const key = id ? stateKey(id) : '';
        const state = id ? fixStates.get(key) : undefined;
        const found = this.researchConflictFixOffer(personId, c);
        const offer = found?.how === 'bridge' ? found : null;
        if (!id || (!found && !state)) return where === 'card' && plain ? this.researchConflictFactLineHtml(personId, c) : '';
        const off = this.researchConflictFixLocked(id) ? ' disabled' : '';
        const label = (o: FixOffer): string => researchBridgeActionLabel(k.fixOffer(o.to), 'conflict-apply');
        if (found && found.how !== 'bridge' && !state) return this.researchConflictFixOtherHtml(id, found, where, off);
        const valuesHtml = (o: FixOffer): string => `
                    <p class="prc-fix-values"><span>${esc(k.fixNow)}: <b>${esc(o.now || k.fixMissing)}</b></span><span class="prc-fix-sep" aria-hidden="true">·</span><span>${esc(k.fixTo)}: <b>${esc(o.to)}</b></span></p>`;
        const button = (o: FixOffer): string => `
                    <div class="person-research-conflict-actions">
                        <button type="button" class="secondary prc-fix-offer" data-fix="${esc(id)}" data-focus="fix"${off}>${label(o)}</button>
                    </div>`;
        const link = (o: FixOffer): string => ` <button type="button" class="link-button prs-fix-link" data-fix="${esc(id)}" data-focus="fix"${off}>${label(o)}</button>`;
        const differs = (o: FixOffer, withLink: boolean): string => `
                    <p class="prs-fix"><span>${esc(k.fixDiffers(o.now || k.fixMissing))}</span>${withLink ? link(o) : ''}</p>`;
        // The offer itself: the values and the button in a card, the sentence (with its link in a row) elsewhere.
        const offerHtml = (o: FixOffer): string => where === 'card' ? valuesHtml(o) + button(o) : differs(o, where === 'row');
        if (!state) return offer ? offerHtml(offer) : '';
        const line = (tone: string, text: string, spin = false): string => `
                        <p class="prc-line${tone ? ` prc-line--${tone}` : ''}" role="status">${spin ? '<i class="busy-spin s12" aria-hidden="true"></i>' : ''}${esc(text)}</p>`;
        const sent = fixOffers.get(key) ?? offer;
        // In a row or a card to review its sentence stays above (without the link while it goes on).
        const above = where !== 'card' && sent ? differs(sent, false) : '';
        if (state.kind === 'confirm' || state.kind === 'busy') {
            if (!sent) return '';
            const busy = state.kind === 'busy';
            const ask = k.fixAsk(sent.what, sent.now || k.fixMissing, sent.to);
            const askId = `prc-fix-ask-${id}`;
            const noteId = `prc-fix-note-${id}`;
            return `${above}
                    <div class="prc-fix-confirm" role="group" aria-labelledby="${esc(askId)}">
                        <p class="prc-fix-ask" id="${esc(askId)}">${esc(ask.before)}<span class="prc-name">${esc(sent.who)}</span>${esc(ask.after)}</p>
                        <p class="prc-fix-note" id="${esc(noteId)}">${esc(sent.source ? k.fixNote(sent.source) : k.fixNotePlain)}</p>
                        <div class="prc-send-row">
                            <button type="button" class="secondary prs-cancel" data-fix-cancel data-focus="fix-cancel"${busy ? ' disabled' : ''}>${esc(strings.buttons.cancel)}</button>
                            <button type="button" class="prc-send" data-fix-do data-focus="fix-do" aria-describedby="${esc(askId)} ${esc(noteId)}"${busy ? ' aria-busy="true" aria-disabled="true"' : ''}>${busy
                                ? `<i class="busy-spin s12" aria-hidden="true"></i>${esc(k.fixBusy)}` : esc(k.fixDo)}</button>
                        </div>
                    </div>`;
        }
        const retryRow = `
                        <div class="prc-send-row">
                            <button type="button" class="secondary prs-cancel" data-fix-cancel data-focus="fix-cancel">${esc(strings.buttons.cancel)}</button>
                            <button type="button" class="prc-send prc-send--retry" data-fix-retry data-focus="fix-retry">${esc(k.retry)}</button>
                        </div>`;
        // The pairing no longer holds: the way to pair again (the marks from the one map: through the bridge, none).
        const pairRow = `
                        <p class="prc-fix-pair"><button type="button" class="link-button" data-fix-pair data-focus="fix-pair">${researchBridgeActionLabel(k.fixPairAgain, 'here-pair')}</button></p>`;
        let body: string;
        switch (state.kind) {
            case 'done': body = line('', k.fixDone(sent?.what ?? researchFactLabel(c.fact), state.to)) + (state.loading ? line('info', k.fixLoading, true) : ''); break;
            case 'changed': body = line('warn', k.fixChanged); break;
            case 'gone': body = line('info', k.claimsGone); break;
            case 'reopened': body = line('info', k.fixReopened); break;
            case 'retry': body = (state.error === 'busy' ? line('warn', k.decideBusy) : state.error === 'pair' ? line('warn', k.fixPairLost) + pairRow : line('error', k.fixNet)) + retryRow; break;
            default: body = line('error', k.notPossible(conflictFixRefusedText(state, k)));
        }
        const block = `
                    <div class="prc-fix-state">${body}
                    </div>`;
        // The fact changed meanwhile: the offer by the research's version under the sentence, once it is here.
        if (state.kind === 'changed') return block + (offer ? offerHtml(offer) : '');
        return above + block;
    },

    /**
     * The offer made otherwise than through the bridge (DEV §5): `terminal` — the values, "The research is not
     * running" and the link into its terminal (`do=apply`, the terminal's mark); `away` — the values and that it is
     * corrected on the computer with the research; `read` — the values without an action; `showcase` — the offer
     * greyed like the research's other actions. A row says the person's fact differs (with the link or the sentence),
     * a card to review the same without its link (that one is the card's last action).
     */
    researchConflictFixOtherHtml(id: string, o: FixOffer, where: 'card' | 'row' | 'review', off: string): string {
        const k = strings.conflict;
        const values = `
                    <p class="prc-fix-values"><span>${esc(k.fixNow)}: <b>${esc(o.now || k.fixMissing)}</b></span><span class="prc-fix-sep" aria-hidden="true">·</span><span>${esc(k.fixTo)}: <b>${esc(o.to)}</b></span></p>`;
        const info = (text: string): string => `
                    <div class="prc-fix-state">
                        <p class="prc-line prc-line--info" role="status">${esc(text)}</p>
                    </div>`;
        const differs = esc(k.fixDiffers(o.now || k.fixMissing));
        if (o.how === 'terminal') {
            const link = this.researchConflictFixTerminalHtml(id, off);
            if (where === 'card') return `${values}${info(k.fixDown)}
                    <div class="person-research-conflict-actions">${link}
                    </div>`;
            return `
                    <p class="prs-fix"><span>${differs}</span>${where === 'row' ? link : ''}</p>`;
        }
        if (o.how === 'away') {
            if (where === 'card') return values + info(k.fixAway);
            return `
                    <p class="prs-fix"><span>${differs} · ${esc(k.fixAway)}</span></p>`;
        }
        if (o.how === 'showcase') {
            const shown = researchBridgeActionLabel(k.fixOffer(o.to), 'conflict-apply');
            const sc = showcaseOffAttrs('conflict-apply', k.fixOffer(o.to));
            if (where === 'card') return `${values}
                    <div class="person-research-conflict-actions">
                        <button type="button" class="secondary prc-fix-offer" data-fix="${esc(id)}" data-focus="fix"${sc}>${shown}</button>
                    </div>`;
            return `
                    <p class="prs-fix"><span>${differs}</span>${where === 'row' ? ` <button type="button" class="link-button prs-fix-link" data-fix="${esc(id)}" data-focus="fix"${sc}>${shown}</button>` : ''}</p>`;
        }
        // View mode: what differs, no action.
        return where === 'card' ? values : `
                    <p class="prs-fix"><span>${differs}</span></p>`;
    },

    /** The link into the research's terminal that corrects the fact there (DEV §5, `do=apply`, the terminal's mark). */
    researchConflictFixTerminalHtml(id: string, off: string): string {
        return ` <button type="button" class="link-button prs-fix-link" data-conflict="${esc(id)}" data-do="apply" data-focus="fix"${off}>${researchActionLabel(strings.conflict.fixInResearch, researchLinkMark('conflict', { conflictDo: 'apply' }))}</button>`;
    },

    /** "Correct the fact to …" among the actions of a card to review (DEV §2, last): only while nothing goes on. */
    researchConflictFixActionHtml(personId: PersonId, c: ResearchConflict): string {
        const id = researchConflictRef(c.id);
        if (!id) return '';
        const state = fixStates.get(stateKey(id));
        if (state && state.kind !== 'changed') return '';
        const offer = this.researchConflictFixOffer(personId, c);
        const off = this.researchConflictFixLocked(id) ? ' disabled' : '';
        // The research not running here: its terminal's link (DEV §5); the showcase: greyed; elsewhere none.
        if (offer?.how === 'terminal') return `
                        ${this.researchConflictFixTerminalHtml(id, off).trim()}`;
        if (offer?.how === 'showcase') return `
                        <button type="button" class="link-button prs-fix-link" data-fix="${esc(id)}" data-focus="fix"${showcaseOffAttrs('conflict-apply', strings.conflict.fixOffer(offer.to))}>${researchBridgeActionLabel(strings.conflict.fixOffer(offer.to), 'conflict-apply')}</button>`;
        if (offer?.how !== 'bridge') return '';
        return `
                        <button type="button" class="link-button prs-fix-link" data-fix="${esc(id)}" data-focus="fix"${this.researchConflictFixLocked(id) ? ' disabled' : ''}>${researchBridgeActionLabel(strings.conflict.fixOffer(offer.to), 'conflict-apply')}</button>`;
    },

    /** Where a conflict's offer is drawn in the open dialog: its card of the sources, its decided row or its card to review. */
    researchConflictFixHost(conflictId: string): HTMLElement | null {
        const q = CSS.escape(conflictId);
        return document.getElementById(DIALOG_ID)?.querySelector<HTMLElement>(`[data-claims-card="${q}"], [data-decided="${q}"], [data-review-card="${q}"]`) ?? null;
    },

    /** All offers drawn again (one at a time: the others are off while one is confirmed or written). */
    refreshResearchConflictFixes(): void {
        this.refreshResearchClaimsCards();
    },

    /**
     * A click on the offer (DEV §3): "Correct the fact to …" asks in place, Cancel ends it, Correct and Try again
     * send. True: handled.
     */
    researchConflictFixClick(personId: PersonId, conflictId: string, target: HTMLElement): boolean {
        const key = stateKey(conflictId);
        // The research not running here: its terminal corrects the fact (DEV §5, `do=apply`).
        const inTerminal = target.closest<HTMLButtonElement>('[data-conflict][data-do="apply"]');
        if (inTerminal) {
            if (inTerminal.disabled || inTerminal.getAttribute('aria-disabled') === 'true' || this.researchConflictFixLocked(conflictId)) return true;
            const url = this.activeResearchLink('conflict', { conflict: inTerminal.dataset.conflict, conflictDo: 'apply' });
            if (url) this.launchResearchLink(url, 'terminal');
            return true;
        }
        const offerBtn = target.closest<HTMLButtonElement>('[data-fix]');
        if (offerBtn) {
            if (offerBtn.disabled || offerBtn.getAttribute('aria-disabled') === 'true' || this.researchConflictFixLocked(conflictId)) return true;
            const c = this.researchConflictsShown(personId).find(x => researchConflictRef(x.id) === conflictId);
            const offer = c ? this.researchConflictFixOffer(personId, c) : null;
            if (!offer || offer.how !== 'bridge') return true;
            fixOffers.set(key, offer);
            fixStates.set(key, { kind: 'confirm' });
            this.refreshResearchConflictFixes();
            this.researchConflictFixHost(conflictId)?.querySelector<HTMLElement>('[data-fix-do]')?.focus({ preventScroll: true });
            return true;
        }
        const cancel = target.closest<HTMLButtonElement>('[data-fix-cancel]');
        if (cancel) {
            if (!cancel.disabled) this.cancelResearchConflictFix(conflictId);
            return true;
        }
        if (target.closest('[data-fix-pair]')) {
            void this.pairResearchConflictFix(personId, conflictId);
            return true;
        }
        const send = target.closest<HTMLButtonElement>('[data-fix-do], [data-fix-retry]');
        if (send) {
            if (!send.disabled && send.getAttribute('aria-disabled') !== 'true') void this.applyResearchConflictFix(personId, conflictId);
            return true;
        }
        return false;
    },

    /** Cancel (or Esc in the confirmation): the offer as before, the keyboard back on it. */
    cancelResearchConflictFix(conflictId: string): void {
        const key = stateKey(conflictId);
        if (fixStates.get(key)?.kind === 'busy') return;
        fixStates.delete(key);
        fixOffers.delete(key);
        this.refreshResearchConflictFixes();
        const host = this.researchConflictFixHost(conflictId);
        (host?.querySelector<HTMLElement>('[data-focus="fix"]:not(:disabled)') ?? host)?.focus({ preventScroll: true });
    },

    /**
     * The keyboard in the dialog (DEV §3): Esc in the confirmation cancels it (the dialog stays), a held Enter does
     * not confirm. True: handled.
     */
    researchConflictFixKey(e: KeyboardEvent): boolean {
        const target = e.target as HTMLElement | null;
        if (!target) return false;
        if (e.key === 'Enter' && e.repeat && target.closest('[data-fix-do]')) {
            e.preventDefault();
            return true;
        }
        if (e.key !== 'Escape') return false;
        const confirm = target.closest('.prc-fix-confirm');
        const host = confirm?.closest<HTMLElement>('[data-claims-card], [data-decided], [data-review-card]');
        const id = host?.dataset.claimsCard ?? host?.dataset.decided ?? host?.dataset.reviewCard;
        if (!id) return false;
        e.preventDefault();
        e.stopPropagation();
        this.cancelResearchConflictFix(id);
        return true;
    },

    /** Pair this page again after the research forgot it, then send the correction confirmed before (as an open card does). */
    async pairResearchConflictFix(personId: PersonId, conflictId: string): Promise<void> {
        const key = stateKey(conflictId);
        const state = fixStates.get(key);
        if (state?.kind !== 'retry' || !await this.researchPairHereDialog()) return;
        // Cancelled, sent or closed meanwhile: nothing goes by itself.
        if (fixStates.get(key) === state) await this.applyResearchConflictFix(personId, conflictId);
    },

    /** The offer's control in sight (a refusal or Try again said by a toast otherwise). */
    researchConflictFixInSight(conflictId: string): boolean {
        return this.researchConflictFixHost(conflictId) !== null;
    },

    /**
     * Correct the person's fact through the research's bridge (DEV §Společné): the offer as confirmed goes
     * (`POST /conflict/apply`), its answer becomes the state; written, the research's version loads (a backup first,
     * the overview of changes, as after any change in the research). Nothing goes to Undo.
     */
    async applyResearchConflictFix(personId: PersonId, conflictId: string): Promise<void> {
        const key = stateKey(conflictId);
        const offer = fixOffers.get(key);
        if (!offer || fixStates.get(key)?.kind === 'busy') return;
        const busy: FixState = { kind: 'busy' };
        fixStates.set(key, busy);
        this.refreshResearchConflictFixes();
        let answer: ConflictApplyAnswer | null = null;
        await this.postResearchBridgeWrite(async (base) => {
            const a = await applyConflict(base, conflictId, offer.value, offer.expect);
            answer = a;
            return a.ok ? { ok: true, head: a.head } : { ok: false };
        }, { load: false });
        const next = conflictFixStateOf(answer, offer.to);
        // The dialog closed meanwhile: its states are forgotten (a write done still loads).
        const open = fixStates.get(key) === busy;
        if (open) {
            fixStates.set(key, next);
            if (next.kind !== 'retry') fixOffers.delete(key);
            if (next.kind === 'done') fixOffers.set(key, offer);
        }
        this.refreshResearchConflictFixes();
        const host = this.researchConflictFixHost(conflictId);
        if (open && host) {
            const to = next.kind === 'retry' ? host.querySelector<HTMLElement>('[data-fix-retry]') : null;
            (to ?? host).focus({ preventScroll: true });
        }
        if ((next.kind === 'refused' || next.kind === 'retry') && !this.researchConflictFixInSight(conflictId)) {
            this.showToast(strings.conflict.fixErrToast, 6000,
                { action: { label: strings.conflict.show, run: () => this.showPersonResearchDialog(personId, { conflict: conflictId }) } });
        }
        if (next.kind === 'done') {
            try { await this.researchLoadNewer(); } catch { /* the load says its own failure */ }
            this.researchConflictFixLoaded(personId, conflictId, next);
        } else if (next.kind === 'changed' || next.kind === 'reopened') {
            // The research's version: the fact as it is now (a new offer under the sentence), or the conflict open again.
            try { await this.researchLoadNewer(); } catch { /* the load says its own failure */ }
            if (next.kind === 'reopened' && fixStates.get(key) === next) {
                fixStates.delete(key);
                const card = this.researchConflictCardState(conflictId);
                if (card?.kind === 'claimed' || card?.kind === 'claimsElsewhere') this.setResearchConflictCardState(conflictId, null);
            }
            this.refreshResearchConflictFixes();
        }
    },

    /**
     * The research's version taken after a correction (DEV §4 c): the fact is the decision's now — the state goes
     * (the card says it matches and folds as today); not taken (failed, refused in the load's dialog) — "corrected"
     * stays without the loading line, the offer does not come back.
     */
    researchConflictFixLoaded(personId: PersonId, conflictId: string, done: FixState & { kind: 'done' }): void {
        const key = stateKey(conflictId);
        if (fixStates.get(key) !== done) return;
        const c = this.researchConflictsShown(personId).find(x => researchConflictRef(x.id) === conflictId);
        const scope = c ? conflictScope(c) : 'fact';
        const values = c && (scope === 'date' || scope === 'place') ? conflictFixValues(c, scope, personId, DataManager.getData()) : null;
        if (values?.same) {
            fixStates.delete(key);
            fixOffers.delete(key);
        } else {
            fixStates.set(key, { ...done, loading: false });
        }
        this.refreshResearchConflictFixes();
        const card = this.researchConflictCardState(conflictId);
        if (values?.same && (card?.kind === 'claimed' || card?.kind === 'claimsElsewhere')) this.researchClaimsFoldLater(conflictId, card);
    },

    /**
     * The card of a conflict canDecideInApp offers, in its state (DEV §2–3):
     * the head with the state's tag, a notice row when there is one, the two
     * sides (or the decided block), the links into the research under a line.
     */
    researchConflictCardHtml(personId: PersonId, c: ResearchConflict): string {
        const id = researchConflictRef(c.id);
        // Just decided here and loaded decided, without its sides: the card stays its while, said as it was asked.
        if (id && !conflictSides(c) && this.researchConflictCardState(id)) c = askedConflicts.get(stateKey(id)) ?? c;
        const sides = conflictSides(c);
        if (!id || !sides) return '';
        const k = strings.conflict;
        const r = strings.research;
        const view = this.researchConflictCardView(personId, c);
        if (view.body === 'none') return '';
        const state = this.researchConflictCardState(id);
        const decidedValues = state && 'values' in state ? state.values : this.researchConflictDecidedValues(c);
        const sources = DataManager.getData().sources ?? {};
        const ctx = this.researchSyncLink();
        // A conflict about a family tree's value or a person's (spec 066 §3): its sentence, its sides, one row of choices.
        const o = strings.origin;
        const kind = c.kind === 'import' || c.kind === 'user' ? c.kind : null;
        // A conflict between two sends: each side by the device its edit came from.
        const devices = this.researchConflictDevices(c);
        const sentDay = dayOf(ctx?.link.sent?.at);
        // Two devices (spec 094 §9): each side's own send time, when the research's record of the sends has it.
        const sideTimes = this.researchConflictSideTimes(c, devices);
        // A child's parents (FAMC) and a person removed on one side (PERSON): their own words (spec 174 U4 §1, §2).
        const shape = conflictShape(c, this.researchConflictGone(c));
        // A value an older window sent over a newer one: the window's and the newer one, by their own words.
        const older = shape === 'value' && !kind && this.researchConflictOlder(c);
        const shield = shape === 'value' || shape === 'gone' ? null : conflictShield();
        const data = DataManager.getData();
        const child = shape === 'parents' ? personByRef(c.child) : null;
        const personSides = shape === 'person' ? personConflictSides(c) : null;
        const keepTake = personSides ? personConflictTake('keep', personSides) : null;
        const title = shape === 'parents'
            ? (child && child.id !== personId ? k.parentsChildHead(shieldedName(child, shield!), child.birthDate?.match(/\d{4}/)?.[0] ?? '') : k.parentsHead)
            : shape === 'person' ? k.personHead : researchConflictTitle(c);
        const pickName = `prc-pick-${id}`;
        const kindLine = view.body !== 'sides' ? '' : kind ? `<p class="prc-kind">${esc(kind === 'import' ? o.proposeImport : o.proposeUser)}.</p>`
            : shape === 'gone' ? `<p class="prc-kind">${esc(this.researchConflictGoneLead(c))}</p>` : older ? `<p class="prc-kind">${esc(k.olderLead)}</p>` : '';

        const tag = view.tag === 'busy'
            ? `<span class="person-research-open-tag prc-tag prc-tag--busy"><i class="busy-spin s12" aria-hidden="true"></i>${esc(k.busyTag)}</span>`
            : view.tag === 'done'
                ? `<span class="person-research-open-tag prc-tag prc-tag--done">${esc(k.decidedTag)}</span>`
                : `<span class="person-research-open-tag">${esc(r.conflictOpen)}</span>`;

        let notice = '';
        if (view.notice) {
            const n = view.notice;
            const text = n.text === 'sendFirst' ? k.sendFirst
                : n.text === 'remote' ? k.remote
                : n.text === 'alreadyDecided' ? this.researchConflictElsewhereText(state, decidedValues)
                : n.text === 'takenPending' ? (shape === 'gone' ? k.goneKeepPending : k.takenPending(said(decidedValues.research)))
                : n.text === 'decideDown' ? k.decideDown
                : n.text === 'decideAway' ? k.decideAway
                : n.text === 'errBusy' ? k.errBusy
                : n.text === 'errLocked' ? k.errLocked
                : n.text === 'noEdit' ? k.noEdit
                : k.errNet;
            const label = n.action === 'send' ? strings.sync.barSend : n.action === 'retry' ? k.retry : n.action === 'load' ? strings.sync.load
                : n.action === 'decide' ? r.decide : '';
            notice = `
                <div class="prc-notice prc-notice--${n.tone}${n.text === 'decideDown' || n.text === 'decideAway' ? ' prc-notice--plain' : ''}" role="status">
                    <span class="prc-notice-text">${esc(text)}</span>${n.action ? `
                    <button type="button" class="prc-notice-action" data-notice-action="${n.action}" data-focus="notice"${n.action === 'decide' ? showcaseOffAttrs('conflict', label) : ''}>${researchActionLabel(label, n.action === 'decide' ? researchLinkMark('conflict', { conflictDo: 'decide' }) : 'none')}</button>` : ''}
                </div>`;
            // Decided meanwhile elsewhere: the reason typed here was not sent — it can be copied (§7).
            if (state?.kind === 'elsewhere' && state.note) {
                notice += `
                <p class="prc-line prc-line--info prc-unsent">${esc(k.reasonNotSent(state.note))} · <button type="button" class="link-button prc-copy" data-copy-reason data-focus="copy">${esc(k.copyReason)}</button></p>`;
            }
        }

        const sourceLink = (v: ResearchConflictValue, focus: string): string => {
            const sid = v.sourceIds?.find(s => sources[s]);
            const link = sid
                ? `<button type="button" class="link-button person-research-source prc-source" data-source="${esc(sid)}" data-focus="${focus}">${esc(sources[sid].title)}</button>`
                : '';
            // A source deleted in the research (spec 117 §8): said in its place, or after the other one.
            return retractedSourceHtml(v, link) || link || '<span class="person-research-nosource">–</span>';
        };

        let body = '';
        if (view.body === 'sides') {
            const side = (which: ResearchConflictTake): string => {
                const v = sides[which];
                const noteId = `prc-note-${id}-${which}`;
                const busy = view.busyTake === which;
                const off = view.disabled || (view.busyTake !== null && !busy);
                const value = which === 'user' && view.unsent ? this.researchConflictValueNow(personId, c) : sideText(c, v);
                const parents = shape === 'parents' ? conflictParentsText(v, data, shield) : null;
                const valueHtml = parents && !parents.fallback ? parentsHtml(parents.names) : conflictValueHtml(parents ? parents.text : value);
                const importSource = which === 'user' && kind === 'import' ? this.originConflictImportSource(personId, c) : '';
                const meta = which === 'research'
                    // Two devices' sends (9.3): the earlier send's time beside its source.
                    ? sourceLink(v, 'source') + (sideTimes?.research ? `<span class="prc-meta">${esc(k.sentOn(sideTimes.research))}</span>` : '')
                    : v.retracted?.length
                        ? retractedSourceHtml(v, '')
                    : importSource
                        ? `<span class="prc-meta">${esc(importSource)}</span>`
                    : view.unsent
                        ? `<span class="prc-meta">${esc(k.appUnsent(dayOf(ctx ? TreeManager.getTreeMetadata(ctx.treeId)?.changedAt : undefined) || dayOf(new Date().toISOString())))}</span>
                           <span class="prc-knows">${esc(k.researchKnows(said(sideText(c, v))))}</span>`
                    : devices
                        ? ((sideTimes ? sideTimes[which] : sentDay) ? `<span class="prc-meta">${esc(k.sentOn(sideTimes ? sideTimes[which] : sentDay))}</span>` : '')
                        : `<span class="prc-meta">${esc(k.appSource(sentDay))}</span>`;
                const keepWords = devices ? conflictKeepWords(devices, which) : null;
                // Its choice in words: a child's parents, a person kept or deleted, else the value (by its device).
                const pickWords = shape === 'parents' ? (which === 'user' ? k.keepParents : k.takeParents)
                    : shape === 'person' ? (keepTake === which ? k.keepPerson : k.deletePerson)
                    : shape === 'gone' ? (which === 'user' ? k.goneRemove : k.goneKeep)
                    : older ? (which === 'user' ? k.olderTake : k.olderKeep)
                    : keepWords ?? (which === 'user' ? k.keep : k.take);
                let choice = '';
                if (kind) {
                    // A conflict of a kind: the choices stand in one row under both sides (kindRow).
                } else if (view.choices === 'pick') {
                    // Two steps: the choice only picks; Send decides (a radio over the whole tile, its ring on the tile).
                    const picked = view.picked === which;
                    choice = `<label class="sel-opt prc-pick" data-sel-form="tile"${off ? ' aria-disabled="true"' : ''}>
                        <input type="radio" class="prc-choice" name="${esc(pickName)}" value="${which}" data-decide="${which}" data-focus="choice-${which}"${picked ? ' checked' : ''}${off || view.busyTake !== null ? ' disabled' : ''}${view.notes ? ` aria-describedby="${noteId}"` : ''}>
                        <span class="prc-pick-text">${esc(pickWords)}</span></label>`;
                } else if (view.choices === 'buttons') {
                    choice = `<button type="button" class="prc-choice" data-decide="${which}" data-focus="choice-${which}"${busy ? ' aria-busy="true" aria-disabled="true"' : ''}${off ? ' disabled' : ''}${view.notes ? ` aria-describedby="${noteId}"` : ''}>${busy
                        ? `<i class="busy-spin" aria-hidden="true"></i>${esc(k.busy)}`
                        : esc(pickWords)}</button>`;
                } else if (view.choices === 'links') {
                    const label = shape === 'gone' || older ? pickWords : keepWords ?? (which === 'user' ? k.keepLink : k.takeLink);
                    // The showcase (spec 143 K4.1): greyed with its mark, a click says why.
                    const sc = showcaseOffAttrs('conflict', label, view.notes ? noteId : '');
                    choice = `<button type="button" class="prc-choice" data-conflict="${esc(id)}" data-do="decide" data-take="${which}" data-focus="choice-${which}"${sc || `${off ? ' disabled' : ''}${view.notes ? ` aria-describedby="${noteId}"` : ''}`}>${researchActionLabel(label, researchLinkMark('conflict', { conflictDo: 'decide' }))}</button>`;
                }
                const noteText = shape === 'parents'
                    ? (which === 'user' ? k.keepParentsNote : k.takeParentsNote(child ? shieldedName(child, shield!) : ''))
                    : shape === 'person'
                        ? (keepTake === which ? (which === 'user' ? k.keepPersonNote : k.keepPersonBackNote) : this.researchPersonDeleteNote(personId))
                    : shape === 'gone' ? (which === 'user' ? k.goneRemoveNote : k.goneKeepNote)
                    : older && which === 'user' ? k.olderTakeNote
                    : which === 'user' ? (devices ? k.keepNoteFrom(devices.user, devices.research) : k.keepNote) : this.researchConflictTakeNote(c, devices);
                const note = !kind && view.notes && view.choices !== 'none' ? `<p class="prc-note" id="${noteId}">${esc(noteText)}</p>` : '';
                const sideLabel = shape === 'person' && v.effect
                    ? (v.effect === 'remove' ? k.sideDeleted : k.sideEdited)
                    : older ? (which === 'user' ? k.sideOlder : k.sideNewer)
                    : devices ? k.sideFrom(devices[which])
                    : which === 'research' ? (kind ? o.sideProposal : k.sideResearch)
                    : kind === 'import' ? o.sideImport : kind === 'user' ? o.sideUser : k.sideApp;
                return `
                    <div class="prc-side" data-side="${which}">
                        <span class="prc-side-label">${esc(sideLabel)}</span>
                        <span class="prc-side-main"><span class="prc-value${parents ? ' prc-value--parents' : ''}">${valueHtml}</span>
                        <span class="prc-side-meta">${meta}${parents?.newPair ? `<span class="prc-meta prc-new-pair">${esc(k.newPair)}</span>` : ''}</span></span>
                        ${choice}${note}
                    </div>`;
            };
            // Two steps: where the child moves by the side chosen, then the reason and Send.
            const move = view.choices === 'pick' && view.picked && shape === 'parents' ? conflictMoveText(c, view.picked, data, shield) : null;
            const foot = !kind ? this.researchConflictFootHtml(id, view, { field: id }) : '';
            body = `
                <div class="prc-sides${view.choices === 'none' || kind ? ' prc-sides--plain' : ''}${devices ? ' prc-sides--devices' : ''}">${side('user')}${side('research')}</div>${kind ? this.originConflictChoicesHtml(c, view, id) : ''}${move ? `
                <div class="prc-move" data-move="${move.where}"><span class="prc-side-label">${esc(move.label)}</span>
                    <span class="prc-move-line"><span class="prc-name">${esc(move.child)}</span>: ${esc(move.from)} → ${esc(move.to)}</span></div>` : ''}${foot}
                ${view.linkNote ? `<p class="prc-link-note">${esc(k.linkNote)}</p>` : ''}`;
        } else if (view.body === 'decided' && state && state.kind !== 'busy' && state.kind !== 'error' && state.kind !== 'gone') {
            const take: ResearchConflictTake | undefined = state.kind === 'kept' ? 'user' : state.kind === 'taken' ? 'research'
                : state.kind === 'elsewhere' ? state.take : undefined;
            const value = take === 'user' ? decidedValues.user : take === 'research' ? decidedValues.research
                : state.kind === 'elsewhere' ? state.resolution : '';
            const sideWords = devices && take
                ? [k.decidedFrom(devices[take]), take === 'research' ? decidedValues.source : ''].filter(Boolean).join(' · ')
                : take === 'user' ? k.fromApp : take === 'research' ? k.fromResearch(decidedValues.source) : '';
            const loaded = (state.kind === 'taken' || state.kind === 'elsewhere') ? state.loaded : undefined;
            const line = state.kind === 'kept' ? (shape === 'gone' ? k.goneRemovedLine(dayAndTime(state.at)) : k.keptLine(dayAndTime(state.at), said(decidedValues.research)))
                : loaded ? (shape === 'gone' ? k.goneKeptLine : k.takenLine(said(loaded.from))) : '';
            // A side's value even when empty ("(empty)"); the research's own words only when said.
            body = take || value ? `
                <div class="prc-decided">
                    <div class="prc-decided-row">
                        <span class="prc-valid">${esc(k.valid)}</span>
                        <span class="prc-value">${take ? conflictValueHtml(value) : esc(value)}</span>
                        ${sideWords ? `<span class="prc-decided-side">${esc(sideWords)}</span>` : ''}
                    </div>
                    ${line ? `<p class="prc-decided-line">${esc(line)}</p>` : ''}
                </div>` : '';
        }

        // Marked for review (spec 117 §8): a source one of its values stood on was deleted in the research.
        const review = conflictUnderReview(c);
        const toAgent = view.agent;
        const links = view.researchLinks || toAgent ? `
            <div class="person-research-conflict-actions prc-links">${view.researchLinks ? `
                <button type="button" class="link-button" data-conflict="${esc(id)}" data-do="decide" data-focus="link-decide"${showcaseOffAttrs('conflict', r.decide)}>${researchActionLabel(r.decide, researchLinkMark('conflict', { conflictDo: 'decide' }))}</button>` : ''}${toAgent ? `
                <button type="button" class="link-button person-research-agent" data-conflict="${esc(id)}" data-do="agent" data-focus="link-agent"${showcaseOffAttrs('conflict-agent', r.leaveToAgent)}
                    aria-label="${esc(`${r.leaveToAgent}, ${r.aiBadge}, ${r.opensInResearchSr}`)}">${researchActionLabel(r.leaveToAgent, researchLinkMark('conflict', { conflictDo: 'agent' }), { sr: false })}</button>` : ''}
            </div>` : '';

        return `
            <div class="person-research-conflict prc" data-conflict-card="${esc(id)}" data-state="${view.row}" tabindex="-1">
                <div class="person-research-conflict-head">
                    <span class="person-research-fact">${esc(title)}</span>
                    ${tag}${review ? reviewTagHtml() : ''}
                </div>
                ${kindLine}${notice}${body}${review ? `
                <p class="person-research-review-note">${esc(c.status === 'decided' ? r.review.reviewNoteDecided : r.review.reviewNote)}</p>` : ''}${links}
            </div>`;
    },

    /**
     * Draw the cards of a conflict (all, without an id) in the open dialog
     * again from their state and the data now; the keyboard stays on the same
     * control, else on the card.
     */
    refreshResearchConflictCards(conflictId?: string): void {
        // The panel by the edit form's field shows the same state, and its row in Awaiting action (B091).
        this.refreshResearchConflictPanel();
        if (conflictId) this.waitingConflictChanged(conflictId);
        const dialog = document.getElementById(DIALOG_ID);
        if (!dialog) return;
        const personId = dialog.dataset.person as PersonId | undefined;
        if (!personId) return;
        // A decided conflict marked for review is a card of its own (person-research-ui.ts), drawn again here too.
        // A conflict of the sources (spec 177): its card or its folded table, both by data-claims-card.
        // A decided row too: its offer to correct the person's fact (spec 196 K1.2).
        // A decided row whose conflict is open again (a correction answered "open again", its version taken) cannot
        // become the open conflict's card in place: the dialog is drawn again, at it (spec 196 K1.2 §4 f).
        const reopened = [...dialog.querySelectorAll<HTMLElement>('[data-decided]')].find(row => (!conflictId || row.dataset.decided === conflictId)
            && this.researchConflictsShown(personId).find(x => researchConflictRef(x.id) === row.dataset.decided)?.status === 'open');
        if (reopened) {
            this.showPersonResearchDialog(personId, { conflict: reopened.dataset.decided });
            return;
        }
        // A conflict that came while the dialog is open (just sent, or its version just read) has no card yet: the
        // dialog is drawn again with it, the reader's place, the keyboard and what was typed staying.
        const had = new Set((dialog.dataset.openConflicts ?? '').split(' '));
        if (openConflictRefs(this.researchConflictsShown(personId)).split(' ').some(id => id && !had.has(id))) {
            const top = dialog.querySelector<HTMLElement>('.modal-content')?.scrollTop ?? 0;
            const at = dialog.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
            const card = at?.closest<HTMLElement>('[data-conflict-card]')?.dataset.conflictCard;
            const key = at?.dataset.focus;
            const caret = at instanceof HTMLTextAreaElement ? [at.selectionStart, at.selectionEnd] as const : null;
            this.showPersonResearchDialog(personId);
            const next = document.getElementById(DIALOG_ID);
            const back = card && key ? next?.querySelector<HTMLElement>(`[data-conflict-card="${CSS.escape(card)}"] [data-focus="${key}"]:not(:disabled)`) : null;
            back?.focus({ preventScroll: true });
            if (caret && back instanceof HTMLTextAreaElement) back.setSelectionRange(caret[0], caret[1]);
            const scroller = next?.querySelector<HTMLElement>('.modal-content');
            if (scroller) scroller.scrollTop = top;
            return;
        }
        const sel = conflictId
            ? `[data-conflict-card="${CSS.escape(conflictId)}"], [data-review-card="${CSS.escape(conflictId)}"], [data-claims-card="${CSS.escape(conflictId)}"], [data-decided="${CSS.escape(conflictId)}"]`
            : '[data-conflict-card], [data-review-card], [data-claims-card], [data-decided]';
        dialog.querySelectorAll<HTMLElement>(sel).forEach(card => {
            const id = card.dataset.conflictCard ?? card.dataset.reviewCard ?? card.dataset.claimsCard ?? card.dataset.decided!;
            const c = this.researchConflictsShown(personId).find(x => researchConflictRef(x.id) === id);
            const focused = card.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
            const focusKey = focused?.dataset.focus ?? '';
            // The reason being typed: its caret stays where it was.
            const caret = focused instanceof HTMLTextAreaElement || (focused instanceof HTMLInputElement && focused.type === 'text')
                ? [focused.selectionStart ?? 0, focused.selectionEnd ?? 0] as const : null;
            const html = c && card.dataset.claimsCard !== undefined && this.researchClaimsShowsCard(personId, c)
                ? this.researchClaimsConflictHtml(personId, c).trim()
                : c && card.dataset.claimsCard !== undefined && c.status === 'open'
                    ? this.researchClaimsFoldedHtml(personId, c).trim()
                : c && (this.researchConflictDecidable(c, DataManager.getPerson(personId)) || this.researchConflictCardState(id))
                ? this.researchConflictCardHtml(personId, c).trim()
                // Folded: today's decided row (a card while marked for review), as the data say it now.
                : c?.status === 'decided' ? this.researchConflictDecidedHtml(personId, c).trim() : '';
            if (html && drawn.get(card) === html) return;
            const tmp = document.createElement('div');
            tmp.innerHTML = html;
            const next = tmp.firstElementChild as HTMLElement | null;
            if (next && card.classList.contains('prc--highlight')) next.classList.add('prc--highlight');
            // The same card as drawn with the dialog: kept (a reader's place, the keyboard and the
            // layout stay; a redraw for nothing would only swap the node under them).
            if (next && sameCard(next, card)) {
                drawn.set(card, html);
                return;
            }
            // The reader's place stays: Safari (a radio tapped focuses the card, which is then swapped) scrolled the
            // dialog by the card's height when the focused card was replaced.
            const scroller = card.closest<HTMLElement>('.modal-content');
            const place = scroller?.scrollTop;
            if (next) {
                drawn.set(next, html);
                card.replaceWith(next);
                growDecideReasons(next);
                if (next.dataset.claimsCard !== undefined) this.researchClaimsMeasure(next.parentElement ?? next);
            } else {
                card.remove();
            }
            if (focused) {
                const target = next && focusKey ? next.querySelector<HTMLElement>(`[data-focus="${focusKey}"]:not(:disabled)`) : null;
                // Not decidable from the app: the choice asked is off, the keyboard on the way that is left.
                const left = next?.dataset.state === 'noEdit' ? next.querySelector<HTMLElement>('[data-focus="notice"]') : null;
                (target ?? left ?? next ?? dialog.querySelector<HTMLElement>('#person-research-close'))?.focus({ preventScroll: true });
                if (caret && (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement)) target.setSelectionRange(caret[0], caret[1]);
            }
            if (next && scroller && place !== undefined && scroller.scrollTop !== place) scroller.scrollTop = place;
        });
    },

    /**
     * Decide a conflict by a side through the research's bridge: the card
     * deciding (a second ask meanwhile does nothing), then the answer.
     */
    async decideResearchConflict(personId: PersonId, conflictId: string, take: ResearchConflictTake, note = ''): Promise<void> {
        // A window of its own (no bridge here): the edit form's panel leads to the conflict's card in the main
        // window, decided there through its bridge (the main window forward).
        const main = satMainForward();
        if (main) {
            this.closeResearchConflictPanel({ focus: false });
            main.run('person-research', personResearchArgs(personId, { conflict: conflictId }), true);
            return;
        }
        if (this.researchConflictCardState(conflictId)?.kind === 'busy') return;
        const c = this.researchConflictsShown(personId).find(x => researchConflictRef(x.id) === conflictId);
        if (!c) return;
        // Deleting a person (spec 174 U4 §2): only once confirmed here — the research is told so (confirm: remove).
        const removes = conflictShape(c, this.researchConflictGone(c)) === 'person' && personConflictTake('remove', personConflictSides(c)) === take;
        if (removes) {
            const k = strings.conflict;
            const p = DataManager.getPerson(personId);
            const name = p ? shieldedName(p, conflictShield()) : '';
            const ok = await this.showConfirm(k.deletePersonAsk(name), k.deletePerson, { confirmLabel: k.deletePerson, variant: 'danger' });
            if (!ok || this.researchConflictCardState(conflictId)?.kind === 'busy') return;
        }
        const values = this.researchConflictDecidedValues(c);
        const back = take === 'user' && this.researchConflictBackHere(personId, c);
        const treeId = DataManager.getCurrentTreeId();
        const reasoning = note.trim();
        this.setResearchConflictCardState(conflictId, { kind: 'busy', take, ...(reasoning ? { note } : {}) });
        const result = await this.postDecide('conflict', conflictId, { take, ...(reasoning ? { reasoning } : {}), ...(removes ? { confirm: 'remove' as const } : {}) },
            { ownHead: !back && decisionKeepsTree(c, take, this.researchConflictGone(c)) });
        try {
            // Another tree opened meanwhile: its cards are not this one's; this one's card is open again.
            if (DataManager.getCurrentTreeId() !== treeId) {
                cardStates.delete(`${treeId ?? ''}|${conflictId}`);
                return;
            }
            await this.researchConflictDecideAnswered(personId, c, take, values, result, back);
        } finally {
            // Its version loaded or left for later: from now on said as any (K1.5: never "newer" while it loads).
            if (result.ok) this.researchDecideLoadEnd(result.head);
        }
    },

    /**
     * The bridge answered a decision: the card's state from its answer; a
     * conflict decided (here, elsewhere, or gone there) stops counting at
     * once (researchConflictSettle) — before any version loads, so the
     * loaded one's decided conflict shows as such — then what follows
     * (researchConflictAfterAnswer).
     */
    async researchConflictDecideAnswered(personId: PersonId, c: ResearchConflict, take: ResearchConflictTake,
        values: ConflictDecidedValues, result: DecideResult, back = false): Promise<void> {
        const id = researchConflictRef(c.id) ?? '';
        // The reason asked with it (kept for "Try again" and for a decision made meanwhile elsewhere).
        const asked = conflictDraftOf(cardStates.get(stateKey(id)));
        askedConflicts.set(stateKey(id), c);
        let state: ConflictCardState;
        if (result.ok) {
            const decided = result.take ?? take;
            state = decided === 'user' ? { kind: 'kept', at: Date.now(), values } : { kind: 'taken', at: Date.now(), values };
        } else if (result.code === 'conflict.decided') {
            const how = result.decided;
            const by: ConflictDecidedBy | undefined = how && (how.by || how.at)
                ? { by: how.by, at: how.at, ...(how.device?.name ? { device: how.device.name } : {}) } : undefined;
            state = { kind: 'elsewhere', resolution: result.resolution ?? '', ...(result.take ? { take: result.take } : {}), values,
                ...(asked.note.trim() ? { note: asked.note.trim() } : {}), ...(by ? { decided: by } : {}) };
        } else if (result.code === 'conflict.none') {
            state = { kind: 'gone' };
        } else if (result.code === 'unpaired') {
            // The research forgot this page's pairing (401; forgotten here too): nothing was sent — the choice and
            // the reason wait on the card, which offers to pair again (spec 174 U4 §7).
            cardStates.set(stateKey(id), { kind: 'draft', take, note: asked.note });
            this.setResearchConflictPairStep(id, { step: 'lost' });
            if (!this.researchConflictCardInSight(id)) {
                this.showToast(strings.conflict.pairLost, 6000,
                    { action: { label: strings.conflict.show, run: () => this.showPersonResearchDialog(personId, { conflict: id }) } });
            }
            return;
        } else {
            // Not decidable by a side (422 conflict.no-edit) and refused by the research (422 conflict.refused: its
            // words, why) have their own states; any other answer reads as none.
            state = { kind: 'error', take, error: result.code === 'busy' ? 'busy' : result.code === 'locked' ? 'locked'
                : result.code === 'conflict.no-edit' ? 'noEdit' : result.code === 'conflict.refused' ? 'refused' : 'network',
                ...(asked.note ? { note: asked.note } : {}),
                ...(result.code === 'conflict.refused' ? { ...(result.reason ? { reason: result.reason } : {}), ...(result.reasonCode ? { reasonCode: result.reasonCode } : {}) } : {}) };
        }
        this.setResearchConflictCardState(id, state);
        const treeId = DataManager.getCurrentTreeId();
        if (treeId && (result.ok || result.code === 'conflict.decided' || result.code === 'conflict.none')) {
            await this.researchConflictSettle(treeId, id);
        }
        await this.researchConflictAfterAnswer(personId, c, take, result, back);
    },

    /**
     * Decided for the research's value (here or elsewhere): the value comes
     * only by loading the research's version — quietly when it changes
     * nothing here but the decided values (a backup first), else through the
     * Load dialog with what was decided first. Loaded: the card says the
     * value it had here (`loaded`); "Later", or the version not readable:
     * `takenPending`, its "Load" asks again. Resolves how it went.
     */
    async researchConflictTaken(personId: PersonId, c: ResearchConflict, values: ConflictDecidedValues): Promise<'quiet' | 'asked' | 'later'> {
        const id = researchConflictRef(c.id) ?? '';
        const ctx = this.researchSyncLink();
        if (!ctx) return 'later';
        const { treeId, link } = ctx;
        const from = this.researchConflictValueNow(personId, c);
        const later = (): 'later' => {
            if (DataManager.getCurrentTreeId() === treeId) {
                this.setResearchConflictCardState(id, { kind: 'takenPending', values, base: TreeManager.getTreeMetadata(treeId)?.research?.head ?? '' });
            }
            return 'later';
        };
        // The research's version is loaded here: its progress toast, the edits waiting (waiting buttons §2.3).
        if (currentTreeLoad()) return later();
        const load = startTreeLoad({ treeId });
        try {
            return await this.researchConflictTakenLoad(personId, c, values, id, from, later, load);
        } finally {
            load.done();
        }
    },

    async researchConflictTakenLoad(personId: PersonId, c: ResearchConflict, values: ConflictDecidedValues, id: string,
        from: ReturnType<typeof this.researchConflictValueNow>, later: () => 'later', load: TreeLoadRun): Promise<'quiet' | 'asked' | 'later'> {
        const ctx = this.researchSyncLink();
        if (!ctx) return 'later';
        const { treeId, link } = ctx;
        const version = await this.researchVersionRead(true, load);
        if (!version || DataManager.getCurrentTreeId() !== treeId) return later();
        const here = DataManager.getData();
        const there = this.researchVersionAsLoaded(version.data);
        const decided = this.researchConflictsTakenFacts(id, c);
        const quiet = otherLoadChanges(diffValues(here, there), decided) === 0
            && this.researchReturning(there).length <= (this.researchConflictGone(c) ? 1 : 0);
        if (!quiet) {
            const st = researchAutoState(treeId);
            const nw = st.notWritten && link.sent?.state === 'written' && st.notWritten.fingerprint === link.sent.fingerprint
                ? st.notWritten.items.length + st.notWritten.unexplained : 0;
            const answer = await this.askResearchLoad(TreeManager.getTreeMetadata(treeId)?.name ?? '', researchDateLabel(version.header.date, version.header.asOf), here, there, {
                off: researchSendMode(link) === 'off', notWritten: nw,
                decided: { intro: strings.conflict.loadIntro(said(values.research)), later: strings.conflict.loadLater(said(from)), rows: r => isDecidedRow(r, decided) },
            });
            if (!answer || DataManager.getCurrentTreeId() !== treeId) return later();
        }
        if (!await this.ensureLocalUnlocked()) return later();
        // Loading now: no longer left for later (the load's own redraw keeps the card).
        if (this.researchConflictCardState(id)?.kind === 'takenPending') cardStates.set(stateKey(id), { kind: 'taken', at: Date.now(), values });
        const done = await this.applyResearch(version.data, version.header, { force: true, quiet, ...(version.header.head ? { head: version.header.head } : {}) });
        if (done !== treeId) return later();
        const state = this.researchConflictCardState(id);
        if (state?.kind === 'taken' || state?.kind === 'elsewhere') this.setResearchConflictCardState(id, { ...state, loaded: { from } });
        else this.setResearchConflictCardState(id, { kind: 'taken', at: Date.now(), values, loaded: { from } });
        // An edit form open meanwhile shows the value loaded.
        this.syncPersonFormWithData();
        return quiet ? 'quiet' : 'asked';
    },

    /**
     * Put back a family tree's value (spec 066 §3 "Revert"): `personId` the
     * person whose fact it is (a couple's fact: either partner, with
     * `partnershipId`), `fact` its key (name, sex, birth, death, marriage,
     * divorce, event:<id>), `ref` the earlier value's `_REF`
     * (researchOrigins[fact].was.ref), `part` one part (none: every part
     * changed). Written (or nothing left to put back): the research's version
     * loads quietly when it changes nothing here but that fact (a backup
     * first), else it waits as any newer version (`loaded: 'later'`).
     */
    async researchRevertFact(personId: PersonId, fact: string, ref: string, part?: FactPart,
        partnershipId?: PartnershipId): Promise<RevertResult & { loaded?: 'quiet' | 'later' }> {
        const ctx = this.researchSyncLink();
        const person = DataManager.getPerson(personId);
        const refn = researchPersonRef(person?.refn);
        if (!ctx) return { kind: 'noBridge' };
        if (!person || !refn) return { kind: 'error', status: 0, code: 'invalid', reason: '' };
        const { treeId } = ctx;
        const result = await this.postRevert({ person: refn, ref, ...(part ? { part } : {}) });
        if (result.kind !== 'ok' && result.kind !== 'nothing') return result;
        const holder = partnershipId ? DataManager.getData().partnerships[partnershipId] : person;
        const version = await this.researchVersionRead(true);
        if (!holder || !version || DataManager.getCurrentTreeId() !== treeId) return { ...result, loaded: 'later' };
        const here = DataManager.getData();
        const there = this.researchVersionAsLoaded(version.data);
        if (otherRevertChanges(diffValues(here, there), revertedFact(holder, fact)) !== 0) return { ...result, loaded: 'later' };
        if (!await this.ensureLocalUnlocked()) return { ...result, loaded: 'later' };
        const head = version.header.head || (result.kind === 'ok' ? result.head : '');
        const done = await this.applyResearch(version.data, version.header, { force: true, quiet: true, ...(head ? { head } : {}) });
        if (done !== treeId) return { ...result, loaded: 'later' };
        this.syncPersonFormWithData();
        return { ...result, loaded: 'quiet' };
    },

    /**
     * Decided for the app's value: the research wrote it and moved on. The
     * tree as it was sent (or as loaded) and the new version overwriting
     * nothing here: that version is taken quietly, as after a written send
     * (a backup first). Else nothing loads — it waits as any newer version
     * (or, its head taken as the tree's own, nothing newer is said).
     * `back`: whose deleted value a load brought back here before it was decided — in the tree just as loaded it
     * goes with that version, when nothing but that person's values changes.
     */
    async researchConflictKeptLoad(head: string, taken = false, back: PersonId | null = null): Promise<void> {
        const ctx = this.researchSyncLink();
        // `taken`: the decision's head is the tree's own already (postDecide): its version still brings the record decided.
        if (!ctx || !head || (!taken && head === (ctx.link.head ?? ''))) return;
        const { treeId, link } = ctx;
        const fps = this.researchSyncFingerprints(treeId, link);
        if (!fps.matchesBase && fps.current !== link.sent?.fingerprint) return;
        const version = await this.researchVersionRead(true);
        if (!version || DataManager.getCurrentTreeId() !== treeId) return;
        const there = this.researchVersionAsLoaded(version.data);
        // Something deleted here it still has (another question open) comes back only when asked for.
        const { rows } = diffValues(DataManager.getData(), there);
        if (rows.length > 0 && !(back && fps.matchesBase && rows.every(r => r.personId === back))) return;
        if (this.researchReturning(there).length) return;
        if (!await this.ensureLocalUnlocked()) return;
        await this.applyResearch(version.data, version.header, { force: true, quiet: true, head: version.header.head || head });
    },

    /**
     * After every answer of the bridge (the card's state set, the conflict
     * settled): the research's version where the decision brings it, the
     * notice (DEV §7: decided, already decided — with the value that holds —,
     * or, when the card is not in sight, that it could not be decided with
     * "Show"), and the decided card folding into the decided row later.
     */
    async researchConflictAfterAnswer(personId: PersonId, c: ResearchConflict, take: ResearchConflictTake, result: DecideResult, back = false): Promise<void> {
        const id = researchConflictRef(c.id) ?? '';
        const k = strings.conflict;
        const state = this.researchConflictCardState(id);
        const values = state && 'values' in state ? state.values : this.researchConflictDecidedValues(c);
        if (state?.kind === 'kept') {
            await this.researchConflictKeptLoad(result.ok ? result.head : '', result.ok && !back && decisionKeepsTree(c, take, this.researchConflictGone(c)), back ? personId : null);
            this.showToast(k.decidedToast(said(values.user)), 6000);
        } else if (state?.kind === 'taken') {
            if (await this.researchConflictTaken(personId, c, values) === 'quiet') this.showToast(k.decidedToast(said(values.research)), 6000);
        } else if (state?.kind === 'elsewhere') {
            const decision = state.resolution || (state.take ? said(state.take === 'user' ? values.user : values.research) : '');
            this.showToast(k.alreadyDecided(decision), 6000);
            if (state.take === 'research') await this.researchConflictTaken(personId, c, values);
        } else if (state?.kind === 'error' && !this.researchConflictCardInSight(id)) {
            this.showToast(state.error === 'noEdit' ? k.noEdit : k.errToast, 6000,
                { action: { label: k.show, run: () => this.showPersonResearchDialog(personId, { conflict: id }) } });
        }
        this.researchConflictFoldLater(id);
    },

    /** The card of a conflict is in the open dialog, or its panel by the edit form's field is open. */
    researchConflictCardInSight(conflictId: string): boolean {
        return this.isResearchConflictPanelOpen(conflictId)
            || !!document.getElementById(DIALOG_ID)?.querySelector(`[data-conflict-card="${CSS.escape(conflictId)}"], [data-claims-card="${CSS.escape(conflictId)}"]`);
    },

    /** A decided card whose value is here (or never comes by a load) folds into the decided row after a while. */
    researchConflictFoldLater(conflictId: string): void {
        const state = this.researchConflictCardState(conflictId);
        if (!state || !this.researchConflictFoldsSoon(state)) return;
        const key = stateKey(conflictId);
        setTimeout(() => {
            if (cardStates.get(key) !== state) return;
            cardStates.delete(key);
            askedConflicts.delete(key);
            this.refreshResearchConflictCards(conflictId);
        }, DECIDED_CARD_MS);
    },

    /** A decided card done (nothing more to load for it): it folds, and the dialog closing ends it. */
    researchConflictCardFolds(state: ConflictCardState): boolean {
        return state.kind === 'kept' || (state.kind === 'taken' && !!state.loaded)
            || (state.kind === 'elsewhere' && (state.take !== 'research' || !!state.loaded))
            || state.kind === 'claimed' || state.kind === 'claimsElsewhere';
    },

    /** A decided card folds after a while — not one with a reason left unsent (its "Copy the reason" stays till closed). */
    researchConflictFoldsSoon(state: ConflictCardState): boolean {
        return this.researchConflictCardFolds(state) && !((state.kind === 'elsewhere' || state.kind === 'claimsElsewhere') && state.note);
    },

    /** The dialog closed: the decided cards of this tree are done (opened again, the data say it). */
    researchConflictCardsClosed(): void {
        const prefix = `${DataManager.getCurrentTreeId() ?? ''}|`;
        for (const [key, state] of [...cardStates]) {
            if (!key.startsWith(prefix) || !this.researchConflictCardFolds(state)) continue;
            cardStates.delete(key);
            askedConflicts.delete(key);
        }
        // A pairing not finished on a card ends with it (the research's code expires by itself).
        for (const key of [...pairSteps.keys()]) if (key.startsWith(prefix)) pairSteps.delete(key);
        // The offers to correct the person's fact (spec 196 K1.2): opened again, the data say it.
        for (const key of [...fixStates.keys()]) if (key.startsWith(prefix)) fixStates.delete(key);
        for (const key of [...fixOffers.keys()]) if (key.startsWith(prefix)) fixOffers.delete(key);
        // A conflict of the sources: what was opened by "Decide" (spec 177 §1).
        this.researchClaimsClosed();
    },

    /**
     * The conflicts whose values a load brings as decided: this one and those
     * decided for the research's value in this page and not loaded yet — at
     * the people they are shown at (a couple's conflict at both partners).
     */
    researchConflictsTakenFacts(conflictId: string, c: ResearchConflict): DecidedFact[] {
        const persons = Object.keys(DataManager.getData().persons) as PersonId[];
        const treeId = DataManager.getCurrentTreeId();
        const held = treeId ? this.researchHeld(treeId) : null;
        const found = new Map<string, { conflict: ResearchConflict; persons: string[] }>();
        for (const pid of persons) {
            const own = DataManager.getPerson(pid)?.research?.conflicts ?? [];
            for (const x of [...own, ...(held?.persons[pid] ?? [])]) {
                const ref = researchConflictRef(x.id);
                if (!ref) continue;
                const st = ref === conflictId ? null : this.researchConflictCardState(ref);
                if (ref !== conflictId && st?.kind !== 'takenPending' && !(st?.kind === 'taken' && !st.loaded)) continue;
                const entry = found.get(ref) ?? { conflict: ref === conflictId ? c : x, persons: [] };
                if (!entry.persons.includes(pid)) entry.persons.push(pid);
                found.set(ref, entry);
            }
        }
        if (!found.has(conflictId)) found.set(conflictId, { conflict: c, persons: [] });
        return [...found.values()].map(e => ({ persons: e.persons, fact: e.conflict.fact, scope: conflictScope(e.conflict) }));
    },

    /**
     * The sentence under "Take the research's value": what loading its
     * version brings besides this value, when read (the version read once
     * per head, quietly — the cards follow); not known: the plain sentence.
     * A conflict between two devices' sends names the edit taken by its device.
     */
    researchConflictTakeNote(c: ResearchConflict, devices?: ConflictDeviceWords | null): string {
        const k = strings.conflict;
        const plain = devices ? k.takeNoteFrom(devices.research) : k.takeNote;
        const ctx = this.researchSyncLink();
        const mode = this.researchConflictDecideMode();
        if (!ctx || (mode !== 'here' && mode !== 'device')) return plain;
        const key = this.researchVersionKey();
        if (versionRead?.key !== key) {
            if (key !== versionFailed && versionAsk?.key !== key) {
                void this.researchVersionRead(false).then(v => { if (v) this.refreshResearchConflictCards(); });
            }
            return plain;
        }
        const id = researchConflictRef(c.id) ?? '';
        const facts = this.researchConflictsTakenFacts(id, c);
        // Counted once per version, state of the tree and decided facts (the cards are drawn often).
        const memoKey = `${versionRead.key}|${this.researchSyncFingerprints(ctx.treeId, ctx.link).current}|${JSON.stringify(facts)}`;
        let n = takeCounts.get(id)?.key === memoKey ? takeCounts.get(id)!.n : -1;
        if (n < 0) {
            n = otherLoadChanges(diffValues(DataManager.getData(), this.researchVersionAsLoaded(versionRead.data)), facts);
            takeCounts.set(id, { key: memoKey, n });
        }
        return n > 0 ? (devices ? k.takeNoteMoreFrom(devices.research, n) : k.takeNoteMore(n)) : plain;
    },

    /** The active research and the head its bridge says it has ('' = not said). */
    researchVersionKey(): string {
        const ctx = this.researchSyncLink();
        if (!ctx) return '';
        return `${ctx.link.id}|${this.researchStatusOf(ctx.link.id)?.head || storedResearchBridge(ctx.link.id)?.head || ''}`;
    },

    /**
     * The research's version from its bridge (tree.ged), not loaded; `fresh`:
     * asked now (after a decision), else the one read for this head. Null:
     * no bridge, no answer, or not this tree's research.
     */
    async researchVersionRead(fresh: boolean, load?: TreeLoadRun): Promise<ResearchVersion | null> {
        const ctx = this.researchSyncLink();
        const bridge = ctx ? parseLiveBridge(storedResearchBridge(ctx.link.id)?.base) : null;
        if (!ctx || !bridge) return null;
        const key = this.researchVersionKey();
        if (!fresh && versionRead?.key === key) return versionRead;
        if (!fresh && versionAsk?.key === key) return versionAsk.job;
        const researchId = ctx.link.id;
        const job = (async (): Promise<ResearchVersion | null> => {
            try {
                const { text, images, media } = await readResearchTreeFile(bridge.ged, this.researchStatusOf(researchId)?.features, load?.watch);
                const header = readResearchHeader(text);
                if (!header.isStromResearch || header.treeId !== researchId) return null;
                if (load) await load.processing(countGedcomPersons(text));
                return { key: header.head ? `${researchId}|${header.head}` : key, data: convertToStrom(parseGedcom(text), { images }).data,
                    header: { ...header, ...(media ? { appMedia: true as const } : {}) } };
            } catch {
                return null;
            }
        })();
        versionAsk = { key, job };
        const got = await job;
        if (versionAsk?.job === job) versionAsk = null;
        if (got) versionRead = got;
        else if (!fresh) versionFailed = key;
        return got;
    },

    /** The research's version as a load puts it over this tree: titles it never got and unsent notes of sources kept, this tree's ids. */
    researchVersionAsLoaded(data: StromData): StromData {
        const link = this.researchSyncLink()?.link;
        const here = DataManager.getData();
        const features = link ? this.researchStatusOf(link.id)?.features : null;
        return stabilizeIds(keepTreeOwn(data, here, features, researchHasTitles(link, features), this.researchNotesBaseNow()), here);
    },

    /** A card's notice action: try the same side again, send the tree, load the research's version, decide in the research. */
    researchConflictNoticeAction(personId: PersonId, conflictId: string, action: string): void {
        const state = this.researchConflictCardState(conflictId);
        if (action === 'retry' && state?.kind === 'error' && state.error !== 'noEdit') {
            void this.decideResearchConflict(personId, conflictId, state.take, state.note ?? '');
        } else if (action === 'decide') {
            // Not decidable from the app: into the research at the conflict, without a side.
            const url = this.activeResearchLink('conflict', { conflict: conflictId, conflictDo: 'decide' });
            if (url) this.launchResearchLink(url, 'terminal');
        } else if (action === 'send') {
            // Today's send; the cards follow when the research has it (refreshResearchSyncUi).
            void this.researchSendNow().then(() => this.refreshResearchConflictCards(conflictId));
        } else if (action === 'load') {
            const c = this.researchConflictsShown(personId).find(x => researchConflictRef(x.id) === conflictId);
            if (state?.kind !== 'takenPending' || !c) {
                void this.researchLoadNewer({}, activatedElement());
                return;
            }
            // Left for later: the same load as right after the decision (quietly, or the Load dialog).
            void this.researchConflictTaken(personId, c, state.values).then(how => {
                if (how === 'quiet') this.showToast(strings.conflict.decidedToast(said(state.values.research)), 6000);
                this.researchConflictFoldLater(conflictId);
            });
        }
    },
});
