/**
 * Many files' details and people in one write (1224, `material.save`): what is
 * sent, each file's own result, a refusal of the whole, the very same write
 * (its `op`) again after a lost connection, and the gate.
 */

import { describe, it, expect } from 'vitest';
import { MATERIAL_SAVE_FEATURE, materialCaps, noteSave, planSaves, saveChunks, saveMaterials, type MaterialEnv, type SaveItem } from '../materials.js';

const BASE = 'http://127.0.0.1:4000/tok';
const OP = '3f0c0000-0000-4000-a000-000000000001';
const HEAD = 'a'.repeat(40);
const ITEMS: SaveItem[] = [{ id: 'I0001', title: 'Svatba', date: '1932', add: ['P0012', 'P0040'] }, { id: 'I0002', add: ['P0007'] }, { id: 'I0003', kind: '' }];

/** Answers in turn; 'lost': the connection drops. */
function bridge(answers: Array<[number, unknown, string?] | 'lost'>) {
    const bodies: Array<Record<string, unknown>> = [];
    const waits: number[] = [];
    let i = 0;
    return { bodies, waits, opts: {
        sleep: async (ms: number) => { waits.push(ms); },
        fetchImpl: async (url: string, init?: RequestInit) => {
            expect(url).toContain('/material/save');
            bodies.push(JSON.parse(String(init?.body)));
            const a = answers[Math.min(i++, answers.length - 1)];
            if (a === 'lost') throw new TypeError('Failed to fetch');
            return new Response(JSON.stringify(a[1]), { status: a[0], headers: a[2] ? { 'Retry-After': a[2] } : {} });
        },
    } };
}

const DONE = { op: OP, head: HEAD, parent: 'b'.repeat(40), files: [], people: {}, results: [
    { id: 'I0002', ok: false, code: 'material.person', error: 'the research has no person P0007', params: { id: 'P0007' } },
    { id: 'I0001', ok: true, changed: true, was: { title: 'IMG_1', date: '' }, added: ['P0012', 'bogus'], removed: [] },
] };

describe('POST /material/save', () => {
    it('sends every file once and reads what came of each, in the order sent; a file not answered is not written', async () => {
        const b = bridge([[200, DONE]]);
        const res = await saveMaterials(BASE, OP, ITEMS, b.opts);
        expect(b.bodies).toEqual([{ op: OP, items: ITEMS }]);
        if (!res.ok) throw new Error('refused');
        expect(res.value.results).toEqual([
            { id: 'I0001', ok: true, changed: true, was: { title: 'IMG_1', date: '' }, added: ['P0012'], removed: [] },
            { id: 'I0002', ok: false, code: 'material.person', said: 'the research has no person P0007', params: { id: 'P0007' } },
            { id: 'I0003', ok: false, code: '' },
        ]);
        expect(res.value.head).toBe(HEAD);
    });

    it('a lost connection: the very same write again; still lost: down', async () => {
        const b = bridge(['lost', [200, { ...DONE, again: true }]]);
        expect((await saveMaterials(BASE, OP, ITEMS, b.opts)).ok).toBe(true);
        expect(b.bodies[1]).toEqual(b.bodies[0]);
        const c = bridge(['lost']);
        expect(await saveMaterials(BASE, OP, ITEMS, c.opts)).toMatchObject({ ok: false, error: { kind: 'down' } });
        expect(c.bodies.map(x => x.op)).toEqual([OP, OP, OP]);
    });

    it('busy is asked again after what it says; the id used for another content and a refusal are not', async () => {
        const b = bridge([[409, { code: 'material.busy' }, '2'], [200, DONE]]);
        expect((await saveMaterials(BASE, OP, ITEMS, b.opts)).ok).toBe(true);
        expect(b.waits).toEqual([2000]);
        for (const [status, code, kind] of [[409, 'material.op', 'body'], [403, 'material.readonly', 'readonly'], [400, 'material.body', 'body']] as const) {
            const c = bridge([[status, { code }]]);
            expect(await saveMaterials(BASE, OP, ITEMS, c.opts)).toMatchObject({ ok: false, error: { kind, status } });
            expect(c.bodies).toHaveLength(1);
        }
        const full = bridge([[507, { code: 'disk.full', error: 'The disk is full.' }]]);
        expect((await saveMaterials(BASE, OP, ITEMS, full.opts)).ok).toBe(false);
        expect(full.bodies).toHaveLength(1);
    });

    it('nothing wrong is sent: no file, a file twice, nothing to write, a bad person', async () => {
        const b = bridge([[200, DONE]]);
        for (const bad of [[], [ITEMS[0], ITEMS[0]], [{ id: 'I0001' }], [{ id: 'I0001', add: ['X1'] }]]) expect((await saveMaterials(BASE, OP, bad, b.opts)).ok).toBe(false);
        expect(b.bodies).toEqual([]);
    });
});

describe('the writes of an acceptance', () => {
    it('at most 500 files each, a file once in one, nothing left out', () => {
        const many = Array.from({ length: 1001 }, (_, i): SaveItem => ({ id: `I${i + 1}`, title: 'x' }));
        expect(saveChunks(many).map(c => c.length)).toEqual([500, 500, 1]);
        expect(saveChunks([ITEMS[0], ITEMS[1], { id: 'I0001', title: 'y' }]).map(c => c.map(i => i.id))).toEqual([['I0001', 'I0002'], ['I0001']]);
    });

    it('one without an answer goes again with its id, what is new beside it on its own; answered: a new id', () => {
        const R = 'r-unanswered';
        const [first] = planSaves(R, ITEMS.slice(0, 2), 1000);
        expect(first.op).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
        noteSave(R, first, { kind: 'down', status: 0 });
        const again = planSaves(R, ITEMS, 2000);
        expect(again.map(s => s.items.map(i => i.id))).toEqual([['I0001', 'I0002'], ['I0003']]);
        expect(again[0].op).toBe(first.op);
        expect(again[1].op).not.toBe(first.op);
        // Changed meanwhile, another research, a day later: a write of its own.
        expect(planSaves(R, [{ ...ITEMS[0], title: 'Jiný' }, ITEMS[1]], 2000)[0].op).not.toBe(first.op);
        expect(planSaves('r-other', ITEMS.slice(0, 2), 2000)[0].op).not.toBe(first.op);
        expect(planSaves(R, ITEMS.slice(0, 2), 1000 + 24 * 3600_000)[0].op).not.toBe(first.op);
        noteSave(R, first, null);
        expect(planSaves(R, ITEMS.slice(0, 2), 2000)[0].op).not.toBe(first.op);
    });

    it('only with the feature beside edit and assign', () => {
        const env = (features: string[]): MaterialEnv => ({ linked: true, onComputer: true, bridgeUp: true, features });
        const all = ['material.list', 'material.assign', 'material.edit', MATERIAL_SAVE_FEATURE];
        expect(materialCaps(env(all)).save).toBe(true);
        for (const without of all) expect(materialCaps(env(all.filter(f => f !== without))).save).toBeUndefined();
    });
});
