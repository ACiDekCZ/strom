/**
 * A smaller file to send (spec 179 §4, K4.1): the photos of a share.
 *
 * - shrinkMediaForShare: the tree's image files whose longer side is over
 *   ATTACHMENT_MAX_SIDE go as a JPEG of that size, written when the file is
 *   made — never in the owner's tree. The record keeps its id (an older app
 *   opens it as any file) and says the size it was made from (`shrunkFrom`);
 *   a portrait's crop is relative, so it still fits. PDFs and other
 *   documents go as they are.
 * - sharePacketMedia: a change file carries only new and changed photos, as
 *   the share's choice says; a smaller copy the share has of a photo still
 *   the same in the tree is no change.
 * - estimateShareData: what the data and photos of a file weigh, worked out
 *   in batches without making the file (the share dialog's size line).
 *
 * The owner's tree is never changed: each function returns a copy.
 */

import type { Attachment, Partnership, Person, SharePhotos, StromData } from './types.js';
import { ATTACHMENT_MAX_SIDE, compressImageBlob, type CompressedImage } from './attachments.js';
import { allMedia, findMedia } from './media.js';
import { dataUrlByteSize, dataUrlImageSize, dropDanglingPortraitSources } from './photo.js';
import { dataUrlTextByteSize } from './data-url-size.js';
import { poolIdOf } from './image-ref.js';
import { ALL_CONTENT, resolveContentOptions, type ContentOptions } from './privacy.js';
import { getCurrentLanguage, strings, type Language } from './strings.js';

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export type { SharePhotos };

/** The share dialog's choice when none was made yet. */
export const SHARE_PHOTOS_DEFAULT: SharePhotos = 'small';

/** Bytes per pixel a JPEG of ATTACHMENT_QUALITY takes, about (the size line's guess of a smaller photo). */
export const SHRUNK_BYTES_PER_PIXEL = 0.25;

/** Image files read and shrunk at once (each read whole into memory). */
const SHRINK_BATCH = 8;

/** Records looked at between two pauses of the size line (5 000 people and hundreds of photos never block). */
export const ESTIMATE_BATCH = 200;

export function isSharePhotos(value: unknown): value is SharePhotos {
    return value === 'small' || value === 'full' || value === 'none';
}

/**
 * The content of a share's file for its photo choice: 'none' leaves the
 * photos out as Export's "without photos" does (the portraits, the files
 * they were cut from, the couples' photos); documents stay, the image files
 * among them smaller (shrinkMediaForShare).
 */
export function shareContent(content: boolean | ContentOptions, photos: SharePhotos | undefined): boolean | ContentOptions {
    if (photos !== 'none') return content;
    return { ...(content === false ? ALL_CONTENT : resolveContentOptions(content)), photos: false };
}

/** An image file of the tree that has its picture here (not only the research's original). */
function isImageFile(att: Attachment): boolean {
    return !!att.dataUrl && !att.originalOnly && typeof att.mimeType === 'string' && att.mimeType.startsWith('image/');
}

/** The file's picture is larger than a share's smaller photo (unknown size: maybe, decoded to see). */
function maybeTooLarge(att: Attachment): boolean {
    const size = dataUrlImageSize(att.dataUrl);
    return !size || Math.max(size.w, size.h) > ATTACHMENT_MAX_SIDE;
}

export interface ShrinkOptions {
    /** Only these files (a change file: the new and changed ones). */
    only?: (att: Attachment) => boolean;
    /** The compressor (tests); default compressImageBlob (canvas). */
    compress?: (blob: Blob) => Promise<CompressedImage>;
    /** Reads a file's picture (tests); default the pool or the data URL. */
    readBlobs?: (values: string[]) => Promise<(Blob | null)[]>;
}

async function readBlobsDefault(values: string[]): Promise<(Blob | null)[]> {
    const { loadImageBlobs, dataUrlBlob } = await import('./media-pool.js');
    const ids = values.map(v => poolIdOf(v)).filter((id): id is string => !!id);
    const pooled = ids.length ? await loadImageBlobs(ids) : new Map<string, Blob | null>();
    return values.map(v => {
        const id = poolIdOf(v);
        return id ? pooled.get(id) ?? null : v.startsWith('data:') ? dataUrlBlob(v) : null;
    });
}

/**
 * `data` with its image files over ATTACHMENT_MAX_SIDE as smaller JPEGs
 * (mode 'small'; also 'none': the image files the file keeps without its
 * photos, e.g. scans, go smaller too); 'full', or nothing to shrink: `data`
 * itself. A picture that cannot be read or decoded goes as it is. Runs on
 * the data that leave (after the protection, the cut and the content
 * choice): a protected or left-out photo is never shrunk for nothing.
 */
