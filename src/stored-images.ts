/**
 * The photos of a stored tree that is not the open one (spec 160 K5.5): what
 * it lacks stays in its research (TreeMetadata.pendingImages). An output, a
 * copy or a merge of it takes them from there first, by a load beside the
 * app's own (startImageLoadApart).
 *
 * They go into the pool and are named here by their hash; the stored tree is
 * not changed (nor its fingerprint against the research). Whoever reads the
 * tree for the output puts them in (withFetchedImages). Held until the page
 * goes: short references, their files kept from the pool's cleanup.
 */

import {
    pendingFromNotes, startImageLoadApart, withFilledImages,
    type ImageLoadDeps, type ImageLoadEntry, type ImageLoadQueue, type ImageLoadSnapshot, type PendingImage,
} from './image-loads.js';
import { poolIdOf } from './image-ref.js';
import { registerMemoryImages } from './pool-memory.js';
import { DataManager } from './data.js';
import { TreeManager } from './tree-manager.js';
import type { StromData, TreeId } from './types.js';

/** Hash → the image as the trees hold it (a pool reference). */
const fetched = new Map<string, string>();
registerMemoryImages(() => [...fetched.values()].flatMap(url => poolIdOf(url) ?? []));

/** Where the photos of a tree are asked for; null: its research is not known here. */
export interface StoredImagesBridge {
    url: string;
    deps: Pick<ImageLoadDeps, 'fetch' | 'pool' | 'renew'>;
}
const NO_NETWORK: ImageLoadDeps['fetch'] = {
    fetch: () => Promise.reject(new Error('No research known')),
    sha256Hex: () => Promise.resolve(''),
    sleep: () => Promise.resolve(),
};
let bridgeOf: ((treeId: TreeId) => StoredImagesBridge | null) | null = null;

/** The app's network (src/ui/research-ui.ts). */
export function setStoredImagesBridge(fn: typeof bridgeOf): void {
    bridgeOf = fn;
}

/** Which photos an output needs (none given: all). */
export type OnlyImages = (e: ImageLoadEntry) => boolean;

const entryOf = (p: Pick<PendingImage, 'key' | 'ref'> & Partial<Pick<PendingImage, 'owner'>>): ImageLoadEntry =>
    ({ key: p.key, sha: p.ref.sha, state: 'remote', ref: p.ref, hasValue: false, owner: p.owner ?? { personIds: [] } });

/** Does stored tree `treeId` lack photos that were not taken yet? By its notes alone: the tree is not read. */
export function storedImagesMissing(treeId: TreeId, only?: OnlyImages): boolean {
    return Object.entries(TreeManager.getTreeMetadata(treeId)?.pendingImages ?? {})
        .some(([key, n]) => !!n?.ref?.sha && !fetched.has(n.ref.sha) && (!only || only(entryOf({ ...n, key }))));
}

/** `data` of stored tree `treeId` with the photos taken for it; itself left as it is. */
export function withFetchedImages(treeId: TreeId, data: StromData): StromData {
    const notes = TreeManager.getTreeMetadata(treeId)?.pendingImages;
    if (!notes || !fetched.size) return data;
    const fills = pendingFromNotes(data, notes).flatMap(entry => {
        const url = fetched.get(entry.ref.sha);
        return url ? [{ entry, url }] : [];
    });
    return fills.length ? withFilledImages(data, fills).data : data;
}

/** Tree `treeId` as stored, with the photos taken for it. */
export async function storedTreeWithImages(treeId: TreeId): Promise<StromData | null> {
    const data = await TreeManager.getTreeData(treeId);
    return data ? withFetchedImages(treeId, data) : null;
}

/**
 * The photos taken for stored tree `treeId` are stored with it, for one that
 * leaves its research (the open tree has them already). False: not stored.
 */
export async function keepFetchedImages(treeId: TreeId): Promise<boolean> {
    if (!DataManager.getDataFor(treeId)) {
        const data = await TreeManager.getTreeData(treeId);
        if (!data) return false;
        const notes = TreeManager.getTreeMetadata(treeId)?.pendingImages ?? {};
        const whole = withFetchedImages(treeId, data);
        if (whole === data) return true;
        TreeManager.saveTreeData(treeId, whole);
        await TreeManager.flush(treeId);
        // As stored, read back: a photo the save did not land is not here.
        const stored = await TreeManager.getTreeData(treeId);
        const waits = new Set(pendingFromNotes(whole, notes).map(p => p.key));
        const left = stored ? pendingFromNotes(stored, notes).map(p => p.key) : [];
        if (!stored || left.some(key => !waits.has(key))) return false;
        TreeManager.setPendingImages(treeId, left.length ? Object.fromEntries(left.map(key => [key, notes[key]])) : null);
        return true;
    }
    await TreeManager.flush(treeId);
    return true;
}

/** Begin taking the photos stored tree `treeId` lacks; null when it lacks none (or cannot be read). */
export async function loadStoredImages(treeId: TreeId, tell: (s: ImageLoadSnapshot) => void, only?: OnlyImages): Promise<ImageLoadQueue | null> {
    const data = await TreeManager.getTreeData(treeId);
    const pending = data ? pendingFromNotes(data, TreeManager.getTreeMetadata(treeId)?.pendingImages).filter(p => !fetched.has(p.ref.sha) && (!only || only(entryOf(p)))) : [];
    if (!pending.length) return null;
    const bridge = bridgeOf?.(treeId) ?? null;
    return startImageLoadApart({
        treeId,
        url: bridge?.url ?? '',
        pending,
        apart: tell,
        deps: {
            // No research known here: an empty address, nothing is asked (the photos stay "offline").
            ...(bridge?.deps ?? { fetch: NO_NETWORK }),
            currentTreeId: () => treeId,
            write: (_id, fills) => {
                for (const { entry, url } of fills) fetched.set(entry.ref.sha, url);
                return fills.map(f => f.entry.key);
            },
            store: () => undefined,
            emit: () => undefined,
        },
    });
}

/** Tests: nothing taken. */
export function forgetStoredImages(): void {
    fetched.clear();
}
