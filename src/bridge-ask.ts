/**
 * Asking a research's bridge for its status without mistaking a slow one for
 * a stuck one. A big research takes seconds to say its status: one ask is on
 * its way at a time (a later caller waits for that one), the ask itself may
 * take up to BRIDGE_ANSWER_MS, and a caller in a hurry goes on with what was
 * last known. Only several asks in a row without an answer in time count as
 * "not responding".
 */

/** How long one ask of a bridge's status may take (a big research needs seconds). */
export const BRIDGE_ANSWER_MS = 15_000;

/** Asks in a row without an answer in time before the bridge counts as not responding. */
export const HUNG_AFTER_TIMEOUTS = 3;

/** How an ask of the bridge ended: any answer (also 4xx/503), no answer in time, or no connection at all. */
export type BridgeAskOutcome = 'answer' | 'timeout' | 'error';

/**
 * What an ask's end means: `strikes` — asks in a row without an answer in time
 * now; `hung` — that many that the bridge counts as not responding; `keepLast`
 * — a slow answer, not a stuck bridge: what it said last stands.
 */
export function tallyBridgeAsk(strikes: number, outcome: BridgeAskOutcome): { strikes: number; hung: boolean; keepLast: boolean } {
    if (outcome !== 'timeout') return { strikes: 0, hung: false, keepLast: false };
    const now = strikes + 1;
    const hung = now >= HUNG_AFTER_TIMEOUTS;
    return { strikes: now, hung, keepLast: !hung };
}

/** How long the bridge's root has to answer: it computes nothing. */
const ROOT_ANSWER_MS = 4000;

/**
 * A bridge whose status does not come: does its process answer at all? Its root
 * needs no state, so any answer there (also 4xx, an opaque one) means it only
 * works long on its status: busy, not stuck, and never told to be ended (B091).
 */
export async function bridgeAlive(base: string): Promise<boolean> {
    let root: string;
    try {
        const url = new URL(base);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
        root = `${url.origin}/`;
    } catch {
        return false;
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ROOT_ANSWER_MS);
    try {
        await fetch(root, { mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: ctl.signal });
        return true;
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}

const flights = new Map<string, Promise<unknown>>();

/** One ask per key at a time: while one is on its way, a later caller gets that one. */
export function askOnce<T>(key: string, start: () => Promise<T>): Promise<T> {
    const on = flights.get(key) as Promise<T> | undefined;
    if (on) return on;
    const p: Promise<T> = start().finally(() => {
        if (flights.get(key) === p) flights.delete(key);
    });
    flights.set(key, p);
    return p;
}

/** Is an ask with this key on its way now? */
export function askOnTheWay(key: string): boolean {
    return flights.has(key);
}

/** Wait for `p` at most `ms`: its value, or `done: false` (it goes on by itself). */
export async function waitAtMost<T>(p: Promise<T>, ms: number): Promise<{ done: true; value: T } | { done: false }> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const late = new Promise<{ done: false }>(resolve => { timer = setTimeout(() => resolve({ done: false }), ms); });
    try {
        return await Promise.race([p.then(value => ({ done: true as const, value })), late]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/**
 * A 503 `research.busy` of the status (`/status`, `/status/<part>`): the research
 * runs but has not worked out its state in time (the first ask after its start, a
 * change of who is at work). Not "not running" and not a strike towards "not
 * responding": what it said last stands, asked again after its Retry-After.
 */
export class BridgeStatusBusy extends Error {
    constructor(readonly retryMs: number) {
        super('research.busy');
        this.name = 'BridgeStatusBusy';
    }
}

/** Retry-After (or the body's `retry`) in seconds as ms, between 1 s and 30 s; 5 s when neither says anything usable. */
function busyRetryMs(header: string | null, retry: unknown): number {
    for (const v of [header, retry]) {
        const n = Number(v);
        if (v !== null && v !== undefined && v !== '' && Number.isFinite(n) && n > 0) return Math.min(30_000, Math.max(1000, n * 1000));
    }
    return 5000;
}

/**
 * A status answer that says `research.busy` (503 with that code): its BridgeStatusBusy,
 * null for any other answer (another 503 stays as it was).
 */
export async function statusBusyOf(res: Response): Promise<BridgeStatusBusy | null> {
    if (res.status !== 503) return null;
    let body: unknown = null;
    try { body = await res.clone().json(); } catch { /* not JSON: not research.busy */ }
    const r = body && typeof body === 'object' ? body as { code?: unknown; retry?: unknown } : null;
    if (r?.code !== 'research.busy') return null;
    return new BridgeStatusBusy(busyRetryMs(res.headers.get('Retry-After'), r.retry));
}

/**
 * The first contact from a link the research opened (?live=, ?send=): a research
 * still working out its state answers busy (after 13 s, research 1.42) — asked
 * again after its Retry-After until `ms` is up, `onBusy` told at each such answer.
 * `ask` gets the time left. Any other failure, and busy still at the end, throw.
 */
export async function askWhileBusy<T>(ask: (ms: number) => Promise<T>, ms: number, onBusy?: (busy: BridgeStatusBusy) => void): Promise<T> {
    const until = Date.now() + ms;
    for (;;) {
        try {
            return await ask(Math.max(1000, until - Date.now()));
        } catch (err) {
            if (!(err instanceof BridgeStatusBusy) || until - Date.now() <= err.retryMs) throw err;
            onBusy?.(err);
            await new Promise<void>(resolve => setTimeout(resolve, err.retryMs));
        }
    }
}
