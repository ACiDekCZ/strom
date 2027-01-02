/**
 * The research's images by their content hash (spec 071, `ged.imagesByHash`).
 *
 * A bridge with the feature gives `tree.ged?images=ref`: the very file it
 * would send, except that each embedded excerpt image is a reference
 *
 *     2 FILE strom-image:<sha256 of the JPEG bytes>
 *     3 _MIME image/jpeg
 *     3 _WIDTH 1200
 *     3 _HEIGHT 640
 *     3 _BYTES 84512
 *
 * The images themselves come by `POST <token>/images` ({"images": [sha…]},
 * 1–500 at once; the answer holds what it has, `missing` what the bridge
 * does not have and `more` what did not fit into it, asked again). Each image
 * is checked against its hash before it is used; anything that fails makes
 * the caller load the file with its images in it instead — never a tree with
 * some images left out.
 *
 * Images the app already holds are never downloaded again: the images of the
 * last file loaded (one research at a time, exactly that file's, so nothing a
 * tree dropped is kept alive), and in a new session those of the tree stored
 * for that research, found by hashing its excerpts, portraits, couples'
 * photos and attachments once. No copy of its own: the stored tree (and its
 * image pool) is the store.
 *
 * A file with the tree's own files (`media=app`, spec 108 §5) names a file
 * the archive gives no copy of (a PDF, a TIFF) by its name and its hash
 * (`2 _STROM_SHA`) alone: when the stored tree holds that very file (an
 * attachment whose bytes give the hash), it is taken from there too — never
 * asked of the bridge — so the tree keeps the file it had.
 *
 * Pure of the UI: the network, the hashing and the stored tree come in as
 * dependencies (tests, a real bridge).
 */

import { base64ToBytes, bytesToBase64, canonicalBase64Bytes } from './base64.js';
import { rememberImageSha, forgetImageBytes } from './known-image-bytes.js';
import { IMAGES_BINARY_TYPE, thumbOf, unpackImagesAnswer, type AnswerImage } from './images-answer-binary.js';
import { sha256Bytes } from './sha256.js';
import { imageMetaOf } from './image-meta.js';
import { isPoolRef, poolIdOf } from './image-ref.js';
import { runToEnd } from './steps.js';
import { ownStringsSteps } from './own-strings.js';

/** A FILE value that names an image by its hash. */
export const IMAGE_REF_PREFIX = 'strom-image:';
const REF_VALUE = /^strom-image:([0-9a-f]{64})\s*$/i;
const REF_LINE = /^(\d+)[ \t]+FILE[ \t]+strom-image:([0-9a-fA-F]{64})[ \t]*$/gm;
/** The image types a data URL of an excerpt may have (what the parser takes). */
const SAFE_IMAGE_MIME = /^image\/(jpeg|png|webp|gif)$/;

/** Hashes asked at once (the bridge takes 1–500). */
export const IMAGE_BATCH = 500;
/** Asks in flight at once (the bridge recommends 2–3). */
export const IMAGE_CONCURRENCY = 2;
/**
 * Asks in flight at once through a sealed channel (a device's tunnel): each
 * answer is opened in a worker of its own, and two big ones side by side
 * doubled what a phone's page held while its photos came (spec 159).
 */
export const IMAGE_SEALED_CONCURRENCY = 1;
/**
 * Image bytes asked at once when the file says their sizes (`_BYTES`): well
 * under one of the bridge's answers (≤ 8 MB with the base64), so the asks go
 * side by side from the start instead of one after another through `more`,
 * and each answer with its copies on the way (the gateway's envelope, the
 * opened text, the bytes) stays small — a phone's page held over 1 GB with
 * 6 MB asks (spec 159).
 */
export const IMAGE_ASK_BYTES = 2 * 1024 * 1024;

/** Asks in flight at once to the bridge at `url`. */
export function imageConcurrency(url: string, deps: Pick<ImageFetchDeps, 'sealed'>): number {
    return deps.sealed?.(url) ? IMAGE_SEALED_CONCURRENCY : IMAGE_CONCURRENCY;
}

/** The hashes of `refs` in asks of at most IMAGE_BATCH and, as far as their sizes are said, IMAGE_ASK_BYTES. */
export function imageAsks(refs: Iterable<ImageRef>): string[][] {
    const asks: string[][] = [];
    let ask: string[] = [];
    let size = 0;
    for (const ref of refs) {
        const bytes = ref.bytes ?? 0;
        if (ask.length && (ask.length >= IMAGE_BATCH || size + bytes > IMAGE_ASK_BYTES)) {
            asks.push(ask);
            ask = [];
            size = 0;
        }
        ask.push(ref.sha);
        size += bytes;
    }
    if (ask.length) asks.push(ask);
    return asks;
}
/** Waits before asking again after a network error, a 5xx or an answer cut short. */
export const IMAGE_RETRY_MS: readonly number[] = [500, 1500, 4000];
/** How long one answer (≤ 8 MB) is waited for. */
export const IMAGE_ANSWER_MS = 60_000;

