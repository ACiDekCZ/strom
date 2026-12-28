/**
 * What a research made of somebody else's task does next (spec 201, A2): the Overview's section "A task from another
 * research" with its one next step, and the dialog "Return the result" — what the result brings, whether the task is
 * done or what is left, its file and the text sent with it.
 */

import { focusBack } from './handover-focus.js';
import { readHandoverReturn, readHandoverJob, cancelHandoverJob, newHandoverAsk, postHandover, type HandoverAnswer } from '../task-handover-bridge.js';
import { HANDOVER_DEVICE_FEATURE, HANDOVER_LEFT_MAX, type HandoverJob, type HandoverRefused, type HandoverReturnPreview } from '../task-handover.js';
import {
    fillReturnRows, handoverManyOffered, handoverOffered, handoverRefusedText, handoverFolder, handoverSize, handoverUnsure, recipientNext, recipientNextMany, recipientTasks, recipientTaskWord,
    returnBlocked, returnBlockedMany, returnLetterMany, returnLetterText, returnLines, returnRestText, returnRows, returnTotal, type ReturnRow,
} from '../task-handover-view.js';
import { researchLinkMark } from '../research-link.js';
import { momentDayShown } from '../research-waiting-write.js';
import { getCurrentLanguage, strings } from '../strings.js';
import { spinEl } from './busy.js';
import { inDeviceMode } from './device-mode-ui.js';
import { jobsKnown, LOST_ASK_MS, button, holdButton, whereOf, type Where } from './handover-give-ui.js';
import { lostJob, lostOutcome } from '../handover-lost.js';
import { uiModule } from './module.js';
import { normalizeModal } from './modal-skeleton.js';
import { phoneViewport } from './phone-research-ui.js';
import { researchWorking } from './queue-work-dialog.js';
import { setResearchActionLabel } from './research-open-mark.js';
import { el, liveSection, researchSession, type LiveSession } from './research-ui.js';

export const HANDOVER_RETURN_ID = 'handover-return-modal';
const JOB_EVERY_MS = 1000;
/** Reads of the work left without an answer before the dialog says so. */
const JOB_SILENT_MAX = 6;
/** A busy research that does not say when: its preview is read again after so many seconds. */
const BUSY_AGAIN_S = 5;
/** More tasks than this scroll in a list of their own. */
const TASKS_FLAT = 8;

interface Return {
    where: Where;
    /** The tasks that go. */
    tasks: string[];
    /** Several tasks came in the file: each by itself, those ticked go. Null: one task, or a research that knows no parts. */
    rows: ReturnRow[] | null;
    /** The reading of the preview that counts (the ticks changed since an older one). */
    turn: number;
    /** The tasks' names as they came in the file. */
    what: string;
    from: string;
    step: 'form' | 'making' | 'done' | 'failed';
    reading: boolean;
    preview: HandoverReturnPreview | null;
    /** Why the preview could not be read, or the pairing did not happen. */
    note: string;
    /** The research changed after the preview was read: said over the new one. */
    moved: boolean;
    done: boolean;
    left: string;
    ask: string;
    sending: boolean;
    jobId: string;
    job: HandoverJob | null;
    cancelling: boolean;
    refused: HandoverRefused | null;
    /** The works the research had before this one was asked for. */
    known: Set<string>;
    /** After no answer the research said that there is no file. */
    none: boolean;
    /** The result's number before the preview says it. */
    n: number;
    /** Found being made (a page opened anew): its state was chosen elsewhere, no text to send with it. */
    found?: true;
}

let ret: Return | null = null;
/** The results being made that were started or seen on this page: told when done with the dialog closed. */
const making = new Map<string, Return>();
let openedFrom: HTMLElement | null = null;
/** The researches whose section is folded (until the page closes). */
const folded = new Set<string>();

const L = (): typeof strings.live.handover => strings.live.handover;
const lang = (): ReturnType<typeof getCurrentLanguage> => getCurrentLanguage();
const dayText = (iso: string): string => iso ? momentDayShown(iso, Date.now(), lang()) : '';
const refusedText = (r: HandoverRefused): string => handoverRefusedText(r, lang(), dayText);
/** Several tasks in the dialog, or in the work found being made. */
/** The agent's words: only as text. */
const quoted = (s: { text: string; cut?: boolean }): string => L().quote(s.cut ? `${s.text}…` : s.text);
const isMany = (r: Return): boolean => !!r.rows || (!!r.found && r.tasks.length > 1);
/** Why the result cannot be made with what is chosen ('' it can). */
const blocked = (r: Return): string => r.rows ? returnBlockedMany(r.preview, r.rows, lang()) : r.preview ? returnBlocked(r.preview, r.done, r.left, lang()) : '';
/** The result's number, as the research said it. */
const numberOf = (r: Return): number => r.preview?.n ?? r.n;

