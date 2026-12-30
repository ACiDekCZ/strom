/**
 * The key of what a person does from a device (`X-Strom-Ask`, spec 157 K3.8): the gateway does a write once under
 * its key and answers the same again when it comes twice. The key is kept on the device before the write goes; an
 * answer lost on the way (the computer away, the page closed) leaves it there and the same thing asked again goes
 * under it, so nothing is written twice. A clear answer lets it go: what is asked next is a new thing.
 *
 * What only adds (a task, a support, an objection, a variant, the deleted put back) keeps its key as long as the
 * gateway remembers it. What sets a state can be meant anew soon (closed, brought back, closed again), so its key
 * holds a few minutes and no longer than to the next write of the research that got a clear answer.
 *
 * This module must never reach the tree (DataManager), the renderer or the person picker.
 */

import { DEVICE_ASK, WAITING_DELETED_ID, deviceActionOfBridgeWrite, researchDeviceState, type ResearchDeviceAction } from '../research-link.js';

export const DEVICE_ASK_HEADER = 'X-Strom-Ask';
/** How long the gateway remembers a key's answer. */
export const DEVICE_ASK_KEEP_MS = 24 * 3600_000;
/** How long an unclear write of a state is taken as the same thing asked again. */
export const DEVICE_ASK_SOON_MS = 10 * 60_000;

const STORE = 'strom-device-asks';
const MAX_KEPT = 40;

interface Kept { of: string; tree: string; key: string; at: number; adds: boolean }

/** The writes that go under a key: those of spec 157's second part (an answer with its files keeps its own keys). */
const ASKED: ReadonlySet<ResearchDeviceAction> = new Set<ResearchDeviceAction>([
    'waiting-import', 'waiting-deleted', 'waiting-missing', 'waiting-fix', 'book-aside', 'branch-mode', 'history-place', 'history-plan',
    'direction-new', 'direction-suggest', 'agent-task', 'agent-task-undo', 'list-task', 'story-approve', 'hypothesis-reopen', 'hypothesis-argue',
]);

let memory: Kept[] = [];

function read(): Kept[] {
    let all = memory;
    try {
        const v: unknown = JSON.parse(localStorage.getItem(STORE) ?? 'null');
        if (Array.isArray(v)) all = v.filter((k): k is Kept => !!k && typeof k === 'object' && typeof k.of === 'string' && typeof k.tree === 'string'
            && typeof k.key === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(k.key) && typeof k.at === 'number');
    } catch { /* a page without a store: its memory */ }
    const now = Date.now();
    return all.filter(k => k.at <= now && now - k.at < (k.adds ? DEVICE_ASK_KEEP_MS : DEVICE_ASK_SOON_MS));
}

function write(all: Kept[]): void {
    memory = all.slice(-MAX_KEPT);
    try {
        if (memory.length) localStorage.setItem(STORE, JSON.stringify(memory));
        else localStorage.removeItem(STORE);
    } catch { /* kept in the page alone */ }
}

/** 16 random bytes as hex (an address without https has no randomUUID). */
function newKey(): string {
    return [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** A short mark of a request (cyrb53, twice): the words themselves are not kept. Two alike by chance: 400 `ask.other`. */
function markOf(text: string): string {
    const one = (seed: number): string => {
        let a = 0xdeadbeef ^ seed;
        let b = 0x41c6ce57 ^ seed;
        for (let i = 0; i < text.length; i++) {
            const c = text.charCodeAt(i);
            a = Math.imul(a ^ c, 2654435761);
            b = Math.imul(b ^ c, 1597334677);
        }
        a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
        b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
        return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
    };
    return `${text.length.toString(36)}.${one(0)}.${one(7)}`;
}

function bodyOf(text: string): Record<string, unknown> {
    try {
        const v: unknown = JSON.parse(text);
        return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
    } catch { return {}; }
}

/** One write on its way under a key. */
export interface DeviceAsk {
    key: string;
    /** Its answer read: a clear one lets the key go; true — nobody can say whether it was done (409 `ask.unknown`). */
    answered(res: Response): Promise<boolean>;
}

/**
 * The key of a write of the research from this device, kept before it goes; null — it goes without one (a gateway
 * that does not take keys, a read, a look before a write, a write that has its own key or needs none).
 */
export function deviceAskFor(method: string, path: string, tree: string, headers: HeadersInit | undefined, body: unknown): DeviceAsk | null {
    if (method.toUpperCase() !== 'POST' || !researchDeviceState()?.actions.includes(DEVICE_ASK)) return null;
    if (body !== undefined && body !== null && typeof body !== 'string') return null;
    if (new Headers(headers).has(DEVICE_ASK_HEADER)) return null;
    const clean = path.replace(/^\/+/, '');
    const text = body ?? '';
    const said = bodyOf(text);
    const action = deviceActionOfBridgeWrite('POST', clean, false, text);
    if (!action || !ASKED.has(action) || said.dry === true || said.do === 'preview' || /^directions\/preview(?:\?|$)/.test(clean)) return null;
    const adds = action === 'agent-task' || action === 'list-task' || action === 'hypothesis-argue' || action === 'direction-new'
        || (clean.split('?')[0] === `waiting/${WAITING_DELETED_ID}` && said.do === 'undo');
    const of = markOf(`${tree}\n${clean}\n${text}`);
    const all = read();
    let kept = all.find(k => k.of === of);
    if (!kept) {
        kept = { of, tree, key: newKey(), at: Date.now(), adds };
        write([...all, kept]);
    }
    const key = kept.key;
    return {
        key,
        async answered(res) {
            // 5xx: busy, a bridge that stopped answering — the same thing asked again goes under the same key.
            if (res.status >= 500) return false;
            let code: unknown;
            if (!res.ok) code = bodyOf(await res.clone().text().catch(() => '')).code;
            // The key goes; what the person did before in this research and set a state is settled by what it is now.
            write(read().filter(k => k.key !== key && (k.adds || k.tree !== tree || !res.ok)));
            return code === 'ask.unknown';
        },
    };
}

/** Every key forgotten (the device unpaired; tests). */
export function forgetDeviceAsks(): void {
    write([]);
}
