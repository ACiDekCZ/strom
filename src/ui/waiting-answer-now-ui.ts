/**
 * "Process now" and "Do next" of an answer to a task (spec 185 §6): the answer form's second button between Send
 * and Cancel (the overview's detail, the small panel's dialog, the sheet from below, the phone's sheet), and the
 * second action of the toast after a send.
 *
 * "Process now" (AI + terminal, `researchLinkMark('work')`; a device only with `agent.start`, D4) sends the answer
 * first in the queue and opens the start of a run on exactly this task (`work&do=tasks&task=T…`, the dialog of the
 * start with its agent, the task's "with the answer of 14:41"). While the agent works and no other run can start,
 * "Do next" (no mark) sends it instead: with `waiting.answer.edit` the task goes first anyway, without it the
 * bridge's `queue.own` puts it next.
 */
import { strings } from '../strings.js';
import { QUEUE_OWN_FEATURE, WORK_TASKS_FEATURE, inShowcase, researchLinkMark } from '../research-link.js';
import { answerNowKind, type AnswerNowKind } from '../research-waiting-write.js';
import type { WaitingAnswerForm } from './waiting-answer-form.js';
import { queueWorkOffer, researchWorking } from './queue-work-dialog.js';
import { researchActionLabel, researchLinkFlags, setResearchActionLabel } from './research-open-mark.js';
import { uiModule } from './module.js';
import type { LiveSession } from './research-ui.js';

/** The second button of one answer form: drawn once, kept in step with the research by `sync`. */
export interface AnswerNowButton {
    readonly el: HTMLButtonElement;
    /** The form it sends (given once the form is made). */
    bind(form: WaitingAnswerForm): void;
    /** Its label and whether it is drawn, by the research now (the agent started or stopped meanwhile). */
    sync(): void;
    /** What the send under way was asked for by this button (undefined: Send itself). */
    then(): Exclude<AnswerNowKind, null> | undefined;
}

export const waitingAnswerNowMethods = uiModule({
    /** The `work` link on exactly this task, where it opens here (a computer's link, a device's `agent.start`). */
    answerNowUrl(task: string): string | null {
        return this.activeResearchLink('work', { workDo: 'tasks', workTasks: [task] });
    },

    /** The second button's kind for a task of the followed session now (spec 185 §6). */
    waitingAnswerNowKind(s: LiveSession, task: string): AnswerNowKind {
        // The showcase (spec 143 K4.1): "Process now" seen, greyed with Send.
        if (inShowcase()) return this.researchLinkAvailable('work') ? 'now' : null;
        if (s.ended) return null;
        const features = s.features ?? [];
        return answerNowKind({
            offer: queueWorkOffer(s, {
                live: !s.ended && s.lostSince === null,
                linkAvailable: this.queueWorkLinkAvailable(),
                noAgent: this.activeResearchNoAgent(),
                // The phone's sheet answers too: "Process now" stands under its field (§7).
                phone: false,
                starting: this.lineRunsStarting(),
            }),
            workTasks: features.includes(WORK_TASKS_FEATURE),
            link: !!this.answerNowUrl(task),
            working: researchWorking(s) || s.working.length > 0,
            answerEdit: this.liveWaitingWrites(s).answerEdit === true,
            queueOwn: features.includes(QUEUE_OWN_FEATURE),
        });
    },

    /**
     * The form's second button for `task` (`full`: the full width of a sheet). Pressed: the answer sent as with Send,
     * then (taken) the start of the run on the task ("Process now"); "Do next" says the rest in the toast.
     */
    waitingAnswerNowButton(s: LiveSession, task: string, what: string, opts: { full?: boolean } = {}): AnswerNowButton {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `waiting-action waiting-action--secondary waiting-answer__now${opts.full ? ' is-full' : ''}`;
        // The form greys it with Send (`data-sends`: not sendable, sending, the showcase).
        b.dataset.sends = '';
        let form: WaitingAnswerForm | null = null;
        let kind: AnswerNowKind = null;
        let pending: Exclude<AnswerNowKind, null> | undefined;
        const sync = (): void => {
            const k = this.waitingAnswerNowKind(s, task);
            b.hidden = k === null;
            if (k === kind) return;
            kind = k;
            b.dataset.now = k ?? '';
            if (k === 'now') setResearchActionLabel(b, strings.verify.processNow, researchLinkMark('work'));
            else b.textContent = k === 'next' ? strings.live.queueNext : '';
        };
        b.onclick = async () => {
            if (!form || !kind || b.getAttribute('aria-disabled') === 'true') return;
            const k = kind;
            pending = k;
            let out;
            try {
                out = await form.submit();
            } finally {
                pending = undefined;
            }
            if (out === 'saved' && k === 'now') this.answerProcessNow(s, task, { at: Date.now(), text: what });
        };
        sync();
        return { el: b, bind: (f) => { form = f; }, sync, then: () => pending };
    },

    /**
     * After an answer taken: the start of a run on exactly its task (spec 185 §6) – the dialog of the start, its
     * title "Process now · 1 task", the task first with "with the answer of 14:41"; a device: the sheet of its
     * start through the gateway (`agent.start`).
     */
    answerProcessNow(s: LiveSession, task: string, answer: { at: number; text: string }): void {
        if (!this.answerNowUrl(task)) return;
        this.showWorkDialog(s, null, { tasks: [task], researchId: s.researchId, base: s.bridge?.base, answer: { task, ...answer } });
    },

    /** The toast's "Process now" after a send (spec 185 §3, §6): only where the form would offer it. */
    answerNowToastAction(s: LiveSession, task: string, what: string): { label: string; run: () => void; research: boolean; ai: boolean } | null {
        if (inShowcase() || this.waitingAnswerNowKind(s, task) !== 'now') return null;
        const url = this.answerNowUrl(task);
        if (!url) return null;
        const at = Date.now();
        return { label: strings.verify.processNow, run: () => this.answerProcessNow(s, task, { at, text: what }), ...researchLinkFlags(url) };
    },
});

/** The label of "Process now" with its mark (AI + terminal), for the places drawing it as text. */
export function processNowLabel(): string {
    return researchActionLabel(strings.verify.processNow, researchLinkMark('work'));
}
