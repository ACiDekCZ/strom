/**
 * A task for the agent in the person's own words (spec 173 U4): where it is offered, its dialog, what the app
 * remembers of the tasks given, and the overview of its changes with undo.
 *
 * The tasks are the research's, never the tree's: nothing here goes into the tree's journal, its export or its undo.
 */

import { DataManager } from '../data.js';
import { strings, getCurrentLanguage, type Language } from '../strings.js';
import { formatRelativeDateTime } from '../format.js';
import {
    DEVICE_COMPUTER_ONLY_EVENT, researchDeviceAllows, sortAsksCost, TASK_INSTRUCTION_FEATURE, TASK_INSTRUCTION_MAX, TASK_UNDO_FEATURE,
    researchLinkMark, type LiveStatus,
} from '../research-link.js';
import {
    AGENT_TASK_MAX_MATERIALS, agentTask, agentTaskAddedPersons, agentTaskChanges, createAgentTask, listAgentTasks,
    type AgentTask, type AgentTaskError, type MaterialAgentTask,
} from '../agent-task-bridge.js';
import { liveQueueItem, researchSession, researchStatusSession, researchTableLive } from './research-ui.js';
import { laterText } from '../research-holds.js';
import { taskStateOffered } from './research-offline-ui.js';
import { cachedMaterialList, type MaterialItem } from '../materials.js';
import { button, materialDialog, type MaterialDialog } from './material-actions-ui.js';
import { previewEl } from './material-sort-ui.js';
import { researchBridgeActionLabel, researchMarkFlags } from './research-open-mark.js';
import { autoGrow } from './autogrow.js';
import { redrawViewerList, viewerListOpen } from './image-viewer.js';
import { showToast } from './toast.js';
import { uiModule } from './module.js';
import { heldSentence, houseDiskFullText, houseRefusalReason } from './house-write-said.js';
import { writeHeldOfCode } from '../research-write-held.js';

/** Whether a task for the agent is offered: not at all (null), greyed while the research is off, or on. */
export type AgentTaskGate = null | 'offRun' | 'on';

/** Where the dialog was opened from (its sentences and what it attaches differ). */
export type AgentTaskFrom = 'materials' | 'detail' | 'queue';

export interface AgentTaskTarget {
    /** The materials to attach (the tree's own files and the family tree file are left out by the dialog). */
    items: MaterialItem[];
    from: AgentTaskFrom;
    /** Files of the selection left out before (only in the tree, hidden, the family tree file). */
    left?: { treeOnly?: number; treeFile?: boolean; hidden?: number };
}

/** The list of finished tasks is asked again after this long (the queue's "Finished tasks for the agent"). */
export const AGENT_TASK_LIST_TTL_MS = 60_000;

/** The instruction's counter shows from this many characters (spec 173 U4 §2). */
export const AGENT_TASK_COUNT_FROM = 1600;
/** The strip of attached materials scrolls from this many (three rows). */
const STRIP_SCROLL_FROM = 13;
const TOAST_MS = 8000;

/** A material a task can take: a research's file, not the family tree file, not hidden, not only in the tree. */
export function agentTaskAttachable(item: MaterialItem): boolean {
    return !!item.file && !item.tree && !item.hidden && item.origin !== 'tree';
}

/** What of a selection goes with a task, and what is left out (said under the strip, counted before anything is left out). */
export function agentTaskSplit(selection: readonly MaterialItem[]): { items: MaterialItem[]; left: NonNullable<AgentTaskTarget['left']> } {
    const items: MaterialItem[] = [];
    let treeOnly = 0, hidden = 0, treeFile = false;
    for (const i of selection) {
        if (agentTaskAttachable(i)) items.push(i);
        else if (i.tree) treeFile = true;
        else if (i.origin === 'tree' || !i.file) treeOnly++;
        else if (i.hidden) hidden++;
    }
    return { items, left: { ...(treeOnly ? { treeOnly } : {}), ...(treeFile ? { treeFile } : {}), ...(hidden ? { hidden } : {}) } };
}

/** The sentences of what is not attached (spec 173 U4 §2), in the order the dialog says them. */
export function agentTaskLeftNotes(left: AgentTaskTarget['left']): string[] {
    const s = strings.agentTask;
    if (!left) return [];
    return [left.treeOnly ? s.treeOnly(left.treeOnly) : '', left.treeFile ? s.treeFile : '', left.hidden ? s.hiddenOut(left.hidden) : ''].filter(Boolean);
}

