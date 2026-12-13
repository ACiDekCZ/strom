/**
 * A queued task holding the person's answer until the agent takes it up (spec 185 §4, §5): its "Answered" tag
 * and line in the Queue, the answer's text (the overview), "Edit answer" and "Take back" (under the row in the
 * overview's Queue, a dialog elsewhere), and the sentence once the agent took it up meanwhile (`taken`).
 *
 * The research says only an excerpt of the answer (at most 200 characters); the whole text is known only of an
 * answer sent or changed here in this session (kept in memory, never in localStorage).
 */
import { strings } from '../strings.js';
import { inShowcase, researchDeviceAllows, researchTaskRef, type LiveAnswered, type LiveQueueItem } from '../research-link.js';
import {
    editWaitingAnswer, undoWaitingAnswer, waitingAnswerText, waitingWrites, writeWaitingDraft, type WaitingAnswerResult,
} from '../research-waiting-write.js';
import { WaitingAnswerForm, answeredWhereWhen, type WaitingAnswerSendResult } from './waiting-answer-form.js';
import { el, liveQueueItem, researchSession, type LiveSession } from './research-ui.js';
import { uiModule } from './module.js';
import { showToast } from './toast.js';

/** What a change or a take-back of an answer came to. */
export type QueueAnswerOutcome = 'saved' | 'taken' | 'none' | 'changed' | 'no-undo' | 'busy' | 'fail';

export const QUEUE_ANSWER_OUTCOMES: ReadonlySet<string> = new Set<QueueAnswerOutcome>(['saved', 'taken', 'none', 'changed', 'no-undo', 'busy', 'fail']);

const keyOf = (treeId: string, task: string): string => `${treeId}|${task}`;

/** Answers sent or changed here, whole (tree|task): "more" and "Edit answer" take them instead of the excerpt. */
const ownAnswers = new Map<string, { text: string; at?: string }>();
/** Answers the agent took up meanwhile (a change refused with `answer.taken`): their sentence until the status drops them. */
const takenAnswers = new Set<string>();
/** Answers shown whole ("more"). */
const wholeShown = new Set<string>();
/** The edit forms (tree|task|place), kept over every redraw of the overview. */
const editForms = new Map<string, WaitingAnswerForm>();
/** "Take back" asked under a row (tree|task): its confirmation, busy, and what failed. */
const undoAsks = new Map<string, { busy: boolean; error: string }>();

const DIALOG_ID = 'queue-answer-dialog';
let dialogCleanup: (() => void) | null = null;

/** An answer sent or changed here: its whole text kept for this session (`at`: as the research said it). */
export function rememberOwnAnswer(treeId: string, task: string, text: string, at?: string): void {
    const t = waitingAnswerText(text) ?? text.trim();
    if (t) ownAnswers.set(keyOf(treeId, task), { text: t, ...(at ? { at } : {}) });
}

const flat = (t: string): string => t.normalize('NFC').replace(/\s+/g, ' ').trim();

/** The whole text of an answer sent here, when the answer the task holds is that one; null: only the excerpt is known. */
export function ownAnswerText(treeId: string, task: string, a: LiveAnswered): string | null {
    const own = ownAnswers.get(keyOf(treeId, task));
    if (!own) return null;
    if (own.at && own.at === a.at) return own.text;
    const start = flat(a.cut ? a.text.replace(/…$/u, '') : a.text);
    const mine = flat(own.text);
    return (a.cut ? mine.startsWith(start) : mine === start) ? own.text : null;
}

/** The answer's text where it is edited: the whole one known here, else the excerpt without its "…" (and `cut`). */
function editStart(treeId: string, task: string, a: LiveAnswered): { text: string; cut: boolean } {
    const whole = ownAnswerText(treeId, task, a);
    if (whole) return { text: whole, cut: false };
    return a.cut ? { text: a.text.replace(/…$/u, ''), cut: true } : { text: a.text, cut: false };
}

