import { parseLoopbackUrl, parseShowcaseBridge } from './research-link.js';

/**
 * Waiting for the research's tree (`GET <token>/tree.ged`) without giving up while its bridge still makes it (K071).
 *
 * A large research on a slow computer makes its file for minutes (its excerpts cut, its images put in). A bridge
 * with the feature `ged.building` (Strom Research after 1.42) says so: `GET <token>/ged.state` answers at once whether a
 * tree for the app is being made. While the tree is asked, that state is asked every few seconds, and the time limit
 * counts only silence: each "still making it" (and each part of the file that comes) starts it again. When it runs out
 * all the same, the tree is asked once more by itself: the bridge makes on meanwhile and gives a finished file at once
 * (its `ETag` asked with, a 304). An older bridge (no feature, a 404, a device whose gateway does not carry the state)
 * gives no word: the limit counts the whole ask as before, and the one more ask holds there too.
 */

/** The bridge tells whether it makes a tree for the app (`GET <token>/ged.state`, the event `ged`; Strom Research after 1.42). */
export const GED_BUILDING_FEATURE = 'ged.building';

/** How long the tree is waited for with no word from the bridge (neither "still making it" nor a part of the file). */
export const TREE_GED_SILENCE_MS = 120_000;

/** How often the bridge is asked whether it still makes the tree. */
export const GED_STATE_POLL_MS = 5_000;

/** How many times the tree is asked in all when the silence runs out (the first ask and one more by itself). */
export const TREE_GED_ASKS = 2;

/** Whether the bridge says when it makes the tree (`ged.building` in its features). */
export function bridgeTellsBuilding(features: readonly string[] | null | undefined): boolean {
    return !!features?.includes(GED_BUILDING_FEATURE);
}

/** What the bridge says of the tree it makes (`GET <token>/ged.state`). */
export interface GedState {
    /** A tree for the app is being made (or an ask waits for the commits to stop). */
    building: boolean;
    /** `waiting`: the ask waits for the agent to stop writing; `making`: the file is being made. */
    phase?: 'waiting' | 'making';
    /** How long it has been at it (ms). */
    ms?: number;
}

/** The answer of `ged.state` read defensively (null: not such an answer). */
export function readGedState(json: unknown): GedState | null {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
    const o = json as Record<string, unknown>;
    if (typeof o.building !== 'boolean') return null;
    if (!o.building) return { building: false };
    const phase = o.phase === 'waiting' || o.phase === 'making' ? o.phase : undefined;
    const ms = typeof o.ms === 'number' && Number.isFinite(o.ms) && o.ms >= 0 ? o.ms : undefined;
    return { building: true, ...(phase ? { phase } : {}), ...(ms !== undefined ? { ms } : {}) };
}

/**
 * The tree was not had: the bridge said nothing for `silentMs`, on each of the asks (`asks`). Named as a time
 * limit (`TimeoutError`), so every place that says a time limit says it.
 */
export class TreeSilentError extends Error {
    override readonly name = 'TimeoutError';
    constructor(readonly silentMs: number, readonly asks: number) {
        super(`No word from the research for ${Math.round(silentMs / 1000)} s (${asks} asks)`);
    }
}

/** A read of `ged.state`: the state, nothing this time (busy, an error), or no such route on this bridge. */
export type GedStateRead = GedState | null | 'unsupported';

export interface TreeWaitOpts {
    /** Asks the bridge's state (null: the bridge gives no word — the limit counts the whole ask). */
    readState?: ((signal: AbortSignal) => Promise<GedStateRead>) | null;
    /** The person's Cancel: the ask ends, never asked again. */
    signal?: AbortSignal;
    /** Each word that the bridge still makes the tree. */
    onState?(state: GedState): void;
    /** Each ask that starts again by itself (after the silence of the one before). */
    onAgain?(ask: number): void;
    silenceMs?: number;
    pollMs?: number;
    asks?: number;
}

