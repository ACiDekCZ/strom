/**
 * Tasks in the person's own words through the research's bridge (spec 173, the research's answer of 6 Dec 2026,
 * features `task.instruction` and `task.undo`): give one (`POST /tasks {instruction, materials?}`), list them
 * (`GET /tasks?days=`), read one (`GET /tasks/<T…>`), what it changed (`GET /tasks/<T…>/changes`), and undo its
 * changes as a whole (`GET /tasks/<T…>/undo` the preview, nothing written; `POST /tasks/<T…>/undo {confirm: true}`).
 *
 * A task, its state and its overview are the bridge's data, never the tree's: nothing of it goes into the change
 * log, the export or the tree's undo. Replies are typed, unknown fields dropped quietly; a refusal keeps the
 * research's own sentence (already in its language, impersonal). Never throws.
 */

import { cleanText, researchTaskRef, sanitizeQueueInstruction, takeBackIds, withAppVersion, TASK_INSTRUCTION_MAX, type QueueInstruction } from './research-link.js';
import { clipText } from './text-clip.js';

/** How long a read may take, and a write (the research commits a task or its undo). */
export const AGENT_TASK_READ_TIMEOUT_MS = 15_000;
export const AGENT_TASK_WRITE_TIMEOUT_MS = 30_000;
/** Most materials one task takes (the research's limit, spec 173 V1, N6). */
export const AGENT_TASK_MAX_MATERIALS = 100;

/** The states of a task with an instruction (`GET /tasks/<T…>`). */
export const AGENT_TASK_STATES = ['open', 'doing', 'done', 'parked', 'waiting', 'dropped'] as const;
export type AgentTaskState = typeof AGENT_TASK_STATES[number];

/** A material attached to a task (`materials[]`): `gone` when hidden or deleted since. */
export interface AgentTaskMaterial {
    id: string;
    title?: string;
    gone?: true;
}

/** A task given in the person's own words, as `GET /tasks/<T…>` says it. */
export interface AgentTask {
    id: string;
    /** The task's text: the instruction's first line (the research cuts it at 120 characters). */
    text: string;
    taskKind: 'instruction';
    instruction: QueueInstruction & { by?: string };
    materials: AgentTaskMaterial[];
    state: AgentTaskState;
    /** The last change of its state (ISO). */
    at: string;
    /** When it was given (ISO; the instruction's `at` when the research says no `created`). */
    created?: string;
    pos?: number;
    /** Its changes undone (`at`, the research's head after; `givenIn: 'app'` when undone from the app). */
    undone?: { at: string; head?: string; by?: string; givenIn?: 'app' };
    /** The result the research says (a failed task says why). */
    result?: string;
    sessions: string[];
    /**
     * What the task asked to take back and what the person's answer let it (`task.takeBack`; `allowed` empty: No).
     * Absent before the first answer, and from an older research.
     */
    takeBack?: { asked: string[]; allowed: string[] };
}

/** One task of a file of `GET /material` (`tasks: [{id, state, undone?}]`, only those of 14 days). */
export interface MaterialAgentTask {
    id: string;
    state: AgentTaskState;
    undone?: true;
}

/** What `/changes` lists, by group (a group the research leaves out is empty). */
export interface AgentTaskChangeGroups {
    /** `added` false: the task only touched this person, the research had them (an older research does not say: added). */
    persons: { id: string; name: string; span?: string; living?: boolean; added?: false }[];
    families: { id: string; partners: string[]; children: string[] }[];
    /** `kind` the research's (a GEDCOM tag, "BIRT"); `text` its words, the tag first; date, place and value apart when said. */
    facts: { id: string; owner: string; kind: string; text: string; date?: string; place?: string; value?: string; status?: string }[];
    sources: { id: string; title: string }[];
    hypotheses: { id: string; title: string; state?: string }[];
    conflicts: { id: string; title: string }[];
    places: { id: string; name: string }[];
    tasks: { id: string; what: string }[];
}
export const AGENT_TASK_CHANGE_GROUPS = ['persons', 'families', 'facts', 'conflicts', 'sources', 'hypotheses', 'places', 'tasks'] as const;
export type AgentTaskChangeGroup = typeof AGENT_TASK_CHANGE_GROUPS[number];

