/**
 * The small pictures of images that stay in the research (a very large tree
 * joined to it, spec 160 K5.2): what the cards, lists and tiles show for a
 * photo the tree only waits for (image-loads.ts, state `remote`).
 *
 * A small picture is only ever shown. It has a key of its own in the media
 * store (`r:` and the hash of the original), no reference of the image pool
 * and no place in the tree's data, so no save, send, copy or export can take
 * it for the photo. It stays in this browser between visits (a tree opened
 * without its research keeps its faces, K5.4) and goes when no tree waits
 * for its original any more (dropUnneededRemoteThumbs).
 *
 * Asked for only as places come on screen: a few at a time, those asked for
 * last first, and none that went off screen before its turn.
 *
 * The same queue brings the pictures of houses without a portrait of their
 * own (setHouseThumbSource, spec 145 T38): one by one from the bridge's
 * previews of its files (`/images` knows only the files of the tree), and
 * never kept here.
 */

import { remoteThumbSha } from './image-ref.js';
import { REMOTE_THUMB_BATCH, REMOTE_THUMB_LARGE_PX, fetchThumbBatch, type ImageFetchDeps, type ImageRef } from './research-image-refs.js';
import { StorageManager } from './storage.js';

/** The key of a small picture in the media store: this and the hash of its original. */
export const REMOTE_THUMB_PREFIX = 'r:';
/** Asks for small pictures side by side. */
export const REMOTE_THUMB_ASKS = 2;
/** What places come on screen within this time is asked for together (ms). */
const GATHER_MS = 25;
/** The bridge still makes some of them: asked again after this (ms), at most so many times. */
const MORE_MS = 700;
const MORE_TIMES = 12;

/** Where small pictures come from: the research of the open tree. */
export interface RemoteThumbSource {
    /** The bridge's `<token>/images` ('' while it cannot be reached). */
    url(): string;
    deps: ImageFetchDeps;
    /** The image of that hash the open tree waits for (null: none does). */
    refOf(sha: string): ImageRef | null;
    /** Images the bridge says it lacks: it makes the tree's file anew first; true: worth asking again. */
    renew?(): Promise<boolean>;
}

/** What a house's picture asked for gave: the picture; `later` the bridge is busy; `down` no answer; `none` it cannot be had. */
export type HouseThumbAnswer = Blob | 'later' | 'down' | 'none';

/** Where the pictures of houses without a portrait come from: the research of the open tree. */
export interface HouseThumbSource {
    /** A picture of a house in the research has this hash. */
    has(sha: string): boolean;
    fetch(sha: string): Promise<HouseThumbAnswer>;
}

interface StoredThumb {
    mime: string;
    bytes: ArrayBuffer;
}

interface Wanted {
    sha: string;
    /** Still to be shown (else it is not asked for). */
    wanted: () => boolean;
    done: ((blob: Blob | null) => void)[];
    tries: number;
    /** One request of a house's picture got no answer: asked once more. */
    lost?: boolean;
}

let source: RemoteThumbSource | null = null;
let houses: HouseThumbSource | null = null;
let queue: Wanted[] = [];
const waiting = new Map<string, Wanted>();
let running = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Hashes the research does not have (this source, after a new file). */
const absent = new Set<string>();
/** Bumped with every source: an answer of an earlier one is kept, its failure says nothing of this one. */
let turn = 0;

/** Small pictures are asked of `s` from now on (null: only those kept here are shown). */
export function setRemoteThumbSource(s: RemoteThumbSource | null): void {
    source = s;
    turn++;
    absent.clear();
}

/** The pictures of houses without a portrait are asked of `s` from now on (null: none). */
export function setHouseThumbSource(s: HouseThumbSource | null): void {
    houses = s;
}

/** Diagnostics, tests: nothing asked or waited for any more. */
export function resetRemoteThumbs(): void {
    setRemoteThumbSource(null);
    setHouseThumbSource(null);
    if (timer) clearTimeout(timer);
    timer = null;
    for (const w of waiting.values()) for (const fn of w.done) fn(null);
    waiting.clear();
    queue = [];
}

/** The small picture of key `s:<hash>`: kept here, else asked for; null when it cannot be had now. */
export async function loadRemoteThumb(key: string, wanted: () => boolean = () => true): Promise<Blob | null> {
    return (await loadRemoteThumbs([key], wanted)).get(key) ?? null;
}

/** loadRemoteThumb for several keys, those kept here read in one transaction. */
export async function loadRemoteThumbs(keys: readonly string[], wanted: () => boolean = () => true): Promise<Map<string, Blob | null>> {
    const out = new Map<string, Blob | null>();
    const shas = new Map<string, string>();
    for (const key of keys) {
        const sha = remoteThumbSha(key);
        if (sha) shas.set(key, sha);
        out.set(key, null);
    }
    let kept = new Map<string, StoredThumb | null>();
    try {
        kept = await StorageManager.getMany<StoredThumb>('media', [...shas.values()].map(s => REMOTE_THUMB_PREFIX + s));
    } catch { /* no storage: asked for */ }
    await Promise.all([...shas].map(async ([key, sha]) => {
        const rec = kept.get(REMOTE_THUMB_PREFIX + sha);
        out.set(key, rec?.bytes ? new Blob([rec.bytes], { type: rec.mime }) : await ask(sha, wanted));
    }));
    return out;
}

/**
 * The larger small picture of an image that stays in the research (one place at a time: a portrait its usual one is
 * too small for), never kept here; null: not to be had now. Not the photo itself: that comes once it is opened.
 */
