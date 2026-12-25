/**
 * Lists from the agent (spec 190 U4, §1–§4, §9): the brief that asks the research's agent for a list of people.
 *
 * - The gate (§1): a research with its agent that announces `lists.agent`, on the computer with the research (not a
 *   device, not a satellite window), the tree's lists writable. The bridge down: offered, greyed (`offRun`).
 * - New list's last tile "Brief for the agent" (src/ui/person-list-new-ui.ts draws the dialog, this module the
 *   tile's body, its checks and its sending): the name taken from the brief, the brief with its examples, the
 *   highlight (§3, the list's own grid), where the task comes in the queue; Create list goes to the research.
 * - A fixed list's ⋯ "Give to the agent…" / "Edit the brief…" opens the small dialog of its brief (give, edit; on a
 *   device the brief is only saved, §10).
 * - After the task is given (§4): a toast, the list waiting in the overview of Lists of people until it comes with
 *   the tree (its row and detail: src/ui/person-lists-ui.ts asks here), its arrival and the end of an addition
 *   said in a toast; the research's refusals in the dialog.
 * - The queue (§9): a list's task in words ("List “…”: brief") with "Open the list ›".
 *
 * Only giving the task carries the AI badge (`researchBridgeActionLabel(…, 'list-task')`); opening a dialog has no mark.
 */

import { DataManager } from '../data.js';
import { strings, getCurrentLanguage } from '../strings.js';
import type { PersonList, PersonListAlert, PersonListAlertPreset, TreeId } from '../types.js';
import {
    ALERT_NOTE_MAX, cleanEmoji, cleanShortText, FLAG_LETTER, graphemeCount, LIST_REQUEST_MAX, listIsAuto, suggestListName,
} from '../person-lists-data.js';
import { deriveListName, listDisplayName, topBirthPlace } from '../person-lists.js';
import { alertSymbolHtml, flagText, PRESET_EMOJI, presetName } from '../person-list-alerts.js';
import {
    DEVICE_COMPUTER_ONLY_EVENT, LISTS_AGENT_FEATURE, researchDeviceAllows, type LiveQueueItem, type LiveStatus,
} from '../research-link.js';
import { createListTask, type ListTaskError, type ListTaskGiven, type ListTaskRequest } from '../list-task-bridge.js';
import {
    forgetListTask, LIST_TASK_GRACE_MS, pendingListTasks, rememberListTask, updateListTaskStates, type ListTaskState, type PendingListTask,
} from '../list-task-store.js';
import { getWindowRole } from '../windows/window-role.js';
import { agentTaskWhereText, type AgentTaskGate } from './agent-task-ui.js';
import { alertGridHtml, alertWhereText, symbolMenuHtml, type SymbolMenuState } from './person-list-alert-detail.js';
import type { ListMenuRow } from './person-list-hooks.js';
import { listKindIcon, LIST_KIND_COLOR } from './list-kind-icon.js';
import { researchBridgeActionLabel } from './research-open-mark.js';
import { busySpinHtml, setBusy } from './busy.js';
import { autoGrow } from './autogrow.js';
import { onBridgeStatus } from './research-sync-ui.js';
import { showToast } from './toast.js';
import { uiModule } from './module.js';

/** The selection of a list that is still being made (the overview's row): its id after this prefix. */
export const PENDING_PREFIX = 'pending:';
/** From this many characters the brief's field shows its count (as a task for the agent, spec 173). */
export const LIST_REQUEST_COUNT_FROM = 1600;
/** The queue row's brief, cut to this many characters (§9). */
export const QUEUE_ROW_REQUEST_MAX = 80;
const TOAST_MS = 8000;
const DIALOG_ID = 'person-list-agent';
/** The highlight a new list from the agent gets once its switch is turned on (§3). */
const ALERT_START: PersonListAlert = { on: true, symbol: null, where: { card: true, table: false }, gift: false };

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------------------------------------------------------------------------------------------------------------
// Pure parts (tested in src/__tests__/person-list-agent-ui.test.ts)
// ---------------------------------------------------------------------------------------------------------------

/** What the gate reads (§1). */
export interface ListAgentEnv {
    /** The research has its agent (not the Strom archive, not a research waiting for its agent). */
    agent: boolean;
    /** This computer runs the research (not a device). */
    onComputer: boolean;
    /** The research's features (live or remembered); null: not known. */
    features: readonly string[] | null;
    /** The device rules allow `list-task` here (spec 094/157). */
    deviceAllows: boolean;
    /** The tree's lists cannot be changed (view mode, read-only, an exported file). */
    readOnly: boolean;
    /** A satellite window (it asks no bridge). */
    satellite: boolean;
    /** The research's bridge answers now. */
    bridgeUp: boolean;
}

/** A list from the agent here: null = not offered; `offRun` = offered, greyed (the research is not running); `on`. */
export function listAgentGateOf(env: ListAgentEnv | null): AgentTaskGate {
    if (!env || !env.agent || !env.onComputer || env.satellite) return null;
    if (!env.features?.includes(LISTS_AGENT_FEATURE)) return null;
    if (!env.deviceAllows || env.readOnly) return null;
    return env.bridgeUp ? 'on' : 'offRun';
}

export type ListAgentMode = 'give' | 'edit';

/** What a list's ⋯ offers (§1): a fixed list without a brief "Give…", with one "Edit the brief…"; none for others. */
export function listAgentMenuMode(list: PersonList): ListAgentMode | null {
    if (list.builtin || listIsAuto(list)) return null;
    return list.request?.text ? 'edit' : 'give';
}

/** The ⋯ row of a list (null: none); offRun greyed with its reason. */
export function listAgentMenuRow(list: PersonList, gate: AgentTaskGate, run: (mode: ListAgentMode) => void): ListMenuRow | null {
    const mode = gate ? listAgentMenuMode(list) : null;
    if (!mode) return null;
    const a = strings.lists.agent;
    return {
        id: 'agent', label: mode === 'edit' ? a.menuEdit : a.menuGive,
        ...(gate === 'offRun' ? { disabled: true, why: a.offRun } : {}),
        run: () => run(mode),
    };
}

/** The brief as the research gets it, counted (NFC, line ends as \n, the ends trimmed). */
export function briefLength(text: string): number {
    return text.normalize('NFC').replace(/\r\n?/g, '\n').trim().length;
}

/** The brief's count (from 1 600 characters), else null. */
export function briefCountText(n: number): string | null {
    return n >= LIST_REQUEST_COUNT_FROM ? strings.agentTask.count(n, LIST_REQUEST_MAX) : null;
}

/** A refusal that greys the primary button until the dialog closes (§4). */
export type ListAgentBlock = 'large' | 'agent' | null;

/**
 * Why the primary button cannot give the task now (the footer and the button's title), else null — in this order:
 * the research not running, a refusal that holds, no brief, a brief over 2 000 characters, a taken name.
 */
export function listAgentWhy(o: { gate: AgentTaskGate; request: string; nameTaken?: boolean; block?: ListAgentBlock; needsBrief?: boolean }): string | null {
    const a = strings.lists.agent;
    if (o.gate !== 'on') return a.whyOff;
    if (o.block === 'large') return a.whyLarge;
    if (o.block === 'agent') return a.whyAgent;
    const n = briefLength(o.request);
    if (!n && o.needsBrief !== false) return a.whyEmpty;
    if (n > LIST_REQUEST_MAX) return a.whyOver;
    if (o.nameTaken) return a.whyTaken;
    return null;
}

