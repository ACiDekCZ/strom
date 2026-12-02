import { test, expect, chromium, webkit } from '@playwright/test';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFile, execSync, spawn, type ChildProcess } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { startDeviceGateway, type FakeGateway } from './device-gateway.js';

/**
 * The memory budget of a phone opening a big research's tree (spec 159 U3):
 * a tree of 1200 people with ~100 MB of photos, generated here (invented
 * names, noise pictures), opened through the fake gateway as a paired device
 * opens it — the tree by hash, then its photos by `POST images` — until every
 * photo came and was stored.
 *
 * The browsers run without Playwright's instrumentation: its network agent
 * keeps every answer's body in the page's process (the tunnel's answers,
 * ~290 MB here), which a phone never does — under it a WebKit page measured
 * 150–340 MB more than the same page alone (spec 159 U2, the card's log).
 *
 * - Chromium (Linux: CI), driven over its own DevTools pipe with only the
 *   page, runtime and emulation domains (a phone: 390 × 844, ×3, touch): the
 *   renderer's own memory (`/proc/<pid>/smaps_rollup` Private_Dirty + Swap)
 *   and the page's JS heap, sampled every 0.5 s; the peak of each, two runs in
 *   fresh browsers, the smaller counts (a run can meet a GC late). The budgets
 *   are the state after spec 159 U2 + 25 % (calibrated in the CI's image): a
 *   change that copies the photos' text again fails here before a phone runs
 *   out of memory.
 *   Then 30 s of moving and zooming the tree (Family) as a person would and
 *   back to the research's overview (spec 159 U4): the renderer stays within
 *   the same budget and grows by no more than PAN_GROWTH_BUDGET_MB while the
 *   view moves (the cards off screen let their pictures go).
 * - WebKit (macOS only, `@heavy`): Playwright's WebKit build run on its own,
 *   headless; the WebContent process's `footprint` ≤ 500 MB, the bound iOS
 *   gives a tab. Its window cannot be a phone's (no emulation without the
 *   inspector): the desktop tree, the same photos' path.
 *
 * Invented data only (the Kvítkopěvovi; pictures of noise).
 */

/** Renderer memory peak (MB, Private_Dirty + Swap): U2 state + 25 %. */
const CHROMIUM_RENDERER_BUDGET_MB = 600;
/** Page JS heap peak (MB, used): U2 state + 25 %. */
const CHROMIUM_HEAP_BUDGET_MB = 120;
/** Renderer growth while the tree is moved and zoomed for 30 s (MB): the pictures shown are bounded by the screen. */
const PAN_GROWTH_BUDGET_MB = 100;
/** A phone's tab (iOS ends a WebContent above about this). */
const WEBKIT_FOOTPRINT_BUDGET_MB = 500;

const TREE = '5e1a9c3d-2b4f-4e6a-8c0d-7f9e1b3a5c2e';
const PERSONS = 1200;
/** Every third person has a portrait: 400 of ~250 kB. */
const PHOTO_EVERY = 3;
const PHOTO_W = 300;
const PHOTO_H = 280;

// ---------- the generated research ----------

/** Seeded pseudo-random bytes (repeatable). */
function noise(seed: number, n: number): Buffer {
    const out = Buffer.allocUnsafe(n);
    let x = (seed * 2654435761) >>> 0 || 1;
    for (let i = 0; i < n; i++) {
        x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
        out[i] = x & 0xff;
    }
    return out;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
function crc32(buf: Buffer): number {
    let c = 0xffffffff;
    for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
}

/** A real PNG (RGB) of noise: the browser decodes and shows it like a photo of that size. */
function png(seed: number): Buffer {
    const row = 1 + PHOTO_W * 3;
    const raw = noise(seed, row * PHOTO_H);
    for (let y = 0; y < PHOTO_H; y++) raw[y * row] = 0;
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(PHOTO_W, 0);
    ihdr.writeUInt32BE(PHOTO_H, 4);
    ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0)),
    ]);
}