/** `GET /tasks/<T…>/changes`: what the task's sessions wrote. */
export interface AgentTaskChanges {
    task: string;
    state: AgentTaskState;
    groups: AgentTaskChangeGroups;
    /** Lines as `/log` says them, in the research's language. */
    text: string[];
    /** The sessions' closing words. */
    summary?: string;
    /** The research's heads the task wrote (the tree takes them by its following). */
    commits: { head: string; at: string }[];
}

/**
 * A later change built on the task's changes (`blocked[]` of the undo): what (a sentence in the research's language,
 * shown as it comes), by whom, when; a person's change says where it was made (`via`) when the research knows.
 */
export interface AgentTaskBlocked {
    id: string;
    what: string;
    by: { session?: string; task?: string; user?: true; send?: true; via?: 'app' | 'terminal' };
    at?: string;
}

/** `GET /tasks/<T…>/undo`: whether the changes can be undone now, and what would go. */
export interface AgentTaskUndoPreview {
    task: string;
    head?: string;
    can: boolean;
    reason?: string;
    reasonCode?: string;
    counts: { back: number; out: number; tasks: number };
    blocked: AgentTaskBlocked[];
}

/** `POST /tasks/<T…>/undo`: done (the research's backup before it and its new head). */
export interface AgentTaskUndone {
    undone: { back: number; out: number; tasks: number };
    backup: { head: string; at: string };
    head?: string;
    parent?: string;
}

/** `POST /tasks`: the task given, its place, whether the agent works on the queue now. */
export interface AgentTaskCreated {
    task: AgentTask;
    pos?: number;
    working: boolean;
    head?: string;
    parent?: string;
}

/**
 * A refusal: `code` the research's (`task.instruction`, `task.material`, `task.agent`, `task.undo.*`, `locked`,
 * `research.busy`, `disk.full`, `device.computer-only`), `text` its sentence (its language; '' = none said);
 * `down`: the bridge not reached (no answer, or none in time).
 */
export interface AgentTaskError {
    status: number;
    code: string;
    text: string;
    params?: Record<string, unknown>;
    down?: true;
}

export type AgentTaskResult<T> = { ok: true; value: T } | { ok: false; error: AgentTaskError };

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
const isoOf = (v: unknown): string | undefined =>
    typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? v : undefined;
const count = (v: unknown): number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000_000 ? v : 0;
const refOf = (v: unknown, re: RegExp): string | null => typeof v === 'string' && re.test(v.trim()) ? v.trim() : null;
const MATERIAL_ID = /^I\d{1,9}$/;
const HEAD = /^[0-9a-f]{7,64}$/;

export function isAgentTaskState(v: unknown): v is AgentTaskState {
    return (AGENT_TASK_STATES as readonly unknown[]).includes(v);
}

