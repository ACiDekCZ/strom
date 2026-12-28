/**
 * The agent decides a result (spec 201 §2.11), where "Research at the tree" says so: a person opens the file, the
 * research has it looked at and writes what is certain as one change; the rest waits for a person. Here: the start, the
 * progress, stopping it, what was written and what is left. The app never sends the proposals as choices.
 */

import { planTasksNow, writtenWords, noChoices, chooseSkip } from '../task-handover-accept.js';
import { agentDecisions, autoDoneText, autoLeft, autoWorth, conflictsProposed, decidedWord, handoverSource, leftTag, leftUnticked, type AutoLeft } from '../task-handover-decide.js';
import { newHandoverAsk, postHandover, readHandoverPlan, readHandoverResult, readHandoverReview, type AcceptBody, type HandoverAnswer, type HandoverReplies } from '../task-handover-bridge.js';
import { handoverCan, type HandoverDecision, type HandoverPlan, type HandoverRefused, type HandoverReview, type HandoverWritten } from '../task-handover.js';
import { reviewCount, reviewRuns, reviewMoved } from '../task-handover-review.js';
import { sourceText } from '../task-handover-accept.js';
import { handoverUnsure } from '../task-handover-view.js';
import { getCurrentLanguage, strings } from '../strings.js';
import { inDeviceMode } from './device-mode-ui.js';
import type { Accept } from './handover-accept-ui.js';
import { atResearch, button, whereOf } from './handover-give-ui.js';
import { dropHeld, isHeld } from './handover-held.js';
import { ASIDE_MAX, LOST_AFTER, REVIEW_EVERY_MS, reviewOffered, reviewsOther, reviewWhen } from './handover-review-ui.js';
import { uiModule } from './module.js';
import { el, fetchStatus, researchSession, type LiveSession } from './research-ui.js';
import { showProgressToast, type ProgressToastHandle } from './toast.js';

/** A plan that changed right then is asked once more, so many times. */
const START_TRIES = 3;
/** Reviewed but not said to be written for so many questions: it did not come to it. */
const WRITE_WAIT = 15;
/** Nothing is known to run after so many questions. */
const IDLE_MAX = 3;
const TOAST_MS = 10_000;

export interface AutoHold {
    /** It runs (the choices are locked); written; or it did not come to writing and a person decides. */
    state: 'run' | 'done' | 'off';
    own: boolean;
    stopped: boolean;
    /** Why it did not come to writing. */
    why: string;
    /** The whole sentence of it, where no reason fits: a person decides, nothing failed. */
    say?: string;
    written: HandoverWritten;
    decisions: HandoverDecision[];
    left: HandoverReview['left'];
    sum: AutoLeft;
    conflicts: number;
    /** The conflicts the agent proposed something at; none where it was unsure or said nothing. */
    proposed: number;
    undo: boolean;
    /** The tasks of what was written. */
    tasks: string[];
    toast: ProgressToastHandle | null;
}

const NONE: AutoLeft = { n: 0, same: 0, changes: 0, mismatch: 0, fresh: 0 };
const newAuto = (own: boolean): AutoHold => ({ state: 'run', own, stopped: false, why: '', written: {}, decisions: [], left: [], sum: NONE, conflicts: 0, proposed: 0, undo: false, tasks: [], toast: null });

const L = (): typeof strings.live.handover => strings.live.handover;
const lang = (): ReturnType<typeof getCurrentLanguage> => getCurrentLanguage();
const later = (ms: number): Promise<void> => new Promise(done => { setTimeout(done, ms); });

function whyText(r: HandoverRefused | undefined): string {
    const t = L();
    if (r?.code === 'review.running') return t.whyOther;
    if (r?.code === 'result.moved') return t.whyMoved;
    if (r?.code === 'handover.decide-human') return t.whyOff;
    if (r?.code === 'review.limit') return t.whyLimit(r.params.at ? reviewWhen(r.params.at) : '');
    return r?.code === 'review.no-agent' ? (inDeviceMode() ? t.whyNoAgentDevice : t.whyNoAgent) : t.whyFailed;
}