/** The hash a FILE value names (`strom-image:<sha>`, lower case), or null. */
export function imageRefSha(value: string): string | null {
    const m = REF_VALUE.exec(value);
    return m ? m[1].toLowerCase() : null;
}

/**
 * A FILE value with its image: a reference becomes the image's data URL from
 * `images`, or '' when not there (the image is then left out, as a file with
 * a reference was always read). Any other value as it is.
 */
export function resolveImageFile(value: string, images?: ReadonlyMap<string, string> | null, pending?: ReadonlyMap<string, ImageRef> | null): string {
    const sha = imageRefSha(value);
    if (!sha) return value;
    const url = images?.get(sha);
    if (url) return url;
    const ref = pending?.get(sha);
    return ref ? pendingImageUrl(ref) : '';
}

// ==================== IMAGES STILL ON THEIR WAY ====================

/**
 * An image the tree shows before it came (spec 116): the parser puts this
 * stand-in where the image will be, so every record it belongs to is made as
 * with the image; image-loads.ts takes each one out of the data before they
 * are loaded or stored (takePendingImages) and puts the image in when it
 * comes. It carries the image's hash, type and size. Never stored: an
 * attempt is caught on reading (validation's stripUnsafeMediaDataUrls).
 */
const PENDING_MARK = 'STROMPENDING';
const PENDING_URL = /^data:([a-z0-9.+/-]+);base64,STROMPENDING([0-9a-f]{64})X(\d+)A*$/;

/** The stand-in data URL of an image still on its way. */
export function pendingImageUrl(ref: Pick<ImageRef, 'sha' | 'mime' | 'bytes'>): string {
    let body = `${PENDING_MARK}${ref.sha.toLowerCase()}X${Math.max(0, Math.round(ref.bytes ?? 0))}`;
    // Whole base64 quads, as any data URL of an image.
    while (body.length % 4) body += 'A';
    return `data:${ref.mime};base64,${body}`;
}

/** Is `url` the stand-in of an image still on its way (pendingImageUrl)? */
export function isPendingImageUrl(url: unknown): url is string {
    return typeof url === 'string' && url.length < 200 && url.startsWith('data:') && url.includes(`;base64,${PENDING_MARK}`) && PENDING_URL.test(url);
}

/** What a stand-in says of its image: hash, type and size in bytes (0 when not known); null for any other value. */
export function pendingImageOf(url: unknown): { sha: string; mime: string; bytes: number } | null {
    if (!isPendingImageUrl(url)) return null;
    const m = PENDING_URL.exec(url)!;
    return { sha: m[2], mime: m[1], bytes: Number(m[3]) };
}

/** An image the file names by its hash, with what its lines say of it. */
export interface ImageRef {
    sha: string;
    /** `_MIME` (lower case); image/jpeg when not said. */
    mime: string;
    width?: number;
    height?: number;
    bytes?: number;
}

/**
 * The hashes of the files a file names by their name alone (`FILE <name>`
 * with `_STROM_SHA <sha>` under one OBJE: a file the archive gives no copy
 * of, spec 108 §5), lower case, each once.
 */
export function findNamedFileShas(text: string): string[] {
    return runToEnd(findNamedFileShasSteps(text));
}

/** The same in steps (src/steps.ts), of a large file. */
export function* findNamedFileShasSteps(text: string): Generator<void, string[], void> {
    const out = new Set<string>();
    let level = -1;
    let file: string | null = null;
    let sha: string | null = null;
    const flush = (): void => {
        if (sha && file && !file.startsWith('data:') && !imageRefSha(file)) out.add(sha);
        level = -1;
        file = null;
        sha = null;
    };
    let lines = 0;
    for (const raw of text.split('\n')) {
        if (++lines % 5000 === 0) yield;
        // Outside a file's record only the line that starts one says anything.
        if (level < 0 && !raw.includes('OBJE')) continue;
        const m = /^\s*(\d+)[ \t]+(?:@[^@\s]+@[ \t]+)?(\S+)(?:[ \t]+(.*?))?\s*$/.exec(raw);
        if (!m) continue;
        const n = Number(m[1]);
        if (m[2] === 'OBJE') {
            flush();
            level = n;
            continue;
        }
        if (level < 0) continue;
        if (n <= level) {
            flush();
            continue;
        }
        if (n !== level + 1) continue;
        if (m[2] === 'FILE') file = m[3] ?? '';
        else if (m[2] === '_STROM_SHA' && /^[0-9a-fA-F]{64}$/.test(m[3] ?? '')) sha = m[3]!.toLowerCase();
    }
    flush();
    return yield* ownStringsSteps([...out]);
}

