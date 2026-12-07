/**
 * The app paired "here" with the research on its computer (spec 174 U4):
 * against a fake bridge that answers with the research's own cryptography
 * (src/device/device-crypto.ts, the counterpart e2e/device-gateway.ts plays
 * too) — a pairing started and finished (the right code, a wrong one with the
 * tries left, an expired one), a decision sealed through device/x, a pairing
 * the bridge no longer knows forgotten, the clock evened once, a replayed
 * write never sent again; the code and the key never in the console nor in
 * localStorage; and without a pairing no decision ever leaves the page
 * unsealed. Invented data only.
 */

import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest';
import {
    b64url, deriveKey, openRequest, pairProof, randomBytes, sealPair, sealResponse, type RequestEnvelope,
} from '../device/device-crypto.js';
import {
    finishHerePairing, forgetHerePairing, hereTunnel, herePairingFor, listHereDevices, loadHerePairings, memoryHereKv, removeHereDevice,
    setHereKv, startHerePairing, unpairHere, onHerePairingChange, type HereKv, type HereStart,
} from '../research-here.js';
import { decideMode, decideTarget, postDecide, postDecideBulk, DECIDE_HERE_FEATURE, type DecideMode } from '../research-decide.js';

const BASE = 'http://127.0.0.1:47321/tok-here';
const RESEARCH = 'Strom-Research-7f3a';
const CODE = '482913';
const DEVICE = 'D0007';

/** What the fake bridge does with the next sealed request. */
type XMode = 'ok' | 'clock' | 'clock-always' | 'replay' | 'unpaired-outer' | 'unpaired-inner' | 'bad';

interface Bridge {
    secret: Uint8Array;
    key: Uint8Array | null;
    pairId: string;
    tries: number;
    expired: boolean;
    start: [number, unknown] | null;
    x: XMode;
    /** The inner answer of a sealed request: its status and JSON. */
    inner: (p: string, b: unknown) => [number, unknown];
    nonces: Set<string>;
    requests: { m: string; p: string; tree: string; b?: unknown }[];
    calls: { method: string; url: string; path: string; body: string }[];
    devices: { id: string; name: string; kind: string; pairedAt: string; lastSeenAt: string }[];
}

let bridge: Bridge;

function newBridge(): Bridge {
    return {
        secret: randomBytes(32), key: null, pairId: 'pair-1b2c', tries: 5, expired: false, start: null, x: 'ok',
        inner: (p) => [200, { decided: p.split('/').pop(), take: 'user', head: 'a'.repeat(40), parent: 'b'.repeat(40) }],
        nonces: new Set(), requests: [], calls: [],
        devices: [{ id: DEVICE, name: 'Stolek-u-okna', kind: 'here', pairedAt: '2026-12-07T09:00:00Z', lastSeenAt: '2026-12-07T09:00:00Z' }],
    };
}

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The research's bridge, as far as the pairing here and its sealed requests go. */
async function fakeBridge(url: string, init: RequestInit = {}): Promise<Response> {
    const method = init.method ?? 'GET';
    const path = url.slice(BASE.length + 1).split('?')[0]!;
    const body = typeof init.body === 'string' ? init.body : '';
    bridge.calls.push({ method, url, path, body });
    if (path === 'device/here' && method === 'POST') {
        if (bridge.start) return json(...bridge.start);
        return json(200, { pairId: bridge.pairId, secret: b64url(bridge.secret), expiresAt: new Date(Date.now() + 120_000).toISOString(), tries: bridge.tries });
    }
    if (path === 'device/here/pair' && method === 'POST') {
        const r = JSON.parse(body) as { pairId: string; proof: string; code: string; name?: string };
        const k = deriveKey(bridge.secret, bridge.pairId);
        if (r.pairId !== bridge.pairId || r.proof !== pairProof(k, bridge.pairId)) return json(403, { code: 'device.bad' });
        if (bridge.expired) return json(410, { code: 'pair.expired', error: 'Kód vypršel', text: 'Kód vypršel' });
        if (r.code.replace(/[\s-]/g, '') !== CODE) {
            bridge.tries -= 1;
            if (bridge.tries <= 0) return json(410, { code: 'pair.expired', text: 'Kód vypršel' });
            return json(403, { code: 'pair.code', error: 'Špatný kód', text: 'Špatný kód', params: { left: String(bridge.tries) }, left: bridge.tries });
        }
        bridge.key = k;
        return json(200, sealPair(k, bridge.pairId, { device: { id: DEVICE, name: r.name ?? 'Strom', kind: 'here' }, computer: { name: 'mac' }, trees: [] }));
    }
    if (path === 'device/x' && method === 'POST') {
        const env = JSON.parse(body) as RequestEnvelope;
        if (bridge.x === 'unpaired-outer' || !bridge.key || env.d !== DEVICE) return json(401, { code: 'device.unpaired' });
        const r = openRequest(bridge.key, env);
        if (!r || bridge.x === 'bad') return json(400, { code: 'device.bad' });
        if (bridge.x === 'replay' || bridge.nonces.has(env.n)) return json(409, { code: 'device.clock', now: Date.now(), replay: true });
        if (bridge.x === 'clock' || bridge.x === 'clock-always') {
            if (bridge.x === 'clock') bridge.x = 'ok';
            return json(409, { code: 'device.clock', now: Date.now() + 600_000, replay: false });
        }
        bridge.nonces.add(env.n);
        bridge.requests.push(r as Bridge['requests'][number]);
        const [s, out] = bridge.x === 'unpaired-inner' ? [401, { code: 'device.unpaired' }] : bridge.inner(r.p, r.b);
        const bytes = new TextEncoder().encode(JSON.stringify(out));
        return json(200, sealResponse(bridge.key, DEVICE, env.n, { s, h: { 'Content-Type': 'application/json; charset=utf-8' }, b: b64url(bytes) }));
    }
    if (path === 'device/here' && method === 'GET') return json(200, { devices: bridge.devices, asking: false });
    if (path.startsWith('device/here/') && method === 'DELETE') {
        const id = decodeURIComponent(path.slice('device/here/'.length));
        if (!bridge.devices.some(d => d.id === id)) return json(404, { code: 'device.unknown', text: 'Neznámé' });
        bridge.devices = bridge.devices.filter(d => d.id !== id);
        if (id === DEVICE) bridge.key = null;
        return json(200, { devices: bridge.devices, asking: false });
    }
    return json(404, { error: 'no route' });
}

