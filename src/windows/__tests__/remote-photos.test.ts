/**
 * The photos that stay in the research, in another window (spec 160 K5.2):
 * shown by small pictures, asked of the main window when opened, never in
 * the window's tree data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WindowRemotePhotos, WANT_WAIT_MS, remotePhotosOf } from '../remote-photos.js';
import { imageLoads, resetImageLoads, startImageLoad, type FieldKey, type ImageLoadDeps, type PendingImage } from '../../image-loads.js';
import { shownPhoto } from '../../ui/image-slot.js';
import type { PersonId, StromData, TreeId } from '../../types.js';

const TREE = 'tree_windows' as TreeId;
const SHA = 'ab'.repeat(32);
const KEY = 'person:p1:photo' as FieldKey;
const data = (photo?: string): StromData => ({
    persons: { p1: { id: 'p1', firstName: 'Blažena', lastName: 'Ptáčníková', gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...(photo ? { photo } : {}) } },
    partnerships: {},
} as unknown as StromData);
const pending: PendingImage[] = [{ key: KEY, ref: { sha: SHA, mime: 'image/jpeg', bytes: 1000 }, owner: { personIds: ['p1' as PersonId] } }];
const deps = { fetch: {}, currentTreeId: () => TREE, write: () => [], store: () => undefined, emit: () => undefined } as unknown as ImageLoadDeps;

/** What the main window tells of a load whose photos stay in the research. */
function told() {
    startImageLoad({ treeId: TREE, url: '', pending, deps, onDemand: true });
    const state = remotePhotosOf(TREE)!;
    resetImageLoads();
    return structuredClone(state);
}

describe('photos that stay in the research, in another window', () => {
    beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('window', new EventTarget()); });
    afterEach(() => { resetImageLoads(); vi.useRealTimers(); vi.unstubAllGlobals(); });

    it('the main window tells of them only while they stay in the research', () => {
        expect(remotePhotosOf(TREE)).toBeNull();
        expect(told().notes[KEY]?.ref.sha).toBe(SHA);
    });

    it('a photo is shown by its small picture, asked of the main window when opened, and shown itself once it is in the tree', () => {
        let tree = data();
        const want = vi.fn();
        const w = new WindowRemotePhotos(() => tree, want);
        w.told(TREE, told());
        expect(shownPhoto(KEY, undefined)).toContain(SHA);
        expect(tree.persons['p1' as PersonId].photo).toBeUndefined();

        imageLoads.want([KEY]);
        expect(want).toHaveBeenCalledWith(TREE, [KEY]);
        expect(imageLoads.openState(KEY)).toBe('loading');
        // An unrelated change of the tree: still on its way.
        w.apply(TREE);
        expect(imageLoads.openState(KEY)).toBe('loading');

        tree = data('data:image/jpeg;base64,/9j/AAAA');
        w.apply(TREE);
        expect(imageLoads.current()).toBeNull();
        expect(imageLoads.openState(KEY)).toBeNull();
    });

    it('the research away: said at once when the main window says it, or after a while', () => {
        const w = new WindowRemotePhotos(() => data(), vi.fn());
        const state = told();
        w.told(TREE, state);
        imageLoads.want([KEY]);
        w.told(TREE, { ...state, offline: [KEY] });
        expect(imageLoads.openState(KEY)).toBe('research');
        imageLoads.want([KEY]);
        expect(imageLoads.openState(KEY)).toBe('loading');
        vi.advanceTimersByTime(WANT_WAIT_MS + 1);
        expect(imageLoads.openState(KEY)).toBe('research');
    });

    it('another tree, or nothing left in the research: as without them', () => {
        const w = new WindowRemotePhotos(() => data(), vi.fn());
        w.told(TREE, told());
        w.apply('tree_other' as TreeId);
        expect(imageLoads.current()).toBeNull();
        w.apply(TREE);
        expect(imageLoads.isRemote(KEY)).toBe(true);
        w.told(TREE, null);
        expect(imageLoads.current()).toBeNull();
    });
});
