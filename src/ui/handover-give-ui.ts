/**
 * Handing a task over (spec 201, A1): the dialog "Hand over a task" in two steps (to whom, what leaves), the file being
 * made, done with the text for the recipient, and why it was not made; then what a task handed over offers — the file
 * once more, its text, the reminder, back to the queue. Everything through the research's bridge (task-handover-bridge.ts);
 * what a person decides goes only sealed, so an app not paired yet is paired first and the choices stay.
 */

import { focusBack } from './handover-focus.js';
import { herePairingFor } from '../research-here.js';
import type { DecideTarget } from '../research-decide.js';
import { researchTaskRef, type LiveQueueItem, type LiveWaiting } from '../research-link.js';
import { momentDayShown } from '../research-waiting-write.js';
import { getCurrentLanguage, strings } from '../strings.js';
import {
    cancelHandoverJob, markHandoverTextsRead, newHandoverAsk, postHandover, readHandoverJob, readHandoverPreview, readHandoverTexts, type HandoverAnswer,
} from '../task-handover-bridge.js';
import { handedFileOf, handedFileTitle, handedTasks, noteHandedTakenBackHere, type HandedFile } from '../task-handed.js';
import type { HandedMore, HandoverJob, HandoverPreview, HandoverRefused, HandoverScan, HandoverText, HandoverTo, LiveHandover } from '../task-handover.js';
import {
    dropAllScans, giveAsked, giveKnownOf, giveSplit, handoverLetterMany, handoverManyOffered, livingKey, livingNames, handedDaysOf, handedOf, handoverAbout, handoverLetter, handoverMaking, handoverOffered, handoverRefusedText, handoverReminder, handoverReminderMany, handoverFolder, handoverSize, handoverState, handoverUnsure,
    leftOutText, markedParts, namesWith, noPicks, pickScan, picksFor, readNames, scanPicked, scansSplit, textKindWord, type GiveKnown, type GiveSplit, type HandoverPicks,
} from '../task-handover-view.js';
import type { TreeId } from '../types.js';
import { spinEl } from './busy.js';
import { inDeviceMode } from './device-mode-ui.js';
import { MODAL_BACK_CHEVRON } from './modal-back.js';
import { uiModule } from './module.js';
import { normalizeModal } from './modal-skeleton.js';
import { phoneViewport } from './phone-research-ui.js';
import { el, liveQueueItem, researchSession, taskCodeEl, type LiveSession } from './research-ui.js';
import { taskStateOffered } from './research-offline-ui.js';
import { undoInToast } from './toast.js';
import { lostJob, lostOutcome, tookBack } from '../handover-lost.js';

export const HANDOVER_WINDOW_ID = 'handover-modal';
export const HANDOVER_BACK_ID = 'handover-back-modal';
const NAMES_KEY = 'strom-handover-names';
/** A change of the picks is asked of the research after this pause. */
const PREVIEW_PAUSE_MS = 300;
const JOB_EVERY_MS = 1000;
/** Reads of a work without an answer before the dialog says so. */
const JOB_SILENT_MAX = 6;
/** A screen reader hears the progress at most this often. */
const SAID_EVERY_MS = 5000;
/** From this many on the list of the tasks that go scrolls by itself. */
const TASKS_SHOWN = 8;
/** Previews in a row that each find another task about somebody living, before the dialog gives up asking. */
const PREVIEW_ROUNDS = 4;
/** Texts of this many tasks are asked for at once. */
const TEXTS_AT_ONCE = 6;

type Step = 'who' | 'what' | 'scans' | 'texts' | 'making' | 'done' | 'failed';

/** The research the dialog writes to, as it was when it opened. */
/** `features`: what the research said it can do, when it was asked. */
export interface Where {
    base: string;
    researchId: string;
    treeId: TreeId;
    name: string;
    features?: readonly string[] | null;
    /** Asked from the phone's Research screen, which has no session: drawn anew, read anew after a write, what waits or a person shown there. */
    screen?: { draw: () => void; done: () => void; waiting: () => void; person: (id: string) => void };
}

interface Give {
    where: Where;
    /** The task handed over; of several the first. */
    task: string;
    what: string;
    /** Several tasks in one file (stays so when all but one were removed). */
    many: boolean;
    /** The tasks still in the dialog, with their names here. */
    tasks: { id: string; what: string }[];
    /** The whole line they are of: its tasks as the research names them in the first preview (`n` until then). */
    line?: { id: string; name: string; n: number };
    /** What the previews said of each of them; the tasks the person said yes to. */
    told: Map<string, GiveKnown>;
    confirmed: Set<string>;
    /** Something was left out to fit under the limit: the button says the size. */
    omitted: boolean;
    /** Which tasks a text is of (its key). */
    textOf: Map<string, string[]>;
    /** The tasks of the file asked for. */
    sent: string[];
    /** The handover whose file is made once more. */
    again?: string;
    step: Step;
    kind: HandoverTo;
    names: Record<HandoverTo, string>;
    /** The research's name another person gets in the file and in the text: today's until changed. */
    fromName: string;
    picks: HandoverPicks;
    preview: HandoverPreview | null;
    seq: number;
    reading: boolean;
    timer?: ReturnType<typeof setTimeout>;
    /** Why the preview could not be read, or the pairing did not happen: a line beside the buttons. */
    note: string;
    /** The person's yes to a task about somebody who may be living. */
    livingOk: boolean;
    /** The research changed meanwhile: the first sentence of step 2 says so. */
    moved: boolean;
    texts: HandoverText[] | null;
    textsBad: number;
    /** Texts shown whole while the list was open. */
    seen: Set<string>;
    /** Scans ticked to be left out over the limit. */
    omit: Set<string> | null;
    ask: string;
    sending: boolean;
    job: HandoverJob | null;
    jobId: string;
    /** Reads of the work left without an answer. */
    silent: number;
    cancelling: boolean;
    saidAt: number;
    said: string;
    refused: HandoverRefused | null;
    /** The works the research had before this one was asked for. */
    known: Set<string>;
    /** After no answer the research said that there is no file. */
    none: boolean;
}

let give: Give | null = null;
/** The files being made that were started on this page: told when done with the dialog closed. */
const making = new Map<string, Give>();
/** The element the dialog was opened from, for the way back. */
let openedFrom: HTMLElement | null = null;

const L = (): typeof strings.live.handover => strings.live.handover;
const lang = (): ReturnType<typeof getCurrentLanguage> => getCurrentLanguage();
const dayText = (iso: string): string => momentDayShown(iso, Date.now(), lang());
const nameOf = (g: Give): string => g.names[g.kind].replace(/\s+/g, ' ').trim();
const fromNameOf = (g: Give): string => g.fromName.replace(/\s+/g, ' ').trim();
/** Another person would get a file that does not say from which research. */
const fromNameMissing = (g: Give): boolean => g.kind === 'person' && !fromNameOf(g);
const refusedText = (r: HandoverRefused): string => handoverRefusedText(r, lang(), dayText);
/** Of an action that writes: after no answer nobody knows yet. */
const moveText = (r: HandoverRefused): string => handoverUnsure(r) ? L().moveUnsure : refusedText(r);
/** How long one question for the state after no answer waits. */
export const LOST_ASK_MS = 5000;
/** A file made for the first time or once more (its kind a research may say another way). */
const GIVE_JOBS = ['hand', 'other'] as const;

/** After a file that was not made: where its tasks are. */
const nothingMadeText = (g: Give): string => g.many ? g.again ? L().nothingMadeAgainMany : L().nothingMadeMany : g.again ? L().nothingMadeAgain : L().nothingMade;

/** The works a research said it had, before another one is asked of it. */
export function jobsKnown(w: Where): string[] {
    const s = researchSession();
    return s?.researchId === w.researchId ? (s.handover?.jobs ?? []).map(j => j.id) : [];
}

const splitOf = (g: Give): GiveSplit => giveSplit(g.tasks.map(x => x.id), g.told, g.confirmed);
/** The tasks the research is asked about. */
const askedOf = (g: Give): string[] => (g.many ? giveAsked(g.tasks.map(x => x.id), splitOf(g)) : [g.task]);
/** Whether the preview shown is of exactly the tasks that would go now. */
const settled = (g: Give): boolean => {
    if (!g.many) return true;
    if (!g.preview || !g.tasks.length) return false;
    const asked = askedOf(g);
    return asked.length === g.preview.tasks.length && g.preview.tasks.every(x => asked.includes(x.id));
};
/** The picks for the tasks asked about: a text left out of a task that does not go is not named. */
function picksOf(g: Give): HandoverPicks {
    const p = picksFor(g.picks, g.kind);
    if (!g.many) return p;
    const asked = askedOf(g);
    return { ...p, drop: p.drop.filter(k => g.textOf.get(k)?.some(x => asked.includes(x)) ?? true) };
}

/** Why these picks can never leave (not: nobody confirmed the living, over the limit — both are solved in step 2). */
function blockedText(g: Give): string {
    const p = g.preview;
    if (!p || p.can || !p.refusal || p.over) return '';
    // Of several each task says its own reason; the whole answer only when a task could go.
    if (g.many && !p.tasks.some(x => x.can)) return '';
    return p.refusal.code === 'task.hand-living' ? '' : refusedText(p.refusal);
}

export function button(cls: string, text: string, id: string, run: () => void): HTMLButtonElement {
    const b = el('button', cls, text);
    b.type = 'button';
    b.id = id;
    b.onclick = () => { if (b.getAttribute('aria-disabled') !== 'true') run(); };
    return b;
}

/** A button that says its reason instead of doing: focusable, described by the note beside it. */
export function holdButton(b: HTMLElement, held: boolean, why = 'handover-note'): void {
    if (held) {
        b.setAttribute('aria-disabled', 'true');
        b.setAttribute('aria-describedby', why);
    } else {
        b.removeAttribute('aria-disabled');
        b.removeAttribute('aria-describedby');
    }
}

function storedNames(): string[] {
    try { return readNames(localStorage.getItem(NAMES_KEY)); } catch { return []; }
}

function keepName(name: string): void {
    try { localStorage.setItem(NAMES_KEY, JSON.stringify(namesWith(storedNames(), name))); } catch { /* only an offer */ }
}

export function whereOf(s: LiveSession): Where {
    return { base: s.bridge.base, researchId: s.researchId, treeId: s.treeId, name: s.name, features: s.features };
}

/** Whether a session follows the research of `w` (the phone's screen knows it by its tree only). */
export function atResearch(w: Where, s: Pick<LiveSession, 'researchId' | 'treeId'>): boolean {
    return w.researchId ? s.researchId === w.researchId : s.treeId === w.treeId;
}

