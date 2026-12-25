/**
 * What this device remembers of backups the rotation removed (snapshots.ts):
 * per tree how many automatic ones gave way and when last (one quiet line of
 * the backups window), and whether a nearly full browser storage was told.
 */

const KEY = 'strom.backupTrims';
/** Versions up to 3.42.0-beta.5: { [treeId]: when its trimming was told }. */
const OLD_KEY = 'strom.trimNotice';

/** The full storage counts as freed (and may be told again) only this far below; between the two nothing changes. */
export const STORAGE_FREED_RATIO = 0.7;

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

function write(log: TrimLog): void {
    try {
        localStorage.setItem(KEY, JSON.stringify(log));
        localStorage.removeItem(OLD_KEY);
    } catch { /* only a note: the rotation goes on */ }
}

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

/** Whether the nearly full storage is told now; notes that it was. */
export function takeStorageFullNotice(): boolean {
    const log = read();
    if (log.fullTold) return false;
    log.fullTold = true;
    write(log);
    return true;
}

/** How full the storage is now (usage / quota): clearly freed, the next filling is told again. */
export function noteStorageRatio(ratio: number | null): void {
    if (ratio === null || ratio >= STORAGE_FREED_RATIO) return;
    const log = read();
    if (!log.fullTold) return;
    delete log.fullTold;
    write(log);
}
