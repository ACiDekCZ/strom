import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchHouseSources, houseSourcesReply, sanitizeHouseSource, sanitizeHouseSources, writeHouseSource } from '../house-sources-bridge.js';
import { sanitizeHouseRegions } from '../research-link.js';

/** The sources of a region from the bridge (spec 210 §2), with invented data. */

const F = ['house', 'house.regions', 'house.sources'];
const BASE = 'http://127.0.0.1:41999/token';
const REV = '0123456789abcdef';
const CAN = { text: false, url: true, years: true, who: false, kind: false, drop: true, delete: false };
const SRC = { id: 's1', kind: 'topography', text: 'Topography of the model estate', lang: 'en', url: 'https://example.org/t/1?a=1&b=2', years: '1833–1849', who: 'research', origin: 'supplied', openedAt: '2026-01-03', can: CAN };
const LIST = {
    rev: REV, region: { key: 'cz-bohemia', name: 'Bohemia', houses: 14, towns: 6, state: 'found', base: 'list', at: '2026-01-03' },
    searched: ['topography', 'aerial'], missing: [{ kind: 'aerial', where: 'the national archive of aerial photos' }], sources: [SRC],
};

let calls: { url: string; init?: RequestInit }[] = [];
let replies: { status: number; body: unknown }[] = [];
beforeEach(() => {
    calls = []; replies = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        const r = replies.shift();
        if (!r) throw new TypeError('no reply');
        return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
    });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('sources of a region: the list', () => {
    it('is taken as it is', () => {
        expect(sanitizeHouseSources(LIST)).toEqual(LIST);
        expect(sanitizeHouseSources({ ...LIST, building: true })).toMatchObject({ building: true });
    });

    it('an address only http(s), else the words of where it is; an unknown kind is none', () => {
        for (const url of ['javascript:alert(1)', 'data:text/html,x', '/relative', 'ftp://example.org/x', 7]) {
            expect(sanitizeHouseSource({ ...SRC, url, where: 'in the reading room' }), String(url)).toMatchObject({ where: 'in the reading room' });
            expect(sanitizeHouseSource({ ...SRC, url }), String(url)).not.toHaveProperty('url');
        }
        expect(sanitizeHouseSource({ ...SRC, kind: 'songs' })).not.toHaveProperty('kind');
        expect(sanitizeHouseSource({ ...SRC, lang: 'en" onx="1' })).not.toHaveProperty('lang');
        expect(sanitizeHouseSource({ ...SRC, suppliedUrl: 'javascript:1' })).not.toHaveProperty('suppliedUrl');
    });

    it('a text of the full length is never cut, with an emoji and CJK at the end', () => {
        for (const end of ['😀', '漢', 'e\u0301']) {
            const words = 'a'.repeat(1000 - [...end].length) + end;
            expect(sanitizeHouseSource({ ...SRC, text: words })?.text).toBe(words);
            const many = '😀'.repeat(1000);
            expect(sanitizeHouseSource({ ...SRC, text: many, url: undefined, where: many })).toMatchObject({ text: many, where: many });
        }
    });

    it('a bad or repeated source is dropped, not the list; nothing allowed unless said', () => {
        const list = sanitizeHouseSources({ ...LIST, sources: [SRC, SRC, null, { id: 's2' }, { ...SRC, id: 's3', can: undefined, origin: 'person', who: 'person' }] });
        expect(list?.sources.map(s => s.id)).toEqual(['s1', 's3']);
        expect(Object.values(list!.sources[1]!.can).some(Boolean)).toBe(false);
        for (const bad of [null, [], { ...LIST, rev: '' }, { ...LIST, region: {} }, { ...LIST, sources: 'x' }]) expect(sanitizeHouseSources(bad)).toBeNull();
    });

    it('excluded and invalid with their days and reasons, a reason may be empty', () => {
        expect(sanitizeHouseSource({ ...SRC, invalid: { since: '2026-11-02', why: '' }, dropped: { at: '2026-11-03', by: 'person', why: 'too broad' } }))
            .toMatchObject({ invalid: { since: '2026-11-02', why: '' }, dropped: { at: '2026-11-03', why: 'too broad' } });
    });
});