export const handoverReturnMethods = uiModule({
    // ==================== THE OVERVIEW'S SECTION ====================

    /** The task this research was made of: from whom, what is next and its one action. */
    appendOverviewTaskFrom(host: HTMLElement, s: LiveSession): void {
        const from = s.handover?.from;
        if (!from || !handoverOffered(s, inDeviceMode())) return;
        const t = L();
        const tasks = recipientTasks(from, s.working);
        const many = tasks.length > 1 && handoverManyOffered(s, inDeviceMode());
        const body = liveSection(host, {
            id: 'ov-sec-task-from', title: many ? t.fromSectionMany(tasks.length) : t.fromSection, summary: t.fromSum('', dayText(from.since)), collapsed: folded.has(s.researchId),
            onToggle: () => {
                if (!folded.delete(s.researchId)) folded.add(s.researchId);
                this.renderResearchOverview();
            },
        });
        const box = body.appendChild(el('div', 'handover-from'));
        if (many) {
            const list = box.appendChild(el('ul', `handover-tasks${tasks.length > TASKS_FLAT ? ' handover-list' : ''}`));
            list.setAttribute('role', 'list');
            if (tasks.length > TASKS_FLAT) list.tabIndex = 0;
            for (const task of tasks) {
                const line = list.appendChild(el('li', 'handover-task')).appendChild(el('div', 'handover-task-line'));
                line.append(el('span', 'handover-task-text', `${task.id} ${task.what}`.trim()), el('span', 'handover-task-state', recipientTaskWord(task, lang(), dayText)));
            }
        } else for (const task of from.tasks) box.appendChild(el('p', 'handover-from-task', `${task.id} ${task.what}`.trim()));
        if (from.name) box.appendChild(el('p', 'handover-quiet', many ? t.fromSum(from.name, '') : t.taskFrom(from.name, '')));
        const down = s.ended || (s.lostSince ?? null) !== null;
        const phone = inDeviceMode() || phoneViewport();
        const working = s.working.length > 0 || researchWorking(s);
        const said = many ? recipientNextMany(from, tasks, working) : null;
        const next = said ? said.next : recipientNext(from, working);
        const back = from.returned;
        box.appendChild(el('p', 'handover-from-next', next === 'archives' ? t.nextArchives : next === 'run' ? t.nextRun(from.archives)
            : next === 'working' ? t.nextWorking : next === 'returned' && back ? (back.finished === false ? t.nextReturnedOpen : t.nextReturned)(back.n, dayText(back.at))
            : said?.done ? said.rest ? t.nextReturnMany(said.done) : t.nextReturnAllMany : t.nextReturn));
        if (back && next !== 'returned') box.appendChild(el('p', 'handover-quiet', t.returnedBefore(back.n, dayText(back.at), back.finished === false && !many)));

        const acts = el('div', 'research-overview__waiting-actions handover-actions');
        const act = (id: string, primary: boolean): HTMLButtonElement => {
            const b = el('button', `waiting-action waiting-action--${primary ? 'primary' : 'secondary'}`);
            b.type = 'button';
            // Found again when the overview is drawn anew.
            b.dataset.action = id;
            acts.appendChild(b);
            return b;
        };
        const setup = next === 'archives' && !down ? this.activeResearchLink('setup') : null;
        if (setup) {
            const b = setResearchActionLabel(act('handover-archives', true), t.setArchives, researchLinkMark('setup'));
            b.onclick = () => { void this.launchResearchLink(setup, 'terminal', b); };
        }
        const open = (many ? tasks.filter(x => x.state === 'open') : from.tasks.filter(x => x.state !== 'done' && x.state !== 'returned')).map(x => x.id);
        const run = next === 'run' && !down && open.length > 0 && this.waitingAnswerNowKind(s, open[0]!) === 'now';
        if (run) {
            box.appendChild(el('p', 'handover-quiet', t.runCost));
            const b = setResearchActionLabel(act('handover-run', true), strings.verify.processNow, researchLinkMark('work'));
            b.onclick = () => this.showWorkDialog(s, null, { tasks: open, researchId: s.researchId, base: s.bridge?.base });
        }
        // Before anything is found it may go back too, as unfinished; without archives there is nothing to say yet.
        if (next !== 'archives') {
            // Of several the finished ones go also while the agent works on another.
            const why = phone ? t.whyReturnPhone : down ? t.whyReturnOffline : next === 'working' && !(many && tasks.some(x => x.can)) ? t.whyReturnWorking : '';
            const b = act('handover-return', next === 'return' || (next === 'working' && !many));
            b.textContent = t.returnResult;
            b.onclick = () => { if (b.getAttribute('aria-disabled') !== 'true') this.showHandoverReturn(b); };
            if (why) {
                const note = box.appendChild(el('p', 'handover-quiet', why));
                note.id = 'handover-from-why';
                holdButton(b, true, note.id);
            }
        }
        if (acts.childElementCount) box.appendChild(acts);
    },

    // ==================== THE DIALOG ====================

    /** "Return the result…"; a result being made already: its progress. */
    showHandoverReturn(from?: HTMLElement | null): void {
        const s = researchSession();
        const f = s?.handover?.from;
        if (!s || !f || inDeviceMode() || phoneViewport() || !handoverOffered(s)) return;
        this.closeHandoverReturn();
        openedFrom = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
        let r = [...making.values()].find(x => x.where.researchId === s.researchId);
        if (!r) {
            const on = s.handover?.jobs.find(j => j.kind === 'return' && j.state === 'running');
            const tasks = recipientTasks(f, s.working);
            const rows = tasks.length > 1 && handoverManyOffered(s) ? returnRows(tasks) : null;
            r = {
                where: whereOf(s), tasks: rows ? rows.filter(x => x.on).map(x => x.id) : f.tasks.map(x => x.id), rows, turn: 0, what: f.tasks.map(x => x.what).filter(Boolean).join(', '), from: f.name,
                step: 'form', reading: false, preview: null, note: '', moved: false, done: true, left: '', ask: newHandoverAsk(), sending: false, jobId: '', job: null,
                cancelling: false, refused: null, known: new Set(), none: false, n: (f.returned?.n ?? 0) + 1,
                ...(on ? { step: 'making' as const, jobId: on.id, job: on, found: true as const, ...(rows ? { rows: null, tasks: on.tasks } : {}) } : {}),
            };
            if (on) {
                making.set(on.id, r);
                void this.handoverReturnFollow(r);
            }
        }
        ret = r;
        const overlay = el('div', 'modal-overlay active');
        overlay.id = HANDOVER_RETURN_ID;
        const modal = overlay.appendChild(el('div', 'modal modal--md handover-modal'));
        modal.setAttribute('role', 'dialog');
        modal.dataset.dialogKind = 'action';
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'handover-return-title');
        modal.appendChild(el('div', 'modal-header')).id = 'handover-return-head';
        const body = modal.appendChild(el('div', 'handover-body'));
        body.id = 'handover-return-body';
        modal.appendChild(el('div', 'buttons')).id = 'handover-return-foot';
        document.body.appendChild(overlay);
        this.pushDialog(HANDOVER_RETURN_ID);
        normalizeModal(modal);
        if (r.step === 'form') void this.readHandoverReturnNow(r);
        this.renderHandoverReturn(true);
    },

    /** The dialog goes; a result being made goes on (its end is said below). */
    closeHandoverReturn(): void {
        ret = null;
        const overlay = document.getElementById(HANDOVER_RETURN_ID);
        if (!overlay) return;
        overlay.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== HANDOVER_RETURN_ID);
        focusBack(openedFrom, '[data-action="handover-return"]');
        openedFrom = null;
    },

    async readHandoverReturnNow(r: Return): Promise<void> {
        r.note = '';
        const turn = ++r.turn;
        r.reading = r.tasks.length > 0;
        // Nothing is ticked: there is nothing to ask about.
        if (!r.reading) return;
        let got = await readHandoverReturn(r.where.base, r.tasks);
        if (turn !== r.turn) return;
        if (!got.ok && got.refused.code === 'research.busy') {
            // The research is busy: asked once more by itself when it said to (the dialog goes on reading meanwhile).
            const wait = got.refused.retryAfter ?? BUSY_AGAIN_S;
            await new Promise(done => setTimeout(done, wait * 1000));
            if (turn !== r.turn || ret !== r) return;
            got = await readHandoverReturn(r.where.base, r.tasks);
            if (turn !== r.turn) return;
        }
        r.reading = false;
        if (got.ok && r.rows) {
            r.preview = got.value;
            r.rows = fillReturnRows(r.rows, got.value);
        } else if (got.ok) {
            r.preview = got.value;
            r.done = got.value.done;
            r.left = got.value.left?.text ?? '';
        } else {
            r.note = refusedText(got.refused);
            if (r.rows) r.preview = null;
        }
        if (ret === r && r.step === 'form') this.renderHandoverReturn(!r.rows);
    },

    renderHandoverReturn(fresh = false): void {
        const r = ret;
        const modal = document.querySelector<HTMLElement>(`#${HANDOVER_RETURN_ID} .modal`);
        const head = document.getElementById('handover-return-head');
        const body = document.getElementById('handover-return-body');
        const foot = document.getElementById('handover-return-foot');
        if (!r || !modal || !head || !body || !foot) return;
        const t = L();
        const active = document.activeElement;
        const had = !fresh && active instanceof HTMLElement && modal.contains(active) ? active.id : '';
        // A preview read meanwhile draws the tasks anew: the place in the text and in the lists stays.
        const caret = had && active instanceof HTMLTextAreaElement ? [active.selectionStart, active.selectionEnd] as const : null;
        const scroller = body.closest<HTMLElement>('.modal-body') ?? body;
        const tops = [scroller.scrollTop, document.getElementById('handover-return-tasks')?.scrollTop ?? 0] as const;
        modal.dataset.step = r.step;
        modal.setAttribute('role', r.step === 'failed' ? 'alertdialog' : 'dialog');
        if (r.step === 'failed') modal.setAttribute('aria-describedby', 'handover-return-lead');
        else modal.removeAttribute('aria-describedby');

        const heading = el('div', 'handover-heading');
        heading.appendChild(el('h2', '', t.returnTitle)).id = 'handover-return-title';
        const to = r.preview?.to || r.from;
        heading.appendChild(el('p', 'handover-sub', [isMany(r) ? t.tasksN(r.rows?.length ?? r.tasks.length) : `${r.tasks.join(', ')} ${r.what}`.trim(), to ? t.returnTo(to) : ''].filter(Boolean).join(' · ')));
        const x = button('close-btn', '×', 'handover-return-x', () => this.closeHandoverReturn());
        x.setAttribute('aria-label', strings.buttons.close);
        head.replaceChildren(heading, x);

        body.replaceChildren();
        const note = el('span', 'research-send-dialog-note handover-note');
        note.id = 'handover-return-note';
        note.setAttribute('role', 'status');
        foot.replaceChildren(note);
        switch (r.step) {
            case 'form':
                if (r.rows) this.drawHandoverReturnParts(r, r.rows, body, foot, note);
                else this.drawHandoverReturnForm(r, body, foot, note);
                break;
            case 'making': this.drawHandoverReturnMaking(r, body, foot); break;
            case 'done': this.drawHandoverReturnDone(r, body, foot); break;
            case 'failed': this.drawHandoverReturnFailed(r, body, foot); break;
        }
        note.hidden = !note.textContent;
        const at = (had ? document.getElementById(had) : null)
            ?? body.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
            ?? foot.querySelector<HTMLElement>('button.primary:not([aria-disabled])') ?? foot.querySelector<HTMLElement>('button');
        if (fresh || had) at?.focus({ preventScroll: true });
        if (caret && at instanceof HTMLTextAreaElement) at.setSelectionRange(...caret);
        scroller.scrollTop = fresh ? 0 : tops[0];
        const list = document.getElementById('handover-return-tasks');
        if (list && !fresh) list.scrollTop = tops[1];
    },

    drawHandoverReturnForm(r: Return, body: HTMLElement, foot: HTMLElement, note: HTMLElement): void {
        const t = L();
        const p = r.preview;
        const lead = body.appendChild(el('p', 'handover-lead'));
        lead.id = 'handover-return-lead';
        const cancel = button('secondary', t.cancel, 'handover-return-cancel', () => this.closeHandoverReturn());
        cancel.setAttribute('data-dismiss', '');
        const make = button('primary', p?.can ? t.returnCreate(p.n) : t.returnTitle, 'handover-return-do', () => void this.handoverReturnDo(r));
        foot.append(cancel, make);
        if (!p) {
            holdButton(make, true, lead.id);
            if (r.reading) {
                lead.setAttribute('role', 'status');
                lead.append(spinEl(14), ` ${t.returnReading}`);
            } else {
                lead.textContent = r.note || t.errUnknown;
                body.appendChild(button('link-button', t.retry, 'handover-return-reread', () => {
                    void this.readHandoverReturnNow(r);
                    this.renderHandoverReturn();
                }));
            }
            return;
        }
        // It cannot be made now whatever is chosen: the reason alone.
        if (!p.can) {
            lead.textContent = returnBlocked(p, r.done, r.left, lang());
            holdButton(make, true, lead.id);
            return;
        }
        if (r.moved) body.insertBefore(el('p', 'handover-lead', t.retMoved), lead).setAttribute('role', 'status');
        this.drawHandoverReturnBrings(r, p, body, lead);

        const field = body.appendChild(el('div', 'handover-state'));
        const label = field.appendChild(el('span', 'handover-state-label', t.taskIs));
        label.id = 'handover-return-is';
        field.appendChild(this.handoverStateSeg({ id: 'handover-return', done: r.done, still: r.sending, labelledby: label.id }, done => {
            r.done = done;
            this.renderHandoverReturn();
        }));

        /** The button and the line beside it, by what is chosen and written now. */
        const settle = (): void => {
            const why = returnBlocked(p, r.done, r.left, lang());
            note.textContent = r.note || why || handoverSize(p.bytes, lang());
            note.hidden = !note.textContent;
            holdButton(make, !!why || r.sending, note.id);
        };
        if (!r.done) {
            const l = body.appendChild(el('label', 'handover-field', t.leftLabel));
            const area = l.appendChild(el('textarea', 'handover-input handover-left'));
            area.id = 'handover-return-left';
            area.maxLength = HANDOVER_LEFT_MAX;
            area.rows = 3;
            area.value = r.left;
            area.readOnly = r.sending;
            area.oninput = () => {
                r.left = area.value;
                r.note = '';
                settle();
            };
            body.appendChild(el('p', 'handover-quiet', t.returnUnfinishedNote(p.n + 1)));
        }
        settle();
    },

    /** What the file holds, said before it goes: what is new now, what the results before brought, the living, the agent's words. */
    drawHandoverReturnBrings(r: Return, p: HandoverReturnPreview, body: HTMLElement, lead: HTMLElement): void {
        const t = L();
        // A research that knows devices names the examples of what is new only (its V4).
        const lines = returnLines(p, lang(), !!r.where.features?.includes(HANDOVER_DEVICE_FEATURE));
        lead.textContent = !lines.length ? p.prev ? t.returnOnlyState(p.n, p.prev.n) : t.returnEmpty(p.n)
            : p.prev && p.sincePrev ? t.returnLeadNext(p.n, p.prev.n, dayText(p.prev.at)) : t.returnLead(p.n);
        if (lines.length) {
            const rows = body.appendChild(el('ul', 'handover-returns'));
            for (const line of lines) {
                const li = rows.appendChild(el('li', '', line.text));
                if (line.example) li.appendChild(el('span', 'handover-return-example', line.example));
            }
        }
        if (p.prev && p.sincePrev && returnTotal(p.counts)) body.appendChild(el('p', 'handover-quiet', t.retWhole(returnTotal(p.counts), p.prev.n)));
        if (p.stays.length) body.appendChild(el('p', 'handover-quiet', t.retStays(p.stays.length)));
        if (p.living !== undefined) {
            const living = body.appendChild(el('p', p.living ? 'handover-lead is-warn' : 'handover-quiet', p.living ? t.retLiving(p.living) : t.retNoLiving));
            living.id = 'handover-return-living';
        }
        if (p.summary) {
            body.appendChild(el('p', 'handover-quiet', t.retSummary));
            body.appendChild(el('p', 'handover-quote handover-return-summary', quoted(p.summary)));
        }
        const said = p.tasks.filter(x => x.summary);
        if (said.length) {
            if (!p.summary) body.appendChild(el('p', 'handover-quiet', t.retSummary));
            const list = body.appendChild(el('ul', 'handover-returns handover-return-summaries'));
            for (const x of said) {
                const li = list.appendChild(el('li', '', x.id));
                li.dataset.task = x.id;
                li.append(' ', el('span', 'handover-quote', quoted(x.summary!)));
            }
        }
    },

    /** "Done" or "Unfinished" of one task. */
    handoverStateSeg(o: { id: string; done: boolean; still: boolean; labelledby: string }, pick: (done: boolean) => void): HTMLElement {
        const t = L();
        const seg = el('div', 'sel-seg');
        seg.setAttribute('role', 'radiogroup');
        seg.setAttribute('aria-labelledby', o.labelledby);
        const say = (done: boolean): void => {
            if (o.still || o.done === done) return;
            pick(done);
            document.getElementById(`${o.id}-${done ? 'done' : 'unfinished'}`)?.focus();
        };
        for (const done of [true, false]) {
            const b = button('sel-opt', done ? t.stateDone : t.stateUnfinished, `${o.id}-${done ? 'done' : 'unfinished'}`, () => say(done));
            b.dataset.selForm = 'seg';
            b.setAttribute('role', 'radio');
            b.setAttribute('aria-checked', String(o.done === done));
            b.tabIndex = o.done === done ? 0 : -1;
            seg.appendChild(b);
        }
        seg.addEventListener('keydown', (e) => {
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
            e.preventDefault();
            say(!o.done);
        });
        return seg;
    },

    /** Several tasks: which of them go now, how each stands, what the file then holds and what stays for later. */
    drawHandoverReturnParts(r: Return, rows: ReturnRow[], body: HTMLElement, foot: HTMLElement, note: HTMLElement): void {
        const t = L();
        const p = r.preview;
        const n = numberOf(r);
        const on = rows.filter(x => x.on);
        if (r.moved) body.appendChild(el('p', 'handover-lead', t.retMoved)).setAttribute('role', 'status');
        body.appendChild(el('p', 'handover-lead', t.returnLeadMany(n))).id = 'handover-return-lead';
        const cancel = button('secondary', t.cancel, 'handover-return-cancel', () => this.closeHandoverReturn());
        cancel.setAttribute('data-dismiss', '');
        const make = button('primary', on.length > 1 ? t.returnCreateMany(n, on.length) : t.returnCreate(n), 'handover-return-do', () => void this.handoverReturnDo(r));
        foot.append(cancel, make);
        const settle = (): void => {
            const why = blocked(r);
            note.textContent = r.note || why || (r.reading ? '' : p ? handoverSize(p.bytes, lang()) : '');
            note.hidden = !note.textContent;
            holdButton(make, !!why || r.sending || r.reading || !p, note.textContent ? note.id : 'handover-return-lead');
        };

        const list = body.appendChild(el('ul', `handover-tasks${rows.length > TASKS_FLAT ? ' handover-list' : ''}`));
        list.id = 'handover-return-tasks';
        list.setAttribute('role', 'list');
        list.setAttribute('aria-label', t.returnWhich);
        if (rows.length > TASKS_FLAT) list.tabIndex = 0;
        const change = (row: ReturnRow, to: Partial<ReturnRow>): void => {
            Object.assign(row, to);
            r.note = '';
            r.moved = false;
        };
        for (const row of rows) {
            const id = `handover-return-${row.id}`;
            const li = list.appendChild(el('li', `handover-task${row.can ? '' : ' is-out'}`));
            li.dataset.task = row.id;
            const line = li.appendChild(el(row.can ? 'label' : 'div', 'handover-task-line'));
            if (row.can) {
                const box = line.appendChild(el('input'));
                box.type = 'checkbox';
                box.id = id;
                box.checked = row.on;
                box.disabled = r.sending;
                box.setAttribute('aria-label', `${t.returnTickLabel(row.id)}: ${row.what}`);
                box.onchange = () => {
                    change(row, { on: box.checked });
                    r.tasks = rows.filter(x => x.on).map(x => x.id);
                    void this.readHandoverReturnNow(r);
                    this.renderHandoverReturn();
                };
            }
            const text = line.appendChild(el('span', 'handover-task-text', `${row.id} ${row.what}`.trim()));
            text.id = `${id}-what`;
            line.appendChild(el('span', 'handover-task-state', row.state === 'working' ? t.cantReturnWorking : recipientTaskWord(row, lang(), dayText)));
            if (!row.on) continue;
            const says = li.appendChild(el('div', 'handover-task-says'));
            says.appendChild(this.handoverStateSeg({ id, done: row.done, still: r.sending, labelledby: text.id }, done => {
                change(row, { done, said: true });
                this.renderHandoverReturn();
            }));
            if (row.done) continue;
            const l = says.appendChild(el('label', 'handover-field', t.leftLabel));
            const area = l.appendChild(el('textarea', 'handover-input handover-left'));
            area.id = `${id}-left`;
            area.maxLength = HANDOVER_LEFT_MAX;
            area.rows = 2;
            area.value = row.left;
            area.readOnly = r.sending;
            area.oninput = () => {
                change(row, { left: area.value, said: true });
                settle();
            };
        }
        if (on.length) body.appendChild(el('p', 'handover-quiet', returnRestText(rows, n, lang()))).id = 'handover-return-rest';
        settle();
        if (!on.length) return;
        if (r.reading || !p) {
            const say = body.appendChild(el('p', 'handover-quiet'));
            say.setAttribute('role', 'status');
            if (r.reading) say.append(spinEl(14), ` ${t.returnReading}`);
            else body.appendChild(button('link-button', t.retry, 'handover-return-reread', () => {
                void this.readHandoverReturnNow(r);
                this.renderHandoverReturn();
            }));
            return;
        }
        if (!p.can) return;
        this.drawHandoverReturnBrings(r, p, body, body.appendChild(el('p', 'handover-quiet handover-return-brings')));
        if (on.some(x => !x.done)) body.appendChild(el('p', 'handover-quiet', t.returnUnfinishedNote(n + 1)));
    },

    // ==================== THE RESULT'S FILE ====================

    async handoverReturnDo(r: Return): Promise<void> {
        if (r.sending || r.reading || !r.preview || blocked(r)) return;
        r.sending = true;
        r.note = '';
        r.moved = false;
        if (ret === r) this.renderHandoverReturn();
        const target = await this.handoverTarget(r.where);
        if (!target) {
            r.sending = false;
            r.note = L().errPair;
            r.step = 'form';
            if (ret === r) this.renderHandoverReturn();
            return;
        }
        const said = r.rows ? r.rows.filter(x => x.on) : r.tasks.map(id => ({ id, done: r.done, left: r.left }));
        r.known = new Set([...making.keys(), ...jobsKnown(r.where)]);
        r.none = false;
        let got = undefined as HandoverAnswer<{ job: string }> | undefined;
        await this.researchWindowLock(r.where.treeId, false, async () => {
            got = await postHandover(target, 'return', r.ask, {
                tasks: said.map(x => ({ id: x.id, done: x.done, ...(x.done ? {} : { left: x.left.trim() }) })), ...(r.preview?.state ? { state: r.preview.state } : {}),
            });
        });
        r.sending = false;
        if (!got) return;
        if (!got.ok) {
            // No answer: the very same request may go once more.
            if (!handoverUnsure(got.refused)) r.ask = newHandoverAsk();
            // Something else would go: what it is now is shown, the choice of the person stays.
            if (got.refused.code === 'handover.moved' && got.refused.params.returnPreview && ret === r) {
                r.preview = got.refused.params.returnPreview;
                r.moved = true;
                r.step = 'form';
                this.renderHandoverReturn(true);
                return;
            }
            this.handoverReturnFailed(r, got.refused);
            return;
        }
        this.handoverReturnMade(r, got.value.job);
    },

    /** The research makes the result (`job`): followed until it ends. */
    handoverReturnMade(r: Return, job: string): void {
        r.refused = null;
        r.jobId = job;
        r.job = null;
        r.step = 'making';
        making.set(r.jobId, r);
        if (ret === r) this.renderHandoverReturn(true);
        void this.handoverReturnFollow(r);
    },

    async handoverReturnFollow(r: Return): Promise<void> {
        const id = r.jobId;
        let silent = 0;
        while (making.get(id) === r && r.step === 'making') {
            const got = await readHandoverJob(r.where.base, id);
            if (making.get(id) !== r || r.step !== 'making') return;
            if (got.ok) {
                silent = 0;
                this.handoverReturnSaid(r, got.value);
            } else if (!handoverUnsure(got.refused) || ++silent >= JOB_SILENT_MAX) {
                if (!handoverUnsure(got.refused)) {
                    making.delete(id);
                    r.jobId = '';
                }
                this.handoverReturnFailed(r, got.refused);
            }
            if (r.step !== 'making') return;
            await new Promise<void>(done => setTimeout(done, JOB_EVERY_MS));
        }
    },

    /** What the research says of the work: on, done, ended without a file. */
    handoverReturnSaid(r: Return, j: HandoverJob): void {
        const t = L();
        r.job = j;
        if (j.state === 'running') {
            const stop = ret === r ? document.getElementById('handover-return-stop') : null;
            if (stop) stop.hidden = !j.cancel;
            return;
        }
        making.delete(r.jobId);
        r.jobId = '';
        const s = researchSession();
        if (s?.researchId === r.where.researchId) this.researchStatusAfterWrite(s);
        if (j.state === 'done') {
            r.step = 'done';
            if (ret === r) {
                this.renderHandoverReturn(true);
                return;
            }
            const result = j.result;
            this.showToast(t.returnReady(numberOf(r)), 10_000, {
                kind: 'handover-ready', notice: true,
                ...(result && j.file?.here ? { action: { label: t.reveal, run: () => void this.handoverReturnReveal(r.where, result) } } : {}),
            });
            return;
        }
        r.ask = newHandoverAsk();
        if (j.state === 'cancelled') {
            if (ret === r) this.closeHandoverReturn();
            this.showToast(t.returnNothingMade, 5000, { kind: 'handover' });
            return;
        }
        this.handoverReturnFailed(r, j.refusal ?? { code: 'unknown', status: 0, bridgeCode: '', params: {} });
    },

    /** Not made: said in the dialog, or below when it is closed. */
    handoverReturnFailed(r: Return, why: HandoverRefused): void {
        r.refused = why;
        r.step = 'failed';
        if (handoverUnsure(why)) void this.handoverReturnFindOut(r);
        else if (r.jobId) making.delete(r.jobId);
        if (ret === r) {
            this.renderHandoverReturn(true);
            return;
        }
        this.showToast(handoverUnsure(why) ? L().returnUnsure : `${refusedText(why)} ${L().returnNothingMade}`, 8000, { kind: 'handover', alert: true });
    },

    /** No answer: how it stands is asked of the research until it is back, never made once more by itself. */
    async handoverReturnFindOut(r: Return): Promise<void> {
        const why = r.refused;
        const ask = { on: () => r.step === 'failed' && r.refused === why && !r.sending, watched: () => ret === r };
        if (r.jobId) {
            const id = r.jobId;
            const said = await lostOutcome({ ...ask, read: async () => { const got = await readHandoverJob(r.where.base, id); return got.ok || !handoverUnsure(got.refused) ? got : null; }, landed: () => true });
            if (said && said !== 'none') this.handoverReturnMade(r, id);
            return;
        }
        const said = await lostOutcome({ ...ask, read: () => this.askResearchBridge(r.where.researchId, LOST_ASK_MS), landed: s => !!lostJob(s.handover, ['return'], r.tasks, r.known) });
        if (said === 'none') {
            r.none = true;
            if (ret === r) this.renderHandoverReturn(true);
            else this.showToast(L().makeBack, 10_000, { kind: 'handover', alert: true });
        } else if (said) this.handoverReturnMade(r, lostJob(said.said.handover, ['return'], r.tasks, r.known)!.id);
    },

    drawHandoverReturnMaking(r: Return, body: HTMLElement, foot: HTMLElement): void {
        const t = L();
        const lead = body.appendChild(el('p', 'handover-lead handover-running'));
        lead.id = 'handover-return-lead';
        lead.setAttribute('role', 'status');
        lead.append(spinEl(14), ' ', el('span', '', t.returnRunning(numberOf(r))));
        body.appendChild(el('p', 'handover-quiet', t.returnRunningNote));
        const stop = button('secondary', t.cancelRun, 'handover-return-stop', () => void this.handoverReturnStop(r));
        stop.hidden = !r.job?.cancel;
        holdButton(stop, r.cancelling, lead.id);
        foot.append(stop, button('primary', t.close, 'handover-return-close', () => this.closeHandoverReturn()));
    },

    async handoverReturnStop(r: Return): Promise<void> {
        if (r.step !== 'making' || r.cancelling) return;
        r.cancelling = true;
        const stop = document.getElementById('handover-return-stop');
        if (stop) holdButton(stop, true, 'handover-return-lead');
        const got = await cancelHandoverJob(r.where.base, r.jobId);
        r.cancelling = false;
        if (r.step !== 'making') return;
        if (got.ok) {
            this.handoverReturnSaid(r, got.value);
            return;
        }
        this.showToast(refusedText(got.refused), 6000, { kind: 'handover', alert: true });
        if (stop) holdButton(stop, false);
    },

    drawHandoverReturnDone(r: Return, body: HTMLElement, foot: HTMLElement): void {
        const t = L();
        const f = r.job?.file;
        body.appendChild(el('p', 'handover-lead', t.returnDone(numberOf(r)))).setAttribute('role', 'status');
        if (f) {
            const row = body.appendChild(el('div', 'handover-file'));
            row.append(el('span', 'handover-file-name', f.name),
                el('span', 'handover-file-where', [f.bytes ? handoverSize(f.bytes, lang()) : '', handoverFolder(f, lang())].filter(Boolean).join(' · ')));
        }
        const close = button('secondary', t.close, 'handover-return-close', () => this.closeHandoverReturn());
        close.setAttribute('data-dismiss', '');
        foot.append(close);
        const result = r.job?.result;
        const reveal = !!result && !!f?.here;
        const show = reveal ? button('primary', t.reveal, 'handover-return-reveal', () => void this.handoverReturnReveal(r.where, result)) : null;
        if (r.found) {
            if (show) foot.append(show);
            else close.className = 'primary';
            return;
        }
        if (r.rows) body.appendChild(el('p', 'handover-quiet', returnRestText(r.rows, numberOf(r), lang()))).id = 'handover-return-rest';
        const h3 = body.appendChild(el('h3', 'structure-h3', t.returnLetterTitle));
        h3.id = 'handover-return-letter-title';
        const letter = body.appendChild(el('textarea', 'handover-letter'));
        letter.readOnly = true;
        letter.id = 'handover-return-letter';
        letter.setAttribute('aria-labelledby', h3.id);
        // Only the name that came in the file: nothing found since is said outside it.
        const text = r.rows ? returnLetterMany(numberOf(r), r.rows.filter(x => x.on), lang()) : returnLetterText(numberOf(r), r.what || r.tasks.join(', '), r.done, lang());
        letter.value = text;
        letter.rows = r.rows ? Math.min(10, 4 + r.tasks.length) : 5;
        foot.append(button(reveal ? 'secondary' : 'primary', t.copyLetter, 'handover-return-copy', () => void this.handoverCopy(text)));
        if (show) foot.append(show);
    },

    /** The result's file in the system's window on this computer. */
    async handoverReturnReveal(w: Where, result: string): Promise<void> {
        const target = await this.handoverTarget(w);
        if (!target) return;
        const got = await postHandover(target, 'reveal', newHandoverAsk(), { result });
        if (!got.ok) this.showToast(refusedText(got.refused), 6000, { kind: 'handover', alert: true });
    },

    drawHandoverReturnFailed(r: Return, body: HTMLElement, foot: HTMLElement): void {
        const t = L();
        const why = r.refused!;
        const unsure = handoverUnsure(why);
        const lead = body.appendChild(el('p', 'handover-lead', r.none ? t.makeBack : unsure ? t.returnUnsure : refusedText(why)));
        lead.id = 'handover-return-lead';
        lead.setAttribute('role', 'status');
        if (!unsure) body.appendChild(el('p', 'handover-quiet', t.returnNothingMade));
        const close = button('secondary', t.close, 'handover-return-close', () => this.closeHandoverReturn());
        close.setAttribute('data-dismiss', '');
        foot.appendChild(close);
        if (unsure || ['disk.full', 'research.busy', 'handover.busy', 'handover.interrupted', 'task.return-commit', 'task.return-session', 'unpaired', 'handover.person', 'unknown'].includes(why.code)) {
            foot.appendChild(button('primary', t.retry, 'handover-return-retry', () => this.handoverReturnRetry(r)));
        } else close.className = 'primary';
    },

    /** Again with the same choices: a work without an answer is asked how it stands, else the result is asked for again. */
    handoverReturnRetry(r: Return): void {
        if (r.step !== 'failed') return;
        const asks = !!r.refused && handoverUnsure(r.refused) && !!r.jobId;
        r.refused = null;
        r.step = asks ? 'making' : 'form';
        this.renderHandoverReturn(true);
        if (asks) {
            making.set(r.jobId, r);
            void this.handoverReturnFollow(r);
        } else void this.handoverReturnDo(r);
    },
});
