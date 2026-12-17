/**
 * The lists asked of the agent and not in the tree yet (spec 190 §4): kept on this device as tasks given, never in
 * the tree's data (`localStorage` key `strom.listTasks.<treeId>`): at most LIST_TASKS_MAX of them, none older than
 * LIST_TASKS_DAYS days. The state comes from the research's queue (`taskKind: 'list'`) by the task.
 *
 * Pure apart from the storage handed in (tests pass a fake one); a storage that fails keeps nothing.
 */

import { queueTaskKindOf } from './research-link.js';

/** A task given here is trusted as waiting for this long before the research's status lists it (ms). */
export const LIST_TASK_GRACE_MS = 60_000;

/** The most lists remembered per tree, and how long one is (days). */
export const LIST_TASKS_MAX = 50;
export const LIST_TASKS_DAYS = 30;
const DAY_MS = 86_400_000;

/** The state of a list's task as the queue says it. */
export type ListTaskState = 'queued' | 'running' | 'done' | 'dropped';
export const LIST_TASK_STATES: readonly ListTaskState[] = ['queued', 'running', 'done', 'dropped'];

/** One list asked of the agent. */
export interface PendingListTask {
    /** The list's id (the research's answer). */
    list: string;
    /** The name asked for (shown until the list comes). */
    name: string;
    /** The brief as sent. */
    request: string;
    /** The research's task (T…). */
    task: string;
    state: ListTaskState;
    /** ISO time it was given. */
    at: string;
    /** A task for a list the tree has ("Add from the brief"), not a new one. */
    fill?: true;
}

/** The storage this module writes (localStorage, or a test's). */
export type ListTaskStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const listTasksKey = (treeId: string): string => `strom.listTasks.${treeId}`;

function defaultStorage(): ListTaskStorage | null {
    try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

function sanitize(raw: unknown): PendingListTask | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    const str = (v: unknown, max: number) => typeof v === 'string' ? v.slice(0, max) : '';
    const list = str(r.list, 200);
    const task = str(r.task, 12);
    const at = str(r.at, 40);
    if (!list || !/^T\d{1,9}$/.test(task) || Number.isNaN(Date.parse(at))) return null;
    const state = LIST_TASK_STATES.includes(r.state as ListTaskState) ? r.state as ListTaskState : 'queued';
    return { list, name: str(r.name, 300), request: str(r.request, 2000), task, state, at, ...(r.fill === true ? { fill: true as const } : {}) };
}

/** What is kept: valid entries, one per list (the latest given wins), none older than 30 days, the newest 50. */
function fitted(entries: readonly PendingListTask[], now: number): PendingListTask[] {
    const byList = new Map<string, PendingListTask>();
    for (const e of entries) {
        if (now - Date.parse(e.at) > LIST_TASKS_DAYS * DAY_MS) continue;
        const had = byList.get(e.list);
        if (!had || Date.parse(e.at) >= Date.parse(had.at)) byList.set(e.list, e);
    }
    return [...byList.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-LIST_TASKS_MAX);
}

function read(treeId: string, storage: ListTaskStorage | null): PendingListTask[] {
    if (!storage || !treeId) return [];
    let raw: unknown;
    try { raw = JSON.parse(storage.getItem(listTasksKey(treeId)) ?? '[]'); } catch { return []; }
    return Array.isArray(raw) ? raw.map(sanitize).filter((e): e is PendingListTask => !!e) : [];
}

function write(treeId: string, entries: readonly PendingListTask[], storage: ListTaskStorage | null): void {
    if (!storage || !treeId) return;
    try {
        if (entries.length) storage.setItem(listTasksKey(treeId), JSON.stringify(entries));
        else storage.removeItem(listTasksKey(treeId));
    } catch { /* a full storage keeps the earlier entries */ }
}

/** The lists asked of the agent in this tree, oldest first (older than 30 days left out). */
export function pendingListTasks(treeId: string, storage: ListTaskStorage | null = defaultStorage(), now: number = Date.now()): PendingListTask[] {
    return fitted(read(treeId, storage), now);
}

/** A list asked of the agent remembered (one per list: a later task replaces the earlier one). */
export function rememberListTask(treeId: string, entry: PendingListTask, storage: ListTaskStorage | null = defaultStorage(), now: number = Date.now()): void {
    const clean = sanitize(entry);
    if (!clean) return;
    write(treeId, fitted([...read(treeId, storage).filter(e => e.list !== clean.list), clean], now), storage);
}

/** A list forgotten (it came with the tree, or its task was dropped). */
export function forgetListTask(treeId: string, listId: string, storage: ListTaskStorage | null = defaultStorage()): void {
    const all = read(treeId, storage);
    const left = all.filter(e => e.list !== listId);
    if (left.length !== all.length) write(treeId, left, storage);
}

/**
 * The states of the remembered tasks from the research's queue (`rows`: its items with `id`, `taskKind`, `state`):
 * a `list` task's state the queue says changes the entry. Returns whether any changed.
 */
export function updateListTaskStates(
    treeId: string, rows: readonly { id: string; taskKind?: unknown; state: ListTaskState }[],
    storage: ListTaskStorage | null = defaultStorage(), now: number = Date.now(),
): boolean {
    const all = read(treeId, storage);
    if (!all.length) return false;
    const byTask = new Map(rows.filter(r => queueTaskKindOf(r.taskKind) === 'list').map(r => [r.id, r.state]));
    let changed = false;
    const next = all.map(e => {
        const st = byTask.get(e.task);
        if (!st || st === e.state) return e;
        changed = true;
        return { ...e, state: st };
    });
    if (changed) write(treeId, fitted(next, now), storage);
    return changed;
}