/** The images a file names by their hashes, each once (first mention wins). */
export function findImageRefs(text: string): ImageRef[] {
    return runToEnd(findImageRefsSteps(text));
}

/** The same in steps (src/steps.ts), of a large file. */
export function* findImageRefsSteps(text: string): Generator<void, ImageRef[], void> {
    const out = new Map<string, ImageRef>();
    // Its own expression: another search may run between two steps.
    const refLine = new RegExp(REF_LINE.source, REF_LINE.flags);
    let m: RegExpExecArray | null;
    let found = 0;
    while ((m = refLine.exec(text))) {
        if (++found % 100 === 0) yield;
        const sha = m[2].toLowerCase();
        if (out.has(sha)) continue;
        const ref: ImageRef = { sha, mime: 'image/jpeg' };
        const sub = `${Number(m[1]) + 1}`;
        // Its own lines follow at once, one level deeper.
        let at = refLine.lastIndex;
        for (let i = 0; i < 8 && at < text.length; i++) {
            const start = text.indexOf('\n', at);
            if (start < 0) break;
            const end = text.indexOf('\n', start + 1);
            const line = text.slice(start + 1, end < 0 ? text.length : end).replace(/\r$/, '');
            const [lvl, tag, ...rest] = line.trim().split(/\s+/);
            if (lvl !== sub) break;
            const value = rest.join(' ');
            if (tag === '_MIME' && value) ref.mime = value.toLowerCase();
            else if (tag === '_WIDTH' && /^\d+$/.test(value)) ref.width = Number(value);
            else if (tag === '_HEIGHT' && /^\d+$/.test(value)) ref.height = Number(value);
            else if (tag === '_BYTES' && /^\d+$/.test(value)) ref.bytes = Number(value);
            at = start + 1;
        }
        out.set(sha, ref);
    }
    // Kept until the images come: none of it a piece of the file's text (src/own-strings.ts).
    return yield* ownStringsSteps([...out.values()]);
}

