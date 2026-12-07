/**
 * The app on the research's computer paired as a device "here" (spec 174
 * U4): the bridge shows a six-digit code in a window of the system, the page
 * asks for it and seals what it decides with the key of the pairing, so a
 * program that only knows the bridge's token never decides as the person.
 *
 * - startHerePairing: POST <bridge>/device/here — a pairing asked; its id and
 *   secret come back, the code shows in the window (never in the page).
 * - finishHerePairing: POST <bridge>/device/here/pair with the code typed and
 *   the proof of K; the sealed answer names this browser's device, kept here
 *   per research (its own IndexedDB; the key never in localStorage, a log or
 *   an error).
 * - hereTunnel: a sealed POST <bridge>/device/x (the clock evened once; a
 *   write whose nonce the bridge took already never sent again; 401
 *   device.unpaired forgets the pairing).
 * - listHereDevices / removeHereDevice: the person's list of apps paired
 *   (GET / DELETE <bridge>/device/here); unpairHere: this browser's own
 *   pairing given up.
 *
 * Nothing here logs the code, the secret or the key.
 */

import {
    b64url, deriveKey, fromB64url, newNonce, openPair, openResponse, pairProof, responseBody, sealRequest,
    type DeviceRequest,
} from './device/device-crypto.js';
import { withAppVersion } from './research-link.js';

// ==================== STORAGE ====================

/** A pairing of this browser with a research (its key stays inside this module). */
interface HereStored {
    researchId: string;
    deviceId: string;
    key: Uint8Array;
    name: string;
    pairedAt: string;
}

/** What the app knows of a pairing (never its key). */
export interface HerePaired {
    researchId: string;
    /** The research's id of this browser as a device ("D…"). */
    deviceId: string;
    /** The device's name as the research keeps it. */
    name: string;
    /** ISO time of the pairing. */
    pairedAt: string;
}

/** Where the pairings are kept (one value per research). */
export interface HereKv {
    get(key: string): Promise<unknown>;
    put(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
    keys(): Promise<string[]>;
}

const DB_NAME = 'strom-here';
const DB_VERSION = 1;
const STORE = 'pairing';

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function indexedDbHereKv(): HereKv {
    let dbPromise: Promise<IDBDatabase> | null = null;
    const db = (): Promise<IDBDatabase> => {
        if (!dbPromise) {
            dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
                const req = indexedDB.open(DB_NAME, DB_VERSION);
                req.onupgradeneeded = () => {
                    if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
                };
                req.onsuccess = () => {
                    const opened = req.result;
                    opened.onversionchange = () => {
                        opened.close();
                        dbPromise = null;
                    };
                    resolve(opened);
                };
                req.onerror = () => reject(req.error);
            }).catch(err => {
                dbPromise = null;
                throw err;
            });
        }
        return dbPromise;
    };
    const store = async (mode: IDBTransactionMode): Promise<IDBObjectStore> => (await db()).transaction(STORE, mode).objectStore(STORE);
    return {
        async get(key) { return idbRequest((await store('readonly')).get(key)); },
        async put(key, value) { await idbRequest((await store('readwrite')).put(value, key)); },
        async delete(key) { await idbRequest((await store('readwrite')).delete(key)); },
        async keys() { return (await idbRequest((await store('readonly')).getAllKeys())).map(String); },
    };
}

/** An in-memory backend (tests; a browser without IndexedDB keeps the pairing for the tab only). */
export function memoryHereKv(): HereKv {
    const m = new Map<string, unknown>();
    return {
        async get(k) { return m.get(k); },
        async put(k, v) { m.set(k, v); },
        async delete(k) { m.delete(k); },
        async keys() { return [...m.keys()]; },
    };
}

let kv: HereKv | null = null;
function backend(): HereKv {
    if (!kv) kv = typeof indexedDB !== 'undefined' ? indexedDbHereKv() : memoryHereKv();
    return kv;
}

/** The pairings read (researchId → pairing); undefined: not read yet. */
let cache: Map<string, HereStored> | undefined;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Tests: another backend (null: the default again); the pairings read again from it. */
export function setHereKv(next: HereKv | null): void {
    kv = next;
    cache = undefined;
    loading = null;
    clockSkew = 0;
}

const ID_MAX = 200;
const idOk = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= ID_MAX;
/** A research's id as the pairings are kept by (the app's ids of a research differ only in case). */
const researchKey = (id: string): string => id.trim().toLowerCase();

