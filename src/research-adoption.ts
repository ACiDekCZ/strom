/**
 * How far the research is with taking a tree over (`POST /adopt`). A tree of
 * tens of thousands of people takes it longer than the app waits for the
 * answer: it says `202 {tree, pending: true}` and writes on. Until it is done
 * its version has nobody in it, so the app loads nothing and asks here.
 *
 * What its bridge says without any word of the adoption in `/status` (Strom
 * Research 1.40 to 1.49.0-beta.8): `GET /adopt` is 410 `{adopted, tree}` once
 * the tree is in, the offer (200) until then, 404 when it waits for nothing;
 * `GET /surnames` is 503 `research.busy` while the tree is being written. A
 * later one may say it in `/status` (`adoption: {state, done?, total?}`).
 */

import { normalizeResearchId } from './research-link.js';

export type AdoptionState =
    /** Written there: its version is the tree. */
    | { state: 'done'; tree: string | null }
    /** Being written (how far, when it says). */
    | { state: 'running'; done?: number; total?: number }
    /** It ended and the tree is not there. */
    | { state: 'failed' }
    /** It waits for the tree and nothing is being written. */
    | { state: 'idle' }
    /** It waits for the tree; whether it writes is not said. */
    | { state: 'unknown' }
    /** Its bridge does not answer. */
    | { state: 'unreached' };

/** Asks an address of the bridge (fetchWithTimeout, without what the app adds). */
export type AdoptionAsk = (url: string) => Promise<Response>;

async function bodyOf(res: Response): Promise<Record<string, unknown>> {
    try {
        const v = await res.json() as unknown;
        return v && typeof v === 'object' ? v as Record<string, unknown> : {};
    } catch {
        return {};
    }
}

const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined);

/** Whether `GET /adopt` says the tree is in (410): its tree's id, null when not named; undefined: it does not. */
async function adoptedTree(res: Response): Promise<string | null | undefined> {
    if (res.status !== 410) return undefined;
    const body = await bodyOf(res);
    return body.adopted === false ? undefined : normalizeResearchId(body.tree);
}

/** How the adoption at the bridge `base` stands now. Never throws. */
export async function askAdoption(base: string, ask: AdoptionAsk): Promise<AdoptionState> {
    try {
        const offer = await ask(`${base}/adopt`);
        const done = await adoptedTree(offer);
        if (done !== undefined) return { state: 'done', tree: done };
        if (offer.status >= 500) return { state: offer.status === 503 ? 'running' : 'unreached' };
        const res = await ask(`${base}/status`);
        // Neither says anything: no bridge of that research (any more).
        if (!offer.ok && !res.ok) return { state: 'unreached' };
        const status = res.ok ? await bodyOf(res) : {};
        const said = status.adoption && typeof status.adoption === 'object' ? status.adoption as Record<string, unknown> : null;
        const tree = status.tree && typeof status.tree === 'object' ? (status.tree as Record<string, unknown>).id : null;
        if (said?.state === 'done') return { state: 'done', tree: normalizeResearchId(tree) };
        if (said?.state === 'failed') return { state: 'failed' };
        if (said?.state === 'running') {
            const at = count(said.done), total = count(said.total);
            return { state: 'running', ...(at !== undefined ? { done: at } : {}), ...(total ? { total } : {}) };
        }
        if (!offer.ok && (count(status.persons) ?? 0) > 0) return { state: 'done', tree: normalizeResearchId(tree) };
        const busy = await ask(`${base}/surnames`);
        if (busy.status === 503) return { state: 'running' };
        // It waits for no tree any more, has nobody and writes nothing: the hand-over was given up.
        if (!offer.ok) return count(status.persons) === 0 ? { state: 'failed' } : { state: 'unknown' };
        if (!busy.ok) return { state: 'unknown' };
        // Not writing: done between the two asks, or over without the tree.
        const again = await adoptedTree(await ask(`${base}/adopt`));
        return again !== undefined ? { state: 'done', tree: again } : { state: 'idle' };
    } catch {
        return { state: 'unreached' };
    }
}

/** The end of an adoption waited for. `gone`: the bridge does not answer any more, what became of it is not known. */
export type AdoptionEnd = { end: 'done'; tree: string | null } | { end: 'failed' } | { end: 'gone' };

/** Asked this often, and less often once it takes minutes. */
const ASK_EVERY_MS = 2000;
const ASK_LATER_MS = 5000;
const LATER_AFTER_MS = 60_000;
/** A bridge silent this long is gone (the computer asleep a moment, or busy, is not). */
export const ADOPTION_GONE_MS = 30_000;
/** "Nothing is being written" has to be said this many times in a row: the writing may be just about to begin or end. */
const IDLE_TIMES = 3;
/** A research that does not say whether it writes is waited for this long. */
const UNKNOWN_MS = 30 * 60_000;

export interface AwaitAdoptionOpts {
    ask: AdoptionAsk;
    /** How far it is, when the research says. */
    progress?: (done: number, total: number | undefined) => void;
    pause?: (ms: number) => Promise<void>;
    now?: () => number;
}

/** Wait until the research at `base` has the tree, or it is sure it will not: however long it writes, never given up while it does. */
export async function awaitAdoption(base: string, opts: AwaitAdoptionOpts): Promise<AdoptionEnd> {
    const pause = opts.pause ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
    const now = opts.now ?? Date.now;
    const startedAt = now();
    let idle = 0;
    let silentSince: number | null = null;
    for (;;) {
        const askedAt = now();
        const at = await askAdoption(base, opts.ask);
        if (at.state === 'done') return { end: 'done', tree: at.tree };
        if (at.state === 'failed') return { end: 'failed' };
        idle = at.state === 'idle' ? idle + 1 : 0;
        if (idle >= IDLE_TIMES) return { end: 'failed' };
        if (at.state === 'unreached') {
            silentSince ??= askedAt;
            if (now() - silentSince >= ADOPTION_GONE_MS) return { end: 'gone' };
        } else silentSince = null;
        if (at.state === 'unknown' && now() - startedAt >= UNKNOWN_MS) return { end: 'gone' };
        if (at.state === 'running' && at.done !== undefined) opts.progress?.(at.done, at.total);
        await pause(now() - startedAt >= LATER_AFTER_MS ? ASK_LATER_MS : ASK_EVERY_MS);
    }
}
