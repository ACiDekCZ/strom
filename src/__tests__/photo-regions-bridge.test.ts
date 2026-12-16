/**
 * Frames on the research's pictures over the bridge (spec 188, ZADANI_VYZKUM oblasti-na-fotce): the features,
 * `POST /material/regions` (the whole list on its version, 409 material.regions-changed → the same action applied
 * on the research's list and sent once more), `POST /material/regions/find` (one picture, many, the preview),
 * `POST /settings/regions` and `/status.regions`. A fake bridge; invented data.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
    findMaterialRegions, matRegions, matRegionsAuto, matRegionsFind, saveMaterialRegions, writeMaterialRegions,
    MATERIAL_LIST_FEATURE, MATERIAL_REGIONS_FEATURE, MATERIAL_REGIONS_FIND_FEATURE, type MaterialRegion,
} from '../materials.js';
import { REGIONS_AUTO_FEATURE, sanitizeLiveStatus, sanitizeRegionsSetting } from '../research-link.js';
import { postBridgeRegionsAuto, regionsAutoReply } from '../history-bridge.js';

const BASE = 'http://127.0.0.1:5998/0123456789abcdef0123456789abcdef';
const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const PARENT = '0f1e2d3c4b5a69788796a5b4c3d2e1f001234567';
const SHA = 'b'.repeat(64);

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

function fakeFetch(answers: [number, unknown][]) {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const impl = async (url: string, init?: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init?.body ?? 'null')) });
        const next = answers.shift();
        if (!next) throw new TypeError('Failed to fetch');
        return new Response(JSON.stringify(next[1]), { status: next[0], headers: { 'Content-Type': 'application/json' } });
    };
    return { calls, impl: impl as unknown as typeof fetch };
}

const frame = (id: string, over: Partial<MaterialRegion> = {}): MaterialRegion =>
    ({ id, x: 0.1, y: 0.2, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed', ...over });
const file = (over: Record<string, unknown> = {}) => ({ id: 'I0007', sha: SHA, name: 'rodina-1931.jpg', mime: 'image/jpeg', persons: ['P0001'], ...over });

describe('features', () => {
    const env = (...features: string[]) => ({ linked: true, onComputer: true, bridgeUp: true, features: [MATERIAL_LIST_FEATURE, ...features] });
    it('frames with material.regions; finding with material.regions.find; the setting with regions.auto', () => {
        expect(matRegions(env())).toBe(false);
        expect(matRegions(env(MATERIAL_REGIONS_FEATURE))).toBe(true);
        expect(matRegionsFind(env(MATERIAL_REGIONS_FEATURE))).toBe(false);
        expect(matRegionsFind(env(MATERIAL_REGIONS_FIND_FEATURE))).toBe(false);
        expect(matRegionsFind(env(MATERIAL_REGIONS_FEATURE, MATERIAL_REGIONS_FIND_FEATURE))).toBe(true);
        expect(matRegionsAuto(env(MATERIAL_REGIONS_FEATURE, MATERIAL_REGIONS_FIND_FEATURE))).toBe(false);
        expect(matRegionsAuto(env(MATERIAL_REGIONS_FEATURE, MATERIAL_REGIONS_FIND_FEATURE, REGIONS_AUTO_FEATURE))).toBe(true);
        expect(matRegions({ ...env(MATERIAL_REGIONS_FEATURE), onComputer: false })).toBe(false);
    });
});

describe('POST /material/regions', () => {
    it('sends {id, regions, base} and reads the answer', async () => {
        const f = fakeFetch([[200, {
            files: [file({ regions: [frame('r1', { personId: 'P0001' })], regionsVersion: '0123456789ab' })],
            changed: true, assigned: ['P0001', 'bad'], people: { P0001: 'Jan Prouzal (1901–1975)' }, head: HEAD, parent: PARENT,
        }]]);
        const res = await writeMaterialRegions(BASE, { id: 'I0007', regions: [frame('r1', { personId: 'P0001' })], base: '' }, { fetchImpl: f.impl });
        expect(f.calls[0].url.split('?')[0]).toBe(`${BASE}/material/regions`);
        expect(f.calls[0].body).toEqual({ id: 'I0007', regions: [frame('r1', { personId: 'P0001' })], base: '' });
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        expect(res.value).toMatchObject({ changed: true, assigned: ['P0001'], head: HEAD, parent: PARENT });
        expect(res.value.files[0].regionsVersion).toBe('0123456789ab');
    });
    it('the same list again: changed false', async () => {
        const f = fakeFetch([[200, { files: [file()], changed: false, assigned: [], people: {}, head: HEAD }]]);
        const res = await writeMaterialRegions(BASE, { id: 'I0007', regions: [], base: 'abc' }, { fetchImpl: f.impl });
        expect(res.ok && res.value.changed).toBe(false);
    });
    it('a wrong body is never sent', async () => {
        const f = fakeFetch([]);
        expect((await writeMaterialRegions(BASE, { id: 'bogus', regions: [], base: '' }, { fetchImpl: f.impl })).ok).toBe(false);
        expect(f.calls).toHaveLength(0);
    });
    it('refusals: the research\'s codes as the app\'s kinds', async () => {
        const one = async (status: number, body: unknown) => {
            const f = fakeFetch([[status, body]]);
            const res = await writeMaterialRegions(BASE, { id: 'I0007', regions: [], base: '' }, { fetchImpl: f.impl, retryDelaysMs: [] });
            return res.ok ? null : res.error;
        };
        expect(await one(400, { code: 'material.body', error: 'x', params: { index: 2 } })).toMatchObject({ kind: 'body', params: { index: 2 } });
        expect(await one(400, { code: 'material.not-image' })).toMatchObject({ kind: 'type' });
        expect(await one(404, { code: 'material.file' })).toMatchObject({ kind: 'file' });
        expect(await one(404, { code: 'material.person', params: { id: 'P0009' } })).toMatchObject({ kind: 'person' });
        expect(await one(404, { code: 'material.house', params: { id: 'A0016' } })).toMatchObject({ kind: 'house' });
        expect(await one(403, { code: 'material.readonly' })).toMatchObject({ kind: 'readonly' });
        expect(await one(409, { code: 'material.regions-changed', regions: [frame('r9')], regionsVersion: 'ffffffffffff' }))
            .toMatchObject({ kind: 'changed', regions: { regions: [frame('r9')], regionsVersion: 'ffffffffffff' } });
    });
    it('busy is waited out quietly; a changed list is never asked again quietly', async () => {
        const f = fakeFetch([[409, { code: 'material.busy' }], [200, { files: [], changed: true, assigned: [], people: {}, head: HEAD }]]);
        const res = await writeMaterialRegions(BASE, { id: 'I0007', regions: [], base: '' }, { fetchImpl: f.impl, sleep: async () => {} });
        expect(res.ok).toBe(true);
        expect(f.calls).toHaveLength(2);
        const g = fakeFetch([[409, { code: 'material.regions-changed', regions: [], regionsVersion: '' }]]);
        await writeMaterialRegions(BASE, { id: 'I0007', regions: [], base: 'x' }, { fetchImpl: g.impl, sleep: async () => {} });
        expect(g.calls).toHaveLength(1);
    });
});

describe('saveMaterialRegions: one action applied again after 409 material.regions-changed', () => {
    const before = [frame('r1', { personId: 'P0001' })];
    const proposal = frame('ra1', { by: 'agent', state: 'proposal', confidence: 'high', x: 0.6 });
    const theirs = [...before, proposal];

    it('an added frame: sent again on the research\'s list and version', async () => {
        const added = [...before, frame('r2', { x: 0.3 })];
        const f = fakeFetch([
            [409, { code: 'material.regions-changed', error: 'Changed.', regions: theirs, regionsVersion: 'aaaaaaaaaaaa' }],
            [200, { files: [file()], changed: true, assigned: [], people: {}, head: HEAD }],
        ]);
        const res = await saveMaterialRegions(BASE, { id: 'I0007', base: '111111111111', before, after: added }, { fetchImpl: f.impl });
        expect(res.ok).toBe(true);
        expect(f.calls).toHaveLength(2);
        expect(f.calls[0].body).toMatchObject({ base: '111111111111', regions: added });
        expect(f.calls[1].body).toEqual({ id: 'I0007', base: 'aaaaaaaaaaaa', regions: [...theirs, frame('r2', { x: 0.3 })] });
    });
    it('a changed and a deleted frame', async () => {
        const two = [...before, frame('r2', { x: 0.3 })];
        const after = [frame('r1', { personId: 'P0002' })];
        const f = fakeFetch([
            [409, { code: 'material.regions-changed', regions: [...two, proposal], regionsVersion: 'bbbbbbbbbbbb' }],
            [200, { files: [], changed: true, assigned: ['P0002'], people: {}, head: HEAD }],
        ]);
        const res = await saveMaterialRegions(BASE, { id: 'I0007', base: '1', before: two, after }, { fetchImpl: f.impl });
        expect(res.ok && res.value.assigned).toEqual(['P0002']);
        expect(f.calls[1].body.regions).toEqual([frame('r1', { personId: 'P0002' }), proposal]);
    });
    it('a second change is the error (the person tries again)', async () => {
        const changed = [409, { code: 'material.regions-changed', regions: theirs, regionsVersion: 'cccccccccccc' }] as [number, unknown];
        const f = fakeFetch([changed, changed]);
        const res = await saveMaterialRegions(BASE, { id: 'I0007', base: '1', before, after: [] }, { fetchImpl: f.impl });
        expect(res.ok).toBe(false);
        expect(!res.ok && res.error.kind).toBe('changed');
        expect(f.calls).toHaveLength(2);
    });
});

describe('POST /material/regions/find', () => {
    it('one picture on top of the queue: the tasks and the files with their regionsFind', async () => {
        const f = fakeFetch([[200, {
            photos: 1, skipped: {}, tasks: ['T0042'], head: HEAD, parent: PARENT,
            files: [file({ regionsFind: { task: 'T0042', state: 'queued', ahead: 0, at: '2026-12-16T10:00:00Z' } })],
        }]]);
        const res = await findMaterialRegions(BASE, { ids: ['I0007'], top: true, replaceProposals: true }, { fetchImpl: f.impl });
        expect(f.calls[0].url.split('?')[0]).toBe(`${BASE}/material/regions/find`);
        expect(f.calls[0].body).toEqual({ ids: ['I0007'], replaceProposals: true, top: true, preview: false });
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        expect(res.value).toMatchObject({ preview: false, photos: 1, tasks: ['T0042'], taskCount: 1, head: HEAD });
        expect(res.value.files[0].regionsFind).toMatchObject({ task: 'T0042', state: 'queued', ahead: 0 });
    });
    it('a preview of many: what is skipped, the tasks to come and the estimate (a price only once measured)', async () => {
        const f = fakeFetch([
            [200, { preview: true, photos: 40, skipped: { has: 3, small: 2, nope: 'x' }, tasks: 5, estimate: { minutes: 25, usd: 1.5, measured: false } }],
            [200, { preview: true, photos: 40, skipped: {}, tasks: 5, estimate: { minutes: 25, usd: 1.5, measured: true } }],
        ]);
        const ids = Array.from({ length: 45 }, (_, i) => `I${String(i + 1).padStart(4, '0')}`);
        const res = await findMaterialRegions(BASE, { ids, preview: true }, { fetchImpl: f.impl });
        expect(res.ok && res.value).toMatchObject({ preview: true, photos: 40, skipped: { has: 3, small: 2 }, tasks: [], taskCount: 5, estimate: { minutes: 25, measured: false } });
        expect(res.ok && res.value.estimate).not.toHaveProperty('usd');
        const measured = await findMaterialRegions(BASE, { ids, preview: true }, { fetchImpl: f.impl });
        expect(measured.ok && measured.value.estimate).toEqual({ minutes: 25, usd: 1.5, measured: true });
    });
    it('1–100 valid pictures only; 403 task.agent: no agent', async () => {
        const f = fakeFetch([[403, { code: 'task.agent', error: 'No agent.' }]]);
        expect((await findMaterialRegions(BASE, { ids: [] }, { fetchImpl: f.impl })).ok).toBe(false);
        expect((await findMaterialRegions(BASE, { ids: Array.from({ length: 101 }, (_, i) => `I${i + 1}`) }, { fetchImpl: f.impl })).ok).toBe(false);
        expect(f.calls).toHaveLength(0);
        const res = await findMaterialRegions(BASE, { ids: ['I0007'] }, { fetchImpl: f.impl });
        expect(!res.ok && res.error.kind).toBe('agent');
    });
});

describe('/status.regions and POST /settings/regions', () => {
    const status = (features: string[], regions?: unknown) =>
        sanitizeLiveStatus({ tree: { id: 'R1' }, features, ...(regions !== undefined ? { regions } : {}) })!;
    it('read only with regions.auto; missing or broken: not said', () => {
        expect(status([REGIONS_AUTO_FEATURE], { auto: true }).regions).toEqual({ auto: true });
        expect(status([REGIONS_AUTO_FEATURE], { auto: false }).regions).toEqual({ auto: false });
        expect('regions' in status([], { auto: true })).toBe(false);
        expect('regions' in status([REGIONS_AUTO_FEATURE], { auto: 'on' })).toBe(false);
        expect(sanitizeRegionsSetting(null)).toBeNull();
    });
    it('the reply: the setting kept and its commit; the refusals as the intake\'s', () => {
        expect(regionsAutoReply(200, { regions: { auto: true }, head: HEAD, parent: PARENT }, [REGIONS_AUTO_FEATURE]))
            .toEqual({ ok: true, regions: { auto: true }, head: HEAD, parent: PARENT });
        const r = (s: number, code: string) => regionsAutoReply(s, { error: 'Said by the research.', code }, [REGIONS_AUTO_FEATURE]);
        expect(r(400, 'regions.body')).toMatchObject({ ok: false, code: 'invalid' });
        expect(r(409, 'regions.archive')).toMatchObject({ ok: false, code: 'archive' });
        expect(r(403, 'task.agent')).toMatchObject({ ok: false, code: 'archive' });
        expect(r(503, 'research.busy')).toMatchObject({ ok: false, code: 'busy' });
        expect(r(500, 'regions.failed')).toMatchObject({ ok: false, code: 'unknown', reason: 'Said by the research.' });
    });
    it('the write: its path and exactly {"auto": bool}', async () => {
        const f = vi.fn(async () => new Response(JSON.stringify({ regions: { auto: true }, head: HEAD, parent: PARENT }), { status: 200 }));
        vi.stubGlobal('fetch', f);
        expect(await postBridgeRegionsAuto(BASE, true, [REGIONS_AUTO_FEATURE])).toEqual({ ok: true, regions: { auto: true }, head: HEAD, parent: PARENT });
        const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
        expect(url.split('?')[0]).toBe(`${BASE}/settings/regions`);
        expect(String(init.body)).toBe('{"auto":true}');
    });
});
