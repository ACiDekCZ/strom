/**
 * The answer to a waiting task written in the app (spec 048 §2): a label, a
 * text field (up to 4000 characters, a counter from 3600), the hint, an error
 * line and Send / Cancel. One component for the Research overview's detail,
 * the small panel's dialog and the phone's sheet (those may draw their own
 * buttons: `buttons: false`, then `submit()` and `onChange`).
 *
 * The draft is kept per tree and task on this device while it is written
 * (300 ms after the last key) and comes back when the form opens again, also
 * after a reload; it goes once the research took the answer (or had it
 * already). The host sends (`send`) and says how it went; the form shows it.
 * The node outlives a host's redraw: keep the instance, append its `root` again.
 *
 * A check of a site (spec 175 K1.2, `check`): three choices above the field — it works, only to be viewed there,
 * it does not work — the field an optional note; sendable once one is chosen (the choice goes with `send`).
 *
 * A task asking to take back facts or records (`takeBack`, feature `task.takeBack`): what it would take back and
 * Yes / No above the field, which stays for an answer in other words; Yes and No send the research's own words
 * (`yes` / `no`) as they are, the same way as a written answer.
 *
 * A letter, a family's question, another item (spec 185 §2, §3, §5): the research's question above the label (`ask`,
 * clamped to three lines with more / less on a phone), files to go with the answer (`file`; held here, never in the
 * draft), more buttons between Send and Cancel (`extra`), and an answer given meanwhile elsewhere (409
 * `waiting.answered`): that answer quoted, "Replace with this one" and "Keep" (the text written kept as the draft).
 */

import { strings, getCurrentLanguage } from '../strings.js';
import type { LiveAnswered, WaitingTakeBack } from '../research-link.js';
import { formatLiveClock } from '../live-time.js';
import { formatFileSize } from '../format.js';
import {
    WAITING_ANSWER_MAX, WAITING_CHECKS, clearWaitingDraft, readWaitingDraft, waitingAnswerText, waitingCheckNote, writeWaitingDraft,
    type WaitingCheck,
} from '../research-waiting-write.js';

/** How a send went: taken (or taken already), refused for now, or the item is no longer answered here. */
export type WaitingAnswerOutcome =
    /** Kept on this device with its files (spec 157 K3.8): it goes by itself; the form is over, the task still waits. */
    | 'kept'
    /** The research took the answer (200). */
    | 'saved'
    /** The item is gone (404: answered already, or done elsewhere). */
    | 'gone'
    /** The task waits for something else now (409 waiting.changed); the draft stays for the new wording. */
    | 'changed'
    /** The item is answered in the terminal (409 waiting.no-answer). */
    | 'no-answer'
    /** The research is busy or the tree held (503 / 423): again shortly. */
    | 'busy'
    /** Not saved (500, 507, no answer …). */
    | 'fail'
    /** Nothing sent (a send of this item runs already, or the pairing asked first was left). */
    | 'skipped'
    /** A check sealed as the app paired here: the pairing no longer holds (forgotten here; spec 175 K1.3). */
    | 'unpaired'
    /** The task has an answer already, not taken up yet (409 waiting.answered, spec 185 §5): shown with Replace / Keep. */
    | 'answered';

/** What the host's send says: how it went, or the answer the task holds already (409 waiting.answered, spec 185 §5). */
export type WaitingAnswerSendResult = WaitingAnswerOutcome | { answered: LiveAnswered }
    /** Not taken, with why (a task handed over, spec 201): said in the form as it is. */
    | { refused: string };

export type WaitingAnswerError = 'busy' | 'fail' | 'unpaired';

/** What an answer form writes: an answer of its own, or "All images added" (a fixed answer with an optional note). */
export type WaitingAnswerMode = 'answer' | 'all-images';

/** The key a kept form goes by: the item's, "All images added" apart from its answer. */
export const answerFormKey = (key: string, mode: WaitingAnswerMode): string => mode === 'answer' ? key : `${key}|${mode}`;

/** The texts of "All images added" (the fixed answer, its note's heading, example and hint). */
export function allImagesAnswerTexts(): Pick<WaitingAnswerFormOptions, 'label' | 'hint' | 'placeholder' | 'fixed'> {
    const T = strings.live.waitingTask;
    return { label: T.allImagesNote, hint: T.allImagesHint(T.allImagesText), placeholder: T.allImagesPlaceholder, fixed: T.allImagesText };
}

