/**
 * Taking over the result of a task handed over (spec 201, A3): the overview "Accept the result" with everything the file
 * brings, what a person ticks and says there, the write as one change of the research, how it ended when the answer was
 * lost, and undoing it. A result from one's own computer is written at once, without the overview.
 *
 * Nothing is ticked and nobody joined in advance; what goes to the research is told by task-handover-accept.ts.
 */

import { focusBack } from './handover-focus.js';
import {
    changeSays, onlyStatus, acceptBody, acceptButton, acceptedFrom, acceptedLead, acceptLanded, acceptLead, acceptParts, acceptSum, changeTakeable, chooseChanges, chooseSame, conflictWords, keepChoices, newCount, newWords,
    askedNew, noChoices, nothingToDecide, planClosed, planItemTitle, planTaskDone, planTasksNow, skippedNew, sourceText, takenChanges, undecided, undoBlockedText, undoneHanded, undoneTogether, tasksListed, writtenWords, type AcceptChoices, type AcceptPart,
    type SameChoice,
} from '../task-handover-accept.js';
import {
    handoverScanUrl, newHandoverAsk, postHandover, putHandoverFile, readHandoverJob, readHandoverPlan, readHandoverPlanMore, readHandoverResult, readHandoverUndo,
    type AcceptBody, type HandoverAnswer, type HandoverReplies,
} from '../task-handover-bridge.js';
import type { HandoverAccepted, HandoverPerson, HandoverPlan, HandoverRefused, HandoverUndoPreview, HandoverUndone, PlanChange, PlanSame } from '../task-handover.js';
import { handoverOffered, handoverRefusedText, handoverUnsure } from '../task-handover-view.js';
import { parseDeviceBridge } from '../research-link.js';
import { momentDayShown } from '../research-waiting-write.js';
import { DataManager } from '../data.js';
import { getCurrentLanguage, strings } from '../strings.js';
import type { PersonId } from '../types.js';
import { spinEl } from './busy.js';
import { inDeviceMode } from './device-mode-ui.js';
import { atResearch, button, whereOf, type Where } from './handover-give-ui.js';
import type { AutoHold } from './handover-auto-ui.js';
import { autoDoneText, restChosen } from '../task-handover-decide.js';
import { takeHeldAccept } from './handover-held.js';
import { newReviewHold, type ReviewHold, reviewsOther } from './handover-review-ui.js';
import { planProposals, reviewLead, reviewTally, reviewUsed, scanFindings } from '../task-handover-review.js';
import { LOST_ASIDE_MAX, LOST_EVERY_MS, LOST_NONE, lostOutcome } from '../handover-lost.js';
import { openImageViewer } from './image-viewer.js';
import { uiModule } from './module.js';
import { normalizeModal } from './modal-skeleton.js';
import { el, researchSession, type LiveChangeItem, type LiveSession } from './research-ui.js';

export const HANDOVER_ACCEPT_ID = 'handover-accept-modal';
export const HANDOVER_UNDO_ID = 'handover-undo-modal';
const JOB_EVERY_MS = 1000;
const JOB_SILENT_MAX = 6;
/** More changes than this get a tick for all and a list of their own. */
const CHANGES_FLAT = 3;
/** One's own computer: a research that changed right then is given the result again. */
const OWN_TRIES = 3;
/** People offered in the tree after a write. */
const PEOPLE_SHOWN = 6;

type Step =
    /** The overview is being read. */
    | 'reading'
    /** This very result is here already; the task was closed meanwhile. */
    | 'again' | 'early'
    | 'plan' | 'writing' | 'accepted' | 'failed'
    /** No answer to the write: asked until known; `back`: nothing was written. */
    | 'lost' | 'back';

export interface Accept {
    where: Where;
    file: File | null;
    sha: string;
    name: string;
    plan: HandoverPlan | null;
    choices: AcceptChoices;
    step: Step;
    /** The question of a closed task or a second time was answered. */
    asked: boolean;
    /** One's own computer's, taken over before and undone: a person decides it in the overview, as another's. */
    undone?: true;
    /** The parts whose new items are shown one by one. */
    openNew: Set<string>;
    /** How many tasks went in the file this result is of (0: not known). */
    total: number;
    /** Where the rest of the new is read from; null: all here. */
    moreFrom: number | null;
    moreBusy: boolean;
    moreFailed: boolean;
    /** The possible same person shown (of several), in each part. */
    at: Map<string, number>;
    /** What the tree said before, at the changes whose choice was taken back. */
    was: Map<string, string>;
    moved: ((c: AcceptChoices) => string)[];
    /** The research said another plan than the one decided over. */
    changed: boolean;
    ask: string;
    body: AcceptBody | null;
    sending: boolean;
    note: string;
    accepted: HandoverAccepted | null;
    refused: HandoverRefused | null;
    /** The agent's look at it. */
    rev: ReviewHold;
    /** The agent decides it, has, or did not come to it (§2.11); null: a person decides. */
    auto: AutoHold | null;
    /** How many decisions written followed the agent, how many a person made otherwise. */
    tally: { agent: number; human: number };
}

interface Undo {
    where: Where;
    task: string;
    /** The tasks written by it, when known. */
    tasks: readonly string[];
    preview: HandoverUndoPreview | null;
    refused: HandoverRefused | null;
    ask: string;
    sending: boolean;
    note: string;
    /** How many times it was asked for: a look at how one ended goes on only for the last. */
    tries: number;
}

let open: Accept | null = null;
let openedFrom: HTMLElement | null = null;
let undo: Undo | null = null;
let undoFrom: HTMLElement | null = null;
/** The scans of the overview shown, kept over its redraws. */
let thumbs = new Map<string, HTMLElement>();

const L = (): typeof strings.live.handover => strings.live.handover;
const lang = (): ReturnType<typeof getCurrentLanguage> => getCurrentLanguage();
const dayText = (iso: string): string => momentDayShown(iso, Date.now(), lang());
const later = (ms: number): Promise<void> => new Promise(done => { setTimeout(done, ms); });

function refusedText(r: HandoverRefused): string {
    return r.code === 'handover.file-gone' ? L().errFileGone : handoverRefusedText(r, lang(), dayText);
}

const isEmpty = (p: HandoverPlan): boolean => !newCount(p) && !p.changes.length && !p.same.length && !p.conflicts.length && !p.leads.length && !p.bad;

/** What waits of a result taken over before: the people first, the rest as a number. */
function leftWords(p: HandoverPlan): string {
    const t = L();
    const all = [...p.same.map(s => t.leftSame(s.tree.name)), ...p.changes.map(c => planItemTitle(c, lang())), ...p.conflicts.map(c => planItemTitle(c, lang()))];
    const rest = all.length - 2 + newCount(p) + p.leads.length;
    return [...all.slice(0, 2), ...(all.length < 2 ? (newCount(p) ? [t.sumNew(newCount(p))] : []) : rest > 0 ? [t.leftMore(rest)] : [])].join('; ');
}

const lifeText = (p: HandoverPerson): string => [p.born ? `* ${p.born}` : '', p.died ? `† ${p.died}` : ''].filter(Boolean).join('  ');

function personOf(refn: string): PersonId | null {
    return Object.values(DataManager.getData().persons).find(p => p.refn === refn)?.id ?? null;
}

/** The people of what was written, each once, only those of the tree shown. */
function touched(o: Accept): { id: PersonId; name: string }[] {
    const p = o.plan!;
    if (DataManager.getCurrentTreeId() !== o.where.treeId) return [];
    const said = [...p.same.filter(s => o.choices.same.get(s.key) === 'same').map(s => s.tree), ...takenChanges(p, o.choices).map(c => c.person), ...p.new.filter(n => !o.choices.skip.has(n.key)).map(n => n.person)];
    const out = new Map<string, { id: PersonId; name: string }>();
    for (const x of said) {
        const id = x?.id && !out.has(x.id) ? personOf(x.id) : null;
        if (id) out.set(x!.id!, { id, name: x!.name });
    }
    return [...out.values()].slice(0, PEOPLE_SHOWN);
}

