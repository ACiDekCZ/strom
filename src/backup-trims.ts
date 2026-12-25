/**
 * What this device remembers of backups the rotation removed (snapshots.ts):
 * per tree how many automatic ones gave way and when last (one quiet line of
 * the backups window), and whether a nearly full browser storage was told.
 */

import { STORAGE_FREED_RATIO } from './storage-space.js';

export { STORAGE_FREED_RATIO };

const KEY = 'strom.backupTrims';
/** Versions up to 3.42.0-beta.5: { [treeId]: when its trimming was told }. */
const OLD_KEY = 'strom.trimNotice';

export interface TrimmedBackups {
    /** Automatic backups that gave way to newer ones. */
    count: number;
    /** When the last of them did (ms epoch). */
    at: number;
}

interface TrimLog {
    /** The full storage was told, and has not been freed since. */
    fullTold?: true;
    trees: Record<string, TrimmedBackups>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function parse(key: string): unknown {
    try { return JSON.parse(localStorage.getItem(key) ?? 'null') as unknown; } catch { return null; }
}

function read(): TrimLog {
    const raw = parse(KEY);
    const log: TrimLog = { trees: {} };
    if (!isObject(raw)) {
        // An older version told of its trims already: not once more right after the update.
        const old = parse(OLD_KEY);
        if (isObject(old) && Object.keys(old).length) log.fullTold = true;
        return log;
    }
    if (raw.fullTold === true) log.fullTold = true;
    for (const [id, t] of Object.entries(isObject(raw.trees) ? raw.trees : {})) {
        if (isObject(t) && Number.isFinite(t.count) && Number.isFinite(t.at)) log.trees[id] = { count: t.count as number, at: t.at as number };
    }
    return log;
}

/** Whether it was kept (a full or refused localStorage: not, and the rotation goes on). */
function write(log: TrimLog): boolean {
    try {
        localStorage.setItem(KEY, JSON.stringify(log));
        localStorage.removeItem(OLD_KEY);
        return true;
    } catch {
        return false;
    }
}

/** The full storage was told in this window: it holds also when the note is lost from localStorage. */
let toldHere = false;

/** `count` automatic backups of the tree just gave way. */
export function noteTrimmedBackups(treeId: string, count: number, now = Date.now()): void {
    if (count <= 0) return;
    const log = read();
    log.trees[treeId] = { count: (log.trees[treeId]?.count ?? 0) + count, at: now };
    write(log);
}

/** The automatic backups of the tree that gave way so far, or null. */
export function trimmedBackups(treeId: string): TrimmedBackups | null {
    return read().trees[treeId] ?? null;
}

/** The tree's backups were all deleted: nothing to say of the earlier ones. */
export function forgetTrimmedBackups(treeId: string): void {
    const log = read();
    if (!log.trees[treeId]) return;
    delete log.trees[treeId];
    write(log);
}

/**
 * Whether the nearly full storage is told now; notes that it was. A note that
 * cannot be kept (localStorage full too): not told, or it came back with every
 * backup and every start of the app.
 */
export function takeStorageFullNotice(): boolean {
    const log = read();
    if (toldHere || log.fullTold) return false;
    log.fullTold = true;
    toldHere = write(log);
    return toldHere;
}

/** How full the storage is now (usage / quota): clearly freed, the next filling is told again. */
export function noteStorageRatio(ratio: number | null): void {
    if (ratio === null || ratio >= STORAGE_FREED_RATIO) return;
    toldHere = false;
    const log = read();
    if (!log.fullTold) return;
    delete log.fullTold;
    write(log);
}