function fromStored(v: unknown): HereStored | null {
    const r = v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
    if (!r || !idOk(r.researchId) || !idOk(r.deviceId)) return null;
    const key = fromB64url(r.key, 32);
    if (!key) return null;
    return {
        researchId: r.researchId,
        deviceId: r.deviceId,
        key,
        name: typeof r.name === 'string' ? r.name : '',
        pairedAt: typeof r.pairedAt === 'string' ? r.pairedAt : '',
    };
}

function view(p: HereStored): HerePaired {
    return { researchId: p.researchId, deviceId: p.deviceId, name: p.name, pairedAt: p.pairedAt };
}

function changed(): void {
    for (const cb of [...listeners]) {
        try { cb(); } catch { /* a listener's own trouble */ }
    }
}

/**
 * The app's other windows of this browser (the overview in its own window) hear a pairing kept or forgotten here:
 * each reads the pairings again (the key never goes through the channel, only that something changed).
 */
const CHANNEL_NAME = 'strom-here';
let channel: BroadcastChannel | null | undefined;
function hereChannel(): BroadcastChannel | null {
    if (channel === undefined) {
        try {
            channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null;
        } catch {
            channel = null;
        }
        if (channel) {
            channel.onmessage = () => {
                // Not read here yet: the next read finds it.
                if (!cache) return;
                cache = undefined;
                loading = null;
                void loadHerePairings();
            };
        }
    }
    return channel;
}
function tellOtherWindows(): void {
    try { hereChannel()?.postMessage('changed'); } catch { /* a window alone */ }
}

/** Read the pairings kept (once; later calls wait for the same read). */
export function loadHerePairings(): Promise<void> {
    hereChannel();
    if (cache) return Promise.resolve();
    if (!loading) {
        loading = (async () => {
            const next = new Map<string, HereStored>();
            try {
                const store = backend();
                for (const k of await store.keys()) {
                    const p = fromStored(await store.get(k));
                    if (p && p.researchId === k) next.set(k, p);
                }
            } catch { /* no storage: no pairing */ }
            cache = next;
            loading = null;
            changed();
        })();
    }
    return loading;
}

/** This browser's pairing with a research as known now (null: none, or not read yet — loadHerePairings). */
export function herePairingFor(researchId: string): HerePaired | null {
    if (!cache) {
        void loadHerePairings();
        return null;
    }
    const p = cache.get(researchKey(researchId));
    return p ? view(p) : null;
}

/** Called when a pairing is made, read or forgotten (the decide mode may change); returns the unsubscribe. */
export function onHerePairingChange(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
}

async function stored(researchId: string): Promise<HereStored | null> {
    await loadHerePairings();
    return cache?.get(researchKey(researchId)) ?? null;
}

async function keep(p: HereStored): Promise<void> {
    await loadHerePairings();
    cache!.set(p.researchId, p);
    try {
        await backend().put(p.researchId, { researchId: p.researchId, deviceId: p.deviceId, key: b64url(p.key), name: p.name, pairedAt: p.pairedAt });
    } catch { /* kept for this tab only */ }
    changed();
    tellOtherWindows();
}

/** Forget this browser's pairing with a research (nothing asked of the research). */
export async function forgetHerePairing(researchId: string): Promise<void> {
    await loadHerePairings();
    const key = researchKey(researchId);
    const had = cache!.delete(key);
    try { await backend().delete(key); } catch { /* gone from this tab anyway */ }
    if (had) {
        changed();
        tellOtherWindows();
    }
}

// ==================== REQUESTS ====================

/** How long a pairing request (or the list) has for its answer. */
export const HERE_TIMEOUT_MS = 10_000;
/** How long a sealed request has (a decision writes and commits). */
export const HERE_TUNNEL_TIMEOUT_MS = 30_000;

const asRecord = (v: unknown): Record<string, unknown> =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};

/** The bridge's time less this browser's (ms), learned from a 409 device.clock. */
let clockSkew = 0;