describe('sources of a region: read', () => {
    it('asks for the region, and nothing without the feature', async () => {
        expect(await fetchHouseSources(BASE, 'cz-bohemia', ['house', 'house.regions'])).toMatchObject({ ok: false, code: 'invalid' });
        expect(calls).toEqual([]);
        replies.push({ status: 200, body: LIST });
        expect(await fetchHouseSources(BASE, 'cz-bohemia', F)).toEqual({ ok: true, list: LIST });
        const url = new URL(calls[0]!.url);
        expect([url.pathname, url.searchParams.get('region')]).toEqual(['/token/houses/sources', 'cz-bohemia']);
    });

    it('refusals: a region no longer in the tree, an archive, no answer, another region', async () => {
        replies.push({ status: 404, body: { code: 'region.unknown' } }, { status: 409, body: { code: 'house.archive' } });
        expect(await fetchHouseSources(BASE, 'cz-bohemia', F)).toMatchObject({ ok: false, code: 'region' });
        expect(await fetchHouseSources(BASE, 'cz-bohemia', F)).toMatchObject({ ok: false, code: 'archive' });
        expect(await fetchHouseSources(BASE, 'cz-bohemia', F)).toMatchObject({ ok: false, code: 'network' });
        replies.push({ status: 200, body: LIST });
        expect(await fetchHouseSources(BASE, 'cz-moravia', F)).toMatchObject({ ok: false, code: 'invalid' });
    });
});

describe('sources of a region: a change', () => {
    it('sends it as it is and takes the new list', async () => {
        replies.push({ status: 200, body: { rev: REV, row: SRC, list: LIST, head: 'a'.repeat(40), parent: 'b'.repeat(40) } });
        const r = await writeHouseSource(BASE, { region: 'cz-bohemia', op: 'drop', id: 's1', rev: REV, why: 'too broad' }, F);
        expect(r).toMatchObject({ ok: true, list: LIST, row: SRC });
        expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ region: 'cz-bohemia', op: 'drop', id: 's1', rev: REV, why: 'too broad' });
        expect(await writeHouseSource(BASE, { region: 'cz-bohemia', op: 'restore', id: 's1', rev: REV }, ['house'])).toMatchObject({ ok: false, code: 'invalid' });
        expect(calls).toHaveLength(1);
    });

    it('refusals by their codes', () => {
        const no = (status: number, body: unknown) => houseSourcesReply(status, body, [...F, 'disk.full']);
        expect(no(409, { code: 'source.changed', rev: 'x' })).toMatchObject({ code: 'changed' });
        expect(no(404, { code: 'source.gone' })).toMatchObject({ code: 'gone' });
        expect(no(404, { code: 'region.unknown' })).toMatchObject({ code: 'region' });
        expect(no(409, { code: 'source.duplicate', id: 's1', dropped: true })).toMatchObject({ code: 'duplicate', same: { id: 's1', dropped: true } });
        for (const reasonCode of ['kind.missing', 'text.empty', 'text.long', 'url.scheme', 'url.login', 'url.long', 'url.missing', 'years.long', 'source.readonly']) {
            expect(no(400, { code: 'house.body', reasonCode }), reasonCode).toMatchObject({ code: 'field', field: reasonCode });
        }
        expect(no(400, { code: 'house.body' })).toMatchObject({ code: 'invalid' });
        expect(no(409, { code: 'house.archive' })).toMatchObject({ code: 'archive' });
        expect(no(503, { code: 'research.busy' })).toMatchObject({ code: 'busy' });
        expect(no(423, { code: 'locked', reasonCode: 'tree.newer' })).toMatchObject({ code: 'newer' });
        expect(no(507, { code: 'disk.full' })).toMatchObject({ code: 'held', held: { kind: 'disk' } });
        expect(no(500, { code: 'house.failed', error: '/a/path' })).toMatchObject({ ok: false });
        expect(no(200, { list: {} })).toMatchObject({ ok: false, code: 'unknown' });
    });
});

it('the count of a region in the status: a whole number, else not said', () => {
    const count = (sources: unknown): number | undefined => sanitizeHouseRegions({
        rev: 'r1', items: [{ key: 'cz-bohemia', name: 'Bohemia', houses: 14, towns: 6, state: 'found', base: 'list', sources }],
        unknown: { houses: 0, towns: 0 }, estimate: { minutes: 20, measured: false },
    })!.items[0]!.sources;
    expect([12, 0].map(count)).toEqual([12, 0]);
    for (const sources of [undefined, -1, 1.5, '3', 5000]) expect(count(sources)).toBeUndefined();
});