/** One task as the bridge says it (`GET /tasks/<T…>`, a row of `GET /tasks`); null: not a task with an instruction. */
export function parseAgentTask(raw: unknown): AgentTask | null {
    const r = asRecord(raw);
    const id = researchTaskRef(r?.id);
    if (!r || !id) return null;
    // The bridge's own shape (`GET /tasks`, `GET /tasks/<T…>`, `POST /tasks`): the instruction's words as text, its
    // files, where and when given beside it; a queue item's object `{text, materials, from}` taken as well.
    const instr = asRecord(r.instruction);
    const materialIds = Array.isArray(r.materials)
        ? r.materials.map(m => typeof m === 'string' ? m : asRecord(m)?.id).filter((m): m is string => typeof m === 'string') : [];
    const instruction = sanitizeQueueInstruction(instr
        ? { ...instr, from: instr.from ?? r.from, ...(instr.at === undefined ? { at: r.created } : {}) }
        : typeof r.instruction === 'string' ? { text: r.instruction, materials: materialIds, from: r.from, at: r.created } : null);
    if (!instruction) return null;
    const by = instr ? cleanText(instr.by, 80) : '';
    const text = cleanText(r.text, 200) || instruction.text.split('\n')[0].slice(0, 120);
    const state: AgentTaskState = isAgentTaskState(r.state) ? r.state : 'open';
    const seen = new Set<string>();
    const materials: AgentTaskMaterial[] = [];
    for (const m of Array.isArray(r.materials) ? r.materials.slice(0, AGENT_TASK_MAX_MATERIALS * 2) : []) {
        const o = typeof m === 'string' ? { id: m } : asRecord(m);
        const mid = refOf(o?.id, MATERIAL_ID);
        if (!o || !mid || seen.has(mid)) continue;
        seen.add(mid);
        const title = cleanText(o.title, 300);
        materials.push({ id: mid, ...(title ? { title } : {}), ...(o.gone === true ? { gone: true as const } : {}) });
    }
    // An older answer without `materials` objects: the instruction's ids.
    if (!materials.length) for (const mid of instruction.materials) materials.push({ id: mid });
    const u = asRecord(r.undone);
    const uAt = u ? isoOf(u.at) : undefined;
    const undone = u && uAt ? {
        at: uAt, ...(refOf(u.head, HEAD) ? { head: (u.head as string).trim() } : {}),
        ...(cleanText(u.by, 80) ? { by: cleanText(u.by, 80) } : {}), ...(u.givenIn === 'app' ? { givenIn: 'app' as const } : {}),
    } : undefined;
    const sessions = Array.isArray(r.sessions) ? r.sessions.filter((s): s is string => typeof s === 'string' && /^N\d{1,9}$/.test(s)).slice(0, 200) : [];
    const result = cleanText(r.result, 2000);
    const pos = typeof r.pos === 'number' && Number.isInteger(r.pos) && r.pos >= 1 && r.pos <= 10_000_000 ? r.pos : undefined;
    const created = isoOf(r.created) ?? instruction.at;
    const tb = asRecord(r.takeBack);
    const asked = tb ? takeBackIds(tb.asked) : null;
    const takeBack = asked && Array.isArray(tb?.allowed)
        ? { asked, allowed: (takeBackIds(tb.allowed) ?? []).filter(x => asked.includes(x)) } : undefined;
    return {
        id, text, taskKind: 'instruction', instruction: { ...instruction, ...(by ? { by } : {}) }, materials, state,
        at: isoOf(r.at) ?? created ?? '', ...(created ? { created } : {}), ...(pos ? { pos } : {}),
        ...(undone ? { undone } : {}), ...(result ? { result } : {}), sessions, ...(takeBack ? { takeBack } : {}),
    };
}

/** `tasks` of a file of `GET /material`: each task once, newest last as said; none: undefined. */
export function parseMaterialAgentTasks(v: unknown): MaterialAgentTask[] | undefined {
    if (!Array.isArray(v)) return undefined;
    const out: MaterialAgentTask[] = [];
    const seen = new Set<string>();
    for (const x of v.slice(0, 100)) {
        const o = asRecord(x);
        const id = researchTaskRef(o?.id);
        if (!o || !id || seen.has(id) || !isAgentTaskState(o.state)) continue;
        seen.add(id);
        out.push({ id, state: o.state, ...(o.undone === true ? { undone: true as const } : {}) });
    }
    return out.length ? out : undefined;
}

/** The task a file's tag names: the newest (the last in the list, a higher T… wins). */
export function latestMaterialTask(tasks: readonly MaterialAgentTask[] | undefined): MaterialAgentTask | null {
    if (!tasks?.length) return null;
    const num = (id: string) => Number(id.slice(1));
    return [...tasks].sort((a, b) => num(a.id) - num(b.id))[tasks.length - 1];
}

/** What a task's tag says: `undone` before its state (the changes were undone), else the state's group. */
export function agentTaskTagState(t: Pick<MaterialAgentTask, 'state' | 'undone'>): 'waiting' | 'running' | 'done' | 'undone' | 'set' | 'dropped' {
    if (t.undone) return 'undone';
    switch (t.state) {
        case 'doing': return 'running';
        case 'done': return 'done';
        case 'parked': return 'set';
        case 'dropped': return 'dropped';
        default: return 'waiting';
    }
}

function strList(v: unknown, max = 50): string[] {
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 40).slice(0, max) : [];
}