/** The decisions as lines: what, "decided by the agent", taken or not, the reason and the source (their text only as text). */
export function decidedList(list: readonly HandoverDecision[]): HTMLElement {
    const ul = el('ul', 'handover-items handover-decided');
    for (const d of list) {
        const text = ul.appendChild(el('li', 'handover-item')).appendChild(el('div', 'handover-item-text'));
        const title = text.appendChild(el('p', 'handover-item-title', d.person && d.person.name !== d.title ? `${d.person.name}, ${d.title}` : d.title));
        title.append(' ', el('span', 'handover-tag handover-tag--agent', strings.research.hypoByAgent));
        const w = decidedWord(d, lang());
        const said = text.appendChild(el('p', 'handover-item-value'));
        said.appendChild(el('span', '', w.on ? '✓ ' : '– ')).setAttribute('aria-hidden', 'true');
        said.append(w.text);
        if (d.reason) text.appendChild(el('p', 'handover-quiet handover-reason', L().reviewReason(d.reason.cut ? `${d.reason.text}…` : d.reason.text, d.source ? sourceText(d.source) : '')));
    }
    return ul;
}

/** What the agent decided in a result, unfolded in the Diary: kept over a redraw; null while it is read, false when it could not be. */
const diaryShown = new Map<string, readonly HandoverDecision[] | null | false>();