export interface WaitingAnswerFormOptions {
    treeId: string;
    task: string;
    /** Unique per place it is drawn in (ids of the field, its hint and error). */
    idPrefix: string;
    /** `check`: the choice of a check of a site (only with `check`); `files`: those chosen to go with the answer (`file`). */
    send: (text: string, check?: WaitingCheck, files?: readonly File[]) => Promise<WaitingAnswerSendResult>;
    /** Cancel: the host closes the form (the draft stays). */
    cancel: () => void;
    /** After a send that ends the form ('saved', 'gone', 'no-answer'): the host closes it. */
    done?: (outcome: WaitingAnswerOutcome) => void;
    /** Send and Cancel under the field (default); false: the host draws its own. */
    buttons?: boolean;
    /** Whether it can be sent, it is being sent or an error is shown changed (the host's own buttons). */
    onChange?: (form: WaitingAnswerForm) => void;
    /** The field's heading and its hint (default: an answer to the task; images: why they cannot be had, spec 105 U4 §5). */
    label?: string;
    hint?: string;
    /** The field's example (default: an answer to the task). */
    placeholder?: string;
    /**
     * A fixed answer ("All images are uploaded.", a count of images not
     * known): the field is an optional note after it, sendable empty, no draft kept.
     */
    fixed?: string;
    /** A check of a site (spec 175 K1.2): the three choices, the field an optional note. */
    check?: boolean;
    /** The Send button's label as it is now (default "Send answer"; unpaired: "Pair and send", K1.3). */
    sendLabel?: () => string;
    /** The task asks to take back (`task.takeBack`): Yes / No above the field send its `yes` / `no` word. */
    takeBack?: WaitingTakeBack;
    /** The research's question above the label (spec 185 §2), and its second line (a sent letter: to whom · sent on). */
    ask?: string;
    askTo?: string;
    /** The question clamped to three lines with more / less (a phone, the overview's sheet). */
    askClamp?: boolean;
    /** Files go with the answer (`writes.file`, spec 185 §2): "Add a file" under the field, the files to `send`. */
    file?: { accept: string };
    /** No file goes with the answer from here (a device whose research takes none, spec 157 K3.8): the quiet sentence where it does. */
    fileAway?: boolean;
    /** More buttons between Send and Cancel (spec 185 §6). */
    extra?: readonly HTMLElement[];
    /** "Replace with this one" of an answer given meanwhile (409 waiting.answered): the answer kept changed to this text. */
    replace?: (text: string, answer: LiveAnswered) => Promise<WaitingAnswerSendResult>;
    /** The showcase (spec 143 K4.1): the form is seen, its Send greyed by the host's mark (`markShowcaseOff`), nothing sent. */
    sendOff?: (send: HTMLElement) => void;
    /**
     * An answer kept until the agent takes it up, changed (spec 185 §5): the field starts with its text, no draft is
     * read or kept (the draft is the task's next answer's); `cut`: only its start is known here — the field read only and
     * Save locked until the host gives the whole text (`wholeLoaded`), never saved cut short.
     */
    edit?: { text: string; cut: boolean };
}

/** Where and when an answer given meanwhile was given ("on the device Phone", "14:41"; spec 185 §5). */
export function answeredWhereWhen(a: LiveAnswered, now = Date.now()): { where: string; when: string } {
    const T = strings.live.waitingTask;
    // A word of where it was given not known here (and no device): where is not said.
    const where = a.givenIn === 'terminal' ? T.answeredInResearch : a.device?.name ? T.answeredOnDevice(a.device.name)
        : a.givenIn === 'app' ? T.answeredInApp : '';
    const at = Date.parse(a.at);
    return { where, when: Number.isFinite(at) ? formatLiveClock(at, now, getCurrentLanguage()) : '' };
}

/** The label of each choice of a check (the research's own words in its CLI). */
export function waitingCheckLabel(c: WaitingCheck): string {
    const T = strings.live.waitingTask;
    return c === 'works' ? T.checkWorks : c === 'view' ? T.checkView : T.checkNo;
}

/** Characters from which the counter shows. */
export const WAITING_ANSWER_COUNT_FROM = 3600;
/** The draft is written this long after the last key. */
const DRAFT_DELAY_MS = 300;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
    const n = document.createElement(tag);
    n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
}

