/** The archives' writes typed (spec 206 §2, §3) and what is by hand only (K2.5). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/research-archives.json';
import { sanitizeArchivesList } from '../research-archives.js';
import { browserWithoutByHand, byHandHosts, byHandMatters, waitingWithoutByHand } from '../research-archives-by-hand.js';
import { archiveRouteReply, archivesCommonReply, postArchiveRoute, postArchivesCommon } from '../research-archives-write.js';
import { sanitizeWaitingRetry, type LiveWaiting } from '../research-link.js';
import { waitingGroupRetry, waitingRetryLimitText, waitingRetryReason } from '../research-waiting.js';
import { getStringsForLang, type Language } from '../strings.js';

const BASE = 'http://127.0.0.1:47321/0123456789abcdef';
const item = fixture.list.items.find(i => i.key === 'lhotka')!;

afterEach(() => { vi.unstubAllGlobals(); });

describe('the writes', () => {
    it('exactly the keys the bridge takes', async () => {
        const sent: { url: string; method?: string; body: unknown }[] = [];
        vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
            sent.push({ url: String(url).split('?')[0], method: init.method, body: JSON.parse(String(init.body)) });
            return new Response(JSON.stringify({ item, common: 'ask', affected: 2, requeued: 1, rev: 'r' }), { status: 200, headers: { 'content-type': 'application/json' } });
        });
        expect(await postArchiveRoute(BASE, 'lhotka', 'default')).toMatchObject({ ok: true, requeued: 1, item: { key: 'lhotka' } });
        expect(await postArchivesCommon(BASE, 'ask')).toEqual({ ok: true, common: 'ask', affected: 2, requeued: 1 });
        expect(sent).toEqual([
            { url: `${BASE}/archives/route`, method: 'POST', body: { key: 'lhotka', route: 'default' } },
            { url: `${BASE}/archives/common`, method: 'POST', body: { value: 'ask' } },
        ]);
    });

    it('no answer: network, sent once', async () => {
        const fetch = vi.fn(async () => { throw new TypeError('gone'); });
        vi.stubGlobal('fetch', fetch);
        expect(await postArchiveRoute(BASE, 'lhotka', 'manual')).toEqual({ ok: false, code: 'network', reason: '' });
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('each refusal', () => {
        const code = (status: number, c?: string): string => {
            const r = archiveRouteReply(status, c ? { code: c } : null);
            return r.ok ? 'ok' : r.code;
        };
        expect(code(403, 'archives.raise')).toBe('raise');
        expect(code(404, 'archives.unknown')).toBe('unknown-archive');
        expect(code(404)).toBe('unsupported');
        expect(code(409, 'archives.archive')).toBe('archive');
        expect(code(423, 'locked')).toBe('locked');
        expect(code(503, 'research.busy')).toBe('busy');
        expect(code(507, 'disk.full')).toBe('full');
        expect(code(400, 'archives.body')).toBe('invalid');
        expect(code(500, 'archives.failed')).toBe('unknown');
        // Too many requests is no pause and no confirmation.
        expect(code(429)).toBe('unknown');
        const r = archiveRouteReply(409, { code: 'archives.not-allowed', item });
        expect(r).toMatchObject({ ok: false, code: 'not-allowed', item: { key: 'lhotka' } });
        expect(archivesCommonReply(409, { code: 'archives.settings', text: 'archives.json cannot be read' })).toEqual({ ok: false, code: 'settings', reason: 'archives.json cannot be read' });
    });

    it('a broken 200: nothing is made up', () => {
        expect(archiveRouteReply(200, { item: 5, requeued: 'x' })).toEqual({ ok: true, item: null, requeued: 0 });
        expect(archivesCommonReply(200, { common: 'turbo' })).toEqual({ ok: true, common: null, affected: null, requeued: 0 });
    });
});

describe('by hand only', () => {
    const list = (over: Record<string, unknown>) => sanitizeArchivesList({ ...fixture.list, items: [{ ...item, hosts: ['www.lhotka.example'], ...over }] });
    const hosts = (over: Record<string, unknown>): string[] => [...byHandHosts(list(over))];

    it('only what the archive itself leaves: not a decision, not one that allows the browser', () => {
        expect(hosts({ archiveAllows: ['manual'], allowed: ['manual'], route: 'manual' })).toEqual(['lhotka.example']);
        expect(hosts({ route: 'none', archiveAllows: [], allowed: [] })).toEqual(['lhotka.example']);
        expect(hosts({ route: 'manual', by: 'person' })).toEqual([]);
        expect(hosts({ route: 'manual', by: 'strom', archiveAllows: ['browser', 'manual'], reason: { kind: 'unknown' } })).toEqual([]);
        expect(hosts({ refused: { at: '2026-12-24T09:00:00Z', answer: '403' } })).toEqual(['lhotka.example']);
        expect([...byHandHosts(null)]).toEqual([]);
    });

    it('the browser and the tasks without it; a refusal stays said', () => {
        const by = new Set(['lhotka.example']);
        const info = { state: 'ready' as const, archives: [{ host: 'www.lhotka.example', title: 'L', permitted: true }, { host: 'other.example', title: 'O', permitted: true }] };
        expect(browserWithoutByHand(info, by)!.archives.map(a => a.host)).toEqual(['other.example']);
        expect(browserWithoutByHand(info, new Set())).toBe(info);
        const w = (id: string, over: Partial<LiveWaiting>): LiveWaiting => ({ id, what: id, ...over } as LiveWaiting);
        const items = [
            w('T1', { retry: { why: 'held', host: 'lhotka.example', can: true } }), w('T2', { url: 'https://www.lhotka.example/x', retry: { why: 'ready', can: true } }),
            w('T3', { retry: { why: 'archive-refused', host: 'lhotka.example', can: false } }), w('T4', { url: 'https://other.example', retry: { why: 'ready', can: true } }),
        ];
        expect(waitingWithoutByHand(items, by).map(i => i.retry?.why)).toEqual([undefined, undefined, 'archive-refused', 'ready']);
        expect(items[0].retry).toBeDefined();
        expect(byHandMatters({ waiting: [items[2]] })).toBe(false);
        expect(byHandMatters({ waiting: [items[0]] })).toBe(true);
    });

    it('archive-refused: its sentence in each language, never a retry, a limit or "later"', () => {
        const retry = sanitizeWaitingRetry({ why: 'archive-refused', can: true, host: 'lhotka.example', until: '2026-12-28T10:00:00Z' })!;
        expect(retry).toEqual({ why: 'archive-refused', host: 'lhotka.example', can: false });
        for (const lang of ['en', 'cs', 'de', 'pl'] as Language[]) {
            const w = { id: 'T1', what: 'x', retry } as LiveWaiting;
            expect(waitingRetryReason(w, lang)?.text).toBe(getStringsForLang(lang).live.waitingRetry.archiveRefused);
            expect(waitingRetryLimitText(retry, lang)).toBeNull();
        }
        const g = waitingGroupRetry([{ id: 'T1', what: 'x', retry } as LiveWaiting, { id: 'T2', what: 'y', retry } as LiveWaiting]);
        expect(JSON.stringify(g ?? null)).not.toContain('T1');
    });
});