export const handoverAutoMethods = uiModule({
    // ==================== THE START ====================

    /** The overview a person decides in, unless the agent decides this result or has. */
    async handoverAcceptPlan(o: Accept): Promise<void> {
        if (!await this.handoverAutoOpen(o) && this.handoverAcceptShown(o)) this.handoverAcceptStep(o, 'plan');
    },

    /** Whether the agent decides (it runs, has written, did not come to it) or starts to; else false. */
    async handoverAutoOpen(o: Accept): Promise<boolean> {
        const plan = o.plan!;
        const own = handoverSource(plan) === 'own';
        if (!handoverCan(o.where.features, inDeviceMode()).decide || !reviewOffered(o)) return false;
        const r = await readHandoverReview(o.where.base, o.sha);
        if (!this.handoverAcceptShown(o)) return true;
        const v = r.ok ? r.value : null;
        if (plan.again) return this.handoverAutoWritten(o, v);
        if (v?.auto && (reviewRuns(v) || v.state === 'done')) {
            this.handoverAutoRuns(o, own);
            void this.handoverAutoFollow(o);
            return true;
        }
        // One's own, undone: a person confirms it; the agent does not write it again by itself.
        if (o.undone) return false;
        // Stopped or failed before: a person decides; the agent is asked again only by them.
        if (!own && v?.auto && (v.state === 'stopped' || v.state === 'failed')) {
            this.handoverAutoOff(o, v);
            return true;
        }
        // What the agent wrote and a person undid is not written by it again; choices made by hand are never passed over.
        if (!autoWorth(plan) || o.rev.hand.size || reviewRuns(v) || (!own && v?.state === 'written')) return false;
        // Asked now: the choice may have been changed since the last look, and an agent starts by it.
        const said = await fetchStatus(`${o.where.base}/status`).catch(() => null);
        if (!this.handoverAcceptShown(o)) return true;
        if (said?.handover?.decides[own ? 'own' : 'other'] !== 'agent') return false;
        await this.handoverAutoStart(o, own);
        return true;
    },

    /** The person opened the file: the research starts the agent and writes itself when it is done. */
    async handoverAutoStart(o: Accept, own: boolean): Promise<void> {
        const w = o.where;
        const target = await this.handoverTarget(w);
        if (!target) {
            o.note = L().errPair;
            this.handoverAcceptStep(o, 'plan');
            return;
        }
        for (let i = 1; ; i++) {
            const base = o.plan!.base;
            const body: AcceptBody = own ? { file: o.sha, base, own: true, auto: true } : { file: o.sha, base, take: [], auto: true };
            o.body = body;
            if (!o.auto) this.handoverAutoRuns(o, own);
            let r = undefined as HandoverAnswer<HandoverReplies['accept']> | undefined;
            await this.researchWindowLock(w.treeId, false, async () => { r = await postHandover(target, 'accept', o.ask, body); });
            if (r?.ok) {
                o.ask = newHandoverAsk();
                if ('result' in r.value) {
                    this.handoverAutoGone(o);
                    this.handoverAcceptEnded(o, r.value);
                } else await this.handoverAutoFollow(o);
                return;
            }
            if (r && (handoverUnsure(r.refused) || (r.refused.code === 'review.running' && !reviewsOther(o, r.refused)))) {
                await this.handoverAutoFollow(o);
                return;
            }
            o.ask = newHandoverAsk();
            const now = r?.refused.code === 'result.moved' ? r.refused.params.plan : undefined;
            if (now && i < START_TRIES) {
                this.takeHandoverPlan(o, now);
                continue;
            }
            // Refused before it began: nothing was written, one's own result goes as when a person decides.
            if (own) {
                if (r?.refused.code === 'handover.decide-human') {
                    // A person decides one's own results after all: nothing failed.
                    this.handoverAutoGone(o);
                    o.auto = null;
                } else this.handoverAutoWhy(o, whyText(r?.refused));
                await this.handoverAcceptDo(o, { file: o.sha, base: o.plan!.base, own: true });
            } else this.handoverAutoOff(o, r?.refused ?? null);
            return;
        }
    },

    handoverAutoRuns(o: Accept, own: boolean): void {
        o.auto = newAuto(own);
        o.rev.review = null;
        if (!own) {
            this.handoverAcceptStep(o, 'plan');
            return;
        }
        // One's own computer has no overview: a notice with how far it is.
        this.closeHandoverAccept();
        o.auto.toast = showProgressToast({ title: this.handoverAutoSays(o), cancel: () => void this.handoverReviewStop(o), cancelLabel: L().reviewStop });
    },

    handoverAutoSays(o: Accept): string {
        const r = o.rev.review;
        const total = r?.total || reviewCount(o.plan!);
        return o.auto?.own ? L().computerReviewing(o.plan!.result.from.name, r?.done ?? 0, total) : (inDeviceMode() ? L().autoRunningDevice : L().autoRunning)(r?.done ?? 0, total);
    },

    handoverAutoGone(o: Accept): void {
        o.auto?.toast?.close();
        if (o.auto) o.auto.toast = null;
        o.rev.watch++;
        dropHeld(o);
    },

    // ==================== FOLLOWED ====================

    async handoverAutoFollow(o: Accept): Promise<void> {
        const h = o.rev;
        const mine = ++h.watch;
        for (let silent = 0, idle = 0, waits = 0; ;) {
            const r = await readHandoverReview(o.where.base, o.sha);
            if (h.watch !== mine || o.auto?.state !== 'run') return;
            if (r.ok) {
                const v = r.value;
                silent = 0;
                h.lost = false;
                if (v.state === 'written') return this.handoverAutoEnded(o, v);
                if (v.state === 'stopped' || v.state === 'failed') return this.handoverAutoOff(o, v);
                if ((v.state === 'idle' && ++idle >= IDLE_MAX) || (v.state === 'done' && ++waits >= WRITE_WAIT)) return this.handoverAutoOff(o, null);
                h.review = v.state === 'idle' ? null : v;
                this.handoverReviewFill(o);
            } else if (!handoverUnsure(r.refused)) return this.handoverAutoOff(o, r.refused);
            else if (++silent >= LOST_AFTER) {
                h.lost = true;
                if (silent >= ASIDE_MAX && !this.handoverAcceptShown(o)) {
                    this.handoverAutoGone(o);
                    return;
                }
            }
            this.handoverAutoDraw(o);
            await later(REVIEW_EVERY_MS);
        }
    },

    handoverAutoDraw(o: Accept): void {
        const a = o.auto;
        if (a?.toast) a.toast.update({ title: this.handoverAutoSays(o), step: o.rev.lost ? strings.live.handover.autoLost : '', cancel: o.rev.busy !== 'stop' });
        else this.handoverReviewDraw(o);
    },

    // ==================== HOW IT ENDED ====================

    handoverAutoWhy(o: Accept, why: string, stopped = false): void {
        this.handoverAutoGone(o);
        o.auto = { ...newAuto(!!o.auto?.own), state: 'off', stopped, why };
    },

    /** Not written: said why, with what the agent managed filled in; a person decides. */
    async handoverAutoOff(o: Accept, r: HandoverReview | HandoverRefused | null): Promise<void> {
        const v = r && 'state' in r ? r : null;
        const own = handoverSource(o.plan!) === 'own';
        const shown = this.handoverAcceptShown(o);
        const kept = isHeld(o);
        const code = (v ? v.refusal : r as HandoverRefused | null)?.code;
        // Turned back to a person while the agent looked at it: nobody stopped it.
        const human = code === 'handover.decide-human';
        const stopped = v?.state === 'stopped' && !human;
        this.handoverAutoWhy(o, stopped ? L().whyStopped : whyText(v ? v.refusal : r as HandoverRefused | undefined ?? undefined), stopped);
        o.auto!.own = own;
        if (human) o.auto!.say = v ? L().autoTurnedOff : L().autoHuman;
        // The research wrote what it writes without the agent: how, it says itself.
        if (own) return this.handoverAcceptFind(o);
        o.rev.review = v;
        // It changed under the look: the proposals go over the plan of now.
        if (!reviewMoved(v) || !await this.handoverReviewReplan(o)) this.handoverReviewFill(o);
        if (shown && this.handoverAcceptShown(o)) this.handoverAcceptStep(o, 'plan');
        else if (kept || shown) {
            this.handoverReviewHold(o);
            this.showToast(o.auto!.say || (stopped ? L().autoStopped : L().autoFailed(o.auto!.why)), TOAST_MS, { kind: 'handover-accept', action: { label: L().continueAccept, run: () => this.handoverReviewContinue(o) } });
        }
    },

    /** Written: the tree of now, what the agent decided and what it left. */
    async handoverAutoEnded(o: Accept, v: HandoverReview): Promise<void> {
        const own = o.auto!.own;
        const shown = this.handoverAcceptShown(o);
        const before = o.plan!;
        const conflicts = new Set(before.conflicts.map(c => c.key));
        const tasks = planTasksNow(before).map(x => x.id);
        this.handoverAutoGone(o);
        const mine = o.rev.watch;
        void this.handoverTreeLoad(o.where, v.written?.head ?? '');
        const s = researchSession();
        if (s && atResearch(o.where, s)) this.researchStatusAfterWrite(s);
        o.where.screen?.done();
        const [res, plan] = await Promise.all([readHandoverResult(o.where.base, before.result.id), readHandoverPlan(o.where.base, o.sha)]);
        if (o.rev.watch !== mine) return;
        const state = res.ok ? res.value : null;
        this.handoverAutoDone(o, v, state?.decisions ?? [], { ...state?.written, ...v.written }, !state || state.undo, plan.ok ? plan.value : null, conflicts, tasks);
        const a = o.auto!;
        if (!own && shown && this.handoverAcceptShown(o)) {
            this.handoverAcceptStep(o, 'plan');
            return;
        }
        const t = L();
        const waits = a.sum.n + (own ? a.conflicts : 0);
        const show = (): void => (own ? o.where.screen ? o.where.screen.waiting() : this.openResearchOverview(waits ? { showWaiting: true } : {}) : this.showHandoverAccept({ where: o.where, sha: o.sha, name: o.name, file: o.file, rest: true }));
        this.showToast(own ? t.computerDecided(before.result.from.name, writtenWords({ new: a.written.new, changes: a.written.changes }, lang()), waits) : autoDoneText(a.written, a.decisions, a.sum, lang()), TOAST_MS, {
            kind: 'handover-accept', action: { label: t.show, run: show },
            ...(a.undo && tasks[0] ? { more: { label: t.undoAccept, run: () => this.showHandoverUndo(o.where, tasks[0]!, null, tasks) } } : {}),
        });
    },

    /** A result taken over before: whether the agent did, and with what left. */
    async handoverAutoWritten(o: Accept, v: HandoverReview | null): Promise<boolean> {
        const plan = o.plan!;
        const r = await readHandoverResult(o.where.base, plan.result.id);
        if (!this.handoverAcceptShown(o)) return true;
        if (!r.ok || r.value.state !== 'accepted' || !agentDecisions(r.value.decisions).length) return false;
        const said = v?.state === 'written' ? v : null;
        o.auto = newAuto(handoverSource(plan) === 'own');
        this.handoverAutoDone(o, said, r.value.decisions, { ...r.value.written, ...said?.written }, r.value.undo, plan, new Set(plan.conflicts.map(c => c.key)), plan.tasks.map(x => x.id));
        this.handoverAcceptStep(o, 'plan');
        return true;
    },

    handoverAutoDone(o: Accept, v: HandoverReview | null, decisions: readonly HandoverDecision[], written: HandoverWritten, undo: boolean, plan: HandoverPlan | null, conflicts: ReadonlySet<string>, tasks: string[]): void {
        const left = v?.left ?? [];
        const rest: HandoverPlan = plan ?? { ...o.plan!, new: [], newMore: 0, changes: [], same: [], conflicts: [], leads: [], notes: [], counts: {} };
        // Another plan by the agent's own write: nothing of it is a change to be told of.
        o.plan = null;
        o.choices = noChoices();
        o.rev.hand.clear();
        o.rev.review = v;
        o.moved = [];
        o.was = new Map();
        o.changed = false;
        o.auto = { ...newAuto(!!o.auto?.own), state: 'done', written, undo, tasks, left, decisions: agentDecisions(decisions), conflicts: conflicts.size, proposed: conflictsProposed(v, conflicts), sum: autoLeft(rest, left, conflicts) };
        this.takeHandoverPlan(o, rest);
        this.handoverReviewFill(o);
        this.handoverAutoFill(o);
    },

    /** What is left of the new is written only when a person ticks it. */
    handoverAutoFill(o: Accept): void {
        if (o.auto?.state !== 'done' || !o.plan) return;
        for (const k of leftUnticked(o.plan, o.rev.hand)) o.choices = chooseSkip(o.choices, k, true);
        if (o.moreFrom !== null && !o.moreFailed) void this.moreHandoverNew(o);
    },

    // ==================== DRAWN ====================

    /** The first line while it runs: that the agent decides, and where that is set. */
    drawHandoverAutoLead(where: Accept['where'], lead: HTMLElement): void {
        const [before, after] = L().autoLead;
        const name = strings.treeSettings.title;
        if (lead.textContent === before + name + after) return;
        const link = button('link-button', name, 'handover-auto-setting', () => {
            void this.showResearchTreeSettings(where.treeId, { group: 'handover' });
        });
        lead.replaceChildren(before, link, after);
    },

    /** No choice is made while the agent decides. */
    lockHandoverPlan(body: HTMLElement): void {
        for (const c of body.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, [role="radio"]')) c.disabled = true;
    },

    drawHandoverAutoDone(o: Accept, body: HTMLElement): void {
        const a = o.auto!;
        const t = L();
        const quiet = (text: string): void => { body.appendChild(el('p', 'handover-quiet', text)); };
        quiet([t.autoDoneNote, a.conflicts ? t.autoDoneConflicts(a.conflicts, a.proposed) : ''].filter(Boolean).join(' '));
        const p = o.plan!;
        if (a.sum.n && !p.changes.length && !p.same.length && !p.new.length) quiet(t.autoGoneNote);
    },

    drawHandoverDecided(o: Accept, body: HTMLElement): void {
        const list = o.auto!.decisions;
        if (!list.length) return;
        const s = body.appendChild(el('section', 'handover-sec'));
        const h = s.appendChild(el('h3', 'handover-sec-head', L().secDecided(list.length)));
        h.id = 'handover-sec-decided';
        s.setAttribute('aria-labelledby', h.id);
        s.appendChild(decidedList(list));
    },

    // ==================== WHERE ELSE IT IS SAID ====================

    /** An acceptance the agent decided, in the Diary: its decisions with their reasons, read when asked for. */
    drawHandoverDiaryDecided(text: HTMLElement, s: LiveSession, result: string): void {
        const b = button('link-button handover-diary-look', L().decidedShow, `handover-diary-look-${result}`, () => {
            if (diaryShown.has(result)) {
                diaryShown.delete(result);
                draw();
                return;
            }
            diaryShown.set(result, null);
            draw();
            void readHandoverResult(whereOf(s).base, result).then(r => {
                if (!diaryShown.has(result)) return;
                diaryShown.set(result, r.ok ? agentDecisions(r.value.decisions) : false);
                if (host.isConnected) draw();
                else this.handoverAsksDrawn(s);
            });
        });
        const click = b.onclick;
        b.onclick = (e) => {
            e.stopPropagation();
            click?.call(b, e);
        };
        const host = el('div', 'handover-diary-decided');
        const draw = (): void => {
            const said = diaryShown.get(result);
            b.setAttribute('aria-expanded', String(said !== undefined));
            host.hidden = said === undefined;
            if (said === undefined) host.replaceChildren();
            else host.replaceChildren(said === null ? el('p', 'handover-quiet', L().acceptReading) : said === false ? el('p', 'handover-quiet', L().decidedFailed)
                : said.length ? decidedList(said) : el('p', 'handover-quiet', L().decidedNone));
        };
        host.onclick = (e) => e.stopPropagation();
        draw();
        text.append(b, host);
    },

    /** Under the tasks of a file handed over: a result of it decided by the agent with something left, and the way to it. */
    drawHandedLeft(box: HTMLElement, s: LiveSession, tasks: readonly string[]): void {
        for (const w of s.waiting) {
            const a = w.handoverAsk;
            if (a?.kind !== 'result-left') continue;
            // Who decided it and the number of the result are only in the Diary, which may not be read yet; an older research names the tasks only there too.
            const said = s.changes.find(c => c.accept?.result === a.result && !c.accept.undone)?.accept;
            const of = a.tasks.length ? a.tasks : said?.by === 'agent' ? said.tasks : [];
            if (!of.some(t => tasks.includes(t))) continue;
            const p = box.appendChild(el('p', 'handover-quiet handover-left-row', said?.by === 'agent' ? L().autoRow(said.n || 1, a.items) : L().leftRow(said?.n ?? 0, a.items)));
            if (handoverCan(s.features, inDeviceMode()).one) p.append(' ', button('link-button', L().decide, `handover-left-${a.result}`, () => this.handoverLeftOpen(w.id)));
        }
    },

    /** "waits for a person", "the agent was not sure", "not reviewed": why an item was left; '' none of these. */
    handoverLeftTag(o: Accept, key: string): string {
        return o.auto?.state === 'done' ? leftTag(o.auto.left.find(l => l.key === key)?.why, lang()) : '';
    },
});