export class WaitingAnswerForm {
    readonly root: HTMLElement;
    readonly textarea: HTMLTextAreaElement;
    private readonly opts: WaitingAnswerFormOptions;
    private readonly count: HTMLElement;
    private readonly errorLine: HTMLElement;
    private readonly sendBtn: HTMLButtonElement | null = null;
    private readonly draftLine: HTMLElement | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private busy = false;
    private err: WaitingAnswerError | null = null;
    /** Why a send failed, when the host knows better than "failed" (an answer changed meanwhile, spec 185 §5); cleared by the next send. */
    refusal = '';
    /** The task is handed over to somebody (spec 201): why is shown until it is taken back or the form closed. */
    private handed = false;
    private finished = false;
    private readonly choices: HTMLInputElement[] = [];
    private readonly takeBackButtons: HTMLButtonElement[] = [];
    /** Files chosen to go with the answer (never in the draft). */
    private files: File[] = [];
    private readonly filesList: HTMLElement | null = null;
    /** An answer given meanwhile (409 waiting.answered): its block above the label while shown. */
    private answered: LiveAnswered | null = null;
    private readonly answeredBox: HTMLElement;
    private readonly keepDraftLine: HTMLElement;
    private readonly hintLine: HTMLElement;
    /** An answer changed whose whole text is not here (only its excerpt): being read, or not to be had (Save locked). */
    private whole: 'loading' | 'missing' | null = null;
    private readonly wholeLine: HTMLElement | null = null;