/** The address of the bridge's images (`<token>/images`) from its tree's (`<token>/tree.ged`). */
export function imagesUrlOf(gedUrl: string): string {
    try {
        const url = new URL(gedUrl);
        url.pathname = url.pathname.replace(/\/[^/]*$/, '/images');
        url.search = '';
        url.hash = '';
        return url.toString();
    } catch {
        return gedUrl.replace(/\/[^/?#]*([?#].*)?$/, '/images');
    }
}

/** The tree's file beside an address of the bridge's images (imagesUrlOf). */
export function treeUrlOfImages(imagesUrl: string): string {
    return imagesUrl.replace(/\/images$/, '/tree.ged');
}

/**
 * The address of the file with its images by reference (`images=ref`), the
 * rest kept. `media`: with the tree's own files too (`media=app`, a research
 * that keeps them, spec 108 §5) — only ever with `images=ref`.
 */
export function refTreeUrl(gedUrl: string, media = false): string {
    try {
        const url = new URL(gedUrl);
        url.searchParams.set('images', 'ref');
        if (media) url.searchParams.set('media', 'app');
        else url.searchParams.delete('media');
        return url.toString();
    } catch {
        return gedUrl;
    }
}

/** Why the images could not be had: the caller loads the file with its images in it. */
export class ImagesNotResolved extends Error {
    constructor(message: string, readonly retry = false) {
        super(message);
        this.name = 'ImagesNotResolved';
    }
}

/** The network and the hashing (injected: tests, a real bridge). */
export interface ImageFetchDeps {
    fetch(url: string, init: RequestInit): Promise<Response>;
    /** SHA-256 of the bytes, 64 lower-case hex. */
    sha256Hex(bytes: Uint8Array): Promise<string>;
    sleep(ms: number): Promise<void>;
    /** The address with what the bridge is told of the app (e.g. `app=`); as it is by default. */
    address?(url: string): string;
    /**
     * The bridge at `url` is reached through a channel that authenticates
     * every byte as the research's own (a device's sealed tunnel to its
     * paired computer, spec 094): an image is taken under the hash the
     * research named, not hashed again — a phone's page from the gateway has
     * no WebCrypto and hashes in JavaScript, slowly. Never by default.
     */
    sealed?(url: string): boolean;
}

/** What resolving needs besides: the images and files (data URLs) of the tree stored for a research. */
export interface ImageResolveDeps extends ImageFetchDeps {
    treeImages(researchId: string): Promise<Iterable<string>>;
    /**
     * Images of this browser's pool by the hash of their bytes (the image
     * catalog, spec 135): sha → the pooled image's reference. Taken as they
     * are — nothing read, nothing hashed.
     */
    pooledBySha?(shas: readonly string[]): Promise<Map<string, string>>;
}

/**
 * The data URL head (`data:<type>;base64,`) of an image value: a data URL's
 * own, a pooled image's from the image catalog ('' when not known).
 */
export function imageFileHead(value: string): string {
    if (value.startsWith('data:')) {
        const comma = value.indexOf(',');
        return comma < 0 ? '' : value.slice(0, comma + 1);
    }
    return isPoolRef(value) ? imageMetaOf(value)?.head ?? '' : '';
}
const headOf = imageFileHead;

/**
 * A FILE value read as the file itself: a data URL, or a pooled image's
 * reference an image named by its hash resolved to (spec 135).
 */
export function isImageFile(value: string): boolean {
    return value.startsWith('data:') || isPoolRef(value);
}

/** The bytes of an image file value: a data URL's decoded size, a pooled image's from the image catalog (0 when not known). */
export function imageFileBytes(value: string): number {
    if (isPoolRef(value)) return imageMetaOf(value)?.bytes ?? 0;
    return Math.round((value.length - value.indexOf(',') - 1) * 0.75);
}

/** SHA-256 hex of bytes (Web Crypto, or the built-in implementation outside a secure context). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
    const digest = await sha256Bytes(bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

/** The bytes of a base64 data URL, or null when it is not one. */
function dataUrlBytes(url: string): Uint8Array | null {
    const comma = url.indexOf(',');
    if (!url.startsWith('data:') || comma < 0 || !url.slice(0, comma).endsWith(';base64')) return null;
    try {
        return base64ToBytes(url.slice(comma + 1));
    } catch {
        return null;
    }
}

/** An image of an answer: its base64 as the bridge sent it, or its bytes (an answer opened as bytes, images-answer-binary.ts). */
type AnsweredImage = { sha: string; mime: string; data: string; bytes?: undefined; thumb?: number } | (AnswerImage & { data?: undefined });

interface ImagesAnswer {
    images: AnsweredImage[];
    missing: string[];
    more: string[];
}

/** One answer of `POST /images` for `shas`, asked again after a network error, a 5xx or an answer cut short. */
async function askImages(url: string, shas: string[], deps: ImageFetchDeps, signal?: AbortSignal): Promise<ImagesAnswer> {
    for (let attempt = 0; ; attempt++) {
        try {
            return await askImagesOnce(url, shas, deps, signal);
        } catch (err) {
            if (signal?.aborted) throw abortError();
            const retry = !(err instanceof ImagesNotResolved) || err.retry;
            if (!retry || attempt >= IMAGE_RETRY_MS.length) throw err;
            await deps.sleep(IMAGE_RETRY_MS[attempt]);
            if (signal?.aborted) throw abortError();
        }
    }
}

/** The error an ask stopped by its caller ends with. */
function abortError(): Error {
    const err = new Error('aborted');
    err.name = 'AbortError';
    return err;
}

/** An answer not had within IMAGE_ANSWER_MS (asked again like a network error). */
class ImagesTimedOut extends ImagesNotResolved {
    constructor() {
        super('no answer in time', true);
    }
}

async function askImagesOnce(url: string, shas: string[], deps: ImageFetchDeps, signal?: AbortSignal, thumb?: number): Promise<ImagesAnswer> {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const timer = ctl ? setTimeout(() => { timedOut = true; ctl.abort(); }, IMAGE_ANSWER_MS) : null;
    const stop = (): void => ctl?.abort();
    if (signal?.aborted) throw abortError();
    signal?.addEventListener('abort', stop);
    try {
        return await askImagesAnswer(url, shas, deps, ctl, thumb);
    } catch (err) {
        if (timedOut && !signal?.aborted) throw new ImagesTimedOut();
        throw err;
    } finally {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
    }
}

async function askImagesAnswer(url: string, shas: string[], deps: ImageFetchDeps, ctl: AbortController | null, thumb?: number): Promise<ImagesAnswer> {
    const res = await deps.fetch(deps.address ? deps.address(url) : url, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        // text/plain keeps it a simple request (the bridge reads the body as JSON).
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: JSON.stringify({ images: shas, ...(thumb ? { thumb } : {}) }),
        ...(ctl ? { signal: ctl.signal } : {}),
    });
    if (res.status >= 500) throw new ImagesNotResolved(`HTTP ${res.status}`, true);
    if (!res.ok) throw new ImagesNotResolved(`HTTP ${res.status}`);
    if ((res.headers?.get('content-type') ?? '').toLowerCase() === IMAGES_BINARY_TYPE) {
        // Opened as bytes where it was opened (a device's tunnel): no text, no base64 here.
        const bin = unpackImagesAnswer(await res.arrayBuffer());
        if (!bin) throw new ImagesNotResolved('answer cut short', true);
        return { images: bin.images, missing: bin.missing.map(x => x.toLowerCase()), more: bin.more.map(x => x.toLowerCase()) };
    }
    let body: unknown;
    try {
        // An answer cut short is no JSON: asked again.
        body = JSON.parse(await res.text());
    } catch {
        throw new ImagesNotResolved('answer cut short', true);
    }
    const b = body as Partial<ImagesAnswer> | null;
    const list = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');
    if (!b || !Array.isArray(b.images) || !list(b.missing ?? []) || !list(b.more ?? [])
        || !b.images.every(i => i && typeof i.sha === 'string' && typeof i.data === 'string' && typeof i.mime === 'string')) {
        throw new ImagesNotResolved('unexpected answer');
    }
    return {
        images: b.images as AnsweredImage[],
        missing: (b.missing ?? []).map(s => s.toLowerCase()),
        more: (b.more ?? []).map(s => s.toLowerCase()),
    };
}

/** An image that came from the bridge, checked against its hash: its type and bytes (its data URL only where one is wanted: arrivedImageUrl). */
export interface ArrivedImage {
    sha: string;
    mime: string;
    bytes: Uint8Array;
    /** The base64 of the bytes as the bridge sent it, when canonical (the data URL then shares it). */
    b64?: string;
}

/**
 * The data URL of an image that came, as the file with its images in it would
 * carry it. Its checked hash is remembered for the store (known-image-bytes.ts:
 * not hashed again; the bytes themselves are not kept, spec 159).
 */
export function arrivedImageUrl(img: ArrivedImage): string {
    const url = `data:${img.mime};base64,${img.b64 ?? bytesToBase64(img.bytes)}`;
    rememberImageSha(url, img.sha);
    return url;
}

/**
 * One image of an answer checked against what was asked: its bytes, or null
 * when its bytes do not give its hash; `wrongType` when its type is not the
 * one asked.
 */
async function checkedImage(img: AnsweredImage, ref: ImageRef, deps: ImageFetchDeps, sealed = false): Promise<ArrivedImage | { wrongType: true } | null> {
    const sha = ref.sha;
    // A small copy never stands for the image itself (spec 160 K5.2), whatever channel it came through.
    if (thumbOf(img.thumb).thumb !== undefined) return null;
    const mime = img.mime.toLowerCase();
    if (mime !== ref.mime || !SAFE_IMAGE_MIME.test(mime)) return { wrongType: true };
    let bytes: Uint8Array | null = img.bytes ?? null;
    let b64: string | undefined;
    if (img.data !== undefined) {
        // Canonical base64 (what the bridge sends) is kept as it came; any
        // other is written anew from its bytes, as a file would carry it.
        bytes = canonicalBase64Bytes(img.data);
        if (bytes) b64 = img.data;
        else {
            try {
                bytes = base64ToBytes(img.data);
            } catch {
                bytes = null;
            }
        }
    }
    // Through a sealed channel the research's own bytes: its hash taken as it named it (ImageFetchDeps.sealed).
    if (!bytes || (!sealed && await deps.sha256Hex(bytes) !== sha)) return null;
    return { sha, mime, bytes, ...(b64 !== undefined ? { b64 } : {}) };
}

/**
 * The images `refs` from the bridge (`url`: its `<token>/images`), each
 * checked against its hash, as the data URL the file with its images in it
 * would carry. Throws ImagesNotResolved (or the network's error) when any
 * one cannot be had: the bridge lacks it, refuses, keeps failing, or sends
 * bytes that do not give the hash (once more asked, then given up).
 */
export async function fetchImagesByHash(url: string, refs: readonly ImageRef[], deps: ImageFetchDeps, signal?: AbortSignal): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const wanted = new Map(refs.map(r => [r.sha, r]));
    const sealed = !!deps.sealed?.(url);
    const queue: string[][] = imageAsks(wanted.values());
    /** Hashes whose bytes did not give them once: asked once more. */
    const mismatched = new Set<string>();
    let failed: unknown = null;

    const handle = async (batch: string[]): Promise<void> => {
        const answer = await askImages(url, batch, deps, signal);
        if (failed) return;
        if (answer.missing.length) throw new ImagesNotResolved(`not at the bridge: ${answer.missing.length}`);
        const open = new Set(batch);
        const again: string[] = [];
        for (const img of answer.images) {
            const sha = img.sha.toLowerCase();
            const ref = wanted.get(sha);
            // Only what was asked, once: nothing is ever kept under a hash not asked for.
            if (!ref || !open.delete(sha)) continue;
            const got = await checkedImage(img, ref, deps, sealed);
            if (got && 'wrongType' in got) throw new ImagesNotResolved(`unexpected type ${img.mime}`);
            if (got) {
                out.set(sha, arrivedImageUrl(got));
                continue;
            }
            if (mismatched.has(sha)) throw new ImagesNotResolved(`image does not give its hash: ${sha}`);
            mismatched.add(sha);
            again.push(sha);
        }
        for (const sha of answer.more) if (open.delete(sha)) again.push(sha);
        if (open.size) throw new ImagesNotResolved(`not answered: ${open.size}`);
        // An answer gives at least one image (or says why not): one with none would ask for ever.
        if (again.length === batch.length && !answer.images.length) throw new ImagesNotResolved('answer without images');
        if (again.length) queue.push(again);
    };

    const running = new Set<Promise<void>>();
    while (!failed && (queue.length || running.size)) {
        while (!failed && queue.length && running.size < imageConcurrency(url, deps)) {
            const batch = queue.shift()!;
            const job: Promise<void> = handle(batch)
                .catch(err => { failed ??= err; })
                .finally(() => { running.delete(job); });
            running.add(job);
        }
        if (running.size) await Promise.race(running);
    }
    if (failed) throw failed;
    return out;
}