let kv: HereKv;
const localStore = new Map<string, string>();
let spies: MockInstance[] = [];

beforeEach(() => {
    bridge = newBridge();
    kv = memoryHereKv();
    setHereKv(kv);
    localStore.clear();
    vi.stubGlobal('fetch', vi.fn(fakeBridge));
    vi.stubGlobal('localStorage', {
        get length() { return localStore.size; },
        clear: () => localStore.clear(),
        getItem: (k: string) => localStore.get(k) ?? null,
        key: (i: number) => [...localStore.keys()][i] ?? null,
        removeItem: (k: string) => { localStore.delete(k); },
        setItem: (k: string, v: string) => { localStore.set(k, String(v)); },
    });
    spies = (['log', 'warn', 'error', 'info', 'debug', 'trace'] as const).map(m => vi.spyOn(console, m).mockImplementation(() => {}));
});

afterEach(() => {
    // Nothing of the pairing's secrets ever reached the console or localStorage.
    const secrets = [CODE, b64url(bridge.secret), ...(bridge.key ? [b64url(bridge.key)] : [])];
    const printed = spies.flatMap(s => s.mock.calls.map(args => args.map(a => {
        try { return typeof a === 'string' ? a : JSON.stringify(a) ?? String(a); } catch { return String(a); }
    }).join(' ')));
    for (const s of secrets) {
        expect(printed.filter(line => line.includes(s))).toEqual([]);
        expect([...localStore.values()].filter(v => v.includes(s))).toEqual([]);
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setHereKv(null);
});

async function pair(): Promise<HereStart> {
    const s = await startHerePairing(BASE, 'Stolek-u-okna');
    expect(s.ok).toBe(true);
    if (!s.ok) throw new Error('not started');
    const f = await finishHerePairing(BASE, RESEARCH, s.start, CODE, 'Stolek-u-okna');
    expect(f.ok).toBe(true);
    return s.start;
}

describe('the pairing here: started and finished by the code of the window', () => {
    it('started: the pairing\'s id, its secret, when it expires and the tries (no code in the page)', async () => {
        const s = await startHerePairing(BASE, '  Stolek-u-okna  ');
        expect(s).toMatchObject({ ok: true, start: { pairId: 'pair-1b2c', tries: 5 } });
        expect(bridge.calls[0]).toMatchObject({ method: 'POST', path: 'device/here' });
        expect(JSON.parse(bridge.calls[0]!.body)).toEqual({ name: 'Stolek-u-okna' });
        expect(bridge.calls[0]!.body).not.toContain(CODE);
    });

    it('started: refused while another waits, without a window, from no page of the app; no answer', async () => {
        for (const [status, code] of [[409, 'pair.asking'], [409, 'pair.no-window'], [403, 'app.only']] as const) {
            bridge.start = [status, { code, error: 'ne', text: 'Nelze' }];
            expect(await startHerePairing(BASE)).toEqual({ ok: false, code, status, reason: 'Nelze' });
        }
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
        expect(await startHerePairing(BASE)).toEqual({ ok: false, code: 'network', status: 0, reason: '' });
    });

    it('the right code (typed with spaces): the device named by the sealed answer is kept for the research, never its key in sight', async () => {
        const changes = vi.fn();
        const off = onHerePairingChange(changes);
        const s = await startHerePairing(BASE);
        if (!s.ok) throw new Error('not started');
        const f = await finishHerePairing(BASE, RESEARCH, s.start, '482 913', 'Stolek-u-okna');
        off();
        expect(f).toMatchObject({ ok: true, paired: { deviceId: DEVICE, name: 'Stolek-u-okna', researchId: RESEARCH.toLowerCase() } });
        const sent = JSON.parse(bridge.calls[1]!.body) as Record<string, unknown>;
        expect(Object.keys(sent).sort()).toEqual(['code', 'name', 'pairId', 'proof']);
        expect(changes).toHaveBeenCalled();
        // the pairing as the app sees it: no key; by the research's id in any case
        const seen = herePairingFor(RESEARCH.toUpperCase());
        expect(seen).toEqual({ researchId: RESEARCH.toLowerCase(), deviceId: DEVICE, name: 'Stolek-u-okna', pairedAt: expect.any(String) });
        expect(JSON.stringify(seen)).not.toContain(b64url(bridge.key!));
        // kept in its own store (IndexedDB in a browser), never in localStorage
        expect(await kv.keys()).toEqual([RESEARCH.toLowerCase()]);
        expect(localStore.size).toBe(0);
        // read again from the store (a new page)
        setHereKv(kv);
        await loadHerePairings();
        expect(herePairingFor(RESEARCH)?.deviceId).toBe(DEVICE);
    });

    it('a wrong code: the tries left (said on top); typed wrong too often or late: expired; a bad proof: device.bad', async () => {
        const s = await startHerePairing(BASE);
        if (!s.ok) throw new Error('not started');
        expect(await finishHerePairing(BASE, RESEARCH, s.start, '000000')).toEqual({ ok: false, code: 'pair.code', status: 403, left: 4, reason: 'Špatný kód' });
        expect(herePairingFor(RESEARCH)).toBeNull();
        bridge.tries = 1;
        expect(await finishHerePairing(BASE, RESEARCH, s.start, '000000')).toMatchObject({ ok: false, code: 'pair.expired', status: 410 });
        bridge.expired = true;
        expect(await finishHerePairing(BASE, RESEARCH, s.start, CODE)).toMatchObject({ ok: false, code: 'pair.expired', status: 410 });
        bridge.expired = false;
        expect(await finishHerePairing(BASE, RESEARCH, { ...s.start, secret: randomBytes(32) }, CODE)).toEqual({ ok: false, code: 'device.bad', status: 403, reason: '' });
        expect(herePairingFor(RESEARCH)).toBeNull();
        expect(await kv.keys()).toEqual([]);
    });

    it('an answer that does not open with the pairing\'s key: device.bad, nothing kept', async () => {
        const s = await startHerePairing(BASE);
        if (!s.ok) throw new Error('not started');
        vi.stubGlobal('fetch', vi.fn(async () => json(200, sealPair(randomBytes(32), bridge.pairId, { device: { id: 'D0666', name: 'x', kind: 'here' }, computer: { name: 'x' }, trees: [] }))));
        expect(await finishHerePairing(BASE, RESEARCH, s.start, CODE)).toMatchObject({ ok: false, code: 'device.bad' });
        expect(herePairingFor(RESEARCH)).toBeNull();
    });
});

describe('a decision sealed through device/x', () => {
    const here = () => ({ mode: 'here' as const, base: BASE, researchId: RESEARCH });

    it('200: the request opened by the bridge is the decision (path, body, tree); the answer typed', async () => {
        await pair();
        const r = await postDecide(here(), 'conflict', 'X0007', { take: 'user', reasoning: 'Podle matriky' });
        expect(r).toMatchObject({ ok: true, decided: 'X0007', take: 'user', head: 'a'.repeat(40), parent: 'b'.repeat(40) });
        expect(bridge.requests).toEqual([{ m: 'POST', p: 'device/conflict/X0007', tree: RESEARCH, b: { take: 'user', reasoning: 'Podle matriky' } }]);
        // a refusal of the research inside: typed as any
        bridge.inner = () => [409, { code: 'hypothesis.decided', text: 'Už', decided: { state: 'decided', variant: 'A', decision: '', by: 'terminal', at: '2026-12-07T09:30:00Z' } }];
        expect(await postDecide(here(), 'hypothesis', 'H0022', { variant: 'B' })).toMatchObject({ ok: false, code: 'hypothesis.decided', decided: { by: 'terminal' } });
        // several at once: one sealed device/decide
        bridge.inner = (_p, b) => [200, { results: ((b as { items: { conflict: string }[] }).items).map(i => ({ id: i.conflict, ok: true, decided: i.conflict })), head: 'c'.repeat(40) }];
        const bulk = await postDecideBulk(here(), [{ kind: 'conflict', id: 'X0007', body: { take: 'user' } }, { kind: 'conflict', id: 'X0008', body: { take: 'research' } }], 'x');
        expect(bulk).toMatchObject({ ok: true, decided: 2, head: 'c'.repeat(40) });
        expect(bridge.requests[bridge.requests.length - 1]).toMatchObject({ p: 'device/decide', b: { items: [{ conflict: 'X0007', take: 'user' }, { conflict: 'X0008', take: 'research' }], note: 'x' } });
    });

    it('401 device.unpaired (outside or inside): the pairing forgotten, the mode back to pair', async () => {
        await pair();
        bridge.x = 'unpaired-outer';
        expect(await postDecide(here(), 'conflict', 'X0007', { take: 'user' })).toMatchObject({ ok: false, code: 'unpaired', status: 401 });
        expect(herePairingFor(RESEARCH)).toBeNull();
        expect(decideMode({ features: [DECIDE_HERE_FEATURE], paired: herePairingFor(RESEARCH) !== null, device: false, deviceAllows: false, linkAvailable: true })).toBe('pair');
        expect(await kv.keys()).toEqual([]);

        await pair();
        bridge.x = 'unpaired-inner';
        expect(await postDecide(here(), 'conflict', 'X0007', { take: 'user' })).toMatchObject({ ok: false, code: 'unpaired' });
        expect(herePairingFor(RESEARCH)).toBeNull();
    });

    it('device.clock: the clock evened once and asked again; still off: no more', async () => {
        await pair();
        const before = bridge.calls.length;
        bridge.x = 'clock';
        expect(await postDecide(here(), 'conflict', 'X0007', { take: 'user' })).toMatchObject({ ok: true });
        expect(bridge.calls.length - before).toBe(2);
        bridge.x = 'clock-always';
        const mid = bridge.calls.length;
        expect(await hereTunnel(BASE, RESEARCH, { m: 'POST', p: 'device/conflict/X0008', b: { take: 'user' } })).toEqual({ ok: false, code: 'clock', status: 409 });
        expect(bridge.calls.length - mid).toBe(2);
    });

    it('a replay (its nonce taken already): never sent again — the first may have been written', async () => {
        await pair();
        bridge.x = 'replay';
        const before = bridge.calls.length;
        expect(await postDecide(here(), 'conflict', 'X0007', { take: 'user' })).toMatchObject({ ok: false, code: 'replay' });
        expect(bridge.calls.length - before).toBe(1);
        expect(bridge.requests).toEqual([]);
    });

    it('a request the bridge cannot open: bad; each request its own nonce', async () => {
        await pair();
        await postDecide(here(), 'conflict', 'X0007', { take: 'user' });
        await postDecide(here(), 'conflict', 'X0008', { take: 'user' });
        expect(bridge.nonces.size).toBe(2);
        bridge.x = 'bad';
        expect(await hereTunnel(BASE, RESEARCH, { m: 'POST', p: 'device/conflict/X0009', b: {} })).toEqual({ ok: false, code: 'bad', status: 400 });
    });
});

describe('the apps paired, given up, removed', () => {
    it('the list; this browser\'s pairing given up (sealed device/unpair) and forgotten; another removed by its id', async () => {
        await pair();
        expect(await listHereDevices(BASE)).toMatchObject({ ok: true, devices: [{ id: DEVICE, name: 'Stolek-u-okna' }], asking: false });
        bridge.inner = () => [200, { unpaired: true }];
        expect(await unpairHere(BASE, RESEARCH)).toEqual({ ok: true });
        expect(bridge.requests[bridge.requests.length - 1]).toMatchObject({ p: 'device/unpair' });
        expect(herePairingFor(RESEARCH)).toBeNull();

        await pair();
        expect(await removeHereDevice(BASE, DEVICE)).toMatchObject({ ok: true, devices: [] });
        expect(herePairingFor(RESEARCH)).toBeNull();
        expect(await removeHereDevice(BASE, 'D0404')).toMatchObject({ ok: false, code: 'device.unknown', status: 404 });
        expect(await removeHereDevice(BASE, '')).toMatchObject({ ok: false, code: 'device.unknown', status: 0 });
    });

    it('forgotten here alone: nothing asked of the bridge', async () => {
        await pair();
        const before = bridge.calls.length;
        await forgetHerePairing(RESEARCH);
        expect(herePairingFor(RESEARCH)).toBeNull();
        expect(bridge.calls.length).toBe(before);
    });
});

describe('security: without a pairing nothing is decided, nothing unsealed ever leaves the page', () => {
    /** Every request a decision could take to the bridge unsealed. */
    const unsealed = () => bridge.calls.filter(c => c.method !== 'GET' && !/^device\/(x|here|here\/pair)$/.test(c.path));

    it('pair, link, none: no target, nothing sent — one by one, several, conflicts and hypotheses alike', async () => {
        for (const mode of ['pair', 'link', 'none'] as DecideMode[]) {
            const target = decideTarget(mode, BASE, RESEARCH);
            expect(target).toBeNull();
            expect(await postDecide(target, 'conflict', 'X0007', { take: 'user' })).toMatchObject({ ok: false, code: 'invalid' });
            expect(await postDecide(target, 'hypothesis', 'H0022', { variant: 'A' })).toMatchObject({ ok: false, code: 'invalid' });
            expect(await postDecideBulk(target, [{ kind: 'conflict', id: 'X0007', body: { take: 'user' } }])).toMatchObject({ ok: false, code: 'invalid' });
        }
        expect(bridge.calls).toEqual([]);
    });

    it('here without a pairing (never paired, or forgotten): unpaired, no request at all', async () => {
        const target = { mode: 'here' as const, base: BASE, researchId: RESEARCH };
        expect(await postDecide(target, 'conflict', 'X0007', { take: 'user' })).toMatchObject({ ok: false, code: 'unpaired', status: 0 });
        expect(await postDecideBulk(target, [{ kind: 'hypothesis', id: 'H0022', body: { keepOpen: true } }])).toMatchObject({ ok: false, code: 'unpaired' });
        expect(bridge.calls).toEqual([]);
        // a pairing of another research is not this one's
        await pair();
        const before = bridge.calls.length;
        expect(await postDecide({ ...target, researchId: 'another-research' }, 'conflict', 'X0007', { take: 'user' })).toMatchObject({ code: 'unpaired' });
        expect(bridge.calls.length).toBe(before);
    });

    it('paired: every decision only through device/x — never <base>/conflict/…, /hypothesis/…, /decide', async () => {
        await pair();
        const target = { mode: 'here' as const, base: BASE, researchId: RESEARCH };
        await postDecide(target, 'conflict', 'X0007', { take: 'user' });
        await postDecide(target, 'hypothesis', 'H0022', { abandon: true });
        await postDecideBulk(target, [{ kind: 'conflict', id: 'X0008', body: { take: 'research', confirm: 'remove' } }]);
        bridge.x = 'unpaired-outer';
        await postDecide(target, 'conflict', 'X0009', { take: 'user' });
        await postDecide(target, 'conflict', 'X0009', { take: 'user' });
        expect(unsealed()).toEqual([]);
        expect(bridge.calls.some(c => /(^|\/)(conflict|hypothesis|decide)(\/|$)/.test(c.path))).toBe(false);
        // the sealed bodies carry no decision in the clear
        for (const c of bridge.calls.filter(x => x.path === 'device/x')) expect(c.body).not.toMatch(/X0007|H0022|take|variant/);
    });
});