const GIVEN_M = ['Hostivít', 'Jarohněv', 'Jarohost', 'Kojata', 'Mstiboj', 'Radhost', 'Slavibor', 'Zbyhněv'];
const GIVEN_F = ['Dobroslava', 'Hostislava', 'Jarohněva', 'Kojatka', 'Krasava', 'Mstiborka', 'Radhostka', 'Zbyhněva'];

interface Research {
    ged: string;
    photos: Map<string, Buffer>;
    bytes: number;
}

/**
 * A connected tree: couples in generations, each with three children; each
 * child marries someone new. Every PHOTO_EVERY-th person has a portrait by
 * its hash.
 */
function research(): Research {
    const lines = [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 1 DEC 2026', `1 _STROM_TREE ${TREE}`, '1 _STROM_HEAD 9d2c4e6a8b10',
        '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8',
    ];
    const photos = new Map<string, Buffer>();
    let bytes = 0;
    const persons: { id: number; sex: 'M' | 'F'; fams: number[]; famc?: number }[] = [];
    const families: { id: number; husb: number; wife: number; chil: number[] }[] = [];
    const person = (sex: 'M' | 'F', famc?: number): number => {
        const id = persons.length + 1;
        persons.push({ id, sex, fams: [], ...(famc ? { famc } : {}) });
        return id;
    };
    const family = (husb: number, wife: number): number => {
        const id = families.length + 1;
        families.push({ id, husb, wife, chil: [] });
        persons[husb - 1].fams.push(id);
        persons[wife - 1].fams.push(id);
        return id;
    };
    const queue = [family(person('M'), person('F'))];
    while (persons.length < PERSONS && queue.length) {
        const f = families[queue.shift()! - 1];
        for (let k = 0; k < 3 && persons.length < PERSONS; k++) {
            const sex = (persons.length + k) % 2 ? 'M' : 'F';
            const child = person(sex, f.id);
            f.chil.push(child);
            if (persons.length < PERSONS) {
                const spouse = person(sex === 'M' ? 'F' : 'M');
                queue.push(sex === 'M' ? family(child, spouse) : family(spouse, child));
            }
        }
    }
    for (const p of persons) {
        const given = (p.sex === 'M' ? GIVEN_M : GIVEN_F)[p.id % 8];
        const surname = p.sex === 'M' ? 'Kvítkopěv' : 'Kvítkopěvová';
        lines.push(`0 @P${p.id}@ INDI`, `1 NAME ${given} ${p.id} /${surname}/`, `1 SEX ${p.sex}`, '1 BIRT', `2 DATE ${1700 + Math.floor(p.id / 6)}`,
            `1 REFN P${String(p.id).padStart(4, '0')}`);
        if (p.famc) lines.push(`1 FAMC @F${p.famc}@`);
        for (const f of p.fams) lines.push(`1 FAMS @F${f}@`);
        if (p.id % PHOTO_EVERY === 0) {
            const img = png(p.id);
            const sha = createHash('sha256').update(img).digest('hex');
            photos.set(sha, img);
            bytes += img.length;
            lines.push('1 OBJE', '2 FORM png', '2 _STROM_KIND photo', `2 FILE strom-image:${sha}`, '3 _MIME image/png',
                `3 _WIDTH ${PHOTO_W}`, `3 _HEIGHT ${PHOTO_H}`, `3 _BYTES ${img.length}`);
        }
    }
    for (const f of families) {
        lines.push(`0 @F${f.id}@ FAM`, `1 HUSB @P${f.husb}@`, `1 WIFE @P${f.wife}@`, ...f.chil.map(c => `1 CHIL @P${c}@`));
    }
    lines.push('0 TRLR');
    return { ged: lines.join('\n'), photos, bytes };
}

let made: Research | null = null;
const theResearch = (): Research => (made ??= research());

