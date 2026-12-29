/**
 * The bridge client of house histories (spec 030): `/status.houses`, the list
 * read again only on a new `rev`, one house's result kept by its key (and
 * moved when the key changes under the same id), material and a person's
 * word, and the errors of the writes. Fixtures in the shape of the research's
 * sample (docs of 030), with a fictional village Bělokamen.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    batchDoneHouse, clearHouseCaches, confirmHouse, fetchHouse, fetchHouses, houseCache, houseFeature, houseMaterialBody, houseStatus,
    houseLocateNotFound, houseLocationOk, housePointState, houseQueuePos, houseRequestBody, houseRequestWith, houseWriteReply, moveHouseToTop, requestHouse, sanitizeHouseResearch, sanitizeHouseRow, sendHouseMaterial, setHousesAuto,
    HOUSE_FIND_MAX, housePictureSearch, lookImage, requestHouseManual, requestHousePictureFind, setPrivatePictures,
    HOUSE_MANY_MAX, houseManyFeature, houseManyReply, requestHousesMany,
    houseFamily, houseFamilyCount, houseFamilyFindReply, houseResultDone, houseWindow, linkHouseResident, linkHouseSame, unlinkHouseRow, requestHouseExtend, previewHouseReread, requestHouseReread, settleHouseContradiction, requestHouseFamilyCheck,
    houseRegionsReply, requestHouseRegions, requestHouseFamilyFind, sanitizeHouseFamily, sanitizeHouseWindow,
} from '../house-bridge.js';
import { houseChatLink, houseSearchLink, researchLinkActionOf, researchUrlMark, sanitizeHouseEstimate, sanitizeLiveHouses, sanitizeLiveStatus } from '../research-link.js';

const BASE = 'http://127.0.0.1:4711/t0k3n';
const REV = 'f247ecdcdd1b5980';

const MILL_ROW = {
    id: 'A0001', key: 'belokamen|16', place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16', name: 'U Prouzalů',
    persons: 2, years: { from: 1821, to: 1852 }, state: 'done', at: '2026-11-26', task: 'T0002', work: 'house',
    summary: { events: 5, holders: 2, residents: 2, unknown: 2, materials: 1, passed: 3 },
};
const QUEUED_ROW = {
    id: 'A0003', key: 'hvozdnice|5', place: { key: 'hvozdnice', id: 'L0002', name: 'Hvozdnice' }, house: '5',
    persons: 1, years: { from: 1880, to: 1880 }, state: 'queued', task: 'T0004', work: 'house',
    summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 },
};
const LIST = { rev: REV, houses: [MILL_ROW, QUEUED_ROW, { id: 'bad id!', key: 'x' }] };

const MILL = {
    ...MILL_ROW, nameBy: 'research', persons: ['P0001', 'P0002'],
    numbers: [
        { id: 'n1', number: '9', from: '1770', to: '1838', certainty: 'probable', proposed: true,
          text: 'Stejná rodina pod čp. 9 (1779) a čp. 16 (1841)', sources: ['S0040'] },
        { id: 'n2', number: '16', from: '1838', certainty: 'high', sources: [{ source: 'S0041', page: 'fol. 3' }] },
    ],
    location: { certainty: 'medium', how: 'old-map', lat: 49.6118, lon: 15.2251, origin: 'research',
        sources: [{ url: 'https://example.org/stabilni-katastr/belokamen' }], confirmed: null },
    timeline: [
        { id: 'e1', kind: 'built', at: '2026-11-26', certainty: 'high', date: '1781', origin: 'research',
          sources: [{ page: 'fol. 3', source: 'S0001' }], text: 'Vystavěno stavení na návsi' },
        { id: 'e2', kind: 'fire', at: '2026-11-26', certainty: 'medium', date: '1868-05', origin: 'research',
          sources: [{ url: 'https://kronika.example.org/belokamen#1868' }], text: 'Požár obce' },
        { id: 'e9', kind: 'transfer', date: '1951', origin: 'import', material: 'M3', text: 'Převod na družstvo', sources: [] },
        { id: 'e10', kind: 'meteor', text: 'Neznámý druh', sources: [] },
    ],
    holders: [{ id: 'h1', name: 'Dobromil Kvitelka', person: 'P0002', from: '1858', to: '1890', how: 'marriage', certainty: 'high', sources: ['S0043'], origin: 'research', at: '2026-11-26' }],
    residents: [{ id: 'r1', name: 'Radegunda Prouzalová', from: '1862', to: '1865', role: 'servant', sources: [{ page: 'fol. 12', source: 'S0002' }], origin: 'research' }],
    maps: [
        { id: 'm1', kind: 'cadastre', manual: true, sheet: 'list 2', url: 'https://example.org/stabilni-katastr/belokamen', origin: 'research' },
        { id: 'm2', kind: 'ortho', layer: 'cz-ortho', origin: 'research' },
        { id: 'm3', kind: 'evil', url: 'javascript:alert(1)' },
    ],
    passed: [
        { id: 'p1', at: '2026-11-26', found: true, origin: 'research', source: 'S0001', what: 'Pozemková kniha 1780–1880' },
        { id: 'p3', at: '2026-11-26', origin: 'import', url: 'https://kronika.example.org/belokamen', what: 'Kronika obce' },
    ],
    manual: [{ id: 'o1', what: 'Indikační skica', url: 'https://archiv.example.org/skica/123', why: 'Web nedovoluje čtení agentem' }],
    unknown: [{ id: 'u1', text: 'Kdo držel dům 1856–1858?', question: null }, { id: 'u2', text: 'Je čp. 9 tentýž dům?', question: 'T0005' }],
    archiveOnly: [{ id: 'a1', archive: 'Okresní archiv Bělokamen (smyšlený)', fond: 'Okresní soud', signature: 'kn. 12', what: 'pozemková kniha' }],
    materials: [{ id: 'I0007', kind: 'memory', text: 'Babička vyprávěla o studni za stodolou.', witness: 'Dobroslava Kvitelková', at: '2026-11-26' }],
    sensitive: ['e9', 'e99'],
    recent: { people: true, events: ['e9'] },
    town: { id: 'A0002', text: 'Fara Hvozdnice, katastrální území Bělokamen.', passed: [], manual: [], archiveOnly: [], maps: [], unknown: [] },
    rev: REV,
};

type Reply = { status: number; body: unknown };
let replies: Reply[];
let calls: { url: string; init?: RequestInit }[];

beforeEach(() => {
    clearHouseCaches();
    replies = [];
    calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        const r = replies.shift();
        if (!r) throw new TypeError('network');
        return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status });
    }));
});
afterEach(() => vi.unstubAllGlobals());

describe('state', () => {
    it('reads /status.houses only with the feature', () => {
        const raw = { on: false, rev: REV, counts: { done: 1, running: 0, queued: 1, waiting: 0, held: 0 }, auto: { houses: 0 } };
        expect(sanitizeLiveHouses(raw)).toEqual({
            on: false, rev: REV, counts: { done: 1, running: 0, queued: 1, waiting: 0, held: 0 }, auto: { houses: 0, towns: 0 },
        });
        expect(sanitizeLiveHouses({ on: 'yes', rev: REV })).toBeNull();
        const status = sanitizeLiveStatus({ researchId: 'r1', features: ['house', 'house.material'], houses: raw });
        expect(houseStatus(status)?.rev).toBe(REV);
        expect(houseFeature(status?.features, 'house.material')).toBe(true);
        expect(houseFeature(status?.features, 'house.import')).toBe(false);
        const without = sanitizeLiveStatus({ researchId: 'r1', features: [], houses: raw });
        expect(houseStatus(without)).toBeNull();
    });
});

describe('reads', () => {
    it('reads the list once per rev, dropping rows it cannot show', async () => {
        replies.push({ status: 200, body: LIST });
        const first = await fetchHouses(BASE, { rev: REV });
        expect(first.ok && first.houses.map(h => h.key)).toEqual(['belokamen|16', 'hvozdnice|5']);
        expect(first.ok && first.cached).toBe(false);
        expect(calls[0]!.url.startsWith(`${BASE}/houses`)).toBe(true);
        const again = await fetchHouses(BASE, { rev: REV });
        expect(again.ok && again.cached).toBe(true);
        expect(calls).toHaveLength(1);
        replies.push({ status: 200, body: { ...LIST, rev: 'aaaa1111' } });
        const fresh = await fetchHouses(BASE, { rev: 'aaaa1111' });
        expect(fresh.ok && fresh.cached).toBe(false);
        expect(calls).toHaveLength(2);
    });

    it('reads a row\'s numbers as the research sends them: objects with their years and certainty', () => {
        const row = sanitizeHouseRow({
            ...MILL_ROW,
            numbers: [
                { number: '9', from: '1770', to: '1838', certainty: 'probable' },
                { number: '16', from: '1838', certainty: 'high' },
                { number: '' }, { from: '1900' }, 'čp. 4',
            ],
        });
        expect(row?.numbers).toEqual([
            { number: '9', from: '1770', to: '1838', certainty: 'probable' },
            { number: '16', from: '1838', certainty: 'high' },
            { number: 'čp. 4' },
        ]);
    });

    it('reads one house whole: ids, a proposal, memory material, sensitive items of its timeline only, no recent', async () => {
        replies.push({ status: 200, body: MILL });
        const res = await fetchHouse(BASE, 'belokamen|16');
        expect(calls[0]!.url.startsWith(`${BASE}/houses/belokamen%7C16`)).toBe(true);
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        const h = res.house;
        expect(h.numbers[0]).toMatchObject({ id: 'n1', number: '9', proposed: true, sources: [{ source: 'S0040' }] });
        expect(h.numbers[1]).toMatchObject({ id: 'n2', certainty: 'high', sources: [{ source: 'S0041', page: 'fol. 3' }] });
        expect(h.numbers[1]!.proposed).toBeUndefined();
        expect(h.timeline.map(e => [e.id, e.kind])).toEqual([['e1', 'built'], ['e2', 'fire'], ['e9', 'transfer'], ['e10', 'other']]);
        expect(h.timeline[2]).toMatchObject({ origin: 'import', material: 'M3' });
        expect(h.maps.map(m => m.id)).toEqual(['m1', 'm2']);
        expect(h.manual).toEqual([{ id: 'o1', what: 'Indikační skica', url: 'https://archiv.example.org/skica/123', why: 'Web nedovoluje čtení agentem' }]);
        expect(h.unknown[1]).toEqual({ id: 'u2', text: 'Je čp. 9 tentýž dům?', question: 'T0005' });
        expect(h.materials[0]).toMatchObject({ id: 'I0007', kind: 'memory', witness: 'Dobroslava Kvitelková' });
        expect(h.passed[1]!.found).toBeUndefined();
        expect(h.sensitive).toEqual(['e9']);
        expect('recent' in h).toBe(false);
        expect(h.location).toMatchObject({ lat: 49.6118, lon: 15.2251, confirmed: null });
        expect(h.town?.id).toBe('A0002');
        expect(houseCache(BASE).get('belokamen|16')).toBe(h);
        expect(houseCache(BASE).get('A0001')).toBe(h);
    });

    it('a house only of the tree\'s facts comes with state none', () => {
        const h = sanitizeHouseResearch({ ...QUEUED_ROW, state: 'none', task: undefined, persons: ['P0003'] });
        expect(h?.state).toBe('none');
        expect(h?.timeline).toEqual([]);
    });

    it('moves a result to the new key when the key changes under the same id', async () => {
        replies.push({ status: 200, body: MILL });
        await fetchHouse(BASE, 'belokamen|16');
        replies.push({ status: 200, body: { rev: 'bbbb2222', houses: [{ ...MILL_ROW, key: 'belokamen u brodku|16' }] } });
        await fetchHouses(BASE, { rev: 'bbbb2222' });
        const cache = houseCache(BASE);
        expect(cache.get('belokamen|16')).toBeUndefined();
        expect(cache.get('belokamen u brodku|16')?.id).toBe('A0001');
        expect(cache.get('A0001')?.key).toBe('belokamen u brodku|16');
    });

    it('tells the failures apart', async () => {
        replies.push({ status: 404, body: { error: 'house.unknown', code: 'house.unknown' } });
        expect(await fetchHouse(BASE, 'belokamen|99')).toEqual({ ok: false, code: 'unknown-house', status: 404 });
        replies.push({ status: 200, body: 'not json' });
        expect(await fetchHouses(BASE)).toEqual({ ok: false, code: 'invalid', status: 200 });
        expect(await fetchHouses(BASE)).toEqual({ ok: false, code: 'network', status: 0 });
    });
});

describe('writes', () => {
    it('sends a memory with its witness only with consent, and keeps the house of the reply', async () => {
        expect(houseMaterialBody({ house: 'belokamen|16', memory: { text: ' Studna za stodolou ', witness: 'Dobroslava', witnessConsent: false } }))
            .toEqual({ house: 'belokamen|16', memory: { text: 'Studna za stodolou', witnessConsent: false } });
        expect(houseMaterialBody({ house: 'belokamen|16' })).toBeNull();
        replies.push({ status: 200, body: { house: MILL, materials: [{ id: 'I0007', kind: 'memory' }], head: 'a'.repeat(40), parent: 'b'.repeat(40) } });
        const res = await sendHouseMaterial(BASE, { house: 'belokamen|16', memory: { text: 'Studna', witness: 'Dobroslava', witnessConsent: true }, name: 'U Prouzalů' }, ['house', 'house.material']);
        expect(JSON.parse(calls[0]!.init!.body as string)).toEqual({
            house: 'belokamen|16', memory: { text: 'Studna', witness: 'Dobroslava', witnessConsent: true }, name: 'U Prouzalů',
        });
        expect(calls[0]!.url.startsWith(`${BASE}/houses/material`)).toBe(true);
        expect(res.ok && res.materials).toEqual(['I0007']);
        expect(res.ok && res.house?.key).toBe('belokamen|16');
        expect(houseCache(BASE).get('A0001')?.name).toBe('U Prouzalů');
    });

    it('confirms a renumbering: the whole house comes back', async () => {
        replies.push({ status: 200, body: { house: { ...MILL, numbers: [{ ...MILL.numbers[0], proposed: undefined, confirmed: '2026-11-26' }] } } });
        const res = await confirmHouse(BASE, { house: 'belokamen|16', what: 'renumber', id: 'n1' }, ['house', 'house.confirm']);
        expect(JSON.parse(calls[0]!.init!.body as string)).toEqual({ house: 'belokamen|16', what: 'renumber', id: 'n1' });
        expect(res.ok && res.house?.numbers[0]).toMatchObject({ id: 'n1', confirmed: '2026-11-26' });
    });

    it('maps the errors like the other bridge writes', () => {
        const f = ['house', 'house.confirm'];
        expect(houseWriteReply(400, { error: 'house.body', code: 'house.body' }, f)).toMatchObject({ ok: false, code: 'invalid' });
        expect(houseWriteReply(400, { error: 'house.body', code: 'house.body', reasonCode: 'house.town' }, f)).toMatchObject({ code: 'town' });
        expect(houseWriteReply(404, { error: 'house.unknown', code: 'house.unknown' }, f)).toMatchObject({ code: 'unknown-house' });
        expect(houseWriteReply(409, { error: 'house.archive', code: 'house.archive', text: 'Archiv jen ke čtení.' }, f))
            .toMatchObject({ code: 'archive', reason: 'Archiv jen ke čtení.' });
        expect(houseWriteReply(423, { error: 'locked', code: 'locked' }, f)).toMatchObject({ code: 'locked' });
        expect(houseWriteReply(503, { error: 'research.busy', code: 'research.busy' }, f)).toMatchObject({ code: 'busy' });
        expect(houseWriteReply(500, {}, f)).toMatchObject({ code: 'unknown' });
    });

    it('says no answer as network, never throws', async () => {
        expect(await confirmHouse(BASE, { house: 'belokamen|16', what: 'location', lat: 49.6, lon: 15.2 }, ['house.confirm']))
            .toMatchObject({ ok: false, code: 'network' });
    });

    it('a batch of files to a house carries the house only with house.material', () => {
        expect(batchDoneHouse('belokamen|16', ['house', 'house.material'])).toEqual({ house: 'belokamen|16' });
        expect(batchDoneHouse('belokamen|16', ['house'])).toEqual({});
        expect(batchDoneHouse(undefined, ['house.material'])).toEqual({});
    });
});

// ==================== PART 2 (§4.5): the setting, a request, layers ====================

const TREE = '5f0c8a3e-1d2b-4c6a-9e7f-0a1b2c3d4e5f';
const HEAD = '42e1c19b019afbcc0c2028b2967c0885883e60b3';
const PARENT = '8504262900d7b214dd09b7462c9100002e585917';
const F2 = ['house', 'house.material', 'house.confirm', 'house.import', 'house.auto', 'house.request'];
const ORTHO = {
    id: 'cz-ortho', kind: 'ortho', label: 'Ortofoto (dnes)', type: 'wms', url: 'https://example.org/ortofoto/wms', layers: '0',
    format: 'image/jpeg', attribution: '© Zeměměřický úřad (smyšlený)', license: 'CC BY 4.0', bbox: [11.885448, 48.196887, 19.164528, 51.393486],
};
const ORTHO_1950 = {
    id: 'cz-ortho-1950', kind: 'ortho-1950', label: 'Letecké snímky 50. let', type: 'wms', url: 'https://example.org/historicka/wms',
    layers: 'orto', format: 'image/jpeg', crs: 'EPSG:5514', attribution: '© Agentura (smyšlená)', license: 'CC BY 4.0',
    bbox: [12.09, 48.55, 18.86, 51.06],
};
const STATUS_HOUSES = {
    on: false, rev: REV, counts: { done: 2, running: 1, queued: 4, waiting: 0, held: 3 },
    auto: { houses: 7, towns: 3 },
    estimate: { houses: 7, towns: 3, minutes: 270, usd: 11.2, measured: true, perHouse: { minutes: 30, usd: 1.2 }, perTown: { minutes: 20, usd: 0.9 } },
    layers: [ORTHO, ORTHO_1950, { ...ORTHO, id: 'bad', url: 'http://example.org/wms' }, { ...ORTHO, id: 'no-license', license: '' }],
};

describe('part 2: /status.houses', () => {
    it('reads auto, the estimate and the layers (S-JTSK kept as crs), drops a layer it cannot show', () => {
        const h = sanitizeLiveHouses(STATUS_HOUSES)!;
        expect(h.auto).toEqual({ houses: 7, towns: 3 });
        expect(h.estimate).toEqual(STATUS_HOUSES.estimate);
        expect(h.layers!.map(l => l.id)).toEqual(['cz-ortho', 'cz-ortho-1950']);
        expect(h.layers![1]).toMatchObject({ crs: 'EPSG:5514', attribution: '© Agentura (smyšlená)', license: 'CC BY 4.0' });
        expect(h.layers![0]!.crs).toBeUndefined();
        expect(h.counts.held).toBe(3);
    });

    it('keeps no price before it is measured: time alone', () => {
        const h = sanitizeLiveHouses({
            ...STATUS_HOUSES,
            estimate: { houses: 1, towns: 1, minutes: 50, usd: 3, measured: false, perHouse: { minutes: 30, usd: 1 }, perTown: { minutes: 20 } },
        })!;
        expect(h.estimate).toEqual({ houses: 1, towns: 1, minutes: 50, measured: false, perHouse: { minutes: 30 }, perTown: { minutes: 20 } });
    });

    it('reads the look of the houses (spec 145 T1): true, false, or not said', () => {
        const base = { on: true, rev: REV, counts: { done: 0, running: 0, queued: 0, waiting: 0, held: 0 } };
        expect(sanitizeLiveHouses({ ...base, look: true })!.look).toBe(true);
        expect(sanitizeLiveHouses({ ...base, look: false })!.look).toBe(false);
        expect(sanitizeLiveHouses(base)!).not.toHaveProperty('look');
        expect(sanitizeLiveHouses({ ...base, look: 'yes' })!).not.toHaveProperty('look');
        expect(houseFeature(['house', 'house.look', 'house.chat'], 'house.look')).toBe(true);
    });

    it('an archive or a research waiting for its agent: exactly on, rev and counts — nothing more', () => {
        const h = sanitizeLiveHouses({ on: false, rev: REV, counts: { done: 0, running: 0, queued: 0, waiting: 0, held: 0 } })!;
        expect(h).toEqual({ on: false, rev: REV, counts: { done: 0, running: 0, queued: 0, waiting: 0, held: 0 } });
    });

    it('an older bridge without house.* says nothing of houses, and no error', () => {
        expect(houseStatus(sanitizeLiveStatus({ researchId: 'r1', features: ['census'], houses: STATUS_HOUSES }))).toBeNull();
        expect(houseFeature(['house', 'house.material'], 'house.auto')).toBe(false);
        expect(houseFeature(['house', 'house.material'], 'house.request')).toBe(false);
        expect(houseFeature(F2, 'house.auto')).toBe(true);
    });
});

describe('part 2: the setting (POST /houses {on})', () => {
    it('switches on at once and gives the state the research keeps now', async () => {
        replies.push({ status: 200, body: { houses: { ...STATUS_HOUSES, on: true, counts: { ...STATUS_HOUSES.counts, held: 0 } }, head: HEAD, parent: PARENT } });
        const r = await setHousesAuto(BASE, true, F2);
        expect(calls[0]!.url.startsWith(`${BASE}/houses`)).toBe(true);
        expect(calls[0]!.url.startsWith(`${BASE}/houses/`)).toBe(false);
        expect(calls[0]!.init!.method).toBe('POST');
        expect(JSON.parse(calls[0]!.init!.body as string)).toEqual({ on: true });
        expect(r).toMatchObject({ ok: true, head: HEAD, parent: PARENT });
        expect(r.ok && r.houses?.on).toBe(true);
    });

    it('refuses like census records: archive, locked, busy, full, failed with its sentence', async () => {
        const cases: [number, unknown, string][] = [
            [409, { error: 'house.archive', code: 'house.archive' }, 'archive'],
            [423, { error: 'locked', code: 'locked' }, 'locked'],
            [503, { error: 'research.busy', code: 'research.busy' }, 'busy'],
            [507, { error: 'disk.full', code: 'disk.full' }, 'full'],
            [400, { error: 'house.body', code: 'house.body' }, 'invalid'],
            [500, { error: 'house.failed', code: 'house.failed', text: 'Zápis se nepovedl.' }, 'unknown'],
        ];
        for (const [status, body, code] of cases) {
            replies.push({ status, body });
            expect(await setHousesAuto(BASE, false, F2)).toMatchObject({ ok: false, code });
        }
        replies.push({ status: 500, body: { error: 'house.failed', code: 'house.failed', text: 'Zápis se nepovedl.' } });
        expect(await setHousesAuto(BASE, false, F2)).toMatchObject({ reason: 'Zápis se nepovedl.' });
        expect(await setHousesAuto(BASE, true, F2)).toMatchObject({ ok: false, code: 'network' });
    });
});

describe('part 2: a request of a house', () => {
    const CHECK = { tree: TREE };

    it('builds the terminal link with the house and at most two more (AI + terminal mark)', () => {
        const link = houseSearchLink(TREE, 'belokamen|16', ['belokamen|4', 'belokamen|9'])!;
        expect(link).toBe(`strom-research://house?tree=${TREE}&house=belokamen%7C16&do=search&with=belokamen%7C4,belokamen%7C9`);
        expect(researchUrlMark(link)).toBe('agent');
        expect(researchLinkActionOf(link)).toEqual({
            link: 'house', params: { house: 'belokamen|16', houseDo: 'search', houseWith: ['belokamen|4', 'belokamen|9'] },
        });
        expect(houseSearchLink(TREE, 'zálesí u brodku|3')).toBe(`strom-research://house?tree=${TREE}&house=z%C3%A1les%C3%AD%20u%20brodku%7C3&do=search`);
        expect(houseSearchLink(TREE, 'belokamen|16', ['belokamen|4', 'belokamen|9', 'belokamen|2'])).toBeNull();
        expect(houseSearchLink(TREE, 'belokamen|16', ['belokamen|16'])).toBeNull();
        expect(houseSearchLink(TREE, 'belokamen')).toBeNull();
        expect(houseSearchLink(TREE, 'belokamen|16,17')).toBeNull();
        expect(houseSearchLink('not a tree', 'belokamen|16')).toBeNull();
    });

    it('reads a chat link back as its action (spec 145 T2), a chat with `with` is no link of ours', () => {
        const link = houseChatLink(TREE, 'belokamen|16')!;
        expect(researchLinkActionOf(link)).toEqual({ link: 'house', params: { house: 'belokamen|16', houseDo: 'chat' } });
        expect(researchLinkActionOf(`${link}&with=belokamen%7C4`)).toBeNull();
    });

    it('sends with at most two more houses, without the house itself or a repeat', async () => {
        expect(houseRequestWith('belokamen|16', ['belokamen|16', 'belokamen|4', 'belokamen|4', 'nonsense', 'belokamen|9', 'belokamen|2']))
            .toEqual(['belokamen|4', 'belokamen|9']);
        replies.push({ status: 403, body: { error: 'house.link', code: 'house.link', text: 'Potvrzení v terminálu.' } });
        await requestHouse(BASE, 'belokamen|16', ['belokamen|4', 'belokamen|9', 'belokamen|2'], F2, CHECK);
        expect(calls[0]!.url.startsWith(`${BASE}/houses/request`)).toBe(true);
        expect(JSON.parse(calls[0]!.init!.body as string)).toEqual({ house: 'belokamen|16', with: ['belokamen|4', 'belokamen|9'] });
    });

    it('the setting off: 403 house.link gives the link and this request\'s estimate; no task', async () => {
        const own = houseSearchLink(TREE, 'belokamen|16', ['belokamen|4'])!;
        replies.push({
            status: 403,
            body: {
                error: 'house.link', code: 'house.link', text: 'Odhad a potvrzení v terminálu výzkumu.', link: own,
                estimate: { minutes: 80, measured: false, perHouse: { minutes: 30 }, perTown: { minutes: 20 } },
            },
        });
        const r = await requestHouse(BASE, 'belokamen|16', ['belokamen|4'], F2, CHECK);
        expect(r).toEqual({
            ok: false, code: 'link', status: 403, reason: 'Odhad a potvrzení v terminálu výzkumu.', bridgeCode: 'house.link', link: own,
            estimate: { minutes: 80, measured: false, perHouse: { minutes: 30 }, perTown: { minutes: 20 } },
        });
        // A link the app would not build is replaced by its own.
        replies.push({ status: 403, body: { error: 'house.link', code: 'house.link', link: 'https://example.org/elsewhere' } });
        const other = await requestHouse(BASE, 'belokamen|16', ['belokamen|4'], F2, CHECK);
        expect(other.ok === false && other.code === 'link' && other.link).toBe(own);
        expect(other.ok === false && other.code === 'link' && other.estimate).toBeNull();
    });

    it('a scope (spec 210): sent only to a research that knows it, its link taken only when the rest is the app\'s own', async () => {
        const F = [...F2, 'house.request.scope'];
        const own = houseSearchLink(TREE, 'belokamen|16', [])!;
        const link = (l: string): void => { replies.push({ status: 403, body: { error: 'house.link', code: 'house.link', link: l } }); };
        const ask = async (l: string, features = F): Promise<unknown> => {
            link(l);
            const r = await requestHouse(BASE, 'belokamen|16', [], features, CHECK, { scope: { kind: 'selected', sources: ['hanacko:1', 'hanacko:č-2'] }, what: 'house' });
            return r.ok === false && r.code === 'link' ? r.link : r;
        };
        const scoped = `${own}&sources=hanacko%3A1,hanacko%3A%C4%8D-2&what=house`;
        expect(await ask(scoped)).toBe(scoped);
        expect(JSON.parse(calls[calls.length - 1]!.init!.body as string)).toEqual({ house: 'belokamen|16', scope: { kind: 'selected', sources: ['hanacko:1', 'hanacko:č-2'] }, what: 'house' });
        expect(await ask(`${own}&scope=unpassed&what=people`)).toBe(`${own}&scope=unpassed&what=people`);
        // Another house, both ways of a choice at once, an unknown word, a research without the scope: the app's own.
        expect(await ask(`${houseSearchLink(TREE, 'belokamen|17', [])!}&scope=all`)).toBe(own);
        expect(await ask(`${own}&scope=all&sources=a`)).toBe(own);
        expect(await ask(`${own}&scope=some`)).toBe(own);
        expect(await ask(scoped, F2)).toBe(own);
        expect(JSON.parse(calls[calls.length - 1]!.init!.body as string)).toEqual({ house: 'belokamen|16' });
    });

    it('a scope refused: which way, with the sources that are gone', async () => {
        const F = [...F2, 'house.request.scope'];
        const ask = async (status: number, body: object): Promise<unknown> => {
            replies.push({ status, body });
            return requestHouse(BASE, 'belokamen|16', [], F, CHECK, { scope: { kind: 'unpassed' }, what: 'house' });
        };
        expect(await ask(409, { error: 'scope.gone', code: 'scope.gone', sources: ['hanacko:1', 5] })).toMatchObject({ code: 'scope', scope: 'gone', sources: ['hanacko:1'] });
        expect(await ask(400, { error: 'scope.empty', code: 'scope.empty' })).toMatchObject({ code: 'scope', scope: 'empty' });
        expect(await ask(409, { error: 'scope.nothing', code: 'scope.nothing' })).toMatchObject({ code: 'scope', scope: 'nothing' });
        expect(await ask(400, { error: 'house.body', code: 'house.body', reasonCode: 'scope.person', sources: ['x'] })).toMatchObject({ code: 'scope', scope: 'person', sources: ['x'] });
        expect(await ask(400, { error: 'house.body', code: 'house.body', reasonCode: 'scope.long' })).toMatchObject({ code: 'scope', scope: 'long' });
        expect(await ask(400, { error: 'house.body', code: 'house.body' })).toMatchObject({ code: 'invalid' });
    });

    it('the setting on: 200 queued with the house row, its task and the town\'s frame task', async () => {
        replies.push({
            status: 200,
            body: {
                house: { ...QUEUED_ROW, key: 'belokamen|16', place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16' },
                task: 'T0002', state: 'queued', town: 'T0001', head: HEAD, parent: PARENT,
            },
        });
        const r = await requestHouse(BASE, 'belokamen|16', [], F2, CHECK);
        expect(JSON.parse(calls[0]!.init!.body as string)).toEqual({ house: 'belokamen|16' });
        expect(r).toMatchObject({ ok: true, state: 'queued', task: 'T0002', town: 'T0001', head: HEAD, parent: PARENT });
        expect(r.ok && r.house?.key).toBe('belokamen|16');
    });

    it('moves a waiting house to the top as a request of the house alone', async () => {
        replies.push({ status: 200, body: { house: QUEUED_ROW, task: 'T0004', state: 'queued', head: HEAD, parent: PARENT } });
        const r = await moveHouseToTop(BASE, 'brodek|5', F2, CHECK);
        expect(JSON.parse(calls[0]!.init!.body as string)).toEqual({ house: 'brodek|5' });
        expect(r).toMatchObject({ ok: true, task: 'T0004' });
    });

    it('refusals: another town 400, unknown house 404, archive 409, busy 503; a bad key is not sent', async () => {
        replies.push({ status: 400, body: { error: 'house.body', code: 'house.body' } });
        expect(await requestHouse(BASE, 'belokamen|16', ['brodek|5'], F2, CHECK)).toMatchObject({ ok: false, code: 'invalid' });
        replies.push({ status: 404, body: { error: 'house.unknown', code: 'house.unknown' } });
        expect(await requestHouse(BASE, 'belokamen|99', [], F2, CHECK)).toMatchObject({ ok: false, code: 'unknown-house' });
        replies.push({ status: 409, body: { error: 'house.archive', code: 'house.archive' } });
        expect(await requestHouse(BASE, 'belokamen|16', [], F2, CHECK)).toMatchObject({ ok: false, code: 'archive' });
        replies.push({ status: 503, body: { error: 'research.busy', code: 'research.busy' } });
        expect(await requestHouse(BASE, 'belokamen|16', [], F2, CHECK)).toMatchObject({ ok: false, code: 'busy' });
        const sent = calls.length;
        expect(await requestHouse(BASE, 'no key', [], F2, CHECK)).toMatchObject({ ok: false, code: 'invalid', status: 0 });
        expect(calls.length).toBe(sent);
    });

    it('sends `top` only with house.request.top and `town: add` only with house.request.town (spec 145 T31 §3.2, §3.4)', async () => {
        const key = 'belokamen|16' as never;
        expect(houseRequestBody(key, [], F2, { top: false, town: 'add' })).toEqual({ house: 'belokamen|16' });
        expect(houseRequestBody(key, [], [...F2, 'house.request.top'], { top: false, town: 'add' })).toEqual({ house: 'belokamen|16', top: false });
        expect(houseRequestBody(key, [], [...F2, 'house.request.town'], { top: true, town: 'add' })).toEqual({ house: 'belokamen|16', town: 'add' });
        expect(houseRequestBody(key, [], [...F2, 'house.request.top', 'house.request.town'], {})).toEqual({ house: 'belokamen|16' });
        replies.push({ status: 200, body: { house: QUEUED_ROW, task: 'T0004', state: 'queued', head: HEAD, parent: PARENT } });
        await requestHouse(BASE, 'belokamen|16', ['belokamen|4'], [...F2, 'house.request.top', 'house.request.town'], CHECK, { top: true, town: 'add' });
        expect(JSON.parse(calls[0]!.init!.body as string)).toEqual({ house: 'belokamen|16', with: ['belokamen|4'], top: true, town: 'add' });
    });

    it('the town\'s name more than once in the research: town-same (house.town.same)', async () => {
        replies.push({ status: 400, body: { error: 'house.body', code: 'house.body', reasonCode: 'house.town.same', text: 'Ambiguous town.' } });
        expect(await requestHouse(BASE, 'belokamen|16', [], F2, CHECK)).toMatchObject({ ok: false, code: 'town-same' });
    });

    it('location not found and the place in the queue only with their features (spec 145 T31 §3.1, §3.5)', () => {
        const row = sanitizeHouseRow({ ...QUEUED_ROW, queuePos: 3, summary: { ...QUEUED_ROW.summary, locate: 'notFound', locateTask: 'T0042', locateSteps: 'Look in the cadastre.' } });
        expect(row?.summary).toMatchObject({ locate: 'notFound', locateTask: 'T0042', locateSteps: 'Look in the cadastre.' });
        expect(houseLocateNotFound(row, F2)).toBe(false);
        expect(houseLocateNotFound(row, [...F2, 'house.locate.notFound'])).toBe(true);
        expect(houseQueuePos(row, F2)).toBeNull();
        expect(houseQueuePos(row, [...F2, 'house.queuePos'])).toBe(3);
        expect(houseQueuePos(row ? { ...row, state: 'done' } : null, [...F2, 'house.queuePos'])).toBeNull();
    });
});

describe('part 2: a house\'s result', () => {
    it('reads the town\'s frame with its place and the day it was done, a map on a layer, the houses joined as the same', () => {
        const h = sanitizeHouseResearch({
            house: {
                ...MILL,
                maps: [
                    { id: 'm1', kind: 'cadastre', manual: true, sheet: 'list 2', url: 'https://example.org/stabilni-katastr/belokamen' },
                    { id: 'm2', kind: 'ortho', layer: 'cz-ortho', origin: 'research' },
                ],
                town: {
                    id: 'A0002', place: { id: 'L0001', name: 'Bělokamen' }, text: 'Fara Brodek, katastrální území Bělokamen.',
                    passed: [], manual: [], archiveOnly: [], maps: [], unknown: [], done: '2026-11-26', task: 'T0001', state: 'done',
                },
                same: [{ id: 'A0009', key: 'belokamen|9' }, { id: 'x y', key: 'belokamen|8' }],
            },
        })!;
        expect(h.maps[1]).toEqual({ id: 'm2', kind: 'ortho', layer: 'cz-ortho', origin: 'research' });
        expect(h.town).toMatchObject({ id: 'A0002', place: { id: 'L0001', name: 'Bělokamen' }, done: '2026-11-26', task: 'T0001', state: 'done' });
        expect(h.same).toEqual([{ id: 'A0009', key: 'belokamen|9' }]);
        // The sample of the research: a town's frame without a place.
        expect(sanitizeHouseResearch({ house: MILL })!.town).toMatchObject({ id: 'A0002' });
    });
});

describe('spec 145 T1: the look of a house', () => {
    const TOWN = { id: 'A0002', place: { id: 'L0001', name: 'Bělokamen' }, passed: [], manual: [], archiveOnly: [], maps: [], unknown: [] };

    it('reads the check of the look, the town\'s pictures with their licence and its field names', () => {
        const h = sanitizeHouseResearch({
            ...MILL, work: 'house', look: { text: 'Zděné stavení', certainty: 'medium', origin: 'research', images: [] },
            lookCheck: { next: 'source', text: 'pramen popisuje stavení podrobněji', task: 'T0002', at: '2026-11-27T10:00:00Z', origin: 'research' },
            unknown: [{ id: 'u1', text: 'podoba: víc automaticky nejde', question: null, about: 'look' }, { id: 'u2', text: 'Kdo?', about: 'other' }],
            passed: [{ id: 'p1', what: 'prošlo: matriky, pozemková kniha', checklist: true }, { id: 'p2', what: 'Kronika', checklist: 'yes' }],
            town: {
                ...TOWN,
                pictures: [
                    { id: 'i1', url: 'https://commons.example.org/naves.jpg', license: 'CC BY-SA 4.0', credit: 'Jan Brodský', shows: 'náves s čp. 16', origin: 'research' },
                    { id: 'i2', url: 'https://commons.example.org/bez.jpg', shows: 'bez licence' },
                    { id: 'i3', url: 'javascript:alert(1)', license: 'CC0', shows: 'špatná adresa' },
                    { id: 'i4', url: 'https://commons.example.org/x.jpg', license: 'CC0' },
                ],
                fieldNames: [
                    { id: 'f1', name: 'Prouzalův mlýn', kind: 'mlýn', lat: 49.61, lon: 15.22, house: '16', url: 'https://example.org/mlyn', source: 'S0041', origin: 'research' },
                    { id: 'f2', name: 'Na Skále', lat: 200, lon: 15 },
                    { id: 'f3', kind: 'samota' },
                ],
            },
        })!;
        expect(h.look).toEqual({ text: 'Zděné stavení', certainty: 'medium', origin: 'research', images: [] });
        expect(h.lookTask).toBeUndefined();
        expect(h.lookCheck).toEqual({ next: 'source', text: 'pramen popisuje stavení podrobněji', task: 'T0002', at: '2026-11-27T10:00:00Z', origin: 'research' });
        expect(h.unknown).toEqual([
            { id: 'u1', text: 'podoba: víc automaticky nejde', question: null, about: 'look' },
            { id: 'u2', text: 'Kdo?', question: null },
        ]);
        expect(h.passed).toEqual([{ id: 'p1', what: 'prošlo: matriky, pozemková kniha', checklist: true }, { id: 'p2', what: 'Kronika' }]);
        // A picture without its licence, its web address or what it shows is left out.
        expect(h.town!.pictures).toEqual([
            { id: 'i1', url: 'https://commons.example.org/naves.jpg', license: 'CC BY-SA 4.0', credit: 'Jan Brodský', shows: 'náves s čp. 16', origin: 'research' },
        ]);
        // A field name keeps a point only when it is one; without a name it is left out.
        expect(h.town!.fieldNames).toEqual([
            { id: 'f1', name: 'Prouzalův mlýn', kind: 'mlýn', lat: 49.61, lon: 15.22, house: '16', url: 'https://example.org/mlyn', source: 'S0041', origin: 'research' },
            { id: 'f2', name: 'Na Skále' },
        ]);
    });

    it('an unknown next or a check without its text is none; empty or missing lists are none', () => {
        const h = sanitizeHouseResearch({ ...MILL, lookCheck: { next: 'later', text: 'x' }, town: { ...TOWN, pictures: [], fieldNames: 'no' } })!;
        expect(h.lookCheck).toBeUndefined();
        expect(sanitizeHouseResearch({ ...MILL, lookCheck: { next: 'none' } })!.lookCheck).toBeUndefined();
        expect(h.town).not.toHaveProperty('pictures');
        expect(h.town).not.toHaveProperty('fieldNames');
        // A research that does not know the look loses nothing.
        const old = sanitizeHouseResearch({ ...MILL, town: TOWN })!;
        expect(old).not.toHaveProperty('lookCheck');
        expect(old).not.toHaveProperty('lookTask');
        expect(old.town).toMatchObject({ id: 'A0002' });
    });

    it('spec 145 T9: summary.located and summary.look read as booleans, missing in an older research', () => {
        const row = sanitizeHouseRow({ ...MILL_ROW, summary: { ...MILL_ROW.summary, located: true, look: false } })!;
        expect(row.summary).toMatchObject({ located: true, look: false });
        // An older research sends neither: not known, not "no".
        const old = sanitizeHouseRow(MILL_ROW)!;
        expect(old.summary).not.toHaveProperty('located');
        expect(old.summary).not.toHaveProperty('look');
        const odd = sanitizeHouseRow({ ...MILL_ROW, summary: { ...MILL_ROW.summary, located: 'yes', look: 1 } })!;
        expect(odd.summary).not.toHaveProperty('located');
        expect(odd.summary).not.toHaveProperty('look');
    });

    it('1224: where a house stands – one rule: a person\'s point, not found, locationOk with its feature, the point read, located alone', () => {
        const NEW = ['house', 'house.locate.notFound', 'house.locationOk'];
        const of = (extra: Record<string, unknown>) => sanitizeHouseRow({ ...MILL_ROW, summary: { ...MILL_ROW.summary, ...extra } })!;
        const at = (extra: Record<string, unknown>) => ({ lat: 49.6, lon: 15.2, confirmed: null, sources: [], ...extra });
        const rough = of({ located: true, locationOk: false });
        expect(rough.summary.locationOk).toBe(false);
        expect(of({ locationOk: 'no' }).summary).not.toHaveProperty('locationOk');
        expect(housePointState(of({ located: true, locationOk: true }), NEW, false, null)).toBe('exact');
        expect(housePointState(rough, NEW, false, null)).toBe('rough');
        expect(housePointState(of({ located: false, locationOk: false }), NEW, false, null)).toBe('none');
        // A person's point of the tree wins over all of it.
        expect(housePointState(rough, NEW, true, null)).toBe('exact');
        expect(housePointState(of({ located: true, locate: 'notFound' }), NEW, true, null)).toBe('exact');
        // Not found wins over a point the research has.
        expect(housePointState(of({ located: true, locate: 'notFound' }), NEW, false, null)).toBe('rough');
        expect(housePointState(of({ located: false, locate: 'notFound' }), NEW, false, null)).toBe('none');
        // An older research: the field without the feature says nothing; the point as far as it was read, else as before.
        expect(housePointState(rough, ['house'], false, null)).toBe('exact');
        expect(housePointState(of({ located: true }), ['house'], false, at({ certainty: 'guess' }))).toBe('rough');
        expect(housePointState(of({}), ['house'], false, at({ certainty: 'medium' }))).toBe('exact');
        expect(housePointState(null, null, false, null)).toBe('none');
        // The research's rule word for word: a person's, confirmed, high or medium.
        expect(houseLocationOk(at({ certainty: 'high' }) as never)).toBe(true);
        expect(houseLocationOk(at({ certainty: 'guess', confirmed: '2026-12-01' }) as never)).toBe(true);
        expect(houseLocationOk(at({ certainty: 'guess', origin: 'user' }) as never)).toBe(true);
        expect(houseLocationOk(at({ certainty: 'guess', origin: 'research' }) as never)).toBe(false);
        expect(houseLocationOk(at({}) as never)).toBe(false);
    });

    it('A17: summary.lookImage read as a boolean, missing in an older research', () => {
        expect(sanitizeHouseRow({ ...MILL_ROW, summary: { ...MILL_ROW.summary, look: true, lookImage: true } })!.summary).toMatchObject({ look: true, lookImage: true });
        expect(sanitizeHouseRow({ ...MILL_ROW, summary: { ...MILL_ROW.summary, lookImage: false } })!.summary.lookImage).toBe(false);
        expect(sanitizeHouseRow(MILL_ROW)!.summary).not.toHaveProperty('lookImage');
        expect(sanitizeHouseRow({ ...MILL_ROW, summary: { ...MILL_ROW.summary, lookImage: 'yes' } })!.summary).not.toHaveProperty('lookImage');
    });

    it('the task of the look: work house with look true in the row and in the detail', () => {
        expect(sanitizeHouseRow({ ...QUEUED_ROW, work: 'house', look: true })).toMatchObject({ work: 'house', look: true });
        expect(sanitizeHouseRow({ ...QUEUED_ROW, work: 'house', look: 'yes' })).not.toHaveProperty('look');
        expect(sanitizeHouseRow({ ...QUEUED_ROW, work: 'town', look: true })).not.toHaveProperty('look');
        expect(sanitizeHouseRow(QUEUED_ROW)).not.toHaveProperty('look');
        const h = sanitizeHouseResearch({ ...MILL, state: 'queued', work: 'house', look: true })!;
        expect(h).toMatchObject({ work: 'house', lookTask: true });
        // `look: true` is the task's flag, not a look.
        expect(h.look).toBeUndefined();
    });

    it('spec 208: lookTask and researched, in the row and in the detail; anything but true is none', () => {
        const row = sanitizeHouseRow({ ...QUEUED_ROW, work: 'house', lookTask: true, researched: true, look: { status: 'known' } })!;
        expect(row).toMatchObject({ look: true, researched: true, lookState: { status: 'known' } });
        expect(sanitizeHouseRow({ ...QUEUED_ROW, work: 'house', lookTask: 1, researched: 'yes' })).not.toHaveProperty('look');
        expect(sanitizeHouseRow({ ...QUEUED_ROW, work: 'house', researched: 'yes' })).not.toHaveProperty('researched');
        const h = sanitizeHouseResearch({ ...MILL, state: 'done', work: 'house', lookTask: true, researched: true })!;
        expect(h).toMatchObject({ lookTask: true, researched: true });
        // What a gift and a book take for a researched house.
        expect(houseResultDone(h)).toBe(true);
        expect(houseResultDone({ state: 'done', lookTask: true })).toBe(false);
        expect(houseResultDone({ state: 'done' })).toBe(true);
        expect(houseResultDone({ state: 'none' })).toBe(false);
    });
});

describe('spec 145 T15: looking up a house\'s portrait, a person\'s panorama task, private pictures', () => {
    const FT = ['house', 'house.findPicture', 'house.pictureKind', 'settings.privatePictures', 'house.manualTask'];
    const SHA = 'd'.repeat(64);
    const HEAD_ = 'a'.repeat(40);
    const body = (i = 0): Record<string, unknown> => JSON.parse(calls[i]!.init!.body as string);

    it('reads the look-up: summary.pictureSearch (row and detail), look.find of the row, kind and private of the pictures', () => {
        const row = sanitizeHouseRow({ ...MILL_ROW, summary: { ...MILL_ROW.summary, pictureSearch: { at: '2026-12-14', found: false, text: 'Žádný volný obrázek' } },
            look: { status: null, task: { state: 'running' }, find: true } })!;
        expect(row.summary.pictureSearch).toEqual({ at: '2026-12-14', found: false, text: 'Žádný volný obrázek' });
        expect(row.lookState?.find).toBe(true);
        expect(housePictureSearch(FT, row)).toMatchObject({ found: false });
        // A research that does not look up portraits: no search shown.
        expect(housePictureSearch(['house'], row)).toBeUndefined();
        expect(sanitizeHouseRow({ ...MILL_ROW, summary: { ...MILL_ROW.summary, pictureSearch: { found: 'no' } } })!.summary).not.toHaveProperty('pictureSearch');
        const h = sanitizeHouseResearch({ ...MILL, summary: { pictureSearch: { found: true, at: '2026-12-14' } } })!;
        expect(h.pictureSearch).toEqual({ found: true, at: '2026-12-14' });
        expect(lookImage({ url: 'https://example.org/a.jpg', kind: 'map', private: true })).toMatchObject({ kind: 'map', private: true });
        expect(lookImage({ url: 'https://example.org/a.jpg', kind: 'photo', private: 'yes' })).not.toHaveProperty('kind');
        expect(lookImage({ url: 'https://example.org/a.jpg', private: 1 })).not.toHaveProperty('private');
    });

    it('asks for the look-up: one house as {house}, more as {houses} with their points, on top of the queue; nothing without the feature', async () => {
        replies.push({ status: 200, body: { house: 'belokamen|16', task: 'T0101', made: true, head: HEAD_, parent: HEAD_ } });
        const one = await requestHousePictureFind(BASE, ['belokamen|16'], FT, { 'belokamen|16': { lat: 49.6, lon: 15.2 } });
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/houses/picture`);
        expect(body()).toEqual({ house: 'belokamen|16', find: true, points: { 'belokamen|16': { lat: 49.6, lon: 15.2 } } });
        expect(one).toMatchObject({ ok: true, tasks: [{ house: 'belokamen|16', task: 'T0101', made: true }] });
        replies.push({ status: 200, body: { tasks: [{ house: 'belokamen|4', task: 'T0102', made: true }], skipped: [{ house: 'belokamen|9', reasonCode: 'house.picture.has' }], head: HEAD_, parent: HEAD_ } });
        const town = await requestHousePictureFind(BASE, ['belokamen|4', 'belokamen|9', 'bad key!'], FT, { 'belokamen|4': { lat: 200, lon: 0 } });
        expect(body(1)).toEqual({ houses: ['belokamen|4', 'belokamen|9'], find: true });
        expect(town).toMatchObject({ ok: true, skipped: [{ house: 'belokamen|9', reasonCode: 'house.picture.has' }] });
        expect(await requestHousePictureFind(BASE, ['belokamen|16'], ['house'])).toMatchObject({ ok: false, code: 'invalid' });
        expect(calls).toHaveLength(2);
    });

    it('a town of more houses than one request takes goes in parts of HOUSE_FIND_MAX; a refusal after a part keeps what was made', async () => {
        const houses = Array.from({ length: HOUSE_FIND_MAX + 3 }, (_, i) => `belokamen|${i + 1}`);
        replies.push({ status: 200, body: { tasks: [{ house: 'belokamen|1', task: 'T0001', made: true }], head: HEAD_, parent: HEAD_ } });
        replies.push({ status: 503, body: { error: 'research.busy', code: 'research.busy' } });
        const r = await requestHousePictureFind(BASE, houses, FT);
        expect(calls).toHaveLength(2);
        expect((body(0).houses as string[]).length).toBe(HOUSE_FIND_MAX);
        expect((body(1).houses as string[]).length).toBe(3);
        expect(r).toMatchObject({ ok: true, tasks: [{ task: 'T0001' }] });
        replies.push({ status: 503, body: { error: 'research.busy', code: 'research.busy' } });
        expect(await requestHousePictureFind(BASE, ['belokamen|1'], FT)).toMatchObject({ ok: false, code: 'busy' });
    });

    it('a person\'s panorama task: {houses, what: "panorama", points}; done: true closes it without points', async () => {
        replies.push({ status: 200, body: { tasks: [{ house: 'belokamen|16', task: 'T0200', made: true }], head: HEAD_, parent: HEAD_ } });
        await requestHouseManual(BASE, ['belokamen|16'], FT, { points: { 'belokamen|16': { lat: 49.6, lon: 15.2 } } });
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/houses/manual`);
        expect(body()).toEqual({ houses: ['belokamen|16'], what: 'panorama', points: { 'belokamen|16': { lat: 49.6, lon: 15.2 } } });
        replies.push({ status: 200, body: { tasks: [], head: HEAD_, parent: HEAD_ } });
        await requestHouseManual(BASE, ['belokamen|16'], FT, { points: { 'belokamen|16': { lat: 49.6, lon: 15.2 } }, done: true });
        expect(body(1)).toEqual({ houses: ['belokamen|16'], what: 'panorama', done: true });
        expect(await requestHouseManual(BASE, ['belokamen|16'], ['house', 'house.findPicture'])).toMatchObject({ ok: false, code: 'invalid' });
    });

    it('the setting of private pictures: POST /settings/pictures {private}, the research\'s value back, refusals typed', async () => {
        replies.push({ status: 200, body: { private: true, head: HEAD_, parent: HEAD_ } });
        expect(await setPrivatePictures(BASE, true, FT)).toEqual({ ok: true, private: true, head: HEAD_, parent: HEAD_ });
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/settings/pictures`);
        expect(body()).toEqual({ private: true });
        replies.push({ status: 423, body: { error: 'locked', code: 'locked' } });
        expect(await setPrivatePictures(BASE, false, FT)).toMatchObject({ ok: false, code: 'locked' });
        expect(await setPrivatePictures(BASE, true, ['house'])).toMatchObject({ ok: false, code: 'invalid' });
        expect(await setPrivatePictures(BASE, true, FT)).toMatchObject({ ok: false, code: 'network' });
    });
});

describe('spec 145 T18: a town\'s houses at once (locate, histories, stories), each from a preview', () => {
    const FT = ['house', 'house.locate', 'house.requestMany', 'house.storyMany'];
    const HEAD_ = 'a'.repeat(40);
    const body = (i = 0): Record<string, unknown> => JSON.parse(calls[i]!.init!.body as string);

    it('each only with its feature', () => {
        expect(houseManyFeature(FT, 'locate')).toBe(true);
        expect(houseManyFeature(['house', 'house.request', 'house.story'], 'request')).toBe(false);
        expect(houseManyFeature(['house', 'house.story'], 'story')).toBe(false);
        expect(houseManyFeature(null, 'locate')).toBe(false);
    });

    it('the preview: {houses, preview: true} to /houses/locate; houses, alive, skipped, sessions and the estimate, the price only when measured', async () => {
        replies.push({ status: 200, body: {
            preview: true, houses: ['A0001', 'A0002'], alive: ['A0003'], tasks: 1,
            skipped: [{ house: 'A0004', reasonCode: 'house.located' }, { house: 'A0005', reasonCode: 'house.locate.history' }, { house: 'bad!', reasonCode: 'x' }],
            estimate: { minutes: 10, usd: 0.4, measured: false }, head: HEAD_, parent: HEAD_,
        } });
        const r = await requestHousesMany(BASE, 'locate', ['A0001', 'A0002', 'A0003', 'A0004', 'A0005', 'bad key!'], FT, { preview: true, top: true });
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/houses/locate`);
        // `top` only for the histories (an unknown field is 400 house.body).
        expect(body()).toEqual({ houses: ['A0001', 'A0002', 'A0003', 'A0004', 'A0005'], preview: true });
        expect(r).toMatchObject({ ok: true, preview: true, houses: ['A0001', 'A0002'], alive: ['A0003'], tasks: 1, made: 0,
            skipped: [{ house: 'A0004', reasonCode: 'house.located' }, { house: 'A0005', reasonCode: 'house.locate.history' }] });
        expect(r.ok && r.estimate).toEqual({ minutes: 10, measured: false });
        expect(await requestHousesMany(BASE, 'locate', ['A0001'], ['house'])).toMatchObject({ ok: false, code: 'invalid' });
        expect(calls).toHaveLength(1);
    });

    it('the write of histories: {houses, top} without preview; the tasks made and those that lived counted by their houses', async () => {
        replies.push({ status: 200, body: {
            tasks: [{ task: 'T0010', houses: ['A0001', 'A0002'], made: true }, { task: 'T0011', houses: ['A0003'], made: false }],
            towns: [{ task: 'T0009', town: 'L0001' }], skipped: [{ house: 'A0004', reasonCode: 'house.done' }],
            estimate: { minutes: 50, usd: 1.5, measured: true }, head: HEAD_, parent: HEAD_,
        } });
        const r = await requestHousesMany(BASE, 'request', ['A0001', 'A0002', 'A0003', 'A0004'], FT, { top: false });
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/houses/request`);
        expect(body()).toEqual({ houses: ['A0001', 'A0002', 'A0003', 'A0004'], top: false });
        expect(r).toMatchObject({ ok: true, preview: false, houses: ['A0001', 'A0002'], alive: ['A0003'], made: 1,
            estimate: { minutes: 50, usd: 1.5, measured: true } });
    });

    it('the stories\' write: each task with its house; an empty result is no error; refusals typed', async () => {
        replies.push({ status: 200, body: { tasks: [{ house: 'A0001', task: 'T0020', made: true }], skipped: [], estimate: { minutes: 10, measured: false }, head: HEAD_, parent: HEAD_ } });
        expect(await requestHousesMany(BASE, 'story', ['A0001'], FT)).toMatchObject({ ok: true, houses: ['A0001'], made: 1 });
        expect(body()).toEqual({ houses: ['A0001'] });
        expect(houseManyReply('story', 200, { tasks: [], skipped: [{ house: 'A0002', reasonCode: 'house.story.early' }], estimate: { minutes: 0, measured: true } }, FT))
            .toMatchObject({ ok: true, houses: [], alive: [], made: 0, estimate: { minutes: 0, measured: true } });
        // An older reply without an estimate: zero minutes, no price.
        expect(houseManyReply('locate', 200, { locate: [] }, FT)).toMatchObject({ ok: true, estimate: { minutes: 0, measured: false } });
        expect(houseManyReply('locate', 409, { error: 'house.archive', code: 'house.archive' }, FT)).toMatchObject({ ok: false, code: 'archive' });
        expect(houseManyReply('locate', 503, { error: 'research.busy', code: 'research.busy' }, FT)).toMatchObject({ ok: false, code: 'busy' });
        expect(houseManyReply('request', 400, { error: 'house.body', reasonCode: 'house.many' }, FT)).toMatchObject({ ok: false, code: 'invalid' });
    });

    it('more houses than one request takes go in parts of HOUSE_MANY_MAX, the previews summed (the price only when every part has it)', async () => {
        const houses = Array.from({ length: HOUSE_MANY_MAX + 2 }, (_, i) => `belokamen|${i + 1}`);
        replies.push({ status: 200, body: { preview: true, houses: ['belokamen|1'], alive: [], skipped: [], tasks: 1, estimate: { minutes: 30, usd: 1, measured: true } } });
        replies.push({ status: 200, body: { preview: true, houses: ['belokamen|101'], alive: [], skipped: [], tasks: 1, estimate: { minutes: 30, measured: false } } });
        const r = await requestHousesMany(BASE, 'request', houses, FT, { preview: true });
        expect(calls).toHaveLength(2);
        expect((body(0).houses as string[]).length).toBe(HOUSE_MANY_MAX);
        expect((body(1).houses as string[]).length).toBe(2);
        expect(r).toMatchObject({ ok: true, houses: ['belokamen|1', 'belokamen|101'], tasks: 2 });
        expect(r.ok && r.estimate).toEqual({ minutes: 60, measured: false });
    });
});

describe('spec 145 T34, T35: a house\'s family off the tree and its window in time', () => {
    const FT = ['house', 'house.window', 'house.extend', 'house.family', 'house.familyCheck', 'house.familyFind', 'house.residentLink'];
    const HEAD_ = 'b'.repeat(40);
    const body = (i = 0): Record<string, unknown> => JSON.parse(calls[i]!.init!.body as string);
    const FAMILY = {
        hypothesis: 'H0012', to: 'P0002', relation: 'sibling', basis: 'surname', certainty: 'medium',
        text: 'Stejné příjmení v době rodiny', sources: [{ source: 'S0002', page: 'fol. 12' }], status: 'open',
        check: { status: 'running', task: 'T0030', at: '2026-12-20' },
    };
    const WINDOW = { from: 1840, to: 1955, past: 'more', future: 'none', extending: { dir: 'past', status: 'waiting', task: 'T0031' } };
    const DETAIL = {
        ...MILL, summary: { ...MILL_ROW.summary, family: 2 }, window: WINDOW,
        holders: [...MILL.holders, { id: 'h2', name: 'Ctibor Prouzal', from: '1820', to: '1858', sources: ['S0001'], family: FAMILY }],
        residents: [{ ...MILL.residents[0], family: { ...FAMILY, hypothesis: 'H0013', relation: 'relative', certainty: 'guess', proposal: 'abandon',
            check: { status: 'done', at: '2026-12-19', outcome: 'refuted' } } }],
    };

    it('a holder\'s and a resident\'s family, the window and summary.family read from the detail', () => {
        const h = sanitizeHouseResearch(DETAIL)!;
        expect(h.holders[1]!.family).toEqual({ ...FAMILY, check: { status: 'running', task: 'T0030', at: '2026-12-20' } });
        expect(h.residents[0]!.family).toMatchObject({ hypothesis: 'H0013', relation: 'relative', certainty: 'guess', proposal: 'abandon',
            check: { status: 'done', outcome: 'refuted' } });
        // A row of the tree's person has no hypothesis of the family (the research sends none; one sent is left out).
        expect(sanitizeHouseResearch({ ...DETAIL, holders: [{ ...MILL.holders[0], family: FAMILY }] })!.holders[0]!.family).toBeUndefined();
        expect(h.window).toEqual(WINDOW);
        expect(h.family).toBe(2);
        expect(sanitizeHouseRow({ ...MILL_ROW, summary: { ...MILL_ROW.summary, family: 3 } })!.summary.family).toBe(3);
        // An older research: none of it.
        const old = sanitizeHouseResearch(MILL)!;
        expect(old.window).toBeUndefined();
        expect(old.family).toBeUndefined();
        expect(sanitizeHouseRow(MILL_ROW)!.summary.family).toBeUndefined();
        expect(sanitizeHouseRow({ ...MILL_ROW, summary: { ...MILL_ROW.summary, family: -1 } })!.summary.family).toBeUndefined();
    });

    it('the family checked: the research\'s own words kept (certainty high|medium|guess, waiting, abandon), anything else left out', () => {
        expect(sanitizeHouseFamily({ ...FAMILY, certainty: 'low' })).not.toHaveProperty('certainty');
        expect(sanitizeHouseFamily({ ...FAMILY, certainty: 'high' })!.certainty).toBe('high');
        expect(sanitizeHouseFamily({ ...FAMILY, basis: 'guess' })).not.toHaveProperty('basis');
        expect(sanitizeHouseFamily({ ...FAMILY, basis: 'record' })!.basis).toBe('record');
        expect(sanitizeHouseFamily({ ...FAMILY, proposal: 'keep' })).not.toHaveProperty('proposal');
        expect(sanitizeHouseFamily({ ...FAMILY, check: { status: 'waiting', task: 'T0040' } })!.check).toEqual({ status: 'waiting', task: 'T0040' });
        expect(sanitizeHouseFamily({ ...FAMILY, check: { status: 'paused', outcome: 'maybe' } })!.check).toEqual({ status: 'none' });
        expect(sanitizeHouseFamily({ ...FAMILY, check: undefined })!.check).toEqual({ status: 'none' });
        for (const status of ['open', 'decided', 'abandoned']) expect(sanitizeHouseFamily({ ...FAMILY, status })!.status).toBe(status);
        // Without a known hypothesis, person, relation or state: none.
        for (const bad of [{ hypothesis: 'X1' }, { to: 'I0001' }, { relation: 'cousin' }, { status: 'closed' }, { hypothesis: undefined }]) {
            expect(sanitizeHouseFamily({ ...FAMILY, ...bad })).toBeUndefined();
        }
        expect(sanitizeHouseFamily('H0012')).toBeUndefined();
    });

    it('the window checked: both ways and waiting kept; a wrong span none, an unknown edge none, a wrong extending left out', () => {
        expect(sanitizeHouseWindow({ ...WINDOW, extending: { dir: 'both', status: 'queued', task: 'T0050' } })!.extending)
            .toEqual({ dir: 'both', status: 'queued', task: 'T0050' });
        expect(sanitizeHouseWindow({ from: 1900, to: 1850, past: 'more', future: 'more' })).toBeUndefined();
        expect(sanitizeHouseWindow({ from: '1840', to: 1955 })).toBeUndefined();
        expect(sanitizeHouseWindow({ from: 1840, to: 1955, past: 'maybe' })).toEqual({ from: 1840, to: 1955, past: 'none', future: 'none' });
        expect(sanitizeHouseWindow({ ...WINDOW, extending: { dir: 'sideways', status: 'queued', task: 'T0050' } })).not.toHaveProperty('extending');
        expect(sanitizeHouseWindow({ ...WINDOW, extending: { dir: 'past', status: 'done', task: 'T0050' } })).not.toHaveProperty('extending');
        expect(sanitizeHouseWindow({ ...WINDOW, extending: { dir: 'past', status: 'running' } })).not.toHaveProperty('extending');
    });

    it('read only with each feature', () => {
        const h = sanitizeHouseResearch(DETAIL)!;
        expect(houseWindow(FT, h)).toEqual(WINDOW);
        expect(houseWindow(['house'], h)).toBeUndefined();
        expect(houseFamily(FT, h.holders[1])).toMatchObject({ hypothesis: 'H0012' });
        expect(houseFamily(['house', 'house.window'], h.holders[1])).toBeUndefined();
        expect(houseFamilyCount(FT, h)).toBe(2);
        expect(houseFamilyCount(['house'], h)).toBeUndefined();
        expect(houseFamilyCount(FT, sanitizeHouseRow({ ...MILL_ROW, summary: { ...MILL_ROW.summary, family: 0 } }))).toBe(0);
    });

    it('/status.houses.estimate.perFamilyCheck: its minutes, its price only once measured', () => {
        const est = { minutes: 60, measured: true, perHouse: { minutes: 30, usd: 1 }, perTown: { minutes: 20, usd: 0.5 } };
        expect(sanitizeHouseEstimate({ ...est, perFamilyCheck: { minutes: 15, usd: 0.3, measured: false } })!.perFamilyCheck)
            .toEqual({ minutes: 15, measured: false });
        expect(sanitizeHouseEstimate({ ...est, perFamilyCheck: { minutes: 12, usd: 0.3, measured: true } })!.perFamilyCheck)
            .toEqual({ minutes: 12, usd: 0.3, measured: true });
        expect(sanitizeHouseEstimate(est)).not.toHaveProperty('perFamilyCheck');
        expect(sanitizeHouseEstimate({ ...est, perFamilyCheck: { minutes: 'x' } })).not.toHaveProperty('perFamilyCheck');
    });

    it('a check of the family: {house, hypothesis, check: true}, the house kept; made false as made; refusals typed', async () => {
        replies.push({ status: 200, body: { house: DETAIL, task: 'T0030', made: false, head: HEAD_, parent: HEAD_ } });
        const r = await requestHouseFamilyCheck(BASE, 'belokamen|16', 'H0012', FT);
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/houses/family`);
        expect(body()).toEqual({ house: 'belokamen|16', hypothesis: 'H0012', check: true });
        expect(r).toMatchObject({ ok: true, task: 'T0030', made: false, head: HEAD_ });
        expect(houseCache(BASE).get('belokamen|16')?.family).toBe(2);
        replies.push({ status: 409, body: { error: 'house.family.done', code: 'house.family.done' } });
        expect(await requestHouseFamilyCheck(BASE, 'A0001', 'H0012', FT)).toMatchObject({ ok: false, code: 'family-done', status: 409 });
        replies.push({ status: 409, body: { error: 'house.family.recent', code: 'house.family.recent' } });
        expect(await requestHouseFamilyCheck(BASE, 'A0001', 'H0012', FT)).toMatchObject({ ok: false, code: 'family-recent' });
        replies.push({ status: 404, body: { error: 'house.unknown', code: 'house.unknown' } });
        expect(await requestHouseFamilyCheck(BASE, 'A0001', 'H0012', FT)).toMatchObject({ ok: false, code: 'unknown-house' });
        replies.push({ status: 409, body: { error: 'house.archive', code: 'house.archive' } });
        expect(await requestHouseFamilyCheck(BASE, 'A0001', 'H0012', FT)).toMatchObject({ ok: false, code: 'archive' });
        replies.push({ status: 503, body: { error: 'research.busy', code: 'research.busy' } });
        expect(await requestHouseFamilyCheck(BASE, 'A0001', 'H0012', FT)).toMatchObject({ ok: false, code: 'busy' });
        // Without the feature, a hypothesis or a house: nothing sent.
        const n = calls.length;
        expect(await requestHouseFamilyCheck(BASE, 'A0001', 'H0012', ['house', 'house.family'])).toMatchObject({ ok: false, code: 'invalid' });
        expect(await requestHouseFamilyCheck(BASE, 'A0001', 'X12', FT)).toMatchObject({ ok: false, code: 'invalid' });
        expect(await requestHouseFamilyCheck(BASE, 'nothing', 'H0012', FT)).toMatchObject({ ok: false, code: 'invalid' });
        expect(calls).toHaveLength(n);
    });

    it('the family of one house found: {house, find: true}, with check: false the hypotheses alone; the reply typed', async () => {
        replies.push({ status: 200, body: {
            hypotheses: [{ house: 'A0001', hypothesis: 'H0014', item: 'r2' }, { house: 'A0001', hypothesis: 'bad', item: 'r3' }],
            tasks: [{ house: 'A0001', task: 'T0060', made: true }], skipped: [], estimate: { minutes: 15, measured: false }, head: HEAD_, parent: HEAD_,
        } });
        const r = await requestHouseFamilyFind(BASE, 'belokamen|16', FT);
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/houses/family`);
        expect(body()).toEqual({ house: 'belokamen|16', find: true });
        expect(r).toEqual({ ok: true, hypotheses: [{ house: 'A0001', hypothesis: 'H0014', item: 'r2' }],
            links: 0, tasks: [{ house: 'A0001', task: 'T0060', made: true }], skipped: [], estimate: { minutes: 15, measured: false }, head: HEAD_, parent: HEAD_ });
        replies.push({ status: 200, body: { hypotheses: [], tasks: [], skipped: [{ house: 'A0001', reasonCode: 'house.family.none' }], estimate: { minutes: 0, measured: true } } });
        expect(await requestHouseFamilyFind(BASE, 'A0001', FT, { check: false })).toMatchObject({ ok: true, hypotheses: [],
            skipped: [{ house: 'A0001', reasonCode: 'house.family.none' }] });
        expect(body(1)).toEqual({ house: 'A0001', find: true, check: false });
        expect(houseFamilyFindReply(404, { error: 'house.unknown', code: 'house.unknown' }, FT)).toMatchObject({ ok: false, code: 'unknown-house' });
        expect(await requestHouseFamilyFind(BASE, 'A0001', ['house', 'house.familyCheck'])).toMatchObject({ ok: false, code: 'invalid' });
        expect(calls).toHaveLength(2);
    });

    it('a contradiction (spec 208 K2): its line, source, offer, reading alive, readings done and settled; a plain gap has none of it', () => {
        const got = sanitizeHouseResearch({ ...DETAIL, unknown: [
            { id: 'u1', text: 'Rozpor', question: null, against: 'p1', source: 'S0002', reread: { offer: true, years: { from: 1790, to: 1810 },
                reads: [{ at: '2026-12-20', from: 1790, to: 1800, found: false, text: 'Nic.', page: 'fol. 1' }, { from: 1, to: 2, text: 'bez výsledku' }] } },
            { id: 'u2', text: 'Rozpor', against: 'p1', settled: { at: '2026-12-28', by: 'user' } },
            { id: 'u3', text: 'Rozpor', against: 'p1', reread: { state: 'running', task: 'T0100', years: { from: 1790, to: 1810 } } },
            { id: 'u4', text: 'Mezera', reread: { offer: true }, settled: { at: '2026-12-28' } },
        ] })!;
        expect(got.unknown).toEqual([
            { id: 'u1', text: 'Rozpor', question: null, against: 'p1', source: 'S0002', reread: { offer: true, years: { from: 1790, to: 1810 },
                reads: [{ at: '2026-12-20', from: 1790, to: 1800, found: false, text: 'Nic.', page: 'fol. 1' }] } },
            { id: 'u2', text: 'Rozpor', question: null, against: 'p1', settled: { at: '2026-12-28' } },
            { id: 'u3', text: 'Rozpor', question: null, against: 'p1', reread: { state: 'running', years: { from: 1790, to: 1810 }, reads: [] } },
            { id: 'u4', text: 'Mezera', question: null },
        ]);
    });

    it('a contradiction read again: the preview, the years, settled and back; refusals; nothing sent with bad years or without the feature', async () => {
        const F = [...FT, 'house.reread'];
        replies.push({ status: 200, body: { preview: true, alive: false, estimate: { minutes: 15, usd: 0.6, measured: true } } });
        expect(await previewHouseReread(BASE, 'A0001', 'u1', F)).toMatchObject({ ok: true, alive: false, estimate: { minutes: 15, usd: 0.6 } });
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/houses/reread`);
        expect(body()).toEqual({ house: 'A0001', unknown: 'u1', preview: true });
        replies.push({ status: 200, body: { house: DETAIL, task: 'T0100', made: true, head: HEAD_, parent: HEAD_ } });
        expect(await requestHouseReread(BASE, 'A0001', 'u1', { from: 1790, to: 1810 }, F)).toMatchObject({ ok: true, made: true });
        expect(body(1)).toEqual({ house: 'A0001', unknown: 'u1', from: 1790, to: 1810 });
        for (const [i, settled] of [true, false].entries()) {
            replies.push({ status: 200, body: { house: DETAIL, settled, head: HEAD_, parent: HEAD_ } });
            expect(await settleHouseContradiction(BASE, 'A0001', 'u1', settled, F)).toMatchObject({ ok: true });
            expect(body(2 + i)).toEqual({ house: 'A0001', unknown: 'u1', settled });
        }
        for (const [status, reply, code] of [
            [400, { code: 'house.body', reasonCode: 'house.reread.none' }, 'reread-none'], [409, { code: 'house.reread.settled' }, 'reread-settled'],
            [404, { code: 'house.unknown' }, 'unknown-house'], [409, { code: 'house.archive' }, 'archive'], [423, { code: 'locked' }, 'locked'],
            [503, { code: 'research.busy' }, 'busy'], [507, { code: 'disk.full' }, 'full'], [500, { code: 'house.failed' }, 'unknown'],
        ] as const) {
            replies.push({ status, body: { error: reply.code, ...reply } });
            expect(await requestHouseReread(BASE, 'A0001', 'u1', { from: 1790, to: 1810 }, F)).toMatchObject({ ok: false, code });
        }
        const n = calls.length;
        for (const [from, to] of [[1810, 1790], [0, 5], [1790.5, 1800], [NaN, 1800], [1790, 10000]] as const) {
            expect(await requestHouseReread(BASE, 'A0001', 'u1', { from, to }, F)).toMatchObject({ ok: false, code: 'invalid' });
        }
        expect(await settleHouseContradiction(BASE, 'A0001', 'x1', true, F)).toMatchObject({ ok: false, code: 'invalid' });
        expect(await previewHouseReread(BASE, 'A0001', 'u1', FT)).toMatchObject({ ok: false, code: 'invalid' });
        expect(calls).toHaveLength(n);
    });

    it('a house\'s research extended: {house, dir}, the way the research took (both narrowed); refusals by their reasonCode', async () => {
        replies.push({ status: 200, body: { house: { ...DETAIL, window: { ...WINDOW, extending: { dir: 'past', status: 'queued', task: 'T0070' } } },
            task: 'T0070', made: true, head: HEAD_, parent: HEAD_ } });
        const r = await requestHouseExtend(BASE, 'belokamen|16', 'both', FT);
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/houses/extend`);
        expect(body()).toEqual({ house: 'belokamen|16', dir: 'both' });
        expect(r).toMatchObject({ ok: true, task: 'T0070', made: true, dir: 'past' });
        expect(houseCache(BASE).get('belokamen|16')?.window?.extending).toEqual({ dir: 'past', status: 'queued', task: 'T0070' });
        replies.push({ status: 200, body: { house: DETAIL, task: 'T0070', made: false, dir: 'future', head: HEAD_, parent: HEAD_ } });
        expect(await requestHouseExtend(BASE, 'A0001', 'future', FT)).toMatchObject({ ok: true, made: false, dir: 'future' });
        for (const [reasonCode, code] of [['house.unresearched', 'unresearched'], ['house.window.none', 'window-none'], ['house.town', 'town'], ['house.many', 'invalid']]) {
            replies.push({ status: 400, body: { error: 'house.body', code: 'house.body', reasonCode } });
            expect(await requestHouseExtend(BASE, 'A0001', 'past', FT)).toMatchObject({ ok: false, code, status: 400 });
        }
        replies.push({ status: 404, body: { error: 'house.unknown', code: 'house.unknown' } });
        expect(await requestHouseExtend(BASE, 'A0001', 'past', FT)).toMatchObject({ ok: false, code: 'unknown-house' });
        const n = calls.length;
        expect(await requestHouseExtend(BASE, 'A0001', 'sideways' as 'past', FT)).toMatchObject({ ok: false, code: 'invalid' });
        expect(await requestHouseExtend(BASE, 'A0001', 'past', ['house', 'house.window'])).toMatchObject({ ok: false, code: 'invalid' });
        expect(calls).toHaveLength(n);
    });

    it('a row linked to a person of the tree: {house, row, person, relation?}; 404 house.person.unknown apart from an unknown house', async () => {
        replies.push({ status: 200, body: { house: DETAIL, head: HEAD_, parent: HEAD_ } });
        const r = await linkHouseResident(BASE, 'belokamen|16', 'r1', 'P0009', 'sibling', FT);
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/houses/resident`);
        expect(body()).toEqual({ house: 'belokamen|16', row: 'r1', person: 'P0009', relation: 'sibling' });
        expect(r).toMatchObject({ ok: true, head: HEAD_ });
        expect(r.ok && r.house?.key).toBe('belokamen|16');
        replies.push({ status: 200, body: { house: DETAIL, head: HEAD_, parent: HEAD_ } });
        await linkHouseResident(BASE, 'A0001', 'h2', 'P0009', undefined, FT);
        expect(body(1)).toEqual({ house: 'A0001', row: 'h2', person: 'P0009' });
        replies.push({ status: 200, body: { house: DETAIL, head: HEAD_, parent: HEAD_ } });
        await linkHouseResident(BASE, 'A0001', 'h2', 'P0009', 'none', FT);
        expect(body(2)).toEqual({ house: 'A0001', row: 'h2', person: 'P0009', relation: 'none' });
        replies.push({ status: 404, body: { error: 'house.person.unknown', code: 'house.person.unknown' } });
        expect(await linkHouseResident(BASE, 'A0001', 'r1', 'P0009', 'sibling', FT)).toMatchObject({ ok: false, code: 'person-unknown', status: 404 });
        replies.push({ status: 404, body: { error: 'house.unknown', code: 'house.unknown' } });
        expect(await linkHouseResident(BASE, 'A0001', 'r1', 'P0009', 'sibling', FT)).toMatchObject({ ok: false, code: 'unknown-house' });
        replies.push({ status: 400, body: { error: 'house.body', code: 'house.body', reasonCode: 'house.row.linked' } });
        expect(await linkHouseResident(BASE, 'A0001', 'r1', 'P0009', 'sibling', FT)).toMatchObject({ ok: false, code: 'row-linked' });
        replies.push({ status: 400, body: { error: 'house.body', code: 'house.body', reasonCode: 'house.row.unknown' } });
        expect(await linkHouseResident(BASE, 'A0001', 'r9', 'P0009', 'sibling', FT)).toMatchObject({ ok: false, code: 'row-unknown' });
        // Not a person of the research (no P… yet), a wrong relation, no feature: nothing sent.
        const n = calls.length;
        expect(await linkHouseResident(BASE, 'A0001', 'r1', 'I0009', 'sibling', FT)).toMatchObject({ ok: false, code: 'invalid' });
        expect(await linkHouseResident(BASE, 'A0001', 'r1', 'P0009', 'cousin' as 'sibling', FT)).toMatchObject({ ok: false, code: 'invalid' });
        expect(await linkHouseResident(BASE, 'A0001', 'r1', 'P0009', 'sibling', ['house', 'house.family'])).toMatchObject({ ok: false, code: 'invalid' });
        expect(calls).toHaveLength(n);
    });

    it('spec 145 T36: a row\'s link and candidates read; unknown reasons and people without P… left out, five at most', () => {
        const cand = (n: number) => ({ person: `P00${10 + n}`, why: ['name'] });
        const h = sanitizeHouseResearch({ ...DETAIL,
            holders: [
                { ...MILL.holders[0], person: 'P0009', link: { by: 'research', at: '2026-12-21', why: ['town', 'name', 'moon', 'house'] }, candidates: [cand(0)] },
                { id: 'h2', name: 'Ctibor Prouzal', from: '1820', to: '1858', sources: ['S0001'], link: { by: 'user', why: [] },
                    candidates: [{ person: 'I0001', why: ['name'] }, { person: 'P0010', why: ['years', 'moon', 'spouse'] }, { person: 'P0010', why: [] }, ...[1, 2, 3, 4, 5].map(cand)] },
            ],
            residents: [{ ...MILL.residents[0], person: 'P0002', link: { by: 'agent', why: ['name'] } }] })!;
        expect(h.holders[0]).toMatchObject({ person: 'P0009', link: { by: 'research', at: '2026-12-21', why: ['name', 'house', 'town'] } });
        expect(h.holders[0]!.candidates).toBeUndefined();
        expect(h.holders[1]!.link).toBeUndefined();
        expect(h.holders[1]!.candidates!.map(c => c.person)).toEqual(['P0010', 'P0011', 'P0012', 'P0013', 'P0014']);
        expect(h.holders[1]!.candidates![0]!.why).toEqual(['spouse', 'years']);
        expect(h.residents[0]!.link).toBeUndefined();
    });

    it('spec 145 T36: a row is a person ({person, same: true}) and its link undone ({unlink: true}); only with house.residentSame', async () => {
        const SAME = [...FT, 'house.residentSame'];
        const okReply = { status: 200, body: { house: DETAIL, head: HEAD_, parent: HEAD_ } };
        replies.push(okReply);
        expect(await linkHouseSame(BASE, 'belokamen|16', 'r1', 'P0009', SAME)).toMatchObject({ ok: true, head: HEAD_ });
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/houses/resident`);
        expect(body()).toEqual({ house: 'belokamen|16', row: 'r1', person: 'P0009', same: true });
        replies.push(okReply);
        expect(await unlinkHouseRow(BASE, 'A0001', 'r1', SAME)).toMatchObject({ ok: true });
        expect(body(1)).toEqual({ house: 'A0001', row: 'r1', unlink: true });
        replies.push({ status: 400, body: { error: 'house.body', code: 'house.body', reasonCode: 'house.row.unlinked' } });
        expect(await unlinkHouseRow(BASE, 'A0001', 'r1', SAME)).toMatchObject({ ok: false, code: 'row-unlinked' });
        replies.push({ status: 404, body: { error: 'house.person.unknown', code: 'house.person.unknown' } });
        expect(await linkHouseSame(BASE, 'A0001', 'r1', 'P0009', SAME)).toMatchObject({ ok: false, code: 'person-unknown' });
        const n = calls.length;
        expect(await linkHouseSame(BASE, 'A0001', 'r1', 'I0009', SAME)).toMatchObject({ ok: false, code: 'invalid' });
        expect(await linkHouseSame(BASE, 'A0001', 'r1', 'P0009', FT)).toMatchObject({ ok: false, code: 'invalid' });
        expect(await unlinkHouseRow(BASE, 'A0001', 'r1', FT)).toMatchObject({ ok: false, code: 'invalid' });
        expect(calls).toHaveLength(n);
    });

    it('spec 145 T36: the rows a search linked by itself: counted in a write, a number in a preview, 0 from an older research', async () => {
        const EST = { minutes: 0, measured: false };
        const LINKS_ = [{ house: 'A0001', item: 'h2', person: 'P0010' }, { house: 'A0001', item: 'r1', person: 'P0011' }];
        replies.push({ status: 200, body: { hypotheses: [], links: LINKS_, tasks: [], skipped: [], estimate: EST } });
        expect(await requestHouseFamilyFind(BASE, 'A0001', FT)).toMatchObject({ ok: true, hypotheses: [], links: 2 });
        replies.push({ status: 200, body: { hypotheses: [], tasks: [], skipped: [], estimate: EST } });
        expect(await requestHouseFamilyFind(BASE, 'A0001', FT)).toMatchObject({ ok: true, links: 0 });
        replies.push({ status: 200, body: { preview: true, houses: ['A0001'], alive: [], skipped: [], hypotheses: 0, links: 3, tasks: 0, estimate: EST } });
        expect(await requestHousesMany(BASE, 'family', ['A0001'], FT, { preview: true })).toMatchObject({ ok: true, houses: ['A0001'], links: 3 });
        replies.push({ status: 200, body: { hypotheses: [], links: LINKS_, tasks: [], skipped: [], estimate: EST } });
        expect(await requestHousesMany(BASE, 'family', ['A0001'], FT)).toMatchObject({ ok: true, hypotheses: 0, links: 2 });
    });

    it('many houses\' family: {houses, find: true, check?, preview?}; the preview\'s count and the write\'s hypotheses', async () => {
        expect(houseManyFeature(FT, 'family')).toBe(true);
        expect(houseManyFeature(['house', 'house.familyCheck'], 'family')).toBe(false);
        replies.push({ status: 200, body: { preview: true, houses: ['A0001'], alive: [], skipped: [{ house: 'A0002', reasonCode: 'house.family.unresearched' }],
            hypotheses: 3, tasks: 1, estimate: { minutes: 15, measured: false } } });
        const p = await requestHousesMany(BASE, 'family', ['A0001', 'A0002'], FT, { preview: true, check: false, top: true });
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/houses/family`);
        expect(body()).toEqual({ houses: ['A0001', 'A0002'], find: true, check: false, preview: true });
        expect(p).toMatchObject({ ok: true, preview: true, hypotheses: 3, tasks: 1, skipped: [{ house: 'A0002', reasonCode: 'house.family.unresearched' }] });
        replies.push({ status: 200, body: { hypotheses: [{ house: 'A0001', hypothesis: 'H0020', item: 'r1' }, { house: 'A0001', hypothesis: 'H0021', item: 'h2' }],
            tasks: [{ house: 'A0001', task: 'T0080', made: true }], skipped: [], estimate: { minutes: 15, measured: false } } });
        const w = await requestHousesMany(BASE, 'family', ['A0001'], FT);
        expect(body(1)).toEqual({ houses: ['A0001'], find: true });
        expect(w).toMatchObject({ ok: true, preview: false, houses: ['A0001'], made: 1, hypotheses: 2,
            found: [{ house: 'A0001', hypothesis: 'H0020', item: 'r1' }, { house: 'A0001', hypothesis: 'H0021', item: 'h2' }] });
        // The other kinds carry no count of hypotheses.
        expect(houseManyReply('story', 200, { tasks: [], hypotheses: 4 }, FT)).not.toHaveProperty('hypotheses');
    });

    it('many houses extended: {houses, dir, top?}; without a way nothing sent', async () => {
        expect(houseManyFeature(FT, 'extend')).toBe(true);
        replies.push({ status: 200, body: { tasks: [{ house: 'A0001', task: 'T0090', dir: 'past', made: true }, { house: 'A0002', task: 'T0091', dir: 'past', made: false }],
            skipped: [{ house: 'A0003', reasonCode: 'house.window.none' }], estimate: { minutes: 30, measured: false } } });
        const r = await requestHousesMany(BASE, 'extend', ['A0001', 'A0002', 'A0003'], FT, { dir: 'past', top: false, check: false });
        expect(calls[0]!.url.split('?')[0]).toBe(`${BASE}/houses/extend`);
        expect(body()).toEqual({ houses: ['A0001', 'A0002', 'A0003'], dir: 'past', top: false });
        expect(r).toMatchObject({ ok: true, houses: ['A0001'], alive: ['A0002'], made: 1, skipped: [{ house: 'A0003', reasonCode: 'house.window.none' }] });
        expect(r).not.toHaveProperty('hypotheses');
        expect(await requestHousesMany(BASE, 'extend', ['A0001'], FT)).toMatchObject({ ok: false, code: 'invalid' });
        expect(await requestHousesMany(BASE, 'extend', ['A0001'], ['house', 'house.window'], { dir: 'past' })).toMatchObject({ ok: false, code: 'invalid' });
        expect(calls).toHaveLength(1);
    });
});

// ==================== Spec 209: the sources of regions ====================

describe('spec 209: the regions of the houses', () => {
    const F = ['house', 'house.regions'];
    const BOHEMIA = { key: 'cz-bohemia', name: 'Čechy', houses: 12, towns: 4, state: 'found', base: 'list', at: '2026-01-03' };
    const GALICIA = { key: 'pl-galicia', name: 'Halič', houses: 3, towns: 1, state: 'none', base: 'guide' };
    const REGIONS = { rev: REV, items: [BOHEMIA, GALICIA], unknown: { houses: 2, towns: 1 }, estimate: { minutes: 20, measured: false } };
    const status = (regions: unknown) => sanitizeLiveHouses({ ...STATUS_HOUSES, regions })!.regions;

    it('reads the regions, drops a bad item and not the block, cuts a long name between characters', () => {
        expect(status(REGIONS)).toEqual(REGIONS);
        expect(status({ ...REGIONS, items: [{ ...BOHEMIA, state: 'lost' }, { ...BOHEMIA, key: '' }, null, GALICIA, GALICIA] })!.items).toEqual([GALICIA]);
        expect(status({ ...REGIONS, items: [{ ...BOHEMIA, name: '🏠'.repeat(90) }] })!.items[0]!.name).toBe('🏠'.repeat(80));
        expect(status({ ...REGIONS, items: Array.from({ length: 250 }, (_, i) => ({ ...GALICIA, key: `r-${i}` })) })!.items).toHaveLength(200);
        expect(status({ ...REGIONS, items: [{ ...BOHEMIA, at: 'yesterday', refreshing: true, failed: 'yes' }] })!.items[0])
            .toEqual({ key: 'cz-bohemia', name: 'Čechy', houses: 12, towns: 4, state: 'found', base: 'list', refreshing: true });
    });

    it('not said or not readable: no regions, the rest of the state stays; a price only when measured', () => {
        expect(sanitizeLiveHouses(STATUS_HOUSES)).not.toHaveProperty('regions');
        expect(sanitizeLiveHouses({ ...STATUS_HOUSES, regions: { items: [] } })).toMatchObject({ rev: REV });
        expect(status({ items: [] })).toBeUndefined();
        expect(status({ ...REGIONS, estimate: { minutes: 25, usd: 0.7, measured: false } })!.estimate).toEqual({ minutes: 25, measured: false });
        expect(status({ ...REGIONS, estimate: { minutes: 25, usd: 0.7, measured: true } })!.estimate).toEqual({ minutes: 25, usd: 0.7, measured: true });
        expect(status({ ...REGIONS, estimate: undefined })!.estimate).toEqual({ minutes: 20, measured: false });
    });

    it('a reply: what was queued, what had its task already, the state kept now', () => {
        expect(houseRegionsReply(200, { queued: ['pl-galicia'], alive: ['cz-bohemia'], regions: REGIONS, head: HEAD, parent: PARENT }, F))
            .toEqual({ ok: true, queued: ['pl-galicia'], alive: ['cz-bohemia'], regions: REGIONS, head: HEAD, parent: PARENT });
    });

    it('a refusal: gone regions by their keys, a newer Strom Research, another session, an archive', () => {
        expect(houseRegionsReply(400, { code: 'house.body', reasonCode: 'region.unknown', regions: ['pl-galicia'] }, F))
            .toMatchObject({ ok: false, code: 'region-unknown', gone: ['pl-galicia'] });
        for (const reasonCode of ['tree.newer', 'tree.newer.beta', 'tree.newer.backup']) {
            expect(houseRegionsReply(423, { code: 'locked', reasonCode }, F), reasonCode).toMatchObject({ code: 'newer', gone: [] });
        }
        for (const reasonCode of [undefined, 'tree.newest', 'session']) expect(houseRegionsReply(423, { code: 'locked', reasonCode }, F)).toMatchObject({ code: 'locked' });
        expect(houseRegionsReply(400, { code: 'house.body' }, F)).toMatchObject({ code: 'invalid' });
        expect(houseRegionsReply(409, { code: 'house.archive' }, F)).toMatchObject({ code: 'archive' });
        expect(houseRegionsReply(503, { code: 'research.busy' }, F)).toMatchObject({ code: 'busy' });
    });

    it('asks only for the keys chosen, and nothing without the feature or a key', async () => {
        expect(await requestHouseRegions(BASE, ['cz-bohemia'], ['house'])).toMatchObject({ ok: false, code: 'invalid' });
        expect(await requestHouseRegions(BASE, [], F)).toMatchObject({ ok: false, code: 'invalid' });
        replies.push({ status: 200, body: { queued: ['pl-galicia'], alive: [], regions: REGIONS, head: HEAD, parent: PARENT } });
        expect(await requestHouseRegions(BASE, ['pl-galicia', 'pl-galicia'], F)).toMatchObject({ ok: true, queued: ['pl-galicia'] });
        expect(calls[calls.length - 1]!.url).toContain('/houses/regions');
        expect(JSON.parse(String(calls[calls.length - 1]!.init?.body))).toEqual({ regions: ['pl-galicia'] });
    });
});