/** The research changes and takes back answers here (`waiting.answer.edit`, a device the gateway lets). */
export function queueAnswerEditable(s: LiveSession | null): boolean {
    if (!s || s.ended || inShowcase()) return false;
    if (!researchDeviceAllows('waiting-answer') || !researchDeviceAllows('waiting-answer-edit')) return false;
    return waitingWrites({ features: s.features, accepts: s.accepts }).answerEdit === true;
}

/** The agent took the answer up meanwhile (spec 185 §5): no tag, its sentence instead of the line. */
export function queueAnswerTaken(s: LiveSession, task: string): boolean {
    return takenAnswers.has(keyOf(s.treeId, task));
}

/** The "Answered" tag after a queued task's text (instead of "next"). */
export function answeredQueueTag(): HTMLElement {
    const tag = el('span', 'live-queue-kind live-queue-kind--answered', strings.live.waitingTask.answeredTag);
    tag.dataset.kind = 'answered';
    return tag;
}

/** "Answered 14:41 in the app · the agent takes it up". */
export function answeredLineText(a: LiveAnswered): string {
    const { when, where } = answeredWhereWhen(a);
    return strings.live.waitingTask.answeredLine(when, where);
}

/** A refused write as the outcome of a change or a take-back. */
function outcomeOf(r: WaitingAnswerResult): QueueAnswerOutcome {
    if (r.ok) return 'saved';
    switch (r.code) {
        case 'taken': return 'taken';
        case 'none': return 'none';
        case 'answer-changed': case 'answered': return 'changed';
        case 'no-undo': return 'no-undo';
        case 'busy': case 'locked': return 'busy';
        default: return 'fail';
    }
}

/** What a refusal says under the row or in the form. */
function refusalText(out: QueueAnswerOutcome): string {
    const T = strings.live.waitingTask;
    switch (out) {
        case 'taken': return T.answerTaken;
        case 'none': return T.answerGoneNow;
        case 'changed': return T.answerChangedMeanwhile;
        case 'no-undo': return T.answerNoUndo;
        case 'busy': return T.answerWriteBusy;
        default: return T.answerWriteFail;
    }
}

function linkButton(cls: string, label: string, focusKey: string, run: () => void): HTMLButtonElement {
    const b = el('button', `link-button ${cls}`, label);
    b.type = 'button';
    b.dataset.focusKey = focusKey;
    b.onclick = (e) => {
        e.stopPropagation();
        run();
    };
    return b;
}