export async function shrinkMediaForShare(data: StromData, mode: SharePhotos, opts: ShrinkOptions = {}): Promise<StromData> {
    if (mode === 'full' || !data.media) return data;
    const todo = allMedia(data).filter(a => isImageFile(a) && maybeTooLarge(a) && (!opts.only || opts.only(a)));
    if (!todo.length) return data;
    const compress = opts.compress ?? compressImageBlob;
    const read = opts.readBlobs ?? readBlobsDefault;
    const media = { ...data.media };
    let changed = false;
    for (let i = 0; i < todo.length; i += SHRINK_BATCH) {
        const part = todo.slice(i, i + SHRINK_BATCH);
        const blobs = await read(part.map(a => a.dataUrl));
        for (let j = 0; j < part.length; j++) {
            const att = part[j];
            const blob = blobs[j];
            if (!blob) continue;
            let out: CompressedImage;
            try {
                out = await compress(blob);
            } catch {
                continue;
            }
            if (Math.max(out.sourceWidth, out.sourceHeight) <= ATTACHMENT_MAX_SIDE) continue;
            media[att.id] = {
                ...att,
                dataUrl: out.dataUrl,
                mimeType: 'image/jpeg',
                sizeBytes: dataUrlTextByteSize(out.dataUrl),
                shrunkFrom: att.shrunkFrom ?? { w: out.sourceWidth, h: out.sourceHeight },
            };
            changed = true;
        }
    }
    return changed ? { ...data, media } : data;
}

// ==================== A CHANGE FILE ====================

/** The share's smaller copy of a tree's file that is still the same there (its size the one it was made from). */
function isShareCopyOf(shared: Attachment | undefined, own: Attachment): boolean {
    if (!shared?.shrunkFrom || shared.dataUrl === own.dataUrl) return false;
    const size = dataUrlImageSize(own.dataUrl);
    return !!size && size.w === shared.shrunkFrom.w && size.h === shared.shrunkFrom.h;
}

/** The tree's record `att` with the picture the share has (`shared`). */
function sharedPicture(att: Attachment, shared: Attachment): Attachment {
    const { shrunkFrom: _own, ...rest } = att;
    return {
        ...rest, dataUrl: shared.dataUrl, mimeType: shared.mimeType, sizeBytes: shared.sizeBytes,
        ...(shared.shrunkFrom ? { shrunkFrom: shared.shrunkFrom } : {}),
    };
}

/** The fields a photo carries along (Person / Partnership). */
const PERSON_PHOTO_FIELDS = ['photo', 'photoOriginalName', 'photoDate', 'photoSource', 'photoCropHeld'] as const;
const UNION_PHOTO_FIELDS = ['photo', 'photoOriginalName', 'photoDate', 'photoOriginal'] as const;

function copyFields<T extends object>(to: T, from: T | undefined, keys: readonly (keyof T)[]): void {
    for (const k of keys) {
        if (from && from[k] !== undefined) to[k] = from[k];
        else delete to[k];
    }
}

export interface PacketMedia {
    /** The tree as the change file sends it: the share's copies kept, new and changed photos as chosen. */
    data: StromData;
    /** Photos new or changed against the share (portraits, couples' photos, image files) the file carries. */
    photos: number;
}

/**
 * The tree `current` as a change file to a share sends it (spec 179 §4): a
 * file the share has as its smaller copy, still the same picture here, is
 * the share's copy (no change); the new and changed photos go smaller
 * ('small'), whole ('full') or not at all ('none': the share keeps what it
 * has, a new photo stays home). The share's next baseline is this data, so
 * the next file does not count the photos again.
 */
export async function sharePacketMedia(base: StromData, current: StromData, mode: SharePhotos, opts: ShrinkOptions = {}): Promise<PacketMedia> {
    let data: StromData = current;
    // The share's smaller copies of files unchanged here.
    if (current.media && base.media) {
        let media: Record<string, Attachment> | null = null;
        for (const att of allMedia(current)) {
            const shared = findMedia(base, att.id);
            if (!isShareCopyOf(shared, att) || !shared) continue;
            media ??= { ...current.media };
            media[att.id] = sharedPicture(att, shared);
        }
        if (media) data = { ...current, media };
    }
    const changedFile = (att: Attachment) => isImageFile(att) && findMedia(base, att.id)?.dataUrl !== att.dataUrl;
    if (mode === 'small') data = await shrinkMediaForShare(data, 'small', { ...opts, only: changedFile });
    if (mode === 'none') data = keepSharedPhotos(base, data);
    return { data, photos: countChangedPhotos(base, data) };
}

