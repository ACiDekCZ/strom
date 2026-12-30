/**
 * The research's bridge on a device of the home network (spec 094 P3): the
 * app's bridge code asks `<origin>/__device/<tree>/<path>` (a base of the
 * device's own origin, `deviceBridgeBase`), and here it goes through the
 * gateway's sealed tunnel. Nothing of this is installed outside the confirmed
 * device mode: there `fetch`, `EventSource` and images stay as they are.
 *
 * - one `fetch` interceptor: a URL of such a base is asked by `deviceFetch`
 *   (the bridge's path without a token, the tree from the pairing);
 * - the live events: the gateway's own event stream stands in for the
 *   bridge's EventSource (`deviceEventSource`);
 * - images: an `<img src>` of such a base gets a blob URL of the answer
 *   (revoked when the image goes or changes); no service worker.
 */

import { DEVICE_ASK_HEADER, deviceAskFor, forgetDeviceAsks } from './device-ask';
import { putDeviceMedia } from './device-media';
import { DEVICE_REPLAY, DEVICE_REPLAY_EVENT, GatewayError, deviceFetch, isDeviceReplay } from './gateway-client';
import { onDeviceConnection, onDeviceEvent, deviceConnection } from './device-connection';
import { chosenTreeId, computerLabelOf, pairingNow, type DevicePairing } from './device-store';
import {
    DEVICE_BRIDGE_PATH, DEVICE_COMPUTER_ONLY_EVENT, deviceActionOfBridgeWrite, deviceBridgeBase, noteResearchDeviceRefused, parseDeviceBridge, researchDeviceState,
    setResearchDeviceState,
} from '../research-link.js';

export { deviceBridgeBase };

/**
 * The device's state for the research's code: its origin, the trees it opens, the computer's name to show (its
 * label, else its name, else `computerWord`, the app's word for a computer).
 */
export function enterDeviceBridge(pairing: DevicePairing, origin: string = location.origin, computerWord = ''): void {
    setResearchDeviceState({
        origin,
        trees: pairing.trees.map(t => t.id),
        computer: computerLabelOf(pairing.computer, computerWord),
        actions: researchDeviceState()?.actions ?? [],
    });
    installDeviceFetch();
    watchDeviceImages();
}

/** The device unpaired (or the mode left): the research's code sees no bridge here any more. */
export function leaveDeviceBridge(): void {
    forgetDeviceAsks();
    setResearchDeviceState(null);
}

// ——— fetch ———

let pageFetch: typeof fetch | null = null;

function abortError(): Error {
    try {
        return new DOMException('The operation was aborted.', 'AbortError');
    } catch {
        const e = new Error('The operation was aborted.');
        e.name = 'AbortError';
        return e;
    }
}

/** A request's init with the plain bytes of a file gone so far (a `PUT media/<sha>` of a device base only). */
export interface DeviceRequestInit extends RequestInit {
    onProgress?: (done: number) => void;
}

/**
 * A file of the bridge's `PUT media/<sha>` from a device (spec 157 K3.1): by the device's own way, `PUT
 * /device/media/<sha>` in sealed blocks that go on where they were cut (the tunnel takes no file, 403 media.put).
 * The headers and the answer are the bridge's. null: not such a request.
 */
function fileRequest(method: string, path: string, headers: HeadersInit | undefined, body: unknown, tree: string,
    signal: AbortSignal | null, onProgress?: (done: number) => void): Promise<Response> | null {
    const sha = method.toUpperCase() === 'PUT' ? /^media\/([0-9a-f]{64})(?:\?|$)/.exec(path.replace(/^\/+/, ''))?.[1] : undefined;
    if (!sha || typeof Blob === 'undefined' || !(body instanceof Blob)) return null;
    // An empty file: the gateway takes a byte at least. An answer, not a lost one (it would wait for ever).
    if (!body.size) return Promise.resolve(new Response(JSON.stringify({ code: 'media.empty' }), { status: 400 }));
    const h: Record<string, string> = {};
    new Headers(headers).forEach((v, k) => { h[k] = v; });
    return putDeviceMedia({ sha, file: body, headers: h, tree, ...(signal ? { signal } : {}), ...(onProgress ? { onProgress } : {}) });
}

