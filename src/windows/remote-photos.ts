/**
 * The photos of a very large tree that stay in its research (spec 160 K5.2),
 * in the app's other windows. The main window holds the load that asks the
 * research; a window of its own gets only what the tree waits for (`photos-remote`),
 * shows the small pictures through the main window as it reads the pool, and
 * asks the main window for a photo opened here (`photos-want`): it comes with
 * the tree's next version, as any photo that came.
 */

import { IMAGES_STATE_EVENT, imageLoads, pendingFromNotes, resetImageLoads, startImageLoad, type FieldKey, type PendingImageNotes } from '../image-loads.js';
import { remoteThumbSha } from '../image-ref.js';
import { loadImageBlobs } from '../media-pool.js';
import { loadRemoteThumbs } from '../remote-thumbs.js';
import type { StromData, TreeId } from '../types.js';

/** What the open tree waits for and leaves in its research; `offline`: opened while the research did not answer. */
export interface RemotePhotosState {
    notes: PendingImageNotes;
    offline: FieldKey[];
}

/** The state is told to the other windows at most this often (ms). */
const TELL_MS = 200;
/** A photo asked of the main window that does not come: said to be in the research after this (ms). */
export const WANT_WAIT_MS = 60_000;

// ---- Main window ----

/** What to tell the other windows of tree `treeId` now (null: no photo of it stays in the research). */
export function remotePhotosOf(treeId: string | null): RemotePhotosState | null {
    const load = imageLoads.current();
    if (!load || !treeId || load.treeId !== treeId || load.isAborted() || !load.isOnDemand()) return null;
    const entries = load.entries();
    if (!entries.some(e => e.state === 'remote' || e.state === 'pending')) return null;
    return { notes: load.notes(true), offline: entries.filter(e => e.state === 'remote' && e.reason).map(e => e.key) };
}

/** Pooled images and small pictures of photos in the research, for another window. */
export async function blobsForWindow(ids: readonly string[]): Promise<Map<string, Blob | null>> {
    const remote = ids.filter(id => remoteThumbSha(id));
    if (!remote.length) return loadImageBlobs(ids);
    const pooled = ids.filter(id => !remoteThumbSha(id));
    const [a, b] = await Promise.all([pooled.length ? loadImageBlobs(pooled) : new Map<string, Blob | null>(), loadRemoteThumbs(remote)]);
    return new Map([...a, ...b]);
}

/** Calls `tell` when what stays in the research changed; returns the way to stop. */
export function watchRemotePhotos(tell: () => void): () => void {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = '';
    const follow = (): void => {
        timer ??= setTimeout(() => {
            timer = null;
            const load = imageLoads.current();
            const now = !load?.isOnDemand() ? '' : `${load.seq}|${load.entries().map(e => (e.state === 'loaded' ? '' : e.state === 'remote' ? (e.reason ? 'o' : 'r') : 'p')).join('')}`;
            if (now === last) return;
            last = now;
            tell();
        }, TELL_MS);
    };
    window.addEventListener(IMAGES_STATE_EVENT, follow);
    return () => {
        if (timer) clearTimeout(timer);
        window.removeEventListener(IMAGES_STATE_EVENT, follow);
    };
}

// ---- Another window ----

/** The photos in the research as this window shows them; `want` asks the main window for those opened here. */
export class WindowRemotePhotos {
    private state: { treeId: TreeId; remote: RemotePhotosState } | null = null;
    private readonly timers = new Map<FieldKey, ReturnType<typeof setTimeout>>();

    constructor(private readonly dataOf: () => StromData, private readonly want: (treeId: TreeId, keys: FieldKey[]) => void) {}

    /** The main window told what stays in the research (null: nothing does). */
    told(treeId: TreeId, remote: RemotePhotosState | null): void {
        this.state = remote ? { treeId, remote } : null;
        for (const key of remote?.offline ?? []) this.forget(key);
        this.apply(treeId);
    }

    /** The window's tree is `treeId` with its data now: what it still waits for is shown by small pictures. */
    apply(treeId: TreeId | null): void {
        const mine = this.state && this.state.treeId === treeId ? this.state : null;
        const pending = mine ? pendingFromNotes(this.dataOf(), mine.remote.notes) : [];
        if (!mine || !pending.length) {
            for (const key of [...this.timers.keys()]) this.forget(key);
            if (imageLoads.current()) resetImageLoads();
            return;
        }
        const q = startImageLoad({
            treeId: mine.treeId,
            url: '',
            pending,
            onDemand: true,
            askElsewhere: keys => this.ask(mine.treeId, keys),
            deps: {
                fetch: { fetch: () => Promise.reject(new Error('asked through the main window')) } as never,
                currentTreeId: () => mine.treeId,
                write: () => [],
                store: () => undefined,
                emit: (type, detail) => { window.dispatchEvent(new CustomEvent(type, { detail })); },
            },
        });
        if (!q) return;
        const waits = new Set(pending.map(p => p.key));
        for (const key of [...this.timers.keys()]) if (!waits.has(key)) this.forget(key);
        q.markAsked([...this.timers.keys()], mine.remote.offline);
    }

    private ask(treeId: TreeId, keys: FieldKey[]): void {
        for (const key of keys) {
            this.forget(key);
            this.timers.set(key, setTimeout(() => {
                this.timers.delete(key);
                imageLoads.current()?.markAsked([], [key]);
            }, WANT_WAIT_MS));
        }
        this.want(treeId, keys);
    }

    private forget(key: FieldKey): void {
        const t = this.timers.get(key);
        if (t) clearTimeout(t);
        this.timers.delete(key);
    }
}