export const handoverAcceptMethods = uiModule({
    // ==================== THE OVERVIEW ====================

    /** A result recognized by the research (its file put aside there): the overview, or straight to writing. */
    showHandoverAccept(o: { where: Where; sha: string; name: string; file?: File | null; from?: HTMLElement | null; rest?: boolean }): void {
        this.closeHandoverAccept();
        openedFrom = o.from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
        thumbs = new Map();
        // Closed while the agent looked at it: on with the choices made then, over the plan of now.
        const kept = takeHeldAccept(o.where, o.sha);
        const a: Accept = kept ? Object.assign(kept, { where: o.where, file: o.file ?? kept.file, note: '', sending: false }) : {
            where: o.where, file: o.file ?? null, sha: o.sha, name: o.name, plan: null, choices: noChoices(), step: 'reading', asked: !!o.rest, openNew: new Set(), total: 0, moreFrom: null, moreBusy: false,
            moreFailed: false, at: new Map(), was: new Map(), moved: [], changed: false, ask: newHandoverAsk(), body: null, sending: false, note: '', accepted: null, refused: null,
            rev: newReviewHold(), auto: null, tally: { agent: 0, human: 0 },
        };
        open = a;
        const overlay = el('div', 'modal-overlay active');
        overlay.id = HANDOVER_ACCEPT_ID;
        const modal = overlay.appendChild(el('div', 'modal modal--lg handover-modal handover-accept'));
        modal.setAttribute('role', 'dialog');
        modal.dataset.dialogKind = 'action';
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'handover-accept-title');
        modal.appendChild(el('div', 'modal-header')).id = 'handover-accept-head';
        modal.appendChild(el('div', 'handover-body')).id = 'handover-accept-body';
        modal.appendChild(el('div', 'buttons')).id = 'handover-accept-foot';
        document.body.appendChild(overlay);
        this.pushDialog(HANDOVER_ACCEPT_ID);
        normalizeModal(modal);
        this.renderHandoverAccept(true);
        void this.readHandoverAccept(a);
    },

    /** The dialog goes; a write under way goes on and its end is said below. */
    closeHandoverAccept(): void {
        const overlay = document.getElementById(HANDOVER_ACCEPT_ID);
        const was = open;
        open = null;
        thumbs = new Map();
        if (!overlay) return;
        overlay.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== HANDOVER_ACCEPT_ID);
        if (was) this.handoverReviewHold(was);
        focusBack(openedFrom);
        openedFrom = null;
    },

    handoverAcceptShown(o: Accept): boolean {
        return open === o;
    },

    handoverAcceptStep(o: Accept, step: Step): void {
        o.step = step;
        if (open === o) this.renderHandoverAccept(true);
        if (step === 'plan' && !o.auto) void this.handoverReviewWatch(o);
    },

    /** The plan read (again: the file is put aside once more, the research may have let it go). */
    async readHandoverAccept(o: Accept, put = false): Promise<void> {
        o.refused = null;
        o.note = '';
        this.handoverAcceptStep(o, 'reading');
        let r: HandoverAnswer<unknown> = { ok: true, value: null };
        if (put && o.file) r = await putHandoverFile(o.where.base, o.file, o.sha, o.name);
        const p = r.ok ? await readHandoverPlan(o.where.base, o.sha) : null;
        if (open !== o) return;
        if (!r.ok || !p || !p.ok) {
            o.refused = !r.ok ? r.refused : (p as { refused: HandoverRefused }).refused;
            this.handoverAcceptStep(o, 'failed');
            return;
        }
        this.takeHandoverPlan(o, p.value);
        const plan = o.plan!;
        const s = researchSession();
        const group = s?.researchId === o.where.researchId ? plan.tasks.map(t => s.handover?.handed[t.id]?.group?.tasks ?? 0) : [];
        o.total = Math.max(o.total, 0, ...group);
        const closed = planClosed(plan).length > 0;
        if (!o.asked && plan.again) this.handoverAcceptStep(o, 'again');
        else if (plan.result.from.kind === 'computer' && !plan.again) void this.handoverAcceptOwn(o);
        else if (!o.asked && closed) this.handoverAcceptStep(o, 'early');
        else void this.handoverAcceptPlan(o);
    },

    /** A plan came: the choices made in the one before hold only where it says the same. */
    takeHandoverPlan(o: Accept, plan: HandoverPlan): void {
        if (o.plan) {
            if (plan.base !== o.plan.base) o.changed = true;
            const ticked = o.choices.take;
            const m = keepChoices(o.plan, plan, o.choices);
            o.choices = m.choices;
            o.was = m.was;
            this.handoverReviewMoved(o, [...m.was.keys(), ...m.again]);
            o.moved = [
                ...plan.changes.filter(c => m.was.has(c.key) && ticked.has(c.key)).map(c =>
                    (now: AcceptChoices) => (now.take.has(c.key) ? '' : L().movedWhat(planItemTitle(c, lang())))),
                (now: AcceptChoices) => {
                    const left = m.again.filter(k => !now.same.has(k)).length;
                    return left ? L().movedSame(left) : '';
                },
            ];
        }
        o.plan = plan;
        o.at = new Map();
        o.moreFrom = newCount(plan) > plan.new.length ? plan.new.length : null;
        o.moreFailed = false;
        thumbs = new Map();
    },

    async moreHandoverNew(o: Accept): Promise<void> {
        const plan = o.plan;
        if (!plan || o.moreFrom === null || o.moreBusy) return;
        o.moreBusy = true;
        o.moreFailed = false;
        this.renderHandoverAccept();
        const r = await readHandoverPlanMore(o.where.base, o.sha, plan.base, o.moreFrom);
        o.moreBusy = false;
        if (open !== o || o.plan !== plan) return;
        if (r.ok) {
            const known = new Set(plan.new.map(n => n.key));
            const more = r.value.new.filter(n => !known.has(n.key));
            const total = newCount(plan);
            o.plan = { ...plan, new: [...plan.new, ...more], newMore: Math.max(0, total - plan.new.length - more.length), bad: plan.bad + r.value.bad };
            o.moreFrom = r.value.next !== null && r.value.next > o.moreFrom ? r.value.next : null;
            this.handoverReviewFill(o);
        } else if (r.refused.code === 'result.moved') {
            void this.readHandoverAccept(o);
            return;
        } else o.moreFailed = true;
        this.renderHandoverAccept();
    },

    renderHandoverAccept(fresh = false): void {
        const o = open;
        const modal = document.querySelector<HTMLElement>(`#${HANDOVER_ACCEPT_ID} .modal`);
        const head = document.getElementById('handover-accept-head');
        const body = document.getElementById('handover-accept-body');
        const foot = document.getElementById('handover-accept-foot');
        if (!o || !modal || !head || !body || !foot) return;
        const t = L();
        const plan = o.plan;
        const had = document.activeElement instanceof HTMLElement && modal.contains(document.activeElement) ? document.activeElement.id : '';
        const scroller = body.closest<HTMLElement>('.modal-body') ?? body;
        const top = scroller.scrollTop;
        const inner = [...body.querySelectorAll<HTMLElement>('.handover-changes')].map(l => l.scrollTop);
        modal.dataset.step = o.step;
        const wide = o.step === 'plan' && !!plan && (!nothingToDecide(plan) || !!o.rev.review || !!o.auto);
        modal.classList.toggle('modal--lg', wide);
        modal.classList.toggle('modal--md', !wide);

        const heading = el('div', 'handover-heading');
        const title = o.step === 'accepted' ? t.acceptedTitle : o.step === 'failed' ? t.acceptFailedTitle : t.acceptTitle;
        heading.appendChild(el('h2', '', title)).id = 'handover-accept-title';
        const task = plan?.tasks[0];
        const now = plan ? planTasksNow(plan).length : 0;
        const of = Math.max(o.total, plan?.tasks.length ?? 0);
        heading.appendChild(el('p', 'handover-sub', plan && of > 1
            ? [now === 1 ? planTasksNow(plan)[0]!.id : '', t.acceptSubMany(plan.result.n || 1, plan.result.from.name, now, of)].filter(Boolean).join(' · ') : plan
            ? t.acceptSub([task?.id, task?.what].filter(Boolean).join(' '), plan.result.n, plan.result.from.name) : o.name));
        const x = button('close-btn', '×', 'handover-accept-x', () => this.closeHandoverAccept());
        x.setAttribute('aria-label', strings.buttons.close);
        head.replaceChildren(heading, x);

        // The first line stays the same element: a screen reader hears what a choice changed in it.
        const lead = document.getElementById('handover-accept-lead') ?? el('p', 'handover-lead');
        lead.id = 'handover-accept-lead';
        lead.setAttribute('role', 'status');
        lead.classList.remove('handover-running');
        const say = (text: string): void => { if (lead.textContent !== text) lead.textContent = text; };
        const wait = (text: string): void => {
            if (lead.textContent !== text) lead.replaceChildren(spinEl(14), el('span', '', text));
            lead.classList.add('handover-running');
        };
        for (const c of [...body.children]) if (c !== lead && c.id !== 'handover-review') c.remove();
        if (body.firstChild !== lead) body.prepend(lead);
        if (plan) this.drawHandoverLook(o, plan, body);
        else document.getElementById('handover-review')?.remove();
        const reviewed = o.step === 'plan' && !!plan && !!o.rev.review && planProposals(plan, o.rev.review).size > 0;
        foot.replaceChildren();
        const note = foot.appendChild(el('span', 'research-send-dialog-note handover-note', o.note));
        note.id = 'handover-accept-note';
        const quiet = (text: string): void => { body.appendChild(el('p', 'handover-quiet', text)); };
        const close = (label = t.close, primary = false): void => {
            const b = foot.appendChild(button(primary ? 'primary' : 'secondary', label, 'handover-accept-close', () => this.closeHandoverAccept()));
            b.setAttribute('data-dismiss', '');
        };
        const act = (label: string, id: string, run: () => void): HTMLButtonElement => foot.appendChild(button('primary', label, id, run));
        switch (o.step) {
            case 'reading': wait(t.acceptReading); close(t.cancel); break;
            case 'again': {
                const when = plan!.again!.at ? dayText(plan!.again!.at) : '';
                const empty = isEmpty(plan!);
                say(empty ? t.alreadyTaken(plan!.result.n || 1, when) : t.alreadyTakenLeft(plan!.result.n || 1, when, leftWords(plan!)));
                close(empty ? t.close : t.notNow, empty);
                if (!empty) act(t.decide, 'handover-accept-decide', () => { o.asked = true; void this.handoverAcceptPlan(o); });
                break;
            }
            case 'early': {
                const closed = planClosed(plan!);
                const ids = (state: string): string => closed.filter(x => x.state === state).map(x => x.id).join(', ');
                say([ids('done') ? t.taskIsDone(ids('done')) : '', ids('dropped') ? t.taskIsDropped(ids('dropped')) : ''].filter(Boolean).join(' '));
                close(t.notNow);
                act(t.goOn, 'handover-accept-on', () => { o.asked = true; void this.handoverAcceptPlan(o); });
                break;
            }
            case 'plan': {
                if (o.auto?.state === 'run') {
                    this.drawHandoverAutoLead(o.where, lead);
                    quiet(t.autoLocked);
                    this.drawHandoverPlan(o, plan!, body);
                    this.lockHandoverPlan(body);
                    note.textContent = t.autoFoot;
                    close(t.close);
                    break;
                }
                if (o.auto?.state === 'done') {
                    this.drawHandoverAutoEnd(o, plan!, say, body, foot);
                    break;
                }
                // Said by the agent's part of the line when a proposal fell with it.
                const fell = reviewed && [...planProposals(plan!, o.rev.review).values()].some(p => !p.valid && !o.rev.hand.has(p.key));
                say([o.changed && !fell ? t.movedLead : '', reviewed ? reviewLead(plan!, o.rev.review!, o.choices, o.rev.hand, lang()) : acceptLead(plan!, o.choices, lang())].filter(Boolean).join(' '));
                this.drawHandoverPlan(o, plan!, body);
                const open1 = undecided(plan!, o.choices).length;
                const offChanges = plan!.changes.length > takenChanges(plan!, o.choices).length;
                note.textContent = o.note || [t.notYet, offChanges ? t.undecidedKept : '', open1 ? t.undecidedSame : ''].filter(Boolean).join(' ');
                close(t.notNow);
                const go = act(acceptButton(acceptSum(plan!, o.choices), lang()), 'handover-accept-do', () => void this.handoverAcceptDo(o));
                if (o.sending) {
                    go.setAttribute('aria-disabled', 'true');
                    go.prepend(spinEl(14), ' ');
                }
                break;
            }
            case 'writing': wait(t.acceptWriting); close(t.close); break;
            case 'accepted': this.drawHandoverAccepted(o, say, body, foot); break;
            case 'failed': {
                const r = o.refused!;
                say(handoverUnsure(r) ? (inDeviceMode() ? t.uploadLost : t.acceptDown) : refusedText(r));
                if (!handoverUnsure(r)) quiet(t.nothingWritten);
                const more = !['handover.archive', 'handover.no-key', 'handover.not-ours', 'result.newer', 'handover.newer'].includes(r.code);
                close(t.close, !more);
                // The research let the file go and it is not here either: it is chosen again.
                if (r.code === 'handover.file-gone' && !o.file) act(t.menuOpen, 'handover-accept-pick', () => this.researchActionOpenFile(o.where));
                // From a device it is not sent again for nothing: only a file let go is, with how much of it is there.
                else if (more && inDeviceMode()) act(t.retry, 'handover-accept-retry', () => {
                    if (r.code !== 'handover.file-gone') { void this.readHandoverAccept(o); return; }
                    this.closeHandoverAccept();
                    this.showHandoverOpen(o.file, { kind: 'result' }, null, '', o.where);
                });
                else if (more) act(t.retry, 'handover-accept-retry', () => void this.readHandoverAccept(o, true));
                break;
            }
            case 'lost': wait(t.acceptLost); close(t.close); break;
            case 'back':
                say(t.acceptBack);
                close(t.notNow);
                act(t.acceptAgain, 'handover-accept-again', () => void this.handoverAcceptDo(o, o.body!));
                break;
        }
        note.hidden = !note.textContent;
        const safe = [...foot.querySelectorAll<HTMLElement>('.primary'), ...foot.querySelectorAll<HTMLElement>('[data-dismiss]'), x];
        /** The first of them that takes the focus: one may be gone or locked, and the focus stays in the dialog. */
        const hold = (at: (HTMLElement | null)[], preventScroll = true): void => {
            for (const e of at) {
                e?.focus({ preventScroll });
                if (e && e === document.activeElement) return;
            }
        };
        if (fresh) {
            scroller.scrollTop = 0;
            const first = o.step === 'plan'
                ? body.querySelector<HTMLElement>('.is-moved input:not(:disabled)')
                    ?? (plan && undecided(plan, o.choices).length && !plan.changes.length ? body.querySelector<HTMLElement>('[role="radio"][tabindex="0"]') : null)
                : null;
            hold(first ? [first] : [...safe], first === null);
        } else {
            scroller.scrollTop = top;
            body.querySelectorAll<HTMLElement>('.handover-changes').forEach((l, i) => { l.scrollTop = inner[i] ?? 0; });
            if (had) hold([document.getElementById(had), ...safe]);
        }
    },

    /** Written by the agent: what it wrote, what is left with its choices, what it decided; the rest saved by a person. */
    drawHandoverAutoEnd(o: Accept, plan: HandoverPlan, say: (text: string) => void, body: HTMLElement, foot: HTMLElement): void {
        const t = L();
        const a = o.auto!;
        say(autoDoneText(a.written, a.decisions, a.sum, lang()));
        this.drawHandoverAutoDone(o, body);
        const rest = newCount(plan) + plan.changes.length + plan.same.length;
        if (!isEmpty(plan)) this.drawHandoverPlan(o, plan, body);
        this.drawHandoverDecided(o, body);
        const note = foot.querySelector<HTMLElement>('#handover-accept-note')!;
        note.textContent = o.note || (rest ? t.autoLeftNote : '');
        const task = a.tasks[0];
        if (a.undo && task) {
            const u = button('link-button handover-undo-link', t.undoAccept, 'handover-accept-undo', () => {
                const from = openedFrom;
                this.closeHandoverAccept();
                this.showHandoverUndo(o.where, task, from, a.tasks);
            });
            u.setAttribute('aria-haspopup', 'dialog');
            foot.prepend(u);
        }
        const close = foot.appendChild(button(rest ? 'secondary' : 'primary', rest ? t.notNow : t.finish, 'handover-accept-close', () => this.closeHandoverAccept()));
        close.setAttribute('data-dismiss', '');
        if (!rest) return;
        const go = foot.appendChild(button('primary', t.saveDecisions, 'handover-accept-do', () => void this.handoverAcceptDo(o)));
        go.disabled = o.moreFrom !== null || !restChosen(plan, o.choices, o.rev.hand);
        if (o.sending) {
            go.setAttribute('aria-disabled', 'true');
            go.prepend(spinEl(14), ' ');
        }
    },

    drawHandoverPlan(o: Accept, plan: HandoverPlan, body: HTMLElement): void {
        const t = L();
        const quiet = (at: HTMLElement, text: string): HTMLElement => at.appendChild(el('p', 'handover-quiet', text));
        // Said until it is decided again, by a person or by the agent.
        for (const m of o.moved) {
            const text = m(o.choices);
            if (text) quiet(body, text);
        }
        if (plan.tasks.length < 2) this.drawHandoverPart(o, plan, { ...plan, key: '' }, body);
        else {
            // The new ones not all sent yet: whose they all are is not known, they stay together.
            const whole = newCount(plan) !== plan.new.length;
            if (whole) this.drawHandoverPart(o, plan, { key: '', new: plan.new, changes: [], same: [], conflicts: [], leads: [], notes: [] }, body);
            for (const part of acceptParts(plan, !whole)) {
                const box = body.appendChild(el('section', 'handover-part'));
                box.dataset.part = part.key;
                if (part.task) {
                    const done = planTaskDone(plan, part.task);
                    const state = done === null || (part.task.state === 'done' && plan.before) ? '' : (done ? t.stateDone : t.stateUnfinished).toLocaleLowerCase(lang());
                    box.appendChild(el('h3', 'handover-part-head', t.secTask([part.task.id, part.task.what].filter(Boolean).join(' '), state)));
                } else if (part.shared) {
                    box.appendChild(el('h3', 'handover-part-head', t.secShared(part.shared)));
                    quiet(box, t.sharedOnceWrite);
                }
                this.drawHandoverPart(o, plan, part, box);
                if (box.childElementCount === 1 && !whole) quiet(box, t.acceptNothing);
            }
        }
        if (plan.tasks.length > 1 && plan.changes.length && plan.before?.notTaken) quiet(body, t.beforeNotTaken(plan.before.n, plan.before.notTaken));
        if (plan.bad) quiet(body, t.planBad(plan.bad));
        if (plan.leftOut) quiet(body, t.planLeftOut(plan.leftOut));
    },

    /** The items of one part of the overview; `part.key` '': the whole plan, the only headings are its own. */
    drawHandoverPart(o: Accept, plan: HandoverPlan, part: AcceptPart, body: HTMLElement): void {
        const t = L();
        const quiet = (at: HTMLElement, text: string): HTMLElement => at.appendChild(el('p', 'handover-quiet', text));
        const suffix = part.key ? `-${part.key}` : '';
        const section = (id: string, title: string): HTMLElement => {
            const s = body.appendChild(el('section', 'handover-sec'));
            const h = s.appendChild(el(part.key ? 'h4' : 'h3', 'handover-sec-head', title));
            h.id = `handover-sec-${id}${suffix}`;
            s.setAttribute('aria-labelledby', h.id);
            return s;
        };
        // One result with nothing to decide says it all in the first line; the items are one click away.
        const total = part.key ? part.new.length : newCount(plan);
        const open = o.openNew.has(part.key);
        const asked = o.auto?.state === 'done' ? askedNew(plan) : new Set<string>();
        const own = total - part.new.filter(n => asked.has(n.key)).length;
        if (own) {
            const s = section('new', t.secNew(own));
            const words = newWords(part.key ? { new: part.new, newMore: 0, counts: {} } : plan, lang());
            const line = s.appendChild(el('div', 'handover-new-line'));
            if (words && (!nothingToDecide(plan) || (o.rev.review && planProposals(plan, o.rev.review).size))) line.appendChild(el('span', 'handover-new-words', words));
            const b = line.appendChild(button('link-button', open ? t.lookHide : t.look, `handover-new-open${suffix}`, () => {
                if (!o.openNew.delete(part.key)) o.openNew.add(part.key);
                this.renderHandoverAccept();
            }));
            b.setAttribute('aria-expanded', String(open));
            const bad = scanFindings(part.new, planProposals(plan, o.rev.review)).bad;
            if (bad.length) line.insertBefore(el('span', 'handover-new-words handover-off', t.newScanSum(bad.length)), b);
            this.drawHandoverScanSays(o, plan, part.new, s);
            // What the agent left of the new is all above, each with its tick.
            if (o.auto?.state === 'done') line.remove();
            if (open && o.auto?.state !== 'done') {
                const ul = s.appendChild(el('ul', 'handover-items'));
                ul.id = `handover-new-list${suffix}`;
                b.setAttribute('aria-controls', ul.id);
                // Those that do not match their scan are above, with their ticks.
                for (const n of part.new.filter(x => !bad.includes(x))) {
                    const li = ul.appendChild(el('li', 'handover-item'));
                    const text = li.appendChild(el('div', 'handover-item-text'));
                    const title = planItemTitle(n, lang());
                    text.appendChild(el('p', 'handover-item-title', title));
                    if (n.value) text.appendChild(el('p', 'handover-item-value', n.value.cut ? `${n.value.text}…` : n.value.text));
                    if (n.source) quiet(text, sourceText(n.source));
                    this.appendHandoverThumb(o, li, `new:${n.key}`, n.scan, n.source ? sourceText(n.source) : title);
                }
                if (!part.key && o.moreFrom !== null) {
                    const more = s.appendChild(button('link-button', t.newMore(total - plan.new.length), 'handover-new-more', () => void this.moreHandoverNew(o)));
                    if (o.moreBusy) { more.setAttribute('aria-disabled', 'true'); more.prepend(spinEl(12), ' '); }
                }
                if (!part.key && o.moreFailed) quiet(s, t.newMoreFailed).setAttribute('role', 'alert');
            }
        }
        if (part.changes.length) this.drawHandoverChanges(o, plan, part, section);
        if (part.same.length) this.drawHandoverSame(o, plan, part, section);
        if (part.conflicts.length) {
            const s = section('conflicts', t.secConflicts(part.conflicts.length));
            const ul = s.appendChild(el('ul', 'handover-items'));
            for (const c of part.conflicts) {
                const text = ul.appendChild(el('li', 'handover-item')).appendChild(el('div', 'handover-item-text'));
                const title = text.appendChild(el('p', 'handover-item-title', planItemTitle(c, lang())));
                text.appendChild(el('p', 'handover-item-value', conflictWords(c, lang())));
                this.drawHandoverItemReview(o, plan, c.key, title, text, null, c);
                this.drawHandoverItemAgain(o, plan, c.key, text);
            }
            quiet(s, t.conflictLater);
        }
        if (part.leads.length) {
            const s = section('leads', t.secLeads(part.leads.length));
            const ul = s.appendChild(el('ul', 'handover-items'));
            for (const l of part.leads) ul.appendChild(el('li', 'handover-item')).appendChild(el('div', 'handover-item-text')).appendChild(el('p', 'handover-item-title', l.title));
            quiet(s, t.leadWhy);
        }
        if (part.notes.length) {
            const s = section('notes', t.secNotes(part.notes.length));
            for (const n of part.notes) {
                // Another person's text: only as text, with who it is from.
                const said = s.appendChild(el('div', 'handover-note-item'));
                said.append(el('p', 'handover-quote', n.text.cut ? `${n.text.text}…` : n.text.text), el('p', 'handover-quiet', `${t.noteFrom(n.from)} · ${t.notesOnly}`));
            }
        }
    },

    drawHandoverChanges(o: Accept, plan: HandoverPlan, part: AcceptPart, section: (id: string, title: string) => HTMLElement): void {
        const t = L();
        const all = part.changes;
        const suffix = part.key ? `-${part.key}` : '';
        const can = all.filter(changeTakeable);
        const on = takenChanges(part, o.choices).length;
        const s = section('changes', plan.before && plan.before.notTaken ? t.secChangesOther(all.length) : all.length > CHANGES_FLAT ? t.secChangesPicked(all.length, on) : t.secChanges(all.length));
        const choose = (keys: string[], yes: boolean): void => {
            this.handoverByHand(o, keys, chooseChanges(o.choices, keys, yes));
        };
        if (all.length > CHANGES_FLAT && can.length > 1) {
            const label = s.appendChild(el('label', 'handover-check handover-check-all'));
            const input = label.appendChild(el('input'));
            input.type = 'checkbox';
            input.id = `handover-take-all${suffix}`;
            input.checked = on === can.length;
            input.indeterminate = on > 0 && on < can.length;
            input.onchange = () => choose(can.map(c => c.key), input.checked);
            label.appendChild(el('span', '', t.changesAll));
        }
        const ul = s.appendChild(el('ul', all.length > CHANGES_FLAT ? 'handover-items handover-changes is-long' : 'handover-items handover-changes'));
        if (all.length > CHANGES_FLAT) {
            ul.tabIndex = 0;
            ul.setAttribute('aria-labelledby', `handover-sec-changes${suffix}`);
        }
        for (const c of all) {
            const li = ul.appendChild(el('li', 'handover-item'));
            const label = li.appendChild(el('label', 'handover-check'));
            const input = label.appendChild(el('input'));
            input.type = 'checkbox';
            input.id = `handover-take-${c.key}`;
            input.checked = o.choices.take.has(c.key) && changeTakeable(c);
            input.disabled = !changeTakeable(c);
            input.onchange = () => choose([c.key], input.checked);
            const text = label.appendChild(el('span', 'handover-item-text'));
            const title = planItemTitle(c, lang());
            const head = text.appendChild(el('span', 'handover-item-title', title));
            const was = o.was.get(c.key);
            if (was !== undefined) {
                li.classList.add('is-moved');
                head.append(' ', el('span', 'handover-tag', t.changedMeanwhile));
            }
            text.appendChild(this.handoverChangeValue(c, was));
            for (const says of changeSays(c, lang())) text.appendChild(el('span', 'handover-item-value handover-says', says));
            if (c.source) text.appendChild(el('span', 'handover-quiet', sourceText(c.source)));
            this.drawHandoverItemReview(o, plan, c.key, head, text, input);
            this.drawHandoverItemAgain(o, plan, c.key, li);
            this.appendHandoverThumb(o, li, `change:${c.key}`, c.scan, c.source ? sourceText(c.source) : title);
        }
        if (!part.key && plan.before?.notTaken) s.appendChild(el('p', 'handover-quiet', t.beforeNotTaken(plan.before.n, plan.before.notTaken)));
    },

    /** "now about 1843 → proposed 12 Mar 1843", or what else the change means. */
    handoverChangeValue(c: PlanChange, was?: string): HTMLElement {
        const t = L();
        const v = el('span', 'handover-item-value');
        const now = c.now ? (c.now.cut ? `${c.now.text}…` : c.now.text) : '';
        if (!changeTakeable(c)) v.textContent = t.changeOdd;
        else if (c.into && !c.proposed) v.textContent = t.changeSame(now);
        else if ((c.sort === 'gone' || c.sort === 'back') && !c.proposed) v.textContent = t.changeGone(now);
        else if (onlyStatus(c)) v.textContent = t.changeSame(now);
        else v.append(was !== undefined && was !== now ? t.nowWas(now, was) : t.nowProposed(now), el('b', '', c.proposed!.cut ? `${c.proposed!.text}…` : c.proposed!.text));
        return v;
    },

    drawHandoverSame(o: Accept, plan: HandoverPlan, part: AcceptPart, section: (id: string, title: string) => HTMLElement): void {
        const t = L();
        const suffix = part.key ? `-${part.key}` : '';
        const n = part.same.length;
        // The first nobody decided yet (the agent was not sure, or its proposal fell); then the one gone to.
        const left = this.handoverReviewOpen(o, plan);
        const at = Math.min(o.at.get(part.key) ?? Math.max(0, part.same.findIndex(x => left.has(x.key))), n - 1);
        o.at.set(part.key, at);
        const s = section('same', t.secSame(n));
        const p: PlanSame = part.same[at]!;
        if (n > 1) {
            const nav = s.appendChild(el('div', 'handover-same-nav'));
            const go = (to: number, id: string): void => {
                o.at.set(part.key, to);
                this.renderHandoverAccept();
                const b = document.getElementById(id);
                (b && !b.hasAttribute('disabled') ? b : document.querySelector<HTMLElement>(`#handover-same${suffix} [role="radio"][tabindex="0"]`))?.focus({ preventScroll: true });
            };
            const prev = nav.appendChild(button('link-button', `‹ ${t.samePrev}`, `handover-same-prev${suffix}`, () => go(at - 1, `handover-same-prev${suffix}`)));
            prev.setAttribute('aria-label', t.samePrevAria);
            prev.disabled = at === 0;
            nav.appendChild(el('span', 'handover-count', t.sameAt(at + 1, n))).setAttribute('aria-live', 'polite');
            const next = nav.appendChild(button('link-button', `${t.sameNext} ›`, `handover-same-next${suffix}`, () => go(at + 1, `handover-same-next${suffix}`)));
            next.setAttribute('aria-label', t.sameNextAria);
            next.disabled = at === n - 1;
        }
        const cols = s.appendChild(el('div', 'handover-pcols'));
        const col = (label: string, who: HandoverPerson, more: string): void => {
            const c = cols.appendChild(el('div', 'handover-pcol'));
            c.append(el('span', 'handover-quiet', label), el('span', 'handover-pname', who.name));
            const life = lifeText(who);
            if (life) c.appendChild(el('span', 'handover-plife', life));
            if (more) c.appendChild(el('span', 'handover-quiet', more));
        };
        col(t.sameTree, p.tree, '');
        col(t.sameResult, p.result, p.brings.facts || p.brings.sources ? t.sameBrings(p.brings.facts ?? 0, p.brings.sources ?? 0) : '');
        const q = s.appendChild(el('p', 'handover-lead', t.sameQ));
        q.id = `handover-same-q${suffix}`;
        const group = s.appendChild(el('div', 'structure-choice handover-same'));
        group.id = `handover-same${suffix}`;
        group.setAttribute('role', 'radiogroup');
        group.setAttribute('aria-labelledby', q.id);
        const said = o.choices.same.get(p.key);
        const why = el('div', 'handover-item-text');
        if (this.drawHandoverItemReview(o, plan, p.key, null, why, group)) s.insertBefore(why, group);
        this.drawHandoverItemAgain(o, plan, p.key, why);
        const kinds: [SameChoice, string, string][] = [['same', t.sameYes, t.sameYesSays], ['other', t.sameNo, t.sameNoSays], ['later', t.sameLater, t.sameLaterSays]];
        const choose = (k: SameChoice): void => {
            this.handoverByHand(o, [p.key], chooseSame(o.choices, p.key, k));
            document.getElementById(`handover-same-${k}${suffix}`)?.focus({ preventScroll: true });
        };
        kinds.forEach(([k, title, says], i) => {
            const on = said === k;
            const b = group.appendChild(button('sel-opt', '', `handover-same-${k}${suffix}`, () => choose(k)));
            b.dataset.selForm = 'tile';
            b.setAttribute('role', 'radio');
            b.setAttribute('aria-checked', String(on));
            b.tabIndex = on || (!said && i === 0) ? 0 : -1;
            b.appendChild(el('span', 'structure-dot')).setAttribute('aria-hidden', 'true');
            b.appendChild(el('span', 'option-text')).append(el('span', 'option-title', title), el('span', 'option-desc', says));
            b.onkeydown = (e) => {
                const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
                if (!step) return;
                e.preventDefault();
                choose(kinds[(i + step + kinds.length) % kinds.length]![0]);
            };
        });
    },

    /** A scan of the file beside its item, from the research; opened whole in the viewer. */
    appendHandoverThumb(o: Accept, at: HTMLElement, key: string, scan: string | undefined, what: string): void {
        if (!scan) return;
        const kept = thumbs.get(key);
        if (kept) {
            at.appendChild(kept);
            return;
        }
        const url = handoverScanUrl(o.where.base, o.sha, scan);
        const b = el('button', 'handover-thumb');
        b.type = 'button';
        b.id = `handover-scan-${key.replace(':', '-')}`;
        b.title = L().scanOf(what);
        b.setAttribute('aria-label', L().scanOf(what));
        const img = b.appendChild(el('img'));
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.src = url;
        img.onerror = (e) => {
            // On a paired device the browser asks the address itself in vain; its bytes come through the tunnel, or its own word that they do not.
            if (typeof e !== 'string' && e.isTrusted && parseDeviceBridge(img.getAttribute('src'))) return;
            const gone = el('span', 'handover-quiet handover-thumb-gone', L().scanFailed);
            thumbs.set(key, gone);
            b.replaceWith(gone);
        };
        b.onclick = () => openImageViewer(url, () => { if (b.isConnected) b.focus({ preventScroll: true }); });
        thumbs.set(key, b);
        at.appendChild(b);
    },

    // ==================== THE WRITE ====================

    /** One's own computer: everything the research writes by itself, no overview; once undone (or not known whether), a person confirms it. */
    async handoverAcceptOwn(o: Accept): Promise<void> {
        const plan = o.plan!;
        const r = await readHandoverResult(o.where.base, plan.result.id);
        if (!this.handoverAcceptShown(o)) return;
        if (!r.ok || r.value.state === 'undone') {
            o.undone = true;
            if (!o.asked && planClosed(plan).length) this.handoverAcceptStep(o, 'early');
            else await this.handoverAcceptPlan(o);
            return;
        }
        if (await this.handoverAutoOpen(o)) return;
        await this.handoverAcceptDo(o, { file: o.sha, base: o.plan!.base, own: true });
    },

    /** The choices of the overview written (`body`: the very same request once more, or one's own computer). */
    async handoverAcceptDo(o: Accept, body?: AcceptBody): Promise<void> {
        const plan = o.plan;
        if (!plan || o.sending) return;
        o.sending = true;
        o.note = '';
        o.body = body ?? acceptBody(o.sha, plan, o.choices, reviewUsed(plan, o.rev.review));
        const own = 'own' in o.body;
        if (own || body) this.handoverAcceptStep(o, 'writing');
        else if (open === o) this.renderHandoverAccept();
        const w = o.where;
        const target = await this.handoverTarget(w);
        if (!target) {
            o.sending = false;
            o.note = L().errPair;
            this.handoverAcceptStep(o, 'plan');
            return;
        }
        for (let i = 1; ; i++) {
            let r = undefined as HandoverAnswer<HandoverReplies['accept']> | undefined;
            await this.researchWindowLock(w.treeId, false, async () => { r = await postHandover(target, 'accept', o.ask, o.body!); });
            if (!r) {
                o.sending = false;
                this.handoverAcceptStep(o, 'plan');
                return;
            }
            if (r.ok) {
                o.sending = false;
                if ('auto' in r.value) return;
                if ('job' in r.value) await this.handoverAcceptFollow(o, r.value.job);
                else this.handoverAcceptEnded(o, r.value);
                return;
            }
            if (handoverUnsure(r.refused)) {
                o.sending = false;
                this.handoverAcceptStep(o, 'lost');
                await this.handoverAcceptFind(o);
                return;
            }
            // Refused for sure: the next request is another one.
            o.ask = newHandoverAsk();
            // The agent began to decide it meanwhile, from elsewhere: nothing was written, it is followed.
            if (r.refused.code === 'review.running' && !own && !reviewsOther(o, r.refused)) {
                o.sending = false;
                this.handoverAutoRuns(o, false);
                await this.handoverAutoFollow(o);
                return;
            }
            const now = r.refused.code === 'result.moved' ? r.refused.params.plan : undefined;
            if (now) {
                this.takeHandoverPlan(o, now);
                if (own && i < OWN_TRIES) {
                    o.body = { file: o.sha, base: now.base, own: true };
                    continue;
                }
                o.sending = false;
                this.handoverAcceptStep(o, 'plan');
                if (open !== o) this.showToast(L().movedLead, 8000, { kind: 'handover-accept', alert: true });
                return;
            }
            o.sending = false;
            this.handoverAcceptFail(o, r.refused);
            return;
        }
    },

    /** A large result: written by a work of the research. */
    async handoverAcceptFollow(o: Accept, job: string): Promise<void> {
        this.handoverAcceptStep(o, 'writing');
        for (let silent = 0; ;) {
            const r = await readHandoverJob(o.where.base, job);
            if (r.ok) {
                silent = 0;
                if (r.value.state === 'done') break;
                if (r.value.state !== 'running') {
                    o.ask = newHandoverAsk();
                    this.handoverAcceptFail(o, r.value.refusal ?? { code: 'unknown', status: 0, bridgeCode: '', params: {} });
                    return;
                }
            } else if (!handoverUnsure(r.refused) || ++silent >= JOB_SILENT_MAX) break;
            await later(JOB_EVERY_MS);
        }
        await this.handoverAcceptFind(o);
    },

    /** How it ended, asked of the research until it says: written as a whole, or nothing of it. */
    async handoverAcceptFind(o: Accept): Promise<void> {
        const plan = o.plan!;
        let none = 0;
        for (let aside = 0; aside < LOST_ASIDE_MAX;) {
            const r = await readHandoverResult(o.where.base, plan.result.id);
            if (r.ok && acceptLanded(plan, r.value)) {
                this.handoverAcceptEnded(o, acceptedFrom(plan, r.value));
                return;
            }
            if (r.ok && ++none >= LOST_NONE) {
                this.handoverAcceptStep(o, 'back');
                if (open !== o) this.showToast(L().acceptBack, 10_000, { kind: 'handover-accept', alert: true });
                return;
            }
            if (!r.ok) {
                none = 0;
                if (o.step !== 'lost') this.handoverAcceptStep(o, 'lost');
            }
            if (open !== o) aside++;
            await later(LOST_EVERY_MS);
        }
    },

    handoverAcceptEnded(o: Accept, a: HandoverAccepted): void {
        o.accepted = a;
        o.tally = reviewTally(o.plan!, o.rev.review, o.choices, o.rev.hand);
        this.handoverReviewOver(o);
        const failed = o.auto?.state === 'off' && o.auto.own ? o.auto.why : '';
        void this.handoverTreeLoad(o.where, a.head ?? '');
        const s = researchSession();
        if (s && atResearch(o.where, s)) this.researchStatusAfterWrite(s);
        o.where.screen?.done();
        const own = !!o.body && 'own' in o.body;
        if (open === o && !own) {
            this.handoverAcceptStep(o, 'accepted');
            return;
        }
        if (open === o) this.closeHandoverAccept();
        const waits = (a.written.conflicts ?? 0) + o.plan!.same.length;
        const tasks = planTasksNow(o.plan!).map(x => x.id);
        this.showToast(failed ? L().computerNotReviewed(o.plan!.result.from.name, failed) : own ? L().computerWritten(o.plan!.result.from.name, writtenWords({ ...a.written, conflicts: 0 }, lang(), o.plan!.leads.length), waits) : acceptedLead(a, lang(), o.plan!.leads.length),
            8000, { kind: 'handover-accept', action: { label: L().show, run: () => (o.where.screen ? o.where.screen.waiting() : this.openResearchOverview(waits ? { showWaiting: true } : {})) },
                ...(own && o.where.screen && a.undo && tasks[0] ? { more: { label: L().undoAccept, run: () => this.showHandoverUndo(o.where, tasks[0]!, null, tasks) } } : {}) });
    },

    /**
     * The research changed the tree (a result taken over, undone, two people joined): its new head is only noted,
     * never the tree's own, and its version loads — at once where the tree is followed, else as from its menu.
     */
    async handoverTreeLoad(w: Where, head: string): Promise<void> {
        if (head && w.researchId) this.researchTakeOwnWriteHead(w.researchId, '', head);
        const ctx = this.researchSyncLink();
        if (!ctx || ctx.treeId !== w.treeId || await this.liveLoadAfterWrite(head)) return;
        await this.researchLoadNewer();
    },

    handoverAcceptFail(o: Accept, r: HandoverRefused): void {
        o.refused = r;
        this.handoverAcceptStep(o, 'failed');
        if (open !== o) this.showToast(`${refusedText(r)} ${L().nothingWritten}`, 8000, { kind: 'handover-accept', alert: true });
    },

    drawHandoverAccepted(o: Accept, say: (text: string) => void, body: HTMLElement, foot: HTMLElement): void {
        const t = L();
        const plan = o.plan!;
        const a = o.accepted!;
        say(acceptedLead(a, lang(), plan.leads.length, plan));
        const conflicts = a.written.conflicts ?? plan.conflicts.length;
        const people = plan.same.filter(s => (o.choices.same.get(s.key) ?? 'later') === 'later').map(s => s.result.name);
        const waits = [conflicts ? t.waitsConflicts(conflicts) : '', people.length ? t.waitsSame(people.slice(0, 3).join(', ') + (people.length > 3 ? ` + ${people.length - 3}` : '')) : ''].filter(Boolean);
        if (waits.length) {
            const row = body.appendChild(el('div', 'handover-row'));
            row.appendChild(el('span', 'handover-row-text', t.acceptedWaits(waits.join(', '))));
            row.appendChild(button('link-button', t.toWaiting, 'handover-accept-waiting', () => {
                this.closeHandoverAccept();
                if (o.where.screen) o.where.screen.waiting();
                else this.openResearchOverview({ showWaiting: true });
            }));
        }
        const off = plan.changes.length - takenChanges(plan, o.choices).length;
        if (off) body.appendChild(el('p', 'handover-quiet', t.notTaken(off)));
        const out = skippedNew(plan, o.choices).length;
        if (out) body.appendChild(el('p', 'handover-quiet', t.notTakenNew(out)));
        if (o.tally.agent || o.tally.human) body.appendChild(el('p', 'handover-quiet', t.acceptedReview(o.tally.agent, o.tally.human)));
        const list = touched(o);
        if (list.length) {
            const row = body.appendChild(el('div', 'handover-people'));
            row.appendChild(el('span', 'handover-quiet', t.peopleTouched));
            for (const p of list) {
                const b = row.appendChild(button('link-button', p.name, `handover-person-${p.id}`, () => {
                    this.closeHandoverAccept();
                    if (o.where.screen) o.where.screen.person(p.id);
                    else this.overviewShowPerson(p.id, 'docked');
                }));
                b.setAttribute('aria-label', `${t.peopleTouched}: ${p.name}`);
            }
        }
        const written = planTasksNow(plan).map(x => x.id);
        const task = written[0];
        if (a.undo && task) {
            body.appendChild(el('p', 'handover-quiet', t.undoInfo));
            const u = foot.appendChild(button('link-button handover-undo-link', t.undoAccept, 'handover-accept-undo', () => {
                const from = openedFrom;
                this.closeHandoverAccept();
                this.showHandoverUndo(o.where, task, from, written);
            }));
            u.setAttribute('aria-haspopup', 'dialog');
        }
        foot.appendChild(button('primary', t.finish, 'handover-accept-close', () => this.closeHandoverAccept())).setAttribute('data-dismiss', '');
    },

    // ==================== IN THE DIARY (§7) ====================

    /** A change that took a result over: the chip, from whom and which one, what was written; undone at the last one. */
    fillAcceptChange(text: HTMLElement, c: LiveChangeItem, s: LiveSession): boolean {
        const a = c.accept!;
        const t = L();
        text.append(el('span', 'live-kind', t.diaryChip), ' ', t.diaryFrom(a.from.name, a.from.kind === 'computer', a.n));
        if (a.by === 'agent') text.append(' ', el('span', 'live-kind handover-by-agent', strings.research.hypoByAgent));
        if (a.undone) text.append(' ', el('span', 'live-kind', t.diaryUndone));
        const words = writtenWords(a.written, lang(), 0);
        text.appendChild(el('span', 'research-overview__row-src', [a.tasks.length ? tasksListed(a.tasks, lang()) : '', words, a.review ? t.acceptedReview(a.review.agent, a.review.human) : ''].filter(Boolean).join(' · ')));
        const task = a.tasks[0];
        if (a.undo && task && !s.ended && !DataManager.isViewMode() && handoverOffered(s, inDeviceMode())) {
            const u = el('button', 'link-button handover-diary-undo', t.undoAccept);
            u.type = 'button';
            u.setAttribute('aria-haspopup', 'dialog');
            u.onclick = (e) => {
                e.stopPropagation();
                this.showHandoverUndo(whereOf(s), task, u, a.tasks);
            };
            text.appendChild(u);
        }
        if (a.by === 'agent') this.drawHandoverDiaryDecided(text, s, a.result);
        return false;
    },

    // ==================== UNDOING IT ====================

    /** Undoing the last acceptance of a task of the research shown (asked from the overview's own window). */
    handoverUndoHere(task: string): void {
        const s = researchSession();
        if (s && !s.ended) this.showHandoverUndo(whereOf(s), task);
    },

    /** "Undo accepting…": first what goes with it, or why it cannot be. */
    showHandoverUndo(where: Where, task: string, from?: HTMLElement | null, tasks: readonly string[] = []): void {
        this.closeHandoverUndo();
        undoFrom = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
        const u: Undo = { where, task, tasks, preview: null, refused: null, ask: newHandoverAsk(), sending: false, note: '', tries: 0 };
        undo = u;
        const overlay = el('div', 'modal-overlay active');
        overlay.id = HANDOVER_UNDO_ID;
        const modal = overlay.appendChild(el('div', 'modal modal--sm handover-modal'));
        modal.setAttribute('role', 'dialog');
        modal.dataset.dialogKind = 'confirm';
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'handover-undo-title');
        modal.setAttribute('aria-describedby', 'handover-undo-body');
        modal.appendChild(el('div', 'modal-header')).id = 'handover-undo-head';
        modal.appendChild(el('div', 'handover-body')).id = 'handover-undo-body';
        modal.appendChild(el('div', 'buttons')).id = 'handover-undo-foot';
        document.body.appendChild(overlay);
        this.pushDialog(HANDOVER_UNDO_ID);
        normalizeModal(modal);
        this.renderHandoverUndo();
        void this.readHandoverUndoNow(u);
    },

    closeHandoverUndo(): void {
        const overlay = document.getElementById(HANDOVER_UNDO_ID);
        undo = null;
        if (!overlay) return;
        overlay.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== HANDOVER_UNDO_ID);
        if (undoFrom?.isConnected) undoFrom.focus({ preventScroll: true });
        undoFrom = null;
    },

    async readHandoverUndoNow(u: Undo): Promise<void> {
        u.preview = null;
        u.refused = null;
        this.renderHandoverUndo();
        const r = await readHandoverUndo(u.where.base, u.task);
        if (undo !== u) return;
        if (r.ok) u.preview = r.value;
        else u.refused = r.refused;
        this.renderHandoverUndo();
    },

    renderHandoverUndo(): void {
        const u = undo;
        const modal = document.querySelector<HTMLElement>(`#${HANDOVER_UNDO_ID} .modal`);
        const head = document.getElementById('handover-undo-head');
        const body = document.getElementById('handover-undo-body');
        const foot = document.getElementById('handover-undo-foot');
        if (!u || !modal || !head || !body || !foot) return;
        const t = L();
        const p = u.preview;
        // One acceptance of several tasks goes back whole.
        const ids = p ? undoneTogether(p, u.tasks) : [u.task];
        const blocked = !!u.refused || (!!p && !p.can);
        modal.setAttribute('role', blocked ? 'alertdialog' : 'dialog');
        const heading = el('div', 'handover-heading');
        heading.appendChild(el('h2', '', blocked ? t.undoBlockedTitle : t.undoTitle)).id = 'handover-undo-title';
        heading.appendChild(el('p', 'handover-sub', p ? t.acceptSub(ids.length > 1 ? t.tasksN(ids.length) : u.task, p.result.seq, p.result.from) : u.task));
        const x = button('close-btn', '×', 'handover-undo-x', () => this.closeHandoverUndo());
        x.setAttribute('aria-label', strings.buttons.close);
        head.replaceChildren(heading, x);
        body.replaceChildren();
        foot.replaceChildren();
        const line = (text: string, cls = 'handover-lead'): HTMLElement | null => (text ? body.appendChild(el('p', cls, text)) : null);
        if (u.note) {
            const n = foot.appendChild(el('span', 'research-send-dialog-note handover-note', u.note));
            n.setAttribute('role', 'alert');
        }
        const keep = foot.appendChild(button(blocked ? 'primary' : 'secondary', t.undoKeep, 'handover-undo-keep', () => this.closeHandoverUndo()));
        keep.setAttribute('data-dismiss', '');
        if (u.refused) {
            line(refusedText(u.refused));
        } else if (!p) {
            const w = body.appendChild(el('p', 'handover-lead handover-running'));
            w.setAttribute('role', 'status');
            w.append(spinEl(14), el('span', '', t.undoReading));
        } else if (!p.can) {
            const first = p.blocked[0];
            line(first ? undoBlockedText(p, lang(), dayText) : p.refusal?.bridgeCode === 'task.undo.none' ? t.undoLastOnly : t.undoCannot);
            if (first) line(t.undoBlockedWhat, 'handover-quiet');
            if (first?.head) {
                keep.before(button('secondary', t.showChange, 'handover-undo-show', () => {
                    this.closeHandoverUndo();
                    this.showHandoverDiary(first.head!, first.at);
                }));
            }
        } else {
            line(t.undoLead(p.result.seq, p.result.from));
            line(t.undoCounts(p.counts.out ?? 0, p.counts.back ?? 0), 'handover-count');
            line(t.undoAlso, 'handover-quiet');
            if (ids.length > 1) line(t.undoWholeMany(tasksListed(ids, lang())), 'handover-quiet');
            // A task accepted with a result before stays as it was after that one: nothing is promised of each.
            if (p.result.handed !== false) line(ids.length > 1 ? t.undoBackSome : t.undoBackToHanded(u.task), 'handover-quiet');
            const go = foot.appendChild(button('primary', t.undoDo, 'handover-undo-do', () => void this.handoverUndoDo(u)));
            if (u.sending) {
                go.setAttribute('aria-disabled', 'true');
                go.prepend(spinEl(14), ' ');
            }
        }
        keep.focus({ preventScroll: true });
    },

    async handoverUndoDo(u: Undo): Promise<void> {
        const p = u.preview;
        if (!p?.can || u.sending) return;
        u.sending = true;
        u.note = '';
        this.renderHandoverUndo();
        const w = u.where;
        const target = await this.handoverTarget(w);
        let r = undefined as HandoverAnswer<HandoverUndone> | undefined;
        const mine = ++u.tries;
        if (target) await this.researchWindowLock(w.treeId, false, async () => { r = await postHandover(target, 'undo', u.ask, { result: p.result.id }); });
        u.sending = false;
        if (!r) {
            if (!target) u.note = L().errPair;
            this.renderHandoverUndo();
            return;
        }
        const now = researchSession();
        const undone = (head: string, tasks: readonly string[]): void => {
            void this.handoverTreeLoad(w, head);
            const s = researchSession();
            if (s && atResearch(w, s)) this.researchStatusAfterWrite(s);
            w.screen?.done();
            if (undo === u) this.closeHandoverUndo();
            this.showToast(tasks.length > 1 ? L().undoneSaidMany(tasksListed(tasks, lang())) : L().undoneSaid(tasks[0] ?? ''), 6000, { kind: 'handover-accept', notice: true });
        };
        if (r.ok) {
            undone(r.value.head ?? '', r.value.tasks.filter(t => t.state === 'handed').map(t => t.id));
            return;
        }
        if (now && atResearch(w, now)) this.researchStatusAfterWrite(now);
        w.screen?.done();
        // Changed in between: the research says again what stands in the way.
        if (!handoverUnsure(r.refused)) u.ask = newHandoverAsk();
        if (handoverUnsure(r.refused)) {
            u.note = L().undoUnsure;
            if (undo === u) this.renderHandoverUndo();
            else this.showToast(L().undoUnsure, 8000, { kind: 'handover-accept', alert: true });
            // No answer: the research says how it stands once it is back.
            const said = await lostOutcome({
                on: () => mine === u.tries, watched: () => undo === u, landed: s => s.state === 'undone',
                read: async () => { const got = await readHandoverResult(w.base, p.result.id); return got.ok ? got.value : null; },
            });
            if (said === 'none') {
                u.note = L().moveBack;
                if (undo === u) this.renderHandoverUndo();
                else this.showToast(L().moveBack, 8000, { kind: 'handover-accept', alert: true });
            } else if (said) undone('', undoneHanded(said.said, undoneTogether(p, u.tasks)));
            return;
        }
        if (undo !== u) return;
        if (/^task\.undo/.test(r.refused.bridgeCode || r.refused.code)) await this.readHandoverUndoNow(u);
        else {
            u.note = refusedText(r.refused);
            this.renderHandoverUndo();
        }
    },
});