/**
 * Run `ask` (the tree's request and the reading of its body) under a limit on silence, once more by itself when
 * it runs out. `ask` gets the signal that ends it (the silence, the person's Cancel) and `alive`, to call on each
 * part of the file that comes. Its own errors go out as they are (an error is no silence: no ask again).
 */
export async function waitForTree<T>(ask: (signal: AbortSignal, alive: () => void) => Promise<T>, opts: TreeWaitOpts = {}): Promise<T> {
    const silenceMs = opts.silenceMs ?? TREE_GED_SILENCE_MS;
    const pollMs = opts.pollMs ?? GED_STATE_POLL_MS;
    const asks = Math.max(1, opts.asks ?? TREE_GED_ASKS);
    let readState = opts.readState ?? null;
    for (let n = 1; ; n++) {
        if (opts.signal?.aborted) throw abortError();
        if (n > 1) opts.onAgain?.(n);
        const ctl = new AbortController();
        let silent = false;
        let ended = false;
        let limit: ReturnType<typeof setTimeout> | null = null;
        let poll: ReturnType<typeof setTimeout> | null = null;
        const arm = (): void => {
            if (ended) return;
            if (limit) clearTimeout(limit);
            limit = setTimeout(() => {
                silent = true;
                ctl.abort();
            }, silenceMs);
        };
        const cancel = (): void => ctl.abort();
        opts.signal?.addEventListener('abort', cancel, { once: true });
        const ask1 = async (): Promise<void> => {
            poll = null;
            if (ended || !readState) return;
            let got: GedStateRead = null;
            try {
                got = await readState(ctl.signal);
            } catch {
                got = null;
            }
            if (ended) return;
            if (got === 'unsupported') {
                // No such route here (an older bridge, a gateway that does not carry it): no word to wait for.
                readState = null;
                return;
            }
            if (got?.building) {
                arm();
                opts.onState?.(got);
            }
            poll = setTimeout(() => void ask1(), pollMs);
        };
        arm();
        if (readState) poll = setTimeout(() => void ask1(), pollMs);
        try {
            return await ask(ctl.signal, arm);
        } catch (err) {
            if (opts.signal?.aborted) throw err;
            if (!silent) throw err;
            if (n >= asks) throw new TreeSilentError(silenceMs, n);
        } finally {
            ended = true;
            if (limit) clearTimeout(limit);
            if (poll) clearTimeout(poll);
            opts.signal?.removeEventListener('abort', cancel);
        }
    }
}

function abortError(): Error {
    try {
        return new DOMException('Cancelled', 'AbortError');
    } catch {
        const e = new Error('Cancelled');
        e.name = 'AbortError';
        return e;
    }
}

// ==================== WHICH BRIDGE GIVES THE WORD ====================

/** The features of each bridge on this computer by its base (`…/<token>`), as its last status said them. */
const featuresByBase = new Map<string, readonly string[]>();

/** A bridge's status was read (`base`: its address without `/status`): what it says of the tree is known. */
export function noteBridgeFeatures(base: string, features: readonly string[] | null | undefined): void {
    const key = base.replace(/\/+$/, '');
    featuresByBase.delete(key);
    if (!features) return;
    // A few bridges at most (an old one goes first).
    while (featuresByBase.size >= 8) featuresByBase.delete(featuresByBase.keys().next().value!);
    featuresByBase.set(key, [...features]);
}

/**
 * The address that says whether the bridge of `ged` (its `…/tree.ged`, any query) makes the tree, or null: not a
 * bridge on this computer (a device's gateway does not carry it, a showcase has no bridge), or one whose status did
 * not announce `ged.building`.
 */
export function gedStateUrlOf(ged: string): string | null {
    if (parseShowcaseBridge(ged)) return null;
    const url = parseLoopbackUrl(ged);
    if (!url || !/\/tree\.ged$/.test(url.pathname)) return null;
    const base = `${url.origin}${url.pathname.replace(/\/tree\.ged$/, '')}`;
    return bridgeTellsBuilding(featuresByBase.get(base)) ? `${base}/ged.state` : null;
}
