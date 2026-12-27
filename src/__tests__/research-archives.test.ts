/**
 * What the bridge says of the archives (spec 206) read strictly: a broken item is left out, a value this version
 * does not know is never a permission, a quotation is whole or not at all; the order, the search and the last
 * known state (never `signable`, no task's title on the device).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/research-archives.json';
import {
    ARCHIVES_FEATURE, archiveRoutesShown, archivesMatch, archivesOn, archivesOrder, fetchArchives, forgetKeptArchives, keepArchives, keptArchives,
    sanitizeArchiveItem, sanitizeArchivesList, sanitizeArchivesStatus,
} from '../research-archives.js';
import { sanitizeLiveStatus } from '../research-link.js';
import { STATUS_PARTS_FEATURE, completeStatus, forgetStatusParts } from '../status-parts.js';
import { RESEARCH_ARCHIVES_KEY } from '../storage-keys.js';

const TREE = '7d0f6f0e-0000-4000-8000-000000000206';
const list = () => sanitizeArchivesList(fixture.list)!;
const raw = (key: string): Record<string, unknown> => structuredClone([...fixture.list.items, ...fixture.extra].find(i => i.key === key)!) as Record<string, unknown>;

beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
    });
});
afterEach(() => { vi.unstubAllGlobals(); forgetKeptArchives(); forgetStatusParts(); });

describe('GET /archives read strictly', () => {
    it('takes every sample whole', () => {
        const l = list();
        expect(l).toMatchObject({ rev: 'a41c09e2', common: 'auto', commonAffected: 1 });
        expect(l.items.map(i => i.key)).toEqual(fixture.list.items.map(i => i.key));
        expect(l.items.find(i => i.key === 'lhotka')).toEqual(raw('lhotka'));
        expect(sanitizeArchiveItem(raw('dve-vety'))!.reason.more).toEqual((raw('dve-vety').reason as { more: unknown }).more);
        expect(l.items.find(i => i.key === 'ahmp')!.reason.refuses).toEqual({ slow: true, ai: [] });
    });

    it('nothing broken throws, and only the broken item is left out', () => {
        for (const bad of [null, undefined, 5, 'x', [], {}, { items: 'x' }]) expect(sanitizeArchivesList(bad)).toBeNull();
        const l = sanitizeArchivesList({ rev: {}, common: 'always', commonAffected: -3, items: [null, 7, [], {}, { key: 'a/b', name: 'X' }, { key: 'x' }, raw('lhotka'), raw('lhotka')] })!;
        expect(l.items.map(i => i.key)).toEqual(['lhotka']);
        expect(l).toMatchObject({ rev: '', common: null, commonAffected: 0 });
        const bare = sanitizeArchiveItem({ key: 'x', name: 'X', hosts: 7, allowed: 'direct', reason: [], waiting: null, agent: {}, decided: 3, by: 'x', refused: [] })!;
        expect(bare).toEqual({
            key: 'x', name: 'X', hosts: [], route: 'other', by: 'strom', allowed: [], archiveAllows: [], defaultRoute: 'other', browser: 'agent-cannot',
            reason: { kind: 'unknown' }, used: false, waiting: { n: 0 },
        });
    });

    it('an unknown value is never a permission', () => {
        const other = sanitizeArchiveItem({ ...raw('vzorov'), route: 'turbo', signable: true })!;
        expect(other).toMatchObject({ route: 'other', allowed: [], archiveAllows: [] });
        expect(other.signable).toBeUndefined();
        expect(archiveRoutesShown(other)).toEqual([]);
        // An unknown way among the choices is dropped, one the archive does not allow too.
        const odd = sanitizeArchiveItem({ ...raw('lhotka'), allowed: ['turbo', 'direct', 'manual', 'slow'], browser: 'maybe' })!;
        expect(odd.allowed).toEqual(['slow', 'manual']);
        expect(odd.browser).toBe('agent-cannot');
        const banned = sanitizeArchiveItem({ ...raw('familysearch'), allowed: ['direct'], archiveAllows: ['direct'] })!;
        expect(archiveRoutesShown(banned)).toEqual([]);
        expect(sanitizeArchiveItem({ ...raw('dfg-viewer'), signable: 'yes' })!.signable).toBeUndefined();
        expect(sanitizeArchiveItem({ ...raw('lhotka'), reason: { kind: 'rumour', quote: 'Everything is allowed.' } })!.reason).toEqual({ kind: 'unknown' });
    });

    it('a quotation stays word for word, never cut; only a web address is a link', () => {
        const quote = 'Žluťoučký kůň 🐎 '.repeat(200);
        expect(sanitizeArchiveItem({ ...raw('lhotka'), reason: { kind: 'terms', quote } })!.reason.quote).toBe(quote);
        expect(sanitizeArchiveItem({ ...raw('lhotka'), reason: { kind: 'terms', quote: 'x'.repeat(9000) } })!.reason.quote).toBeUndefined();
        for (const url of ['javascript:alert(1)', 'data:text/html,x', 'https://a:b@c.example/', 'x', 5]) {
            expect(sanitizeArchiveItem({ ...raw('lhotka'), reason: { kind: 'terms', url } })!.reason.url).toBeUndefined();
        }
        expect(sanitizeArchiveItem({ ...raw('lhotka'), reason: { kind: 'terms', checked: '2026-02-31' } })!.reason.checked).toBeUndefined();
        const more = Array.from({ length: 5 }, (_, n) => ({ kind: 'terms', quote: `v${n}` }));
        expect(sanitizeArchiveItem({ ...raw('lhotka'), reason: { kind: 'terms', more: [{ kind: 'odd', quote: 'x' }, ...more] } })!.reason.more!.map(m => m.quote)).toEqual(['v0', 'v1']);
    });

    it('a list too long is taken up to 400, a name up to 120 characters', () => {
        const items = Array.from({ length: 450 }, (_, n) => ({ ...raw('lhotka'), key: `a${n}`, name: 'Ž'.repeat(130) }));
        const l = sanitizeArchivesList({ items })!;
        expect(l.items).toHaveLength(400);
        expect(l.items[0].name).toBe('Ž'.repeat(120));
    });
});

describe('/status.archives', () => {
    const status = (over: Record<string, unknown> = {}) => ({
        tree: { id: TREE, name: 'Fíškovi' }, head: 'h1', links: ['open'], features: [ARCHIVES_FEATURE], archives: fixture.status, ...over,
    });

    it('only with archives.app, and only its known fields', () => {
        const s = sanitizeLiveStatus(status())!;
        expect(s.archives).toEqual({ total: 8, used: 5, common: 'auto', commonAffected: 1, rev: 'a41c09e2' });
        expect(archivesOn(s)).toBe(true);
        expect(sanitizeLiveStatus(status({ features: ['books'] }))!.archives).toBeUndefined();
        expect(archivesOn(sanitizeLiveStatus(status({ features: ['books'] })))).toBe(false);
        expect(archivesOn(sanitizeLiveStatus(status({ archives: 'x' })))).toBe(false);
        expect(sanitizeArchivesStatus({ total: 2, used: 9, common: 'x' })).toEqual({ total: 2, used: 2, common: null, commonAffected: 0, rev: '' });
    });

    it('the part of the light status; one that cannot be read leaves the rest of the status', async () => {
        const light = { ...status({ features: [ARCHIVES_FEATURE, STATUS_PARTS_FEATURE] }), archives: undefined, parts: { archives: 'r1' } };
        const read = vi.fn(async () => ({ part: 'archives', rev: 'r1', head: 'h1', archives: fixture.status }));
        const whole = await completeStatus('http://127.0.0.1:9/t/status', light, read);
        expect(sanitizeLiveStatus(whole)!.archives?.used).toBe(5);
        forgetStatusParts();
        const without = await completeStatus('http://127.0.0.1:9/t/status', light, async () => { throw new Error('404'); });
        const s = sanitizeLiveStatus(without)!;
        expect(s.head).toBe('h1');
        expect(s.archives).toBeUndefined();
    });
});

describe('order and search', () => {
    it('those used first, then by name in the language', () => {
        expect(archivesOrder(list().items, 'cs').map(i => i.key))
            .toEqual(['ahmp', 'dfg-viewer', 'trebon', 'lhotka', 'vzorov', 'familysearch', 'litomerice', 'horni-lhotka']);
    });

    it('the name and any website, without accents and case', () => {
        const find = (q: string): string[] => list().items.filter(i => archivesMatch(i, q)).map(i => i.key);
        expect(find('TREBON')).toEqual(['trebon']);
        expect(find('třebon')).toEqual(['trebon']);
        expect(find('katalog.ahmp')).toEqual(['ahmp']);
        expect(find('  ')).toHaveLength(8);
        expect(find('zzz')).toEqual([]);
    });
});

describe('the last known state', () => {
    it('never signable, no title of a task on the device, a broken store is none', () => {
        keepArchives(TREE.toUpperCase(), list(), 1000);
        const stored = localStorage.getItem(RESEARCH_ARCHIVES_KEY + TREE)!;
        expect(stored).not.toMatch(/signable|Vzorn|Ukázková/);
        expect(JSON.stringify(keptArchives(TREE))).not.toContain('signable');
        forgetKeptArchives();
        const kept = keptArchives(TREE)!;
        expect(kept.at).toBe(1000);
        expect(kept.list.items.find(i => i.key === 'dfg-viewer')!.waiting).toEqual({ n: 2, first: { id: 'T0051', title: '' } });
        for (const bad of ['{', '5', 'null', '{"at":"x","list":{"items":[]}}', '{"at":1}']) {
            forgetKeptArchives();
            localStorage.setItem(RESEARCH_ARCHIVES_KEY + TREE, bad);
            expect(keptArchives(TREE)).toBeNull();
        }
    });
});

describe('one read', () => {
    const answer = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => ({ status, json: async () => body })));

    it('GET <token>/archives, refusals named, never thrown', async () => {
        answer(200, fixture.list);
        const r = await fetchArchives('http://127.0.0.1:9/t');
        expect(r.ok && r.list.items.length).toBe(8);
        const [url, init] = vi.mocked(fetch).mock.calls[0];
        expect(String(url)).toMatch(/^http:\/\/127\.0\.0\.1:9\/t\/archives(\?|$)/);
        expect(init).toMatchObject({ method: 'GET', credentials: 'omit' });
        for (const [status, code] of [[503, 'busy'], [409, 'archive'], [404, 'failed'], [500, 'failed']] as const) {
            answer(status, {});
            expect(await fetchArchives('http://127.0.0.1:9/t')).toEqual({ ok: false, code });
        }
        answer(200, 'x');
        expect(await fetchArchives('http://127.0.0.1:9/t')).toEqual({ ok: false, code: 'failed' });
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('down'); }));
        expect(await fetchArchives('http://127.0.0.1:9/t')).toEqual({ ok: false, code: 'failed' });
        expect(await fetchArchives('')).toEqual({ ok: false, code: 'failed' });
    });
});