/** The research behind the gateway; `answered`: the photos sent so far. */
function serve(gw: FakeGateway, r: Research): { answered: Set<string> } {
    gw.trees = [{ id: TREE, name: 'Kvítkopěvovi', archive: false }];
    gw.computer = { name: '127.0.0.1', label: 'Horní komůrka' };
    const answered = new Set<string>();
    gw.onTunnel = async (req, device) => {
        if (req.p === 'status') {
            return {
                s: 200,
                body: {
                    ok: true, features: ['device.gateway', 'ged.stale', 'ged.etag', 'ged.imagesByHash', 'media.app'],
                    tree: { id: TREE, name: 'Kvítkopěvovi' }, head: '9d2c4e6a8b10',
                    persons: PERSONS, working: [], waiting: [], queue: [], links: [],
                    accepts: { mode: 'research', sync: { auto: 'off' } },
                    device: { id: device.id, name: device.name, kind: device.kind, actions: ['device.rename', 'device.unpair'] },
                },
            };
        }
        if (req.p === 'tree.ged') {
            const ref = (req as { q?: Record<string, string> }).q?.images === 'ref';
            expect(ref, 'the tree asked with its images by hash').toBe(true);
            return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Strom-Images': 'ref' }, body: r.ged };
        }
        if (req.p === 'images' && req.m === 'POST') {
            const raw = (req as { b?: unknown }).b;
            const shas = (typeof raw === 'string' ? JSON.parse(raw) : raw as { images: string[] }).images as string[];
            // As the bridge: at most 8 MB in one answer, the rest `more`.
            const images: { sha: string; mime: string; data: string }[] = [];
            const more: string[] = [];
            let size = 0;
            for (const sha of shas) {
                const img = r.photos.get(sha);
                if (!img) continue;
                if (size + img.length > 8 * 1024 * 1024 && images.length) {
                    more.push(sha);
                    continue;
                }
                size += img.length;
                images.push({ sha, mime: 'image/png', data: img.toString('base64') });
                answered.add(sha);
            }
            return { s: 200, body: { images, missing: shas.filter(s => !r.photos.has(s)), more } };
        }
        return undefined;
    };
    return { answered };
}

/** Settings a first start would otherwise ask about (dialogs over the tree). */
const SEEDS = `try {
    const s = JSON.parse(localStorage.getItem('strom-settings') || '{}');
    s.whatsNew30Shown ??= true; s.researchNewDismissed ??= true;
    localStorage.setItem('strom-settings', JSON.stringify(s));
    if (localStorage.getItem('strom-whats-new-seen') === null) localStorage.setItem('strom-whats-new-seen', '9.9.9');
    localStorage.setItem('strom-tour-offered', '1');
    localStorage.setItem('strom-device-home-line', 'hidden');
} catch { /* no storage */ }`;

/** Sample `read` every 0.5 s until stopped: the peak (MB) of what it gave. */
function sampler(read: () => Promise<number | null>): { stop: () => Promise<number> } {
    let peak = 0;
    let busy = false;
    const timer = setInterval(() => {
        if (busy) return;
        busy = true;
        void read().then(v => { if (v !== null && v > peak) peak = v; }, () => undefined).finally(() => { busy = false; });
    }, 500);
    return { stop: async () => { clearInterval(timer); const last = await read().catch(() => null); return Math.max(peak, last ?? 0); } };
}

const pause = (ms: number): Promise<void> => new Promise(ok => setTimeout(ok, ms));

/** The browser ended (asked to, then made to after 5 s): its profile can go. */
async function ended(proc: ChildProcess): Promise<void> {
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    const exit = new Promise<void>(ok => proc.once('exit', () => ok()));
    proc.kill();
    if (await Promise.race([exit.then(() => true), pause(5_000).then(() => false)])) return;
    proc.kill('SIGKILL');
    await exit;
}

/** Every photo was sent (`answered`), within 3 minutes. */
async function untilAllAnswered(answered: Set<string>, r: Research): Promise<void> {
    await expect.poll(() => answered.size, { timeout: 180_000, intervals: [500] }).toBe(r.photos.size);
}

// ---------- Chromium (Linux): the renderer's own memory and the JS heap ----------

