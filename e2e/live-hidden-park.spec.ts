import { test, expect, Page } from '@playwright/test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A hidden tab lets the research's bridge rest (K063 point 6): hidden for
 * 5 minutes, the app closes its event stream to the bridge and asks nothing;
 * seen again, the stream opens at once and its hello brings what changed
 * meanwhile (a new commit, an agent at work) within 2 s. Hidden shorter, the
 * stream stays. A real local server counts the open streams; the app's
 * clock is Playwright's. Invented data only.
 */

const UUID = '9c4e1b27-5a3d-4f80-b6e2-7d1a0c3f9e58';
const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const OLD = '3b7e2c9a1d40';
const NEW = 'e91f6a04c2b8';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

const indi = (id: string, name: string, sex: 'M' | 'F', year: number, links: string[]) =>
    [`0 @${id}@ INDI`, `1 NAME ${name}`, `1 SEX ${sex}`, '1 BIRT', `2 DATE ${year}`, `1 REFN ${id}`, ...links];

/** The research's tree at `head`; the newer one has a third child. */
function ged(head: string): string {
    const newer = head === NEW;
    return [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 2 DEC 2026', `1 _STROM_TREE ${UUID}`, `1 _STROM_HEAD ${head}`, '1 CHAR UTF-8', '1 NOTE Kapradinovi',
        ...indi('P0001', 'Radoslav /Kapradina/', 'M', 1838, ['1 FAMS @F0001@']),
        ...indi('P0002', 'Libuše /Šťovíková/', 'F', 1842, ['1 FAMS @F0001@']),
        ...indi('P0012', 'Ctibor /Kapradina/', 'M', 1863, ['1 FAMC @F0001@']),
        ...(newer ? indi('P0013', 'Zbyslava /Kapradinová/', 'F', 1866, ['1 FAMC @F0001@']) : []),
        '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0012@',
        ...(newer ? ['1 CHIL @P0013@'] : []),
        '0 TRLR',
    ].join('\n');
}

interface Bridge {
    url: string;
    head: string;
    /** A task an agent works on now (null: nobody works). */
    task: string | null;
    /** Event streams open now. */
    open: number;
    /** Every ask of /events and /status so far. */
    asks: number;
    close(): Promise<void>;
}

/** A bridge on this computer: its status, tree and a stream that stays open (one hello). */
async function startBridge(): Promise<Bridge> {
    const streams = new Set<http.ServerResponse>();
    const b = { head: OLD, task: null as string | null, open: 0, asks: 0 } as Bridge;
    const status = () => ({
        tree: { id: UUID, name: 'Kapradinovi' }, head: b.head, persons: b.head === NEW ? 4 : 3,
        working: b.task ? [{ who: 'agent-matriky', since: new Date(Date.now() - 30_000).toISOString(), task: b.task, family: 'F0001' }] : [],
        waiting: [], queue: [], features: ['ged.stale'],
    });
    const server = http.createServer((req, res) => {
        const path = new URL(req.url ?? '/', 'http://x').pathname;
        if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
        if (!path.startsWith(`/${TOKEN}/`)) { res.writeHead(404, cors); res.end(); return; }
        if (path.endsWith('/status')) {
            b.asks++;
            res.writeHead(200, { ...cors, 'content-type': 'application/json' });
            res.end(JSON.stringify(status()));
            return;
        }
        if (path.endsWith('/tree.ged')) {
            res.writeHead(200, { ...cors, 'content-type': 'text/plain; charset=utf-8', 'x-strom-head': b.head });
            res.end(ged(b.head));
            return;
        }
        if (path.endsWith('/events')) {
            b.asks++;
            res.writeHead(200, { ...cors, 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
            res.write(`event: hello\ndata: ${JSON.stringify(status())}\n\n`);
            streams.add(res);
            b.open = streams.size;
            req.on('close', () => { streams.delete(res); b.open = streams.size; });
            return;
        }
        res.writeHead(404, cors);
        res.end();
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const port = (server.address() as AddressInfo).port;
    b.url = `http://127.0.0.1:${port}/${TOKEN}`;
    b.close = () => new Promise<void>((done) => {
        for (const res of streams) res.destroy();
        server.close(() => done());
    });
    return b;
}

/** The tab hidden or seen again, as the browser says it. */
async function setHidden(page: Page, hidden: boolean): Promise<void> {
    await page.evaluate((h) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
        document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
}

const card = (page: Page, name: string) => page.locator('#tree-canvas .person-card', { hasText: name });

let bridge: Bridge;

test.beforeEach(async ({ page }) => {
    bridge = await startBridge();
    await page.clock.install({ time: new Date('2026-12-02T10:30:00Z') });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem('strom-live-motion', '0'));
    await page.goto(`/strom.html?live=${encodeURIComponent(bridge.url)}`);
    await expect(page.locator('#live-panel')).toBeVisible();
    await expect(card(page, 'Ctibor')).toBeVisible();
    await expect.poll(() => bridge.open).toBe(1);
});

test.afterEach(async () => {
    await bridge.close();
});

test.describe('a hidden tab lets the bridge rest (K063)', () => {
    test('hidden 5 minutes: no stream, nothing asked; seen again: a new commit and an agent at work within 2 s', async ({ page }) => {
        await setHidden(page, true);
        await page.clock.fastForward('05:01');
        await expect.poll(() => bridge.open).toBe(0);
        // Still hidden a long while: nothing opens again, nothing is asked.
        const asked = bridge.asks;
        await page.clock.fastForward('20:00');
        await page.waitForTimeout(500);
        expect(bridge.open).toBe(0);
        expect(bridge.asks).toBe(asked);
        // Following goes on (the panel stays, nothing said about a lost bridge).
        await expect(page.locator('#live-panel')).toBeVisible();

        // Meanwhile the research moved on: a new commit, an agent at work.
        bridge.head = NEW;
        bridge.task = 'T0207 Křestní matrika';
        await setHidden(page, false);
        await expect(card(page, 'Zbyslava')).toBeVisible({ timeout: 2000 });
        await expect(page.locator('#live-panel')).toContainText('T0207', { timeout: 2000 });
        expect(bridge.open).toBe(1);
    });

    test('hidden under 5 minutes: the stream stays, and seen again the count starts anew', async ({ page }) => {
        await setHidden(page, true);
        await page.clock.fastForward('04:50');
        await page.waitForTimeout(300);
        expect(bridge.open).toBe(1);
        await setHidden(page, false);
        // Hidden again later: the 5 minutes count from then, not from the first hiding.
        await page.clock.fastForward('01:00');
        await setHidden(page, true);
        await page.clock.fastForward('04:30');
        await page.waitForTimeout(300);
        expect(bridge.open).toBe(1);
        await page.clock.fastForward('00:40');
        await expect.poll(() => bridge.open).toBe(0);
    });
});
