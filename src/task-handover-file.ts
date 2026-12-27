/**
 * What a file dropped into the app is (spec 201, §2.5): a task handed over, a
 * result, a wrapped gift, or some other archive. Told from the inside of the
 * zip, never from its name: `strom-task.json` lies plainly in it. Only the end
 * of the file, its directory and that one small entry are read, so a file of a
 * gigabyte costs nothing. This only decides what is offered; the file itself is
 * read and judged by the research. No DOM, no texts of the app.
 *
 * The file is untrusted: every offset is checked against the file, every size
 * bounded, and what the description says is data (task-handover.ts).
 */

import { crc32 } from './zip.js';
import { HANDOVER_FILE_MAX, handoverRec } from './task-handover.js';

/** The description inside a file with a task or a result. */
export const HANDOVER_ENTRY = 'strom-task.json';
/** The two files a wrapped gift has at its top. */
const GIFT_ENTRIES = ['Začít zde.html', 'rodokmen.json'] as const;
/** The largest description read (its texts of several tasks included). */
const ENTRY_MAX = 8 * 1024 * 1024;
/** The largest directory read. */
const DIRECTORY_MAX = 32 * 1024 * 1024;
const COMMENT_MAX = 0xffff;

export type HandoverFileSaid =
    | { kind: 'task' | 'result' }
    /** Of the handover, but of a kind this app does not know (a newer Strom made it). */
    | { kind: 'newer' }
    /** A wrapped gift, thrown in by mistake. */
    | { kind: 'gift' }
    /** Another zip. */
    | { kind: 'foreign' }
    /** Not a zip at all. */
    | { kind: 'none' }
    /** A zip that is not whole, or whose description cannot be read. */
    | { kind: 'broken' }
    | { kind: 'too-big'; is: number; max: number };

class Broken extends Error {}

async function bytes(file: Blob, from: number, to: number): Promise<DataView> {
    if (!(from >= 0 && from <= to && to <= file.size)) throw new Broken();
    const buf = await file.slice(from, to).arrayBuffer();
    if (buf.byteLength !== to - from) throw new Broken();
    return new DataView(buf);
}

/** A 64-bit number that a file can really have. */
function big(v: DataView, at: number): number {
    const n = v.getBigUint64(at, true);
    if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Broken();
    return Number(n);
}

interface Entry { name: string; method: number; flags: number; crc: number; packed: number; size: number; at: number }

/** Where the directory is, from the end of the file; null: no zip ends here. */
async function directory(file: Blob): Promise<{ from: number; size: number } | null> {
    const start = Math.max(0, file.size - 22 - COMMENT_MAX);
    const tail = await bytes(file, start, file.size);
    for (let i = tail.byteLength - 22; i >= 0; i--) {
        if (tail.getUint32(i, true) !== 0x06054b50 || i + 22 + tail.getUint16(i + 20, true) !== tail.byteLength) continue;
        const size = tail.getUint32(i + 12, true);
        const from = tail.getUint32(i + 16, true);
        const end = start + i;
        if (size !== 0xffffffff && from !== 0xffffffff && tail.getUint16(i + 10, true) !== 0xffff) {
            if (from + size > end) throw new Broken();
            return { from, size };
        }
        // Zip64: the real numbers are in its own end record, found by the locator just before this one.
        const loc = await bytes(file, end - 20, end);
        if (loc.getUint32(0, true) !== 0x07064b50) throw new Broken();
        const at = big(loc, 8);
        const rec = await bytes(file, at, at + 56);
        if (rec.getUint32(0, true) !== 0x06064b50) throw new Broken();
        const z = { size: big(rec, 40), from: big(rec, 48) };
        if (z.from + z.size > at) throw new Broken();
        return z;
    }
    return null;
}