/** The size of the small pictures asked for (px, the shorter side): as the app's own previews (PREVIEW_PX). */
export const REMOTE_THUMB_PX = 256;
/** The larger small picture, where one of REMOTE_THUMB_PX would be drawn soft (a portrait on a fine display). */
export const REMOTE_THUMB_LARGE_PX = 512;
/** Most small pictures one ask names. */
export const REMOTE_THUMB_BATCH = 60;

/** A small picture of an image that stays in the research; `whole`: the image itself, small already (checked against its hash). */
export interface RemoteThumb {
    sha: string;
    mime: string;
    bytes: Uint8Array;
    whole: boolean;
}

/** Bytes that begin as a JPEG file does. */
const isJpeg = (b: Uint8Array): boolean => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/**
 * Small pictures of the images `refs` (≤ REMOTE_THUMB_BATCH) from a bridge
 * with `ged.imageThumbs`: only for showing, never an image of the tree. The
 * hash named is the original's, so a small copy is not checked against it;
 * it must be a JPEG. One sent whole (small already) is checked as any image.
 * Asked once: `more` and a network error are the caller's (remote-thumbs.ts).
 */
export async function fetchThumbBatch(url: string, refs: readonly ImageRef[], deps: ImageFetchDeps, signal?: AbortSignal, px = REMOTE_THUMB_PX): Promise<{ thumbs: RemoteThumb[]; missing: string[]; more: string[] }> {
    const wanted = new Map(refs.map(r => [r.sha, r]));
    const answer = await askImagesOnce(url, [...wanted.keys()], deps, signal, px);
    const thumbs: RemoteThumb[] = [];
    const missing = answer.missing.filter(s => wanted.has(s));
    for (const img of answer.images) {
        const sha = img.sha.toLowerCase();
        const ref = wanted.get(sha);
        if (!ref || !wanted.delete(sha)) continue;
        if (thumbOf(img.thumb).thumb === undefined) {
            const got = await checkedImage(img, ref, deps, !!deps.sealed?.(url));
            if (got && !('wrongType' in got)) thumbs.push({ sha, mime: got.mime, bytes: got.bytes, whole: true });
            else missing.push(sha);
            continue;
        }
        let bytes: Uint8Array | null = img.bytes ?? null;
        if (img.data !== undefined) {
            try {
                bytes = base64ToBytes(img.data);
            } catch {
                bytes = null;
            }
        }
        if (bytes && img.mime.toLowerCase() === 'image/jpeg' && isJpeg(bytes)) thumbs.push({ sha, mime: 'image/jpeg', bytes, whole: false });
        else missing.push(sha);
    }
    return { thumbs, missing, more: answer.more.filter(s => wanted.has(s)) };
}

