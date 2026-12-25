/**
 * Outputs of a large tree without its images in the page's memory (the gift
 * package, 1127): the builders of the family pages, the book, the fan and
 * the cover page take an image only as a data URL, and a tree whose photos
 * weigh gigabytes cannot be held expanded (expandImages) — the window runs
 * out of memory. They are built instead from a copy of the tree in which
 * each pooled image's reference is a stand-in data URL naming its image
 * (image-ref.ts poolStandIn: of the image's type and size, as the family
 * pages' window does it), and each text they write goes into a file as a
 * Blob of its pieces with each image put in its place, read from the pool a
 * few images at a time — the page holds the text and those few images,
 * never the tree's images whole.
 *
 * Byte for byte the output of the expanded tree: an image the pool does not
 * have (or cannot read now) is empty text in the copy, as expandImages makes
 * it; an image the pool keeps as text (an SVG data URL, not base64) is put
 * in whole, as it is small and a stand-in cannot stand for it.
 */

import { POOL_REF, STAND_IN_IN_TEXT, poolIdOf, poolStandIn, standInOf } from './image-ref.js';
import { poolRefIds, withPoolRefsReplaced } from './image-expand.js';
import { headMime, imageMetaOf } from './image-meta.js';
import { ensureImageMeta, holdOutputImage, isOutsideImage, loadImageUrls, pooledIds, releaseOutputImage } from './media-pool.js';
import { withExifOrientation } from './excerpts.js';
import { dataUrlBytes } from './zip.js';
import { blobOut, type BlobOut, type Spool } from './spool.js';
import type { OutputExcerpts } from './output-research-images.js';
import type { SourceExcerpt, StromData } from './types.js';

/** Images read per read of the pool while a text is written: the page holds only these besides the text. */
export const STAND_IN_IMAGES_PER_READ = 8;

/** A stand-in for every pooled image (`data` itself without any); see the module's comment. */
export async function treeWithPoolStandIns(data: StromData): Promise<StromData> {
    const ids = poolRefIds(data);
    if (ids.size === 0) return data;
    await ensureImageMeta(ids);
    const have = await pooledIds(ids);
    for (const id of ids) if (isOutsideImage(id)) have.add(id);
    // Images kept as text (no stand-in can stand for them): read whole, they are small.
    const textual = new Set([...have].filter(id => {
        const head = imageMetaOf(id)?.head;
        return !head || !/;base64,$/i.test(head);
    }));
    const whole = textual.size ? await loadImageUrls([...textual]) : new Map<string, string>();
    return withPoolRefsReplaced(data, (id, holder) => {
        if (!have.has(id)) return '';
        if (textual.has(id)) return whole.get(id) ?? '';
        const own = Array.isArray(holder) ? {} : holder;
        const mime = headMime(imageMetaOf(id)!.head) || (typeof own.mimeType === 'string' && own.mimeType ? own.mimeType : 'image/jpeg');
        // An excerpt is shown by its orientation (excerpts.ts excerptImageUrl): the stand-in carries it.
        const orient = typeof own.orient === 'number' ? own.orient : 0;
        return poolStandIn(id, mime, orient) || '';
    });
}

/**
 * An output's own images for its writers, each as `as` writes its id ('' leaves the image itself): one the app keeps
 * is read from its store (gone from it meanwhile: left out), one it does not is held here (holdOutputImage).
 */
async function heldExcerpts(excerpts: OutputExcerpts, as: (id: string, e: SourceExcerpt) => string): Promise<{ excerpts: OutputExcerpts; release: () => void }> {
    const ids: string[] = [];
    const out: Record<string, SourceExcerpt[]> = {};
    for (const [source, list] of Object.entries(excerpts)) {
        out[source] = [];
        for (const e of list) {
            const kept = poolIdOf(e.dataUrl);
            if (kept && !isOutsideImage(kept)) continue;
            const id = kept ?? await holdOutputImage(e.dataUrl);
            if (id && !kept) ids.push(id);
            const dataUrl = id ? as(id, e) : '';
            out[source].push(dataUrl ? { ...e, dataUrl } : e);
        }
    }
    return { excerpts: out, release: () => { for (const id of ids.splice(0)) releaseOutputImage(id); } };
}

/**
 * An output's own images (the research's, B094) as stand-ins too: a book or pages with a thousand of them are
 * never one text with the images in it. `release` once the output is written.
 */
export function excerptStandIns(excerpts: OutputExcerpts): Promise<{ excerpts: OutputExcerpts; release: () => void }> {
    return heldExcerpts(excerpts, (id, e) => poolStandIn(id, headMime(imageMetaOf(id)!.head), e.orient ?? 0));
}

/**
 * The same as pool references, for a file written from the tree's data (the export): its writers put the images
 * in a few at a time as they do the tree's own. `release` once the file is made.
 */
export function excerptRefs(excerpts: OutputExcerpts): Promise<{ excerpts: OutputExcerpts; release: () => void }> {
    return heldExcerpts(excerpts, id => POOL_REF + id);
}