/** "1 handed over" after the queue's count; '' when none or the research does not hand over. */
export function handedQueueSum(s: LiveSession): string {
    const n = handoverOffered(s, inDeviceMode()) ? handedInQueue(s).length : 0;
    return n ? L().queueHandedSum(n) : '';
}

/** Whose result came back unfinished to this task, and what is left; '' for none. */
export function handoverResultLine(s: LiveSession, task: string): string {
    const r = s.handover?.results[task];
    return r ? L().queueResultLine(r.n, r.from, r.at ? dayText(r.at.slice(0, 10)) : '', r.left?.text ?? '') : '';
}

function handedInQueue(s: LiveSession): LiveWaiting[] {
    return s.waiting.filter(w => w.kind === 'handed' && !!handedOf(s.handover, w.id));
}

/** A handover an action goes to: from the followed research, or a device's list. */
export interface HandedRef { where: Where; handed: HandedMore; what: string; file?: HandedFile | null; done?: () => void }

export const handoverGiveMethods = uiModule({
    // ==================== THE DIALOG ====================

    /**
     * "Hand over a task…", or several in one file (`line`: every task of a line) (`again`: the file of a task handed over made once more, step 2 with its recipient). A file of
     * this task being made on this page: its progress.
     */
    showHandover(given: string | readonly string[], opts: { again?: boolean; from?: HTMLElement | null; line?: { id: string; name: string; n: number } } = {}): void {
        const s = researchSession();
        let ids = typeof given === 'string' ? [given] : [...given];
        const task = ids[0];
        if (!s || (!task && !opts.line) || !handoverOffered(s, inDeviceMode()) || phoneViewport()) return;
        if ((ids.length > 1 || opts.line) && !handoverManyOffered(s, inDeviceMode())) return;
        const running = [...making.values()].find(g => g.step === 'making' && (opts.line ? g.line?.id === opts.line.id : ids.some(id => g.sent.includes(id))));
        const handed = task ? handedOf(s.handover, task) : null;
        if (opts.again && !handed?.handover) return;
        if (opts.again) {
            // The file once more: with every task of it that did not come back.
            const w = s.waiting.find(x => x.kind === 'handed' && researchTaskRef(x.id) === task);
            const file = w && handedFileOf(s.waiting, s.handover, w);
            if (file) ids = handedTasks(file.left.length ? file.left : file.items);
        }
        const whatOf = (id: string): string => liveQueueItem(s, id)?.text ?? s.waiting.find(w => researchTaskRef(w.id) === id)?.what ?? '';
        const what = task ? whatOf(task) : '';
        this.closeHandover();
        openedFrom = opts.from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
        give = running ?? {
            where: whereOf(s), task: task ?? '', what, many: ids.length > 1 || !!opts.line, tasks: ids.map(id => ({ id, what: whatOf(id) })), ...(opts.line ? { line: opts.line } : {}),
            told: new Map(), confirmed: new Set(), omitted: false, textOf: new Map(), sent: [], ...(opts.again && handed?.handover ? { again: handed.handover } : {}),
            step: opts.again ? 'what' : 'who', kind: opts.again ? handed!.kind : 'person',
            names: { person: handed?.kind === 'person' ? handed.to : '', computer: handed?.kind === 'computer' ? handed.to : '' },
            fromName: handed?.fromName ?? s.name, picks: noPicks(), preview: null, seq: 0, reading: false, note: '', livingOk: false, moved: false, texts: null, textsBad: 0, seen: new Set(),
            omit: null, ask: newHandoverAsk(), sending: false, job: null, jobId: '', silent: 0, cancelling: false, saidAt: 0, said: '', refused: null, known: new Set(), none: false,
        };
        const overlay = el('div', 'modal-overlay active');
        overlay.id = HANDOVER_WINDOW_ID;
        const modal = overlay.appendChild(el('div', 'modal modal--md handover-modal'));
        modal.setAttribute('role', 'dialog');
        modal.dataset.dialogKind = 'action';
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'handover-title');
        const head = modal.appendChild(el('div', 'modal-header'));
        head.id = 'handover-head';
        const body = modal.appendChild(el('div', 'handover-body'));
        body.id = 'handover-body';
        modal.appendChild(el('div', 'buttons')).id = 'handover-foot';
        document.body.appendChild(overlay);
        this.pushDialog(HANDOVER_WINDOW_ID);
        normalizeModal(modal);
        this.renderHandover(true);
        // Known in step 1 already: whether the task is about somebody who may be living, or cannot be handed over at all.
        if (!running) void this.readHandover();
    },

    /** The dialog goes; a file being made goes on (its end is said below). */
    closeHandover(): void {
        const overlay = document.getElementById(HANDOVER_WINDOW_ID);
        if (give) {
            clearTimeout(give.timer);
            give.seq++;
            this.handoverTextsSeen(give);
        }
        give = null;
        if (!overlay) return;
        overlay.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== HANDOVER_WINDOW_ID);
        focusBack(openedFrom);
        openedFrom = null;
    },

    /** Escape: from a screen inside step 2 back to it, else out. */
    handoverEscape(): void {
        if (give?.step === 'scans' || give?.step === 'texts') this.handoverStep('what');
        else this.closeHandover();
    },

    handoverStep(step: Step): void {
        const g = give;
        if (!g) return;
        const from = g.step;
        if (from === 'texts' && step !== 'texts') this.handoverTextsSeen(g);
        g.step = step;
        g.note = '';
        // Of the tasks that go now; which they are may have changed.
        if (g.many && step === 'texts') g.texts = null;
        this.renderHandover(true, from === 'scans' ? '#handover-scans' : from === 'texts' ? '#handover-texts' : '');
        if (step === 'texts') void this.readHandoverTexts();
    },

    /** Drawn anew; `fresh`: another screen (its first choice gets the focus), else the focus and the scroll stay. */
    renderHandover(fresh = false, focus = ''): void {
        const g = give;
        const modal = document.querySelector<HTMLElement>(`#${HANDOVER_WINDOW_ID} .modal`);
        const head = document.getElementById('handover-head');
        const body = document.getElementById('handover-body');
        const foot = document.getElementById('handover-foot');
        if (!g || !modal || !head || !body || !foot) return;
        const t = L();
        const active = document.activeElement;
        const had = !fresh && active instanceof HTMLElement && modal.contains(active) ? active.id : '';
        // Drawn anew under somebody typing: the caret stays where it was.
        const caret = had && active instanceof HTMLInputElement && active.type === 'text' ? [active.selectionStart, active.selectionEnd] : null;
        const scroller = modal.querySelector<HTMLElement>('.modal-content') ?? body;
        const top = scroller.scrollTop;
        const inner = !fresh ? body.querySelector<HTMLElement>('.handover-list')?.scrollTop ?? 0 : 0;
        modal.dataset.step = g.step;
        modal.setAttribute('role', g.step === 'failed' ? 'alertdialog' : 'dialog');
        if (g.step === 'failed') modal.setAttribute('aria-describedby', 'handover-lead');
        else modal.removeAttribute('aria-describedby');

        head.replaceChildren();
        const inside = g.step === 'scans' || g.step === 'texts';
        if (inside || (g.step === 'what' && !g.again)) {
            const back = button('modal-back', '', 'handover-head-back', () => this.handoverStep(inside ? 'what' : 'who'));
            back.innerHTML = MODAL_BACK_CHEVRON;
            back.appendChild(el('span', '', inside ? t.stepWhat : t.stepWho));
            head.appendChild(back);
        }
        const heading = head.appendChild(el('div', 'handover-heading'));
        // Without an answer it is not known whether the file was made; the title does not say it was not.
        const failed = g.step === 'failed' && (g.none || !g.refused || !handoverUnsure(g.refused));
        const h2 = heading.appendChild(el('h2', '', failed ? t.failedTitle : g.step === 'scans' ? t.scansTitle
            : g.step === 'texts' ? t.textsTitle(g.texts?.length ?? g.preview?.texts.total ?? 0) : g.many ? t.titleMany : t.title));
        h2.id = 'handover-title';
        const step = g.step === 'who' ? t.step(1, t.stepWho) : g.step === 'what' ? g.again ? t.stepWhat : t.step(2, t.stepWhat)
            : g.step === 'making' ? t.stepMaking : g.step === 'done' ? t.stepDone : '';
        const n = g.step === 'making' || g.step === 'done' ? g.sent.length : g.tasks.length || g.line?.n || 0;
        const which = !g.many ? `${g.task} ${g.what}`.trim() : g.line ? t.subLine(g.line.name, n) : g.again || g.step === 'making' || g.step === 'done' ? t.tasksN(n) : t.subQueue(n);
        heading.appendChild(el('p', 'handover-sub', [which, step].filter(Boolean).join(' · ')));
        const x = button('close-btn', '×', 'handover-x', () => this.closeHandover());
        x.setAttribute('aria-label', strings.buttons.close);
        head.appendChild(x);

        body.replaceChildren();
        foot.replaceChildren();
        const note = foot.appendChild(el('span', 'research-send-dialog-note handover-note'));
        note.id = 'handover-note';
        switch (g.step) {
            case 'who': this.drawHandoverWho(g, body, foot, note); break;
            case 'what': this.drawHandoverWhat(g, body, foot, note); break;
            case 'scans': this.drawHandoverScans(g, body, foot, note); break;
            case 'texts': this.drawHandoverTexts(g, body, foot, note); break;
            case 'making': this.drawHandoverMaking(g, body, foot); break;
            case 'done': this.drawHandoverDone(g, body, foot); break;
            case 'failed': this.drawHandoverFailed(g, body, foot); break;
        }
        note.hidden = !note.textContent;
        if (fresh) {
            scroller.scrollTop = 0;
            const first = (focus ? modal.querySelector<HTMLElement>(focus) : null)
                ?? body.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], .handover-list[tabindex], input:not(:disabled), button')
                ?? foot.querySelector<HTMLElement>('button.primary:not([aria-disabled])') ?? foot.querySelector<HTMLElement>('button');
            first?.focus({ preventScroll: true });
        } else {
            scroller.scrollTop = top;
            const list = body.querySelector<HTMLElement>('.handover-list');
            if (list) list.scrollTop = inner;
            if (had) {
                const now = document.getElementById(had) ?? foot.querySelector<HTMLElement>('button');
                now?.focus({ preventScroll: true });
                if (caret && now instanceof HTMLInputElement) now.setSelectionRange(caret[0], caret[1]);
            }
        }
    },

    // ==================== STEP 1: TO WHOM ====================

    drawHandoverWho(g: Give, body: HTMLElement, foot: HTMLElement, note: HTMLElement): void {
        const t = L();
        const q = body.appendChild(el('p', 'handover-lead', g.many ? t.whoQMany : t.whoQ));
        q.id = 'handover-who-q';
        const group = body.appendChild(el('div', 'structure-choice handover-who'));
        group.setAttribute('role', 'radiogroup');
        group.setAttribute('aria-labelledby', q.id);
        const about = g.many ? null : handoverAbout(g.preview);
        const kinds: [HandoverTo, string, string][] = [
            ['person', t.toPerson, about ? t.personSaysExcept(about.name) : t.personSays],
            ['computer', t.toComputer, t.computerSays],
        ];
        const choose = (kind: HandoverTo): void => {
            if (g.kind !== kind) {
                g.kind = kind;
                g.picks = noPicks();
                g.preview = null;
                g.livingOk = false;
                g.told = new Map();
                g.confirmed = new Set();
                g.omitted = false;
                g.note = '';
                void this.readHandover();
            }
            this.renderHandover();
            document.getElementById(`handover-to-${kind}`)?.focus({ preventScroll: true });
        };
        for (const [kind, title, says] of kinds) {
            const on = g.kind === kind;
            const b = button('sel-opt', '', `handover-to-${kind}`, () => choose(kind));
            b.dataset.selForm = 'tile';
            b.setAttribute('role', 'radio');
            b.setAttribute('aria-checked', String(on));
            b.tabIndex = on ? 0 : -1;
            b.appendChild(el('span', 'structure-dot')).setAttribute('aria-hidden', 'true');
            const text = b.appendChild(el('span', 'option-text'));
            text.append(el('span', 'option-title', title), el('span', 'option-desc', says));
            b.onkeydown = (e) => {
                if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
                e.preventDefault();
                choose(kind === 'person' ? 'computer' : 'person');
            };
            group.appendChild(b);
        }
        const field = body.appendChild(el('label', 'handover-field', g.kind === 'person' ? t.nameLabel : t.computerLabel));
        const input = field.appendChild(el('input', 'handover-input'));
        input.type = 'text';
        input.id = 'handover-name';
        input.maxLength = 120;
        input.value = g.names[g.kind];
        input.autocomplete = 'off';
        const names = storedNames();
        if (names.length) {
            const list = field.appendChild(el('datalist'));
            list.id = 'handover-names';
            for (const n of names) list.appendChild(el('option')).value = n;
            input.setAttribute('list', list.id);
        }
        if (g.kind === 'person') this.appendHandoverFromName(g, body, () => say(), () => next.click());
        body.appendChild(el('p', 'handover-quiet', g.many ? t.skipNoteMany : t.skipNote));

        const cancel = button('secondary', t.cancel, 'handover-cancel', () => this.closeHandover());
        cancel.setAttribute('data-dismiss', '');
        const next = button('primary', t.next, 'handover-next', () => this.handoverStep('what'));
        foot.append(cancel, next);
        const say = (): void => {
            const none = g.many && !!g.preview && !splitOf(g).go.length && !splitOf(g).wait.length;
            const blocked = blockedText(g) || (none ? t.giveManyNone : '');
            const missing = !nameOf(g);
            note.textContent = blocked || (missing ? g.kind === 'person' ? t.nameMissing : t.computerMissing : fromNameMissing(g) ? t.fromNameMissing : t.nothingYet);
            holdButton(next, !!blocked || missing || fromNameMissing(g));
        };
        input.oninput = () => { g.names[g.kind] = input.value; say(); };
        input.onkeydown = (e) => {
            if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); next.click(); }
        };
        say();
    },

    /** The research's name in the file, seen and changed before anything leaves. */
    appendHandoverFromName(g: Give, body: HTMLElement, changed: () => void, enter: () => void): void {
        const field = body.appendChild(el('label', 'handover-field', L().fromNameLabel));
        const input = field.appendChild(el('input', 'handover-input'));
        input.type = 'text';
        input.id = 'handover-from-name';
        input.maxLength = 120;
        input.value = g.fromName;
        input.autocomplete = 'off';
        input.oninput = () => { g.fromName = input.value; changed(); };
        input.onkeydown = (e) => {
            if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); enter(); }
        };
    },

    // ==================== STEP 2: WHAT LEAVES ====================

    /** The preview asked again (`pause`: after a moment, more changes may come); an older answer is dropped. */
    async readHandover(pause = false, round = 1): Promise<void> {
        const g = give;
        if (!g) return;
        clearTimeout(g.timer);
        const seq = ++g.seq;
        g.reading = true;
        if (pause) {
            await new Promise<void>(done => { g.timer = setTimeout(done, PREVIEW_PAUSE_MS); });
            if (give !== g || g.seq !== seq) return;
        }
        const r = await readHandoverPreview(g.where.base, { ...(g.line && !g.tasks.length ? { line: g.line.id } : { tasks: askedOf(g) }), to: g.kind, ...picksOf(g), ...(g.again ? { again: g.again } : {}), seq });
        if (g.seq !== seq) return;
        g.reading = false;
        if (r.ok) this.takeHandoverPreview(g, r.value);
        else g.note = refusedText(r.refused);
        // A task that waits for the person's yes does not go: the numbers are asked again without it.
        if (r.ok && !settled(g)) {
            if (round < PREVIEW_ROUNDS) void this.readHandover(false, round + 1);
            else g.note = L().errUnknown;
        }
        if (give === g && (g.step === 'who' || g.step === 'what' || g.step === 'scans')) this.renderHandover();
    },

    takeHandoverPreview(g: Give, p: HandoverPreview): void {
        g.preview = p;
        g.note = '';
        if (g.many) {
            if (!g.tasks.length) g.tasks = p.tasks.map(x => ({ id: x.id, what: x.what }));
            for (const [id, k] of giveKnownOf(p)) {
                // The yes was to somebody else.
                if (g.told.has(id) && livingKey(g.told.get(id)) !== livingKey(k)) g.confirmed.delete(id);
                g.told.set(id, k);
            }
        }
        if (!p.over) {
            g.omit = null;
            return;
        }
        if (g.many) {
            // Several tasks: which of them stays home is the person's choice alone.
            g.omit = new Set();
            return;
        }
        // The largest scans until it fits, ticked in advance.
        let left = p.over.is;
        g.omit = new Set();
        for (const o of [...p.over.omit].sort((a, b) => b.bytes - a.bytes)) {
            if (left <= p.over.max) break;
            if (!('scan' in o)) continue;
            g.omit.add(o.scan);
            left -= o.bytes;
        }
    },

    drawHandoverWhat(g: Give, body: HTMLElement, foot: HTMLElement, note: HTMLElement): void {
        const t = L();
        const p = g.preview;
        const to = nameOf(g);
        const about = g.many ? null : handoverAbout(p);
        const blocked = blockedText(g);
        const split = g.many ? splitOf(g) : null;
        const lead = body.appendChild(el('p', 'handover-lead'));
        lead.id = 'handover-lead';
        const back = button('secondary', g.again ? t.cancel : t.back, 'handover-back', () => g.again ? this.closeHandover() : this.handoverStep('who'));
        if (g.again) back.setAttribute('data-dismiss', '');
        const make = button('primary', t.create(to), 'handover-create', () => void this.handoverCreate());
        foot.append(back, make);
        if (!p) {
            if (g.reading) {
                lead.setAttribute('role', 'status');
                lead.append(spinEl(14), ` ${t.whatLoading}`);
            } else {
                lead.textContent = g.note || t.errUnknown;
                body.appendChild(button('link-button', t.retry, 'handover-reread', () => { void this.readHandover(); this.renderHandover(); }));
                g.note = '';
            }
            holdButton(make, true, 'handover-lead');
            return;
        }
        if (blocked) {
            lead.textContent = blocked;
            holdButton(make, true, 'handover-lead');
            return;
        }
        if (p.over) {
            this.drawHandoverOver(g, p.over, lead, body);
            note.textContent = t.limitWhy(handoverSize(p.over.max, lang()));
            holdButton(make, true);
            return;
        }
        if (g.omitted) make.textContent = t.createSized(to, handoverSize(p.bytes, lang()));
        if (g.moved) body.insertBefore(el('p', 'handover-lead', t.whatMoved), lead).setAttribute('role', 'status');
        lead.textContent = split ? this.handoverManyLead(g, split) : about ? t.livingLead(about.name, about.born) : g.kind === 'computer' ? t.computerLead(to) : t.whatLead(to);
        if (split) this.drawHandoverTasks(g, split, body);
        // Nothing would leave: no numbers of it either.
        if (split && !split.go.length) {
            note.textContent = g.note || (split.wait.length ? t.livingWhyMany : t.giveManyNone);
            note.setAttribute('role', 'status');
            holdButton(make, true);
            return;
        }
        const c = p.counts;
        const stats = body.appendChild(el('div', 'structure-stats gift-stats handover-stats'));
        /** A number the research did not say is not shown. */
        const stat = (n: number | undefined, label: (n: number) => string): void => {
            if (n === undefined) return;
            const d = stats.appendChild(el('div', 'structure-stat'));
            d.append(el('b', '', n.toLocaleString(lang())), el('span', '', label(n)));
        };
        if (g.kind === 'computer') {
            stat(c.full === undefined ? undefined : c.full + (c.named ?? 0) + (c.livingBare ?? 0), t.statPersons);
        } else {
            stat(c.full, t.statFull);
            if (c.named) stat(c.named, () => t.statName);
            if (c.livingBare) stat(c.livingBare, () => t.statLivingBare);
            if (about || (split && p.about.length)) stat(p.about.length, () => t.statLivingNamed);
        }
        stat(c.sources, t.statSources);
        stat(c.searches, t.statSearches);
        stat(c.scans, t.statScans);

        const rows = body.appendChild(el('div', 'handover-rows'));
        const row = (text: string | HTMLElement, action?: HTMLElement, cls = ''): HTMLElement => {
            const d = rows.appendChild(el('div', `handover-row${cls ? ` ${cls}` : ''}`));
            const said = d.appendChild(el('span', 'handover-row-text'));
            said.append(text);
            if (action) d.appendChild(action);
            return said;
        };
        const scans = scansSplit(p.scans);
        if (p.scans.length) {
            row(g.kind === 'computer' ? t.scansRowAll(scans.ahead + scans.hand) : scans.hand ? t.scansRowHand(scans.ahead, scans.hand) : t.scansRow(scans.ahead),
                button('link-button', t.scansEdit, 'handover-scans', () => this.handoverStep('scans')));
        }
        if (g.kind === 'person') {
            for (const s of scans.living) {
                const out = button('link-button', t.remove, `handover-out-${s.id}`, () => {
                    g.picks = pickScan(s, false, g.picks, g.kind);
                    void this.readHandover(true);
                    this.renderHandover();
                });
                out.setAttribute('aria-label', `${t.remove}: ${s.title}`);
                row(t.handAdded(s.title, s.living ?? 1), out, 'is-warn');
            }
            if (p.texts.total) {
                const said = row(p.texts.unread ? t.textsRow(p.texts.total) : t.textsAllRead(p.texts.total),
                    button('link-button', t.textsOpen(p.texts.total), 'handover-texts', () => this.handoverStep('texts')));
                if (p.texts.unread) said.append(' · ', el('span', 'is-warn', t.textsRowUnread(p.texts.unread)));
            }
            const left = leftOutText(p, picksOf(g).drop.length, lang());
            if (left) row(left, undefined, 'is-quiet');
            if (p.texts.total) body.appendChild(el('p', 'handover-quiet', t.textsWhy));
        } else {
            body.appendChild(el('p', 'handover-quiet', t.computerNet));
        }
        if (split && Object.values(p.shared ?? {}).some(n => n > 0)) body.appendChild(el('p', 'handover-quiet', t.sharedOnce));
        if (about) {
            const label = body.appendChild(el('label', 'handover-check'));
            const box = label.appendChild(el('input'));
            box.type = 'checkbox';
            box.id = 'handover-living';
            box.checked = g.livingOk;
            box.onchange = () => { g.livingOk = box.checked; g.note = ''; this.renderHandover(); };
            label.appendChild(el('span', '', t.livingConfirm(to)));
        }
        const unconfirmed = !!about && !g.livingOk;
        const say = (): void => {
            if (g.sending || g.reading) note.replaceChildren(spinEl(12), ` ${t.whatLoading}`);
            else note.textContent = g.note || (fromNameMissing(g) ? t.fromNameMissing : unconfirmed ? t.livingWhy : split ? t.sizeMany(split.go.length, handoverSize(p.bytes, lang())) : t.size(handoverSize(p.bytes, lang())));
            holdButton(make, fromNameMissing(g) || unconfirmed || g.reading || g.sending || !settled(g));
        };
        // The file made once more has no step 1: the name is seen and changed here.
        if (g.again && g.kind === 'person') this.appendHandoverFromName(g, body, say, () => make.click());
        note.setAttribute('role', 'status');
        say();
    },

    // ---- its tasks (several in one file) ----

    /** "The file for: Karel will hold 9 of 12 tasks. 2 cannot go. 1 awaits confirming." */
    handoverManyLead(g: Give, split: GiveSplit): string {
        const t = L();
        const all = split.cant.length || split.wait.length ? t.whatLeadPart(nameOf(g), split.go.length, g.tasks.length, split.cant.length, split.wait.length)
            : t.whatLeadMany(nameOf(g), split.go.length);
        return g.kind === 'computer' ? `${all} ${t.computerAll}` : all;
    },

    /** The tasks: first, never under a scroll, those that cannot go and those about somebody who may be living; then the others. */
    drawHandoverTasks(g: Give, split: GiveSplit, body: HTMLElement): void {
        const t = L();
        const what = new Map(g.tasks.map(x => [x.id, x.what]));
        // The last one that could go stays: a file without a task is none.
        const spare = split.go.length + split.wait.length > 1;
        const rest = split.go.filter(id => !split.living.includes(id));
        const row = (list: HTMLElement, id: string): HTMLElement => {
            const k = g.told.get(id);
            const cant = split.cant.includes(id);
            const li = list.appendChild(el('li', `handover-task${cant ? ' is-out' : ''}`));
            li.dataset.task = id;
            const line = li.appendChild(el('div', 'handover-task-line'));
            const text = line.appendChild(el('span', 'handover-task-text', what.get(id) || id));
            if (cant) text.append(' ', el('span', 'is-quiet', `· ${this.handoverCantText(k?.refusal)}`));
            line.appendChild(el('span', 'handover-size', [id, k?.bytes && !cant ? handoverSize(k.bytes, lang()) : ''].filter(Boolean).join(' · ')));
            if (spare && !cant) {
                const out = button('link-button', t.remove, `handover-drop-${id}`, () => this.handoverDropTask(g, id));
                out.setAttribute('aria-label', `${t.removeLabel(id)}: ${what.get(id) ?? ''}`);
                line.appendChild(out);
            }
            return li;
        };
        if (split.cant.length || split.living.length) {
            const first = body.appendChild(el('ul', 'handover-tasks handover-tasks--first'));
            first.setAttribute('role', 'list');
            for (const { id } of g.tasks) {
                if (split.cant.includes(id)) row(first, id);
                if (!split.living.includes(id)) continue;
                const li = row(first, id);
                li.querySelector('.handover-task-text')!.append(' ', el('span', 'is-warn', `· ${t.livingTask(livingNames(g.told.get(id)!))}`));
                const label = li.appendChild(el('label', 'handover-check'));
                const box = label.appendChild(el('input'));
                box.type = 'checkbox';
                box.id = `handover-living-${id}`;
                box.checked = g.confirmed.has(id);
                box.onchange = () => {
                    if (box.checked) g.confirmed.add(id); else g.confirmed.delete(id);
                    void this.readHandover(true);
                    this.renderHandover();
                };
                label.appendChild(el('span', '', t.livingTaskConfirm(id, nameOf(g))));
            }
            if (split.wait.length && split.go.length) body.appendChild(el('p', 'handover-quiet', t.livingStaysHome));
        }
        if (!rest.length) return;
        const list = body.appendChild(el('ul', 'handover-list handover-tasks'));
        list.id = 'handover-tasks';
        list.setAttribute('role', 'list');
        list.setAttribute('aria-label', t.listLabel);
        for (const id of rest) row(list, id);
        if (rest.length > TASKS_SHOWN) {
            list.tabIndex = 0;
            body.appendChild(el('p', 'handover-quiet', t.listScroll));
        }
    },

    /** Why a task of several does not go, in a few words beside it. */
    handoverCantText(r: HandoverRefused | undefined): string {
        const t = L();
        if (r?.code === 'task.hand-state' && r.params.state === 'doing') return t.cantWorking;
        if (r?.code === 'task.handed') return t.cantHanded(r.params.to ?? '');
        return t.cantOther;
    },

    /** "Remove": the task stays in the queue; the focus goes to the next one's button. */
    handoverDropTask(g: Give, id: string): void {
        const all = [...document.querySelectorAll<HTMLElement>('#handover-body [id^="handover-drop-"]')].map(b => b.id);
        const at = all.indexOf(`handover-drop-${id}`);
        g.tasks = g.tasks.filter(x => x.id !== id);
        g.confirmed.delete(id);
        void this.readHandover(true);
        this.renderHandover();
        (document.getElementById(all[at + 1] ?? all[at - 1] ?? '') ?? document.getElementById('handover-title'))?.focus({ preventScroll: true });
    },

    /** Over the limit: what can be left out, the largest first. */
    drawHandoverOver(g: Give, over: NonNullable<HandoverPreview['over']>, lead: HTMLElement, body: HTMLElement): void {
        const t = L();
        lead.textContent = t.tooBig(handoverSize(over.is, lang()), handoverSize(over.max, lang()));
        const list = body.appendChild(el('ul', 'handover-list'));
        const omit = g.omit ?? new Set<string>();
        const title = new Map(g.preview?.scans.map(s => [s.id, s.title]));
        for (const o of [...over.omit].sort((a, b) => b.bytes - a.bytes)) {
            const task = 'task' in o ? g.tasks.find(x => x.id === o.task) : null;
            if ('task' in o && (!g.many || !task)) continue;
            const id = 'scan' in o ? o.scan : o.task;
            const label = list.appendChild(el('li')).appendChild(el('label', 'handover-check handover-scan'));
            const box = label.appendChild(el('input'));
            box.type = 'checkbox';
            box.id = `handover-omit-${id}`;
            box.checked = omit.has(id);
            box.onchange = () => {
                if (box.checked) omit.add(id); else omit.delete(id);
                g.omit = omit;
                this.renderHandover();
            };
            label.append(el('span', 'handover-scan-text', task ? t.omitTask(`${id} ${task.what}`.trim()) : title.get(id) ?? id), el('span', 'handover-size', handoverSize(o.bytes, lang())));
        }
        const stay = g.tasks.filter(x => omit.has(x.id)).length;
        const going = splitOf(g).go.length - stay;
        if (g.many) {
            const off = over.omit.reduce((n, o) => n + (omit.has('scan' in o ? o.scan : o.task) ? o.bytes : 0), 0);
            const after = body.appendChild(el('p', 'handover-count', omit.size ? t.afterOmit(handoverSize(over.is, lang()), handoverSize(Math.max(0, over.is - off), lang()), going, g.tasks.length) : ''));
            after.setAttribute('role', 'status');
        }
        const go = button('secondary', g.many ? t.omitDoMany : t.omitDo, 'handover-omit', () => {
            for (const s of g.preview?.scans ?? []) if (omit.has(s.id)) g.picks = pickScan(s, false, g.picks, g.kind);
            g.tasks = g.tasks.filter(x => !omit.has(x.id));
            g.omitted = g.many;
            void this.readHandover();
            this.renderHandover();
        });
        holdButton(go, omit.size === 0 || g.reading || (g.many && going < 1));
        body.appendChild(go);
    },

    // ---- its scans ----

    drawHandoverScans(g: Give, body: HTMLElement, foot: HTMLElement, note: HTMLElement): void {
        const t = L();
        const scans = g.preview?.scans ?? [];
        const on = scans.filter(s => scanPicked(s, g.picks, g.kind));
        const bytes = on.reduce((n, s) => n + (s.bytes ?? 0), 0);
        body.appendChild(el('p', 'handover-quiet', g.kind === 'person' ? t.scansLead : t.computerSays));
        const sum = body.appendChild(el('p', 'handover-count', [t.scansPicked(on.length, scans.length), bytes ? handoverSize(bytes, lang()) : ''].filter(Boolean).join(' · ')));
        sum.setAttribute('role', 'status');
        const list = body.appendChild(el('ul', 'handover-list'));
        for (const s of scans) list.appendChild(this.handoverScanRow(g, s));
        if (g.kind === 'person' && on.some(s => s.why === 'family' || s.why === 'living' || s.living)) note.textContent = t.scansHandNote;
        foot.appendChild(button('primary', t.finish, 'handover-finish', () => this.handoverStep('what')));
    },

    handoverScanRow(g: Give, s: HandoverScan): HTMLElement {
        const t = L();
        const li = el('li');
        const label = li.appendChild(el('label', 'handover-check handover-scan'));
        const box = label.appendChild(el('input'));
        const picked = scanPicked(s, g.picks, g.kind);
        box.type = 'checkbox';
        box.id = `handover-scan-${s.id}`;
        box.checked = picked;
        box.disabled = s.locked;
        box.onchange = () => {
            g.picks = pickScan(s, box.checked, g.picks, g.kind);
            void this.readHandover(true);
            this.renderHandover();
        };
        const text = label.appendChild(el('span', 'handover-scan-text', s.title));
        const living = s.why === 'living' || (s.living ?? 0) > 0;
        const why = s.locked ? t.scanLinkOnly : g.kind === 'computer' ? '' : living ? picked ? t.scanLivingAdded : t.scanLiving : s.why === 'family' ? t.scanFamily : '';
        if (why) text.append(' ', el('span', living && !s.locked ? 'is-warn' : 'is-quiet', `· ${why}`));
        if (s.bytes) label.appendChild(el('span', 'handover-size', handoverSize(s.bytes, lang())));
        return li;
    },

    // ---- its texts ----

    async readHandoverTexts(): Promise<void> {
        const g = give;
        if (!g) return;
        const r = g.many ? await this.readHandoverTextsMany(g) : await readHandoverTexts(g.where.base, g.task, g.kind);
        if (give !== g || !r) return;
        if (r.ok) {
            g.texts = r.value.texts;
            g.textsBad = r.value.bad;
        } else g.note = refusedText(r.refused);
        if (g.step === 'texts') this.renderHandover(r.ok);
    },

    /** The texts of every task that goes, one shared by several once; null: the dialog closed. All of them, or the refusal. */
    async readHandoverTextsMany(g: Give): Promise<HandoverAnswer<{ texts: HandoverText[]; bad: number }> | null> {
        const ids = splitOf(g).go;
        const texts = new Map<string, HandoverText>();
        const of = new Map<string, string[]>();
        let bad = 0;
        for (let i = 0; i < ids.length; i += TEXTS_AT_ONCE) {
            const part = ids.slice(i, i + TEXTS_AT_ONCE);
            const said = await Promise.all(part.map(id => readHandoverTexts(g.where.base, id, g.kind)));
            if (give !== g || g.step !== 'texts') return null;
            for (const [n, r] of said.entries()) {
                if (!r.ok) return r;
                bad += r.value.bad;
                for (const x of r.value.texts) {
                    of.set(x.key, [...(of.get(x.key) ?? []), part[n]]);
                    // Read only when it was read everywhere.
                    texts.set(x.key, { ...x, read: x.read && (texts.get(x.key)?.read ?? true) });
                }
            }
        }
        g.textOf = new Map([...g.textOf, ...of]);
        return { ok: true, value: { texts: [...texts.values()], bad } };
    },

    drawHandoverTexts(g: Give, body: HTMLElement, foot: HTMLElement, note: HTMLElement): void {
        const t = L();
        foot.appendChild(button('primary', t.finish, 'handover-finish', () => this.handoverStep('what')));
        if (!g.texts) {
            const p = body.appendChild(el('p', 'handover-lead'));
            p.setAttribute('role', 'status');
            if (g.note) p.textContent = g.note;
            else p.append(spinEl(14), ` ${t.whatLoading}`);
            return;
        }
        const texts = g.texts;
        const count = body.appendChild(el('p', 'handover-count'));
        count.id = 'handover-texts-count';
        body.appendChild(el('p', 'handover-quiet', t.textsScroll));
        const list = body.appendChild(el('ul', 'handover-list handover-texts'));
        list.id = 'handover-texts-list';
        list.setAttribute('role', 'list');
        list.tabIndex = 0;
        list.setAttribute('aria-labelledby', 'handover-title');
        list.onkeydown = (e) => {
            // The whole list is one stop: the arrows move it (the browser's own PageDown and Home stay).
            if (e.target !== list || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
            e.preventDefault();
            list.scrollBy({ top: e.key === 'ArrowDown' ? 48 : -48 });
        };
        const say = (): void => {
            const read = texts.filter(x => x.read || g.seen.has(x.key)).length;
            count.textContent = t.textsReadCount(read, texts.length);
            note.textContent = texts.length > read ? t.textsUnread(texts.length - read) : g.textsBad ? t.textsBad(g.textsBad) : '';
            note.hidden = !note.textContent;
        };
        const watch = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
            for (const e of entries) {
                const row = (e.target as HTMLElement).closest<HTMLElement>('li')!;
                const key = row.dataset.key!;
                // Shown whole; of one taller than the list its end.
                const whole = e.target === row ? e.intersectionRatio >= 0.99 : e.isIntersecting && row.offsetHeight > list.clientHeight;
                if (whole && !g.seen.has(key)) {
                    g.seen.add(key);
                    watch!.unobserve(e.target);
                }
            }
            if (give === g && g.step === 'texts' && list.isConnected) say();
            else watch!.disconnect();
        }, { root: list, threshold: [0, 0.99, 1] }) : null;
        for (const x of texts) {
            const li = list.appendChild(el('li', 'handover-text'));
            li.dataset.key = x.key;
            const out = g.picks.drop.includes(x.key);
            if (out) li.classList.add('is-out');
            const head = li.appendChild(el('div', 'handover-text-head'));
            head.appendChild(el('span', '', [textKindWord(x.kind, lang()), x.on, out ? t.textsSkipped : ''].filter(Boolean).join(' · ')));
            if (x.drop) {
                const skip = button('link-button', out ? t.textsKeep : t.textsSkip, `handover-skip-${x.key}`, () => {
                    g.picks = { ...g.picks, drop: out ? g.picks.drop.filter(k => k !== x.key) : [...g.picks.drop, x.key] };
                    void this.readHandover(true);
                    this.renderHandover();
                });
                skip.setAttribute('aria-label', `${out ? t.textsKeep : t.textsSkip}: ${textKindWord(x.kind, lang())} ${x.on}`.trim());
                head.appendChild(skip);
            }
            const p = li.appendChild(el('p', 'handover-text-body'));
            for (const part of markedParts(x)) {
                if (!part.why) { p.append(part.text); continue; }
                const mark = p.appendChild(el('mark', '', part.text));
                mark.title = part.why === 'phone' ? t.markPhone : part.why === 'surname' ? t.markSurname : t.markName;
            }
            if (x.cut) li.appendChild(el('p', 'handover-quiet', t.textsCut));
            const end = li.appendChild(el('span', 'handover-text-end'));
            if (!x.read && !g.seen.has(x.key)) { watch?.observe(li); watch?.observe(end); }
        }
        say();
    },

    /** The texts shown whole told to the research (their keys only); the count of step 2 asked again. */
    handoverTextsSeen(g: Give): void {
        const keys = (g.texts ?? []).filter(x => !x.read && g.seen.has(x.key)).map(x => x.key);
        g.texts = g.texts?.map(x => g.seen.has(x.key) ? { ...x, read: true } : x) ?? null;
        if (!keys.length) return;
        // Each task is told of its own texts.
        const said = !g.many ? [markHandoverTextsRead(g.where.base, g.task, keys)]
            : [...new Set(keys.flatMap(k => g.textOf.get(k) ?? []))].map(id => markHandoverTextsRead(g.where.base, id, keys.filter(k => g.textOf.get(k)?.includes(id))));
        void Promise.all(said).then(() => { if (give === g) void this.readHandover(); });
    },

    // ==================== THE FILE BEING MADE ====================

    /** Where a person's action goes: a device's gateway, or this page's pairing — asked for first when there is none. */
    async handoverTarget(w: Where): Promise<DecideTarget | null> {
        if (inDeviceMode()) return { mode: 'device', base: w.base };
        if (!herePairingFor(w.researchId) && !await this.researchPairHereDialog({ base: w.base, researchId: w.researchId })) return null;
        return { mode: 'here', base: w.base, researchId: w.researchId };
    },

    /** The file made from what step 2 shows (`ask` kept: the same request after no answer). */
    async handoverCreate(): Promise<void> {
        const g = give;
        const p = g?.preview;
        if (!g || !p || g.sending || g.reading) return;
        // Exactly the tasks whose numbers were seen, each about somebody living with its yes.
        const split = g.many ? splitOf(g) : null;
        if (split && (!settled(g) || !split.go.length || split.wait.some(id => p.tasks.some(x => x.id === id)))) return;
        g.sent = split ? split.go : [g.task];
        g.sending = true;
        g.note = '';
        g.moved = false;
        this.renderHandover();
        const target = await this.handoverTarget(g.where);
        if (!target) {
            g.sending = false;
            g.note = L().errPair;
            if (give === g) this.renderHandover(false);
            return;
        }
        const picks = picksOf(g);
        const about = g.many ? null : handoverAbout(p);
        const living = split ? split.go.filter(id => split.living.includes(id)) : about && g.livingOk ? [g.task] : [];
        const body = {
            tasks: g.sent, to: { kind: g.kind, name: nameOf(g) }, ...(g.kind === 'person' ? { fromName: fromNameOf(g) } : {}), ...picks, ...(living.length ? { aboutLiving: living } : {}),
            expect: { bytes: p.bytes, texts: p.texts.total },
        };
        g.known = new Set([...making.keys(), ...jobsKnown(g.where)]);
        g.none = false;
        let r = undefined as HandoverAnswer<{ job: string }> | undefined;
        await this.researchWindowLock(g.where.treeId, false, async () => {
            r = g.again ? await postHandover(target, 'again', g.ask, { ...body, handover: g.again }) : await postHandover(target, 'hand', g.ask, body);
        });
        g.sending = false;
        if (!r) return;
        if (!r.ok) {
            // No answer: the same request may go once more; any other refusal ends it.
            if (!handoverUnsure(r.refused)) g.ask = newHandoverAsk();
            if (r.refused.code === 'handover.moved' && r.refused.params.preview) {
                this.takeHandoverPreview(g, r.refused.params.preview);
                g.moved = true;
                g.step = 'what';
                if (give === g) {
                    if (!settled(g)) void this.readHandover();
                    this.renderHandover(true);
                }
                return;
            }
            this.handoverFailed(g, r.refused);
            return;
        }
        this.handoverMade(g, r.value.job);
    },

    /** The research makes the file (`job`): followed until it ends. */
    handoverMade(g: Give, job: string): void {
        keepName(nameOf(g));
        g.refused = null;
        g.jobId = job;
        g.job = null;
        g.silent = 0;
        g.saidAt = 0;
        g.cancelling = false;
        g.step = 'making';
        making.set(g.jobId, g);
        if (give === g) this.renderHandover(true);
        void this.handoverFollow(g);
    },

    /** The work read every second until it ends. */
    async handoverFollow(g: Give): Promise<void> {
        const id = g.jobId;
        while (making.get(id) === g && g.step === 'making') {
            const r = await readHandoverJob(g.where.base, id);
            if (making.get(id) !== g || g.step !== 'making') return;
            if (r.ok) {
                g.silent = 0;
                this.handoverJobSaid(g, r.value);
                if (g.step !== 'making') return;
            } else if (handoverUnsure(r.refused)) {
                if (++g.silent >= JOB_SILENT_MAX) {
                    this.handoverFailed(g, r.refused);
                    return;
                }
            } else {
                making.delete(id);
                this.handoverFailed(g, r.refused);
                return;
            }
            await new Promise<void>(done => setTimeout(done, JOB_EVERY_MS));
        }
    },

    /** What the research says of the work: on, done, ended without a file. */
    handoverJobSaid(g: Give, j: HandoverJob): void {
        const t = L();
        g.job = j;
        if (j.state === 'running') {
            if (give === g) this.drawHandoverProgress(g);
            return;
        }
        making.delete(g.jobId);
        this.handoverStatusSoon(g);
        if (j.state === 'done') {
            g.step = 'done';
            if (give === g) {
                this.renderHandover(true);
                return;
            }
            const handover = j.handover;
            this.showToast(t.fileReady(nameOf(g)), 10_000, {
                kind: 'handover-ready', notice: true,
                ...(handover && j.file?.here ? { action: { label: t.reveal, run: () => void this.handoverReveal(g.where, handover) } } : {}),
            });
            return;
        }
        if (j.state === 'cancelled') {
            if (give === g) this.closeHandover();
            this.showToast(g.again ? g.many ? t.nothingMadeAgainMany : t.nothingMadeAgain : g.many ? t.cancelledMany : t.cancelled, 5000, { kind: 'handover' });
            return;
        }
        g.ask = newHandoverAsk();
        this.handoverFailed(g, j.refusal ?? { code: 'unknown', status: 0, bridgeCode: '', params: {} });
    },

    /** Not made: said in the dialog, or below when it is closed. */
    handoverFailed(g: Give, r: HandoverRefused): void {
        g.refused = r;
        g.step = 'failed';
        if (give === g) this.renderHandover(true);
        else {
            this.showToast(handoverUnsure(r) ? L().bridgeUnsure : `${refusedText(r)} ${nothingMadeText(g)}`, 8000, { kind: 'handover', alert: true });
        }
        if (handoverUnsure(r)) void this.handoverFindOut(g);
        else making.delete(g.jobId);
    },

    /** No answer: how it stands is asked of the research until it is back, never made once more by itself. */
    async handoverFindOut(g: Give): Promise<void> {
        const why = g.refused;
        const ask = { on: () => g.step === 'failed' && g.refused === why && !g.sending, watched: () => give === g };
        if (g.jobId && making.get(g.jobId) === g) {
            const said = await lostOutcome({ ...ask, read: async () => { const r = await readHandoverJob(g.where.base, g.jobId); return r.ok || !handoverUnsure(r.refused) ? r : null; }, landed: () => true });
            if (said && said !== 'none') this.handoverMade(g, g.jobId);
            return;
        }
        const said = await lostOutcome({ ...ask, read: () => this.askResearchBridge(g.where.researchId, LOST_ASK_MS), landed: s => !!lostJob(s.handover, GIVE_JOBS, g.sent, g.known) });
        if (said === 'none') {
            g.none = true;
            if (give === g) this.renderHandover(true);
            else this.showToast(L().makeBack, 10_000, { kind: 'handover', alert: true });
        } else if (said) this.handoverMade(g, lostJob(said.said.handover, GIVE_JOBS, g.sent, g.known)!.id);
    },

    drawHandoverMaking(g: Give, body: HTMLElement, foot: HTMLElement): void {
        const t = L();
        const lead = body.appendChild(el('p', 'handover-lead handover-running'));
        lead.append(spinEl(14), ' ');
        lead.appendChild(el('span')).id = 'handover-progress';
        // What is seen moves every second; what is read aloud at most every five.
        const said = body.appendChild(el('p', 'sr-only'));
        said.id = 'handover-said';
        said.setAttribute('role', 'status');
        body.appendChild(el('p', 'handover-quiet', g.many ? t.runningNoteMany : t.runningNote));
        foot.append(button('secondary', t.cancelRun, 'handover-stop', () => void this.handoverStop()),
            button('primary', t.close, 'handover-close', () => this.closeHandover()));
        this.drawHandoverProgress(g);
    },

    drawHandoverProgress(g: Give): void {
        const at = document.getElementById('handover-progress');
        const said = document.getElementById('handover-said');
        if (!at || !said) return;
        const text = L().running(nameOf(g), g.job?.done ?? 0, g.job?.total ?? 0);
        at.textContent = text;
        const now = Date.now();
        if (now - g.saidAt >= SAID_EVERY_MS) {
            g.saidAt = now;
            said.textContent = text;
        }
        const stop = document.getElementById('handover-stop');
        if (stop && (g.job && !g.job.cancel)) stop.hidden = true;
        else if (stop) holdButton(stop, g.cancelling, 'handover-progress');
    },

    /** "Cancel": the research stops and nothing is made; too late: said, the file is finished. */
    async handoverStop(): Promise<void> {
        const g = give;
        if (!g || g.step !== 'making' || g.cancelling) return;
        g.cancelling = true;
        this.drawHandoverProgress(g);
        const r = await cancelHandoverJob(g.where.base, g.jobId);
        g.cancelling = false;
        if (g.step !== 'making') return;
        if (r.ok) {
            this.handoverJobSaid(g, r.value);
            return;
        }
        this.showToast(refusedText(r.refused), 6000, { kind: 'handover', alert: true });
        if (give === g) this.drawHandoverProgress(g);
    },

    // ==================== DONE, OR NOT ====================

    drawHandoverDone(g: Give, body: HTMLElement, foot: HTMLElement): void {
        const t = L();
        const f = g.job?.file;
        const lead = body.appendChild(el('p', 'handover-lead', g.many ? t.doneLeadMany(g.sent.length, nameOf(g)) : t.doneLead(nameOf(g))));
        lead.setAttribute('role', 'status');
        if (f) {
            const row = body.appendChild(el('div', 'handover-file'));
            row.append(el('span', 'handover-file-name', f.name),
                el('span', 'handover-file-where', [f.bytes ? handoverSize(f.bytes, lang()) : '', handoverFolder(f, lang())].filter(Boolean).join(' · ')));
        }
        body.appendChild(el('p', 'handover-quiet', t.manualSend));
        const h3 = body.appendChild(el('h3', 'structure-h3', t.letterTitle));
        h3.id = 'handover-letter-title';
        const letter = body.appendChild(el('textarea', 'handover-letter'));
        letter.readOnly = true;
        letter.id = 'handover-letter';
        letter.setAttribute('aria-labelledby', h3.id);
        letter.value = this.handoverDoneLetter(g);
        letter.rows = g.kind === 'computer' ? 3 : 9;
        const close = button('secondary', t.close, 'handover-close', () => this.closeHandover());
        close.setAttribute('data-dismiss', '');
        const handover = g.job?.handover;
        const reveal = !!handover && !!f?.here;
        const copy = button(reveal ? 'secondary' : 'primary', t.copyLetter, 'handover-copy', () => void this.handoverCopy(letter.value));
        foot.append(close, copy);
        if (reveal) foot.appendChild(button('primary', t.reveal, 'handover-reveal', () => void this.handoverReveal(g.where, handover)));
    },

    /** The recipient's text; several tasks are named once the research says how each left. */
    handoverDoneLetter(g: Give): string {
        const s = researchSession();
        const handover = s?.researchId === g.where.researchId ? s.handover : undefined;
        return g.many ? handoverLetterMany({ kind: g.kind, to: nameOf(g), tasks: g.sent, research: fromNameOf(g), handover, outs: g.job?.whatOuts }, lang())
            : handoverLetter({ kind: g.kind, to: nameOf(g), task: g.task, whatOut: g.job?.whatOut, research: fromNameOf(g), handover: s?.handover }, lang());
    },

    drawHandoverFailed(g: Give, body: HTMLElement, foot: HTMLElement): void {
        const t = L();
        const r = g.refused!;
        const unsure = handoverUnsure(r);
        const lead = body.appendChild(el('p', 'handover-lead', g.none ? t.makeBack : unsure ? t.bridgeUnsure : refusedText(r)));
        lead.id = 'handover-lead';
        lead.setAttribute('role', 'status');
        // Nobody knows yet after no answer; else nothing was made for sure.
        if (!unsure) body.appendChild(el('p', 'handover-quiet', nothingMadeText(g)));
        const close = button('secondary', t.close, 'handover-close', () => this.closeHandover());
        close.setAttribute('data-dismiss', '');
        foot.appendChild(close);
        const scans = g.preview?.scans.filter(s => scanPicked(s, g.picks, g.kind)) ?? [];
        if (r.code === 'disk.full' && scans.length) {
            foot.appendChild(button('secondary', t.noScans, 'handover-no-scans', () => void this.handoverWithoutScans()));
        }
        if (unsure || ['disk.full', 'research.busy', 'handover.busy', 'handover.interrupted', 'task.hand-commit', 'unpaired', 'handover.person', 'unknown'].includes(r.code)) {
            foot.appendChild(button('primary', t.retry, 'handover-retry', () => this.handoverRetry()));
        } else close.className = 'primary';
    },

    /** Again with the same choices: a work without an answer is asked how it stands, else the file is asked for again. */
    handoverRetry(): void {
        const g = give;
        if (!g || g.step !== 'failed') return;
        const unsure = !!g.refused && handoverUnsure(g.refused);
        g.refused = null;
        if (unsure && g.jobId && making.get(g.jobId) === g) {
            g.step = 'making';
            g.silent = JOB_SILENT_MAX - 2;
            this.renderHandover(true);
            void this.handoverFollow(g);
            return;
        }
        g.step = 'what';
        this.renderHandover(true);
        void this.handoverCreate();
    },

    async handoverWithoutScans(): Promise<void> {
        const g = give;
        if (!g?.preview) return;
        g.picks = dropAllScans(g.preview.scans, g.picks, g.kind);
        g.step = 'what';
        g.refused = null;
        const read = this.readHandover();
        this.renderHandover(true);
        await read;
        if (give === g && g.preview && g.preview.counts.scans === 0 && !g.note) await this.handoverCreate();
    },

    // ==================== WHERE IT IS FOUND (§1) ====================

    /** An item of a task's ⋯ menu; `why`: greyed, focusable, its hint says the reason. */
    handoverMenuItem(menu: HTMLElement, what: string, label: string, hint: string, held: boolean, run: () => void): void {
        const item = el('div', 'context-menu-item research-direction-menu__item');
        item.setAttribute('role', 'menuitem');
        item.tabIndex = -1;
        item.dataset.action = what;
        item.appendChild(el('span', 'research-direction-menu__label', label));
        if (hint) {
            const h = item.appendChild(el('span', 'research-direction-menu__hint', hint));
            h.id = `live-task-menu-${what}-hint`;
            item.setAttribute('aria-describedby', h.id);
        }
        if (held) item.setAttribute('aria-disabled', 'true');
        const go = (): void => {
            if (held) return;
            this.closeLiveTaskMenu();
            run();
        };
        item.onclick = go;
        item.onkeydown = (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
        };
        menu.appendChild(item);
    },

    /** "Hand over the task…" of a task's ⋯ (a research with `task.handover`), with the reason when it cannot be now. */
    appendHandoverItem(menu: HTMLElement, s: LiveSession, q: LiveQueueItem, anchor: HTMLElement): void {
        const device = inDeviceMode();
        if (!handoverOffered(s, device)) return;
        const t = L();
        const state = handoverState(s, q, device || phoneViewport());
        const job = handoverMaking(s.handover, q.id);
        const here = this.handoverMakingHere(q.id);
        const hint = state === 'phone' ? t.whyPhone : state === 'offline' ? t.whyOffline : state === 'working' ? t.whyWorking
            : state === 'making' ? t.handedMaking(job?.done ?? 0, job?.total ?? 0) : s.handover?.results[q.id] ? t.giveAgainHint : t.giveHint;
        this.handoverMenuItem(menu, 'handover', t.give, hint, state !== 'ok' && !(state === 'making' && here), () => this.showHandover(q.id, { from: anchor }));
        if (taskStateOffered(s) || this.researchLinkAvailable('task')) menu.appendChild(el('div', 'context-menu-divider')).setAttribute('role', 'separator');
    },

    /** The ⋯ of a task handed over (its row in the queue): the file once more, back to the queue. */
    appendHandedItems(menu: HTMLElement, s: LiveSession, task: string, anchor: HTMLElement): void {
        const m = handedOf(s.handover, task);
        if (!m) return;
        const t = L();
        const phone = inDeviceMode() || phoneViewport();
        const down = s.ended || (s.lostSince ?? null) !== null;
        const w = s.waiting.find(x => researchTaskRef(x.id) === task);
        const file = w ? handedFileOf(s.waiting, s.handover, w) : null;
        const made = (file ? handedTasks(file.items) : [task]).some(id => !!handoverMaking(s.handover, id));
        this.handoverMenuItem(menu, 'handover-accept', t.acceptOpen, down ? t.whyOffline : t.acceptOpenHint, down, () => this.handoverAcceptOpen(task));
        this.handoverMenuItem(menu, 'handover-again', file ? t.againMany : t.again, phone ? t.phoneAgain : down ? t.whyOffline : t.whyHanded(m.to, m.since ? dayText(m.since) : ''),
            phone || down || made || !m.handover, () => this.showHandover(task, { again: true, from: anchor }));
        this.handoverMenuItem(menu, 'handover-take-back', t.takeBack, down ? t.whyOffline : '', down || !m.handover, () => this.showHandoverTakeBack(task, anchor));
    },

    /** The tasks handed over after the queue's own: no place, to whom and since when, their ⋯. */
    appendHandedQueueRows(ul: HTMLElement, s: LiveSession): void {
        if (!handoverOffered(s, inDeviceMode())) return;
        for (const w of handedInQueue(s)) {
            const task = researchTaskRef(w.id)!;
            const m = handedOf(s.handover, task)!;
            const li = ul.appendChild(el('li', 'live-queue-row live-queue-row--handed'));
            li.dataset.task = task;
            const text = li.appendChild(el('span', 'live-queue-text'));
            text.append(el('span', 'live-kind', strings.live.waitingHandedKind), w.what, ' ',
                el('small', 'live-queue-handed-to', `· ${L().queueHandedTo(m.to, m.since ? dayText(m.since) : '')}`));
            const file = handedFileOf(s.waiting, s.handover, w);
            if (file) text.lastElementChild!.append(` · ${L().queueInFile(file.total)}`);
            const code = taskCodeEl(task);
            if (code) li.appendChild(code);
            const more = li.appendChild(el('button', 'live-queue-more', '⋯'));
            more.type = 'button';
            more.setAttribute('aria-label', strings.research.taskMenu);
            more.setAttribute('aria-haspopup', 'menu');
            more.dataset.task = task;
            more.onclick = (e) => {
                e.stopPropagation();
                this.openLiveTaskMenu(more, task);
            };
        }
    },

    // ==================== A TASK HANDED OVER ====================

    handedRef(task: string): HandedRef | null {
        const s = researchSession();
        const handed = handedOf(s?.handover, task);
        const w = s?.waiting.find(x => researchTaskRef(x.id) === task);
        return s && handed ? { where: whereOf(s), handed, what: w?.what ?? '', file: w ? handedFileOf(s.waiting, s.handover, w) : null } : null;
    },

    /** The recipient's text of a task handed over (its detail). */
    handoverLetterOf(s: LiveSession, w: LiveWaiting, m: HandedMore): string {
        return handoverLetter({ kind: m.kind, to: m.to, task: researchTaskRef(w.id) ?? w.id, whatOut: m.whatOut, research: m.fromName ?? '', handover: s.handover }, lang());
    },

    /** The same of a file with several tasks: of all of them, or the reminder of those without a result. */
    handedFileText(f: HandedFile, h: LiveHandover | undefined, what: 'letter' | 'remind'): string {
        return what === 'remind' ? handoverReminderMany(handedTasks(f.left.length ? f.left : f.items), h, lang())
            : handoverLetterMany({ kind: f.more.kind, to: f.more.to, tasks: handedTasks(f.items), research: f.more.fromName ?? '', handover: h }, lang());
    },

    /** The reminder for the recipient of a task handed over. */
    handoverReminderOf(w: LiveWaiting, m: HandedMore): string { return handoverReminder(m, researchTaskRef(w.id) ?? w.id, w.what, lang()); },

    async handoverCopy(text: string): Promise<void> {
        let ok = false;
        try {
            await navigator.clipboard.writeText(text);
            ok = true;
        } catch { /* said below */ }
        this.showToast(ok ? L().copied : L().copyFailed, 3000, { kind: 'handover' });
    },

    /** The file in the system's window on this computer. */
    async handoverReveal(w: Where, handover: string): Promise<void> {
        const target = await this.handoverTarget(w);
        if (!target) return;
        const r = await postHandover(target, 'reveal', newHandoverAsk(), { handover });
        if (!r.ok) this.showToast(refusedText(r.refused), 6000, { kind: 'handover', alert: true });
    },

    /**
     * "Take back to the queue…": asked first, what it means for the recipient. A file with several tasks: all without a
     * result (`all`: chosen in advance), or this one.
     */
    showHandoverTakeBack(task: string, from?: HTMLElement | null, given?: HandedRef, all = false): void {
        const ref = given ?? this.handedRef(task);
        const m = ref?.handed;
        if (!ref || !m?.handover) return;
        const handover = m.handover;
        const t = L();
        const where = ref.where;
        document.getElementById(HANDOVER_BACK_ID)?.remove();
        openedFrom = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
        const overlay = el('div', 'modal-overlay active');
        overlay.id = HANDOVER_BACK_ID;
        const modal = overlay.appendChild(el('div', 'modal modal--sm handover-modal'));
        modal.setAttribute('role', 'dialog');
        modal.dataset.dialogKind = 'confirm';
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'handover-back-title');
        const head = modal.appendChild(el('div', 'modal-header'));
        const heading = head.appendChild(el('div', 'handover-heading'));
        const file = ref.file ?? null;
        const left = file ? handedTasks(file.left.length ? file.left : file.items) : [];
        const choice = left.length > 1;
        let whole = choice && all;
        let one = task;
        const picked = (): string[] => whole ? left : [one];
        heading.appendChild(el('h2', '', choice ? t.takeBackTitleMany : t.takeBackTitle)).id = 'handover-back-title';
        heading.appendChild(el('p', 'handover-sub', choice ? handedFileTitle(file!, lang()) : `${task} ${ref.what}`.trim()));
        const x = button('close-btn', '×', 'handover-back-x', () => this.closeHandoverTakeBack());
        x.setAttribute('aria-label', strings.buttons.close);
        head.appendChild(x);
        const body = modal.appendChild(el('div', 'handover-body'));
        body.append(el('p', 'handover-lead', choice ? t.takeBackLeadMany : t.takeBackLead));
        if (choice) {
            const group = body.appendChild(el('div', 'handover-back-which'));
            group.setAttribute('role', 'radiogroup');
            group.setAttribute('aria-label', t.takeBackWhich);
            const whatOf = (id: string): string => file!.items.find(w => researchTaskRef(w.id) === id)?.what ?? '';
            // A phone has no list of the tasks: each can be picked here.
            for (const id of [null, ...(given ? left : [task])]) {
                const every = id === null;
                const label = group.appendChild(el('label', 'handover-check'));
                const box = label.appendChild(el('input'));
                box.type = 'radio';
                box.name = 'handover-back-which';
                box.id = every ? 'handover-back-all' : `handover-back-one-${id}`;
                box.checked = every ? whole : !whole && id === one;
                box.onchange = () => {
                    whole = every;
                    if (id !== null) one = id;
                    // Something else is asked for now: not the same request as before.
                    ask = newHandoverAsk();
                    go.textContent = whole ? t.takeBackDoMany(left.length) : t.takeBackDo;
                };
                const said = label.appendChild(el('span', '', every ? t.takeBackAllOpt(left.length) : t.takeBackOneOpt(`${id} ${whatOf(id)}`.trim())));
                if (every) said.appendChild(el('small', 'handover-quiet', left.join(', ')));
            }
        }
        if (file?.accepted) body.appendChild(el('p', 'handover-quiet', t.takeBackKeptAccepted(file.accepted)));
        body.append(el('p', 'handover-quiet', t.takeBackLate(m.to)), el('p', 'handover-quiet', t.takeBackTell));
        const problem = body.appendChild(el('p', 'handover-problem'));
        problem.setAttribute('role', 'alert');
        problem.hidden = true;
        const foot = modal.appendChild(el('div', 'buttons'));
        const keep = button('secondary', t.keepHanded, 'handover-keep', () => this.closeHandoverTakeBack());
        keep.setAttribute('data-dismiss', '');
        let ask = newHandoverAsk();
        let tries = 0;
        const go = button('primary', whole ? t.takeBackDoMany(left.length) : t.takeBackDo, 'handover-take-back', () => {
            void (async () => {
                const tasks = picked();
                // A part of a file is named; a task alone as before.
                const part = file ? tasks : undefined;
                const radios = [...modal.querySelectorAll<HTMLInputElement>('.handover-back-which input')];
                for (const b of radios) b.disabled = true;
                holdButton(go, true, 'handover-back-title');
                go.setAttribute('aria-busy', 'true');
                problem.hidden = true;
                const r = await this.handoverMove(where, 'take-back', handover, ask, part);
                for (const b of radios) b.disabled = false;
                go.removeAttribute('aria-busy');
                holdButton(go, false);
                if (r === null || !r.ok) {
                    const unsure = !!r && handoverUnsure(r.refused);
                    problem.textContent = !r ? t.errPair : unsure ? t.moveUnsure : `${refusedText(r.refused)} ${t.errWrite}`;
                    problem.hidden = false;
                    if (!unsure) return;
                    // No answer: the research says whether it is back once it answers; pressed again meanwhile, that one counts.
                    const mine = ++tries;
                    const said = await this.handoverMoveOutcome(where, handover, part, () => mine === tries && go.getAttribute('aria-busy') !== 'true', () => overlay.isConnected);
                    if (said === null) return;
                    if (said === 'none') {
                        problem.textContent = t.moveBack;
                        if (!overlay.isConnected) this.showToast(t.moveBack, 8000, { kind: 'handover', alert: true });
                        return;
                    }
                }
                if (overlay.isConnected) this.closeHandoverTakeBack();
                ref.done?.();
                this.handedDetailMoves(where, tasks, file);
                this.showToast(tasks.length > 1 ? t.takenBackMany(tasks.length) : t.takenBack(tasks[0]), 6000, {
                    kind: 'handover', notice: true,
                    ...((r?.ok ? r.value.undo : !file) ? {
                        action: {
                            label: t.undo, work: { label: strings.busy.reverting, sub: task },
                            run: () => undoInToast(async said => {
                                const u = await this.handoverMove(where, 'hand-again', handover);
                                if (u?.ok) { ref.done?.(); return true; }
                                if (u) said(moveText(u.refused));
                                return false;
                            }),
                        },
                    } : {}),
                });
            })();
        });
        foot.append(keep, go);
        document.body.appendChild(overlay);
        this.pushDialog(HANDOVER_BACK_ID);
        normalizeModal(modal);
        go.focus({ preventScroll: true });
    },

    /** The task whose row stood for its file went: the file's detail stays open at another of its tasks. */
    handedDetailMoves(w: Where, gone: readonly string[], f: HandedFile | null): void {
        const s = researchSession();
        const at = s?.researchId === w.researchId ? s.waitingView.detail : null;
        if (!s || !at || !f?.items.some(x => x.id === at) || !gone.includes(researchTaskRef(at) ?? at)) return;
        const next = f.items.find(x => !gone.includes(researchTaskRef(x.id) ?? x.id));
        if (next) s.waitingView.detail = next.id;
    },

    closeHandoverTakeBack(): void {
        document.getElementById(HANDOVER_BACK_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== HANDOVER_BACK_ID);
        focusBack(openedFrom);
        openedFrom = null;
    },

    /** "Wait on": reminded again in 30 days. */
    async handoverSnooze(task: string, given?: HandedRef): Promise<void> {
        const ref = given ?? this.handedRef(task);
        if (!ref?.handed.handover) return;
        const r = await this.handoverMove(ref.where, 'snooze', ref.handed.handover);
        if (!r) return;
        if (r.ok) ref.done?.();
        if (r.ok) this.showToast(L().snoozed(r.value.until ? dayText(r.value.until) : ''), 5000, { kind: 'handover' });
        else this.showToast(moveText(r.refused), 6000, { kind: 'handover', alert: true });
    },

    /** Taking back left without an answer: whether the handover is still among those of the research. */
    async handoverMoveOutcome(w: Where, handover: string, tasks: readonly string[] | undefined, on: () => boolean, watched: () => boolean): Promise<'done' | 'none' | null> {
        const said = await lostOutcome({ on, watched, read: () => this.askResearchBridge(w.researchId, LOST_ASK_MS), landed: s => tookBack(s.handover, handover, tasks) });
        const now = researchSession();
        if (said && now?.researchId === w.researchId) this.researchStatusAfterWrite(now);
        return said && said !== 'none' ? 'done' : said;
    },

    /** One small action of a handover; null: the pairing did not happen. The research's lists are asked for after it. */
    async handoverMove(w: Where, action: 'take-back' | 'hand-again' | 'snooze', handover: string, ask = newHandoverAsk(), tasks?: readonly string[]) {
        const target = await this.handoverTarget(w);
        if (!target) return null;
        const s = researchSession();
        const before = s?.researchId === w.researchId ? s.head : '';
        let r = undefined as Awaited<ReturnType<typeof postHandover<'take-back'>>> | undefined;
        await this.researchWindowLock(w.treeId, false, async () => { r = await postHandover(target, action, ask, { handover, ...(tasks ? { tasks } : {}) }); });
        if (!r) return null;
        if (r.ok && r.value.head) this.researchTakeOwnWriteHead(w.researchId, before, r.value.head);
        const now = researchSession();
        if (now?.researchId === w.researchId) this.researchStatusAfterWrite(now);
        return r;
    },

    /** The lists of the research the file was made in, asked for at once. */
    handoverStatusSoon(g: Give): void {
        const s = researchSession();
        if (s?.researchId === g.where.researchId) this.researchStatusAfterWrite(s);
    },

    /** A status came: a work of this page that no read reached any more is told by it. */
    handoverStatusRead(s: { researchId: string; handover?: LiveHandover }): void {
        noteHandedTakenBackHere(!!s.handover);
        for (const j of s.handover?.jobs ?? []) {
            const g = making.get(j.id);
            if (g && g.step === 'making' && j.state !== 'running') this.handoverJobSaid(g, j);
        }
        const letter = give?.many && give.step === 'done' ? document.querySelector<HTMLTextAreaElement>('textarea#handover-letter') : null;
        if (letter && give) {
            const text = this.handoverDoneLetter(give);
            if (letter.value !== text) letter.value = text;
        }
    },

    /** A file of this task being made on this page (its progress can be shown again). */
    handoverMakingHere(task: string): boolean {
        return [...making.values()].some(g => g.step === 'making' && g.sent.includes(task));
    },

    /** The tasks of one file (spec 201 U9): each with how it stands, one without a result can be taken back alone. */
    drawHandedFile(box: HTMLElement, s: LiveSession, f: HandedFile): void {
        const t = L();
        const list = box.appendChild(el('ul', 'handover-list handover-tasks'));
        list.setAttribute('role', 'list');
        list.setAttribute('aria-label', t.listLabel);
        for (const w of f.items) {
            const task = researchTaskRef(w.id) ?? w.id;
            const li = list.appendChild(el('li', 'handover-task'));
            li.dataset.task = task;
            const line = li.appendChild(el('div', 'handover-task-line'));
            const state = w.handed?.results ? strings.live.waitingHandedResults(w.handed.results) : t.groupWaits;
            line.appendChild(el('span', 'handover-task-text', w.what || task)).append(' ', el('span', 'is-quiet', `· ${state}`));
            line.appendChild(el('span', 'handover-size', task));
            if (w.handed?.results || f.items.length < 2) continue;
            const back = button('link-button', t.takeBackOne, `handover-back-${task}`, () => this.showHandoverTakeBack(task, back));
            back.setAttribute('aria-label', t.takeBackOneLabel(task));
            line.appendChild(back);
        }
        if (f.accepted) box.appendChild(el('p', 'handover-quiet', t.groupAccepted(f.accepted)));
        this.drawHandedLeft(box, s, f.items.map(w => researchTaskRef(w.id) ?? w.id));
    },

    /**
     * What a task handed over offers under its line: whom it waits for (after 30 days the reminder first), its file once
     * more, back to the queue, the recipient's text. Null: a research that does not hand over.
     */
    handoverDetail(s: LiveSession, w: LiveWaiting): HTMLElement | null {
        const task = researchTaskRef(w.id);
        const device = inDeviceMode();
        const m = handedOf(s.handover, w.id);
        if (!task || !m || !handoverOffered(s, device)) return null;
        const t = L();
        const file = handedFileOf(s.waiting, s.handover, w);
        const box = el('div', 'handover-detail');
        if (file) this.drawHandedFile(box, s, file);
        this.drawHandoverReviewRow(box, s, task, m.review ?? file?.items.map(x => handedOf(s.handover, x.id)?.review).find(Boolean));
        // All came back and wait to be accepted: nothing is next.
        if (!file || file.left.length) box.appendChild(el('p', 'handover-quiet', m.remind ? (file ? t.remindLeadMany : t.remindLead)(handedDaysOf(m, Date.now())) : file ? t.nextMany(m.to, file.left.length) : t.waitsFor(m.to)));
        // Only a handover the research can name takes an action.
        if (!m.handover) return box;
        const row = box.appendChild(el('div', 'research-overview__waiting-actions handover-actions'));
        const act = (cls: string, text: string, what: string, run: (b: HTMLElement) => void): void => {
            const b = el('button', cls, text);
            b.type = 'button';
            b.dataset.handover = what;
            b.id = `handover-${what}-${task}`;
            b.onclick = () => run(b);
            row.appendChild(b);
        };
        if (m.remind) {
            act('live-waiting-answer', t.copyReminder, 'remind', () => void this.handoverCopy(file ? this.handedFileText(file, s.handover, 'remind') : this.handoverReminderOf(w, m)));
            act('live-waiting-answer', t.snooze, 'snooze', () => void this.handoverSnooze(task));
        }
        const phone = device || phoneViewport();
        if (!phone && !(file ? handedTasks(file.items) : [task]).some(id => !!handoverMaking(s.handover, id))) act('live-waiting-answer', file ? t.againMany : t.again, 'again', b => this.showHandover(task, { again: true, from: b }));
        act('live-waiting-answer', t.acceptOpen, 'accept', () => this.handoverAcceptOpen(task));
        act('live-waiting-answer', file && file.left.length > 1 ? t.takeBackAll : t.takeBack, 'take-back', b => this.showHandoverTakeBack(file?.left.length ? researchTaskRef(file.left[0].id)! : task, b, undefined, !!file));
        act('link-button', t.copyLetter, 'letter', () => void this.handoverCopy(file ? this.handedFileText(file, s.handover, 'letter') : this.handoverLetterOf(s, w, m)));
        if (phone) box.appendChild(el('p', 'handover-quiet', t.phoneAgain));
        return box;
    },
});