/**
 * 'none' in a change file: the pictures the share has stay as it has them,
 * a new or changed one stays home (the portraits, the couples' photos, the
 * image files; a document other than an image still goes).
 */
function keepSharedPhotos(base: StromData, current: StromData): StromData {
    const out = structuredClone(current);
    for (const p of Object.values(out.persons)) {
        const had = base.persons[p.id];
        if (p.photo !== had?.photo) copyFields<Person>(p, had, PERSON_PHOTO_FIELDS);
    }
    for (const u of Object.values(out.partnerships)) {
        const had = base.partnerships[u.id];
        if (u.photo !== had?.photo) copyFields<Partnership>(u, had, UNION_PHOTO_FIELDS);
    }
    for (const att of allMedia(out)) {
        if (!isImageFile(att)) continue;
        const had = findMedia(base, att.id);
        if (had?.dataUrl === att.dataUrl) continue;
        if (had) out.media![att.id] = sharedPicture(att, had);
        else delete out.media![att.id];
    }
    dropDanglingPortraitSources(out);
    return out;
}

/** Photos `current` brings against `base`: portraits, couples' photos and image files new or with another picture. */
export function countChangedPhotos(base: StromData, current: StromData): number {
    let n = 0;
    for (const p of Object.values(current.persons)) if (p.photo && p.photo !== base.persons[p.id]?.photo) n++;
    for (const u of Object.values(current.partnerships)) if (u.photo && u.photo !== base.partnerships[u.id]?.photo) n++;
    for (const att of allMedia(current)) if (isImageFile(att) && findMedia(base, att.id)?.dataUrl !== att.dataUrl) n++;
    return n;
}

// ==================== THE SIZE LINE ====================

/** What a file's data weigh, as estimateShareData works it out. */
export interface ShareDataSize {
    /** The data with every picture and document (bytes as written in the file). */
    bytes: number;
    /** Image files that go (the photos the line counts). */
    photos: number;
    /** People in the data. */
    persons: number;
}

/** A picture's bytes as the file writes it (base64 text in a data URL). */
function writtenBytes(value: string): number {
    if (!poolIdOf(value)) return value.length;
    const raw = dataUrlByteSize(value);
    return Math.ceil(raw / 3) * 4 + 24;
}

/** What an image file weighs in the file for the choice: a smaller one ('small', 'none') guessed from its pixels, never above its own size. */
function fileBytes(att: Attachment, photos: SharePhotos): number {
    const whole = att.dataUrl ? writtenBytes(att.dataUrl) : 0;
    if (photos === 'full' || !isImageFile(att)) return whole;
    const size = dataUrlImageSize(att.dataUrl);
    if (!size || Math.max(size.w, size.h) <= ATTACHMENT_MAX_SIDE) return whole;
    const s = ATTACHMENT_MAX_SIDE / Math.max(size.w, size.h);
    const guess = Math.ceil(size.w * s * size.h * s * SHRUNK_BYTES_PER_PIXEL / 3) * 4 + 24;
    return Math.min(whole, guess);
}

/** A pause between two batches: the page keeps answering. */
const pause = (): Promise<void> => new Promise(r => setTimeout(r, 0));

