/**
 * Previews of pooled images (spec 159 U4): a portrait shown small (a card of
 * the tree, the fan, a list) is shown from a copy PREVIEW_PX on its shorter
 * side, not from the whole photo. A 2000 × 3000 photo takes 24 MB once
 * decoded, its preview of 256 × 384 under 0.4 MB; a phone showing a dozen
 * cards kept hundreds of MB of pictures it showed at 40 px.
 *
 * A preview is made the first time it is asked for (image-src.ts reads a key
 * `<id>@t`), from the image in the pool, and stored next to it
 * (media-pool.ts `t:<id>`, encrypted as the image is); a tree's portraits get
 * theirs made in the background too (startPreviewBackfill), one at a time.
 * An image small enough (or a GIF, which may move) is its own preview. The
 * image itself stays as it was: the tree, its outputs and the places that
 * show a photo large (the person's page, the gallery, the viewer, a card
 * zoomed in past PREVIEW_PX) read the image.
 */

import { loadImageBlobs, loadPreviewRecords, storePreview } from './media-pool.js';
import { PREVIEW_PX, PREVIEW_MIN_SOURCE_PX } from './image-ref.js';

/** Previews made at once (each decodes its whole image for a moment). */
const MAKE_CONCURRENCY = 2;

/** JPEG quality of a preview. */
const PREVIEW_QUALITY = 0.85;