/** Why an image could not be had: the bridge is not reachable (or refuses), it did not answer in time, or it lacks the image. */
export type ImageFailReason = 'offline' | 'timeout' | 'missing';

/** A batch the bridge could not be asked for (after asking again): why. */
export class ImageBatchFailed extends Error {
    constructor(readonly reason: Exclude<ImageFailReason, 'missing'>, cause?: unknown) {
        super(`images not had: ${reason}`);
        this.name = 'ImageBatchFailed';
        if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
    }
}

/** What one batch brought (fetchImageBatch). */
export interface ImageBatchResult {
    /** Each image had, checked against its hash, by its hash (its data URL: arrivedImageUrl). */
    images: Map<string, ArrivedImage>;
    /** Not to be had from the bridge: it lacks them, or sends what is not them (twice), or another type. */
    missing: string[];
    /** Did not fit into the answer: to be asked again. */
    more: string[];
}

/**
 * One batch of images (≤ IMAGE_BATCH) from the bridge, each checked against
 * its hash, image by image (images arriving later, spec 116): what came,
 * what the bridge lacks and what did not fit. A network error, a 5xx or an
 * answer cut short is asked again (IMAGE_RETRY_MS); when it still fails it
 * throws ImageBatchFailed with why. `signal` stops it (an AbortError).
 */
