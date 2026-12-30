/**
 * Files on their way from a device kept until the research has them (spec 157 K3.8):
 *
 * - an answer of "Awaiting action" with its files (`answer:<tree>:<task>`, one per task): kept before
 *   anything is sent, so the computer away, a gateway busy or a page closed loses nothing; it goes again by
 *   itself. Each file and the text has its own key (`X-Strom-Ask`), kept with it: what the research wrote
 *   already is answered again, never written twice. What the research does not take waits for the person
 *   (`hold`).
 * - pages chosen for reading (`read:<tree>:<id>`): kept the same way, but a reading is paid for, so it never
 *   starts by itself; opened again it starts under the same key.
 */

import { deviceQueue } from './device-store';
import { keepWithPhotos, parsePhoto, type DevicePhoto } from './device-photos';
import { newHandoverAsk } from '../task-handover-bridge';
import { sendWaitingAnswerWithFiles, type WaitingAnswerSent, type WaitingWriteRefused } from '../research-waiting-write';
import { fileRefusalOf, type WaitingFileRefusal } from '../waiting-file-refusal';

/** Why a kept answer waits for the person, not for the computer. */
export type DeviceAnswerHold = 'changed' | 'answered' | 'gone' | 'unsure' | 'file' | 'refused';
const HOLDS: readonly DeviceAnswerHold[] = ['changed', 'answered', 'gone', 'unsure', 'file', 'refused'];

export interface DeviceAnswer {
    /** The research. */
    tree: string;
    task: string;
    /** The task's words (the list of what waits). */
    what: string;
    text: string;
    expect?: string;
    photos: DevicePhoto[];
    /** The key of each file, and of the text. */
    asks: string[];
    askText: string;
    /** The files the research has already. */
    sent: number;
    /** The research keeps an answer changeable (`waiting.answer.edit`): how the answer goes. */
    answerEdit: boolean;
    /** When it was kept (also tells it from another answer kept for the task later). */
    at: string;
    hold?: DeviceAnswerHold;
    /** `hold: 'file'`: why the research does not take the file `photos[sent]` (kept as codes, said in the app's language). */
    refused?: WaitingFileRefusal;
}

const ANSWER = 'answer:';
const READ = 'read:';
const answerKey = (tree: string, task: string): string => `${ANSWER}${tree}:${task}`;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const photosOf = (v: unknown): DevicePhoto[] => (Array.isArray(v) ? v.map(parsePhoto).filter((p): p is DevicePhoto => !!p) : []);

/** Files as they are kept. */
export function keptFiles(files: readonly File[]): DevicePhoto[] {
    return files.map((f, i) => ({ id: String(i), blob: f, name: f.name || 'file', type: f.type, size: f.size }));
}

/** Kept files as files again. */
export function filesOfKept(photos: readonly DevicePhoto[]): File[] {
    return photos.map(p => new File([p.blob], p.name, { type: p.type }));
}

function parseAnswer(v: unknown): DeviceAnswer | null {
    const r = v && typeof v === 'object' ? v as Record<string, unknown> : null;
    if (!r || !str(r.tree) || !str(r.task) || !str(r.text) || !str(r.askText)) return null;
    const photos = photosOf(r.photos);
    const asks = Array.isArray(r.asks) ? r.asks.filter((a): a is string => typeof a === 'string') : [];
    // A file that cannot be read back: the answer would go without what it speaks of. None at all: taken out by the person.
    if (!Array.isArray(r.photos) || photos.length !== r.photos.length || asks.length !== photos.length) return null;
    return {
        tree: str(r.tree), task: str(r.task), what: str(r.what), text: str(r.text), photos, asks, askText: str(r.askText),
        ...(str(r.expect) ? { expect: str(r.expect) } : {}),
        sent: typeof r.sent === 'number' ? Math.min(photos.length, Math.max(0, Math.floor(r.sent))) : 0,
        answerEdit: r.answerEdit === true, at: str(r.at),
        ...(HOLDS.includes(r.hold as DeviceAnswerHold) ? { hold: r.hold as DeviceAnswerHold } : {}),
        ...(r.refused && typeof r.refused === 'object' && str((r.refused as WaitingFileRefusal).code) ? { refused: r.refused as WaitingFileRefusal } : {}),
    };
}

export async function loadDeviceAnswer(tree: string, task: string): Promise<DeviceAnswer | null> {
    try { return parseAnswer(await deviceQueue.get(answerKey(tree, task))); } catch { return null; }
}

