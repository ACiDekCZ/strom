/**
 * A child's move after a hypothesis decided (spec 194 U4 §5, research's V6 and K5.1). A version decided here that
 * puts a child under other parents than the tree has: the card's result says so with "Move to the family …" and
 * Leave; Move asks in the card first (the sentence, Move, Cancel; Escape cancels). The same offer waits in "What
 * waits" › Decide among the hypotheses (`kind: 'move'`, no box: decided one by one), asking in its row. A child an
 * agent's decision moved itself (`kind: 'moved'`) is said there with Undo and Keep (Keep only hides it).
 * Each goes through the research's bridge as the hypothesis' decision (sealed here, or a device's gateway): no mark.
 * A move written loads the research's version (the child's family); the row goes with the research's next state.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { BRIDGE_ANSWER_MS } from '../bridge-ask.js';
import type { PersonId } from '../types.js';
import type { HypothesisMoveBody, HypothesisMoveResult, DecideLinkItem, DecideLinkMove } from '../research-decide.js';
import { HYPOTHESIS_MOVE_FEATURE, researchDeviceAllows, type LiveWaiting } from '../research-link.js';
import { inDeviceMode } from './device-mode-ui.js';
import { childMoveNames } from '../research-hypotheses.js';
import { conflictShield } from './conflict-decide-ui.js';
import { personByRefn } from './research-offline-ui.js';
import { shownName } from '../person-name.js';
import { el, liveSession } from './research-ui.js';
import { lastBridgeStatus } from './research-sync-ui.js';
import { waitingDrawn, waitingGroupTagEl, waitingSideEl } from './waiting-order-ui.js';
import { isTimeOrder } from '../research-waiting.js';
import type { SearchHit } from '../section-search-match.js';
import { uiModule } from './module.js';

type Mode = 'docked' | 'overlay' | 'sheet' | 'window';

/** A child's move: offered after a decision (`move`), or done by an agent's decision (`moved`). */
export interface ChildMove extends DecideLinkMove {
    kind: 'move' | 'moved';
    hypothesis: string;
    variant: string;
    person: string;
}

/** Where a move is in this page: asked, on its way, written, kept, refused (`again`: offered again), gone. */
export type ChildMoveState =
    | { kind: 'ask' }
    | { kind: 'busy'; how: HypothesisMoveBody['do'] }
    | { kind: 'done'; text: string }
    | { kind: 'kept'; text: string }
    | { kind: 'refused'; text: string; again: boolean }
    | { kind: 'gone' };

/** The moves' states in this page, by research, kind, hypothesis and child. */
const moveStates = new Map<string, ChildMoveState>();

function moveKey(rid: string, m: Pick<ChildMove, 'kind' | 'hypothesis' | 'person'>): string {
    return `${rid}|${m.kind}|${m.hypothesis}|${m.person}`;
}

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** A waiting item's move (`move` or `moved` with its fields), or null. */
export function childMoveOfWaiting(w: LiveWaiting): ChildMove | null {
    if ((w.kind !== 'move' && w.kind !== 'moved') || !w.move || !w.person) return null;
    return { kind: w.kind, person: w.person, ...w.move };
}

/** What a refused move says (by its code); `again`: the offer stays (the research's state re-read for it). */
export function childMoveRefusedText(m: Pick<ChildMove, 'kind' | 'hypothesis'>, r: Exclude<HypothesisMoveResult, { ok: true }>): { text: string; again: boolean } | null {
    const c = strings.research.childMove;
    const k = strings.conflict;
    const undo = m.kind === 'moved';
    const said = (why: string): string => undo ? c.notUndone(why) : c.refused(why);
    switch (r.code) {
        case 'move.none': return null;
        case 'move.changed': return undo ? { text: said(c.elsewhere), again: false } : { text: `${said(k.refused['parents.moved'])} ${c.changed}`, again: true };
        case 'move.refused': {
            const why = r.reasonCode ? k.refused[r.reasonCode as keyof typeof k.refused] : undefined;
            return { text: said(why ?? (r.reason || k.refusedPlain)), again: false };
        }
        case 'hypothesis.decided': return { text: undo ? c.reopenedUndo(m.hypothesis) : c.reopened(m.hypothesis), again: false };
        case 'busy': case 'locked': return { text: k.decideBusy, again: true };
        default: return { text: r.reason && r.code !== 'network' && r.code !== 'unknown' ? said(r.reason) : k.errNet, again: true };
    }
}

