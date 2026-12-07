/**
 * What waits, answered in the app (spec 175 U2): a check of a site (K1.1–K1.4) — its three choices and note
 * sealed through device/x as the app paired here, or through the gateway on a device; 409 waiting.changed
 * writes nothing; without `waiting.check` the terminal as before. A transcript the agent proposed (K2.1) leads
 * to its source. The pairing's state (K4.1) by sealed device/me: 401 device.unpaired forgets the key, any other
 * answer keeps it. A PERSON conflict's name, year born and the sides' texts. Against a fake bridge with the
 * research's own cryptography (as research-decide-here.test.ts). Invented data only.
 */

import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest';
import {
    b64url, deriveKey, openRequest, pairProof, randomBytes, sealPair, sealResponse, type RequestEnvelope,
} from '../device/device-crypto.js';
import {
    finishHerePairing, herePairingFor, hereState, memoryHereKv, setHereKv, startHerePairing, HERE_STATE_FEATURE, type HereKv, type HereStart,
} from '../research-here.js';
import {
    postWaitingCheck, waitingCheckBody, waitingCheckNote, waitingWrites, WAITING_CHECK_FEATURE, WAITING_CHECKS,
} from '../research-waiting-write.js';
import { waitingActions } from '../research-waiting.js';
import {
    RESEARCH_BRIDGE_MARKS, deviceAllows, sanitizeWaiting, type LiveWaiting,
} from '../research-link.js';
import { readOverviewAction } from '../windows/overview-window.js';
import { waitingConflictPersonName } from '../conflict-devices.js';
import { strings } from '../strings.js';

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
        inner: (p) => [200, { task: p.split('/').pop(), check: 'works', state: 'done', head: 'a'.repeat(40), parent: 'b'.repeat(40) }],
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


const here = () => ({ mode: 'here' as const, base: BASE, researchId: RESEARCH });
const AT = '2026-12-07T10:00:00Z';

describe('a check of a site answered in the app (K1.2, K1.4)', () => {
    it('the note as it goes: NFC, lines and tabs kept, other control characters out, at most 4000', () => {
        expect(waitingCheckNote('  Cafe\u0301\tok\nřádek\u0007  ')).toBe('Café\tok\nřádek');
        expect(waitingCheckNote(undefined)).toBe('');
        expect(waitingCheckNote('x'.repeat(4000))).toHaveLength(4000);
        expect(waitingCheckNote('x'.repeat(4001))).toBeNull();
        // an emoji counts once
        expect(waitingCheckNote('😀'.repeat(4000))).not.toBeNull();
    });

    it('the body: only check, text and expect; anything else not sent', () => {
        expect(WAITING_CHECKS).toEqual(['works', 'view', 'no']);
        expect(waitingCheckBody({ check: 'works' })).toEqual({ check: 'works' });
        expect(waitingCheckBody({ check: 'view', text: ' jen v badatelně ', expect: AT })).toEqual({ check: 'view', text: 'jen v badatelně', expect: AT });
        expect(waitingCheckBody({ check: 'maybe' })).toBeNull();
        expect(waitingCheckBody({ check: 'no', text: 'x'.repeat(4001) })).toBeNull();
        expect(waitingCheckBody({ check: 'no', expect: 'x'.repeat(41) })).toEqual({ check: 'no' });
    });

    it('paired here: sealed device/x with device/check/<T>; 200 typed', async () => {
        await pair();
        const r = await postWaitingCheck(here(), 'T0420', { check: 'view', text: 'Jen prohlížet v badatelně', expect: AT });
        expect(r).toMatchObject({ ok: true, task: 'T0420', head: 'a'.repeat(40), parent: 'b'.repeat(40) });
        expect(bridge.requests).toEqual([{ m: 'POST', p: 'device/check/T0420', tree: RESEARCH, b: { check: 'view', text: 'Jen prohlížet v badatelně', expect: AT } }]);
        // nothing unsealed left the page
        expect(bridge.calls.filter(c => c.path.startsWith('device/check'))).toEqual([]);
    });

    it('409 waiting.changed: nothing written, the item\'s at said; 404 none; 409 no-check; 503 busy', async () => {
        await pair();
        bridge.inner = () => [409, { code: 'waiting.changed', id: 'T0420', at: '2026-12-07T11:00:00Z' }];
        expect(await postWaitingCheck(here(), 'T0420', { check: 'works', expect: AT })).toMatchObject({ ok: false, code: 'changed', at: '2026-12-07T11:00:00Z' });
        bridge.inner = () => [404, { code: 'waiting.none' }];
        expect(await postWaitingCheck(here(), 'T0420', { check: 'works' })).toMatchObject({ ok: false, code: 'none' });
        bridge.inner = () => [409, { code: 'waiting.no-check' }];
        expect(await postWaitingCheck(here(), 'T0420', { check: 'works' })).toMatchObject({ ok: false, code: 'no-answer' });
        bridge.inner = () => [503, { code: 'busy' }];
        expect(await postWaitingCheck(here(), 'T0420', { check: 'works' })).toMatchObject({ ok: false });
    });

    it('401 device.unpaired: unpaired, the key forgotten', async () => {
        await pair();
        bridge.x = 'unpaired-inner';
        expect(await postWaitingCheck(here(), 'T0420', { check: 'no' })).toMatchObject({ ok: false, code: 'unpaired' });
        expect(herePairingFor(RESEARCH)).toBeNull();
    });

    it('not paired, a wrong task or choice: nothing sent at all', async () => {
        expect(await postWaitingCheck(here(), 'T0420', { check: 'works' })).toMatchObject({ ok: false, code: 'unpaired' });
        const before = bridge.calls.length;
        expect(await postWaitingCheck(here(), 'P0001', { check: 'works' })).toMatchObject({ ok: false });
        expect(await postWaitingCheck(here(), 'T0420', { check: 'maybe' as never })).toMatchObject({ ok: false });
        expect(await postWaitingCheck(null, 'T0420', { check: 'works' })).toMatchObject({ ok: false });
        expect(bridge.calls.length).toBe(before);
    });

    it('on a device: the same path through the gateway, plain JSON', async () => {
        const gw = 'http://192.168.1.20:47400/gw-1';
        const seen: { url: string; body: string }[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
            seen.push({ url, body: String(init.body) });
            return json(200, { task: 'T0420', check: 'works', state: 'done', head: 'c'.repeat(40) });
        }));
        expect(await postWaitingCheck({ mode: 'device', base: gw }, 'T0420', { check: 'works', expect: AT })).toMatchObject({ ok: true, task: 'T0420' });
        expect(seen).toEqual([{ url: `${gw}/device/check/T0420`, body: JSON.stringify({ check: 'works', expect: AT }) }]);
    });
});