/** Every answer kept on the device, the oldest first. */
export async function deviceAnswers(): Promise<DeviceAnswer[]> {
    const out: DeviceAnswer[] = [];
    for (const id of await deviceQueue.ids().catch(() => [] as string[])) {
        if (!id.startsWith(ANSWER)) continue;
        const a = parseAnswer(await deviceQueue.get(id).catch(() => null));
        if (a) out.push(a);
    }
    return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** The tasks of a research with an answer kept here. */
export async function deviceAnswerTasks(tree: string): Promise<Set<string>> {
    const prefix = answerKey(tree, '');
    const ids = await deviceQueue.ids().catch(() => [] as string[]);
    return new Set(ids.filter(id => id.startsWith(prefix)).map(id => id.slice(prefix.length)));
}

/** The tasks with an answer kept here (`tree:task`) as last read: for rows drawn without waiting for the storage. */
let keptNow = new Set<string>();

/** An answer to the task waits on this device (as last read). */
export function deviceAnswerKept(tree: string, task: string): boolean {
    return keptNow.has(`${tree}:${task}`);
}

/** The kept answers read again; true: other tasks than before. */
export async function readAnswersKept(): Promise<boolean> {
    const now = new Set((await deviceAnswers()).map(a => `${a.tree}:${a.task}`));
    const same = now.size === keptNow.size && [...now].every(k => keptNow.has(k));
    keptNow = now;
    return !same;
}

/** An answer kept before it is sent; false: the storage did not take it (nothing is kept). */
export async function keepDeviceAnswer(a: Pick<DeviceAnswer, 'tree' | 'task' | 'what' | 'text' | 'expect' | 'answerEdit' | 'sent'>, files: readonly File[]): Promise<boolean> {
    const photos = keptFiles(files);
    const entry: DeviceAnswer = { ...a, photos, asks: photos.map(() => newHandoverAsk()), askText: newHandoverAsk(), at: new Date().toISOString() };
    return keepWithPhotos(answerKey(a.tree, a.task), entry);
}

export async function dropDeviceAnswer(tree: string, task: string): Promise<void> {
    await deviceQueue.delete(answerKey(tree, task)).catch(() => undefined);
}

/** Whether a held answer can be sent again as it is (else it can only be discarded, its files saved first). */
export function holdSendable(hold: DeviceAnswerHold): boolean {
    return hold === 'changed' || hold === 'unsure' || hold === 'refused';
}

/**
 * "Send again" of a held answer, the person's word: the rest goes under new keys, and an answer to a task that
 * waits for something else now without what it expected.
 */
export async function releaseDeviceAnswer(tree: string, task: string): Promise<boolean> {
    return oneAtATime(async () => {
        const a = await loadDeviceAnswer(tree, task);
        if (!a?.hold || !holdSendable(a.hold)) return false;
        const { hold, expect, refused: _refused, ...rest } = a;
        return keepWithPhotos(answerKey(tree, task), {
            ...rest, ...(expect && hold !== 'changed' ? { expect } : {}),
            asks: a.asks.map((x, i) => (i < a.sent ? x : newHandoverAsk())), askText: newHandoverAsk(),
        });
    });
}

/**
 * The file the research does not take (`hold: 'file'`) replaced by another one, or taken out (null): the rest goes on
 * from there, the files taken already never again. False: nothing held so any more.
 */
export async function changeRefusedFile(tree: string, task: string, file: File | null): Promise<boolean> {
    return oneAtATime(async () => {
        const a = await loadDeviceAnswer(tree, task);
        if (a?.hold !== 'file' || a.sent >= a.photos.length) return false;
        const { hold: _hold, refused: _refused, ...rest } = a;
        const swap = <T>(list: readonly T[], by: readonly T[]): T[] => [...list.slice(0, a.sent), ...by, ...list.slice(a.sent + 1)];
        return keepWithPhotos(answerKey(tree, task), {
            ...rest,
            photos: swap(a.photos, file ? keptFiles([file]) : []).map((p, i) => ({ ...p, id: String(i) })),
            asks: swap(a.asks, file ? [newHandoverAsk()] : []),
        });
    });
}

/** The statuses of a refusal of no known meaning that another try may still pass (an older bridge, a limit). */
const PASSING = new Set([404, 408, 425, 429]);

/** What a refusal does to a kept answer (`atFile`: of a file, the text not sent): null = it waits for the computer and goes again. */
export function answerHoldOf(res: Pick<WaitingWriteRefused, 'code' | 'status'>, atFile = false): DeviceAnswerHold | null {
    if (atFile && fileRefusalOf(res)) return 'file';
    switch (res.code) {
        case 'network': case 'busy': case 'locked': case 'full': case 'held': case 'failed': case 'app-only': case 'unpaired':
            return null;
        // Refused for good without a known reason: never sent over and over.
        case 'unknown': return res.status >= 400 && res.status < 500 && !PASSING.has(res.status) ? 'refused' : null;
        case 'changed': return 'changed';
        case 'answered': return 'answered';
        case 'none': return 'gone';
        case 'unsure': return 'unsure';
        default: return 'refused';
    }
}

const LOCK = 'strom-device-answers';
let chain: Promise<unknown> = Promise.resolve();

/** One answer is sent at a time, among the windows too (the home network without https has no Web Locks: in this page; the keys hold the rest). */
function oneAtATime<T>(go: () => Promise<T>): Promise<T> {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (locks && typeof locks.request === 'function') return locks.request(LOCK, go) as Promise<T>;
    const run = chain.then(go, go);
    chain = run.catch(() => undefined);
    return run;
}

export type DeviceAnswerSend =
    /** Taken: it is no longer kept. */
    | { kind: 'saved'; sent: WaitingAnswerSent }
    /** It goes again by itself. */
    | { kind: 'waits'; sent: WaitingAnswerSent }
    /** The research did not take it: kept for the person. */
    | { kind: 'held'; hold: DeviceAnswerHold; sent: WaitingAnswerSent };

/**
 * A kept answer sent: the files the research has not yet, then the text. Null: none is kept, it is held, or it
 * was discarded meanwhile. `ask`: the gateway takes the keys (an older one refuses the header).
 */
export function sendDeviceAnswer(base: string, tree: string, task: string, opts: { ask: boolean; maxBytes?: number | null }): Promise<DeviceAnswerSend | null> {
    return oneAtATime(async () => {
        const a = await loadDeviceAnswer(tree, task);
        if (!a || a.hold) return null;
        /** Still this answer: with a change, or as it is; false when it was discarded. */
        const keep = async (change: Partial<DeviceAnswer>): Promise<boolean> => {
            if ((await loadDeviceAnswer(tree, task))?.at !== a.at) return false;
            Object.assign(a, change);
            await keepWithPhotos(answerKey(tree, task), a);
            return true;
        };
        const sent = await sendWaitingAnswerWithFiles(base, task, { text: a.text, ...(a.expect ? { expect: a.expect } : {}) }, filesOfKept(a.photos),
            { answerEdit: a.answerEdit },
            { from: a.sent, maxBytes: opts.maxBytes, onFile: n => keep({ sent: n }), ...(opts.ask ? { asks: a.asks, askText: a.askText } : {}) });
        if (sent.stopped) return null;
        if (sent.res.ok) {
            await dropDeviceAnswer(tree, task);
            return { kind: 'saved', sent };
        }
        const hold = answerHoldOf(sent.res, sent.atFile);
        if (!hold) return { kind: 'waits', sent };
        const refused = hold === 'file' ? fileRefusalOf(sent.res) : null;
        return await keep({ hold, ...(refused ? { refused } : {}) }) ? { kind: 'held', hold, sent } : null;
    });
}

// ——— Pages to read ———

export interface DeviceRead {
    tree: string;
    id: string;
    photos: DevicePhoto[];
    /** The person of the tree it is about ('' none). */
    person: string;
    note: string;
    readers: 1 | 2;
    /** The key of the start, and what it was made for (another request: a new key). */
    ask: string;
    asked: string;
    at: string;
}

const readKey = (tree: string, id: string): string => `${READ}${tree}:${id}`;

function parseRead(v: unknown): DeviceRead | null {
    const r = v && typeof v === 'object' ? v as Record<string, unknown> : null;
    if (!r || !str(r.tree) || !str(r.id) || !str(r.ask)) return null;
    const photos = photosOf(r.photos);
    if (!photos.length) return null;
    return {
        tree: str(r.tree), id: str(r.id), photos, person: str(r.person), note: str(r.note), readers: r.readers === 2 ? 2 : 1,
        ask: str(r.ask), asked: str(r.asked), at: str(r.at),
    };
}

/** Every set of pages kept on the device, the oldest first. */
export async function deviceReads(): Promise<DeviceRead[]> {
    const out: DeviceRead[] = [];
    for (const key of await deviceQueue.ids().catch(() => [] as string[])) {
        if (!key.startsWith(READ)) continue;
        const r = parseRead(await deviceQueue.get(key).catch(() => null));
        if (r) out.push(r);
    }
    return out.sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * Pages kept before they are sent (`was`: kept already, by an earlier try). The start keeps its key while it asks
 * for the same (`asked`); another one gets its own.
 */
export async function keepDeviceRead(was: DeviceRead | null, r: Pick<DeviceRead, 'tree' | 'person' | 'note' | 'readers' | 'asked'>, files: readonly File[]): Promise<{ read: DeviceRead; kept: boolean }> {
    const read: DeviceRead = {
        ...r, id: was?.id ?? newHandoverAsk(), at: was?.at ?? new Date().toISOString(), photos: keptFiles(files),
        ask: was && was.asked === r.asked ? was.ask : newHandoverAsk(),
    };
    return { read, kept: await keepWithPhotos(readKey(read.tree, read.id), read) };
}

export async function dropDeviceRead(r: Pick<DeviceRead, 'tree' | 'id'>): Promise<void> {
    await deviceQueue.delete(readKey(r.tree, r.id)).catch(() => undefined);
}
