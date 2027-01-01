/** A disk of the storage tests as a small file (test/fixtures/e3/stored-*.json.gz): what a released version left, byte by byte. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { FakeDisk } from './fake-disk.js';

type Plain = unknown;

/** What JSON has no word for, as `{ $: kind, … }`. */
async function pack(v: unknown): Promise<Plain> {
    if (v instanceof Blob) return { $: 'blob', type: v.type, b64: Buffer.from(await v.arrayBuffer()).toString('base64') };
    if (v instanceof ArrayBuffer) return { $: 'buffer', b64: Buffer.from(v).toString('base64') };
    if (ArrayBuffer.isView(v)) return { $: 'bytes', b64: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64') };
    if (v instanceof Date || v instanceof Map || v instanceof Set) throw new Error('a kind of value the file does not hold');
    if (Array.isArray(v)) return Promise.all(v.map(pack));
    if (v && typeof v === 'object') {
        const out: Record<string, Plain> = {};
        for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = await pack(x);
        return out;
    }
    return v;
}

function unpack(v: Plain): unknown {
    if (Array.isArray(v)) return v.map(unpack);
    if (!v || typeof v !== 'object') return v;
    const o = v as Record<string, string>;
    const bytes = (): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(o.b64, 'base64'));
    if (o.$ === 'blob') return new Blob([bytes()], { type: o.type });
    if (o.$ === 'buffer') return bytes().buffer;
    if (o.$ === 'bytes') return bytes();
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpack(x)]));
}

export interface StoredSample {
    /** The release that stored it. */
    by: string;
    password?: string;
    /** The print of each tree as that release had it in memory. */
    prints: Record<string, string>;
}

const fileOf = (name: string): string => join(process.cwd(), `test/fixtures/e3/stored-${name}.json.gz`);
export const hasSample = (name: string): boolean => existsSync(fileOf(name));

export async function writeSample(name: string, disk: FakeDisk, about: StoredSample): Promise<void> {
    const databases: Array<[string, number, Array<[string, Array<[unknown, Plain]>]>]> = [];
    for (const [db, d] of disk.databases) {
        const stores: Array<[string, Array<[unknown, Plain]>]> = [];
        for (const [store, rows] of d.stores) {
            const packed: Array<[unknown, Plain]> = [];
            for (const [k, v] of rows) packed.push([k, await pack(v)]);
            stores.push([store, packed]);
        }
        databases.push([db, d.version, stores]);
    }
    mkdirSync(dirname(fileOf(name)), { recursive: true });
    writeFileSync(fileOf(name), gzipSync(JSON.stringify({ about, local: [...disk.local], databases }), { level: 9 }));
}

export function readSample(name: string): { disk: FakeDisk; about: StoredSample } {
    const { about, local, databases } = JSON.parse(gunzipSync(readFileSync(fileOf(name))).toString('utf8'));
    const disk = new FakeDisk();
    disk.local = new Map(local);
    for (const [db, version, stores] of databases) {
        disk.databases.set(db, { version, stores: new Map(stores.map(([s, rows]: [string, Array<[never, Plain]>]) => [s, new Map(rows.map(([k, v]) => [k, unpack(v)]))])) } as never);
    }
    return { disk, about };
}
