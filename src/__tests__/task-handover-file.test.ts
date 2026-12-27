/** A file told by its inside (spec 201 A0): a task, a result, a gift, another zip, a damaged one, no zip. */
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { crc32 } from '../zip.js';
import { HANDOVER_FILE_MAX } from '../task-handover.js';
import { recognizeHandoverFile } from '../task-handover-file.js';

interface E { name: string; data: string | Uint8Array; deflate?: boolean; flags?: number }

/** A zip; `zip64`: its numbers only in the Zip64 records. */
function zip(entries: E[], opts: { comment?: string; zip64?: boolean } = {}): Uint8Array<ArrayBuffer> {
    const enc = new TextEncoder();
    const out: number[] = [];
    const u16 = (n: number): number[] => [n & 255, (n >>> 8) & 255];
    const u32 = (n: number): number[] => [...u16(n & 0xffff), ...u16(n >>> 16)];
    const u64 = (n: number): number[] => [...u32(n), ...u32(0)];
    const central: number[] = [];
    for (const e of entries) {
        const data = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
        const packed = e.deflate ? new Uint8Array(deflateRawSync(data)) : data;
        const name = enc.encode(e.name);
        const at = out.length;
        const method = u16(e.deflate ? 8 : 0);
        out.push(...u32(0x04034b50), ...u16(20), ...u16(e.flags ?? 0), ...method, ...u32(0), ...u32(crc32(data)), ...u32(packed.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...name, ...packed);
        const extra = opts.zip64 ? [...u16(9), ...u16(2), 1, 2, ...u16(1), ...u16(24), ...u64(data.length), ...u64(packed.length), ...u64(at)] : [];
        const n = (x: number): number[] => u32(opts.zip64 ? 0xffffffff : x);
        central.push(...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(e.flags ?? 0), ...method, ...u32(0), ...u32(crc32(data)), ...n(packed.length), ...n(data.length),
            ...u16(name.length), ...u16(extra.length), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...n(at), ...name, ...extra);
    }
    const from = out.length;
    out.push(...central);
    if (opts.zip64) {
        const at = out.length;
        out.push(...u32(0x06064b50), ...u64(44), ...u16(45), ...u16(45), ...u32(0), ...u32(0), ...u64(entries.length), ...u64(entries.length), ...u64(central.length), ...u64(from));
        out.push(...u32(0x07064b50), ...u32(0), ...u64(at), ...u32(1));
    }
    const comment = enc.encode(opts.comment ?? '');
    const c = opts.zip64 ? 0xffff : entries.length;
    out.push(...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(c), ...u16(c), ...u32(opts.zip64 ? 0xffffffff : central.length), ...u32(opts.zip64 ? 0xffffffff : from), ...u16(comment.length), ...comment);
    return new Uint8Array(out);
}

const said = (kind: string, more: Record<string, unknown> = {}): string => JSON.stringify({ kind, format: 1, minFormat: 1, needs: [], ...more });
const pack = (kind = 'strom-task-pack', more = {}, deflate = false): E[] => [
    { name: 'README.txt', data: 'Strom' }, { name: 'strom-task.json', data: said(kind, more), deflate }, { name: 'records.json', data: '{}' }];
const tell = (b: BlobPart): ReturnType<typeof recognizeHandoverFile> => recognizeHandoverFile(new Blob([b]));

describe('a file told by its inside', () => {
    it('a task and a result, stored or packed, with a comment, as Zip64', async () => {
        for (const deflate of [false, true]) for (const opts of [{}, { comment: 'Strom PK\u0005\u0006 x' }, { zip64: true }]) {
            expect(await tell(zip(pack('strom-task-pack', {}, deflate), opts))).toEqual({ kind: 'task' });
            expect(await tell(zip(pack('strom-task-result', {}, deflate), opts))).toEqual({ kind: 'result' });
        }
    });

    it('a higher format or a word it needs is left to the research; an unknown kind is newer', async () => {
        expect(await tell(zip(pack('strom-task-pack', { format: 9, minFormat: 9, needs: ['line'] })))).toEqual({ kind: 'task' });
        expect(await tell(zip(pack('strom-task-letter')))).toEqual({ kind: 'newer' });
    });

    it('a wrapped gift and another zip', async () => {
        const gift = [{ name: 'Začít zde.html', data: '<html>' }, { name: 'rodokmen.json', data: '{}' }];
        expect(await tell(zip(gift))).toEqual({ kind: 'gift' });
        expect(await tell(zip(gift.map(e => ({ ...e, name: e.name.normalize('NFD') }))))).toEqual({ kind: 'gift' });
        expect(await tell(zip([{ name: 'fotky/a.jpg', data: 'x' }]))).toEqual({ kind: 'foreign' });
        expect(await tell(zip([]))).toEqual({ kind: 'foreign' });
        // Only at the top of the file, by exactly its name.
        expect(await tell(zip([{ name: 'x/strom-task.json', data: said('strom-task-pack') }]))).toEqual({ kind: 'foreign' });
    });

    it('no zip at all', async () => {
        for (const x of ['', 'x', '{"kind":"strom-task-pack"}', '%PDF-1.7 …', '0 HEAD\n1 GEDC'.repeat(20)]) expect(await tell(x)).toEqual({ kind: 'none' });
    });

    it('cut anywhere: never taken for a whole one', async () => {
        const z = zip(pack());
        for (let n = 4; n < z.length; n++) expect((await tell(z.slice(0, n))).kind, `first ${n} bytes`).toBe('broken');
    });

    it('damaged: the description changed, unreadable, twice, encrypted, a size that lies', async () => {
        const z = zip(pack());
        const at = new TextDecoder('latin1').decode(z).indexOf('strom-task-pack');
        z[at] = 0x58;
        expect(await tell(z)).toEqual({ kind: 'broken' });
        for (const data of ['{', '[]', '{}', '{"kind":5}', new Uint8Array([0xff, 0xfe])]) expect(await tell(zip([{ name: 'strom-task.json', data }]))).toEqual({ kind: 'broken' });
        const e = { name: 'strom-task.json', data: said('strom-task-pack') };
        expect(await tell(zip([e, e]))).toEqual({ kind: 'broken' });
        expect(await tell(zip([{ ...e, flags: 1 }]))).toEqual({ kind: 'broken' });
        // Says it is small and unpacks to more.
        const bomb = zip([{ name: 'strom-task.json', data: said('strom-task-pack', { x: 'a'.repeat(50_000) }), deflate: true }]);
        const v = new DataView(bomb.buffer);
        const dir = v.getUint32(bomb.length - 6, true);
        v.setUint32(dir + 24, 40, true);
        expect(await tell(bomb)).toEqual({ kind: 'broken' });
    });

    it('any byte changed: an answer, never an error', async () => {
        const z = zip(pack('strom-task-pack', {}, true), { zip64: true });
        for (let i = 0; i < z.length; i++) for (const x of [0, 0x7f, 0xff]) {
            const c = z.slice();
            c[i] = x;
            expect(typeof (await tell(c)).kind).toBe('string');
        }
    });

    it('too big: only the end and the description are read', async () => {
        // A file of 1.5 GB made of holes: its middle is asked for by nobody.
        const z = zip(pack());
        const hole = HANDOVER_FILE_MAX * 1.5;
        const tail = zip(pack());
        const dirAt = new DataView(tail.buffer).getUint32(tail.length - 6, true);
        const v = new DataView(tail.buffer);
        v.setUint32(tail.length - 6, dirAt + hole, true);
        const read: number[] = [];
        const size = z.length + hole;
        const file = {
            size,
            slice(a: number, b: number): Blob {
                read.push(b - a);
                const piece = new Uint8Array(b - a);
                for (let i = 0; i < piece.length; i++) piece[i] = a + i < dirAt ? z[a + i]! : a + i >= dirAt + hole ? tail[a + i - hole]! : 0;
                return new Blob([piece]);
            },
        } as unknown as Blob;
        expect(await recognizeHandoverFile(file)).toEqual({ kind: 'too-big', is: size, max: HANDOVER_FILE_MAX });
        expect(read.reduce((a, b) => a + b, 0)).toBeLessThan(200_000);
    });
});