/** The counter under the instruction: none below 1 600 characters, else "1 736 / 2 000". */
export function agentTaskCountText(n: number): string | null {
    return n < AGENT_TASK_COUNT_FROM ? null : strings.agentTask.count(n, TASK_INSTRUCTION_MAX);
}

/**
 * Why the selection bar's "Task for the agent…" is off now (null: it is on): the research not running, nothing
 * selected, no file of the research among the selected, more than a task takes.
 */
export function agentTaskSelWhy(gate: AgentTaskGate, selection: readonly MaterialItem[]): string | null {
    const m = strings.materials;
    if (gate === 'offRun') return strings.agentTask.offRun;
    if (!selection.length) return m.nothingSelected;
    const n = agentTaskSplit(selection).items.length;
    if (!n) return m.skippedTree(selection.length);
    return n > AGENT_TASK_MAX_MATERIALS ? strings.agentTask.tooMany(AGENT_TASK_MAX_MATERIALS) : null;
}

/** The agent works on the queue now: someone at work (`working`) or an agent's session running. */
export function agentTaskAgentWorking(status: Pick<LiveStatus, 'working' | 'busy'> | null | undefined): boolean {
    return !!status && ((status.working?.length ?? 0) > 0 || (status.busy?.sessions ?? 0) > 0);
}

/**
 * Instructions given earlier that still wait in the queue (not the one at work): a new instruction comes after them,
 * before every other task (the research keeps its block of instructions in the order given).
 */
export function agentTaskInstructionsAhead(status: Pick<LiveStatus, 'queue' | 'working'> | null | undefined): number {
    if (!status) return 0;
    const atWork = new Set((status.working ?? []).map(w => w.task));
    return (status.queue ?? []).filter(q => q.instruction && q.state === 'next' && !atWork.has(q.id) && !atWork.has(q.text)).length;
}

/** Where the dialog says the new task will stand (the note above its buttons). */
export function agentTaskWhereText(status: Pick<LiveStatus, 'queue' | 'working' | 'busy'> | null | undefined): string {
    const s = strings.agentTask;
    const ahead = agentTaskInstructionsAhead(status);
    if (ahead > 0) return s.whereAfter(ahead);
    return agentTaskAgentWorking(status) ? s.whereBusy : s.whereIdle;
}

/**
 * A refusal's sentence: the bridge not reached "while it runs", a busy research, a full disk, the seal and the cloud in
 * the app's words (the research's `text` is English there), the research's own when it is for a person, else by its kind.
 */
export function agentTaskRefusalText(err: AgentTaskError): string {
    if (err.down) return strings.agentTask.offRun;
    const m = strings.materials;
    if (err.status === 503 || err.code === 'research.busy') return m.errBusyResearch;
    const held = writeHeldOfCode(err.code, '', err.params);
    const own = houseDiskFullText(err) ?? (held ? heldSentence(held) : houseRefusalReason({ status: err.status, reason: err.text }));
    if (own) return own;
    if (err.status === 423 || err.code === 'locked') return m.errBusyResearch;
    return err.status >= 500 ? strings.live.waitingWrite.writeFailed : m.errGeneric;
}

/** `task.material {ids}`: the materials the research no longer takes (hidden or deleted since). */
export function agentTaskRefusedIds(err: AgentTaskError): string[] {
    if (err.code !== 'task.material') return [];
    const ids = err.params?.ids;
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
}

/** A task just given, on its files at once (the next `GET /material` says it too). */
export function withAgentTask(tasks: readonly MaterialAgentTask[] | undefined, id: string): MaterialAgentTask[] {
    return [...(tasks ?? []).filter(t => t.id !== id), { id, state: 'open' }];
}

/** A day short, as the language writes it ("6. 12.", "6 Dec", "6.12."): when a task's changes were undone. */
export function agentTaskDay(ts: number, lang: Language): string {
    const d = new Date(ts);
    if (lang === 'en') return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(d);
    return lang === 'cs' ? `${d.getDate()}. ${d.getMonth() + 1}.` : `${d.getDate()}.${d.getMonth() + 1}.`;
}

