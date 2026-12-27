/** A file of a result put aside from a device (spec 201 §5): by blocks through the gateway for the handovers, and its refusals. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fx from './fixtures/task-handover.json';
import { GatewayError } from '../device/gateway-client.js';
import { MEDIA_META_HEADERS } from '../device/media-blocks.js';
import { deviceResearchFeatures } from '../device/device-research-data.js';

interface Put { sha: string; headers: Record<string, string>; tree: string; onProgress?: (n: number) => void; signal?: AbortSignal }
const put = vi.hoisted(() => ({ run: null as null | ((o: unknown) => Promise<Response>) }));
vi.mock('../device/device-media.js', async (load) => ({
    ...await load<typeof import('../device/device-media.js')>(),
    putDeviceMedia: (o: unknown) => put.run!(o),
}));

import { putHandoverFile } from '../task-handover-bridge.js';
import { deviceBridgeBase, setResearchDevicePage, setResearchDeviceState } from '../research-link.js';

const TREE = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const ORIGIN = 'https://192.168.1.20:47330';
const BASE = deviceBridgeBase(TREE, ORIGIN);
const SHA = fx.file.file;
const FILE = new Blob(['x']);
let asked: Put[];
const answers = (f: (o: Put) => Response | Promise<Response>): void => { put.run = async o => { asked.push(o as Put); return f(o as Put); }; };
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });

beforeEach(() => {
    asked = [];
    setResearchDevicePage(true);
    setResearchDeviceState({ origin: ORIGIN, trees: [TREE], computer: 'Pracovna', actions: [] });
});
afterEach(() => { setResearchDeviceState(null); setResearchDevicePage(false); });

describe('a result put aside from a device', () => {
    it('goes for the handovers, says how much is there and is read back by its hash', async () => {
        const seen: number[] = [];
        answers(o => { o.onProgress!(1); return json(200, { file: SHA }); });
        expect(await putHandoverFile(BASE, FILE, SHA, 'T0042 výsledek.zip', { onProgress: n => seen.push(n) })).toEqual({ ok: true, value: { file: SHA } });
        expect(asked[0]).toMatchObject({ sha: SHA, tree: TREE, headers: { 'X-Strom-For': 'handover', 'X-Strom-Name': encodeURIComponent('T0042 výsledek.zip') } });
        expect(seen).toEqual([1]);
        // The sealed header lets it through.
        expect(MEDIA_META_HEADERS).toContain('X-Strom-For');
    });

    it('an answer about another file is none', async () => {
        answers(() => json(200, { file: 'ab'.repeat(32) }));
        expect((await putHandoverFile(BASE, FILE, SHA, 'a.zip')).ok).toBe(false);
    });

    it('the research refuses with its own words, the gateway with its code; a lost connection is not a refusal', async () => {
        answers(() => json(507, { code: 'disk.full' }));
        expect(await putHandoverFile(BASE, FILE, SHA, 'a.zip')).toMatchObject({ ok: false, refused: { code: 'disk.full' } });
        answers(() => { throw new GatewayError('device.computer-only', 403); });
        expect(await putHandoverFile(BASE, FILE, SHA, 'a.zip')).toMatchObject({ ok: false, refused: { code: 'device.computer-only', status: 403 } });
        for (const [code, status] of [['network', 0], ['timeout', 0], ['media.replay', 409], ['media.from', 409], ['device.busy', 429]] as const) {
            answers(() => { throw new GatewayError(code, status); });
            expect(await putHandoverFile(BASE, FILE, SHA, 'a.zip')).toMatchObject({ ok: false, refused: { code: 'network' } });
        }
    });

    it('given up before it starts: nothing is sent', async () => {
        answers(() => json(200, { file: SHA }));
        const c = new AbortController();
        c.abort();
        expect((await putHandoverFile(BASE, FILE, SHA, 'a.zip', { signal: c.signal })).ok).toBe(false);
        expect(asked).toHaveLength(0);
    });
});

describe('what of the handovers a device knows', () => {
    it('only with the feature for devices, each by its own', () => {
        const all = ['task.handover', 'task.handover.many', 'task.handover.review', 'task.handover.device', 'glance'];
        expect(deviceResearchFeatures(all)).toMatchObject({ handover: true, handovers: all.slice(0, 4) });
        const old = deviceResearchFeatures(all.filter(f => f !== 'task.handover.device'));
        expect(old.handover).toBeUndefined();
        expect(old.handovers).toBeUndefined();
    });
});