export async function loadLargeRemoteThumb(sha: string, wanted: () => boolean = () => true): Promise<Blob | null> {
    for (let tries = 0; tries <= MORE_TIMES; tries++) {
        const from = source;
        const url = from?.url() ?? '';
        const ref = url && wanted() ? from!.refOf(sha) : null;
        if (!ref) return null;
        const got = await fetchThumbBatch(url, [ref], from!.deps, undefined, REMOTE_THUMB_LARGE_PX).catch(() => null);
        const t = got?.thumbs[0];
        if (t) return new Blob([t.bytes.slice().buffer as ArrayBuffer], { type: t.mime });
        if (!got?.more.length) return null;
        await new Promise(resolve => setTimeout(resolve, MORE_MS));
    }
    return null;
}

function ask(sha: string, wanted: () => boolean): Promise<Blob | null> {
    if ((!source?.url() || absent.has(sha)) && !houses?.has(sha)) return Promise.resolve(null);
    return new Promise((resolve) => {
        const known = waiting.get(sha);
        if (known) {
            known.done.push(resolve);
            const before = known.wanted;
            known.wanted = () => before() || wanted();
            return;
        }
        const w: Wanted = { sha, wanted, done: [resolve], tries: 0 };
        waiting.set(sha, w);
        queue.push(w);
        gather();
    });
}

function gather(ms = GATHER_MS): void {
    timer ??= setTimeout(() => {
        timer = null;
        pump();
    }, ms);
}

function finish(w: Wanted, blob: Blob | null): void {
    waiting.delete(w.sha);
    for (const fn of w.done) fn(blob);
}

function pump(): void {
    while (running < REMOTE_THUMB_ASKS && queue.length) {
        const from = source;
        const url = from?.url() ?? '';
        const batch: Wanted[] = [];
        const refs: ImageRef[] = [];
        // Those that came on screen last first.
        while (queue.length && batch.length < REMOTE_THUMB_BATCH) {
            const w = queue.pop()!;
            const wanted = w.wanted();
            const ref = url && wanted && !absent.has(w.sha) ? from!.refOf(w.sha) : null;
            if (!ref && wanted && houses?.has(w.sha)) {
                // A house's picture goes alone; the photos gathered before it first.
                if (batch.length) { queue.push(w); break; }
                running++;
                void askHouse(houses, w).finally(() => {
                    running--;
                    pump();
                });
                if (running >= REMOTE_THUMB_ASKS) return;
                continue;
            }
            if (!ref) {
                finish(w, null);
                continue;
            }
            batch.push(w);
            refs.push(ref);
        }
        if (!batch.length) return;
        running++;
        void askBatch(from!, url, batch, refs).finally(() => {
            running--;
            pump();
        });
    }
}

async function askHouse(from: HouseThumbSource, w: Wanted): Promise<void> {
    const got = await from.fetch(w.sha).catch(() => 'down' as const);
    // Not made yet; or the one request was lost (a phone away from its network for a moment): once more, not only with
    // the research's next status.
    if ((got === 'later' && w.tries++ < MORE_TIMES) || (got === 'down' && !w.lost)) {
        if (got === 'down') w.lost = true;
        queue.unshift(w);
        await new Promise(resolve => setTimeout(resolve, MORE_MS));
        return;
    }
    finish(w, typeof got === 'string' ? null : got);
}

async function askBatch(from: RemoteThumbSource, url: string, batch: readonly Wanted[], refs: readonly ImageRef[]): Promise<void> {
    const at = turn;
    const left = new Map(batch.map(w => [w.sha, w]));
    try {
        const got = await fetchThumbBatch(url, refs, from.deps);
        const stored: [string, StoredThumb][] = [];
        for (const t of got.thumbs) {
            const w = left.get(t.sha);
            if (!w) continue;
            left.delete(t.sha);
            const bytes = t.bytes.slice().buffer as ArrayBuffer;
            stored.push([REMOTE_THUMB_PREFIX + t.sha, { mime: t.mime, bytes }]);
            finish(w, new Blob([bytes], { type: t.mime }));
        }
        void keep(stored);
        const missing = got.missing.map(s => left.get(s)).filter((w): w is Wanted => !!w);
        const again = missing.length && at === turn && from.renew && missing.some(w => w.tries < 1) ? await from.renew().catch(() => false) : false;
        for (const w of missing) {
            if (again && w.tries++ < 1) continue;
            left.delete(w.sha);
            if (at === turn) absent.add(w.sha);
            finish(w, null);
        }
        // Not made yet (or missing before the new file): asked again, after those that came on screen meanwhile.
        const later = [...left.values()].filter(w => w.tries++ < MORE_TIMES);
        for (const w of later) left.delete(w.sha);
        if (later.length) {
            queue.unshift(...later);
            await new Promise(resolve => setTimeout(resolve, got.thumbs.length || again ? 0 : MORE_MS));
        }
    } catch {
        // The research does not answer: said by nothing here, the places stay as they are until it does (refillRemoteThumbs).
    }
    for (const w of left.values()) finish(w, null);
}

async function keep(list: readonly [string, StoredThumb][]): Promise<void> {
    try {
        await Promise.all(list.map(([key, rec]) => StorageManager.set('media', key, rec)));
    } catch (err) {
        console.warn('Small pictures could not be kept', err);
    }
}

/** Remove the small pictures no tree waits with (`needed`: the hashes trees wait for); null: all of them (encryption turned on). */
export async function dropUnneededRemoteThumbs(needed: ReadonlySet<string> | null): Promise<number> {
    let removed = 0;
    for (const key of await StorageManager.keys('media')) {
        if (!key.startsWith(REMOTE_THUMB_PREFIX) || needed?.has(key.slice(REMOTE_THUMB_PREFIX.length))) continue;
        await StorageManager.delete('media', key);
        removed++;
    }
    return removed;
}
