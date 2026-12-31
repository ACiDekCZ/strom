/**
 * A long text as a side record keeps it (backups, share baselines): its UTF-8
 * bytes compressed, and with encryption on compressed first and encrypted
 * after, stored as bytes (no base64). The text of a tree shrinks to about a
 * quarter; encrypted before it was compressed it did not shrink at all.
 */

import { bytesToBase64 } from './base64.js';
import { yieldToPage } from './heavy-work.js';
import { CryptoSession, type EncryptedData } from './crypto.js';

export interface PackedText {
    /** The form's number: another one (a newer app's) is not read, nor touched. */
    v: 1;
    /** Compressed with gzip (absent: the browser had no CompressionStream). */
    gz?: 1;
    /** Encrypted with the session's key (both, base64). */
    iv?: string;
    salt?: string;
    data: ArrayBuffer;
}

/** A record's packed text this version reads. */
export function isPackedText(value: unknown): value is PackedText {
    const p = value as PackedText | null | undefined;
    return !!p && typeof p === 'object' && p.v === 1 && typeof p.data?.byteLength === 'number';
}

/** Whether a packed text is encrypted. */
export function isSealed(p: PackedText): boolean {
    return p.iv !== undefined;
}

/** Bytes handed to the (de)compression at once, and its work between two pauses (ms). */
const STREAM_BYTES = 128 * 1024;
const STREAM_SLICE_MS = 30;

/** Browsers (de)compress on the page's thread as fast as they are fed: fed in pieces, the page goes on between them (spec 160 K6.1). */
async function feed(parts: readonly Uint8Array[], writer: WritableStreamDefaultWriter<BufferSource>): Promise<void> {
    let since = Date.now();
    for (const part of parts) {
        for (let at = 0; at < part.length; at += STREAM_BYTES) {
            await writer.write(part.subarray(at, at + STREAM_BYTES) as BufferSource);
            // A hidden page has nothing to let go (and its timers come once a second).
            if (Date.now() - since < STREAM_SLICE_MS || (typeof document !== 'undefined' && document.hidden)) continue;
            await yieldToPage();
            since = Date.now();
        }
    }
    await writer.close();
}

async function through(bytes: Uint8Array | readonly Uint8Array[], stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
    // Read from the start: a stream nobody reads takes no more.
    const out = new Response(stream.readable as ReadableStream<Uint8Array>).arrayBuffer();
    // A failure is told by the reading side; the writing side's own promises only repeat it.
    feed(bytes instanceof Uint8Array ? [bytes] : bytes, stream.writable.getWriter()).catch(() => {});
    return new Uint8Array(await out);
}

function ownBuffer(bytes: Uint8Array): ArrayBuffer {
    return bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer as ArrayBuffer : bytes.slice().buffer as ArrayBuffer;
}

/** Characters encoded at once: the page goes on between the pieces of a longer text (spec 160 K6.1). */
const ENCODE_CHARS = 1024 * 1024;

/** The UTF-8 bytes of `text` in pieces. */
export async function utf8Pieces(text: string): Promise<Uint8Array[]> {
    const encoder = new TextEncoder();
    const out: Uint8Array[] = [];
    for (let at = 0; at < text.length || at === 0;) {
        let to = Math.min(text.length, at + ENCODE_CHARS);
        // Never between the two halves of one character.
        const last = to < text.length ? text.charCodeAt(to - 1) : 0;
        if (last >= 0xd800 && last <= 0xdbff) to--;
        if (at > 0) await yieldToPage();
        out.push(encoder.encode(text.slice(at, to)));
        if (to >= text.length) break;
        at = to;
    }
    return out;
}

/** Pieces of bytes in one. */
export function joinedBytes(parts: readonly Uint8Array[], before: Uint8Array = new Uint8Array(0)): Uint8Array {
    if (parts.length === 1 && before.length === 0) return parts[0];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, before.length));
    out.set(before);
    let at = before.length;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
}

/** Pack `text`; `encrypted`: with the session's key (throws while it is locked, never packed in the open instead). */
export async function packText(text: string, encrypted: boolean): Promise<PackedText> {
    if (encrypted && !CryptoSession.isUnlocked()) throw new Error('Encryption enabled but session locked');
    const pieces = await utf8Pieces(text);
    let bytes: Uint8Array | null = null;
    let gz = false;
    if (typeof CompressionStream !== 'undefined') {
        try {
            bytes = await through(pieces, new CompressionStream('gzip'));
            gz = true;
        } catch {
            // Kept uncompressed.
        }
    }
    bytes ??= joinedBytes(pieces);
    const base = { v: 1 as const, ...(gz ? { gz: 1 as const } : {}) };
    if (!encrypted) return { ...base, data: ownBuffer(bytes) };
    const sealed = await CryptoSession.encryptBytes(bytes);
    return { ...base, iv: sealed.iv, salt: sealed.salt, data: sealed.data };
}

/** The text of `p`; throws when it is encrypted and the session is locked or has another key. */
export async function unpackText(p: PackedText): Promise<string> {
    let bytes = p.iv !== undefined
        ? await CryptoSession.decryptBytes({ iv: p.iv, salt: p.salt ?? '', data: p.data })
        : new Uint8Array(p.data);
    if (p.gz) bytes = await through(bytes, new DecompressionStream('gzip'));
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
}

/** A sealed text in the form a password is tried on (encryption-migrate.ts), null when it is not encrypted. */
export function sealedAsEncrypted(p: unknown): EncryptedData | null {
    if (!isPackedText(p) || p.iv === undefined || p.salt === undefined) return null;
    return { encrypted: true, version: 1, salt: p.salt, iv: p.iv, data: bytesToBase64(new Uint8Array(p.data)) };
}