function smapsMb(pid: number): number | null {
    const f = `/proc/${pid}/smaps_rollup`;
    if (!existsSync(f)) return null;
    const text = readFileSync(f, 'utf8');
    const kb = (name: string): number => Number(new RegExp(`^${name}:\\s+(\\d+) kB`, 'm').exec(text)?.[1] ?? 0);
    return Math.round((kb('Private_Dirty') + kb('Swap')) / 1024);
}

/** A DevTools connection over Chromium's pipe (fd 3 in, fd 4 out; messages end with NUL). */
function devtools(proc: ChildProcess): { send: (method: string, params?: object, sessionId?: string) => Promise<any> } {
    const out = proc.stdio[3] as Writable;
    const input = proc.stdio[4] as Readable;
    let id = 0;
    const pending = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
    let buf = '';
    input.on('data', (d: Buffer) => {
        buf += d.toString('utf8');
        let at: number;
        while ((at = buf.indexOf('\0')) >= 0) {
            const m = JSON.parse(buf.slice(0, at)) as { id?: number; result?: unknown; error?: { message: string } };
            buf = buf.slice(at + 1);
            const p = m.id ? pending.get(m.id) : undefined;
            if (!p) continue;
            pending.delete(m.id!);
            if (m.error) p.no(new Error(m.error.message)); else p.ok(m.result);
        }
    });
    return {
        send: (method, params = {}, sessionId) => new Promise((ok, no) => {
            const i = ++id;
            pending.set(i, { ok, no });
            out.write(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
        }),
    };
}

async function chromiumRun(r: Research): Promise<{ renderer: number; heap: number; panPeak: number; panGrowth: number; overview: number }> {
    const gw = await startDeviceGateway();
    const { answered } = serve(gw, r);
    const dir = mkdtempSync(join(tmpdir(), 'strom-memory-'));
    const proc = spawn(chromium.executablePath(), [
        '--headless', '--no-sandbox', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--password-store=basic', '--lang=en-US',
        '--remote-debugging-pipe', `--user-data-dir=${dir}`, 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    try {
        const { send } = devtools(proc);
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
        const page = (method: string, params: object = {}): Promise<any> => send(method, params, sessionId);
        const value = async (expression: string): Promise<unknown> => (await page('Runtime.evaluate', { expression, returnByValue: true }))?.result?.value;
        const until = async (expression: string, what: string): Promise<void> => {
            await expect.poll(() => value(expression), { message: what, timeout: 60_000, intervals: [300] }).toBeTruthy();
        };
        await page('Page.enable');
        await page('Page.addScriptToEvaluateOnNewDocument', { source: SEEDS });
        await page('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
        await page('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        await page('Emulation.setLocaleOverride', { locale: 'en-US' });
        const rendererMb = async (): Promise<number | null> => {
            const info = await send('SystemInfo.getProcessInfo') as { processInfo: { type: string; id: number }[] };
            const sizes = info.processInfo.filter(p => p.type === 'renderer').map(p => smapsMb(p.id)).filter((v): v is number => v !== null);
            return sizes.length ? Math.max(...sizes) : null;
        };
        const renderer = sampler(rendererMb);
        const heap = sampler(async () => Math.round((await page('Runtime.getHeapUsage')).usedSize / 1048576));
        await page('Page.navigate', { url: gw.pairCode().url });
        // A phone opens on the research's overview: the tree under Family.
        await until(`!document.querySelector('#device-boot') && !!(document.querySelector('.person-card') || [...document.querySelectorAll('.bottom-nav *, nav *')].some(e => e.textContent.trim() === 'Family'))`, 'the device opened the tree');
        await value(`(() => { if (document.querySelector('.person-card')) return; const f = [...document.querySelectorAll('.bottom-nav *, nav *')].filter(e => e.textContent.trim() === 'Family').pop(); if (f) f.click(); })()`);
        await until(`!!document.querySelector('.person-card')`, 'the tree is drawn');
        await untilAllAnswered(answered, r);
        // Stored: the image chip says all came (its ✓), then a pause for the last store.
        await until(`/✓\\s*\\S+\\s*(\\d+) \\/ \\1/.test(document.querySelector('#img-load-chip')?.textContent ?? '')`, 'every photo stored');
        await pause(5_000);
        const arrival = { renderer: await renderer.stop(), heap: await heap.stop() };
        // Moved and zoomed on the tree (Family) for 30 s: every half second the view goes to another card, at another scale
        // (through ZoomPan, as a pan or a pinch ends; a wheel on the phone's touch emulation reaches no tree).
        await value(`(() => { const f = [...document.querySelectorAll('.bottom-nav *, nav *')].filter(e => e.textContent.trim() === 'Family').pop(); if (f) f.click(); })()`);
        await until(`[...document.querySelectorAll('.person-card')].some(c => c.getBoundingClientRect().width > 0)`, 'the tree is shown');
        await pause(5_000);
        const atStart = await rendererMb();
        const moving = sampler(rendererMb);
        const views = new Set<string>();
        for (let k = 0; k < 60; k++) {
            views.add(String(await value(`(() => { const z = window.Strom.ZoomPan; const cs = document.querySelectorAll('.person-card'); if (!cs.length) return ''; const c = cs[(${k} * 37) % cs.length]; const r = c.getBoundingClientRect(); const t = z.getTransform(); z.restoreView([0.5, 1, 1.6, 0.75, 1.2][${k} % 5], (r.left + r.width / 2 - t.tx) / t.scale, (r.top + r.height / 2 - t.ty) / t.scale); return JSON.stringify(z.getTransform()); })()`)));
            await pause(500);
        }
        const panPeak = await moving.stop();
        const atEnd = await rendererMb();
        expect(views.size, 'the view moved from card to card').toBeGreaterThan(30);
        // Back to the research's overview.
        await value(`(() => { const r = [...document.querySelectorAll('.bottom-nav *, nav *')].filter(e => e.textContent.trim() === 'Research').pop(); if (r) r.click(); })()`);
        await pause(10_000);
        return { ...arrival, panPeak, panGrowth: (atEnd ?? 0) - (atStart ?? 0), overview: (await rendererMb()) ?? 0 };
    } finally {
        await ended(proc);
        await gw.close();
        rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
}

test.describe('memory budget: a phone opens a research of 1200 people with ~100 MB of photos', () => {
    test.describe.configure({ mode: 'serial' });

    test('Chromium: the renderer and the JS heap stay within the budget, also while the tree is moved and zoomed (two runs, the smaller counts)', async () => {
        test.skip(process.platform !== 'linux', 'the renderer\'s own memory is read from /proc (CI, Linux)');
        test.setTimeout(600_000);
        const r = theResearch();
        expect(r.bytes).toBeGreaterThan(90 * 1024 * 1024);
        const runs: Awaited<ReturnType<typeof chromiumRun>>[] = [];
        for (let i = 0; i < 2; i++) runs.push(await chromiumRun(r));
        const renderer = Math.min(...runs.map(x => x.renderer));
        const heap = Math.min(...runs.map(x => x.heap));
        const panPeak = Math.min(...runs.map(x => x.panPeak));
        const panGrowth = Math.min(...runs.map(x => x.panGrowth));
        console.log(`memory budget (Chromium): renderer peak ${runs.map(x => x.renderer).join(' / ')} MB, heap peak ${runs.map(x => x.heap).join(' / ')} MB; `
            + `moving the tree: peak ${runs.map(x => x.panPeak).join(' / ')} MB, growth ${runs.map(x => x.panGrowth).join(' / ')} MB; overview after ${runs.map(x => x.overview).join(' / ')} MB`);
        test.info().annotations.push({ type: 'memory', description: `renderer ${renderer} MB (≤ ${CHROMIUM_RENDERER_BUDGET_MB}), heap ${heap} MB (≤ ${CHROMIUM_HEAP_BUDGET_MB})` });
        expect(renderer, 'renderer memory peak (MB)').toBeGreaterThan(0);
        expect(renderer, 'renderer memory peak (MB)').toBeLessThanOrEqual(CHROMIUM_RENDERER_BUDGET_MB);
        expect(heap, 'JS heap peak (MB)').toBeLessThanOrEqual(CHROMIUM_HEAP_BUDGET_MB);
        expect(panPeak, 'renderer peak while the tree moves (MB)').toBeLessThanOrEqual(CHROMIUM_RENDERER_BUDGET_MB);
        expect(panGrowth, 'renderer growth while the tree moves (MB)').toBeLessThanOrEqual(PAN_GROWTH_BUDGET_MB);
    });

    // ---------- WebKit (macOS): the WebContent footprint ----------

    test('WebKit: the page\'s footprint stays within a phone\'s tab (two runs, the smaller counts) @heavy', async () => {
        test.skip(process.platform !== 'darwin', 'footprint is a macOS tool');
        test.setTimeout(600_000);
        const r = theResearch();
        const runs: number[] = [];
        for (let i = 0; i < 2; i++) runs.push(await webkitRun(r));
        const mb = Math.min(...runs);
        console.log(`memory budget (WebKit): WebContent footprint peak ${runs.join(' / ')} MB`);
        test.info().annotations.push({ type: 'memory', description: `WebContent ${mb} MB (≤ ${WEBKIT_FOOTPRINT_BUDGET_MB})` });
        expect(mb, 'WebContent footprint peak (MB)').toBeGreaterThan(0);
        expect(mb, 'WebContent footprint peak (MB)').toBeLessThanOrEqual(WEBKIT_FOOTPRINT_BUDGET_MB);
    });
});

/**
 * One run of Playwright's WebKit build on its own (no inspector pipe): the
 * peak footprint of its WebContent process from the start until every photo
 * came and a while for their store (its page cannot be asked: no automation).
 */
async function webkitRun(r: Research): Promise<number> {
    const before = new Set(pids().map(p => p.pid));
    const gw = await startDeviceGateway();
    const { answered } = serve(gw, r);
    const dir = mkdtempSync(join(tmpdir(), 'strom-memory-'));
    let proc: ChildProcess | null = null;
    const content = (): number[] => pids().filter(p => !before.has(p.pid) && /WebContent|WebProcess/.test(p.cmd) && /ms-playwright\/webkit/.test(p.cmd)).map(p => p.pid);
    const peak = sampler(async () => {
        const sizes = (await Promise.all(content().map(footprintMb))).filter((v): v is number => v !== null);
        return sizes.length ? Math.max(...sizes) : null;
    });
    try {
        // The app itself, as its pw_run.sh starts it (a kill of that script would leave the browser running).
        const lib = dirname(webkit.executablePath());
        proc = spawn(join(lib, 'Playwright.app', 'Contents', 'MacOS', 'Playwright'), ['--headless', `--user-data-dir=${dir}`, gw.pairCode().url], {
            stdio: 'ignore', env: { ...process.env, DYLD_FRAMEWORK_PATH: lib, DYLD_LIBRARY_PATH: lib },
        });
        await untilAllAnswered(answered, r);
        await pause(15_000);
        return await peak.stop();
    } finally {
        await peak.stop();
        if (proc) await ended(proc);
        await gw.close();
        rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
}

function pids(): { pid: number; cmd: string }[] {
    return execSync('ps -axo pid=,command=', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n')
        .map(l => /^\s*(\d+)\s+(.*)$/.exec(l)).filter((m): m is RegExpExecArray => !!m).map(m => ({ pid: Number(m[1]), cmd: m[2] }));
}

function footprintMb(pid: number): Promise<number | null> {
    return new Promise(ok => execFile('footprint', [String(pid)], { encoding: 'utf8', timeout: 4000 }, (err, out) => {
        if (err) return ok(null);
        const m = /phys_footprint:\s*([\d.]+)\s*(KB|MB|GB)/.exec(out) ?? /Footprint:\s*([\d.]+)\s*(KB|MB|GB)/.exec(out);
        if (!m) return ok(null);
        const v = Number(m[1]);
        ok(Math.round(m[2] === 'GB' ? v * 1024 : m[2] === 'KB' ? v / 1024 : v));
    }));
}
