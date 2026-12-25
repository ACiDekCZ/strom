/**
 * A conflict of an edit made in the app (`kind: conflict` with `take`) decided
 * in its row of Awaiting action (B091): both sides and the two choices, the
 * same element in the overview, the panel and the Table view's bubble. The
 * decision goes the way the card in "What the research knows" goes
 * (decideResearchConflict, postDecide) and shares its state, so a card and a
 * row never say two things. Through the bridge: no mark (CLAUDE.md).
 *
 * The overview's own window has no tree and no bridge: it draws the states
 * the main window sends (`extras.waitingWays`, `extras.conflictRows`) and
 * asks it to decide (`waiting-decide`).
 */

import { strings } from '../strings.js';
import { DataManager } from '../data.js';
import { LiveWaiting, researchConflictRef, researchLinkMark, type ResearchConflictTake } from '../research-link.js';
import type { ConflictCardState } from '../research-conflict-card.js';
import type { DecideResult } from '../research-decide.js';
import type { PersonId, ResearchConflict } from '../types.js';
import { conflictSidesSaid, waitingConflictPersonName } from '../conflict-devices.js';
import { conflictShield, shieldedName } from './conflict-decide-ui.js';
import { conflictValueSaid as said } from './person-research-ui.js';
import { personByRefn } from './research-offline-ui.js';
import { busyStatusEl } from './busy.js';
import { setResearchActionLabel } from './research-open-mark.js';
import { el, liveSession, researchSession } from './research-ui.js';
import { isWaitingLink, type WaitingWay } from '../waiting-way.js';
import { overviewChanged } from '../windows/overview-window.js';
import type { UIClass } from './index.js';

/** What a row says of its decision: being written, not gone through (why; `retry`: the same choice again). */
export interface ConflictRowState {
    busy?: true;
    error?: { text: string; take?: ResearchConflictTake };
    /** The next step shows in the main window (pairing, deleting a person, an edit to send first). */
    main?: true;
}
/** How a decision asked from the overview's own window ended. */
export interface ConflictRowAnswer { ok: boolean; gone?: boolean; said: string }

/** Conflicts decided here (or found decided): hidden while a status read before still lists them. By tree and item. */
const answered = new Set<string>();
/** Who waits for a decision's outcome (the overview's own window), by tree and item. */
const outcomes = new Map<string, Array<(a: ConflictRowAnswer) => void>>();

const keyOf = (id: string): string => `${DataManager.getCurrentTreeId() ?? ''}|${id}`;

/** The two choices of a conflict in its words: a value, a person, something deleted here, an older window's value. */
export function conflictChoices(w: Pick<LiveWaiting, 'conflict'>): Array<{ take: ResearchConflictTake; label: string }> {
    const k = strings.conflict;
    const c = w.conflict;
    if (c?.gone) return [{ take: 'user', label: k.goneRemove }, { take: 'research', label: k.goneKeep }];
    if (c?.older) return [{ take: 'user', label: k.olderTake }, { take: 'research', label: k.olderKeep }];
    if (c && c.fact.trim().toUpperCase() === 'PERSON') {
        const remove = conflictRemoves(w);
        if (remove) return [{ take: remove === 'user' ? 'research' : 'user', label: k.keepPerson }, { take: remove, label: k.deletePerson }];
    }
    return [{ take: 'user', label: k.decideKeep }, { take: 'research', label: k.decideTake }];
}

/** The side that deletes the person (null: no such conflict). */
export function conflictRemoves(w: Pick<LiveWaiting, 'conflict'>): ResearchConflictTake | null {
    const c = w.conflict;
    if (!c || c.gone || c.fact.trim().toUpperCase() !== 'PERSON' || !c.sides) return null;
    return c.sides.user === c.sides.research ? null : c.sides.user === 'remove' ? 'user' : 'research';
}

/** Why a decision did not go through, in the card's words. */
function errorText(state: Extract<ConflictCardState, { kind: 'error' }>): string {
    const k = strings.conflict;
    if (state.error === 'refused') return k.notPossible((state.reasonCode && k.refused[state.reasonCode]) || state.reason || k.refusedPlain);
    return state.error === 'busy' ? k.errBusy : state.error === 'locked' ? k.errLocked : state.error === 'noEdit' ? k.noEdit : k.errNet;
}

