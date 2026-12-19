/**
 * What the Queue's "Answered" (spec 185 §4, §5) and a device's Research screen (§7) share: the answers known whole
 * here, those the agent took up meanwhile, the tag and the line, the outcome of a change or a take-back and its
 * sentence, the edit form and the take-back's confirmation. Only the bridge's write differs (the research's bridge,
 * or the gateway): each caller passes its own.
 *
 * Loaded by the phone's Research screen too: never the tree, the renderer or the overview (device-research-imports).
 */
import { strings } from '../strings.js';
import type { LiveAnswered } from '../research-link.js';
import { getWaitingAnswerWhole, waitingAnswerText, type WaitingAnswerResult } from '../research-waiting-write.js';
import { WaitingAnswerForm, answeredWhereWhen, type WaitingAnswerSendResult } from './waiting-answer-form.js';
import { showToast } from './toast.js';

/** What a change or a take-back of an answer came to. */
export type QueueAnswerOutcome = 'saved' | 'taken' | 'none' | 'changed' | 'no-undo' | 'busy' | 'fail';

export const QUEUE_ANSWER_OUTCOMES: ReadonlySet<string> = new Set<QueueAnswerOutcome>(['saved', 'taken', 'none', 'changed', 'no-undo', 'busy', 'fail']);

const keyOf = (treeId: string, task: string): string => `${treeId}|${task}`;

/** Answers sent or changed here, whole (tree|task): "more" and "Edit answer" take them instead of the excerpt. */
const ownAnswers = new Map<string, { text: string; at?: string }>();
/** Answers the agent took up meanwhile (a change refused with `answer.taken`): their sentence until the status drops them. */
const takenAnswers = new Set<string>();

/** An answer sent or changed here: its whole text kept for this session (`at`: as the research said it). */
export function rememberOwnAnswer(treeId: string, task: string, text: string, at?: string): void {
    const t = waitingAnswerText(text) ?? text.trim();
    if (t) ownAnswers.set(keyOf(treeId, task), { text: t, ...(at ? { at } : {}) });
}