export async function fetchImageBatch(url: string, refs: readonly ImageRef[], deps: ImageFetchDeps, signal?: AbortSignal): Promise<ImageBatchResult> {
    const wanted = new Map(refs.map(r => [r.sha, r]));
    const out: ImageBatchResult = { images: new Map(), missing: [], more: [] };
    const sealed = !!deps.sealed?.(url);
    let ask = [...wanted.keys()];
    /** Bytes that did not give their hash once: asked once more. */
    const mismatched = new Set<string>();
    while (ask.length) {
        let answer: ImagesAnswer;
        try {
            answer = await askImages(url, ask, deps, signal);
        } catch (err) {
            if (signal?.aborted || (err as Error)?.name === 'AbortError') throw abortError();
            throw new ImageBatchFailed(err instanceof ImagesTimedOut ? 'timeout' : 'offline', err);
        }
        if (signal?.aborted) throw abortError();
        const open = new Set(ask);
        const again: string[] = [];
        for (const img of answer.images) {
            const sha = img.sha.toLowerCase();
            const ref = wanted.get(sha);
            // Only what was asked, once: nothing is ever kept under a hash not asked for.
            if (!ref || !open.delete(sha)) continue;
            const got = await checkedImage(img, ref, deps, sealed);
            if (got && 'bytes' in got) {
                out.images.set(sha, got);
            } else if (got || mismatched.has(sha)) {
                out.missing.push(sha);
            } else {
                mismatched.add(sha);
                again.push(sha);
            }
        }
        for (const sha of answer.missing) if (open.delete(sha)) out.missing.push(sha);
        for (const sha of answer.more) if (open.delete(sha)) out.more.push(sha);
        // Neither given nor said why: as not had.
        for (const sha of open) out.missing.push(sha);
        ask = again;
    }
    return out;
}

// ==================== THE IMAGES ALREADY HELD ====================

/** The images of the last file loaded: one research, exactly that file's images. */
let held: { researchId: string; bySha: Map<string, string> } | null = null;

/** Forget the images held (a file with its images in it was loaded, or none were taken). */
export function forgetHeldImages(): void {
    held = null;
}

/** The hashes of the images held for `researchId` (tests, diagnostics). */
export function heldImageShas(researchId: string): string[] {
    return held && held.researchId === researchId.toLowerCase() ? [...held.bySha.keys()] : [];
}

/** How a resolve went: how many images came from where. */
export interface ImagesResolved {
    images: Map<string, string>;
    /** From the images of the last file. */
    held: number;
    /** Found in the tree stored for the research (hashed). */
    seeded: number;
    /** Downloaded from the bridge. */
    fetched: number;
}

/**
 * Every image `refs` names, as data URLs by hash: those of the last file
 * loaded, then (a new session, another research) the stored tree's own,
 * found by hashing them, and the rest from the bridge at `imagesUrl`.
 * Throws when any cannot be had (the caller loads the whole file). After
 * success the images held are exactly these (the same strings the parsed
 * tree carries). `files`: hashes of files the file names by name alone
 * (findNamedFileShas) — taken only when the tree holds them as a file that is no
 * image (an attachment's PDF), never asked of the bridge, none missed.
 */
export async function resolveImageRefs(
    o: { researchId: string | null; refs: readonly ImageRef[]; imagesUrl: string; files?: readonly string[]; signal?: AbortSignal },
    deps: ImageResolveDeps,
    later?: ImageRef[],
): Promise<ImagesResolved> {
    const researchId = o.researchId ? o.researchId.toLowerCase() : null;
    const known = researchId && held?.researchId === researchId ? held.bySha : null;
    // Bytes left from an earlier load that was never stored are no use now.
    forgetImageBytes();
    const images = new Map<string, string>();
    const want = new Map<string, ImageRef>();
    for (const ref of o.refs) {
        const url = known?.get(ref.sha);
        if (url && headOf(url) === `data:${ref.mime};base64,`) images.set(ref.sha, url);
        else want.set(ref.sha, ref);
    }
    const files = new Set<string>();
    for (const sha of o.files ?? []) {
        if (images.has(sha)) continue;
        const url = known?.get(sha);
        const head = url ? headOf(url) : '';
        if (url && head && !head.startsWith('data:image/')) images.set(sha, url);
        else files.add(sha);
    }
    const fromHeld = images.size;
    let seeded = 0;
    // Pooled here already (the image catalog knows its hash): its reference, no image read or hashed.
    if (deps.pooledBySha && (want.size || files.size)) {
        for (const [sha, ref] of await deps.pooledBySha([...want.keys(), ...files])) {
            const head = headOf(ref);
            const wanted = want.get(sha);
            if (wanted && head === `data:${wanted.mime};base64,`) {
                images.set(sha, ref);
                want.delete(sha);
                seeded++;
            } else if (files.has(sha) && head && !head.startsWith('data:image/')) {
                images.set(sha, ref);
                files.delete(sha);
                seeded++;
            }
        }
    }
    // A new session (or another research): the stored tree's images, hashed once. Its other files (few: an
    // attachment's PDF) whenever the file names one not held — one added here since comes back by its name.
    const seedImages = !known && want.size > 0;
    if ((seedImages || files.size) && researchId) {
        for (const url of await deps.treeImages(researchId)) {
            const image = url.startsWith('data:image/');
            if (!(seedImages && want.size) && !files.size) break;
            if (image ? !(seedImages && want.size) : !files.size) continue;
            const bytes = dataUrlBytes(url);
            if (!bytes) continue;
            const sha = await deps.sha256Hex(bytes);
            if (!image) {
                if (!files.delete(sha)) continue;
                images.set(sha, url);
                seeded++;
                continue;
            }
            const ref = want.get(sha);
            if (!ref || !url.startsWith(`data:${ref.mime};base64,`)) continue;
            images.set(sha, url);
            want.delete(sha);
            seeded++;
        }
    }
    let fetched = 0;
    if (later) {
        // Left for later (images arriving later): none asked of the bridge here.
        later.push(...want.values());
        want.clear();
    }
    if (want.size) {
        const got = await fetchImagesByHash(o.imagesUrl, [...want.values()], deps, o.signal);
        for (const [sha, url] of got) images.set(sha, url);
        fetched = got.size;
    }
    for (const ref of o.refs) {
        if (!images.has(ref.sha) && !later) throw new ImagesNotResolved(`not resolved: ${ref.sha}`);
    }
    // A copy: the images that come later join the ones held, never the map handed out.
    if (researchId) held = { researchId, bySha: new Map(images) };
    return { images, held: fromHeld, seeded, fetched };
}