/** What a file's write carries, for the action it stands for: a task's file, a page to read, or neither. */
function carriedBy(headers: HeadersInit | undefined): boolean | 'read' {
    try {
        const h = new Headers(headers);
        return h.has('X-Strom-Read') ? 'read' : h.has('X-Strom-Task');
    } catch { return false; }
}

/**
 * A request through the tunnel, a write of the person under its key (`X-Strom-Ask`, spec 157 K3.8): an answer lost on
 * the way is asked for once more under the same key (the gateway does it once). Nobody knows whether it was done
 * (409 `ask.unknown`): the same error as for a write whose answer never came, the page reads the research again.
 */
export async function askedFetch(path: string, init: RequestInit & { tree: string }): Promise<Response> {
    const ask = deviceAskFor(init.method ?? 'GET', path, init.tree, init.headers, init.body);
    if (!ask) return deviceFetch(path, init);
    const headers = new Headers(init.headers);
    headers.set(DEVICE_ASK_HEADER, ask.key);
    const go = (): Promise<Response> => deviceFetch(path, { ...init, headers });
    const res = await go().catch((e: unknown) => {
        if (isDeviceReplay(e)) return go();
        throw e;
    });
    if (await ask.answered(res)) throw new GatewayError(DEVICE_REPLAY, res.status);
    return res;
}

/** A request of a device base through the tunnel (its signal respected), else null (not one). */
export function deviceBridgeRequest(input: RequestInfo | URL, init?: RequestInit): Promise<Response> | null {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const target = parseDeviceBridge(url);
    if (!target) return null;
    const req = typeof input === 'object' && !(input instanceof URL) ? input : null;
    const method = init?.method ?? req?.method ?? 'GET';
    const headers = init?.headers ?? req?.headers;
    const signal = init?.signal ?? req?.signal ?? null;
    if (signal?.aborted) return Promise.reject(abortError());
    const body = init?.body !== undefined ? Promise.resolve(init.body)
        : req && method !== 'GET' && method !== 'HEAD' ? req.arrayBuffer() : Promise.resolve(undefined);
    const onProgress = (init as DeviceRequestInit | undefined)?.onProgress;
    const asked = body.then(b => fileRequest(method, target.path, headers, b, target.treeId, signal, onProgress)
        ?? askedFetch(target.path, { method, headers, body: b ?? null, tree: target.treeId, signal }))
        .then(async res => {
            // Noted before the caller reads its answer: the refused action is then already not drawn.
            if (res.status === 403) await noteComputerOnly(res.clone(), method, target.path, headers, init?.body);
            return res;
        }, (e: unknown) => {
            // A write the gateway took already (its answer lost on the way): never sent again; to the caller an
            // answer lost, the page reads the research's state again.
            if (isDeviceReplay(e)) noteReplay(method, target.path, headers);
            throw e;
        });
    if (!signal) return asked;
    return new Promise<Response>((resolve, reject) => {
        const onAbort = (): void => reject(abortError());
        signal.addEventListener('abort', onAbort, { once: true });
        asked.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
}

/**
 * A `403 device.computer-only` of a write: its action (by what the write asked, `body`) is not drawn here any more,
 * and the page is told (spec 157 K2.3: that one action, never a whole part of the page).
 */
async function noteComputerOnly(res: Response, method: string, path: string, headers: HeadersInit | undefined, body?: unknown): Promise<void> {
    let code = '';
    try {
        const body = await res.json() as { code?: unknown } | null;
        code = typeof body?.code === 'string' ? body.code : '';
    } catch { /* not JSON: not this refusal */ }
    if (code !== 'device.computer-only') return;
    const action = deviceActionOfBridgeWrite(method.toUpperCase(), path, carriedBy(headers), typeof body === 'string' ? body : undefined);
    if (!action) return;
    noteResearchDeviceRefused(action);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DEVICE_COMPUTER_ONLY_EVENT, { detail: { action } }));
}

