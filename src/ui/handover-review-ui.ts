/**
 * The agent's look at a result being accepted (spec 201 §6, §2.10): asked for by a click, its progress, stopped, its
 * proposals filled in with the reason and the source beside each. It only proposes: what is written are the choices of
 * the overview, by its one button. It goes on with the window closed; the overview opened again goes on from it.
 *
 * It costs the subscription of the computer: from here it never starts by itself and nothing tries it again. A result the
 * agent decides ("Research at the tree") is started and followed by handover-auto-ui.ts.
 */

import { askedNew, chooseSkip, planItemTitle, type AcceptChoices } from '../task-handover-accept.js';
import { aloneNew } from '../task-handover-decide.js';
import { readHandoverPlan, readHandoverReview, startHandoverReview, stopHandoverReview, type HandoverAnswer } from '../task-handover-bridge.js';
import type { HandedReview, HandoverPlan, HandoverRefused, HandoverReview, PlanConflict, PlanNew } from '../task-handover.js';
import {
    agentChoiceText, fillReview, itemReview, planProposals, reviewAgainKeys, reviewConflictText, reviewCount, reviewEmpty, reviewInvalidText, reviewLeft, reviewMoved, reviewReasonText, reviewRuns, reviewUnseen,
    scanFindings,
} from '../task-handover-review.js';
import { handedOf, handoverRefusedText, handoverReviewOffered, handoverUnsure } from '../task-handover-view.js';
import { researchDeviceAllows } from '../research-link.js';
import { momentDayShown } from '../research-waiting-write.js';
import { getCurrentLanguage, strings } from '../strings.js';
import { spinEl } from './busy.js';
import { inDeviceMode } from './device-mode-ui.js';
import type { Accept } from './handover-accept-ui.js';
import { atResearch, button, whereOf } from './handover-give-ui.js';
import { handedReviewText, held, heldReviewOf, keyOf } from './handover-held.js';
import { uiModule } from './module.js';
import { researchBridgeActionLabel } from './research-open-mark.js';
import { el, researchSession, type LiveSession } from './research-ui.js';

export const REVIEW_EVERY_MS = 2000;
/** So many asked in vain: said that it is not known. With the window closed it stops asking after more of them. */
export const LOST_AFTER = 3;
export const ASIDE_MAX = 30;
/** Details said to match the scan, one by one; the rest as a number. */
const MATCHES_SHOWN = 5;

/** The agent's look, kept with the overview it belongs to. */
export interface ReviewHold {
    review: HandoverReview | null;
    /** What a person decided by hand. */
    hand: Set<string>;
    /** Only these were asked to be looked at again; null: all. */
    items: Set<string> | null;
    busy: '' | 'start' | 'stop';
    /** It is not known whether it runs. */
    lost: boolean;
    /** Why it did not start. */
    refused: HandoverRefused | null;
    /** The look being followed (the last one asked); an older one stops. */
    watch: number;
    /** The plan the answers are for: one asked before another plan came says nothing. */
    epoch: number;
}

/** The agent looks at another result just now: this one's look did not begin. */
export const reviewsOther = (o: { sha: string }, r: HandoverRefused): boolean => r.code === 'review.running' && !!r.params.file && r.params.file !== o.sha.toLowerCase();

/** Looks being stopped from the row of a task, by their file. */
const halting = new Set<string>();

export const newReviewHold = (): ReviewHold => ({ review: null, hand: new Set(), items: null, busy: '', lost: false, refused: null, watch: 0, epoch: 0 });

const L = (): typeof strings.live.handover => strings.live.handover;
const lang = (): ReturnType<typeof getCurrentLanguage> => getCurrentLanguage();
/** The agent runs on the computer with the research: from a device it is not "this computer". */
const onDevice = <T>(here: T, device: T): T => (inDeviceMode() ? device : here);
const later = (ms: number): Promise<void> => new Promise(done => { setTimeout(done, ms); });
const quiet = (text: string, cls = ''): HTMLElement => el('p', `handover-quiet${cls}`, text);