    constructor(opts: WaitingAnswerFormOptions) {
        this.opts = opts;
        const T = strings.live.waitingTask;
        const id = opts.idPrefix.replace(/[^A-Za-z0-9_-]/g, '_');
        this.root = node('div', 'waiting-answer');
        this.root.dataset.task = opts.task;
        // The research's question (spec 185 §2): plain text above the label, no frame.
        if (opts.ask) this.root.appendChild(this.askEl(opts.ask, opts.askTo, !!opts.askClamp));
        else if (opts.askTo) this.root.appendChild(node('p', 'waiting-answer__ask-to', opts.askTo));
        this.answeredBox = node('div', 'waiting-answer__answered');
        this.answeredBox.hidden = true;
        this.root.appendChild(this.answeredBox);
        const label = node('label', 'waiting-answer__label', opts.label ?? (opts.check ? T.checkNoteLabel : T.answerLabel));
        label.htmlFor = `${id}-text`;
        let pick: HTMLElement | null = null;
        if (opts.check) {
            // The three choices (one is needed): a radio group of its own above the note.
            this.root.classList.add('is-check');
            pick = node('fieldset', 'waiting-answer__check');
            pick.setAttribute('role', 'radiogroup');
            pick.appendChild(node('legend', 'waiting-answer__label', T.checkPick));
            for (const c of WAITING_CHECKS) {
                const row = node('label', 'waiting-answer__choice');
                const radio = node('input', 'waiting-answer__radio');
                radio.type = 'radio';
                radio.name = `${id}-check`;
                radio.value = c;
                radio.addEventListener('change', () => this.update());
                row.append(radio, node('span', 'waiting-answer__choice-text', waitingCheckLabel(c)));
                pick.appendChild(row);
                this.choices.push(radio);
            }
        }
        this.textarea = node('textarea', 'waiting-answer__text');
        this.textarea.id = `${id}-text`;
        this.textarea.rows = opts.fixed || opts.check ? 2 : 4;
        this.textarea.maxLength = opts.fixed ? WAITING_ANSWER_MAX - [...opts.fixed].length - 1 : WAITING_ANSWER_MAX;
        this.textarea.placeholder = opts.placeholder ?? (opts.check ? T.checkNotePlaceholder : T.answerPlaceholder);
        this.textarea.value = opts.edit ? opts.edit.text : opts.fixed ? '' : readWaitingDraft(opts.treeId, opts.task);
        if (opts.edit) this.root.classList.add('is-edit');
        if (opts.fixed) this.root.classList.add('is-fixed');
        this.textarea.setAttribute('aria-describedby', `${id}-hint ${id}-error`);
        const foot = node('div', 'waiting-answer__foot');
        const hint = node('p', 'waiting-answer__hint', opts.hint ?? (opts.check ? T.checkHint : T.answerHint));
        hint.id = `${id}-hint`;
        this.hintLine = hint;
        this.count = node('span', 'waiting-answer__count');
        this.count.setAttribute('aria-live', 'polite');
        foot.append(hint, this.count);
        this.errorLine = node('p', 'waiting-answer__error');
        this.errorLine.id = `${id}-error`;
        this.errorLine.setAttribute('role', 'alert');
        if (pick) this.root.appendChild(pick);
        const tb = opts.takeBack && !opts.check && !opts.fixed ? opts.takeBack : null;
        if (tb) {
            // Yes / No first; the field below stays for an answer in other words.
            this.root.classList.add('has-take-back');
            const box = node('div', 'waiting-answer__take-back');
            const asks = node('p', 'waiting-answer__take-back-what', T.takeBackAsks(tb.ids.join(', ')));
            asks.id = `${id}-take-back`;
            const row = node('div', 'waiting-answer__take-back-buttons');
            for (const [which, text, word] of [['yes', T.takeBackYes, tb.yes], ['no', T.takeBackNo, tb.no]] as const) {
                const b = node('button', `waiting-action waiting-action--${which === 'yes' ? 'primary' : 'secondary'} waiting-answer__take-back-${which}`, text);
                b.type = 'button';
                b.dataset.takeBack = which;
                b.setAttribute('aria-describedby', asks.id);
                b.onclick = () => { void this.submitWord(word); };
                row.appendChild(b);
                this.takeBackButtons.push(b);
            }
            box.append(asks, row);
            this.root.appendChild(box);
        }
        this.root.append(label, this.textarea);
        this.keepDraftLine = node('p', 'waiting-answer__keep-draft', T.answerKeepDraft);
        this.keepDraftLine.hidden = true;
        this.root.appendChild(this.keepDraftLine);
        if (opts.fileAway && !opts.file && !opts.check && !opts.fixed) {
            this.root.appendChild(node('p', 'waiting-answer__file-away', strings.live.waitingTask.fileAway));
        }
        if (opts.file && !opts.check && !opts.fixed) {
            // Files with the answer (spec 185 §2): chosen here, sent by the host before the text.
            const add = node('button', 'link-button waiting-answer__file-add', strings.live.waitingWrite.file);
            add.type = 'button';
            const input = node('input', 'waiting-answer__file-input');
            input.type = 'file';
            input.multiple = true;
            input.accept = opts.file.accept;
            input.hidden = true;
            input.tabIndex = -1;
            input.addEventListener('change', () => {
                const picked = [...(input.files ?? [])];
                input.value = '';
                if (picked.length) {
                    this.files = [...this.files, ...picked];
                    this.drawFiles();
                    this.update();
                }
            });
            add.onclick = () => { if (!this.busy && !this.finished) input.click(); };
            this.filesList = node('ul', 'waiting-answer__files');
            this.filesList.hidden = true;
            this.root.append(this.filesList, add, input);
        }
        // Only the answer's start is known here (its excerpt, spec 185 §5): its whole text is being read, said under the field.
        if (opts.edit?.cut) {
            this.whole = 'loading';
            this.wholeLine = node('p', 'waiting-answer__cut', T.answerEditLoading);
            this.wholeLine.setAttribute('aria-live', 'polite');
            this.root.dataset.whole = 'loading';
            this.root.appendChild(this.wholeLine);
        }
        this.root.append(foot, this.errorLine);
        if (opts.buttons !== false) {
            const row = node('div', 'waiting-answer__buttons');
            const send = node('button', 'waiting-action waiting-action--primary waiting-answer__send', opts.sendLabel?.() ?? T.answerSend);
            send.type = 'button';
            send.onclick = () => { void this.submit(); };
            const cancel = node('button', 'waiting-action waiting-action--link waiting-answer__cancel', T.cancel);
            cancel.type = 'button';
            cancel.onclick = () => this.cancel();
            row.append(send, ...(opts.extra ?? []), cancel);
            // A button that sends too ("Process now", spec 185 §6; `data-sends`): greyed with Send in the showcase.
            if (opts.sendOff) for (const x of opts.extra ?? []) if (x.dataset.sends !== undefined) opts.sendOff(x);
            const draft = node('p', 'waiting-answer__draft', T.draftKept);
            this.root.append(row, draft);
            this.sendBtn = send;
            this.draftLine = draft;
            opts.sendOff?.(send);
        }
        this.textarea.addEventListener('input', () => {
            this.keepDraftSoon();
            this.update();
        });
        this.textarea.addEventListener('keydown', (e) => {
            // Ctrl / Cmd + Enter sends; Escape is Cancel (not the overview's or the page's Escape).
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void this.submit();
            } else if (e.key === 'Escape' && !e.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                this.cancel();
            }
        });
        this.update();
    }

    /** The text as it would go (null: empty or too long). */
    get text(): string | null {
        // A check's note: none at all is an answer too.
        if (this.opts.check) return waitingCheckNote(this.textarea.value);
        const fixed = this.opts.fixed;
        if (!fixed) return waitingAnswerText(this.textarea.value);
        const note = this.textarea.value.trim();
        return waitingAnswerText(note ? `${fixed} ${note}` : fixed);
    }

    get canSend(): boolean {
        return !this.opts.sendOff && this.whole === null && !this.busy && !this.finished && this.text !== null && (!this.opts.check || this.check !== null);
    }

    /** The choice of a check (null: none chosen yet, or not a check). */
    get check(): WaitingCheck | null {
        const on = this.choices.find(r => r.checked);
        return on ? on.value as WaitingCheck : null;
    }

    get sending(): boolean {
        return this.busy;
    }

    get error(): WaitingAnswerError | null {
        return this.err;
    }

    /** The answer was taken: the form is spent (its draft gone). */
    get spent(): boolean {
        return this.finished;
    }

    focus(): void {
        // A check: its first choice (or the one chosen) first.
        if (this.choices.length) {
            (this.choices.find(r => r.checked) ?? this.choices[0]).focus();
            return;
        }
        this.textarea.focus();
        const end = this.textarea.value.length;
        this.textarea.setSelectionRange(end, end);
    }

    /** The sentence under the field changed (spec 185 §3: the agent started or stopped working meanwhile). */
    setHint(text: string): void {
        if (this.hintLine.textContent !== text) this.hintLine.textContent = text;
    }

    /** The host took out or replaced the file a send was refused for: that sentence goes. */
    fileProblemOver(): void {
        if (this.busy || this.handed || !this.refusal) return;
        this.refusal = '';
        this.err = null;
        this.update();
    }

    /** The task the answer is of. */
    get task(): string {
        return this.opts.task;
    }

    /** Something is written or chosen here, or a failed send is said: worth keeping on the screen. */
    get hasContent(): boolean {
        return this.err !== null || this.files.length > 0 || this.textarea.value.trim() !== '';
    }

    /**
     * The task was handed over (spec 201), found by a send or by the list read again before it: `why` under the field,
     * what is written stays. null: with this research's agent again, the sentence goes.
     */
    setHanded(why: string | null): void {
        if (this.finished) return;
        const was = this.handed;
        this.handed = why !== null;
        // A send running says how it went itself.
        if (this.busy) return;
        if (why !== null) {
            if (this.err === 'fail' && this.refusal === why) return;
            this.refusal = why;
            this.err = 'fail';
        } else {
            if (!was) return;
            this.refusal = '';
            this.err = null;
        }
        this.update();
    }

    /** Close by Cancel: what is written stays as the draft. */
    cancel(): void {
        this.keepDraftNow();
        this.opts.cancel();
    }

    /** The draft written now (a form let go by its host). */
    keepDraftNow(): void {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        if (!this.finished && !this.opts.fixed && !this.opts.edit) writeWaitingDraft(this.opts.treeId, this.opts.task, this.textarea.value);
    }

    async submit(): Promise<WaitingAnswerOutcome | null> {
        const text = this.text;
        const check = this.check;
        if (this.opts.sendOff || this.whole !== null || this.busy || this.finished || text === null || (this.opts.check && !check)) return null;
        return this.sendNow(text, check);
    }

    /**
     * The whole text of an answer changed whose excerpt alone was here (`edit.cut`): in the field, Save free; null — it
     * cannot be had (an older research, a failed read): Save stays locked and the line says why. Once only.
     */
    wholeLoaded(text: string | null): void {
        if (this.whole !== 'loading') return;
        const T = strings.live.waitingTask;
        if (text) {
            this.whole = null;
            this.textarea.value = text;
            this.wholeLine?.remove();
            delete this.root.dataset.whole;
            if (typeof document !== 'undefined' && document.activeElement === this.textarea) this.textarea.setSelectionRange(text.length, text.length);
        } else {
            this.whole = 'missing';
            this.root.dataset.whole = 'missing';
            if (this.wholeLine) this.wholeLine.textContent = T.answerEditMissing;
        }
        this.update();
    }

    /** Yes or No of a task asking to take back: its word sent as the answer (what is written stays as the draft until taken). */
    async submitWord(word: string): Promise<WaitingAnswerOutcome | null> {
        if (this.busy || this.finished || !this.opts.takeBack) return null;
        return this.sendNow(word, null);
    }

    private sendNow(text: string, check: WaitingCheck | null): Promise<WaitingAnswerOutcome> {
        const files = this.files.length ? [...this.files] : undefined;
        return this.run(() => this.opts.check && check ? this.opts.send(text, check)
            : files ? this.opts.send(text, undefined, files) : this.opts.send(text));
    }

    private async run(go: () => Promise<WaitingAnswerSendResult>): Promise<WaitingAnswerOutcome> {
        this.keepDraftNow();
        this.refusal = '';
        this.busy = true;
        this.update();
        let outcome: WaitingAnswerOutcome;
        try {
            const res = await go();
            if (typeof res === 'object' && res && 'refused' in res) {
                this.refusal = res.refused;
                outcome = 'fail';
            } else if (typeof res === 'object' && res) {
                this.busy = false;
                this.err = null;
                this.showAnswered(res.answered);
                return 'answered';
            } else {
                outcome = res;
            }
        } catch {
            outcome = 'fail';
        }
        this.busy = false;
        if (outcome === 'saved' || outcome === 'gone' || outcome === 'kept') {
            this.finished = true;
            this.err = null;
            this.files = [];
            if (!this.opts.fixed && !this.opts.edit) clearWaitingDraft(this.opts.treeId, this.opts.task);
        } else {
            this.err = outcome === 'busy' || outcome === 'fail' || outcome === 'unpaired' ? outcome : null;
        }
        this.update();
        if (outcome === 'saved' || outcome === 'gone' || outcome === 'kept' || outcome === 'no-answer') this.opts.done?.(outcome);
        return outcome;
    }

    /** The files chosen to go with the answer. */
    get chosenFiles(): readonly File[] {
        return this.files;
    }

    /** The question: its text (addresses as plain text), the second line, and more / less when it is clamped and overflows. */
    private askEl(ask: string, to: string | undefined, clamp: boolean): HTMLElement {
        const T = strings.live.waitingTask;
        const box = node('div', 'waiting-answer__ask-box');
        const text = node('p', 'waiting-answer__ask', ask);
        box.appendChild(text);
        if (clamp) {
            text.classList.add('is-clamped');
            const more = node('button', 'link-button waiting-answer__ask-more', T.askMore);
            more.type = 'button';
            more.hidden = true;
            more.setAttribute('aria-expanded', 'false');
            more.onclick = () => {
                const open = text.classList.toggle('is-open');
                more.textContent = open ? T.askLess : T.askMore;
                more.setAttribute('aria-expanded', String(open));
            };
            box.appendChild(more);
            // Shown only when the three lines hide some of it (measured once drawn).
            const measure = (): void => {
                if (!text.isConnected) return;
                more.hidden = !(text.scrollHeight > text.clientHeight + 1 || text.classList.contains('is-open'));
            };
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(measure));
        }
        if (to) box.appendChild(node('p', 'waiting-answer__ask-to', to));
        return box;
    }

    private drawFiles(): void {
        const list = this.filesList;
        if (!list) return;
        const T = strings.live.waitingTask;
        list.replaceChildren();
        this.files.forEach((f, i) => {
            const row = node('li', 'waiting-answer__file');
            const name = node('span', 'waiting-answer__file-name', f.name || 'file');
            name.title = f.name;
            const size = node('span', 'waiting-answer__file-size', formatFileSize(f.size, getCurrentLanguage()));
            const x = node('button', 'waiting-answer__file-remove', '×');
            x.type = 'button';
            x.setAttribute('aria-label', T.fileRemove(f.name || 'file'));
            x.onclick = () => {
                if (this.busy) return;
                this.files = this.files.filter((_, j) => j !== i);
                this.drawFiles();
                this.fileProblemOver();
                this.update();
            };
            row.append(name, size, x);
            list.appendChild(row);
        });
        list.hidden = this.files.length === 0;
    }

    /**
     * An answer given meanwhile (409 waiting.answered, spec 185 §5): it quoted with where and when, "Replace with this
     * one" (only where the host can change it) and "Keep" — the text written stays and goes to the draft.
     */
    private showAnswered(a: LiveAnswered): void {
        const T = strings.live.waitingTask;
        this.answered = a;
        const box = this.answeredBox;
        box.replaceChildren();
        const { where, when } = answeredWhereWhen(a);
        const head = node('p', 'waiting-answer__answered-head', T.answeredElsewhere(where, when));
        const quote = node('blockquote', 'waiting-answer__answered-quote', a.text);
        const row = node('div', 'waiting-answer__answered-buttons');
        if (this.opts.replace) {
            const replace = node('button', 'waiting-action waiting-action--secondary waiting-answer__replace', T.answerReplace);
            replace.type = 'button';
            replace.onclick = () => { void this.replaceAnswered(); };
            row.appendChild(replace);
        }
        const keep = node('button', 'waiting-action waiting-action--link waiting-answer__keep', T.answerKeep);
        keep.type = 'button';
        keep.onclick = () => this.cancel();
        row.appendChild(keep);
        box.append(head, quote, row);
        box.hidden = false;
        this.keepDraftLine.hidden = false;
        this.root.classList.add('is-answered');
        this.update();
        (row.firstElementChild as HTMLElement | null)?.focus({ preventScroll: false });
    }

    private async replaceAnswered(): Promise<void> {
        const a = this.answered;
        const text = this.text;
        if (!a || !this.opts.replace || this.busy || this.finished || text === null) return;
        await this.run(() => this.opts.replace!(text, a));
    }

    private keepDraftSoon(): void {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => this.keepDraftNow(), DRAFT_DELAY_MS);
    }

    private update(): void {
        const T = strings.live.waitingTask;
        const n = [...this.textarea.value].length;
        this.count.textContent = n >= WAITING_ANSWER_COUNT_FROM ? T.answerCount(n, WAITING_ANSWER_MAX) : '';
        this.count.hidden = n < WAITING_ANSWER_COUNT_FROM;
        // An answer changed: no draft to speak of (spec 185 §5).
        const edit = !!this.opts.edit;
        this.errorLine.textContent = this.err === 'busy' ? (edit ? T.answerWriteBusy : T.answerBusy)
            : this.err === 'fail' ? (this.refusal || (edit ? T.answerWriteFail : T.answerFail))
            : this.err === 'unpaired' ? T.checkUnpaired : '';
        this.errorLine.hidden = !this.err;
        this.root.classList.toggle('has-error', !!this.err);
        this.root.classList.toggle('is-sending', this.busy);
        this.textarea.readOnly = this.busy || this.whole !== null;
        for (const r of this.choices) r.disabled = this.busy;
        for (const b of this.takeBackButtons) b.setAttribute('aria-disabled', String(this.busy || this.finished));
        for (const b of this.root.querySelectorAll<HTMLButtonElement>('.waiting-answer__file-add, .waiting-answer__file-remove, .waiting-answer__replace')) {
            b.setAttribute('aria-disabled', String(this.busy || this.finished));
        }
        if (this.sendBtn) {
            this.sendBtn.textContent = this.err && this.err !== 'unpaired' ? T.retry : this.opts.sendLabel?.() ?? T.answerSend;
            if (!this.opts.sendOff) this.sendBtn.setAttribute('aria-disabled', String(!this.canSend));
        }
        // The buttons that send too (spec 185 §6): sendable as Send is.
        if (!this.opts.sendOff) {
            for (const x of this.opts.extra ?? []) if (x.dataset.sends !== undefined) x.setAttribute('aria-disabled', String(!this.canSend));
        }
        if (this.draftLine) this.draftLine.hidden = edit || !(this.err && !this.opts.fixed && this.textarea.value.trim());
        this.opts.onChange?.(this);
    }
}

/**
 * The ochre note at the top of an item after 409 waiting.changed: nothing
 * was sent, the task waits for something else now (its new wording below),
 * the draft stays for it.
 */
export function waitingAnswerChangedNote(): HTMLElement {
    const T = strings.live.waitingTask;
    const box = node('div', 'waiting-answer-changed');
    box.setAttribute('role', 'alert');
    box.append(node('p', 'waiting-answer-changed__title', T.answerChanged), node('p', 'waiting-answer-changed__more', T.answerChangedMore));
    return box;
}
