/**
 * The previews of the open tree's portraits made in the background (spec 159
 * U4, image-thumb.ts): a tree stored before previews existed, or one whose
 * photos just came, gets them a few seconds after it opened (or after its
 * photos came), one at a time, while no load of images runs. Each preview
 * is stored once; the next time the tree opens nothing is left to make.
 */

import { DataManager } from '../data.js';
import { imageLoads, IMAGES_ARRIVED_EVENT } from '../image-loads.js';
import { poolIdOf, previewRef } from '../image-ref.js';
import { imageMetaOf } from '../image-meta.js';
import { startPreviewBackfill } from '../image-thumb.js';

/** Quiet time after the tree opened, changed or its photos came before the backfill starts (ms). */
const START_AFTER_MS = 5000;

let timer: ReturnType<typeof setTimeout> | null = null;
let lastKey = '';

/** The pooled portraits of `persons` that are shown from a preview (image-ref.ts previewRef). */
export function portraitsNeedingPreview(persons: Iterable<{ photo?: string }>): string[] {
    const out: string[] = [];
    for (const p of persons) {
        const photo = p.photo;
        const id = photo ? poolIdOf(photo) : null;
        if (!id || previewRef(photo!, imageMetaOf(id)) === photo) continue;
        out.push(id);
    }
    return out;
}

function run(): void {
    timer = null;
    if (DataManager.isViewMode()) return;
    const ids = portraitsNeedingPreview(Object.values(DataManager.getData().persons));
    const key = `${DataManager.getCurrentTreeId() ?? ''}|${ids.length}|${ids.join(',')}`;
    // The same portraits as the last run: nothing new to make.
    if (key === lastKey) return;
    lastKey = key;
    void startPreviewBackfill(ids, () => imageLoads.snapshot().phase === 'running', 0);
}

function kick(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(run, START_AFTER_MS);
}

/** Start the backfill after each opening of a tree, a change of its data and a load of its photos (the main window only). */
export function wirePreviewBackfill(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('strom:tree-switched', kick);
    window.addEventListener('strom:data-changed', kick);
    window.addEventListener(IMAGES_ARRIVED_EVENT, kick);
    kick();
}
