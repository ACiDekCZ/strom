import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { b64url, deriveKey, openRequest, sealResponse, type RequestEnvelope } from '../device/device-crypto';
import { configureGateway, DEVICE_REPLAY_EVENT } from '../device/gateway-client';
import { setDeviceKv, memoryKv, savePairing } from '../device/device-store';
import { deviceBridgeBase, deviceBridgeRequest } from '../device/device-bridge';
import { DEVICE_ASK_KEEP_MS, DEVICE_ASK_SOON_MS, forgetDeviceAsks } from '../device/device-ask';
import { setResearchDeviceState } from '../research-link';

const NOW = Date.UTC(2026, 11, 30, 10, 30, 0);
const KEY = deriveKey(new Uint8Array(32).fill(7), 'pairPychavkaMlynky1');
const DEVICE = 'dv_abcdefghijklmnop';
const ORIGIN = 'http://192.168.1.20:47800';
const TREE = 'pychavkovi';

type Step = { s: number; b?: object } | 'lost' | 'replay';
let steps: Step[] = [];
let keys: (string | undefined)[] = [];
let stored: Map<string, string>;

const page = new EventTarget();
const last = (): string | undefined => keys[keys.length - 1];
const kept = (): number => (JSON.parse(stored.get('strom-device-asks') ?? '[]') as unknown[]).length;

function gateway(): typeof fetch {
    return (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
        const env = JSON.parse(String(init.body)) as RequestEnvelope;
        const req = openRequest(KEY, env) as { h?: Record<string, string> };
        keys.push(Object.entries(req.h ?? {}).find(([k]) => k.toLowerCase() === 'x-strom-ask')?.[1]);
        const step = steps.shift() ?? { s: 200, b: { ok: true } };
        if (step === 'lost') throw new TypeError('Failed to fetch');
        if (step === 'replay') return new Response(JSON.stringify({ code: 'device.clock', now: NOW, replay: true }), { status: 409 });
        const body = sealResponse(KEY, DEVICE, env.n, { s: step.s, h: { 'Content-Type': 'application/json' }, b: b64url(new TextEncoder().encode(JSON.stringify(step.b ?? {}))) });
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
}

const on = (actions: string[] = ['ask', 'tasks.add', 'directions.suggest']): void =>
    setResearchDeviceState({ origin: ORIGIN, trees: [TREE], computer: 'Pracovna', actions });
const post = (path: string, body: object, headers: Record<string, string> = {}): Promise<Response> =>
    deviceBridgeRequest(`${deviceBridgeBase(TREE, ORIGIN)}/${path}`, { method: 'POST', headers: { 'Content-Type': 'text/plain', ...headers }, body: JSON.stringify(body) })!;

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    stored = new Map();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => { stored.set(k, v); }, removeItem: (k: string) => { stored.delete(k); },
    });
    vi.stubGlobal('window', page);
    setDeviceKv(memoryKv());
    configureGateway(null);
    configureGateway({ now: () => NOW, sleep: async () => undefined, appVersion: '3.33.0' });
    await savePairing({
        deviceId: DEVICE, key: KEY, name: 'iPhone', kind: 'phone', computer: { name: 'Pracovna.local', label: 'Pracovna' },
        trees: [{ id: TREE, name: 'Pýchavkovi z Mlýnků' }], origin: ORIGIN, pairedAt: new Date(NOW).toISOString(),
    });
    vi.stubGlobal('fetch', gateway());
    steps = [];
    keys = [];
    on();
});
afterEach(() => {
    forgetDeviceAsks();
    setResearchDeviceState(null);
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setDeviceKv(null);
    configureGateway(null);
});

describe('what a person does from a device goes under a key (spec 157 K3.8)', () => {
    it('kept before it goes, let go by a clear answer: the same task meant again is a new one', async () => {
        const seen: (string | undefined)[] = [];
        const send = gateway();
        vi.stubGlobal('fetch', ((i: RequestInfo | URL, n?: RequestInit) => { seen.push(stored.get('strom-device-asks')); return send(i, n); }) as typeof fetch);
        await post('tasks', { instruction: 'Najít matriku' });
        expect(keys[0]).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
        expect(seen[0]).toContain(keys[0]);
        // Only a mark of the request is kept, never its words.
        expect(seen[0]).not.toContain('matriku');
        expect(kept()).toBe(0);
        await post('tasks', { instruction: 'Najít matriku' });
        expect(keys[1]).not.toBe(keys[0]);
    });

    it('an answer lost on the way: the same again goes under the same key, another under its own', async () => {
        steps = ['lost', { s: 503, b: { code: 'research.busy' } }, { s: 503, b: { code: 'research.busy' } }];
        await expect(post('tasks', { instruction: 'A' })).rejects.toThrow();
        await post('tasks', { instruction: 'A' });
        const first = keys.length;
        await post('tasks', { instruction: 'B' });
        await post('tasks', { instruction: 'A' });
        expect(new Set(keys.slice(0, first)).size).toBe(1);
        expect(keys[first]).not.toBe(keys[0]);
        expect(last()).toBe(keys[0]);
    });

    it('a request the gateway took whose answer was lost is asked for once more under its key, by itself', async () => {
        steps = ['replay', { s: 200, b: { ok: true } }];
        expect((await post('tasks', { instruction: 'A' })).status).toBe(200);
        expect(keys).toEqual([keys[0], keys[0]]);
    });

    it('nobody knows whether it was done (409 ask.unknown): never sent again, the page reads the research', async () => {
        const said = vi.fn();
        page.addEventListener(DEVICE_REPLAY_EVENT, said);
        steps = [{ s: 409, b: { code: 'ask.unknown' } }];
        await expect(post('tasks', { instruction: 'A' })).rejects.toMatchObject({ code: 'device.replay' });
        expect([keys.length, said.mock.calls.length, kept()]).toEqual([1, 1, 0]);
        page.removeEventListener(DEVICE_REPLAY_EVENT, said);
    });

    it('a refusal is a clear answer; a state set is not kept past the next clear write, nor for long', async () => {
        steps = [{ s: 409, b: { code: 'tasks.full' } }];
        await post('tasks', { instruction: 'A' });
        expect(kept()).toBe(0);
        const close = (): Promise<Response> => post('directions/suggest/S1', { do: 'close' });
        steps = ['lost'];
        await expect(close()).rejects.toThrow();
        await post('directions/suggest/S1', { do: 'reopen' });
        await close();
        expect(last()).not.toBe(keys[1]);
        steps = ['lost', 'lost'];
        await expect(close()).rejects.toThrow();
        const lost = last();
        await expect(post('tasks', { instruction: 'A' })).rejects.toThrow();
        const task = last();
        vi.setSystemTime(NOW + DEVICE_ASK_SOON_MS + 1000);
        await close();
        expect(last()).not.toBe(lost);
        await post('tasks', { instruction: 'A' });
        expect(last()).toBe(task);
        vi.setSystemTime(NOW + DEVICE_ASK_KEEP_MS + 1000);
        await post('tasks', { instruction: 'A' });
        expect(last()).not.toBe(task);
    });

    it('no key: a gateway that does not take one, a look before the write, a key of its own, any other write', async () => {
        await post('directions/preview', {});
        await post('tasks', { instruction: 'A', dry: true });
        await post('queue/T1', { do: 'next' });
        on(['tasks.add']);
        await post('tasks', { instruction: 'A' });
        expect(keys).toEqual([undefined, undefined, undefined, undefined]);
        on();
        await post('tasks', { instruction: 'A' }, { 'X-Strom-Ask': 'own-key-0123456789' });
        expect(last()).toBe('own-key-0123456789');
    });
});
