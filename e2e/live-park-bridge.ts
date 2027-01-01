import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';

/**
 * A research's bridge on this computer for the tests of K063 (a hidden app
 * lets the bridge rest): a real local server whose event stream stays open
 * (one hello), counting the open streams and every ask. Invented data only.
 */

export const UUID = '9c4e1b27-5a3d-4f80-b6e2-7d1a0c3f9e58';
export const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
export const OLD = '3b7e2c9a1d40';
export const NEW = 'e91f6a04c2b8';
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

export interface Bridge {
    url: string;
    head: string;
    /** A task an agent works on now (null: nobody works). */
    task: string | null;
    /** `/status.queue`: the tasks up next. */
    queue: Record<string, unknown>[];
    /** Event streams open now. */
    open: number;
    /** Every ask of /events and /status so far. */
    asks: number;
    /** Every ask of /status, and of the tree's file, so far. */
    statusAsks: number;
    gedAsks: number;
    close(): Promise<void>;
}

/** A bridge on this computer: its status, tree and a stream that stays open (one hello). */
export async function startBridge(): Promise<Bridge> {
    const streams = new Set<http.ServerResponse>();
    const b = { head: OLD, task: null as string | null, queue: [{ id: 'T0101', text: 'Matriky Smrkov', state: 'next' }], open: 0, asks: 0, statusAsks: 0, gedAsks: 0 } as Bridge;
    const status = () => ({
        tree: { id: UUID, name: 'Kapradinovi' }, head: b.head, persons: b.head === NEW ? 4 : 3,
        working: b.task ? [{ who: 'agent-matriky', since: new Date(Date.now() - 30_000).toISOString(), task: b.task, family: 'F0001' }] : [],
        waiting: [], queue: b.queue, features: ['ged.stale'],
    });
    const server = http.createServer((req, res) => {
        const path = new URL(req.url ?? '/', 'http://x').pathname;
        if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
        if (!path.startsWith(`/${TOKEN}/`)) { res.writeHead(404, cors); res.end(); return; }
        if (path.endsWith('/status')) {
            b.asks++;
            b.statusAsks++;
            res.writeHead(200, { ...cors, 'content-type': 'application/json' });
            res.end(JSON.stringify(status()));
            return;
        }
        if (path.endsWith('/tree.ged')) {
            b.gedAsks++;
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
export async function setHidden(page: Page, hidden: boolean): Promise<void> {
    await page.evaluate((h) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
        document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
}