/** A refusal said in the dialog (§4): its sentence and what else it changes there. */
export interface ListAgentErrorView {
    /** The sentence above the footer ('' = none: the name's own line says it, or nothing is said). */
    text: string;
    /** `list.exists`: the name framed as taken. */
    nameTaken?: true;
    /** `research.busy`: the next try in this many seconds. */
    busy?: number;
    block?: ListAgentBlock;
    /** `list.request`: the brief's count shown as over. */
    over?: true;
    /** `lists.task`: only the computer with the research gives the task. */
    computerOnly?: true;
}

/** How the dialog says a refusal (§4). `list.unknown` says nothing (the bridge sends the tree and asks once more). */
export function listAgentErrorView(err: ListTaskError): ListAgentErrorView {
    const a = strings.lists.agent;
    switch (err.kind) {
        case 'list.exists': return { text: '', nameTaken: true };
        case 'research.busy': return { text: a.errBusy(err.retryAfter ?? 30), busy: err.retryAfter ?? 30 };
        case 'list.large': return { text: a.errLarge, block: 'large' };
        case 'list.agent': return { text: a.errAgent, block: 'agent' };
        case 'list.request': return { text: a.whyOver, over: true };
        case 'list.auto': return { text: a.errAuto };
        case 'list.kind': return { text: a.errKind };
        case 'lists.task': return { text: a.computerOnly, computerOnly: true };
        case 'list.unknown': return { text: '' };
        case 'net': return { text: a.offRun };
        default: return { text: err.text || strings.agentTask.offRun };
    }
}

/**
 * A ready-made brief put into the field (§2): an empty field takes it, a written one gets it on a new line. `{place}`
 * becomes the place given (selected, to be typed over); else the caret goes to the end.
 */
export function insertListTemplate(text: string, tpl: string, place: string): { text: string; sel: [number, number] } {
    const before = text.replace(/\s+$/, '');
    const start = before ? `${before}\n` : '';
    const at = tpl.indexOf('{place}');
    const filled = at >= 0 ? tpl.replace('{place}', place) : tpl;
    const out = start + filled;
    if (at < 0) return { text: out, sel: [out.length, out.length] };
    const from = start.length + at;
    return { text: out, sel: [from, from + place.length] };
}

/**
 * The lists asked of the agent the overview shows (§4): new ones (not additions), not in the tree yet, still
 * queued or at work; newest first.
 */