/** The size of a preview of an image of `w` × `h`: PREVIEW_PX on the shorter side; null when the image is small enough to be its own. */
export function previewSize(w: number, h: number): { w: number; h: number } | null {
    const short = Math.min(w, h);
    if (!(short > PREVIEW_MIN_SOURCE_PX)) return null;
    const scale = PREVIEW_PX / short;
    return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

type Canvas2D = { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D };

/**
 * A 2D canvas of `w` × `h` in the page's memory: `willReadFrequently` keeps it
 * off the GPU (an accelerated canvas held its texture in the GPU process
 * until the garbage collector came, hundreds of MB while a tree's previews
 * were made one after another).
 */
function canvas2d(w: number, h: number): Canvas2D | null {
    if (typeof OffscreenCanvas === 'function') {
        const canvas = new OffscreenCanvas(w, h);
        const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | null;
        if (ctx) return { canvas, ctx };
    }
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    return ctx ? { canvas, ctx } : null;
}

/** A canvas no longer needed: its pixels let go now, not when the garbage collector comes. */
function release(c: Canvas2D | null): void {
    if (!c) return;
    c.canvas.width = 0;
    c.canvas.height = 0;
}

function encode(c: Canvas2D, type: string): Promise<Blob | null> {
    if ('convertToBlob' in c.canvas) return c.canvas.convertToBlob({ type, quality: PREVIEW_QUALITY }).catch(() => null);
    const canvas = c.canvas;
    return new Promise(resolve => canvas.toBlob(b => resolve(b), type, PREVIEW_QUALITY));
}

/**
 * `bitmap` drawn at `w` × `h`: halved step by step down to twice the size,
 * then once more (one draw from far larger would leave the picture grainy).
 */
function drawScaled(bitmap: ImageBitmap, w: number, h: number): Canvas2D | null {
    let src: CanvasImageSource = bitmap;
    let prev: Canvas2D | null = null;
    let sw = bitmap.width, sh = bitmap.height;
    try {
        while (sw / 2 >= w * 2 && sh / 2 >= h * 2) {
            const nw = Math.round(sw / 2), nh = Math.round(sh / 2);
            const step = canvas2d(nw, nh);
            if (!step) return null;
            step.ctx.imageSmoothingQuality = 'high';
            step.ctx.drawImage(src, 0, 0, sw, sh, 0, 0, nw, nh);
            release(prev);
            prev = step;
            src = step.canvas;
            sw = nw;
            sh = nh;
        }
        const out = canvas2d(w, h);
        if (!out) return null;
        out.ctx.imageSmoothingQuality = 'high';
        out.ctx.drawImage(src, 0, 0, sw, sh, 0, 0, w, h);
        return out;
    } finally {
        release(prev);
    }
}

/**
 * `bitmap` scaled to `w` × `h` by the browser itself (createImageBitmap's
 * resize, no canvas of the large picture); null where the browser does not
 * resize (an older Safari ignores the options).
 */
async function resized(bitmap: ImageBitmap, w: number, h: number): Promise<ImageBitmap | null> {
    try {
        const out = await createImageBitmap(bitmap, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
        if (out.width === w && out.height === h) return out;
        out.close?.();
    } catch { /* drawn step by step */ }
    return null;
}

/**
 * The preview of an image's Blob: a JPEG (a PNG of a PNG or a WebP, which may
 * be transparent) PREVIEW_PX on its shorter side, upright by the image's EXIF
 * orientation as the browser shows it; 'same' when the image is small enough
 * or a GIF; null when it cannot be made here (no canvas, not decodable).
 */
export async function makePreview(blob: Blob): Promise<Blob | 'same' | null> {
    const type = blob.type.toLowerCase();
    if (type === 'image/gif') return 'same';
    if (!/^image\/(jpeg|png|webp)$/.test(type) || typeof createImageBitmap !== 'function') return null;
    let bitmap: ImageBitmap;
    try {
        bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch {
        return null;
    }
    try {
        const size = previewSize(bitmap.width, bitmap.height);
        if (!size) return 'same';
        const small = await resized(bitmap, size.w, size.h);
        let drawn: Canvas2D | null;
        if (small) {
            drawn = canvas2d(size.w, size.h);
            drawn?.ctx.drawImage(small, 0, 0);
            small.close?.();
        } else {
            drawn = drawScaled(bitmap, size.w, size.h);
        }
        if (!drawn) return null;
        try {
            return await encode(drawn, type === 'image/jpeg' ? 'image/jpeg' : 'image/png');
        } finally {
            release(drawn);
        }
    } catch {
        return null;
    } finally {
        bitmap.close?.();
    }
}

// ---- making them, a few at a time ----

let running = 0;
const waiting: Array<() => void> = [];

async function slot<T>(job: () => Promise<T>): Promise<T> {
    if (running >= MAKE_CONCURRENCY) await new Promise<void>(resolve => waiting.push(resolve));
    running++;
    try {
        return await job();
    } finally {
        running--;
        waiting.shift()?.();
    }
}

/** Images whose preview could not be made in this window (not asked again: the image is shown). */
const unmakeable = new Set<string>();
/** Previews being made now, by image id. */
const making = new Map<string, Promise<Blob | 'same' | null>>();

/** Make, store and give the preview of image `id` from its Blob (one making per image at a time). */
function previewOf(id: string, original: Blob): Promise<Blob | 'same' | null> {
    const running = making.get(id);
    if (running) return running;
    const p = slot(() => makePreview(original)).then(async (preview) => {
        if (preview === null) unmakeable.add(id);
        else await storePreview(id, preview);
        return preview;
    }).finally(() => making.delete(id));
    making.set(id, p);
    return p;
}

/** Where the images are read when a preview is made (a satellite window: its own source). */
export type OriginalSource = (ids: readonly string[]) => Promise<Map<string, Blob | null>>;

/**
 * The Blobs to show images `ids` by in a small place: each one's preview as
 * stored; one not made yet is made now (and stored); the image itself when it
 * is its own preview, or when no preview can be made here. Null: the image is
 * not in the pool (or encrypted while the session is locked).
 */
export async function loadPreviewBlobs(ids: readonly string[], originals: OriginalSource = loadImageBlobs): Promise<Map<string, Blob | null>> {
    const out = new Map<string, Blob | null>();
    if (ids.length === 0) return out;
    let records: Map<string, Blob | 'same' | null>;
    try {
        records = await loadPreviewRecords(ids);
    } catch {
        records = new Map();
    }
    const need: string[] = [];
    for (const id of ids) {
        const r = records.get(id) ?? null;
        if (r instanceof Blob) out.set(id, r);
        else need.push(id);
    }
    if (need.length === 0) return out;
    const blobs = await originals(need);
    await Promise.all(need.map(async (id) => {
        const original = blobs.get(id) ?? null;
        if (!original || records.get(id) === 'same' || unmakeable.has(id)) { out.set(id, original); return; }
        const preview = await previewOf(id, original);
        out.set(id, preview instanceof Blob ? preview : original);
    }));
    return out;
}

// ---- the background ----

/** Pause between two previews made in the background (ms): the page stays responsive. */
const BACKFILL_PAUSE_MS = 600;
/** Wait after a start before the first one (ms): the tree and its first view come first. */
const BACKFILL_DELAY_MS = 4000;
/** Previews looked up per read of the stored records. */
const BACKFILL_BATCH = 24;

let backfillRun = 0;

/** Whether the page has been asked to stop making previews in the background (a test, a lock). */
let backfillOff = false;

/** Stop or allow the background making of previews (tests; a locked session asks nothing anyway). */
export function setPreviewBackfill(on: boolean): void {
    backfillOff = !on;
    if (!on) backfillRun++;
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Make the previews of `ids` (the portraits of the tree just opened) that
 * are not stored yet, one at a time with pauses, in the background. A later
 * call (another tree, more portraits) takes over from this one. `busy`: true
 * while the page is busy with more urgent work (photos still coming): the
 * backfill waits. Resolves with the number made (tests).
 */
export async function startPreviewBackfill(ids: readonly string[], busy: () => boolean = () => false, delayMs = BACKFILL_DELAY_MS): Promise<number> {
    const run = ++backfillRun;
    const alive = () => run === backfillRun && !backfillOff;
    const todo = [...new Set(ids)];
    let made = 0;
    if (todo.length === 0 || backfillOff) return 0;
    await sleep(delayMs);
    for (let i = 0; i < todo.length && alive(); i += BACKFILL_BATCH) {
        while (busy() && alive()) await sleep(1000);
        if (!alive()) break;
        const batch = todo.slice(i, i + BACKFILL_BATCH).filter(id => !unmakeable.has(id));
        let records: Map<string, Blob | 'same' | null>;
        try {
            records = await loadPreviewRecords(batch);
        } catch {
            return made;
        }
        for (const id of batch) {
            if (!alive()) break;
            if (records.get(id) !== null && records.get(id) !== undefined) continue;
            while (busy() && alive()) await sleep(1000);
            if (!alive()) break;
            let original: Blob | null;
            try {
                original = (await loadImageBlobs([id])).get(id) ?? null;
            } catch {
                original = null;
            }
            if (!original) continue;
            if ((await previewOf(id, original)) instanceof Blob) made++;
            original = null;
            await sleep(BACKFILL_PAUSE_MS);
        }
    }
    return made;
}