async function call(url: string, method: string, body: unknown, timeoutMs: number): Promise<{ status: number; json: unknown } | null> {
    if (typeof fetch !== 'function') return null;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
        const res = await fetch(withAppVersion(url), {
            method,
            mode: 'cors',
            credentials: 'omit',
            cache: 'no-store',
            // text/plain: a simple request, as the bridge's other writes (the bridge reads its body whatever the type)
            ...(body === undefined ? {} : { headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: JSON.stringify(body) }),
            ...(ctl ? { signal: ctl.signal } : {}),
        });
        let json: unknown = null;
        try { json = await res.json(); } catch { /* no JSON: the status alone */ }
        return { status: res.status, json };
    } catch {
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** The bridge's code of a refusal, or '' when it says none. */
function codeOf(json: unknown): string {
    const c = asRecord(json).code;
    return typeof c === 'string' && /^[a-z0-9.-]{1,60}$/i.test(c) ? c : '';
}

/** The bridge's own sentence of a refusal (its language), '' for none. */
function textOf(json: unknown): string {
    const r = asRecord(json);
    const t = typeof r.text === 'string' && r.text ? r.text : typeof r.error === 'string' ? r.error : '';
    return t.replace(/\s+/g, ' ').trim().slice(0, 400);
}

/** A pairing asked (the code shows in a window of the research's computer). */
export interface HereStart {
    pairId: string;
    /** The secret K comes from (never stored, never shown). */
    secret: Uint8Array;
    /** When the code stops holding (ms since the epoch). */
    expiresAt: number;
    /** How many tries of the code there are. */
    tries: number;
}

/**
 * Why a pairing was not started or finished:
 * - `pair.asking` (409): another pairing waits for its code;
 * - `pair.no-window` (409): the research's computer cannot show a window with the code;
 * - `app.only` (403): asked from no page of the app (no Origin);
 * - `pair.code` (403): the code typed is not the one shown — `left` tries remain;
 * - `pair.expired` (410): the code expired or was typed wrong too often;
 * - `device.bad` (403/400): the pairing's proof or its answer does not hold;
 * - `network`: no answer (or not in time); `unknown`: any other answer.
 */
export type HerePairError = 'pair.asking' | 'pair.no-window' | 'app.only' | 'pair.code' | 'pair.expired' | 'device.bad' | 'network' | 'unknown';

export interface HerePairRefused {
    ok: false;
    code: HerePairError;
    status: number;
    /** `pair.code`: tries left. */
    left?: number;
    /** The research's sentence (its language), '' for none. */
    reason: string;
}

const PAIR_CODES: readonly HerePairError[] = ['pair.asking', 'pair.no-window', 'app.only', 'pair.code', 'pair.expired', 'device.bad'];

function pairRefused(status: number, json: unknown): HerePairRefused {
    const c = codeOf(json);
    const code = (PAIR_CODES as readonly string[]).includes(c) ? c as HerePairError : 'unknown';
    const r = asRecord(json);
    const leftRaw = r.left ?? asRecord(r.params).left;
    const left = typeof leftRaw === 'number' ? leftRaw : typeof leftRaw === 'string' && /^\d+$/.test(leftRaw) ? Number(leftRaw) : undefined;
    return { ok: false, code, status, ...(code === 'pair.code' && left !== undefined ? { left } : {}), reason: textOf(json) };
}

const NAME_MAX = 60;
const nameOf = (name: string | undefined): string | undefined => {
    const n = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '';
    return n || undefined;
};

/** Ask the research's bridge (`base`: its address with the token) to pair this page; the code shows in its window. */
export async function startHerePairing(base: string, name?: string): Promise<{ ok: true; start: HereStart } | HerePairRefused> {
    const n = nameOf(name);
    const r = await call(`${base}/device/here`, 'POST', n ? { name: n } : {}, HERE_TIMEOUT_MS);
    if (!r) return { ok: false, code: 'network', status: 0, reason: '' };
    if (r.status !== 200) return pairRefused(r.status, r.json);
    const a = asRecord(r.json);
    const secret = fromB64url(a.secret, 32);
    const expiresAt = typeof a.expiresAt === 'string' ? Date.parse(a.expiresAt) : typeof a.expiresAt === 'number' ? a.expiresAt : NaN;
    if (!idOk(a.pairId) || !secret || !Number.isFinite(expiresAt)) return { ok: false, code: 'unknown', status: r.status, reason: '' };
    const tries = typeof a.tries === 'number' && a.tries > 0 ? Math.floor(a.tries) : 5;
    return { ok: true, start: { pairId: a.pairId, secret, expiresAt, tries } };
}

/**
 * Finish a pairing by the code the window showed (`code` as typed: the research takes it with spaces and dashes);
 * the device the research named is kept for `researchId` (the key with it, in this browser only).
 */
export async function finishHerePairing(base: string, researchId: string, start: HereStart, code: string, name?: string): Promise<{ ok: true; paired: HerePaired } | HerePairRefused> {
    if (!idOk(researchId)) return { ok: false, code: 'unknown', status: 0, reason: '' };
    const key = deriveKey(start.secret, start.pairId);
    const n = nameOf(name);
    const r = await call(`${base}/device/here/pair`, 'POST', {
        pairId: start.pairId,
        proof: pairProof(key, start.pairId),
        code: typeof code === 'string' ? code.slice(0, 40) : '',
        ...(n ? { name: n } : {}),
    }, HERE_TIMEOUT_MS);
    if (!r) return { ok: false, code: 'network', status: 0, reason: '' };
    if (r.status !== 200) return pairRefused(r.status, r.json);
    const a = openPair(key, start.pairId, r.json);
    if (!a || !idOk(a.device.id)) return { ok: false, code: 'device.bad', status: r.status, reason: '' };
    const p: HereStored = {
        researchId: researchKey(researchId),
        deviceId: a.device.id,
        key,
        name: typeof a.device.name === 'string' ? a.device.name : n ?? '',
        pairedAt: new Date().toISOString(),
    };
    await keep(p);
    return { ok: true, paired: view(p) };
}

/** A request sealed for the bridge: its method, its path under the bridge (`device/conflict/X0007`…), its body. */
export interface HereInner {
    m: 'POST';
    p: string;
    b?: unknown;
}

/**
 * What a sealed request got:
 * - ok: the bridge's answer inside (`status`, its JSON — a refusal of the research is an ordinary answer here);
 * - `unpaired`: the bridge does not know this pairing (401 device.unpaired) — forgotten here, pair again;
 * - `replay`: the bridge took this request's nonce already — the first may have been written; not sent again;
 * - `clock`: the time still off after evening it out once;
 * - `bad`: the bridge could not open the request (400 device.bad), or its answer did not open here;
 * - `large`: the request too large (413);
 * - `network`: no answer, or not in time; `unknown`: any other.
 */
export type HereTunnelError = 'unpaired' | 'replay' | 'clock' | 'bad' | 'large' | 'network' | 'unknown';

export type HereTunnelResult =
    | { ok: true; status: number; json: unknown }
    | { ok: false; code: HereTunnelError; status: number };

/** Send a sealed request to the bridge as this browser's device for `researchId` (no pairing: `unpaired`, nothing sent). */
export async function hereTunnel(base: string, researchId: string, inner: HereInner, opts: { timeoutMs?: number } = {}): Promise<HereTunnelResult> {
    const p = await stored(researchId);
    if (!p) return { ok: false, code: 'unpaired', status: 0 };
    const request: DeviceRequest = {
        m: inner.m,
        p: inner.p.replace(/^\/+/, ''),
        tree: researchId,
        ...(inner.b !== undefined ? { b: inner.b } : {}),
    };
    let clockTried = false;
    for (;;) {
        const nonce = newNonce();
        const envelope = sealRequest(p.key, p.deviceId, Date.now() + clockSkew, request, nonce);
        const r = await call(`${base}/device/x`, 'POST', envelope, opts.timeoutMs ?? HERE_TUNNEL_TIMEOUT_MS);
        if (!r) return { ok: false, code: 'network', status: 0 };
        if (r.status === 200) {
            const opened = openResponse(p.key, p.deviceId, envelope.n, r.json);
            if (!opened) return { ok: false, code: 'bad', status: 200 };
            const bytes = await responseBody(opened);
            let json: unknown = null;
            if (bytes) {
                try { json = JSON.parse(new TextDecoder().decode(bytes)); } catch { json = null; }
            }
            // Refused inside: this pairing no longer holds (a rename of a device gone).
            if (opened.s === 401 && codeOf(json) === 'device.unpaired') {
                await forgetHerePairing(researchId);
                return { ok: false, code: 'unpaired', status: 401 };
            }
            return { ok: true, status: opened.s, json };
        }
        const code = codeOf(r.json);
        if (r.status === 409 && code === 'device.clock') {
            const said = asRecord(r.json);
            // Its nonce taken already: every request here writes, so the first may have been written — never again.
            if (said.replay === true) return { ok: false, code: 'replay', status: 409 };
            if (!clockTried && typeof said.now === 'number' && Number.isFinite(said.now)) {
                clockTried = true;
                clockSkew = said.now - Date.now();
                continue;
            }
            return { ok: false, code: 'clock', status: 409 };
        }
        if (r.status === 401 && code === 'device.unpaired') {
            await forgetHerePairing(researchId);
            return { ok: false, code: 'unpaired', status: 401 };
        }
        if (r.status === 413) return { ok: false, code: 'large', status: 413 };
        if (r.status === 400 && code === 'device.bad') return { ok: false, code: 'bad', status: 400 };
        return { ok: false, code: 'unknown', status: r.status };
    }
}

/**
 * Give up this browser's pairing with a research: asked of the bridge (sealed device/unpair) and forgotten here
 * whatever it answered (a pairing the bridge kept is removed from its list: removeHereDevice).
 */
export async function unpairHere(base: string, researchId: string): Promise<{ ok: boolean }> {
    const r = await hereTunnel(base, researchId, { m: 'POST', p: 'device/unpair', b: {} });
    await forgetHerePairing(researchId);
    return { ok: r.ok ? r.status === 200 : r.code === 'unpaired' };
}

/**
 * Whether this browser is paired with the research now, as the research says it (spec 175 K4.1, `here.state` in its
 * `features`): sealed `device/me`. `paired`: it knows the pairing (its device as it names it); `unpaired`: none kept
 * here, or the research does not know it (401 device.unpaired — forgotten here); `unknown`: any other answer or none
 * (the pairing kept: a research busy or away does not end it).
 */
export type HereState =
    | { state: 'paired'; device: { id: string; name: string; pairedAt: string; lastSeenAt: string } }
    | { state: 'unpaired' }
    | { state: 'unknown' };

/** `/status.features` (spec 175 K4): the research says whether the app is paired (sealed `device/me`). */
export const HERE_STATE_FEATURE = 'here.state';

export async function hereState(base: string, researchId: string, opts: { timeoutMs?: number } = {}): Promise<HereState> {
    if (!(await stored(researchId))) return { state: 'unpaired' };
    const r = await hereTunnel(base, researchId, { m: 'POST', p: 'device/me', b: {} }, { timeoutMs: opts.timeoutMs ?? HERE_TIMEOUT_MS });
    if (!r.ok) return r.code === 'unpaired' ? { state: 'unpaired' } : { state: 'unknown' };
    if (r.status !== 200) return { state: 'unknown' };
    const d = asRecord(asRecord(r.json).device);
    if (!idOk(d.id)) return { state: 'unknown' };
    const str = (v: unknown) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    return { state: 'paired', device: { id: d.id, name: str(d.name), pairedAt: str(d.pairedAt), lastSeenAt: str(d.lastSeenAt) } };
}

/** An app paired with the research (its list on the computer). */
export interface HereDevice {
    id: string;
    name: string;
    kind: string;
    pairedAt: string;
    lastSeenAt: string;
}

export type HereDevicesResult =
    | { ok: true; devices: HereDevice[]; asking: boolean }
    | { ok: false; code: string; status: number; reason: string };

function devicesOf(json: unknown): { devices: HereDevice[]; asking: boolean } | null {
    const r = asRecord(json);
    if (!Array.isArray(r.devices)) return null;
    const str = (v: unknown) => typeof v === 'string' ? v : '';
    const devices = r.devices.flatMap((d): HereDevice[] => {
        const x = asRecord(d);
        return idOk(x.id) ? [{ id: x.id, name: str(x.name), kind: str(x.kind), pairedAt: str(x.pairedAt), lastSeenAt: str(x.lastSeenAt) }] : [];
    });
    return { devices, asking: r.asking === true };
}

/** The apps paired with the research (GET <bridge>/device/here). */
export async function listHereDevices(base: string): Promise<HereDevicesResult> {
    const r = await call(`${base}/device/here`, 'GET', undefined, HERE_TIMEOUT_MS);
    if (!r) return { ok: false, code: 'network', status: 0, reason: '' };
    const list = r.status === 200 ? devicesOf(r.json) : null;
    if (!list) return { ok: false, code: codeOf(r.json) || 'unknown', status: r.status, reason: textOf(r.json) };
    return { ok: true, ...list };
}

/**
 * Remove an app from the research's list (DELETE <bridge>/device/here/<id>): the list after it. This browser's own
 * pairing among them is forgotten here too.
 */
export async function removeHereDevice(base: string, id: string): Promise<HereDevicesResult> {
    if (!idOk(id)) return { ok: false, code: 'device.unknown', status: 0, reason: '' };
    const r = await call(`${base}/device/here/${encodeURIComponent(id)}`, 'DELETE', undefined, HERE_TIMEOUT_MS);
    if (!r) return { ok: false, code: 'network', status: 0, reason: '' };
    const list = r.status === 200 ? devicesOf(r.json) : null;
    if (!list) return { ok: false, code: codeOf(r.json) || 'unknown', status: r.status, reason: textOf(r.json) };
    await loadHerePairings();
    for (const p of [...cache!.values()]) if (p.deviceId === id) await forgetHerePairing(p.researchId);
    return { ok: true, ...list };
}
