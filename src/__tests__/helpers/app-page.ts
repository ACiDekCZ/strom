/**
 * Windows of the app over one disk (spec 160, E3): each runs the app's real
 * data layer with its own state, so two windows, a window that dies in the
 * middle of a save and a window of the released version are all tested the way
 * a user meets them. Fixed clock and fixed seeds: the same test writes the
 * same bytes each time.
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { webcrypto } from 'node:crypto';
import { join } from 'node:path';
import type * as Entry from './app-entry.js';
import { bundleApp, pageFunction } from './app-bundle.mjs';
import { FakeDisk, FakeKeyRange, fakeIndexedDB, fakeLocalStorage, type PageLife } from './fake-disk.js';
import { mulberry32 } from './merge-trees.js';
import { withFrozenUndo } from './undo-frozen.mjs';

export type AppExports = typeof Entry;
type PageScript = (...globals: unknown[]) => AppExports;

/** Which build a window runs. */
export type Build = 'today' | 'released';
/** The released version the older window runs (scripts/e3-released-layer.mjs). */
export const RELEASED = '3.43.0';

/**
 * Never called: it ties the tests to the app's modules, which they read as
 * text, so that `vitest related` runs them when one of the modules changes.
 */
export const tiedTo = (): Promise<unknown> => import('./app-entry.js');

let today: Promise<PageScript> | null = null;
let released: PageScript | null = null;

const faults = process.env.STROM_E3_FAULT;
async function todayScript(): Promise<PageScript> {
    const change = faults ? (await import('./app-faults.js')).faultOf(faults) : undefined;
    return pageFunction(await bundleApp({ change: (code, path) => withFrozenUndo(change ? change(code, path) : code, path) })) as PageScript;
}

async function scriptOf(build: Build): Promise<PageScript> {
    if (build === 'today') return today ??= todayScript();
    return released ??= pageFunction(gunzipSync(readFileSync(join(process.cwd(), `test/fixtures/e3/strom-${RELEASED}-data-layer.js.gz`))).toString('utf8')) as PageScript;
}

/** Trees go to parts above `persons`, back to one record under `backPersons`. */
export interface PartsLimits { persons: number; backPersons: number; partSize: number }

export interface PageOptions {
    build?: Build;
    name?: string;
    parts?: PartsLimits;
    password?: string;
    /** Do not open the startup tree (a window looked into before it starts). */
    bare?: boolean;
}

export const START_TIME = Date.UTC(2026, 5, 10, 9, 0, 0);
/** The time of every window; a test moves it itself. `step`: every look at it moves it on, so all work is long work. */
export const clock = { now: START_TIME, step: 0 };

let pageCount = 0;
/** Before each test: the same clock and the same ids again. */
export function resetPages(): void { clock.now = START_TIME; clock.step = 0; pageCount = 0; }

class PageDate extends Date {
    constructor(...a: unknown[]) {
        if (a.length === 0) super(clock.now);
        else super(...(a as [number]));
    }
    static now(): number { return clock.now += clock.step; }
}

export class AppPage implements PageLife {
    dead = false;
    app!: AppExports;
    readonly events: string[] = [];
    readonly errors: string[] = [];
    /** What the window let its user download, oldest first. */
    readonly downloads: Array<{ name: string; blob: Blob }> = [];
    private readonly blobs = new Map<string, Blob>();
    readonly window = new EventTarget();
    readonly document = Object.assign(new EventTarget(), { visibilityState: 'visible', hidden: false, documentElement: { lang: 'en', setAttribute: () => undefined, removeAttribute: () => undefined }, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
        createElement: () => {
            const a = { href: '', download: '', click: () => { const blob = this.blobs.get(a.href); if (blob) this.downloads.push({ name: a.download, blob }); } };
            return a;
        } });
    private readonly timers = new Set<ReturnType<typeof setTimeout>>();
    private readonly closers: Array<() => void> = [];
    private readonly deathHandlers: Array<() => void> = [];
    readonly died = new Promise<void>(r => this.deathHandlers.push(r));

    constructor(readonly disk: FakeDisk, readonly name: string) {}

    get data(): AppExports['DataManager'] { return this.app.DataManager; }
    get trees(): AppExports['TreeManager'] { return this.app.TreeManager; }

    /** The window dies here: nothing it waits for ever comes, what it did not commit never was. */
    crash(): void {
        if (this.dead) return;
        this.dead = true;
        for (const t of this.timers) clearTimeout(t);
        this.closers.forEach(f => f());
        this.disk.windowGone(this.name);
        this.deathHandlers.forEach(f => f());
    }

    /** The window is closed by its user: the page is told, then it is gone. */
    close(): void {
        if (this.dead) return;
        this.document.visibilityState = 'hidden';
        this.document.hidden = true;
        this.document.dispatchEvent(new Event('visibilitychange'));
        this.window.dispatchEvent(new Event('pagehide'));
        this.crash();
    }