/** An answer taken back here: its whole text no longer kept. */
export function forgetOwnAnswer(treeId: string, task: string): void {
    ownAnswers.delete(keyOf(treeId, task));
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

/**
 * The whole text of an answer a task holds, read from the bridge (`GET tasks/<T…>/answer`, `waiting.answer.whole`) with
 * its `at` (the `expect` of its change); null: not read (refused, no answer, not an answer's text).
 */
export async function readAnswerWhole(base: string, task: string): Promise<{ text: string; at?: string } | null> {
    const r = await getWaitingAnswerWhole(base, task);
    return r.ok ? { text: r.text, ...(r.at ? { at: r.at } : {}) } : null;
}

/** The answer's text where it is edited: the whole one known here, else the excerpt without its "…" (and `cut`). */
export function queueAnswerEditStart(treeId: string, task: string, a: LiveAnswered): { text: string; cut: boolean } {
    const whole = ownAnswerText(treeId, task, a);
    if (whole) return { text: whole, cut: false };
    return a.cut ? { text: a.text.replace(/…$/u, ''), cut: true } : { text: a.text, cut: false };
}

/** The agent took the answer up meanwhile (a change or a take-back refused with `answer.taken`). */
export function answerTakenHere(treeId: string, task: string): boolean {
    return takenAnswers.has(keyOf(treeId, task));
}

export function noteAnswerTaken(treeId: string, task: string): void {
    takenAnswers.add(keyOf(treeId, task));
}

/** The answers noted taken forgotten (tests). */
export function resetQueueAnsweredForTests(): void {
    ownAnswers.clear();
    takenAnswers.clear();
}

/** The "Answered" tag after a queued task's text (instead of "next"). */
export function answeredQueueTag(): HTMLElement {
    const tag = document.createElement('span');
    tag.className = 'live-queue-kind live-queue-kind--answered';
    tag.textContent = strings.live.waitingTask.answeredTag;
    tag.dataset.kind = 'answered';
    return tag;
}

/** "Answered 14:41 in the app · the agent takes it up". */
export function answeredLineText(a: LiveAnswered): string {
    const { when, where } = answeredWhereWhen(a);
    return strings.live.waitingTask.answeredLine(when, where);
}

/** A refused write as the outcome of a change or a take-back. */
export function queueAnswerOutcome(r: WaitingAnswerResult): QueueAnswerOutcome {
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
export function queueAnswerRefusal(out: QueueAnswerOutcome): string {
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

/**
 * The take-back's confirmation: its sentence, "Take back" and "Keep"; what failed under them. `undo` writes it
 * (the caller's bridge); taken up meanwhile or none any more: noted (a toast for none) and closed.
 */
export function answerUndoBox(o: {
    treeId: string; task: string; ask: { busy: boolean; error: string };
    undo: () => Promise<QueueAnswerOutcome>; close: () => void;
}): HTMLElement {
    const T = strings.live.waitingTask;
    const { ask } = o;
    const node = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
        const n = document.createElement(tag);
        n.className = cls;
        if (text !== undefined) n.textContent = text;
        return n;
    };
    const box = node('div', 'live-queue-undo');
    box.setAttribute('role', 'group');
    box.appendChild(node('p', 'live-queue-undo__text', T.answerUndoConfirm));
    const foot = node('div', 'waiting-answer__foot');
    const go = node('button', 'waiting-action waiting-action--primary live-queue-undo__go', T.answerUndo);
    go.type = 'button';
    go.dataset.focusKey = `answer-undo-go-${o.task}`;
    go.disabled = ask.busy;
    if (ask.busy) go.setAttribute('aria-busy', 'true');
    const error = node('p', 'waiting-answer__error', ask.error);
    error.setAttribute('role', 'alert');
    go.onclick = async (e) => {
        e.stopPropagation();
        if (ask.busy) return;
        ask.busy = true;
        ask.error = '';
        go.disabled = true;
        go.setAttribute('aria-busy', 'true');
        const out = await o.undo();
        ask.busy = false;
        if (out === 'saved') {
            o.close();
            return;
        }
        if (out === 'taken') noteAnswerTaken(o.treeId, o.task);
        if (out === 'taken' || out === 'none') {
            if (out === 'none') showToast(T.answerGoneNow, 6000, { kind: 'queue-answer' });
            o.close();
            return;
        }
        ask.error = queueAnswerRefusal(out);
        error.textContent = ask.error;
        go.disabled = false;
        go.removeAttribute('aria-busy');
    };
    const keep = node('button', 'waiting-action waiting-action--link live-queue-undo__keep', T.answerKeep);
    keep.type = 'button';
    keep.dataset.focusKey = `answer-undo-keep-${o.task}`;
    keep.onclick = (e) => {
        e.stopPropagation();
        o.close();
    };
    foot.append(go, keep);
    box.append(foot, error);
    return box;
}

/**
 * The edit form of an answer a task holds: its text (whole where known here), "Save"; `edit` writes it (the
 * caller's bridge; `expect`: the `at` of the whole text read, absent: the answer's as the caller knows it). Only its
 * excerpt known here: `whole` reads the whole text (the caller's bridge, only with `waiting.answer.whole`) — Save
 * locked until it comes, and for good when it cannot be had (absent `whole`, null): never saved cut short.
 * Taken up meanwhile: noted, the form gone; none any more: a toast; another refusal said in it.
 */
export function answerEditForm(o: {
    treeId: string; task: string; a: LiveAnswered; idPrefix: string;
    edit: (text: string, expect?: string) => Promise<QueueAnswerOutcome>; close: () => void;
    whole?: () => Promise<{ text: string; at?: string } | null>;
    buttons?: boolean; onChange?: (form: WaitingAnswerForm) => void;
}): WaitingAnswerForm {
    const T = strings.live.waitingTask;
    const start = queueAnswerEditStart(o.treeId, o.task, o.a);
    let wholeAt: string | undefined;
    let form: WaitingAnswerForm | null = null;
    form = new WaitingAnswerForm({
        treeId: o.treeId, task: o.task, idPrefix: o.idPrefix,
        label: T.answerLabel, hint: T.answerEditHint, edit: start,
        sendLabel: () => T.answerSave,
        ...(o.buttons === false ? { buttons: false } : {}),
        ...(o.onChange ? { onChange: o.onChange } : {}),
        send: async (text): Promise<WaitingAnswerSendResult> => {
            const out = await o.edit(text, wholeAt);
            switch (out) {
                case 'saved': return 'saved';
                case 'taken':
                    noteAnswerTaken(o.treeId, o.task);
                    return 'gone';
                case 'none':
                    showToast(T.answerGoneNow, 6000, { kind: 'queue-answer' });
                    return 'gone';
                case 'busy': return 'busy';
                default:
                    if (form) form.refusal = queueAnswerRefusal(out);
                    return 'fail';
            }
        },
        cancel: o.close,
        done: o.close,
    });
    if (start.cut) {
        const f = form;
        if (!o.whole) f.wholeLoaded(null);
        else {
            o.whole().then((w) => {
                wholeAt = w?.at;
                f.wholeLoaded(w?.text ?? null);
            }, () => f.wholeLoaded(null));
        }
    }
    return form;
}
