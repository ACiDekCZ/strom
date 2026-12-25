/**
 * A long text as a side record keeps it (backups, share baselines): its UTF-8
 * bytes compressed, and with encryption on compressed first and encrypted
 * after, stored as bytes (no base64). The text of a tree shrinks to about a
 * quarter; encrypted before it was compressed it did not shrink at all.
 */

import { bytesToBase64 } from './base64.js';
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

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
    const writer = stream.writable.getWriter();
    // A failure is told by the reading side; the writing side's own promises only repeat it.
    writer.write(bytes as BufferSource).catch(() => {});
    writer.close().catch(() => {});
    return new Uint8Array(await new Response(stream.readable as ReadableStream<Uint8Array>).arrayBuffer());
}

function ownBuffer(bytes: Uint8Array): ArrayBuffer {
    return bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer as ArrayBuffer : bytes.slice().buffer as ArrayBuffer;
}

/** Pack `text`; `encrypted`: with the session's key (throws while it is locked, never packed in the open instead). */
export async function packText(text: string, encrypted: boolean): Promise<PackedText> {
    if (encrypted && !CryptoSession.isUnlocked()) throw new Error('Encryption enabled but session locked');
    let bytes: Uint8Array = new TextEncoder().encode(text);
    let gz = false;
    if (typeof CompressionStream !== 'undefined') {
        try {
            bytes = await through(bytes, new CompressionStream('gzip'));
            gz = true;
        } catch {
            // Kept uncompressed.
        }
    }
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