    async start(script: PageScript, seed: number, o: PageOptions): Promise<void> {
        const random = mulberry32(seed);
        const { disk } = this;
        const page = this;
        const math = Object.create(Math, { random: { value: random } });
        const fill = <T extends ArrayBufferView>(a: T): T => {
            const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
            for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(random() * 256);
            return a;
        };
        const crypto = {
            subtle: webcrypto.subtle,
            getRandomValues: fill,
            randomUUID: () => {
                const h = Array.from(fill(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
                return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`;
            },
        };
        const later = (repeat: boolean) => (fn: () => void, ms = 0): unknown => {
            if (page.dead) return 0;
            const t = (repeat ? setInterval : setTimeout)(() => { if (!repeat) page.timers.delete(t); if (!page.dead) fn(); }, ms);
            t.unref?.();
            page.timers.add(t);
            return t;
        };
        const stop = (t: unknown): void => { if (t) { clearTimeout(t as never); page.timers.delete(t as never); } };
        class Channel {
            onmessage: ((e: unknown) => void) | null = null;
            private readonly end: { name: string; deliver(d: unknown): void };
            constructor(name: string) {
                this.end = { name, deliver: d => { if (!page.dead) this.onmessage?.({ data: d }); } };
                disk.channels.add(this.end);
                page.closers.push(() => this.close());
            }
            postMessage(d: unknown): void {
                const copy = structuredClone(d);
                for (const c of disk.channels) if (c !== this.end && c.name === this.end.name) setImmediate(() => c.deliver(copy));
            }
            addEventListener(_: string, f: (e: unknown) => void): void { this.onmessage = f; }
            close(): void { disk.channels.delete(this.end); }
        }
        const log = (...a: unknown[]): void => { page.errors.push(a.map(x => (x instanceof Error ? `${x.name}: ${x.message}` : String(x))).join(' ')); };
        const navigator = {
            language: 'en-US', languages: ['en-US'], userAgent: 'fake', onLine: true, maxTouchPoints: 0,
            // One lock at a time for all the windows; a window that dies lets it go.
            locks: {
                request: async (name: string, a: unknown, b?: unknown): Promise<unknown> => {
                    const job = (b ?? a) as (lock: unknown) => unknown;
                    const before = disk.locks.get(name) ?? Promise.resolve();
                    const run = before.then(() => (page.dead ? undefined : job({ name })));
                    disk.locks.set(name, Promise.race([run.then(() => undefined, () => undefined), page.died]));
                    return run;
                },
                query: async () => ({ held: [], pending: [] }),
            },
        };
        class PageURL extends URL {
            static override createObjectURL(blob: Blob): string { const u = `blob:${page.blobs.size}`; page.blobs.set(u, blob); return u; }
            static override revokeObjectURL(): void { /* kept for the test */ }
        }
        const local = fakeLocalStorage(disk, this);
        const location = { href: 'https://example.invalid/run/', search: '', hash: '', protocol: 'https:', hostname: 'example.invalid', pathname: '/run/', origin: 'https://example.invalid' };
        const matchMedia = (): unknown => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined });
        const win = Object.assign(this.window, {
            document: this.document, localStorage: local, location, navigator, matchMedia,
            setTimeout: later(false), clearTimeout: stop, setInterval: later(true), clearInterval: stop,
        });
        for (const e of ['strom:save-failed', 'strom:save-blocked', 'strom:save-newer', 'strom:save-stale', 'strom:tree-unreadable']) {
            win.addEventListener(e, () => this.events.push(e));
        }
        const pageGlobal: unknown = Object.create(globalThis, Object.getOwnPropertyDescriptors({ window: win, document: this.document, localStorage: local, navigator, location, crypto, matchMedia,
            ...(o.parts ? { __STROM_PARTS: o.parts } : {}) }));
        this.app = script(
            win, this.document, navigator, location, fakeIndexedDB(disk, this), FakeKeyRange, local, fakeLocalStorage(new FakeDisk(), this), Channel,
            PageDate, math, crypto, later(false), stop, later(true), stop, queueMicrotask,
            { log: () => undefined, info: () => undefined, debug: () => undefined, warn: log, error: log },
            () => Promise.reject(new TypeError('No network')), PageURL, pageGlobal,
        );
        this.app.SettingsManager.init();
        if (!o.bare) await this.begin(o.password);
    }

    /** What main.ts does at the start with the data: open the storage and the startup tree, then unlock and read it. */
    async begin(password?: string): Promise<void> {
        await this.orDeath((async () => {
            this.app.AuditLogManager.init();
            await this.app.StorageManager.init();
            // As main.ts: this window hears of the other windows' saves, and keeps what it holds once.
            this.app.onTreeSavedElsewhere(treeId => { if (treeId === this.data.getCurrentTreeId()) void this.data.snapshotOtherWindow(treeId as never); });
            await this.data.init();
            if (!this.app.SettingsManager.isEncryptionEnabled() || password === undefined) return;
            const sealed = await this.trees.getFirstEncryptedData();
            await this.app.CryptoSession.unlock(password, sealed ? new Uint8Array(Buffer.from(sealed.salt, 'base64')) : undefined);
            await this.data.reloadCurrentTree();
        })());
    }

    /** What the window does, or its end if it dies first (what it waited for never comes). */
    orDeath<T>(job: Promise<T>): Promise<T | undefined> {
        return Promise.race([job, this.died.then(() => undefined)]);
    }
}

const open = new Set<AppPage>();

/** Open a window over the disk. */
export async function openPage(disk: FakeDisk, o: PageOptions = {}): Promise<AppPage> {
    const script = await scriptOf(o.build ?? 'today');
    const n = ++pageCount;
    const page = new AppPage(disk, o.name ?? `window-${n}`);
    open.add(page);
    await page.start(script, 1000 + n, o);
    return page;
}

/** After each test: no window stays. */
export function closeAllPages(): void {
    for (const p of open) p.crash();
    open.clear();
}