/** A write met DEVICE_REPLAY: the page is told (it reads the research's state again, one quiet sentence). */
function noteReplay(method: string, path: string, headers: HeadersInit | undefined): void {
    const action = deviceActionOfBridgeWrite(method.toUpperCase(), path, carriedBy(headers));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DEVICE_REPLAY_EVENT, { detail: { action, path: path.split('?')[0] } }));
}

/**
 * A request of `url` goes through the gateway's sealed tunnel (the interceptor in place, a device base): every byte
 * of its answer authenticated as the paired research's own (spec 094).
 */
export function isDeviceTunnelled(url: string): boolean {
    return pageFetch !== null && parseDeviceBridge(url) !== null;
}

/** The interceptor in place (once); only called in the confirmed device mode. */
export function installDeviceFetch(): void {
    if (pageFetch || typeof globalThis.fetch !== 'function') return;
    const original = globalThis.fetch.bind(globalThis);
    pageFetch = original;
    const wrapped: typeof fetch = (input, init) => deviceBridgeRequest(input, init) ?? original(input, init);
    globalThis.fetch = wrapped;
}

/** The interceptor taken away (the tests). */
export function uninstallDeviceFetch(): void {
    if (!pageFetch) return;
    globalThis.fetch = pageFetch;
    pageFetch = null;
}

// ——— the live events ———

/** The EventSource-like shape the live code uses. */
export interface DeviceEventSource {
    onerror: ((ev: Event) => void) | null;
    addEventListener(type: string, cb: (ev: Event) => void): void;
    close(): void;
}

/**
 * The bridge's events of `treeId` from the gateway's stream: each `{event, data}`
 * said to its listeners as a MessageEvent with the data as JSON; the connection
 * leaving `connected` is the stream's error. null: the stream is of another tree
 * or not open (the caller asks for the status now and then instead).
 */
export function deviceEventSource(treeId: string): DeviceEventSource | null {
    const pairing = pairingNow();
    if (!pairing || chosenTreeId(pairing) !== treeId || deviceConnection()?.state !== 'connected') return null;
    const listeners = new Map<string, Set<(ev: Event) => void>>();
    let closed = false;
    const offs: (() => void)[] = [];
    const source: DeviceEventSource = {
        onerror: null,
        addEventListener(type, cb) {
            let set = listeners.get(type);
            if (!set) listeners.set(type, (set = new Set()));
            set.add(cb);
        },
        close() {
            if (closed) return;
            closed = true;
            for (const off of offs.splice(0)) off();
        },
    };
    offs.push(onDeviceEvent(e => {
        if (closed) return;
        const ev = new MessageEvent(e.event, { data: JSON.stringify(e.data ?? null) });
        for (const cb of [...(listeners.get(e.event) ?? [])]) {
            try { cb(ev); } catch { /* its own */ }
        }
    }));
    offs.push(onDeviceConnection(c => {
        if (closed || c.state === 'connected') return;
        source.onerror?.(new Event('error'));
    }));
    return source;
}

// ——— images ———

/** The blob URL each image of a device base shows, and the address it stands for. */
const shown = new WeakMap<HTMLImageElement, { src: string; blob: string }>();
const live = new Set<HTMLImageElement>();
let observer: MutationObserver | null = null;

function isDeviceSrc(src: string | null): src is string {
    return !!src && !!parseDeviceBridge(src);
}

function forget(img: HTMLImageElement): void {
    const held = shown.get(img);
    if (!held) return;
    shown.delete(img);
    live.delete(img);
    URL.revokeObjectURL(held.blob);
}

