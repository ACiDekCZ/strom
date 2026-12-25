/**
 * The large portrait of a slideshow's stop (spec 056 §5): cut anew from the
 * picture the person's 256 px portrait was made from (Person.photoSource),
 * with the same frame, so nothing is shown that the portrait does not show.
 * Only where the original has enough pixels; everywhere else the small one is.
 */

import type { PersonId, StromData } from '../types.js';
import { imageBlob } from '../image-src.js';
import { personMediaById } from '../media.js';
import { portraitOutputMatrix, portraitSourceExists, portraitSourcePixels } from '../photo.js';

/** Whether the large portrait is worth drawing: at least this part of its full height without enlarging a pixel. */
const LEAST_PART = 0.7;

/**
 * The portrait as a square canvas of at most `wantPx` device pixels; null
 * when the original is not there or is too small.
 */
export async function sharpPortrait(data: StromData, id: PersonId, wantPx: number): Promise<HTMLCanvasElement | null> {
    const person = data.persons[id];
    const crop = person?.photoSource;
    if (!person || !crop || !portraitSourceExists(data, person)) return null;
    const value = crop.attachmentId
        ? personMediaById(data, id, crop.attachmentId)?.dataUrl
        : crop.partnershipId ? data.partnerships[crop.partnershipId]?.photo : undefined;
    if (!value) return null;
    let bitmap: ImageBitmap | null = null;
    try {
        const blob = await imageBlob(value);
        if (!blob || !blob.type.startsWith('image/')) return null;
        bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
        const { width, height } = bitmap;
        const side = Math.round(Math.min(wantPx, portraitSourcePixels(crop, width, height)));
        if (side < wantPx * LEAST_PART) return null;
        const canvas = document.createElement('canvas');
        canvas.width = side;
        canvas.height = side;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.imageSmoothingQuality = 'high';
        ctx.setTransform(...portraitOutputMatrix(crop, width, height, side));
        ctx.drawImage(bitmap, 0, 0, width, height);
        return canvas;
    } catch {
        return null;
    } finally {
        bitmap?.close();
    }
}