/** `GET /tasks/<T…>/changes`, typed; null: not such an answer. */
export function parseAgentTaskChanges(raw: unknown): AgentTaskChanges | null {
    const r = asRecord(raw);
    if (!r) return null;
    const g = asRecord(r.groups) ?? {};
    const rows = (k: string): Record<string, unknown>[] =>
        (Array.isArray(g[k]) ? g[k] as unknown[] : []).slice(0, 2000).map(asRecord).filter((x): x is Record<string, unknown> => !!x && typeof x.id === 'string');
    const id = (o: Record<string, unknown>) => cleanText(o.id, 40);
    const groups: AgentTaskChangeGroups = {
        persons: rows('persons').map(o => ({ id: id(o), name: cleanText(o.name, 200) || id(o),
            ...(cleanText(o.span, 40) ? { span: cleanText(o.span, 40) } : {}), ...(o.living === true ? { living: true } : {}),
            ...(o.added === false ? { added: false as const } : {}) })),
        families: rows('families').map(o => ({ id: id(o), partners: strList(o.partners, 4), children: strList(o.children) })),
        facts: rows('facts').map(o => ({ id: id(o), owner: cleanText(o.owner, 40), kind: cleanText(o.kind, 60), text: cleanText(o.text, 400),
            ...(cleanText(o.date, 80) ? { date: cleanText(o.date, 80) } : {}), ...(cleanText(o.place, 300) ? { place: cleanText(o.place, 300) } : {}),
            ...(cleanText(o.value, 400) ? { value: cleanText(o.value, 400) } : {}),
            ...(cleanText(o.status, 20) ? { status: cleanText(o.status, 20) } : {}) })),
        sources: rows('sources').map(o => ({ id: id(o), title: cleanText(o.title, 300) || id(o) })),
        hypotheses: rows('hypotheses').map(o => ({ id: id(o), title: cleanText(o.title, 300) || id(o),
            ...(cleanText(o.state, 20) ? { state: cleanText(o.state, 20) } : {}) })),
        conflicts: rows('conflicts').map(o => ({ id: id(o), title: cleanText(o.title, 300) || id(o) })),
        places: rows('places').map(o => ({ id: id(o), name: cleanText(o.name, 200) || id(o) })),
        tasks: rows('tasks').map(o => ({ id: id(o), what: cleanText(o.what, 300) })),
    };
    const commits = (Array.isArray(r.commits) ? r.commits : []).slice(0, 500).map(asRecord)
        .filter((c): c is Record<string, unknown> => !!c && !!refOf(c.head, HEAD))
        .map(c => ({ head: (c.head as string).trim(), at: isoOf(c.at) ?? '' }));
    const summary = cleanText(r.summary, 4000);
    return {
        task: researchTaskRef(r.task) ?? '', state: isAgentTaskState(r.state) ? r.state : 'done', groups,
        text: Array.isArray(r.text) ? r.text.filter((t): t is string => typeof t === 'string').map(t => cleanText(t, 400)).filter(Boolean).slice(0, 500) : [],
        ...(summary ? { summary } : {}), commits,
    };
}

/** The people the task added: those it only touched are named by what changed at them (their details, relationships). */
export function agentTaskAddedPersons(c: Pick<AgentTaskChanges, 'groups'>): AgentTaskChangeGroups['persons'] {
    return c.groups.persons.filter(p => p.added !== false);
}

/** How many changes of a group the overview lists: of the people only those added. */
export function agentTaskGroupCount(c: Pick<AgentTaskChanges, 'groups'>, group: AgentTaskChangeGroup): number {
    return group === 'persons' ? agentTaskAddedPersons(c).length : c.groups[group].length;
}

/** How many changes the overview lists (every group's rows). */
export function agentTaskChangeCount(c: Pick<AgentTaskChanges, 'groups'>): number {
    return AGENT_TASK_CHANGE_GROUPS.reduce((n, k) => n + agentTaskGroupCount(c, k), 0);
}

function parseBlocked(v: unknown): AgentTaskBlocked[] {
    return (Array.isArray(v) ? v : []).slice(0, 500).map(asRecord).filter((b): b is Record<string, unknown> => !!b).map(b => {
        const by = asRecord(b.by) ?? {};
        const session = refOf(by.session, /^N\d{1,9}$/);
        const task = researchTaskRef(by.task);
        const at = isoOf(b.at);
        return {
            id: cleanText(b.id, 40), what: cleanText(b.what, 300) || cleanText(b.id, 40),
            by: { ...(session ? { session } : {}), ...(task ? { task } : {}), ...(by.user === true ? { user: true as const } : {}),
                ...(by.send === true ? { send: true as const } : {}), ...(by.via === 'app' || by.via === 'terminal' ? { via: by.via as 'app' | 'terminal' } : {}) },
            ...(at ? { at } : {}),
        };
    }).filter(b => !!b.what);
}

