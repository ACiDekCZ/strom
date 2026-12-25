/**
 * The JSON of tree data with its images whole, stored without them: each
 * image (a long data URL) goes into the image pool and the text keeps its
 * reference. The text is read piece by piece (a file of gigabytes is never
 * held whole) and nothing else in it changes: with the images put back it is
 * the same text to the byte (sameJson checks it).
 */

import { POOL_REF } from './image-ref.js';
import { POOL_MIN_LENGTH, loadImageUrls } from './media-pool.js';

/** Bytes of a file read at once. */
const PIECE = 8 * 1024 * 1024;
/** Characters of images handed to the pool at once. */
const BATCH = 16 * 1024 * 1024;
const START = '"data:';

async function* piecesOf(json: string | Blob, piece: number): AsyncGenerator<string> {
    if (typeof json === 'string') { yield json; return; }
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    for (let at = 0; at < json.size; at += piece) {
        yield decoder.decode(await json.slice(at, at + piece).arrayBuffer(), { stream: true });
    }
    yield decoder.decode();
}

/**
 * `json` with each of its long data URLs replaced by a reference. `store`
 * puts a batch of them into the pool and gives url → content id.
 * `size`: bytes of a file read at once.
 * Only whole string values without an escape are taken; any other stays.
 */
export async function takeImagesOut(json: string | Blob, store: (urls: Set<string>) => Promise<Map<string, string>>, size = PIECE): Promise<string> {
    const out: string[] = [];
    /** Images waiting for their batch: url → where in `out` it stands. */
    let waiting = new Map<string, number[]>();
    let waitingChars = 0;
    const flush = async (): Promise<void> => {
        if (!waiting.size) return;
        const ids = await store(new Set(waiting.keys()));
        for (const [url, places] of waiting) {
            const id = ids.get(url);
            const text = JSON.stringify(id ? POOL_REF + id : url);
            for (const at of places) out[at] = text;
        }
        waiting = new Map();
        waitingChars = 0;
    };
    let buf = '';
    /** The last character given out (a quote after a backslash starts no string). */
    let before = '';
    const emit = (text: string): void => {
        if (!text) return;
        out.push(text);
        before = text[text.length - 1];
    };
    const scan = async (last: boolean): Promise<void> => {
        let pos = 0;
        for (;;) {
            const at = buf.indexOf(START, pos);
            if (at < 0) {
                const end = last ? buf.length : Math.max(pos, buf.length - START.length);
                emit(buf.slice(pos, end));
                buf = buf.slice(end);
                return;
            }
            const end = buf.indexOf('"', at + 1);
            // The string goes on in the next piece (or what follows its quote is not here yet).
            if (!last && (end < 0 || end + 1 >= buf.length)) {
                emit(buf.slice(pos, at));
                buf = buf.slice(at);
                return;
            }
            const escaped = (at > pos ? buf[at - 1] : before) === '\\';
            const url = end < 0 || escaped || end - at - 1 < POOL_MIN_LENGTH || buf[end + 1] === ':' ? '' : buf.slice(at + 1, end);
            if (!url || url.includes('\\')) {
                emit(buf.slice(pos, at + START.length));
                pos = at + START.length;
                continue;
            }
            emit(buf.slice(pos, at));
            const place = out.push('') - 1;
            before = '"';
            const places = waiting.get(url);
            if (places) places.push(place);
            else { waiting.set(url, [place]); waitingChars += url.length; }
            pos = end + 1;
            if (waitingChars >= BATCH) await flush();
        }
    };
    for await (const piece of piecesOf(json, size)) {
        buf += piece;
        await scan(false);
    }
    await scan(true);
    await flush();
    return out.join('');
}

/** `value` with the references to `urls`' ids replaced by their images (in place). */
function fill(value: unknown, urls: ReadonlyMap<string, string>): unknown {
    if (typeof value === 'string') return value.charCodeAt(0) === 0 && value.startsWith(POOL_REF) ? urls.get(value.slice(POOL_REF.length)) ?? value : value;
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) value[i] = fill(value[i], urls);
    } else if (value && typeof value === 'object') {
        const obj = value as Record<string, unknown>;
        for (const k of Object.keys(obj)) {
            const next = fill(obj[k], urls);
            if (next !== obj[k]) obj[k] = next;
        }
    }
    return value;
}

/** The data of a text takeImagesOut made, its images (`ids`) whole again; null when the pool no longer has one of them. */
export async function parseWithImages(text: string, ids: readonly string[]): Promise<unknown> {
    const data = JSON.parse(text) as unknown;
    if (!ids.length) return data;
    const urls = await loadImageUrls(ids);
    if (ids.some(id => !urls.has(id))) return null;
    return fill(data, urls);
}

/** The references of `text` (JSON) to other ids: `ids` says which (old id → new id). */
export function renameImages(text: string, ids: ReadonlyMap<string, string>): string {
    return ids.size === 0 ? text : text.replace(REF, (ref, id: string) => ids.has(id) ? JSON.stringify(POOL_REF + ids.get(id)) : ref);
}

const REF = /"\\u0000sm:([pe]:[0-9a-f]+)"/g;

/** Whether `text` with its images `ids` put back is `original` to the byte. */
export async function sameJson(text: string, ids: ReadonlySet<string>, original: string | Blob): Promise<boolean> {
    let pos = 0;
    const encoder = new TextEncoder();
    const next = async (part: string): Promise<boolean> => {
        if (typeof original === 'string') {
            if (!original.startsWith(part, pos)) return false;
            pos += part.length;
            return true;
        }
        const want = encoder.encode(part);
        const got = new Uint8Array(await original.slice(pos, pos + want.length).arrayBuffer());
        pos += want.length;
        return got.length === want.length && got.every((b, i) => b === want[i]);
    };
    let at = 0;
    for (const m of text.matchAll(REF)) {
        if (!ids.has(m[1])) continue;
        const url = (await loadImageUrls([m[1]])).get(m[1]);
        if (!url || !await next(text.slice(at, m.index)) || !await next(`"${url}"`)) return false;
        at = m.index! + m[0].length;
    }
    return await next(text.slice(at)) && pos === (typeof original === 'string' ? original.length : original.size);
}