/** The same as they are, for a builder that takes whole images (one person's page); one gone meanwhile is left out. */
export async function excerptsWhole(excerpts: OutputExcerpts): Promise<OutputExcerpts> {
    const ids = Object.values(excerpts).flatMap(list => list.map(e => poolIdOf(e.dataUrl)).filter((id): id is string => !!id));
    const urls = await loadImageUrls([...new Set(ids)]);
    return Object.fromEntries(Object.entries(excerpts).map(([source, list]) => [source, list.flatMap(e => {
        const id = poolIdOf(e.dataUrl);
        const dataUrl = id ? urls.get(id) : e.dataUrl;
        return dataUrl ? [{ ...e, dataUrl }] : [];
    })]));
}

/** A stand-in's image as it is shown (turned by its orientation); '' when the pool does not give it. */
function shown(url: string | undefined, orient: string | undefined): string {
    if (!url) return '';
    return orient ? withExifOrientation(url, Number(orient)) : url;
}

/**
 * A text with stand-ins as a Blob of `type` with every image in its place
 * (fillStandIns' text), read STAND_IN_IMAGES_PER_READ images at a time.
 * `spool`: written to its file (a large output, spool.ts), else in memory.
 */
export async function textBlobWithImages(text: string, type = '', spool?: Spool | null): Promise<Blob> {
    const opts = type ? { type } : undefined;
    if (!text.includes('STROMPOOL')) return new Blob([text], opts);
    const matches = [...text.matchAll(STAND_IN_IN_TEXT)];
    if (matches.length === 0) return new Blob([text], opts);
    const out = await blobOut(spool);
    try {
        await writeTextWithImages(text, matches, out);
        return await out.close(type);
    } catch (e) {
        await out.abort();
        throw e;
    }
}

async function writeTextWithImages(text: string, matches: RegExpExecArray[] | RegExpMatchArray[], out: BlobOut): Promise<void> {
    let from = 0;
    for (let i = 0; i < matches.length;) {
        // The next few distinct images, and every stand-in up to the last of them.
        const group = new Set<string>();
        let j = i;
        while (j < matches.length) {
            const id = `${matches[j][1]}:${matches[j][2]}`;
            if (!group.has(id) && group.size >= STAND_IN_IMAGES_PER_READ) break;
            group.add(id);
            j++;
        }
        const urls = await loadImageUrls([...group]);
        for (let k = i; k < j; k++) {
            const m = matches[k];
            out.write(text.slice(from, m.index));
            out.write(shown(urls.get(`${m[1]}:${m[2]}`), m[3]));
            from = m.index! + m[0].length;
        }
        // Out at once (a Blob, the disk): the images of this read leave the page's memory.
        await out.ready();
        i = j;
    }
    out.write(text.slice(from));
    await out.ready();
}

/**
 * A text with stand-ins for a window of the app's own origin (the book's
 * window, 1127): each image an object URL of its bytes, read
 * STAND_IN_IMAGES_PER_READ at a time — the page holds the text and the
 * URLs, the browser the images. `revoke` frees them (the window closed).
 */
export async function textWithImageUrls(text: string): Promise<{ text: string; revoke: () => void }> {
    const made: string[] = [];
    const revoke = (): void => { for (const u of made.splice(0)) URL.revokeObjectURL(u); };
    if (!text.includes('STROMPOOL')) return { text, revoke };
    const keys = new Map<string, { id: string; orient: string | undefined }>();
    for (const m of text.matchAll(STAND_IN_IN_TEXT)) keys.set(m[0], { id: `${m[1]}:${m[2]}`, orient: m[3] });
    const ids = [...new Set([...keys.values()].map(k => k.id))];
    const objectUrl = new Map<string, string>();
    for (let i = 0; i < ids.length; i += STAND_IN_IMAGES_PER_READ) {
        const group = ids.slice(i, i + STAND_IN_IMAGES_PER_READ);
        const urls = await loadImageUrls(group);
        for (const [standIn, k] of keys) {
            if (!group.includes(k.id)) continue;
            const file = dataUrlBytes(shown(urls.get(k.id), k.orient));
            if (!file) continue;
            const u = URL.createObjectURL(new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.mime }));
            made.push(u);
            objectUrl.set(standIn, u);
        }
    }
    return { text: text.replace(STAND_IN_IN_TEXT, m => objectUrl.get(m) ?? ''), revoke };
}

/** A stand-in's image as it is shown, read from the pool ('' when it does not give it); any other text as it is. */
export async function standInImage(src: string): Promise<string> {
    const s = standInOf(src);
    if (!s) return src;
    const url = (await loadImageUrls([s.id])).get(s.id);
    return url ? (s.orient ? withExifOrientation(url, s.orient) : url) : '';
}

/**
 * An image's bytes for a file of its own (the family pages' images folder):
 * a stand-in's read from the pool (turned by its orientation), any other
 * data URL decoded as it is; null when there are none.
 */
export async function imageFileBytes(src: string): Promise<{ mime: string; bytes: Uint8Array } | null> {
    const s = standInOf(src);
    if (!s) return dataUrlBytes(src);
    const urls = await loadImageUrls([s.id]);
    const url = urls.get(s.id);
    if (!url) return null;
    return dataUrlBytes(s.orient ? withExifOrientation(url, s.orient) : url);
}