/** An image of a device base: its bytes through the tunnel, shown by a blob URL. */
async function swapImage(img: HTMLImageElement): Promise<void> {
    const src = img.getAttribute('src');
    if (!isDeviceSrc(src)) return;
    forget(img);
    try {
        const res = await (deviceBridgeRequest(src) ?? Promise.reject(new Error('not a device base')));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = URL.createObjectURL(await res.blob());
        // Changed meanwhile: this answer is no longer the one asked for.
        if (img.getAttribute('src') !== src) {
            URL.revokeObjectURL(blob);
            return;
        }
        shown.set(img, { src, blob });
        live.add(img);
        img.setAttribute('src', blob);
    } catch {
        img.dispatchEvent(new Event('error'));
    }
}

function scan(node: Node): void {
    if (node instanceof HTMLImageElement) {
        if (isDeviceSrc(node.getAttribute('src'))) void swapImage(node);
        return;
    }
    if (node instanceof Element || node instanceof DocumentFragment) {
        node.querySelectorAll?.(`img[src*="${DEVICE_BRIDGE_PATH}"]`).forEach(img => void swapImage(img as HTMLImageElement));
    }
}

/** Images gone from the page give back their blob URLs. */
function sweep(): void {
    for (const img of [...live]) {
        if (!img.isConnected) forget(img);
    }
}

/** Every image of a device base on the page (now and later) shown through the tunnel. */
export function watchDeviceImages(root: Document = document): void {
    if (observer || typeof MutationObserver !== 'function') return;
    observer = new MutationObserver(records => {
        let removed = false;
        for (const r of records) {
            if (r.type === 'attributes' && r.target instanceof HTMLImageElement) {
                const img = r.target;
                const src = img.getAttribute('src');
                const held = shown.get(img);
                if (held && src === held.blob) continue;
                if (held) forget(img);
                if (isDeviceSrc(src)) void swapImage(img);
                continue;
            }
            r.addedNodes.forEach(scan);
            if (r.removedNodes.length) removed = true;
        }
        if (removed) sweep();
    });
    observer.observe(root.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
    scan(root.documentElement);
}

/** The watch stopped and every blob URL given back (the tests). */
export function unwatchDeviceImages(): void {
    observer?.disconnect();
    observer = null;
    for (const img of [...live]) forget(img);
}

/** The base of the tree a device asks now (its chosen one), or null. */
export function deviceBridgeBaseNow(): string | null {
    const tree = chosenTreeId();
    return tree && researchDeviceState() ? deviceBridgeBase(tree) : null;
}

// ——— files of the bridge opened or previewed outside an <img> on the page ———

/** How long a file opened in a new tab keeps its blob URL (the tab has read it by then). */
const OPENED_FILE_LIFETIME_MS = 60_000;

/**
 * A file of a device base as a blob URL of its bytes through the tunnel (the
 * caller revokes it); null when it is no such URL or the bridge gave nothing.
 */
export async function deviceBlobUrl(url: string): Promise<string | null> {
    const asked = deviceBridgeRequest(url);
    if (!asked) return null;
    try {
        const res = await asked;
        if (!res.ok) return null;
        return URL.createObjectURL(await res.blob());
    } catch {
        return null;
    }
}

/**
 * A file of a device base opened in a new tab (a PDF of the bridge): the tab
 * opened now (within the click, so no popup blocker stops it), the bytes read
 * through the tunnel, then shown by a blob URL let go a minute later. The
 * gateway does not serve the device base itself. False: not such a URL.
 */
export function openDeviceFile(url: string, lifetimeMs = OPENED_FILE_LIFETIME_MS): boolean {
    if (!parseDeviceBridge(url)) return false;
    const tab = window.open('', '_blank');
    void deviceBlobUrl(url).then((blob) => {
        if (!blob) {
            tab?.close();
            return;
        }
        if (tab && !tab.closed) tab.location.href = blob;
        else window.open(blob, '_blank');
        setTimeout(() => URL.revokeObjectURL(blob), lifetimeMs);
    });
    return true;
}

/** A file of the research's bridge opened in a new tab: through the tunnel on a device, else its address as before. */
export function openBridgeFile(url: string): void {
    if (!openDeviceFile(url)) window.open(url, '_blank', 'noopener');
}