async function entries(file: Blob, dir: { from: number; size: number }): Promise<Entry[]> {
    if (dir.size > DIRECTORY_MAX) throw new Broken();
    const v = await bytes(file, dir.from, dir.from + dir.size);
    const text = new TextDecoder('utf-8');
    const out: Entry[] = [];
    for (let i = 0; i < v.byteLength;) {
        if (i + 46 > v.byteLength || v.getUint32(i, true) !== 0x02014b50) throw new Broken();
        const nameLen = v.getUint16(i + 28, true);
        const extraLen = v.getUint16(i + 30, true);
        const next = i + 46 + nameLen + extraLen + v.getUint16(i + 32, true);
        if (next > v.byteLength) throw new Broken();
        const e: Entry = {
            name: text.decode(new Uint8Array(v.buffer, i + 46, nameLen)), flags: v.getUint16(i + 8, true), method: v.getUint16(i + 10, true),
            crc: v.getUint32(i + 16, true), packed: v.getUint32(i + 20, true), size: v.getUint32(i + 24, true), at: v.getUint32(i + 42, true),
        };
        // Zip64 of one entry: only the numbers that did not fit, in this order.
        const extraEnd = i + 46 + nameLen + extraLen;
        for (let x = i + 46 + nameLen; x + 4 <= extraEnd;) {
            const end = x + 4 + v.getUint16(x + 2, true);
            if (v.getUint16(x, true) === 1 && end <= extraEnd) {
                let at = x + 4;
                const wide = (n: number): number => {
                    if (n !== 0xffffffff) return n;
                    if (at + 8 > end) throw new Broken();
                    at += 8;
                    return big(v, at - 8);
                };
                e.size = wide(e.size);
                e.packed = wide(e.packed);
                e.at = wide(e.at);
            }
            x = end;
        }
        out.push(e);
        i = next;
    }
    return out;
}

/** Inflate, giving up as soon as more comes than was said. */
async function inflate(packed: Blob, size: number): Promise<Uint8Array> {
    const reader = packed.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const out = new Uint8Array(size);
    let at = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (at + value.length > size) { void reader.cancel().catch(() => undefined); throw new Broken(); }
        out.set(value, at);
        at += value.length;
    }
    if (at !== size) throw new Broken();
    return out;
}

async function entryBytes(file: Blob, e: Entry): Promise<Uint8Array> {
    if (e.size > ENTRY_MAX || e.packed > ENTRY_MAX || (e.flags & 1) || (e.method !== 0 && e.method !== 8)) throw new Broken();
    const head = await bytes(file, e.at, e.at + 30);
    if (head.getUint32(0, true) !== 0x04034b50) throw new Broken();
    const from = e.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    if (from + e.packed > file.size) throw new Broken();
    const packed = file.slice(from, from + e.packed);
    const data = e.method === 0 ? new Uint8Array(await packed.arrayBuffer()) : await inflate(packed, e.size);
    if (data.length !== e.size || crc32(data) !== e.crc) throw new Broken();
    return data;
}

function said(data: Uint8Array): HandoverFileSaid {
    let raw: unknown;
    try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)); } catch { return { kind: 'broken' }; }
    const r = handoverRec(raw);
    if (!r || typeof r.kind !== 'string') return { kind: 'broken' };
    // Its format and what it needs are for the research to judge (`handover.newer`): it may know more than this app.
    return { kind: r.kind === 'strom-task-pack' ? 'task' : r.kind === 'strom-task-result' ? 'result' : 'newer' };
}

/** What the file is. Never throws: whatever cannot be read is `broken`, or `none` when it is no zip. */
export async function recognizeHandoverFile(file: Blob): Promise<HandoverFileSaid> {
    let zip = false;
    try {
        if (file.size < 4) return { kind: 'none' };
        const magic = (await bytes(file, 0, 4)).getUint32(0, true);
        zip = magic === 0x04034b50 || magic === 0x06054b50;
        if (!zip) return { kind: 'none' };
        const dir = file.size >= 22 ? await directory(file) : null;
        // It begins as a zip but its end is not there: an unfinished download.
        if (!dir) return { kind: 'broken' };
        const all = await entries(file, dir);
        const mine = all.filter(e => e.name === HANDOVER_ENTRY);
        if (mine.length > 1) return { kind: 'broken' };
        if (mine.length === 0) return GIFT_ENTRIES.every(n => all.some(e => e.name.normalize('NFC') === n)) ? { kind: 'gift' } : { kind: 'foreign' };
        const what = said(await entryBytes(file, mine[0]!));
        const known = what.kind === 'task' || what.kind === 'result';
        return known && file.size > HANDOVER_FILE_MAX ? { kind: 'too-big', is: file.size, max: HANDOVER_FILE_MAX } : what;
    } catch {
        return { kind: zip ? 'broken' : 'none' };
    }
}