export const waitingDecideMethods = {
    /** A new status's waiting items: a conflict decided here stays hidden while a status read before still lists it. */
    withoutConflictAnswers(items: LiveWaiting[]): LiveWaiting[] {
        const there = new Set(items.filter(w => w.kind === 'conflict').map(w => keyOf(w.id)));
        const prefix = keyOf('');
        for (const key of [...answered]) if (key.startsWith(prefix) && !there.has(key)) answered.delete(key);
        return answered.size ? items.filter(w => w.kind !== 'conflict' || !answered.has(keyOf(w.id))) : items;
    },

    /** The tree's conflict an item asks about, with its person (null: the tree does not have it yet). */
    waitingConflictInTree(this: UIClass, w: LiveWaiting): { personId: PersonId; c: ResearchConflict } | null {
        const id = researchConflictRef(w.id);
        const person = personByRefn(w.person);
        const c = id && person ? this.researchConflictsShown(person.id).find(x => researchConflictRef(x.id) === id) : undefined;
        return person && c ? { personId: person.id, c } : null;
    },

    /** What the row of a conflict says of its decision now (undefined: nothing). */
    waitingConflictRow(this: UIClass, w: LiveWaiting): ConflictRowState | undefined {
        const id = researchConflictRef(w.id);
        if (!id) return undefined;
        const state = this.researchConflictCardState(id);
        const rid = this.activeResearchId();
        // Several being written at once: this one's choice waits too.
        if (state?.kind === 'busy' || (rid && this.decideBulkRunning(rid))) return { busy: true };
        const at = this.waitingConflictInTree(w);
        const main = this.researchDecideMode('conflict') === 'pair' || !!conflictRemoves(w) || (!!at && this.researchConflictSendFirst(at.personId, at.c));
        if (state?.kind === 'error') {
            // One the research cannot decide from the app, or refused: the same choice again would end the same.
            const again = state.error !== 'noEdit' && state.error !== 'refused';
            return { error: { text: errorText(state), ...(again ? { take: state.take } : {}) }, ...(main ? { main: true as const } : {}) };
        }
        return main ? { main: true } : undefined;
    },

    /**
     * The two choices of a conflict in its row, with what becomes of the
     * decision. `sides`: both values too (where the row does not say them).
     */
    waitingConflictChoiceEl(this: UIClass, w: LiveWaiting, opts: { sides?: boolean } = {}): HTMLElement {
        const k = strings.conflict;
        const state = this.waitingConflictRow(w);
        const box = el('div', 'waiting-choice');
        box.dataset.conflict = w.id;
        if (state?.busy) box.setAttribute('aria-busy', 'true');
        if (opts.sides && w.conflict?.values) box.appendChild(el('span', 'waiting-choice__sides', conflictSidesSaid(w.conflict, w.conflict.values)));
        const acts = box.appendChild(el('div', 'waiting-choice__acts'));
        const button = (label: string, take: ResearchConflictTake, cls: string, focus: string): HTMLButtonElement => {
            const btn = el('button', cls, label);
            btn.type = 'button';
            btn.dataset.take = take;
            btn.dataset.action = 'decide';
            btn.dataset.write = 'bridge';
            btn.dataset.focusKey = `waiting-choice:${w.id}:${focus}`;
            // Not `disabled`: the keyboard stays on the choice while it is written.
            if (state?.busy) btn.setAttribute('aria-disabled', 'true');
            btn.onclick = (e) => {
                e.stopPropagation();
                if (btn.getAttribute('aria-disabled') === 'true') return;
                void this.decideWaitingConflict(w, take);
            };
            return btn;
        };
        for (const { take, label } of conflictChoices(w)) acts.appendChild(button(label, take, 'live-waiting-answer waiting-choice__btn', take));
        if (state?.busy) acts.appendChild(busyStatusEl(k.decideItemRunning));
        if (state?.error) {
            const line = box.appendChild(el('p', 'waiting-choice__error', state.error.text));
            line.setAttribute('role', 'alert');
            if (state.error.take) line.append(' ', button(k.retry, state.error.take, 'link-button waiting-choice__retry', 'retry'));
        }
        return box;
    },

    /**
     * Decide a conflict from its row. A browser not paired yet is paired
     * first; an edit not sent yet is sent from the conflict's card. A second
     * ask while one is written does nothing.
     */
    async decideWaitingConflict(this: UIClass, w: LiveWaiting, take: ResearchConflictTake): Promise<void> {
        const id = researchConflictRef(w.id);
        if (!id || this.waitingConflictRow(w)?.busy) return;
        const treeId = DataManager.getCurrentTreeId();
        const at = this.waitingConflictInTree(w);
        if (at && this.researchConflictSendFirst(at.personId, at.c)) {
            if (this.isResearchOverviewOpen() && matchMedia('(max-width: 640px)').matches) this.closeResearchOverview();
            this.showPersonResearchDialog(at.personId, { conflict: id });
            return;
        }
        if (this.researchDecideMode('conflict') === 'pair') {
            if (!await this.researchPairHereDialog() || DataManager.getCurrentTreeId() !== treeId) return;
        }
        if (!at) {
            await this.decideConflictUnseen(w, id, take);
            return;
        }
        await this.decideResearchConflict(at.personId, id, take);
        // Its row goes without a decision: said why (a card or the edit form's panel says nothing more).
        const after = this.researchConflictCardState(id);
        if (after?.kind === 'gone') this.showToast(this.waitingConflictSaid(after), 6000);
    },

    /** A conflict whose version is not in the tree yet (nothing here to compare with): written, then its version loaded. */
    async decideConflictUnseen(this: UIClass, w: LiveWaiting, id: string, take: ResearchConflictTake): Promise<void> {
        const k = strings.conflict;
        const removes = conflictRemoves(w) === take;
        const person = personByRefn(w.person);
        const name = person ? shieldedName(person, conflictShield()) : (w.conflict ? waitingConflictPersonName(w.conflict) : undefined) ?? w.person ?? '';
        if (removes) {
            const ok = await this.showConfirm(k.deletePersonAsk(name), k.deletePerson, { confirmLabel: k.deletePerson, variant: 'danger' });
            if (!ok || this.researchConflictCardState(id)?.kind === 'busy') return;
        }
        const treeId = DataManager.getCurrentTreeId();
        const shown = w.conflict?.values;
        const values = { user: shown?.user ?? '', research: shown?.research ?? '', source: '' };
        this.setResearchConflictCardState(id, { kind: 'busy', take });
        const result: DecideResult = await this.postDecide('conflict', id, { take, ...(removes ? { confirm: 'remove' as const } : {}) }, { ownHead: false });
        try {
            if (DataManager.getCurrentTreeId() !== treeId || !treeId) {
                this.researchConflictForget(treeId ?? '', id);
                return;
            }
            // The pairing no longer holds: nothing was sent, the choice stands and asks to pair again.
            if (!result.ok && result.code === 'unpaired') {
                this.setResearchConflictCardState(id, null);
                this.showToast(k.pairLost, 6000);
                return;
            }
            const taken = result.ok ? result.take ?? take : null;
            const elsewhere = !result.ok && result.code === 'conflict.decided';
            const state: ConflictCardState = taken ? { kind: taken === 'user' ? 'kept' : 'taken', at: Date.now(), values }
                : elsewhere ? { kind: 'elsewhere', resolution: result.resolution ?? '', ...(result.take ? { take: result.take } : {}), values }
                : !result.ok && result.code === 'conflict.none' ? { kind: 'gone' }
                : { kind: 'error', take, error: result.ok ? 'network' : result.code === 'busy' ? 'busy' : result.code === 'locked' ? 'locked'
                    : result.code === 'conflict.no-edit' ? 'noEdit' : result.code === 'conflict.refused' ? 'refused' : 'network',
                    ...(!result.ok && result.code === 'conflict.refused' ? { ...(result.reason ? { reason: result.reason } : {}), ...(result.reasonCode ? { reasonCode: result.reasonCode } : {}) } : {}) };
            this.setResearchConflictCardState(id, state);
            if (state.kind === 'error') return;
            await this.researchConflictSettle(treeId, id);
            this.showToast(this.waitingConflictSaid(state), 6000);
            const entry = this.decideWaitingEntry(w);
            if (state.kind !== 'gone' && entry) await this.decideBulkLoad('conflicts', [entry], state.kind === 'kept' ? 'keep' : 'take');
            this.refreshResearchConflictCards(id);
        } finally {
            if (result.ok) this.researchDecideLoadEnd(result.head);
        }
    },

    /** What a decided conflict says in a notice ('' while not decided). */
    waitingConflictSaid(state: ConflictCardState | undefined): string {
        const k = strings.conflict;
        if (state?.kind === 'kept') return k.decidedToast(said(state.values.user));
        if (state?.kind === 'taken' || state?.kind === 'takenPending') return k.decidedToast(said(state.values.research));
        if (state?.kind === 'elsewhere') return k.alreadyDecided(state.resolution || (state.take ? said(state.take === 'user' ? state.values.user : state.values.research) : ''));
        if (state?.kind === 'gone') return strings.live.missingAsk.gone;
        return '';
    },

    /**
     * A conflict's state changed (its card's too): its row goes once it is
     * decided, the rows are drawn again, who waits for the outcome hears it.
     */
    waitingConflictChanged(this: UIClass, conflictId: string): void {
        const state = this.researchConflictCardState(conflictId);
        if (state) {
            const over = state.kind === 'kept' || state.kind === 'taken' || state.kind === 'takenPending' || state.kind === 'elsewhere' || state.kind === 'gone';
            if (over) {
                answered.add(keyOf(conflictId));
                for (const s of new Set([liveSession(), researchSession()])) if (s) s.waiting = s.waiting.filter(w => w.kind !== 'conflict' || w.id !== conflictId);
            }
            if (over || state.kind === 'error') {
                const wait = outcomes.get(keyOf(conflictId));
                outcomes.delete(keyOf(conflictId));
                wait?.forEach(done => done({ ok: over, ...(over ? { gone: true } : {}), said: this.waitingConflictSaid(state) }));
            }
        }
        if (this.isResearchOverviewOpen()) this.renderResearchOverview();
        this.renderLivePanel();
        overviewChanged();
    },

    /** The same for the overview's own window: decided here, its outcome as soon as the research answered (its version loads after). */
    decideWaitingConflictFor(this: UIClass, w: LiveWaiting, take: ResearchConflictTake): Promise<ConflictRowAnswer> {
        const id = researchConflictRef(w.id);
        if (!id) return Promise.resolve({ ok: false, said: '' });
        return new Promise(resolve => {
            const key = keyOf(id);
            const paired = this.researchDecideMode('conflict') !== 'pair';
            outcomes.set(key, [...(outcomes.get(key) ?? []), resolve]);
            // Not sent (the pairing or the deletion called off, the card opened instead): nothing to say.
            void this.decideWaitingConflict(w, take).finally(() => {
                if (this.researchConflictCardState(id)?.kind === 'busy') return;
                const wait = outcomes.get(key);
                outcomes.delete(key);
                const lost = paired && this.researchDecideMode('conflict') === 'pair';
                wait?.forEach(done => done({ ok: false, said: lost ? strings.conflict.pairLost : '' }));
            });
        });
    },

    /** "Decide", "Answer (research)": one button of an item's way that is a link or a card, with its mark ('' way: null). */
    waitingWayButton(this: UIClass, w: LiveWaiting, way: WaitingWay | null, cls = 'live-waiting-answer'): HTMLButtonElement | null {
        if (!way || way === 'choice') return null;
        const L = strings.live;
        const label = w.kind === 'conflict' || w.kind === 'hypothesis' || w.kind === 'move' ? strings.research.decide
            : way === 'row' ? L.aside.panelOpen : way === 'places' ? strings.places.waiting.answer : strings.research.answer;
        const btn = el('button', cls);
        btn.type = 'button';
        btn.dataset.action = way === 'row' ? `${w.kind}-open` : way === 'places' ? 'place' : 'answer';
        if (isWaitingLink(way)) setResearchActionLabel(btn, label, researchLinkMark(way.link, way.params));
        else btn.textContent = label;
        btn.onclick = () => this.answerResearchTask(w);
        return btn;
    },
};