/** `GET /tasks/<T…>/undo`, typed; null: not such an answer. */
export function parseAgentTaskUndoPreview(raw: unknown): AgentTaskUndoPreview | null {
    const r = asRecord(raw);
    if (!r || typeof r.can !== 'boolean') return null;
    const c = asRecord(r.counts) ?? {};
    const reason = cleanText(r.reason, 400);
    const reasonCode = typeof r.reasonCode === 'string' && /^[a-z0-9.-]{1,40}$/.test(r.reasonCode) ? r.reasonCode : '';
    return {
        task: researchTaskRef(r.task) ?? '', ...(refOf(r.head, HEAD) ? { head: (r.head as string).trim() } : {}), can: r.can,
        ...(reason ? { reason } : {}), ...(reasonCode ? { reasonCode } : {}),
        counts: { back: count(c.back), out: count(c.out), tasks: count(c.tasks) }, blocked: parseBlocked(r.blocked),
    };
}

// ==================== REQUESTS ====================

type Answer = { status: number; body: unknown } | null;

async function ask(url: string, init: RequestInit, timeoutMs: number): Promise<Answer> {
    if (typeof fetch !== 'function') return null;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
        const res = await fetch(withAppVersion(url), { mode: 'cors', credentials: 'omit', cache: 'no-store', ...init, signal: ctl?.signal });
        let body: unknown = null;
        try { body = await res.json(); } catch { body = null; }
        return { status: res.status, body };
    } catch {
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** A refusal as the research says it (no answer: `down`). */
export function agentTaskErrorOf(a: Answer): AgentTaskError {
    if (!a) return { status: 0, code: 'down', text: '', down: true };
    const b = asRecord(a.body) ?? {};
    const code = typeof b.code === 'string' && /^[a-z0-9.-]{1,40}$/.test(b.code) ? b.code
        : typeof b.error === 'string' && /^[a-z0-9.-]{1,40}$/.test(b.error) ? b.error : '';
    const text = cleanText(typeof b.text === 'string' && b.text ? b.text : '', 400);
    const params: Record<string, unknown> | undefined = asRecord(b.params) ?? undefined;
    // `task.undo.blocked {blocked}`: the list beside the code, or in its params.
    const blocked = Array.isArray(b.blocked) && !params?.blocked ? { ...(params ?? {}), blocked: b.blocked } : params;
    return { status: a.status, code, text, ...(blocked ? { params: blocked } : {}) };
}

const bad = (): AgentTaskResult<never> => ({ ok: false, error: { status: 0, code: 'task.body', text: '' } });
const ok2xx = (a: Answer): a is { status: number; body: unknown } => !!a && a.status >= 200 && a.status < 300;

/** The instruction as sent: NFC, line ends as `\n`, the ends trimmed, at most 2 000 characters. */
export function agentTaskInstructionText(text: string): string {
    return clipText(text.normalize('NFC').replace(/\r\n?/g, '\n').trim(), TASK_INSTRUCTION_MAX);
}

/** Give a task (`POST /tasks`). Sent once, never retried quietly (it starts the agent's work). */
export async function createAgentTask(base: string, req: { instruction: string; materials?: readonly string[] }): Promise<AgentTaskResult<AgentTaskCreated>> {
    const instruction = agentTaskInstructionText(req.instruction);
    const materials = [...new Set(req.materials ?? [])];
    if (!base || !instruction || materials.length > AGENT_TASK_MAX_MATERIALS || !materials.every(m => MATERIAL_ID.test(m))) return bad();
    const a = await ask(`${base}/tasks`, post({ instruction, ...(materials.length ? { materials } : {}) }), AGENT_TASK_WRITE_TIMEOUT_MS);
    if (!ok2xx(a)) return { ok: false, error: agentTaskErrorOf(a) };
    const r = asRecord(a.body);
    const task = parseAgentTask(r?.task);
    if (!r || !task) return bad();
    const pos = typeof r.pos === 'number' && Number.isInteger(r.pos) && r.pos >= 1 ? r.pos : undefined;
    return { ok: true, value: {
        task, working: r.working === true, ...(pos ? { pos } : {}),
        ...(refOf(r.head, HEAD) ? { head: (r.head as string).trim() } : {}), ...(refOf(r.parent, HEAD) ? { parent: (r.parent as string).trim() } : {}),
    } };
}

/** The tasks with an instruction (`GET /tasks?days=`): every open one, the ended of `days` days. */
export async function listAgentTasks(base: string, days = 14): Promise<AgentTaskResult<AgentTask[]>> {
    if (!base) return bad();
    const d = Math.max(1, Math.min(90, Math.round(days)));
    const a = await ask(`${base}/tasks?days=${d}`, { method: 'GET' }, AGENT_TASK_READ_TIMEOUT_MS);
    if (!ok2xx(a)) return { ok: false, error: agentTaskErrorOf(a) };
    const list = asRecord(a.body)?.tasks;
    if (!Array.isArray(list)) return bad();
    return { ok: true, value: list.slice(0, 1000).map(parseAgentTask).filter((t): t is AgentTask => !!t) };
}

/** One task (`GET /tasks/<T…>`). */
export async function agentTask(base: string, id: string): Promise<AgentTaskResult<AgentTask>> {
    const ref = researchTaskRef(id);
    if (!base || !ref) return bad();
    const a = await ask(`${base}/tasks/${ref}`, { method: 'GET' }, AGENT_TASK_READ_TIMEOUT_MS);
    if (!ok2xx(a)) return { ok: false, error: agentTaskErrorOf(a) };
    const task = parseAgentTask(a.body);
    return task ? { ok: true, value: task } : bad();
}

/** What a task changed (`GET /tasks/<T…>/changes`). */
export async function agentTaskChanges(base: string, id: string): Promise<AgentTaskResult<AgentTaskChanges>> {
    const ref = researchTaskRef(id);
    if (!base || !ref) return bad();
    const a = await ask(`${base}/tasks/${ref}/changes`, { method: 'GET' }, AGENT_TASK_READ_TIMEOUT_MS);
    if (!ok2xx(a)) return { ok: false, error: agentTaskErrorOf(a) };
    const c = parseAgentTaskChanges(a.body);
    return c ? { ok: true, value: { ...c, task: c.task || ref } } : bad();
}

/** Whether a task's changes can be undone now (`GET /tasks/<T…>/undo`; nothing written). */
export async function agentTaskUndoPreview(base: string, id: string): Promise<AgentTaskResult<AgentTaskUndoPreview>> {
    const ref = researchTaskRef(id);
    if (!base || !ref) return bad();
    const a = await ask(`${base}/tasks/${ref}/undo`, { method: 'GET' }, AGENT_TASK_READ_TIMEOUT_MS);
    if (!ok2xx(a)) return { ok: false, error: agentTaskErrorOf(a) };
    const p = parseAgentTaskUndoPreview(a.body);
    return p ? { ok: true, value: p } : bad();
}

/**
 * Undo a task's changes as a whole (`POST /tasks/<T…>/undo {confirm: true}`). A 409 says why not: `task.undo.blocked`
 * with `params.blocked` (read with `agentTaskBlockedOf`), `task.undo.running|done|state|inbox|unsaved`.
 */
export async function undoAgentTask(base: string, id: string): Promise<AgentTaskResult<AgentTaskUndone>> {
    const ref = researchTaskRef(id);
    if (!base || !ref) return bad();
    const a = await ask(`${base}/tasks/${ref}/undo`, post({ confirm: true }), AGENT_TASK_WRITE_TIMEOUT_MS);
    if (!ok2xx(a)) return { ok: false, error: agentTaskErrorOf(a) };
    const r = asRecord(a.body);
    const u = asRecord(r?.undone);
    const b = asRecord(r?.backup);
    if (!r || !u) return bad();
    return { ok: true, value: {
        undone: { back: count(u.back), out: count(u.out), tasks: count(u.tasks) },
        backup: { head: refOf(b?.head, HEAD) ?? '', at: isoOf(b?.at) ?? '' },
        ...(refOf(r.head, HEAD) ? { head: (r.head as string).trim() } : {}), ...(refOf(r.parent, HEAD) ? { parent: (r.parent as string).trim() } : {}),
    } };
}

/** The later changes a refused undo names (`params.blocked`, or `blocked` of its body). */
export function agentTaskBlockedOf(err: AgentTaskError): AgentTaskBlocked[] {
    return parseBlocked(err.params?.blocked);
}