describe('which way a check goes (K1.1, K1.4)', () => {
    const check: LiveWaiting = { id: 'T0420', what: 'Ověřit, zda jde kniha online', on: 'user', at: AT, kind: 'check', url: 'https://archiv.example/kniha/12', actions: ['answer', 'chat'] } as LiveWaiting;
    const writes = { answer: true, images: false };

    it('with waiting.check: the answer through the bridge (no mark), the page\'s link stays', () => {
        expect(waitingWrites({ features: [WAITING_CHECK_FEATURE], accepts: null }).check).toBe(true);
        const v = waitingActions(check, { writes: { ...writes, check: true }, links: true, phone: false })!;
        expect(v.map(x => [x.key, x.via])).toEqual(expect.arrayContaining([['web', 'web'], ['answer', 'bridge']]));
        expect(v.find(x => x.key === 'answer')!.ai).toBe(false);
    });

    it('without waiting.check: the terminal link as today (the plain answer would be refused)', () => {
        expect(waitingWrites({ features: [], accepts: null }).check).toBe(false);
        const v = waitingActions(check, { writes: { ...writes, check: false }, links: true, phone: false })!;
        expect(v.find(x => x.key === 'answer')).toMatchObject({ via: 'terminal' });
    });

    it('the bridge action has no mark; on a device only with waiting.check from the gateway', () => {
        expect(RESEARCH_BRIDGE_MARKS['waiting-check']).toBe('none');
        expect(deviceAllows('waiting-check', ['waiting.answer'])).toBe(false);
        expect(deviceAllows('waiting-check', ['waiting.check'])).toBe(true);
    });

    it('the overview window passes the choice on; anything else refused', () => {
        expect(readOverviewAction('waiting-answer', { itemId: 'T0420', text: '', check: 'view' })).toEqual({ action: 'waiting-answer', args: { itemId: 'T0420', text: '', check: 'view' } });
        expect(readOverviewAction('waiting-answer', { itemId: 'T0420', text: 'x' })).toEqual({ action: 'waiting-answer', args: { itemId: 'T0420', text: 'x' } });
        expect(readOverviewAction('waiting-answer', { itemId: 'T0420', text: '', check: 'maybe' })).toBeNull();
        expect(readOverviewAction('waiting-proposal', { itemId: 'T0500' })).toEqual({ action: 'waiting-proposal', args: { itemId: 'T0500' } });
        expect(readOverviewAction('waiting-proposal', {})).toBeNull();
    });
});