export const queueAnsweredMethods = uiModule({
    /**
     * A queued task's answer under its text (spec 185 §4): the line (or the sentence once the agent took it up),
     * and in the overview (`whole`) "Edit answer" · "Take back" after it, the answer's text indented under it
     * ("more" only where its whole text is known here), the edit form or the take-back's confirmation in its place.
     */
    appendQueueAnswered(text: HTMLElement, q: LiveQueueItem, s: LiveSession, whole: boolean): void {
        const a = q.answered;
        if (!a) return;
        const T = strings.live.waitingTask;
        const key = keyOf(s.treeId, q.id);
        const taken = takenAnswers.has(key);
        const form = whole ? editForms.get(`${key}|row`) : undefined;
        const undo = whole ? undoAsks.get(key) : undefined;
        const line = el('span', 'live-queue-note live-queue-answered', taken ? T.answerTaken : answeredLineText(a));
        line.dataset.answered = taken ? 'taken' : 'open';
        text.appendChild(line);
        const editable = !taken && queueAnswerEditable(s);
        if (whole && editable && !form && !undo) {
            const acts = el('span', 'live-queue-answer-acts');
            acts.appendChild(linkButton('live-queue-answer-edit', T.answerEdit, `answer-edit-${q.id}`, () => this.openQueueAnswerEdit(q.id, true)));
            if (a.undo) {
                acts.append(linkButton('live-queue-answer-undo', T.answerUndo, `answer-undo-${q.id}`, () => this.openQueueAnswerUndo(q.id, true)));
            }
            line.append(acts);
        }
        if (!whole) return;
        if (form && !form.spent && editable) {
            const box = el('div', 'live-queue-answer-form');
            box.appendChild(form.root);
            text.appendChild(box);
            return;
        }
        if (form) editForms.delete(`${key}|row`);
        const known = ownAnswerText(s.treeId, q.id, a);
        const open = wholeShown.has(key) && !!known;
        const answer = el('div', 'live-queue-answer-text', open ? known! : a.text);
        if (known && known !== a.text) {
            answer.append(' ', linkButton('live-queue-answer-more', open ? T.askLess : T.askMore, `answer-more-${q.id}`, () => {
                if (wholeShown.has(key)) wholeShown.delete(key);
                else wholeShown.add(key);
                this.renderLivePanel();
            }));
        }
        text.appendChild(answer);
        if (undo && editable && a.undo) text.appendChild(this.queueAnswerUndoBox(s, q, a, undo, () => {
            undoAsks.delete(key);
            this.renderLivePanel();
        }));
        else if (undo) undoAsks.delete(key);
    },

    /** The take-back's confirmation: its sentence, "Take back" and "Keep"; what failed under them. */
    queueAnswerUndoBox(s: LiveSession, q: LiveQueueItem, a: LiveAnswered, ask: { busy: boolean; error: string },
        close: () => void): HTMLElement {
        const T = strings.live.waitingTask;
        const box = el('div', 'live-queue-undo');
        box.setAttribute('role', 'group');
        box.appendChild(el('p', 'live-queue-undo__text', T.answerUndoConfirm));
        const foot = el('div', 'waiting-answer__foot');
        const go = el('button', 'waiting-action waiting-action--primary live-queue-undo__go', T.answerUndo);
        go.type = 'button';
        go.dataset.focusKey = `answer-undo-go-${q.id}`;
        go.disabled = ask.busy;
        if (ask.busy) go.setAttribute('aria-busy', 'true');
        go.onclick = async (e) => {
            e.stopPropagation();
            if (ask.busy) return;
            ask.busy = true;
            ask.error = '';
            go.disabled = true;
            go.setAttribute('aria-busy', 'true');
            const fresh = liveQueueItem(s, q.id)?.answered ?? a;
            const out = await this.undoQueueAnswer(s, q.id, fresh.at);
            ask.busy = false;
            if (out === 'saved') {
                close();
                return;
            }
            if (out === 'taken') takenAnswers.add(keyOf(s.treeId, q.id));
            if (out === 'taken' || out === 'none') {
                if (out === 'none') showToast(T.answerGoneNow, 6000, { kind: 'queue-answer' });
                close();
                return;
            }
            ask.error = refusalText(out);
            error.textContent = ask.error;
            go.disabled = false;
            go.removeAttribute('aria-busy');
        };
        const keep = el('button', 'waiting-action waiting-action--link live-queue-undo__keep', T.answerKeep);
        keep.type = 'button';
        keep.dataset.focusKey = `answer-undo-keep-${q.id}`;
        keep.onclick = (e) => {
            e.stopPropagation();
            close();
        };
        foot.append(go, keep);
        const error = el('p', 'waiting-answer__error', ask.error);
        error.setAttribute('role', 'alert');
        box.append(foot, error);
        return box;
    },

    /** The edit form of a queued task's answer (`place`: under its row, or the dialog); kept until saved or closed. */
    queueAnswerForm(s: LiveSession, q: LiveQueueItem, place: 'row' | 'dlg', close: () => void): WaitingAnswerForm | null {
        const a = q.answered;
        if (!a) return null;
        const key = `${keyOf(s.treeId, q.id)}|${place}`;
        const kept = editForms.get(key);
        if (kept && !kept.spent) return kept;
        const T = strings.live.waitingTask;
        let form: WaitingAnswerForm | null = null;
        form = new WaitingAnswerForm({
            treeId: s.treeId, task: q.id, idPrefix: `queue-answer-${place}-${q.id}`,
            label: T.answerLabel, hint: T.answerEditHint, edit: editStart(s.treeId, q.id, a),
            sendLabel: () => T.answerSave,
            send: async (text): Promise<WaitingAnswerSendResult> => {
                const fresh = liveQueueItem(s, q.id)?.answered ?? a;
                const out = await this.editQueueAnswer(s, q.id, text, fresh.at);
                switch (out) {
                    case 'saved': return 'saved';
                    case 'taken':
                        takenAnswers.add(keyOf(s.treeId, q.id));
                        return 'gone';
                    case 'none':
                        showToast(T.answerGoneNow, 6000, { kind: 'queue-answer' });
                        return 'gone';
                    case 'busy': return 'busy';
                    default:
                        if (form) form.refusal = refusalText(out);
                        return 'fail';
                }
            },
            cancel: () => {
                editForms.delete(key);
                close();
            },
            done: () => {
                editForms.delete(key);
                close();
            },
        });
        editForms.set(key, form);
        return form;
    },

    /** "Edit answer": under the row in the overview's Queue (`inline`), else its dialog. */
    openQueueAnswerEdit(task: string, inline: boolean): void {
        const s = researchSession();
        const q = liveQueueItem(s, task);
        if (!s || !q?.answered || !queueAnswerEditable(s)) return;
        if (!inline) {
            this.openQueueAnswerDialog(s, q, 'edit');
            return;
        }
        undoAsks.delete(keyOf(s.treeId, task));
        const form = this.queueAnswerForm(s, q, 'row', () => this.renderLivePanel());
        this.renderLivePanel();
        requestAnimationFrame(() => form?.focus());
    },

    /** "Take back": its confirmation under the row in the overview's Queue (`inline`), else in its dialog. */
    openQueueAnswerUndo(task: string, inline: boolean): void {
        const s = researchSession();
        const q = liveQueueItem(s, task);
        if (!s || !q?.answered?.undo || !queueAnswerEditable(s)) return;
        if (!inline) {
            this.openQueueAnswerDialog(s, q, 'undo');
            return;
        }
        const key = keyOf(s.treeId, task);
        editForms.delete(`${key}|row`);
        undoAsks.set(key, { busy: false, error: '' });
        this.renderLivePanel();
        requestAnimationFrame(() => (document.querySelector(`.live-queue-row[data-task="${task}"] .live-queue-undo__go`) as HTMLElement | null)?.focus());
    },

    /**
     * The dialog of an answer's change or take-back (the small panel, the person's page, the Table): the task's
     * text under its heading, the form or the confirmation; Escape, × or a click beside it closes it.
     */
    openQueueAnswerDialog(s: LiveSession, q: LiveQueueItem, kind: 'edit' | 'undo'): void {
        const a = q.answered;
        if (!a) return;
        this.closeQueueAnswerDialog();
        const T = strings.live.waitingTask;
        const overlay = el('div', 'modal-overlay active waiting-dialog-overlay');
        overlay.id = DIALOG_ID;
        const box = el('div', 'waiting-dialog queue-answer-dialog');
        box.dataset.kind = kind;
        box.dataset.task = q.id;
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-labelledby', `${DIALOG_ID}-title`);
        const head = el('div', 'waiting-dialog__head');
        const titles = el('div', 'waiting-dialog__titles');
        const title = el('h2', 'waiting-dialog__title', kind === 'edit' ? T.answerEdit : T.answerUndo);
        title.id = `${DIALOG_ID}-title`;
        const sub = el('p', 'waiting-dialog__task', q.text);
        sub.title = q.text;
        titles.append(title, sub);
        const x = el('button', 'waiting-dialog__close', '×');
        x.type = 'button';
        x.setAttribute('aria-label', strings.buttons.close);
        x.title = strings.buttons.close;
        x.onclick = () => this.closeQueueAnswerDialog();
        head.append(titles, x);
        const body = el('div', 'waiting-dialog__body');
        box.append(head, body);
        overlay.appendChild(box);
        overlay.onclick = (e) => { if (e.target === overlay) this.closeQueueAnswerDialog(); };
        let focus: (() => void) | null = null;
        if (kind === 'edit') {
            editForms.delete(`${keyOf(s.treeId, q.id)}|dlg`);
            const form = this.queueAnswerForm(s, q, 'dlg', () => this.closeQueueAnswerDialog());
            if (!form) return;
            body.appendChild(form.root);
            focus = () => form.focus();
        } else {
            body.appendChild(el('p', 'live-queue-answered', answeredLineText(a)));
            body.appendChild(el('div', 'live-queue-answer-text', ownAnswerText(s.treeId, q.id, a) ?? a.text));
            const undo = this.queueAnswerUndoBox(s, q, a, { busy: false, error: '' }, () => this.closeQueueAnswerDialog());
            body.appendChild(undo);
            focus = () => (undo.querySelector('.live-queue-undo__go') as HTMLElement | null)?.focus();
        }
        document.body.appendChild(overlay);
        focus?.();
        const onKey = (e: KeyboardEvent): void => {
            if (e.key !== 'Escape' || e.isComposing) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            this.closeQueueAnswerDialog();
        };
        window.addEventListener('keydown', onKey, true);
        dialogCleanup = () => window.removeEventListener('keydown', onKey, true);
    },

    closeQueueAnswerDialog(): void {
        dialogCleanup?.();
        dialogCleanup = null;
        document.getElementById(DIALOG_ID)?.remove();
    },

    /**
     * An answer the task holds, changed (`POST tasks/<T…>/answer` `{do: "edit"}`, `expect`: its `at`): the task keeps
     * its place; the new answer shown at once and kept whole here. Taken up meanwhile, none any more, changed
     * elsewhere: said by the outcome, nothing written.
     */
    async editQueueAnswer(s: LiveSession, task: string, text: string, expect: string): Promise<QueueAnswerOutcome> {
        if (!researchTaskRef(task) || !queueAnswerEditable(s)) return 'fail';
        const before = await this.waitingHeadBeforeWrite(s);
        const result = await editWaitingAnswer(s.bridge.base, task, { text, expect });
        this.takeWaitingWriteHead(s, before, result);
        if (result.ok) {
            rememberOwnAnswer(s.treeId, task, text, result.answered?.at);
            const q = s.queue.find(x => x.id === task);
            if (q && result.answered) q.answered = result.answered;
        } else if (result.code === 'held') {
            this.showWaitingRefused(result);
        }
        const out = outcomeOf(result);
        if (researchSession() !== s || s.ended) return out;
        this.renderLivePanel();
        this.researchStatusAfterWrite(s);
        if (out === 'saved') showToast(strings.live.waitingTask.answerEdited, 4000, { kind: 'queue-answer' });
        return out;
    },

    /**
     * An answer the task holds, taken back (`{do: "undo"}`, only where the research says `undo`): the task waits
     * again (it leaves the queue at once), the answer's text its draft where it is known whole here.
     */
    async undoQueueAnswer(s: LiveSession, task: string, expect: string): Promise<QueueAnswerOutcome> {
        if (!researchTaskRef(task) || !queueAnswerEditable(s)) return 'fail';
        const before = await this.waitingHeadBeforeWrite(s);
        const result = await undoWaitingAnswer(s.bridge.base, task, { expect });
        this.takeWaitingWriteHead(s, before, result);
        if (result.ok) {
            const q = s.queue.find(x => x.id === task);
            const whole = q?.answered ? ownAnswerText(s.treeId, task, q.answered) ?? (q.answered.cut ? null : q.answered.text) : null;
            if (whole) writeWaitingDraft(s.treeId, task, whole);
            ownAnswers.delete(keyOf(s.treeId, task));
            s.queue = s.queue.filter(x => x.id !== task);
            this.forgetWaitingGone(s, task);
        } else if (result.code === 'held') {
            this.showWaitingRefused(result);
        }
        const out = outcomeOf(result);
        if (researchSession() !== s || s.ended) return out;
        this.renderLivePanel();
        this.researchStatusAfterWrite(s);
        if (out === 'saved') showToast(strings.live.waitingTask.answerUndone, 6000, { kind: 'queue-answer' });
        return out;
    },
});
