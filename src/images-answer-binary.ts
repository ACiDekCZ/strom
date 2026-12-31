/**
 * The bridge's answer of `POST images` (`{"images":[{sha, mime, data}],
 * "missing":[], "more":[]}`, each image's bytes in base64) as bytes: where the
 * answer is opened — the worker opening a device's sealed answer
 * (heavy-job.ts) — the base64 is decoded once and the page gets the images'
 * bytes in one buffer handed over without a copy. The page never holds the
 * answer's text, its parsed strings or a data URL of an image that came
 * (spec 159: those copies took a phone's page over 1 GB while a tree's photos
 * came).
 *
 *     "SIMG1\n" · u32 (LE) length of the head · head (UTF-8 JSON
 *     {images: [{sha, mime, len, thumb?}], missing, more}) · the images' bytes in
 *     that order
 *
 * Only inside the app (a Response the tunnel hands its caller with
 * IMAGES_BINARY_TYPE): never sent, never stored.
 */

import { canonicalBase64Bytes, base64ToBytes } from './base64.js';

/** The Content-Type of an answer of `POST images` as bytes. */
export const IMAGES_BINARY_TYPE = 'application/x-strom-images';

const MAGIC = 'SIMG1\n';

/** One image of an answer: its hash and type as the bridge said them, and its bytes. */
export interface AnswerImage {
    sha: string;
    mime: string;
    bytes: Uint8Array;
    /** Not the image itself but its small copy, this many px on its shorter side (asked with `thumb`). */
    thumb?: number;
}

export interface BinaryImagesAnswer {
    images: AnswerImage[];
    missing: string[];
    more: string[];
}

/** A small copy is told from the image itself all the way: anything there but nothing marks it. */
export function thumbOf(v: unknown): { thumb?: number } {
    return v === undefined || v === null || v === false ? {} : { thumb: typeof v === 'number' ? v : 0 };
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');

/**
 * The bridge's JSON answer (`body`: its UTF-8 bytes) as bytes; null when it is
 * not one (anything else, a base64 that does not decode): the caller then
 * hands the answer on as it came.
 */
export function packImagesAnswer(body: Uint8Array): Uint8Array | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(new TextDecoder().decode(body));
    } catch {
        return null;
    }
    const b = parsed as { images?: unknown; missing?: unknown; more?: unknown } | null;
    if (!b || typeof b !== 'object' || !Array.isArray(b.images) || !strings(b.missing ?? []) || !strings(b.more ?? [])) return null;
    const list: AnswerImage[] = [];
    for (const img of b.images as unknown[]) {
        const i = img as { sha?: unknown; mime?: unknown; data?: unknown; thumb?: unknown } | null;
        if (!i || typeof i.sha !== 'string' || typeof i.mime !== 'string' || typeof i.data !== 'string') return null;
        let bytes = canonicalBase64Bytes(i.data);
        if (!bytes) {
            try {
                bytes = base64ToBytes(i.data);
            } catch {
                return null;
            }
        }
        list.push({ sha: i.sha, mime: i.mime, bytes, ...thumbOf(i.thumb) });
    }
    const head = new TextEncoder().encode(JSON.stringify({
        images: list.map(i => ({ sha: i.sha, mime: i.mime, len: i.bytes.byteLength, ...thumbOf(i.thumb) })),
        missing: b.missing ?? [],
        more: b.more ?? [],
    }));
    const magic = new TextEncoder().encode(MAGIC);
    const total = magic.length + 4 + head.length + list.reduce((n, i) => n + i.bytes.byteLength, 0);
    const out = new Uint8Array(total);
    out.set(magic, 0);
    new DataView(out.buffer).setUint32(magic.length, head.length, true);
    out.set(head, magic.length + 4);
    let at = magic.length + 4 + head.length;
    for (const i of list) {
        out.set(i.bytes, at);
        at += i.bytes.byteLength;
    }
    return out;
}

/**
 * An answer packed by packImagesAnswer read back; null when it is not one or
 * is cut short. Each image's bytes are a buffer of their own (keeping one
 * image does not keep the whole answer).
 */
export function unpackImagesAnswer(buf: ArrayBuffer): BinaryImagesAnswer | null {
    const all = new Uint8Array(buf);
    const magic = new TextEncoder().encode(MAGIC);
    if (all.length < magic.length + 4 || magic.some((c, i) => all[i] !== c)) return null;
    const headLen = new DataView(buf).getUint32(magic.length, true);
    const start = magic.length + 4;
    if (start + headLen > all.length) return null;
    let head: unknown;
    try {
        head = JSON.parse(new TextDecoder().decode(all.subarray(start, start + headLen)));
    } catch {
        return null;
    }
    const h = head as { images?: unknown; missing?: unknown; more?: unknown } | null;
    if (!h || !Array.isArray(h.images) || !strings(h.missing) || !strings(h.more)) return null;
    const images: AnswerImage[] = [];
    let at = start + headLen;
    for (const img of h.images as unknown[]) {
        const i = img as { sha?: unknown; mime?: unknown; len?: unknown; thumb?: unknown } | null;
        if (!i || typeof i.sha !== 'string' || typeof i.mime !== 'string' || typeof i.len !== 'number' || !(i.len >= 0)) return null;
        if (at + i.len > all.length) return null;
        images.push({ sha: i.sha, mime: i.mime, bytes: new Uint8Array(buf.slice(at, at + i.len)), ...thumbOf(i.thumb) });
        at += i.len;
    }
    if (at !== all.length) return null;
    return { images, missing: h.missing, more: h.more };
}