function aborted(signal: AbortSignal | undefined): void {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

export interface EstimateOptions {
    signal?: AbortSignal;
    /** Reads the pooled pictures' sizes first (the app; tests have data URLs). */
    ensureMeta?: (ids: string[]) => Promise<void>;
    batch?: number;
}

/**
 * What the data of a file weigh with the photo choice (spec 179 §4), without
 * making it: the data as JSON with each picture's bytes as the file writes
 * it, a smaller photo guessed (min(its size, its pixels at the smaller size
 * × SHRUNK_BYTES_PER_PIXEL)); 'none' as the file leaves the photos out.
 * The files are looked at ESTIMATE_BATCH at a time with a pause between;
 * `signal` stops it (an AbortError).
 */
export async function estimateShareData(data: StromData, photos: SharePhotos, opts: EstimateOptions = {}): Promise<ShareDataSize> {
    const batch = opts.batch ?? ESTIMATE_BATCH;
    await pause();
    aborted(opts.signal);
    const { applyContentOptions } = await import('./privacy.js');
    const sent = photos === 'none' ? applyContentOptions(data, { ...ALL_CONTENT, photos: false }) : data;
    const pictures: string[] = [];
    const isPicture = (v: string) => !!poolIdOf(v) || (v.startsWith('data:') && v.length > 64);
    // The data without the files' pictures: their text counted apart.
    const json = JSON.stringify({ ...sent, media: undefined }, (_k, v) => {
        if (typeof v === 'string' && isPicture(v)) { pictures.push(v); return ''; }
        return v;
    });
    if (opts.ensureMeta) {
        const ids = pictures.map(v => poolIdOf(v)).filter((id): id is string => !!id);
        if (ids.length) await opts.ensureMeta(ids);
    }
    let bytes = json.length;
    for (const v of pictures) bytes += writtenBytes(v);
    const files = allMedia(sent);
    let count = 0;
    for (let i = 0; i < files.length; i += batch) {
        await pause();
        aborted(opts.signal);
        const part = files.slice(i, i + batch);
        if (opts.ensureMeta) {
            const ids = part.map(a => poolIdOf(a.dataUrl)).filter((id): id is string => !!id);
            if (ids.length) await opts.ensureMeta(ids);
        }
        for (const att of part) {
            bytes += JSON.stringify({ ...att, dataUrl: '' }).length + fileBytes(att, photos);
            if (isImageFile(att)) count++;
        }
    }
    return { bytes, photos: count, persons: Object.keys(sent.persons).length };
}

/**
 * The image files of a tree (the "of N" of a cut's size line); with 'none'
 * those that stay (not the originals of portraits, as Export's "without
 * photos" leaves out).
 */
export function countImageFiles(data: Pick<StromData, 'media' | 'persons'>, photos: SharePhotos = 'full'): number {
    const out = new Set<string>();
    if (photos === 'none') for (const p of Object.values(data.persons)) if (p.photoSource?.attachmentId) out.add(p.photoSource.attachmentId);
    return allMedia(data).filter(a => isImageFile(a) && !out.has(a.id)).length;
}

/**
 * Over this a share's file gets a warning line (spec 179 §4): e-mail may not carry it. The Create button stays.
 * 25 MB as the dialog counts its MB (shareSizeText: 1024 × 1024): the app with its help alone is close to 20 MB,
 * so a lower mark warned about almost every file.
 */
export const SHARE_SIZE_WARN_BYTES = 25 * 1024 * 1024;

/** The file is over the warning size (a test may lower it: `globalThis.__STROM_SHARE_WARN_BYTES`). */
export function shareSizeWarns(total: number): boolean {
    const limit = (globalThis as { __STROM_SHARE_WARN_BYTES?: number }).__STROM_SHARE_WARN_BYTES ?? SHARE_SIZE_WARN_BYTES;
    return total > limit;
}


/**
 * A size as the share dialog says it (spec 179 §4): MB with one decimal below
 * 10 MB ("0,9 MB", "19,8 MB"), whole above ("27 MB"), kB under 100 kB; a
 * no-break space between the number and the unit.
 */
export function shareSizeText(bytes: number, lang: Language = getCurrentLanguage()): string {
    const b = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
    if (b < 100 * 1024) return `${new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(Math.max(1, Math.round(b / 1024)))}\u00a0kB`;
    const mb = b / (1024 * 1024);
    return `${new Intl.NumberFormat(lang, { maximumFractionDigits: mb < 20 ? 1 : 0, minimumFractionDigits: 0 }).format(mb)}\u00a0MB`;
}

/** What a share's file will weigh (estimateShareSize). */
export interface ShareSizeEstimate {
    total: number;
    /** The app itself. */
    app: number;
    /** The data and the files. */
    rest: number;
    /** Image files that go. */
    photos: number;
    /** People in the file. */
    persons: number;
    /** A cut (branch, person's family tree, list): `photos` of `treePhotos`, only the cut's people's. */
    scoped: boolean;
    treePhotos: number;
}

/** The size line's sentence (spec 179 §4), marked up (the total bold). */
export function shareSizeSentence(e: ShareSizeEstimate): string {
    const s = strings.share;
    const t = `<b>${esc(shareSizeText(e.total))}</b>`;
    const app = esc(shareSizeText(e.app)), rest = esc(shareSizeText(e.rest));
    if (e.scoped) return e.treePhotos ? s.sizeScoped(t, app, e.persons, e.photos, e.treePhotos, rest) : s.sizeScopedNoPhotos(t, app, e.persons, rest);
    return e.photos ? s.sizeSummary(t, app, e.photos, rest) : s.sizeSummaryNoPhotos(t, app, rest);
}