/** A material's tasks newest first (a higher T… is newer). */
export function agentTasksNewestFirst(tasks: readonly MaterialAgentTask[]): MaterialAgentTask[] {
    const num = (id: string) => Number(id.slice(1)) || 0;
    return [...tasks].sort((a, b) => num(b.id) - num(a.id));
}

/** What a done task wrote, said shortly ("4 people, 5 relationships"), kept for this page. */
const doneSums = new Map<string, string>();

let listCache: { researchId: string; at: number; tasks: AgentTask[] } | null = null;
let listAsking: Promise<AgentTask[] | null> | null = null;

export const agentTaskMethods = uiModule({
    /**
     * A task for the agent here (spec 173 U4, common rules): a research with its agent (never the Strom archive
     * nor a research waiting for its agent) that announces `task.instruction`, on the computer with the research
     * (not a device, spec 094/157), the tree writable (not view mode, read-only nor an exported file). The window's
     * width never decides. The bridge down: offered, greyed (`offRun`).
     */
    agentTaskGate(): AgentTaskGate {
        const mc = this.materialsContext();
        if (!mc || !mc.agent || !mc.env.onComputer) return null;
        if (!mc.env.features?.includes(TASK_INSTRUCTION_FEATURE)) return null;
        if (!researchDeviceAllows('agent-task')) return null;
        if (DataManager.isReadOnly()) return null;
        return mc.caps.bridgeUp ? 'on' : 'offRun';
    },

    /** Undoing a task's changes (spec 173 U4 §6–§7): as the task's gate, with `task.undo` besides. */
    agentTaskUndoGate(): AgentTaskGate {
        const gate = this.agentTaskGate();
        if (!gate) return null;
        return researchDeviceAllows('agent-task-undo') && this.materialsContext()?.env.features?.includes(TASK_UNDO_FEATURE) ? gate : null;
    },

    /**
     * Tasks for the agent can be read here (their tags, the queue's rows, the overview of changes): a research that
     * announces `task.instruction`, also on a device (spec 173 U4 §9), whatever the tree's mode but view mode of a file.
     */
    agentTaskReadOn(): boolean {
        const mc = this.materialsContext();
        if (!mc || !mc.env.features?.includes(TASK_INSTRUCTION_FEATURE)) return false;
        return !DataManager.isViewMode();
    },

    /**
     * The research's tasks for the agent of the last `days` days (spec 173 U4 §4), asked at most once a minute;
     * null: not known (the bridge down, an older research).
     */
    async agentTasksKnown(force = false): Promise<AgentTask[] | null> {
        const mc = this.materialsContext();
        if (!mc?.base || !this.agentTaskReadOn()) return null;
        const now = Date.now();
        if (!force && listCache && listCache.researchId === mc.researchId && now - listCache.at < AGENT_TASK_LIST_TTL_MS) return listCache.tasks;
        if (listAsking) return listAsking;
        const researchId = mc.researchId;
        listAsking = listAgentTasks(mc.base).then(r => {
            if (!r.ok) return null;
            listCache = { researchId, at: Date.now(), tasks: r.value };
            return r.value;
        }).finally(() => { listAsking = null; });
        return listAsking;
    },

    /** The tasks known without asking (the last list), or none. */
    agentTasksCached(): AgentTask[] {
        const mc = this.materialsContext();
        return listCache && mc && listCache.researchId === mc.researchId ? listCache.tasks : [];
    },

    /** A task given or changed here: the next list is asked fresh. */
    agentTasksStale(): void {
        listCache = null;
    },

    /**
     * Spec 173 U4 §2: the dialog of a task for the agent — the instruction (required), the materials attached
     * (each with its ×), what is left out, where the task comes in the queue and what it costs. Only its own
     * button (or Ctrl/⌘+Enter) gives the task; nothing starts by itself.
     */
    openAgentTaskDialog(target: AgentTaskTarget): void {
        const mc = this.materialsContext();
        if (!mc?.base || this.agentTaskGate() !== 'on') return;
        const s = strings.agentTask;
        const fromQueue = target.from === 'queue';
        const files = fromQueue ? [] : target.items.filter(agentTaskAttachable);
        if (!fromQueue && (!files.length || files.length > AGENT_TASK_MAX_MATERIALS)) return;
        const status = this.researchStatusOf(mc.researchId);
        const gone = new Set<string>();
        let sending = false;
        let confirm: { close(): void } | null = null;

        const treeId = mc.treeId;
        const followTree = () => { if (this.materialsContext()?.treeId !== treeId) dialog.close(); };
        const dialog: MaterialDialog = materialDialog({
            title: s.title, sub: ' ', modifier: 'task',
            // Esc: a written instruction asks first; while it is sent, nothing.
            escape: () => {
                if (confirm) { confirm.close(); return true; }
                if (sending) return true;
                if (area.value.trim()) { askDiscard(); return true; }
                return false;
            },
            backdrop: () => sending || !!area.value.trim(),
            onClose: () => {
                confirm?.close();
                window.removeEventListener('strom:tree-switched', followTree);
                window.removeEventListener('strom:data-changed', followTree);
            },
        });
        // Another tree opened: closed, nothing sent.
        window.addEventListener('strom:tree-switched', followTree);
        window.addEventListener('strom:data-changed', followTree);
        dialog.box.classList.add('mdlg--task');
        const sub = dialog.box.querySelector<HTMLElement>('.mdlg-sub')!;

        const field = h('label', 'mdlg-sort-know mdlg-task-know');
        field.appendChild(h('span', 'mdlg-sort-know-label', s.label));
        const area = h('textarea', 'mdlg-sort-text mdlg-task-text');
        area.rows = 4;
        area.maxLength = TASK_INSTRUCTION_MAX;
        area.placeholder = s.ph;
        const hintRow = h('span', 'mdlg-task-hintrow');
        const hint = h('span', 'mdlg-check-hint', s.hint);
        hint.id = 'mdlg-task-hint';
        area.setAttribute('aria-describedby', hint.id);
        const count = h('span', 'mdlg-task-count');
        count.setAttribute('aria-live', 'polite');
        hintRow.append(hint, count);
        field.append(area, hintRow);
        dialog.body.appendChild(field);

        const filesBox = h('div', 'mdlg-task-files');
        const filesHead = h('p', 'mdlg-task-files-head');
        const strip = h('ul', 'mdlg-task-strip');
        filesBox.append(filesHead, strip);
        const queueNote = h('p', 'mdlg-note mdlg-task-fromqueue', s.fromQueue);
        dialog.body.append(filesBox, queueNote);
        for (const text of fromQueue ? [] : agentTaskLeftNotes(target.left)) dialog.body.appendChild(h('p', 'mdlg-note mdlg-task-left', text));
        dialog.body.appendChild(h('p', 'mdlg-note mdlg-task-where', agentTaskWhereText(status)));
        const sortWords = strings.materials.agentSort;
        dialog.body.appendChild(h('p', 'mdlg-note mdlg-task-cost', sortAsksCost(status) ? `${sortWords.privacy} ${sortWords.cost}` : sortWords.privacy));

        const cancel = button(strings.buttons.cancel, 'mdlg-task-cancel', () => leave());
        const go = button(s.go, 'is-primary mdlg-task-go', () => void send());
        go.innerHTML = researchBridgeActionLabel(s.go, 'agent-task');
        dialog.foot.append(cancel, go);
        dialog.box.addEventListener('keydown', e => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                if (!go.disabled) go.click();
            }
        });

        const drawFiles = () => {
            sub.textContent = files.length ? s.attached(files.length) : s.general;
            filesBox.hidden = !files.length;
            // Materials come from the Materials window's selection; the dialog never picks them (N2).
            queueNote.hidden = !!files.length;
            filesHead.textContent = s.files(files.length);
            strip.classList.toggle('is-scroll', files.length >= STRIP_SCROLL_FROM);
            strip.replaceChildren(...files.map(item => {
                const li = h('li', `mdlg-task-file${gone.has(item.file!.id) ? ' is-gone' : ''}`);
                li.title = item.title;
                li.dataset.id = item.file!.id;
                li.appendChild(previewEl(mc, item, 'mdlg-sort-preview'));
                li.appendChild(h('span', 'mdlg-task-name', item.title));
                const x = h('button', 'mdlg-task-x', '×');
                x.type = 'button';
                x.setAttribute('aria-label', s.remove(item.title));
                x.addEventListener('click', () => {
                    if (sending) return;
                    const at = files.indexOf(item);
                    if (at < 0) return;
                    files.splice(at, 1);
                    drawFiles();
                    // The next ×, else the instruction.
                    const xs = strip.querySelectorAll<HTMLElement>('.mdlg-task-x');
                    (xs[Math.min(at, xs.length - 1)] ?? area).focus();
                });
                li.appendChild(x);
                return li;
            }));
        };
        const drawText = () => {
            const n = area.value.length;
            const text = agentTaskCountText(n);
            count.textContent = text ?? '';
            count.hidden = !text;
            count.classList.toggle('is-full', n >= TASK_INSTRUCTION_MAX);
            go.disabled = sending || !area.value.trim();
        };
        area.addEventListener('input', drawText);
        drawFiles();
        drawText();
        autoGrow(area);
        area.focus();

        const leave = () => {
            if (sending) return;
            if (area.value.trim()) askDiscard();
            else dialog.close();
        };

        // "Discard the instruction?" over the dialog (Keep writing · Discard); the dialog stays under it.
        const askDiscard = () => {
            if (confirm) return;
            const overlay = h('div', 'mdlg-overlay mdlg-task-discard');
            overlay.dataset.overViewer = '';
            const box = h('div', 'mdlg mdlg--confirm');
            box.setAttribute('role', 'alertdialog');
            box.setAttribute('aria-modal', 'true');
            const title = h('h2', 'mdlg-title', s.discardQ);
            title.id = `mdlg-task-discard-${Date.now()}`;
            box.setAttribute('aria-labelledby', title.id);
            const head = h('div', 'mdlg-head');
            head.appendChild(title);
            const body = h('div', 'mdlg-body');
            body.appendChild(h('p', 'mdlg-text', s.discardT));
            const foot = h('div', 'mdlg-foot');
            const keep = button(s.keep, 'mdlg-task-keep', () => { confirm?.close(); area.focus(); });
            const drop = button(s.discard, 'is-danger mdlg-task-drop', () => { confirm?.close(); dialog.close(); });
            foot.append(keep, drop);
            box.append(head, body, foot);
            overlay.appendChild(box);
            overlay.addEventListener('mousedown', e => { if (e.target === overlay) { confirm?.close(); area.focus(); } });
            box.addEventListener('keydown', e => {
                if (e.key !== 'Tab') return;
                e.preventDefault();
                (document.activeElement === keep ? drop : keep).focus();
            });
            document.body.appendChild(overlay);
            confirm = { close: () => { overlay.remove(); confirm = null; } };
            keep.focus();
        };

        const send = async () => {
            if (sending) return;
            const instruction = area.value.trim();
            if (!instruction) return;
            const now = this.materialsContext();
            if (!now?.base || this.agentTaskGate() !== 'on') {
                dialog.error(s.offRun);
                return;
            }
            sending = true;
            area.readOnly = true;
            cancel.disabled = true;
            dialog.error(null);
            dialog.busy(true, strings.busy.sending);
            // The task is a commit of the research's (`+T… task`): its head this write's own, the tree in step with it
            // (no "The research has a newer version" for the tree that did not change; 3.37.0-beta.5 note).
            const before = await this.researchHeadBeforeWrite(now.researchId, { ask: true, base: now.base });
            const res = await createAgentTask(now.base, { instruction: area.value, materials: files.map(i => i.file!.id) });
            if (res.ok) this.researchTakeOwnWriteHead(now.researchId, before, res.value.head, res.value.parent);
            dialog.busy(false);
            sending = false;
            area.readOnly = false;
            cancel.disabled = false;
            if (!res.ok) {
                drawText();
                if (res.error.code === 'device.computer-only') window.dispatchEvent(new CustomEvent(DEVICE_COMPUTER_ONLY_EVENT, { detail: { action: 'agent-task' } }));
                dialog.error(agentTaskRefusalText(res.error));
                // Materials the research no longer takes: greyed in the strip, the focus on the first one's ×.
                const refused = agentTaskRefusedIds(res.error);
                if (refused.length) {
                    for (const id of refused) gone.add(id);
                    drawFiles();
                    strip.querySelector<HTMLElement>('.mdlg-task-file.is-gone .mdlg-task-x')?.focus();
                }
                return;
            }
            const task = res.value.task;
            dialog.close();
            this.agentTaskGiven(task.id, files, target.from);
            const toast = s.inQueue;
            const inQueue = () => this.showQueueTask(task.id);
            if (res.value.working) {
                // Behind instructions given earlier (its place past the first): not "right after the running task".
                showToast((res.value.pos ?? 1) > 1 ? s.toastAfter : s.toastBusy, TOAST_MS, { action: { label: toast, run: inQueue } });
            } else if (this.queueWorkMenuOffered()) {
                // Nothing starts by itself: Work on the queue… (AI + terminal) is offered beside "In the queue ›".
                showToast(s.toastIdle, TOAST_MS, {
                    action: { label: strings.live.queueWork, run: () => this.researchActionWork(), ...researchMarkFlags(researchLinkMark('work')) },
                    more: { label: toast, run: inQueue },
                });
            } else {
                showToast(s.toastIdle, TOAST_MS, { action: { label: toast, run: inQueue } });
            }
        };
    },

    /**
     * The material detail's "Tasks for the agent" (spec 173 U4 §5): a row per task of the file (newest first) with
     * its state and time, its instruction cut to two lines (Whole instruction), Drop from the queue while it waits,
     * Show changes when done, the day its changes were undone. The tasks' words come from the list asked once a
     * minute (one the list does not have is asked alone). Also read on a device (no writes there). Null: no tasks.
     */
    agentTaskMaterialList(item: MaterialItem): HTMLElement | null {
        const own = item.file?.tasks;
        if (!own?.length || item.tree || !this.agentTaskReadOn()) return null;
        const s = strings.agentTask;
        const ul = h('ul', 'mv-tasks');
        const known = new Map<string, AgentTask>();
        const open = new Set<string>();
        const fill = () => {
            const lang = getCurrentLanguage();
            ul.replaceChildren(...agentTasksNewestFirst(item.file?.tasks ?? own).map(mt => {
                const task = known.get(mt.id);
                const li = h('li');
                li.dataset.task = mt.id;
                const undone = mt.undone || !!task?.undone;
                const stateWord = s.st[task?.state ?? mt.state] ?? s.st.open;
                const at = task ? Date.parse(task.at) : NaN;
                const parts = [stateWord, Number.isFinite(at) ? formatRelativeDateTime(at, lang) : '', (task?.state ?? mt.state) === 'done' ? doneSums.get(mt.id) ?? '' : ''];
                li.appendChild(h('span', 'mv-task-state', parts.filter(Boolean).join(' · ')));
                if (task) {
                    const text = h('span', `mv-task-text${open.has(mt.id) ? '' : ' is-cut'}`, task.instruction.text);
                    li.appendChild(text);
                }
                // Set aside until its images are tried again by itself: when, as the queue says it.
                const session = researchSession() ?? researchStatusSession();
                const queued = (task?.state ?? mt.state) === 'parked'
                    ? liveQueueItem(session, mt.id) ?? researchTableLive().queue.find(q => q.id === mt.id) : undefined;
                const later = queued?.later;
                if (later) li.appendChild(h('span', 'mv-task-later mdlg-note', laterText(later)));
                const acts = h('span', 'mv-task-acts');
                const byHand = later && session ? this.laterImagesButton(session, mt.id) : null;
                if (byHand) acts.appendChild(byHand);
                if (task) {
                    const whole = h('button', 'link-button mv-task-whole', open.has(mt.id) ? s.less : s.whole);
                    whole.type = 'button';
                    whole.setAttribute('aria-expanded', String(open.has(mt.id)));
                    whole.addEventListener('click', () => {
                        if (open.has(mt.id)) open.delete(mt.id); else open.add(mt.id);
                        fill();
                        ul.querySelector<HTMLElement>(`li[data-task="${mt.id}"] .mv-task-whole`)?.focus();
                    });
                    acts.appendChild(whole);
                }
                const state = task?.state ?? mt.state;
                // Drop from the queue (the queue's own write through the bridge, no mark): a waiting or set-aside task.
                const gate = this.agentTaskGate();
                if ((state === 'open' || state === 'parked') && gate && taskStateOffered(researchSession())) {
                    const drop = h('button', 'link-button mv-task-drop', s.dropQ);
                    drop.type = 'button';
                    if (gate === 'offRun') {
                        drop.setAttribute('aria-disabled', 'true');
                        drop.title = s.offRun;
                    }
                    drop.addEventListener('click', () => {
                        if (drop.getAttribute('aria-disabled') === 'true') return;
                        drop.setAttribute('aria-disabled', 'true');
                        void this.changeTaskState(mt.id, 'drop').then(ok => {
                            drop.removeAttribute('aria-disabled');
                            if (!ok) return;
                            this.agentTasksStale();
                            if (item.file?.tasks) item.file.tasks = item.file.tasks.map(x => x.id === mt.id ? { ...x, state: 'dropped' as const } : x);
                            const t = known.get(mt.id);
                            if (t) known.set(mt.id, { ...t, state: 'dropped' });
                            if (ul.isConnected) fill();
                            this.mwTasksChanged();
                        });
                    });
                    acts.appendChild(drop);
                }
                if (state === 'done') {
                    const show = h('button', 'link-button mv-task-changes', s.showChanges);
                    show.type = 'button';
                    show.addEventListener('click', () => this.openAgentTaskChanges(mt.id));
                    acts.appendChild(show);
                }
                if (acts.childElementCount) li.appendChild(acts);
                if (undone) {
                    const day = task?.undone ? Date.parse(task.undone.at) : NaN;
                    li.appendChild(h('span', 'mv-task-undone mdlg-note', Number.isFinite(day) ? s.undoneAt(agentTaskDay(day, getCurrentLanguage())) : s.st.undone));
                }
                return li;
            }));
        };
        for (const t of this.agentTasksCached()) known.set(t.id, t);
        fill();
        const base = this.materialsContext()?.base;
        void (async () => {
            const list = await this.agentTasksKnown();
            for (const t of list ?? []) known.set(t.id, t);
            // A task the list does not have (older than its days): asked alone.
            for (const mt of own) {
                if (known.has(mt.id) || !base) continue;
                const r = await agentTask(base, mt.id);
                if (r.ok) known.set(mt.id, r.value);
            }
            // A done task's short sum of what it wrote.
            for (const mt of own) {
                const t = known.get(mt.id);
                if ((t?.state ?? mt.state) !== 'done' || doneSums.has(mt.id) || !base) continue;
                const r = await agentTaskChanges(base, mt.id);
                if (r.ok) doneSums.set(mt.id, s.sum(agentTaskAddedPersons(r.value).length, r.value.groups.families.length, r.value.groups.facts.length));
            }
            if (ul.isConnected) fill();
        })();
        return ul;
    },

    /** A task set aside is back in the queue (its images saved by hand): its materials and the open detail say so at once. */
    agentTaskWoken(id: string): void {
        this.agentTasksStale();
        const mc = this.materialsContext();
        for (const f of (mc && cachedMaterialList(mc.treeId)?.files) ?? []) {
            if (f.tasks?.some(t => t.id === id && t.state === 'parked')) f.tasks = f.tasks.map(t => t.id === id ? { ...t, state: 'open' as const } : t);
        }
        if (viewerListOpen()) redrawViewerList();
        this.mwTasksChanged();
    },

    /**
     * A task given (spec 173 U4 §3): the selection cleared (from the Materials window), the list asked fresh, its
     * files tagged at once (the next `GET /material` says it as well).
     */
    agentTaskGiven(id: string, items: readonly MaterialItem[], from: AgentTaskFrom): void {
        this.agentTasksStale();
        const mc = this.materialsContext();
        if (mc && items.length) {
            const ids = new Set(items.map(i => i.file?.id).filter((x): x is string => !!x));
            const list = cachedMaterialList(mc.treeId);
            for (const f of list?.files ?? []) if (ids.has(f.id)) f.tasks = withAgentTask(f.tasks, id);
            for (const i of items) if (i.file && !list?.files.includes(i.file)) i.file.tasks = withAgentTask(i.file.tasks, id);
        }
        if (from === 'materials') this.clearMaterialsSelection();
        // The material's detail open: its "Tasks for the agent" at once.
        if (from === 'detail' && viewerListOpen()) redrawViewerList();
        this.mwTasksChanged();
        this.refreshMaterialsWindow();
    },
});

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
}