describe('the pairing\'s state (K4.1)', () => {
    it('no key here: unpaired, nothing asked', async () => {
        expect(HERE_STATE_FEATURE).toBe('here.state');
        expect(await hereState(BASE, RESEARCH)).toEqual({ state: 'unpaired' });
        expect(bridge.calls).toEqual([]);
    });

    it('sealed device/me: paired with the device', async () => {
        await pair();
        bridge.inner = (p) => p === 'device/me'
            ? [200, { device: { id: DEVICE, name: 'Stolek-u-okna', kind: 'here', pairedAt: '2026-12-07T09:00:00Z', lastSeenAt: '2026-12-07T10:00:00Z' } }]
            : [404, {}];
        expect(await hereState(BASE, RESEARCH)).toMatchObject({ state: 'paired', device: { id: DEVICE, name: 'Stolek-u-okna' } });
        expect(bridge.requests[bridge.requests.length - 1]).toMatchObject({ m: 'POST', p: 'device/me' });
    });

    it('401 device.unpaired: the key forgotten', async () => {
        await pair();
        bridge.x = 'unpaired-inner';
        expect(await hereState(BASE, RESEARCH)).toEqual({ state: 'unpaired' });
        expect(herePairingFor(RESEARCH)).toBeNull();
        expect(await kv.keys()).toEqual([]);
    });

    it('any other error: unknown, the key kept', async () => {
        await pair();
        bridge.inner = () => [500, { code: 'oops' }];
        expect(await hereState(BASE, RESEARCH)).toEqual({ state: 'unknown' });
        expect(herePairingFor(RESEARCH)).not.toBeNull();
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
        expect(await hereState(BASE, RESEARCH)).toEqual({ state: 'unknown' });
        expect(herePairingFor(RESEARCH)).not.toBeNull();
    });
});

describe('what the status says of the items (K2.1, PERSON)', () => {
    it('a transcript proposal names its source', () => {
        const [w] = sanitizeWaiting([{ id: 'T0500', what: 'Návrh přepisu', on: 'user', at: AT, kind: 'transcript', actions: [], proposal: { source: 'S0042', text: 'x', by: 'agent', at: AT } }], true);
        expect(w!.proposalSource).toBe('S0042');
        const [bad] = sanitizeWaiting([{ id: 'T0501', what: 'x', on: 'user', at: AT, kind: 'transcript', proposal: { source: '../x' } }], true);
        expect(bad!.proposalSource).toBeUndefined();
        const [other] = sanitizeWaiting([{ id: 'T0502', what: 'x', on: 'user', at: AT, kind: 'web', proposal: { source: 'S0042' } }], true);
        expect(other!.proposalSource).toBeUndefined();
    });

    it('a PERSON conflict: name, year born, the send; the sides\' texts', () => {
        const [w] = sanitizeWaiting([{
            id: 'X0007', what: 'Osoba smazaná v aplikaci', on: 'user', at: AT, kind: 'conflict', person: 'P0123', take: true, fact: 'PERSON',
            sides: { user: 'remove', research: 'keep' }, name: 'Bohumila Vymyšlená', born: 1871, sent: 'I0042',
            values: { user: 'smazána posláním I0042', research: 'upravena 3. 12.' },
        }], true);
        expect(w!.conflict).toEqual({
            take: true, fact: 'PERSON', sides: { user: 'remove', research: 'keep' }, name: 'Bohumila Vymyšlená', born: '1871', sent: 'I0042',
            values: { user: 'smazána posláním I0042', research: 'upravena 3. 12.' },
        });
        expect(waitingConflictPersonName(w!.conflict!)).toBe(strings.conflict.personBorn('Bohumila Vymyšlená', '1871'));
        expect(waitingConflictPersonName({})).toBeUndefined();
        // a value conflict: its sides, no person's fields; nonsense dropped
        const [v] = sanitizeWaiting([{ id: 'X0008', what: 'x', on: 'user', at: AT, kind: 'conflict', person: 'P0001', take: true, fact: 'value',
            name: 'ignored', born: 'abc', values: { user: '1850', research: '' } }], true);
        expect(v!.conflict).toEqual({ take: true, fact: 'value' });
    });
});