/** The person whose card carries a hypothesis (the dialog of the move's result opens there), else the child. */
function hypothesisCarrier(id: string, child: string): PersonId | null {
    for (const p of Object.values(DataManager.getData().persons)) {
        if (p.research?.hypotheses?.some(h => h.id === id)) return p.id;
    }
    return (personByRefn(child)?.id as PersonId | undefined) ?? null;
}

let escapeHooked = false;

export const hypothesisMoveMethods = uiModule({
    /** A move's state in this page (none: offered as the research says it). */
    childMoveState(m: Pick<ChildMove, 'kind' | 'hypothesis' | 'person'>): ChildMoveState | null {
        const rid = this.activeResearchId();
        return rid ? moveStates.get(moveKey(rid, m)) ?? null : null;
    },

    /** Set (null: clear) a move's state; the card and the overview drawn again. */
    setChildMoveState(m: Pick<ChildMove, 'kind' | 'hypothesis' | 'person'>, state: ChildMoveState | null): void {
        const rid = this.activeResearchId();
        if (!rid) return;
        if (state) moveStates.set(moveKey(rid, m), state);
        else moveStates.delete(moveKey(rid, m));
        this.refreshResearchHypothesisCards(m.hypothesis);
        if (document.getElementById('research-overview')) {
            const key = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-focus-key]')?.dataset.focusKey;
            this.renderResearchOverview();
            if (key) requestAnimationFrame(() => {
                const b = document.querySelector<HTMLElement>(`#research-overview [data-focus-key="${CSS.escape(key)}"]`);
                if (b && !(b as HTMLButtonElement).disabled) b.focus({ preventScroll: true });
            });
        }
    },

    /**
     * The research moves children after a decision (`hypothesis.move`, its bridge's features now or as said last; a
     * device: as its gateway lets it decide hypotheses). Not: a decision's offer is said as before (not written).
     */
    childMoveFeature(): boolean {
        if (inDeviceMode()) return researchDeviceAllows('hypothesis-move');
        const rid = this.activeResearchId();
        const status = rid ? this.researchStatusOf(rid) ?? lastBridgeStatus(rid) : null;
        return !!status?.features?.includes(HYPOTHESIS_MOVE_FEATURE);
    },

    /** A decision's answer as the card reads it: its offers to move a child only where the research moves them. */
    childMoveReply<T extends { notWritten?: readonly DecideLinkItem[] }>(reply: T): T {
        if (this.childMoveFeature() || !reply.notWritten?.some(i => i.move)) return reply;
        return { ...reply, notWritten: reply.notWritten.map(({ move: _m, ...i }) => i) };
    },

    /** A move is offered with its buttons here: the bridge takes the hypothesis' decisions (sealed here or a device's). */
    childMoveOn(): boolean {
        const mode = this.researchDecideMode('hypothesis');
        return mode === 'here' || mode === 'device';
    },

    /**
     * The offer a card's result shows: the research's waiting item of that move when it says one (its newer state,
     * after `move.changed`), else the decision's answer.
     */
    childMoveOffer(m: ChildMove): ChildMove {
        const rid = this.activeResearchId();
        const status = rid ? this.researchStatusOf(rid) ?? lastBridgeStatus(rid) : null;
        const w = status?.waiting.find(x => x.kind === 'move' && x.id === `W-M-${m.hypothesis}-${m.person}`);
        const fresh = w ? childMoveOfWaiting(w) : null;
        return fresh ? { ...fresh, variant: fresh.variant || m.variant } : m;
    },

    /**
     * Move the child, keep it where it is, or undo an agent's move: the state on its way (buttons off), then the
     * research's answer — written (its version loaded), kept, refused (why; `move.changed` offered again by the
     * research's new state), gone (`move.none`: nothing said).
     */
    async runChildMove(m: ChildMove, how: HypothesisMoveBody['do'], inRow = false): Promise<void> {
        const now = this.childMoveState(m);
        if (now?.kind === 'busy') return;
        const rid = this.activeResearchId();
        const treeId = DataManager.getCurrentTreeId();
        this.setChildMoveState(m, { kind: 'busy', how });
        const result = await this.postChildMove(m.hypothesis, { person: m.person, from: m.from, to: m.to, do: how });
        if (this.activeResearchId() !== rid || DataManager.getCurrentTreeId() !== treeId) return;
        const c = strings.research.childMove;
        const names = childMoveNames(m.person, m, DataManager.getData(), conflictShield());
        if (result.ok) {
            if (result.done === 'kept') {
                // Kept: the child stays where it is; an agent's move kept leaves "What waits" (K5.1).
                this.setChildMoveState(m, m.kind === 'moved' ? { kind: 'gone' } : { kind: 'kept', text: c.kept(names.from) });
                return;
            }
            const text = result.done === 'undone' ? c.undone(names.child, names.from) : strings.research.hypoResultChild(names.child, names.to);
            // In "What waits" the row leaves with its item and the result is said in a toast; the card keeps it.
            this.setChildMoveState(m, inRow ? { kind: 'gone' } : { kind: 'done', text });
            if (inRow) this.showToast(text, 6000);
            // The child's family comes with the research's version (quietly when it changes nothing else).
            try {
                const carrier = hypothesisCarrier(m.hypothesis, m.person);
                if (carrier && result.head) await this.researchHypothesisDecidedLoad(carrier, m.hypothesis);
            } finally {
                this.researchDecideLoadEnd(result.head);
            }
            return;
        }
        if (result.code === 'unpaired') {
            this.setChildMoveState(m, { kind: 'refused', text: strings.conflict.pairLost, again: true });
            return;
        }
        const said = childMoveRefusedText(m, result);
        this.setChildMoveState(m, said ? { kind: 'refused', text: said.text, again: said.again } : { kind: 'gone' });
        // The research's state now: an offer changed shows by it, one gone leaves "What waits".
        const s = liveSession();
        if (s) this.researchStatusAfterWrite(s);
        else if (rid) this.researchViewedStatusAfterWrite(rid);
        // A card's offer changed meanwhile: the research's waiting read now, the card offers by it.
        if (said?.again && m.kind === 'move' && rid && !inDeviceMode()) {
            void this.askResearchBridge(rid, BRIDGE_ANSWER_MS).then(() => {
                if (this.activeResearchId() === rid) this.refreshResearchHypothesisCards(m.hypothesis);
            });
        }
    },

    /**
     * The move a card decided here offers, under its result (§5): the sentence, "Move to the family …" and Leave;
     * asked: the sentence of what changes, Move and Cancel; then on its way, written, kept or refused.
     */
    childMoveCardHtml(line: { text: string; move?: DecideLinkMove & { person: string } }, hypothesis: string, variant: string): string {
        if (!line.move) return `<p class="prh-result-line">${esc(line.text)}</p>`;
        const base: ChildMove = { kind: 'move', hypothesis, variant, ...line.move };
        const m = this.childMoveOffer(base);
        const c = strings.research.childMove;
        const state = this.childMoveState(m);
        if (state?.kind === 'gone') return '';
        const names = childMoveNames(m.person, m, DataManager.getData(), conflictShield());
        const sentence = names.child && names.from && names.to ? c.line(names.child, names.from, m.variant || variant, names.to) : line.text;
        const attrs = `data-move-person="${esc(m.person)}"`;
        if (state?.kind === 'done') return `<p class="prh-result-line">${esc(state.text)}</p>`;
        if (state?.kind === 'kept') return `<p class="prh-result-line rvw-muted">${esc(state.text)}</p>`;
        const refused = state?.kind === 'refused' ? `<p class="prh-result-line prh-result-line--warn" role="status">${esc(state.text)}</p>` : '';
        if (state?.kind === 'refused' && !state.again) return refused;
        if (!this.childMoveOn()) return `${refused}<p class="prh-result-line">${esc(sentence)}</p>`;
        if (state?.kind === 'ask') {
            return `${refused}<p class="prh-result-line">${esc(sentence)}</p>
                        <p class="mvc-ask" id="mvc-ask-${esc(m.hypothesis)}-${esc(m.person)}">${esc(c.ask(names.child, names.from, names.to, m.hypothesis))}</p>
                        <div class="mvc-acts" role="group" data-move-ask ${attrs}><button type="button" class="primary" data-move-act="go" data-focus="move-go" aria-describedby="mvc-ask-${esc(m.hypothesis)}-${esc(m.person)}">${esc(c.go)}</button><button type="button" class="secondary" data-move-act="cancel">${esc(strings.research.reconsider.cancel)}</button></div>`;
        }
        const busy = state?.kind === 'busy';
        const off = busy ? ' disabled' : '';
        const primary = busy && state.how === 'move' ? c.moving : c.move(names.to);
        return `${refused}<p class="prh-result-line">${esc(sentence)}</p>
                        <div class="mvc-acts" ${attrs}><button type="button" class="primary" data-move-act="ask" data-focus="move"${off}${busy ? ' aria-busy="true"' : ''}>${esc(primary)}</button><button type="button" class="secondary" data-move-act="keep" data-focus="move-keep"${off}>${esc(c.leave)}</button></div>`;
    },

    /** A click on a card's move (true: handled): Move asks, Move of the question moves, Cancel, Leave. */
    childMoveCardClick(target: HTMLElement, hypothesis: string, variant: string, lines: readonly { move?: DecideLinkMove & { person: string } }[]): boolean {
        const btn = target.closest<HTMLButtonElement>('[data-move-act]');
        const box = btn?.closest<HTMLElement>('[data-move-person]');
        if (!btn || !box) return false;
        if (btn.disabled) return true;
        const line = lines.find(l => l.move?.person === box.dataset.movePerson);
        if (!line?.move) return true;
        const m = this.childMoveOffer({ kind: 'move', hypothesis, variant, ...line.move });
        this.hookChildMoveEscape();
        const act = btn.dataset.moveAct;
        if (act === 'ask') {
            this.setChildMoveState(m, { kind: 'ask' });
            requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-move-ask][data-move-person="${CSS.escape(m.person)}"] [data-move-act="go"]`)?.focus({ preventScroll: true }));
        } else if (act === 'cancel') {
            this.setChildMoveState(m, null);
            requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-move-person="${CSS.escape(m.person)}"] [data-move-act="ask"]`)?.focus({ preventScroll: true }));
        } else if (act === 'go') void this.runChildMove(m, 'move');
        else if (act === 'keep') void this.runChildMove(m, 'keep');
        return true;
    },

    /** Escape in a card's question cancels it (before the dialog closes on it). */
    hookChildMoveEscape(): void {
        if (escapeHooked) return;
        escapeHooked = true;
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const box = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-move-ask]');
            const cancel = box?.querySelector<HTMLButtonElement>('[data-move-act="cancel"]');
            if (!cancel) return;
            e.preventDefault();
            e.stopPropagation();
            cancel.click();
        }, true);
    },

    /** A family said by the names of its parents, each a link to the person (else the names as text). */
    childMoveFamilyEl(parents: readonly string[], text: string, mode: Mode): DocumentFragment {
        const frag = document.createDocumentFragment();
        const people = parents.map(ref => personByRefn(ref));
        if (people.length === 0 || people.some(p => !p)) {
            frag.append(text);
            return frag;
        }
        people.forEach((p, i) => {
            if (i > 0) frag.append(' + ');
            const b = el('button', 'link-button rvw-person', shownName(p!));
            b.type = 'button';
            b.onclick = () => this.overviewShowPerson(p!.id as PersonId, mode);
            frag.appendChild(b);
        });
        return frag;
    },

    /** "Now: a child of the family {A + B}" with the family's names as links (the sentence split where they stand). */
    childMoveFamLine(words: (names: string) => string, parents: readonly string[], names: string, mode: Mode): HTMLElement {
        const p = el('p', 'mvc-fam');
        const mark = '\u0000';
        const [before, after = ''] = words(mark).split(mark);
        p.append(before ?? '');
        p.appendChild(this.childMoveFamilyEl(parents, names, mode));
        p.append(after);
        return p;
    },

    /**
     * A move in "What waits" › Decide (§5, K5.1), among the hypotheses without a box: an offer ("H0012 · Move … as
     * hypothesis H0012 – C says", now and by the version, "Move to the family …", Leave, More ›; Move asks in the
     * row) or a child an agent moved (what was done, before and now, Undo, Keep). Its state under the buttons.
     */
    moveWaitingRow(w: LiveWaiting, mode: Mode, hit?: SearchHit): HTMLElement {
        const c = strings.research.childMove;
        const m = childMoveOfWaiting(w);
        const li = el('li', 'research-overview__waiting-item hwr-item mvc-item');
        li.dataset.id = w.id;
        li.dataset.row = '';
        if (liveSession()?.waitingView.fresh.has(w.id)) li.classList.add('is-fresh');
        const main = li.appendChild(el('div', 'hwr-main'));
        const what = main.appendChild(el('p', 'hwr-what'));
        what.appendChild(el('strong', `hwr-id${hit?.h ? ' research-overview__hit' : ''}`, m?.hypothesis || w.id));
        if (!m) {
            what.append(` · ${w.what}`);
            return li;
        }
        const state = this.childMoveState(m);
        if (state?.kind === 'gone') li.hidden = true;
        const names = childMoveNames(m.person, m, DataManager.getData(), conflictShield());
        const child = personByRefn(m.person);
        if (child) {
            li.classList.add('has-person');
            li.dataset.person = child.id;
        }
        const known = !!(names.child && names.from && names.to);
        what.append(` · ${known ? (m.kind === 'moved' ? c.movedWhat(names.child, m.hypothesis, m.variant) : c.what(names.child, m.hypothesis, m.variant)) : w.what}`);
        if (known) {
            if (m.kind === 'moved') {
                main.appendChild(this.childMoveFamLine(c.was, m.fromParents, names.from, mode));
                main.appendChild(this.childMoveFamLine(c.now, m.toParents, names.to, mode));
            } else {
                main.appendChild(this.childMoveFamLine(c.now, m.fromParents, names.from, mode));
                main.appendChild(this.childMoveFamLine(n => c.by(m.variant, n), m.toParents, names.to, mode));
            }
        }
        const key = (k: string): string => `mvc:${w.id}:${k}`;
        if (state?.kind === 'ask' && m.kind === 'move' && this.childMoveOn()) {
            const box = main.appendChild(el('div', 'rvw-ask'));
            box.setAttribute('role', 'group');
            box.appendChild(el('span', undefined, c.ask(names.child, names.from, names.to, m.hypothesis)));
            const cancel = (): void => {
                this.setChildMoveState(m, null);
                requestAnimationFrame(() => document.querySelector<HTMLElement>(`#research-overview [data-focus-key="${CSS.escape(key('move'))}"]`)?.focus({ preventScroll: true }));
            };
            const go = box.appendChild(el('button', 'waiting-action waiting-action--primary mvc-go', c.go));
            go.type = 'button';
            go.dataset.focusKey = key('go');
            go.onclick = () => void this.runChildMove(m, 'move', true);
            const no = box.appendChild(el('button', 'waiting-action waiting-action--link mvc-cancel', strings.research.reconsider.cancel));
            no.type = 'button';
            no.onclick = cancel;
            box.addEventListener('keydown', (e) => {
                if (e.key !== 'Escape') return;
                e.preventDefault();
                e.stopPropagation();
                cancel();
            });
            requestAnimationFrame(() => { if (go.isConnected) go.focus({ preventScroll: true }); });
        } else {
            const actions = main.appendChild(el('div', 'hwr-actions'));
            const finished = state?.kind === 'done' || state?.kind === 'kept' || (state?.kind === 'refused' && !state.again);
            if (this.childMoveOn() && !finished) {
                const busy = state?.kind === 'busy';
                const add = (label: string, cls: string, k: string, run: () => void): void => {
                    const b = actions.appendChild(el('button', `secondary ${cls}`, label));
                    b.type = 'button';
                    b.dataset.do = k;
                    b.dataset.focusKey = key(k);
                    b.disabled = busy;
                    b.onclick = run;
                };
                if (m.kind === 'moved') {
                    add(c.undo, 'hwr-leave', 'undo', () => void this.runChildMove(m, 'undo', true));
                    add(c.stay, 'hwr-leave', 'keep', () => void this.runChildMove(m, 'keep', true));
                } else {
                    add(c.move(names.to || m.to), 'hwr-accept', 'move', () => this.setChildMoveState(m, { kind: 'ask' }));
                    add(c.leave, 'hwr-leave', 'keep', () => void this.runChildMove(m, 'keep', true));
                }
            }
            const carrier = hypothesisCarrier(m.hypothesis, m.person);
            if (carrier) actions.appendChild(this.waitingHypothesisMoreEl(m.hypothesis, carrier, mode));
            if (state?.kind === 'busy') actions.appendChild(el('p', 'dbk-line', state.how === 'undo' ? c.undoing : state.how === 'move' ? c.moving : strings.busy.saving));
            else if (state?.kind === 'done' || state?.kind === 'kept') actions.appendChild(el('p', 'dbk-line', state.text)).setAttribute('role', 'status');
            else if (state?.kind === 'refused') actions.appendChild(el('p', 'dbk-line dbk-line--refused', state.text)).setAttribute('role', 'status');
            if (actions.childElementCount === 0) actions.remove();
        }
        const drawnAs = waitingDrawn();
        if (drawnAs.flat) main.appendChild(el('div', 'hwr-tags hwr-place')).appendChild(waitingGroupTagEl(w));
        const side = waitingSideEl(w, { isNew: !!liveSession()?.waitingView.tagged?.has(w.id), time: isTimeOrder(drawnAs.order) });
        if (side) li.appendChild(side);
        return li;
    },
});