/**
 * Images just stored in the pool (spec 135, D6; image-intern.ts): the images
 * held take their references, so the held map keeps no copy the tree let go.
 */
export function internHeldImages(map: ReadonlyMap<string, string>): void {
    if (!held || map.size === 0) return;
    for (const [sha, url] of held.bySha) {
        const ref = map.get(url);
        if (ref !== undefined) held.bySha.set(sha, ref);
    }
}

/** The pooled images the held images name (spec 135, D7: the pool's cleanup keeps them). */
export function heldImageIds(): string[] {
    const out: string[] = [];
    if (held) for (const url of held.bySha.values()) { const id = poolIdOf(url); if (id) out.push(id); }
    return out;
}

/**
 * The images `refs` the bridge gives, one ask after another (`url`: its
 * `<token>/images`), as data URLs by hash; those it does not have, or cannot
 * give now, are simply not among them.
 */
export async function fetchImagesHad(url: string, refs: readonly ImageRef[], deps: ImageFetchDeps, signal?: AbortSignal): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const wanted = new Map(refs.map(r => [r.sha, r]));
    const queue = imageAsks(wanted.values());
    while (queue.length) {
        const ask = queue.shift()!;
        let got: ImageBatchResult;
        try {
            got = await fetchImageBatch(url, ask.map(sha => wanted.get(sha)!), deps, signal);
        } catch (err) {
            if (signal?.aborted) throw err;
            break;
        }
        for (const [sha, img] of got.images) out.set(sha, arrivedImageUrl(img));
        // An answer with none of them, only "more", would be asked for ever.
        if (got.more.length && got.more.length < ask.length) queue.unshift(got.more);
    }
    return out;
}

/** Images had since for the research whose images are held (images arriving later): held with them. */
export function addHeldImages(researchId: string, images: ReadonlyMap<string, string>): void {
    const id = researchId.toLowerCase();
    if (!held || held.researchId !== id) return;
    for (const [sha, url] of images) held.bySha.set(sha, url);
}

/** What the app holds of the images a file names (resolveHeldImageRefs), and what is still to come. */
export interface ImagesHeldResolved extends ImagesResolved {
    /** The images neither held nor in the stored tree: to come from the bridge (images arriving later). */
    pending: ImageRef[];
}

/**
 * The images `refs` names that the app holds — those of the last file
 * loaded, then the stored tree's own (hashed) — without asking the bridge
 * (the tree shows before its other images come, spec 116). The images held
 * are then these; the rest come with addHeldImages. `files` as for
 * resolveImageRefs.
 */
export async function resolveHeldImageRefs(
    o: { researchId: string | null; refs: readonly ImageRef[]; files?: readonly string[] },
    deps: Pick<ImageResolveDeps, 'treeImages' | 'sha256Hex'>,
): Promise<ImagesHeldResolved> {
    const pending: ImageRef[] = [];
    const noBridge: ImageResolveDeps = {
        ...deps,
        fetch: () => Promise.reject(new Error('no bridge asked')),
        sleep: () => Promise.resolve(),
    };
    const got = await resolveImageRefs({ ...o, imagesUrl: '' }, noBridge, pending);
    return { ...got, pending };
}