export function pendingListsShown(pending: readonly PendingListTask[], inTree: (id: string) => boolean): PendingListTask[] {
    return pending
        .filter(p => !p.fill && !inTree(p.list) && (p.state === 'queued' || p.state === 'running'))
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** A waiting list's state in words. */
export function pendingStateText(state: ListTaskState): string {
    return state === 'running' ? strings.lists.agent.stRunning : strings.lists.agent.stQueued;
}

/** A waiting list's row in the overview (§4): fixed icon, name, state; no count, no ⋯. */
export function pendingRowHtml(p: PendingListTask, o: { selected: boolean; focusable: boolean }): string {
    const state = pendingStateText(p.state);
    const id = PENDING_PREFIX + p.list;
    const spin = p.state === 'running' ? busySpinHtml(12) : '';
    return `<div class="sel-opt pl-row is-pending" data-sel-form="row" role="option" data-list="${esc(id)}" data-key="row-${esc(id)}" data-kind="fixed"`
        + ` aria-selected="${o.selected}" aria-label="${esc(`${p.name}, ${state}`)}" tabindex="${o.focusable ? 0 : -1}">`
        + `<span class="pl-row-icon">${listKindIcon('fixed', 16)}</span>`
        + `<span class="pl-row-mid"><span class="pl-row-name" title="${esc(p.name)}">${esc(p.name)}</span>`
        + `<span class="pl-row-meta">${spin}${esc(state)}</span></span></div>`;
}

/** When a brief was given, as the detail says it ("17. 12. 2026 14:37"). */
export function briefDate(iso: string, lang: string = getCurrentLanguage()): string {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    return new Date(t).toLocaleString(lang, { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** A waiting list's detail (§4): its name and kind, the brief with when it was given and its state, what happens next. */
export function pendingListDetailHtml(p: PendingListTask): string {
    const t = strings.lists;
    const a = t.agent;
    const spin = p.state === 'running' ? busySpinHtml(12) : '';
    return `<div class="pl-name-row"><h3 class="pl-name" title="${esc(p.name)}">${esc(p.name)}</h3>`
        + `<span class="pl-badge" style="color:${LIST_KIND_COLOR.fixed}">${listKindIcon('fixed', 13)}<span>${esc(t.badge.fixed)}</span></span></div>`
        + `<div class="pl-rule pa-req"><div class="pl-rule-t"><span class="pl-rule-k">${esc(a.reqKey)}</span> <span class="pl-rule-v">${esc(p.request)}</span></div>`
        + `<div class="pa-req-meta">${esc(a.reqMeta(briefDate(p.at)))}</div>`
        + `<div class="pl-rule-acts"><span class="pa-state">${spin}${esc(pendingStateText(p.state))}</span>`
        + `<button type="button" class="pl-link" data-act="pa-in-queue" data-key="pa-in-queue" data-task="${esc(p.task)}">${esc(strings.agentTask.inQueue)}</button></div></div>`
        + `<p class="pa-pend-text">${esc(a.pendLead)}</p>`;
}

/** A brief on one line, cut to `max` characters (whole characters, "…" at the cut). */
export function cutBrief(text: string, max = QUEUE_ROW_REQUEST_MAX): string {
    const one = text.replace(/\s+/g, ' ').trim();
    const chars = [...one];
    return chars.length <= max ? one : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/** A list's task in the queue in words (§9): "List “name”: brief…". */
export function listQueueRowText(name: string, request: string): string {
    return strings.lists.agent.queueRow(name, cutBrief(request));
}

/**
 * The states of the lists' tasks the research's status says (§4): a queued task of the kind `list` waits, one at
 * work runs (matched by its id or text, as the instructions' are); a task id at work is passed on as running too.
 */
export function listTaskRowsOf(status: Pick<LiveStatus, 'queue' | 'working'> | null | undefined): { id: string; taskKind: 'list'; state: ListTaskState }[] {
    if (!status) return [];
    const atWork = new Set((status.working ?? []).map(w => w.task));
    const rows: { id: string; taskKind: 'list'; state: ListTaskState }[] = [];
    for (const q of status.queue ?? []) {
        if (q.taskKind !== 'list') continue;
        rows.push({ id: q.id, taskKind: 'list', state: atWork.has(q.id) || atWork.has(q.text) ? 'running' : 'queued' });
    }
    for (const w of status.working ?? []) {
        if (/^T\d{1,9}$/.test(w.task) && !rows.some(r => r.id === w.task)) rows.push({ id: w.task, taskKind: 'list', state: 'running' });
    }
    return rows;
}

/**
 * The "Add from the brief" tasks that ended (§5): the research's queue (`rows`) no longer lists them, and either it
 * listed them before (`seen`) or they were given more than a grace period ago (a quick task the status never showed).
 */
export function endedFillTasks(
    pending: readonly PendingListTask[], rows: readonly { id: string }[], seen: ReadonlySet<string>, now: number = Date.now(),
): PendingListTask[] {
    const live = new Set(rows.map(r => r.id));
    return pending.filter(p => p.fill && (p.state === 'queued' || p.state === 'running') && !live.has(p.task)
        && (seen.has(p.task) || now - Date.parse(p.at) > LIST_TASK_GRACE_MS));
}

/**
 * The people the agent added to a list by one task (§5): its proposals with that task, or (a research that does not
 * name the task) given since the task. A person added here by hand is never a proposal, so this is the research's work.
 */
export function agentAddedBy(list: PersonList, p: Pick<PendingListTask, 'task' | 'at'>): number {
    const since = Date.parse(p.at);
    return (list.proposed ?? []).filter(x => x.task ? x.task === p.task : Date.parse(x.at) >= since).length;
}

/**
 * What an ended "Add from the brief" says (§5): "the agent added n" once its proposals are in the tree; "found no
 * more" only when the tree has the research's latest version (`caughtUp`) and none came; else null (wait for the sync).
 * A task not ended yet says nothing, whatever changed in the list meanwhile.
 */
export function fillTaskOutcome(list: PersonList, p: PendingListTask, caughtUp: boolean): { added: number } | null {
    if (p.state !== 'done') return null;
    const added = agentAddedBy(list, p);
    return added > 0 || caughtUp ? { added } : null;
}

/** What a list's task in the queue is about: the list (in the tree, or still waiting) and its brief; null: none known. */
export function listTaskOf(taskId: string, lists: readonly PersonList[], pending: readonly PendingListTask[]): { listId: string; name: string; request: string } | null {
    const list = lists.find(l => l.request?.task === taskId);
    if (list) return { listId: list.id, name: listDisplayName(list), request: list.request?.text ?? '' };
    const p = pending.find(e => e.task === taskId);
    return p ? { listId: p.list, name: p.name, request: p.request } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// The dialogs' state
// ---------------------------------------------------------------------------------------------------------------

/** A brief being written (the New list's tile, or the dialog of a list's brief). */
interface BriefDraft {
    request: string;
    err: ListAgentErrorView | null;
    sending: boolean;
    /** `research.busy`: the countdown to the next try. */
    retry: { timer: ReturnType<typeof setInterval>; left: number } | null;
    block: ListAgentBlock;
    /** A name the research said it has (`list.exists`), framed as taken. */
    takenName: string | null;
    /** The highlight (§3, a new list only). */
    alert: PersonListAlert;
    sym: SymbolMenuState | null;
}

function newDraft(request = ''): BriefDraft {
    return {
        request, err: null, sending: false, retry: null, block: null, takenName: null,
        // The switch starts off; turned on, the highlight starts as ALERT_START (§3).
        alert: { ...ALERT_START, on: false, where: { ...ALERT_START.where } }, sym: null,
    };
}

/** The New list's tile "Brief for the agent" (kept while the dialog is open, also when another tile is chosen). */
let nl: BriefDraft | null = null;
/** The dialog of a list's brief. */
let ex: { listId: string; mode: ListAgentMode; draft: BriefDraft; opener: HTMLElement | null; saveOnly: boolean } | null = null;
/** Tasks of additions waiting for their end (task → list), so the toast comes once. */
let started = false;
/** The pending entries seen in the tree last time (no toast twice). */
const arrived = new Set<string>();
/** The "Add from the brief" tasks the research's queue has listed in this page (one that goes from it has ended). */
const fillSeen = new Set<string>();

function stopRetry(d: BriefDraft): void {
    if (d.retry) clearInterval(d.retry.timer);
    d.retry = null;
}

/** The brief's field: label, the field, the hint with the count; the examples while it is empty (or always on New list). */
function briefFieldHtml(d: BriefDraft, o: { hint: string; templates: boolean; label: boolean }): string {
    const a = strings.lists.agent;
    const n = briefLength(d.request);
    const over = n > LIST_REQUEST_MAX || !!d.err?.over;
    const count = briefCountText(n);
    const label = o.label ? `<label class="pln-label" for="pa-req">${esc(a.reqLabel)}</label>` : '';
    let html = `<div class="pln-field">${label}<textarea class="ua-ta pa-ta" id="pa-req" data-key="pa-req" rows="4" placeholder="${esc(a.reqPh)}"`
        + ` aria-describedby="pa-req-hint pa-req-n"${o.label ? '' : ` aria-label="${esc(a.reqLabel)}"`}${d.sending ? ' readonly' : ''}>${esc(d.request)}</textarea>`
        + `<div class="pa-ta-row"><p class="pln-sentence" id="pa-req-hint">${esc(o.hint)}</p>`
        + `<span class="ua-count${over ? ' is-over' : ''}" id="pa-req-n" aria-live="polite"${count || over ? '' : ' hidden'}>${esc(count ?? strings.agentTask.count(n, LIST_REQUEST_MAX))}</span></div></div>`;
    if (o.templates) {
        html += `<div class="pa-tpls" role="group" aria-labelledby="pa-tpl-k"><span class="pln-legend" id="pa-tpl-k">${esc(a.tplLabel)}</span>`
            + a.tpl.map((t, i) => `<button type="button" class="pln-tbtn" data-act="pa-tpl" data-tpl="${i}" data-key="pa-tpl-${i}"${d.sending ? ' disabled' : ''}>${esc(t.label)}</button>`).join('')
            + `</div>`;
    }
    return html;
}

/** The refusal's line above the footer (with "Don't try again" while a busy research is asked again). */
function errLineHtml(d: BriefDraft): string {
    const e = d.err;
    if (!e?.text) return '<p class="pln-err pa-err-line" id="pa-err" hidden></p>';
    const stop = d.retry ? `<button type="button" class="pl-link" data-act="pa-stop" data-key="pa-stop">${esc(strings.lists.agent.errBusyStop)}</button>` : '';
    return `<p class="pln-err pa-err-line" id="pa-err" role="alert"><span>${esc(e.text)}</span>${stop}</p>`;
}

/** The highlight's switch and grid in the New list's tile (§3). */
function alertBlockHtml(d: BriefDraft): string {
    const a = strings.lists.alert;
    const on = d.alert.on;
    const sw = `<button type="button" class="pln-switch" role="switch" aria-checked="${on}" data-act="pa-alert" data-key="pa-alert" aria-labelledby="pa-ua-title" aria-describedby="pa-ua-sum"${d.sending ? ' aria-disabled="true"' : ''}><span class="pln-switch-track" aria-hidden="true"></span></button>`;
    const head = `<div class="pln-keep">${sw}<div class="pln-keep-text"><span class="pln-keep-t" id="pa-ua-title">${esc(a.title)}</span>`
        + `<span class="pln-keep-s" id="pa-ua-sum">${esc(on ? alertWhereText(d.alert) : a.offHint)}</span></div></div>`;
    if (!on) return `<section class="ua-sec">${head}</section>`;
    const menu = d.sym ? symbolMenuHtml(d.alert, d.sym) : '';
    return `<section class="ua-sec pa-ua">${head}${alertGridHtml(d.alert, { noteDraft: null, symOpen: !!d.sym, ids: 'pa-ua' })}${menu}</section>`;
}

function pendingNames(treeId: string | null): string[] {
    if (!treeId) return [];
    return pendingListTasks(treeId).filter(p => !p.fill && !DataManager.getPersonList(p.list)).map(p => p.name);
}

/**
 * The name the New list's tile suggests (§2): the brief's first words; with no brief, a prepared symbol of the
 * highlight names it (as on spec 189); else ''.
 */
export function newListAgentDefaultName(): string {
    const name = deriveListName(nl?.request ?? '');
    if (name || !nl || nl.request.trim()) return name;
    return nl.alert.on && nl.alert.preset ? presetName(nl.alert.preset) : '';
}

export const personListAgentMethods = uiModule({
    // ---- §1 the gate ----

    /** A list from the agent here (§1): null = not offered, `offRun` = greyed, `on`. */
    listAgentGate(): AgentTaskGate {
        const mc = this.materialsContext();
        if (!mc) return null;
        return listAgentGateOf({
            agent: mc.agent, onComputer: mc.env.onComputer, features: mc.env.features ?? null,
            deviceAllows: researchDeviceAllows('list-task'), readOnly: DataManager.listsReadOnly(),
            satellite: getWindowRole() === 'satellite', bridgeUp: mc.caps.bridgeUp,
        });
    },

    /** The ⋯ rows of a list (after Export): "Give to the agent…" / "Edit the brief…". */
    listAgentMenuRows(list: PersonList): ListMenuRow[] {
        const row = listAgentMenuRow(list, this.listAgentGate(), (mode) => this.openListAgentDialog(list.id, mode));
        return row ? [row] : [];
    },

    // ---- §2 New list's tile ----

    /** The brief of the New list's tile ('' when none is written). */
    newListAgentRequest(): string {
        return nl?.request ?? '';
    },

    /** The name the tile suggests: the brief's first words. */
    newListAgentName(): string {
        return newListAgentDefaultName();
    },

    /** The name is taken also for the research: one it said it has, or a list still waiting (§4). */
    newListAgentNameTaken(name: string): boolean {
        const n = name.trim().toLocaleLowerCase();
        if (!n) return false;
        if (nl?.takenName && nl.takenName.toLocaleLowerCase() === n) return true;
        return pendingNames(DataManager.getCurrentTreeId()).some(x => x.toLocaleLowerCase() === n);
    },

    /** The next free name beside the lists and the names the research has. */
    newListAgentSuggest(name: string): string {
        const extra = [...pendingNames(DataManager.getCurrentTreeId()), ...(nl?.takenName ? [nl.takenName] : [])]
            .map((n, i) => ({ id: `\u0000${i}`, name: n, dynamic: false, updated: '' }) as PersonList);
        return suggestListName([...DataManager.getPersonLists(), ...extra], name, undefined, listDisplayName);
    },

    /** Why Create list cannot give the task now (null: it can; an empty name only greys it, as on any other tile). */
    newListAgentWhy(taken: boolean): string | null {
        const d = nl ?? newDraft();
        return listAgentWhy({ gate: this.listAgentGate(), request: d.request, nameTaken: taken, block: d.block });
    },

    /** The tile's state while the task is being given (the dialog keeps everything as it is). */
    newListAgentSending(): boolean {
        return !!nl?.sending || !!nl?.retry;
    },

    /** The tile's body (§2): Based on, the brief, the examples, the highlight, the queue's sentence, a refusal. */
    newPersonListAgentHtml(): string {
        nl ??= newDraft();
        const d = nl;
        const t = strings.lists;
        const a = t.agent;
        const gate = this.listAgentGate();
        const by = `<div class="pln-by"><span class="pln-legend pln-by-k" id="pln-based">${esc(t.new.basedOn)}:</span>`
            + `<button type="button" class="pln-ctl pln-bybtn" data-act="by" data-key="by" aria-haspopup="menu" aria-expanded="false"${d.sending ? ' disabled' : ''}>`
            + `<span class="pln-ctl-t">${esc(a.tile)}</span><span class="pln-caret" aria-hidden="true">▾</span></button>`
            + `<span class="research-ai-badge" title="${esc(strings.research.aiCostHint)}" aria-hidden="true">${esc(strings.research.aiBadge)}</span></div>`;
        const mc = this.materialsContext();
        const where = gate === 'on' && mc ? `<p class="pln-sentence pa-where">${esc(agentTaskWhereText(this.researchStatusOf(mc.researchId)))}</p>` : '';
        const off = gate === 'offRun' && !d.err ? `<p class="pln-err pa-err-line">${esc(a.offRun)}</p>` : '';
        return by + briefFieldHtml(d, { hint: a.reqHint, templates: true, label: true }) + alertBlockHtml(d) + where + off + errLineHtml(d);
    },

    /** The tile's own clicks (its examples, the highlight, the busy research's stop); true: handled. */
    newListAgentClick(act: string, el: HTMLElement, rerender: () => void): boolean {
        const d = nl;
        if (!d) return false;
        // A click beside the open symbol menu closes it (and does what it was for).
        if (d.sym && !el.closest('.ua-symmenu') && act !== 'ua-sym') {
            d.sym = null;
            const root = document.getElementById('person-list-new');
            root?.querySelector('.ua-symmenu')?.remove();
            root?.querySelector('[data-act="ua-sym"]')?.setAttribute('aria-expanded', 'false');
            if (!act) return true;
        }
        if (!act) return false;
        return this.listAgentDraftClick(d, act, el, rerender, document.getElementById('person-list-new'));
    },

    /** Typing in the tile's fields: the draft, its count and the footer, without a redraw; true: handled. */
    newListAgentInput(el: HTMLElement): boolean {
        if (!nl) return false;
        return this.listAgentDraftInput(nl, el);
    },

    /**
     * The tile's symbol menu under its button (above it when the dialog has no room below), inside the dialog; it
     * is drawn in the highlight's section, so it is placed after each drawing of the dialog.
     */
    newListAgentPlaceMenu(modal: HTMLElement): void {
        const menu = modal.querySelector<HTMLElement>('.ua-symmenu');
        const anchor = modal.querySelector<HTMLElement>('[data-act="ua-sym"]');
        const parent = menu?.offsetParent as HTMLElement | null;
        if (!menu || !anchor || !parent) return;
        const box = modal.getBoundingClientRect();
        const a = anchor.getBoundingClientRect();
        const p = parent.getBoundingClientRect();
        const w = menu.offsetWidth;
        const h = menu.offsetHeight;
        const left = Math.max(box.left + 8, Math.min(a.left, box.right - w - 8));
        let top = a.bottom + 4;
        if (top + h > box.bottom - 8) top = Math.max(box.top + 8, a.top - h - 4);
        menu.style.left = `${Math.round(left - p.left - parent.clientLeft + parent.scrollLeft)}px`;
        menu.style.top = `${Math.round(top - p.top - parent.clientTop + parent.scrollTop)}px`;
    },

    /** The highlight's checkboxes in the tile; true: handled. */
    newListAgentChange(el: HTMLElement): boolean {
        if (!nl) return false;
        return this.listAgentDraftChange(nl, el);
    },

    /** Escape in the tile: its open symbol menu closes first; true: handled. */
    newListAgentEscape(rerender: () => void): boolean {
        if (!nl?.sym) return false;
        nl.sym = null;
        rerender();
        document.querySelector<HTMLElement>('#person-list-new [data-key="ua-sym"]')?.focus({ preventScroll: true });
        return true;
    },

    /** Closing New list: 'busy' while the task is being given (nothing closes), 'ask' with a brief written, else null. */
    newListAgentCloseCheck(): 'busy' | 'ask' | null {
        if (!nl) return null;
        if (nl.sending) return 'busy';
        return briefLength(nl.request) ? 'ask' : null;
    },

    /** New list closed: the tile's draft and its timers go. */
    newListAgentReset(): void {
        if (nl) stopRetry(nl);
        nl = null;
    },

    /**
     * Create list (§2, §4): the task given to the research with the name, the brief and the highlight. The dialog
     * stays (its primary busy) until the answer; `ok` closes it with a toast, a refusal is said in it.
     */
    async sendNewListAgent(name: string, ui: { close: () => void; render: () => void; button: () => HTMLElement | null }): Promise<void> {
        const d = nl;
        if (!d || d.sending) return;
        const req: ListTaskRequest = { name: name.trim(), request: d.request, ...(d.alert.on ? { alert: { ...d.alert } } : {}) };
        await this.listAgentSend(d, req, {
            render: ui.render, button: ui.button,
            done: (given) => {
                const treeId = DataManager.getCurrentTreeId();
                if (treeId && !DataManager.getPersonList(given.list)) {
                    rememberListTask(treeId, { list: given.list, name: req.name, request: d.request.trim(), task: given.task, state: 'queued', at: new Date().toISOString() });
                }
                stopRetry(d);
                nl = null;
                ui.close();
                if (this.isPersonListsOpen()) this.showPersonLists(DataManager.getPersonList(given.list) ? { listId: given.list } : {});
                this.listAgentSelectPending(given.list);
                showToast(strings.lists.agent.toastSent(req.name), TOAST_MS, { action: { label: strings.agentTask.inQueue, run: () => this.showQueueTask(given.task) } });
            },
        });
    },

    // ---- §2 the dialog of a list's brief ----

    /**
     * Give to the agent… / Edit the brief… of a fixed list (§2): the brief (an edit starts with the list's), the
     * examples while the field is empty, where the task comes; Give the task, or Save only · Save and add. On a
     * device (the research in the home network) the brief is only saved.
     */
    openListAgentDialog(listId: string, mode: ListAgentMode): void {
        const list = DataManager.getPersonList(listId);
        if (!list || DataManager.listsReadOnly() || listAgentMenuMode(list) === null) return;
        const saveOnly = !researchDeviceAllows('list-task');
        if (!saveOnly && !this.listAgentGate()) return;
        if (saveOnly && mode !== 'edit') return;
        this.closeListAgentDialog(false);
        const active = document.activeElement;
        ex = { listId, mode, draft: newDraft(mode === 'edit' ? list.request?.text ?? '' : ''), opener: active instanceof HTMLElement ? active : null, saveOnly };
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active pln-overlay pa-overlay';
        overlay.id = DIALOG_ID;
        const wide = getCurrentLanguage() === 'de' ? ' pln-modal--de' : '';
        overlay.innerHTML = `<div class="modal modal--md pln-modal pa-dlg${wide}" role="dialog" aria-modal="true" aria-labelledby="pa-title" data-dialog-kind="form" data-skeleton="done"></div>`;
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) this.requestCloseListAgentDialog(); });
        overlay.addEventListener('click', (e) => this.onListAgentDialogClick(e));
        overlay.addEventListener('input', (e) => { if (ex) this.listAgentDraftInput(ex.draft, e.target as HTMLElement); });
        overlay.addEventListener('change', (e) => { if (ex) this.listAgentDraftChange(ex.draft, e.target as HTMLElement); });
        overlay.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && (e.target as HTMLElement).id === 'pa-req') {
                e.preventDefault();
                document.querySelector<HTMLButtonElement>(`#${DIALOG_ID} [data-act="pa-go"]`)?.click();
            }
        });
        document.body.appendChild(overlay);
        this.pushDialog(DIALOG_ID);
        this.renderListAgentDialog();
        const area = overlay.querySelector<HTMLTextAreaElement>('#pa-req');
        area?.focus({ preventScroll: true });
        if (area) area.setSelectionRange(area.value.length, area.value.length);
    },

    isListAgentDialogOpen(): boolean {
        return !!ex && !!document.getElementById(DIALOG_ID);
    },

    closeListAgentDialog(restoreFocus = true): void {
        const st = ex;
        if (st) stopRetry(st.draft);
        ex = null;
        document.getElementById(DIALOG_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== DIALOG_ID);
        if (restoreFocus && st?.opener?.isConnected) st.opener.focus({ preventScroll: true });
    },

    /** Escape: the symbol menu, then the dialog (asking first about a brief written; nothing while sending). */
    listAgentEscape(): void {
        this.requestCloseListAgentDialog();
    },

    /** Cancel, ×, Escape, a click beside: nothing while sending; a brief changed asks "Discard the brief?" first. */
    requestCloseListAgentDialog(): void {
        const st = ex;
        if (!st) return;
        if (st.draft.sending) return;
        const list = DataManager.getPersonList(st.listId);
        const was = st.mode === 'edit' ? list?.request?.text ?? '' : '';
        if (briefLength(st.draft.request) === 0 || st.draft.request.trim() === was.trim()) { this.closeListAgentDialog(); return; }
        void this.listAgentAskDiscard().then(ok => { if (ok && ex === st) this.closeListAgentDialog(); });
    },

    /** "Discard the brief?" (Keep writing · Discard). */
    listAgentAskDiscard(): Promise<boolean> {
        const a = strings.lists.agent;
        return this.showConfirm(a.discardT, a.discardQ, { confirmLabel: strings.agentTask.discard, cancel: strings.agentTask.keep, variant: 'danger' });
    },

    renderListAgentDialog(): void {
        const st = ex;
        const modal = document.querySelector<HTMLElement>(`#${DIALOG_ID} .pa-dlg`);
        const list = st ? DataManager.getPersonList(st.listId) : null;
        if (!st || !modal) return;
        if (!list) { this.closeListAgentDialog(); return; }
        const a = strings.lists.agent;
        const d = st.draft;
        const name = listDisplayName(list);
        const active = document.activeElement as HTMLElement | null;
        const focusKey = active && modal.contains(active) ? active.dataset.key ?? null : null;
        const caret = active instanceof HTMLTextAreaElement ? [active.selectionStart, active.selectionEnd] as const : null;
        const scroll = modal.querySelector<HTMLElement>('.pln-body')?.scrollTop ?? 0;
        const title = st.mode === 'edit' ? a.editTitle(name) : a.giveTitle(name);
        const gate = this.listAgentGate();
        const mc = this.materialsContext();
        let body = `<p class="pln-sentence pa-lead">${esc(st.mode === 'edit' ? a.editLead : a.giveLead)}</p>`
            + briefFieldHtml(d, { hint: a.giveHint, templates: !d.request.trim(), label: false });
        if (st.saveOnly) body += `<p class="pln-sentence">${esc(a.computerOnly)}</p>`;
        else if (gate === 'on' && mc) body += `<p class="pln-sentence pa-where">${esc(agentTaskWhereText(this.researchStatusOf(mc.researchId)))}</p>`;
        else if (gate === 'offRun' && !d.err) body += `<p class="pln-err pa-err-line">${esc(a.offRun)}</p>`;
        body += errLineHtml(d);
        const cancel = `<button type="button" class="secondary" data-dismiss data-act="cancel" data-key="cancel">${esc(strings.buttons.cancel)}</button>`;
        let buttons: string;
        if (st.saveOnly) {
            buttons = `${cancel}<button type="button" class="primary" data-act="pa-save" data-key="pa-save">${esc(strings.buttons.save)}</button>`;
        } else if (st.mode === 'edit') {
            buttons = `${cancel}<button type="button" class="secondary" data-act="pa-save" data-key="pa-save">${esc(a.saveOnly)}</button>`
                + `<button type="button" class="primary" data-act="pa-go" data-key="pa-go">${researchBridgeActionLabel(a.saveAndFill, 'list-task')}</button>`;
        } else {
            buttons = `${cancel}<button type="button" class="primary" data-act="pa-go" data-key="pa-go">${researchBridgeActionLabel(strings.agentTask.go, 'list-task')}</button>`;
        }
        modal.innerHTML = `<div class="modal-header pln-head"><h2 id="pa-title">${esc(title)}</h2>`
            + `<button type="button" class="close-btn" data-act="cancel" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
            + `<div class="modal-content pln-body">${body}</div>`
            + `<div class="buttons pln-foot"><div class="pln-total" aria-live="polite"><span class="pa-why"></span></div>${buttons}</div>`;
        modal.querySelector<HTMLElement>('.pln-body')?.scrollTo(0, scroll);
        const area = modal.querySelector<HTMLTextAreaElement>('#pa-req');
        if (area) autoGrow(area);
        this.updateListAgentFoot();
        if (focusKey) {
            const el = modal.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`);
            el?.focus({ preventScroll: true });
            if (el instanceof HTMLTextAreaElement && caret) el.setSelectionRange(caret[0], caret[1]);
        }
    },

    /** The dialog's footer: why its primary cannot give the task (also its title), the primary greyed then. */
    updateListAgentFoot(): void {
        const st = ex;
        const modal = document.querySelector<HTMLElement>(`#${DIALOG_ID} .pa-dlg`);
        if (!st || !modal) return;
        const d = st.draft;
        const why = st.saveOnly ? listAgentWhy({ gate: 'on', request: d.request, needsBrief: false })
            : listAgentWhy({ gate: this.listAgentGate(), request: d.request, block: d.block });
        const go = modal.querySelector<HTMLButtonElement>('[data-act="pa-go"]');
        if (go && !d.sending && !d.retry) {
            go.disabled = !!why;
            if (why) go.title = why; else go.removeAttribute('title');
        }
        const save = modal.querySelector<HTMLButtonElement>('[data-act="pa-save"]');
        if (save && !d.sending) {
            const n = briefLength(d.request);
            save.disabled = n > LIST_REQUEST_MAX || (st.saveOnly ? false : !n);
        }
        const whyEl = modal.querySelector<HTMLElement>('.pa-why');
        if (whyEl) whyEl.textContent = d.sending || d.retry ? '' : why ?? '';
    },

    onListAgentDialogClick(e: MouseEvent): void {
        const st = ex;
        if (!st) return;
        const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
        const act = el?.dataset.act;
        if (!act || !el) return;
        if (act === 'cancel') { this.requestCloseListAgentDialog(); return; }
        if (act === 'pa-save') { this.saveListAgentBrief(); return; }
        if (act === 'pa-go') { void this.sendListAgentDialog(); return; }
        this.listAgentDraftClick(st.draft, act, el, () => this.renderListAgentDialog(), document.getElementById(DIALOG_ID));
    },

    /** Save only (no task): the list's brief written, one undo step. */
    saveListAgentBrief(): void {
        const st = ex;
        if (!st || st.draft.sending) return;
        const text = st.draft.request;
        if (briefLength(text) > LIST_REQUEST_MAX) return;
        if (!DataManager.setPersonListRequest(st.listId, text) && briefLength(text)) return;
        this.closeListAgentDialog();
    },

    /** Give the task / Save and add: the brief written (edit) and the task given to the research. */
    async sendListAgentDialog(): Promise<void> {
        const st = ex;
        if (!st || st.draft.sending || st.saveOnly) return;
        const d = st.draft;
        const list = DataManager.getPersonList(st.listId);
        if (!list) return;
        const request = d.request.trim();
        const req: ListTaskRequest = { list: st.listId, ...(request ? { request } : {}) };
        await this.listAgentSend(d, req, {
            render: () => this.renderListAgentDialog(),
            button: () => document.querySelector<HTMLElement>(`#${DIALOG_ID} [data-act="pa-go"]`),
            done: (given) => {
                if (request && DataManager.getPersonList(st.listId)?.request?.text !== request) DataManager.setPersonListRequest(st.listId, request);
                const treeId = DataManager.getCurrentTreeId();
                if (treeId) {
                    rememberListTask(treeId, {
                        list: st.listId, name: listDisplayName(list), request: request || list.request?.text || '', task: given.task,
                        state: 'queued', at: new Date().toISOString(), fill: true,
                    });
                }
                this.closeListAgentDialog();
                const a = strings.lists.agent;
                // An existing list: the task given (its people come to this list), not "the list appears…" of a new one.
                showToast(given.again ? a.toastAgain : strings.agentTask.toastIdle, TOAST_MS, {
                    action: { label: strings.agentTask.inQueue, run: () => this.showQueueTask(given.task) },
                });
            },
        });
    },

    // ---- shared: the draft's clicks, typing and sending ----

    listAgentDraftClick(d: BriefDraft, act: string, el: HTMLElement, rerender: () => void, root: HTMLElement | null): boolean {
        const area = (): HTMLTextAreaElement | null => root?.querySelector<HTMLTextAreaElement>('#pa-req') ?? null;
        switch (act) {
            case 'pa-tpl': {
                if (d.sending) return true;
                const tpl = strings.lists.agent.tpl[Number(el.dataset.tpl)];
                if (!tpl) return true;
                const place = topBirthPlace(DataManager.getData()) ?? strings.lists.agent.placeFallback;
                const r = insertListTemplate(d.request, tpl.text, place);
                d.request = r.text;
                if (d.err?.over) d.err = null;
                rerender();
                const ta = area();
                if (ta) {
                    ta.focus({ preventScroll: true });
                    ta.setSelectionRange(r.sel[0], r.sel[1]);
                    autoGrow(ta);
                }
                return true;
            }
            case 'pa-stop':
                stopRetry(d);
                d.err = null;
                d.sending = false;
                rerender();
                return true;
            case 'pa-alert':
                if (d.sending) return true;
                d.alert = { ...d.alert, on: !d.alert.on };
                d.sym = null;
                rerender();
                root?.querySelector<HTMLElement>('[data-key="pa-alert"]')?.focus({ preventScroll: true });
                return true;
            case 'ua-sym': this.listAgentSymbolMenu(d, rerender, root); return true;
            case 'ua-preset': {
                const p = el.dataset.preset as PersonListAlertPreset;
                if (PRESET_EMOJI[p]) this.listAgentSetSymbol(d, { t: 'emoji', v: PRESET_EMOJI[p] }, p, rerender, root);
                return true;
            }
            case 'ua-sym-emoji':
            case 'ua-sym-text':
                d.sym = { mode: act === 'ua-sym-text' ? 'text' : 'emoji', draft: '', err: null, flag: null };
                rerender();
                root?.querySelector<HTMLElement>('#ua-own-in')?.focus({ preventScroll: true });
                return true;
            case 'ua-sym-none': this.listAgentSetSymbol(d, null, undefined, rerender, root); return true;
            case 'ua-sym-use': this.listAgentUseSymbolDraft(d, rerender, root); return true;
            case 'ua-sym-flag':
                if (d.sym?.flag) this.listAgentSetSymbol(d, { t: 'text', v: d.sym.flag }, undefined, rerender, root);
                return true;
            default: return false;
        }
    },

    /** The symbol's menu under its button; on a phone a sheet from below (as in the list's detail). */
    listAgentSymbolMenu(d: BriefDraft, rerender: () => void, root: HTMLElement | null): void {
        if (d.sym) { d.sym = null; rerender(); root?.querySelector<HTMLElement>('[data-key="ua-sym"]')?.focus({ preventScroll: true }); return; }
        if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 640px)').matches) {
            const a = strings.lists.alert;
            const cur = d.alert.symbol;
            const presets = (Object.keys(PRESET_EMOJI) as PersonListAlertPreset[]).map(p => ({
                id: `pa-sheet-${p}`, label: presetName(p), iconHtml: alertSymbolHtml({ t: 'emoji', v: PRESET_EMOJI[p] }),
                value: cur?.t === 'emoji' && cur.v === PRESET_EMOJI[p] ? '✓' : undefined,
                run: () => this.listAgentSetSymbol(d, { t: 'emoji', v: PRESET_EMOJI[p] }, p, rerender, root),
            }));
            const own = [
                { id: 'pa-sheet-emoji', label: a.otherEmoji, run: () => { d.sym = { mode: 'emoji' as const, draft: '', err: null, flag: null }; rerender(); } },
                { id: 'pa-sheet-text', label: a.shortText, sub: a.shortTextSub, run: () => { d.sym = { mode: 'text' as const, draft: '', err: null, flag: null }; rerender(); } },
            ];
            const none = [{ id: 'pa-sheet-none', label: a.none, sub: a.noneSub, iconHtml: alertSymbolHtml(null), value: cur ? undefined : '✓', run: () => this.listAgentSetSymbol(d, null, undefined, rerender, root) }];
            this.presentMenuSheet(a.symbol, [{ rows: presets }, { rows: own, divider: true }, { rows: none, divider: true }], { subtitle: a.prepared });
            return;
        }
        d.sym = { mode: 'main', draft: '', err: null, flag: null };
        rerender();
        const menu = root?.querySelector<HTMLElement>('.ua-symmenu');
        (menu?.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu?.querySelector<HTMLElement>('.pl-menu-item'))?.focus({ preventScroll: true });
    },

    listAgentSetSymbol(d: BriefDraft, symbol: { t: 'emoji' | 'text'; v: string } | null, preset: PersonListAlertPreset | undefined, rerender: () => void, root: HTMLElement | null): void {
        d.alert = { ...d.alert, symbol, preset };
        if (!preset) delete d.alert.preset;
        d.sym = null;
        rerender();
        root?.querySelector<HTMLElement>('[data-key="ua-sym"]')?.focus({ preventScroll: true });
    },

    /** Another emoji or a short text typed in the symbol's field (a flag offers its short text instead). */
    listAgentUseSymbolDraft(d: BriefDraft, rerender: () => void, root: HTMLElement | null): void {
        const m = d.sym;
        if (!m || m.mode === 'main') return;
        const a = strings.lists.alert;
        const raw = m.draft.trim();
        if (m.mode === 'emoji') {
            if (FLAG_LETTER.test(raw)) d.sym = { ...m, err: a.flag, flag: flagText(raw) };
            else {
                const v = cleanEmoji(raw);
                if (v) { this.listAgentSetSymbol(d, { t: 'emoji', v }, undefined, rerender, root); return; }
                d.sym = { ...m, err: a.badEmoji, flag: null };
            }
        } else {
            const v = cleanShortText(raw);
            if (v) { this.listAgentSetSymbol(d, { t: 'text', v }, undefined, rerender, root); return; }
            d.sym = { ...m, err: a.badText, flag: null };
        }
        rerender();
        root?.querySelector<HTMLElement>('#ua-own-in')?.focus({ preventScroll: true });
    },

    /** Typing: the brief (its count and the footer), the highlight's note, the symbol's field; true: handled. */
    listAgentDraftInput(d: BriefDraft, el: HTMLElement): boolean {
        const root = el.closest<HTMLElement>('.modal');
        if (el.id === 'pa-req' && el instanceof HTMLTextAreaElement) {
            d.request = el.value;
            if (d.err?.over) { d.err = null; root?.querySelector('#pa-err')?.setAttribute('hidden', ''); }
            autoGrow(el);
            const n = briefLength(el.value);
            const counter = root?.querySelector<HTMLElement>('#pa-req-n');
            if (counter) {
                const text = briefCountText(n);
                counter.hidden = !text && n <= LIST_REQUEST_MAX;
                counter.textContent = text ?? strings.agentTask.count(n, LIST_REQUEST_MAX);
                counter.classList.toggle('is-over', n > LIST_REQUEST_MAX);
            }
            if (ex?.draft === d) this.updateListAgentFoot();
            return true;
        }
        if (el.id === 'pa-ua-note' && el instanceof HTMLTextAreaElement) {
            const note = el.value;
            d.alert = { ...d.alert, note: note.trim() ? note : undefined };
            if (!note.trim()) delete d.alert.note;
            const counter = root?.querySelector<HTMLElement>('#pa-ua-note-n');
            if (counter) {
                const n = graphemeCount(note);
                counter.textContent = strings.lists.alert.count(n, ALERT_NOTE_MAX);
                counter.classList.toggle('is-over', n > ALERT_NOTE_MAX);
            }
            return true;
        }
        if (el.id === 'ua-own-in' && el instanceof HTMLInputElement && d.sym) {
            d.sym = { ...d.sym, draft: el.value };
            return true;
        }
        return false;
    },

    /** The highlight's checkboxes (where it shows, for recipients); true: handled. */
    listAgentDraftChange(d: BriefDraft, el: HTMLElement): boolean {
        if (!(el instanceof HTMLInputElement) || el.type !== 'checkbox') return false;
        if (el.dataset.act === 'ua-gift') { d.alert = { ...d.alert, gift: el.checked }; }
        else if (el.dataset.act === 'ua-where') {
            const key = el.dataset.where === 'table' ? 'table' : 'card';
            d.alert = { ...d.alert, where: { ...d.alert.where, [key]: el.checked } };
        } else return false;
        const sum = el.closest('.modal')?.querySelector<HTMLElement>('#pa-ua-sum');
        if (sum) sum.textContent = alertWhereText(d.alert);
        return true;
    },

    /**
     * Give a list's task (§4): the research's head before the write, the task, the tree in step with its own write.
     * A busy research is asked again after its Retry-After (the primary busy meanwhile, "Don't try again" stops it);
     * any other refusal is said in the dialog and the brief stays.
     */
    async listAgentSend(d: BriefDraft, req: ListTaskRequest, ui: { render: () => void; button: () => HTMLElement | null; done: (given: ListTaskGiven) => void }): Promise<void> {
        if (d.sending) return;
        const mc = this.materialsContext();
        if (!mc?.base || this.listAgentGate() !== 'on') {
            d.err = { text: strings.lists.agent.offRun };
            ui.render();
            return;
        }
        stopRetry(d);
        d.sending = true;
        d.err = null;
        ui.render();
        const btn = ui.button();
        if (btn) setBusy(btn, true, { label: strings.lists.agent.creating, kind: 'write' });
        const treeId = mc.treeId;
        const before = await this.researchHeadBeforeWrite(mc.researchId, { ask: true, base: mc.base });
        const res = await createListTask(mc.base, req, { sendTree: () => this.postResearchSend(treeId as TreeId, { auto: true }) });
        if (res.ok) this.researchTakeOwnWriteHead(mc.researchId, before, res.value.head, res.value.parent);
        const b = ui.button();
        // A refusal is said in the dialog's own line, not on the button.
        if (b) setBusy(b, false);
        d.sending = false;
        if (res.ok) { ui.done(res.value); return; }
        const view = listAgentErrorView(res.error);
        if (res.error.kind === 'lists.task') window.dispatchEvent(new CustomEvent(DEVICE_COMPUTER_ONLY_EVENT, { detail: { action: 'list-task' } }));
        if (view.nameTaken && 'name' in req) d.takenName = req.name;
        if (view.block) d.block = view.block;
        d.err = view;
        if (view.busy) {
            d.sending = true;
            d.retry = {
                left: view.busy,
                timer: setInterval(() => {
                    const r = d.retry;
                    if (!r) return;
                    r.left -= 1;
                    if (r.left > 0) {
                        if (d.err) d.err = { ...d.err, text: strings.lists.agent.errBusy(r.left) };
                        const line = document.querySelector<HTMLElement>('#pa-err > span');
                        if (line) line.textContent = strings.lists.agent.errBusy(r.left);
                        return;
                    }
                    stopRetry(d);
                    d.sending = false;
                    void this.listAgentSend(d, req, ui);
                }, 1000),
            };
        }
        ui.render();
        const again = ui.button();
        if (view.busy && again) setBusy(again, true, { label: strings.lists.agent.creating, kind: 'local' });
    },

    // ---- §4 waiting lists, their arrival ----

    /** The lists of this tree being made by the agent, as the overview shows them (newest first). */
    pendingPersonLists(): PendingListTask[] {
        const treeId = DataManager.getCurrentTreeId();
        if (!treeId) return [];
        return pendingListsShown(pendingListTasks(treeId), id => !!DataManager.getPersonList(id));
    },

    /** The waiting list a selection id stands for (`pending:<id>`), or null. */
    pendingPersonListOf(selId: string | null): PendingListTask | null {
        if (!selId?.startsWith(PENDING_PREFIX)) return null;
        const id = selId.slice(PENDING_PREFIX.length);
        return this.pendingPersonLists().find(p => p.list === id) ?? null;
    },

    /** Lists of people open: the waiting row of a list just asked for chosen. */
    listAgentSelectPending(listId: string): void {
        if (!this.isPersonListsOpen() || DataManager.getPersonList(listId)) return;
        this.selectPersonList(PENDING_PREFIX + listId, false);
    },

    /**
     * Start following the lists' tasks (once): their states from each status of the research, a list that comes
     * with the tree (its toast, the waiting row's choice moves to it), an addition that ended (its toast).
     */
    initListTasks(): void {
        if (started || typeof window === 'undefined') return;
        started = true;
        onBridgeStatus((researchId, status) => {
            const ctx = this.researchSyncLink();
            if (!ctx || ctx.link.id !== researchId) return;
            const rows = listTaskRowsOf(status);
            let changed = updateListTaskStates(ctx.treeId, rows);
            // An addition ends when the queue no longer lists its task (§5): marked done, its toast once the tree has it.
            for (const r of rows) fillSeen.add(r.id);
            for (const p of endedFillTasks(pendingListTasks(ctx.treeId), rows, fillSeen)) {
                rememberListTask(ctx.treeId, { ...p, state: 'done' });
                changed = true;
            }
            if (changed) {
                this.listTasksArrived();
                if (this.isPersonListsOpen()) this.queuePersonListsRender();
            }
            // The research stopped or came back: the open brief's primary follows (greyed with "not running", or free).
            if (nl && this.isNewPersonListOpen()) this.updateNewPersonListName();
            if (ex) this.updateListAgentFoot();
        });
        let timer: ReturnType<typeof setTimeout> | null = null;
        const check = (): void => {
            if (timer) return;
            timer = setTimeout(() => { timer = null; this.listTasksArrived(); }, 0);
        };
        window.addEventListener('strom:data-changed', check);
        window.addEventListener('strom:tree-switched', () => arrived.clear());
        DataManager.onTreeSaved(check);
    },

    /** The open tree has the research's latest version (its head as the research's status says it). */
    listTasksCaughtUp(): boolean {
        const ctx = this.researchSyncLink();
        if (!ctx) return false;
        const head = this.researchStatusOf(ctx.link.id)?.head;
        return !!head && head === ctx.link.head;
    },

    /** The tree changed: a waiting list that came, an addition whose task ended (§4). */
    listTasksArrived(): void {
        const treeId = DataManager.getCurrentTreeId();
        if (!treeId) return;
        const a = strings.lists.agent;
        for (const p of pendingListTasks(treeId)) {
            const list = DataManager.getPersonList(p.list);
            if (!list) continue;
            const key = `${treeId}/${p.list}/${p.task}`;
            if (p.fill) {
                // An addition says what it brought only once the queue says its task ended and the research's work is
                // in the tree (never on an edit made here meanwhile, nor on the brief saved with it).
                if (p.state === 'dropped') { forgetListTask(treeId, p.list); continue; }
                const out = fillTaskOutcome(list, p, this.listTasksCaughtUp());
                if (!out) continue;
                forgetListTask(treeId, p.list);
                if (arrived.has(key)) continue;
                arrived.add(key);
                const open = { label: a.open, run: () => this.showPersonLists({ listId: list.id }) };
                showToast(out.added ? a.toastAdded(listDisplayName(list), out.added) : a.toastNone(listDisplayName(list)), TOAST_MS, { action: open });
                continue;
            }
            forgetListTask(treeId, p.list);
            if (arrived.has(key)) continue;
            arrived.add(key);
            if (this.isPersonListsOpen() && this.personListsSelId() === PENDING_PREFIX + p.list) this.selectPersonList(list.id, false);
            const people = (list.personIds ?? []).length;
            const review = (list.proposed ?? []).length;
            showToast(a.toastArrived(listDisplayName(list), people, review), TOAST_MS, {
                action: { label: a.open, run: () => this.showPersonLists({ listId: list.id }) },
            });
        }
        if (this.isPersonListsOpen()) this.queuePersonListsRender();
    },

    /**
     * A list's task dropped from the queue here (§9): its waiting list forgotten; returns it (for the toast and its
     * Undo), else null.
     */
    listTaskDropped(taskId: string): PendingListTask | null {
        const treeId = DataManager.getCurrentTreeId();
        if (!treeId) return null;
        const all = pendingListTasks(treeId);
        // An addition's task dropped: nothing to say of the list (it stays as it is), the entry goes quietly.
        const fill = all.find(e => e.task === taskId && e.fill);
        if (fill) forgetListTask(treeId, fill.list);
        const p = all.find(e => e.task === taskId && !e.fill) ?? null;
        if (!p) {
            if (fill && this.isPersonListsOpen()) this.queuePersonListsRender();
            return null;
        }
        forgetListTask(treeId, p.list);
        if (this.isPersonListsOpen()) this.queuePersonListsRender();
        return p;
    },

    /** The dropped task woken again (Undo): its waiting list back. */
    listTaskWoken(p: PendingListTask): void {
        const treeId = DataManager.getCurrentTreeId();
        if (!treeId || DataManager.getPersonList(p.list)) return;
        rememberListTask(treeId, { ...p, state: 'queued' });
        if (this.isPersonListsOpen()) this.queuePersonListsRender();
    },

    // ---- §9 the queue ----

    /** The queue's list tasks in words, for one drawing of a list (the tree's lists read once). */
    queueListTaskViews(): (q: Pick<LiveQueueItem, 'id' | 'taskKind'>) => { text: string; listId: string } | null {
        let known: { lists: PersonList[]; pending: PendingListTask[] } | null = null;
        return q => {
            if (q.taskKind !== 'list') return null;
            const treeId = DataManager.getCurrentTreeId();
            known ??= { lists: DataManager.getPersonLists(), pending: treeId ? pendingListTasks(treeId) : [] };
            const t = listTaskOf(q.id, known.lists, known.pending);
            return t ? { text: listQueueRowText(t.name, t.request), listId: t.listId } : null;
        };
    },

    /** After a list's task in the queue: "Open the list ›" (the list, or its waiting row). No mark. */
    appendQueueListLink(text: HTMLElement, v: { listId: string } | null): void {
        if (!v) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'link-button live-queue-house live-queue-list';
        btn.textContent = strings.lists.agent.openList;
        btn.dataset.list = v.listId;
        btn.onclick = (e) => {
            e.stopPropagation();
            this.leaveOverviewSheet();
            this.openQueueList(v.listId);
        };
        text.append(' ', btn);
    },

    /** Lists of people opened on a queued task's list, or on its waiting row while it has not come (§9). */
    openQueueList(listId: string): void {
        if (DataManager.getPersonList(listId)) this.showPersonLists({ listId });
        else {
            this.showPersonLists();
            this.listAgentSelectPending(listId);
        }
    },
});