/** Whether the overview of this research can have the agent look at it. */
export function reviewOffered(o: Accept): boolean {
    return handoverReviewOffered({ features: o.where.features ?? null }, inDeviceMode()) && researchDeviceAllows('handover-review');
}

/** "14:30", another day with its day. */
export function reviewWhen(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const time = d.toLocaleTimeString(lang(), { hour: 'numeric', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? time : `${momentDayShown(iso, Date.now(), lang())} ${time}`;
}

function whyNot(r: HandoverRefused | undefined): string {
    const t = L();
    if (r?.code === 'review.limit') return t.reviewLimit(r.params.at ? reviewWhen(r.params.at) : '');
    if (r?.code === 'review.no-agent') return onDevice(t.reviewNoAgent, t.reviewNoAgentDevice);
    if (r && (handoverUnsure(r) || r.code === 'review.running')) return handoverRefusedText(r, lang());
    return t.reviewFailed;
}

const handedReviewAt = (s: LiveSession, task: string): HandedReview | undefined => handedOf(s.handover, task)?.review;

export const handoverReviewMethods = uiModule({
    // ==================== THE RUN ====================

    /** Asked for by a person; from a device first whether the agent may run on the computer with the research (its subscription pays). */
    handoverReviewAsk(o: Accept, keys: readonly string[] | null = null): void {
        if (!inDeviceMode()) { void this.handoverReviewStart(o, keys); return; }
        const t = L();
        const from = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
        void this.showConfirm(t.reviewAsk, t.reviewAskTitle, { confirmLabel: t.review, cancel: t.notNow }).then(yes => {
            if (!this.handoverAcceptShown(o)) return;
            // A question over a dialog ends with an empty stack: the overview is again what Escape closes, the focus where it was.
            const id = 'handover-accept-modal';
            if (!this.dialogStack.includes(id)) this.pushDialog(id);
            // Safari focuses no button that was tapped: then the review's own one.
            const back = from?.isConnected ? from : document.getElementById(from?.id || 'handover-review-go') ?? document.getElementById('handover-accept-x');
            back?.focus({ preventScroll: true });
            if (yes) void this.handoverReviewStart(o, keys);
        });
    },

    /** Asked for by a person (`keys`: only these once more). */
    async handoverReviewStart(o: Accept, keys: readonly string[] | null = null): Promise<void> {
        const h = o.rev;
        if (!o.plan || h.busy || reviewRuns(h.review)) return;
        const before = JSON.stringify(h.review);
        h.busy = 'start';
        h.refused = null;
        this.handoverReviewDraw(o);
        const r = await startHandoverReview(o.where.base, o.sha, o.plan.base, keys ?? undefined);
        h.busy = '';
        if (r.ok || (r.refused.code === 'review.running' && !reviewsOther(o, r.refused))) h.items = r.ok && keys ? new Set(keys) : null;
        else {
            h.refused = r.refused;
            if (r.refused.code === 'result.moved') {
                h.refused = null;
                if (r.refused.params.plan) this.takeHandoverPlan(o, r.refused.params.plan);
                else await this.handoverReviewReplan(o);
            } else if (!handoverUnsure(r.refused)) {
                this.handoverReviewDraw(o);
                return;
            }
        }
        // Without an answer it is asked whether it runs; it is never sent again by itself.
        await this.handoverReviewWatch(o, before);
    },

    async handoverReviewStop(o: Accept): Promise<void> {
        const h = o.rev;
        if (h.busy) return;
        h.busy = 'stop';
        this.handoverReviewDraw(o);
        const r: HandoverAnswer<true> = await stopHandoverReview(o.where.base, o.sha);
        h.busy = '';
        h.lost = !r.ok && handoverUnsure(r.refused);
        await (o.auto?.state === 'run' ? this.handoverAutoFollow(o) : this.handoverReviewWatch(o));
    },

    /** Followed until it ends. `before`: the look known before a start without an answer. */
    async handoverReviewWatch(o: Accept, before = ''): Promise<void> {
        const h = o.rev;
        if (!reviewOffered(o)) return;
        const mine = ++h.watch;
        for (let silent = 0; ;) {
            const epoch = h.epoch;
            const r = await readHandoverReview(o.where.base, o.sha);
            if (h.watch !== mine) return;
            if (h.epoch !== epoch) continue;
            if (r.ok) {
                silent = 0;
                const ran = reviewRuns(h.review) || !!before;
                if (h.refused && (reviewRuns(r.value) || (before && JSON.stringify(r.value) !== before && r.value.state !== 'idle'))) h.refused = null;
                const again = await this.handoverReviewTake(o, r.value);
                if (h.watch !== mine) return;
                if (again) continue;
                if (!reviewRuns(r.value)) {
                    if (ran) this.handoverReviewEnded(o);
                    return;
                }
            } else if (!handoverUnsure(r.refused)) {
                // The research let the file go, or knows no such look: decided by hand.
                if (reviewRuns(h.review)) h.review = { ...h.review!, state: 'failed' };
                h.lost = false;
                this.handoverReviewDraw(o);
                return;
            } else {
                silent++;
                // Nothing was known to run: nothing is said of it either.
                if (!reviewRuns(h.review) && !before) return;
                if (silent === LOST_AFTER) {
                    h.lost = true;
                    this.handoverReviewDraw(o);
                }
                if (silent >= ASIDE_MAX && !this.handoverAcceptShown(o)) return;
            }
            await later(REVIEW_EVERY_MS);
        }
    },

    /** What came: the choices filled in. True: a proposal no longer holds, another plan was read and the look is asked again. */
    async handoverReviewTake(o: Accept, r: HandoverReview): Promise<boolean> {
        const h = o.rev;
        const was = h.review;
        const next = r.state === 'idle' ? null : r;
        if (!h.lost && JSON.stringify(was) === JSON.stringify(next)) {
            this.handoverReviewFill(o);
            return false;
        }
        h.lost = false;
        h.review = next;
        const fell = !!was && !!next && next.proposals.some(p => !p.valid && was.proposals.some(x => x.key === p.key && x.valid));
        // The research changed under the look: its proposals are filled in over the plan of now.
        if ((fell || reviewMoved(next)) && await this.handoverReviewReplan(o)) return true;
        this.handoverReviewFill(o);
        this.handoverReviewDraw(o);
        return false;
    },

    /** The proposals over the choices, except where a person decided; those of new details not here yet are fetched. */
    handoverReviewFill(o: Accept): void {
        const { review, hand } = o.rev;
        if (!o.plan || !review) return;
        o.choices = fillReview(o.plan, review, o.choices, hand);
        const known = new Set([...o.plan.new, ...o.plan.changes, ...o.plan.same, ...o.plan.conflicts].map(x => x.key));
        if (o.auto?.state === 'done') this.handoverAutoFill(o);
        else if (o.moreFrom !== null && !o.moreFailed && review.proposals.some(p => !known.has(p.key))) void this.moreHandoverNew(o);
    },

    /** The plan of now, quietly under the overview; true: it is another one. */
    async handoverReviewReplan(o: Accept): Promise<boolean> {
        const r = await readHandoverPlan(o.where.base, o.sha);
        if (!r.ok || !o.plan || r.value.base === o.plan.base) return false;
        this.takeHandoverPlan(o, r.value);
        this.handoverReviewFill(o);
        this.handoverReviewDraw(o);
        return true;
    },

    /** Another plan: what a person said of an item that changed is asked again, and the agent's words of it do not hold. */
    handoverReviewMoved(o: Accept, changed: readonly string[]): void {
        const h = o.rev;
        h.epoch++;
        for (const k of changed) h.hand.delete(k);
        if (h.review) h.review = { ...h.review, proposals: h.review.proposals.map(p => (changed.includes(p.key) && p.valid ? { ...p, valid: false, why: 'research' as const } : p)) };
    },

    handoverReviewEnded(o: Accept): void {
        const r = o.rev.review;
        if (this.handoverAcceptShown(o)) {
            // The first person left to decide is shown, unless somebody is among them already.
            if (o.plan && !o.plan.same.some(s => o.rev.hand.has(s.key))) o.at = new Map();
            this.renderHandoverAccept();
            return;
        }
        if (!held.has(keyOf(o)) || !r || (r.state !== 'done' && r.state !== 'failed')) return;
        const n = o.plan?.result.n || 1;
        this.showToast(r.state === 'done' && !reviewEmpty(r) ? L().reviewDoneRow(n) : L().reviewFailedRow(n), 10_000, {
            kind: 'handover-accept', action: { label: L().continueAccept, run: () => this.handoverReviewContinue(o) },
        });
    },

    /** Drawn where it is seen: in the overview, or on the row of the task when the window is closed. */
    handoverReviewDraw(o: Accept): void {
        if (this.handoverAcceptShown(o)) {
            if (o.step === 'plan') this.renderHandoverAccept();
        } else if (held.has(keyOf(o))) this.handoverReviewRowDraw(o);
    },

    /** The window closed over a look that runs or has proposals: it stays with its choices. */
    handoverReviewHold(o: Accept): void {
        if (o.sending || (o.step !== 'plan' && o.step !== 'reading')) return;
        if (o.auto?.own || o.auto?.state === 'done') return;
        if (!o.plan || !(o.auto || o.rev.busy || reviewRuns(o.rev.review) || (o.rev.review && planProposals(o.plan, o.rev.review).size))) return;
        held.set(keyOf(o), o);
        this.handoverReviewRowDraw(o);
    },

    /** Its row in the overview, or on the phone's Research screen. */
    handoverReviewRowDraw(o: Accept): void {
        this.renderResearchOverview();
        o.where.screen?.draw();
    },

    /** The result was written: nothing more is asked of the agent. */
    handoverReviewOver(o: Accept): void {
        const h = o.rev;
        h.watch++;
        held.delete(keyOf(o));
        if (reviewRuns(h.review)) void stopHandoverReview(o.where.base, o.sha);
    },

    handoverReviewContinue(o: Accept, from: HTMLElement | null = null): void {
        this.showHandoverAccept({ where: o.where, sha: o.sha, name: o.name, file: o.file, from });
    },

    /** A change by hand: the agent never writes over it. */
    handoverByHand(o: Accept, keys: readonly string[], choices: AcceptChoices): void {
        for (const k of keys) o.rev.hand.add(k);
        o.choices = choices;
        this.renderHandoverAccept();
    },

    // ==================== DRAWN ====================

    /** The row under the first line: offered, going on, done, or why not. The element stays over the redraws (a live region). */
    drawHandoverLook(o: Accept, plan: HandoverPlan, body: HTMLElement): void {
        const h = o.rev;
        const kept = document.getElementById('handover-review');
        const r = h.review;
        if (o.step !== 'plan' || o.auto?.state === 'done' || !reviewOffered(o) || (!o.auto && !reviewCount(plan))) {
            kept?.remove();
            return;
        }
        const t = L();
        const box = kept ?? el('div', 'handover-review');
        box.id = 'handover-review';
        const said = box.querySelector<HTMLElement>('#handover-review-say') ?? el('p', 'handover-quiet');
        said.id = 'handover-review-say';
        said.setAttribute('role', 'status');
        for (const c of [...box.children]) if (c !== said) c.remove();
        if (!said.isConnected) box.appendChild(said);
        if (!kept) body.appendChild(box);
        const say = (text: string, spin = false): void => {
            if (said.textContent !== text) said.replaceChildren(...(spin ? [spinEl(14), el('span', '', text)] : [text]));
            said.classList.toggle('handover-running', spin);
        };
        const act = (label: string, id: string, run: () => void, agent = false, main = false): HTMLButtonElement => {
            const b = box.appendChild(button(main ? 'secondary' : 'link-button', label, id, run));
            if (agent) b.innerHTML = researchBridgeActionLabel(label, 'handover-review');
            b.setAttribute('aria-describedby', said.id);
            return b;
        };
        const again = (state: string): void => {
            const invalid = reviewAgainKeys(plan, r, h.hand);
            const keys = reviewAgainKeys(plan, r, h.hand, state !== 'done');
            const none = !r || !planProposals(plan, r).size;
            if (none && state !== 'done') act(t.retry, 'handover-review-again', () => this.handoverReviewAsk(o), true);
            else if (keys.length) act(keys.length === invalid.length ? t.reviewAgainMany(keys.length) : t.reviewRest(keys.length), 'handover-review-again', () => this.handoverReviewAsk(o, keys), true);
        };
        if (o.auto?.state === 'run') {
            box.dataset.state = 'auto';
            say(h.lost ? t.autoLost : this.handoverAutoSays(o), !h.lost);
            const b = act(h.busy === 'stop' ? t.reviewStopping : t.reviewStop, 'handover-review-stop', () => void this.handoverReviewStop(o));
            b.setAttribute('aria-label', h.busy === 'stop' ? t.reviewStopping : t.reviewStopAria);
            if (h.busy === 'stop') b.setAttribute('aria-disabled', 'true');
            return;
        }
        // Why the agent did not decide, until a person asks it to look again.
        const off = o.auto?.state === 'off' && !h.busy && !h.refused && (!r || r.auto) ? o.auto : null;
        if (off) {
            box.dataset.state = 'auto-off';
            say(off.say || (off.stopped ? t.autoStopped : r?.proposals.length ? t.autoPartly(off.why) : t.autoFailed(off.why)));
            if (reviewCount(plan) && off.why !== onDevice(t.whyNoAgent, t.whyNoAgentDevice)) again(off.stopped ? 'stopped' : 'failed');
            return;
        }
        const state = h.busy === 'start' ? 'starting' : h.refused ? 'refused' : r?.state ?? 'offer';
        box.dataset.state = state;
        if (state === 'starting') say(t.reviewStarting, true);
        else if (reviewRuns(r) && state !== 'refused') {
            say(h.lost ? t.reviewLost : onDevice(t.reviewRunning, t.reviewRunningDevice)(r!.done, r!.total || (h.items?.size ?? reviewCount(plan))), !h.lost);
            const b = act(h.busy === 'stop' ? t.reviewStopping : t.reviewStop, 'handover-review-stop', () => void this.handoverReviewStop(o));
            b.setAttribute('aria-label', h.busy === 'stop' ? t.reviewStopping : t.reviewStopAria);
            if (h.busy === 'stop') b.setAttribute('aria-disabled', 'true');
        } else if (state === 'refused') {
            say(whyNot(h.refused!));
            if (h.refused!.code !== 'review.no-agent') again('failed');
        } else if (state === 'failed') {
            say(reviewMoved(r) ? t.reviewMoved : whyNot(r!.refusal));
            if (r!.refusal?.code !== 'review.no-agent') again(state);
        } else if (state === 'stopped') {
            say(t.reviewStopped(r!.done, r!.total));
            again(state);
        } else if (state === 'done') {
            const unseen = reviewUnseen(plan, r).length;
            say([planProposals(plan, r).size ? t.reviewedNote : '', unseen ? t.reviewUnseen(unseen) : ''].filter(Boolean).join(' ') || t.reviewedNote);
            again(state);
        } else {
            say(plan.changes.length || plan.same.length || plan.conflicts.length ? onDevice(t.reviewOffer, t.reviewOfferDevice) : onDevice(t.reviewOfferNew, t.reviewOfferNewDevice));
            act(t.review, 'handover-review-go', () => this.handoverReviewAsk(o), true, true);
        }
    },

    /**
     * What the agent says of one item, under it: its label by the title, the reason and the source, why it no longer
     * holds. The control of the item is described by it. False: nothing is said.
     */
    drawHandoverItemReview(o: Accept, plan: HandoverPlan, key: string, title: HTMLElement | null, text: HTMLElement, control: HTMLElement | null, conflict?: PlanConflict): boolean {
        const h = o.rev;
        const t = L();
        const x = itemReview(plan, h.review, o.choices, h.hand, key, h.items);
        const left = this.handoverLeftTag(o, key);
        if (x.state === 'none' && !left) return false;
        const inline = text.tagName === 'SPAN';
        const line = (words: string, cls: string): HTMLElement => text.appendChild(el(inline ? 'span' : 'p', cls, words));
        const tag = (words: string): void => {
            const s = el('span', 'handover-tag handover-tag--agent', words);
            if (title) title.append(' ', s);
            else text.appendChild(s);
        };
        if (left && !h.hand.has(key)) tag(left);
        if (x.state === 'none') return true;
        if (x.state === 'waiting') {
            tag(t.reviewQueued);
            return true;
        }
        if (x.state === 'unreviewed') {
            if (!left) tag(t.tagUnreviewed);
            return true;
        }
        const p = x.proposal;
        const of: string[] = [];
        const says = (words: string): void => { const l = line(words, 'handover-quiet handover-reason'); l.id = `handover-why-${key}-${of.length}`; of.push(l.id); };
        if (x.state === 'invalid') says(reviewInvalidText(plan, p, lang()));
        else {
            // Not sure: the same words as after the agent's own decision, where the label is there already.
            if (!(p.choice === 'later' && x.state === 'agent')) tag(x.state === 'agent' ? t.tagAgent : t.tagChanged);
            else if (!conflict && !left) tag(t.tagUnsure);
            if (conflict) says(reviewConflictText(conflict, p, lang()));
            says(x.state === 'changed' ? agentChoiceText(p, lang()) : reviewReasonText(p, lang()));
        }
        control?.setAttribute('aria-describedby', of.join(' '));
        return true;
    },

    /** "Review again" of one item whose proposal no longer holds. */
    drawHandoverItemAgain(o: Accept, plan: HandoverPlan, key: string, at: HTMLElement): void {
        const h = o.rev;
        if (reviewRuns(h.review) || h.busy || itemReview(plan, h.review, o.choices, h.hand, key, h.items).state !== 'invalid') return;
        const b = at.appendChild(button('link-button handover-again', L().reviewAgain, `handover-again-${key}`, () => this.handoverReviewAsk(o, [key])));
        b.innerHTML = researchBridgeActionLabel(L().reviewAgain, 'handover-review');
        b.setAttribute('aria-describedby', `handover-why-${key}-0`);
    },

    /** The new details against their scans: those that do not match, each with its tick; those that do as quiet lines. */
    drawHandoverScanSays(o: Accept, plan: HandoverPlan, items: readonly PlanNew[], at: HTMLElement): void {
        const t = L();
        const of = planProposals(plan, o.rev.review);
        // What the agent left of the new waits for a tick, whatever the scan says.
        const auto = o.auto?.state === 'done';
        const { bad, good } = auto ? { bad: items.filter(n => aloneNew(n) && of.get(n.key)?.valid !== false), good: [] } : scanFindings(items, of);
        const fallen = items.filter(n => of.get(n.key)?.valid === false);
        if (bad.length || fallen.length) {
            const ul = at.appendChild(el('ul', 'handover-items handover-scans'));
            for (const n of bad) {
                const p = of.get(n.key);
                const li = ul.appendChild(el('li', 'handover-item'));
                const label = li.appendChild(el('label', 'handover-check'));
                const input = label.appendChild(el('input'));
                input.type = 'checkbox';
                input.id = `handover-new-take-${n.key}`;
                input.checked = !o.choices.skip.has(n.key);
                input.onchange = () => this.handoverByHand(o, [n.key], chooseSkip(o.choices, n.key, !input.checked));
                const text = label.appendChild(el('span', 'handover-item-text'));
                const what = planItemTitle(n, lang());
                const written = n.value ? (n.value.cut ? `${n.value.text}…` : n.value.text) : '';
                const title = text.appendChild(el('span', 'handover-item-title', p?.match === false && written ? t.newMismatch(what, written, p.scanValue ?? '') : t.newOff(what, written)));
                this.drawHandoverItemReview(o, plan, n.key, title, text, input);
                text.appendChild(el('span', 'handover-quiet', t.newMismatchHow));
                this.appendHandoverThumb(o, li, `new:${n.key}`, n.scan, what);
            }
            for (const n of fallen) {
                const li = ul.appendChild(el('li', 'handover-item'));
                const text = li.appendChild(el('div', 'handover-item-text'));
                const title = text.appendChild(el('p', 'handover-item-title', t.newOff(planItemTitle(n, lang()), n.value?.text ?? '')));
                this.drawHandoverItemReview(o, plan, n.key, title, text, null);
                this.drawHandoverItemAgain(o, plan, n.key, text);
            }
        }
        // The records come with what is saved; a person asked about stands at the question.
        const asked = askedNew(plan);
        const along = auto ? items.filter(n => !aloneNew(n) && !asked.has(n.key)) : [];
        if (along.length) {
            const ul = at.appendChild(el('ul', 'handover-items handover-along'));
            for (const n of along) {
                const text = ul.appendChild(el('li', 'handover-item')).appendChild(el('div', 'handover-item-text'));
                text.appendChild(el('p', 'handover-item-title', planItemTitle(n, lang())));
                text.appendChild(el('span', 'handover-quiet', t.newAlong));
            }
        }
        for (const n of good.slice(0, MATCHES_SHOWN)) {
            const p = at.appendChild(quiet('', ' handover-match'));
            const mark = p.appendChild(el('span', '', '✓ '));
            mark.setAttribute('aria-hidden', 'true');
            p.append(t.newMatch(planItemTitle(n, lang())));
        }
        if (good.length > MATCHES_SHOWN) at.appendChild(quiet(t.newMatchMore(good.length - MATCHES_SHOWN)));
    },

    // ==================== WITH THE WINDOW CLOSED ====================

    /** On the row of a task handed over: the agent looks at its result, or has; on to the overview, or stopped. */
    drawHandoverReviewRow(box: HTMLElement, s: LiveSession, task: string, said?: HandedReview): void {
        const at = heldReviewOf(x => atResearch(x.where, s), [task]);
        if (!at && !said) return;
        const runs = at ? at.runs : reviewRuns(said!);
        const stopping = at ? at.stopping : halting.has(said!.file);
        const t = L();
        const line = box.appendChild(el('p', 'handover-from-next', at ? at.text : handedReviewText(said!)));
        line.dataset.review = at ? 'held' : said!.state;
        const row = box.appendChild(el('div', 'research-overview__waiting-actions handover-actions'));
        const act = (text: string, what: string, run: (b: HTMLElement) => void): void => {
            const b: HTMLButtonElement = row.appendChild(button('live-waiting-answer', text, `handover-${what}-${task}`, () => run(b)));
            b.dataset.handover = what;
            if (stopping && what === 'review-stop') b.setAttribute('aria-disabled', 'true');
        };
        act(t.continueAccept, 'continue', b => this.handoverReviewGo(task, b));
        const can = at || (handoverReviewOffered(s, inDeviceMode()) && researchDeviceAllows('handover-review'));
        if (runs && can) act(stopping ? t.reviewStopping : t.stopReview, 'review-stop', () => void this.handoverReviewHalt(task));
    },

    /** From the row: on in the overview kept here, else in one opened over the result the research put aside. */
    handoverReviewGo(task: string, from?: HTMLElement): void {
        const s = researchSession();
        if (!s) return;
        const at = heldReviewOf(x => atResearch(x.where, s), [task]);
        const file = handedReviewAt(s, task)?.file;
        if (at) this.handoverReviewContinue(at.o, from);
        else if (file) this.showHandoverAccept({ where: whereOf(s), sha: file, name: '', from });
    },

    async handoverReviewHalt(task: string): Promise<void> {
        const s = researchSession();
        if (!s) return;
        const at = heldReviewOf(x => atResearch(x.where, s), [task]);
        const file = handedReviewAt(s, task)?.file;
        if (at) return this.handoverReviewStop(at.o);
        if (!file || halting.has(file)) return;
        halting.add(file);
        this.renderResearchOverview();
        const r = await stopHandoverReview(whereOf(s).base, file);
        halting.delete(file);
        if (!r.ok && handoverUnsure(r.refused)) this.showToast(handoverRefusedText(r.refused, lang()), 8000, { kind: 'handover-accept', alert: true });
        this.researchStatusAfterWrite(s);
        this.renderResearchOverview();
    },

    /** How many people and changes the overview still leaves to a person. */
    handoverReviewOpen(o: Accept, plan: HandoverPlan): Set<string> {
        const left = reviewLeft(plan, o.rev.review, o.choices, o.rev.hand);
        return new Set([...left.changes, ...left.same].map(x => x.key));
    },
});
