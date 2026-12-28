/** The requests of a task handed over (spec 201 A0) against the fake bridge: reads, a person's actions only sealed, refusals. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fx from './fixtures/task-handover.json';
import { answerHandover, handoverFake, type HandoverFake } from './helpers/handover-fake.js';
import type { HereInner, HereTunnelResult } from '../research-here.js';

const tunnel = vi.hoisted(() => ({ answer: null as null | ((inner: { m: string; p: string; b?: unknown }) => unknown) }));
vi.mock('../research-here.js', async (load) => ({
    ...await load<typeof import('../research-here.js')>(),
    hereTunnel: async (_base: string, _id: string, inner: HereInner): Promise<HereTunnelResult> => tunnel.answer!(inner) as HereTunnelResult,
}));

import * as B from '../task-handover-bridge.js';
import { HANDOVER_ACTIONS, HANDOVER_DEVICE_ACTIONS, type HandoverAction } from '../task-handover.js';

const BASE = 'http://127.0.0.1:47321/0123456789abcdef';
const SHA = fx.file.file;
const HERE = { mode: 'here', base: BASE, researchId: 'r1' } as const;
const DEVICE = { mode: 'device', base: BASE } as const;
const ASK = fx.hand.ask;
let fake: HandoverFake;
let plain: { method: string; path: string; headers: Record<string, string> }[];

const BODIES: { [A in HandoverAction]: B.HandoverBodies[A] } = {
    hand: { tasks: ['T0042'], to: { kind: 'person', name: 'Karel Ukázkový' }, with: ['M0031'], without: [], drop: ['0c9e41aa7f526bd8'], aboutLiving: ['T0042'], expect: { bytes: 13338636, texts: 14 } },
    again: { handover: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54', tasks: ['T0042'], to: { kind: 'computer', name: '' }, expect: { bytes: 1, texts: 0 } },
    'take-back': { handover: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54' }, 'hand-again': { handover: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54' }, snooze: { handover: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54' }, reveal: { handover: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54' },
    open: { file: SHA }, return: { tasks: [{ id: 'T0042', done: false, left: ' Chybí matrika oddaných 1861–1870. ' }], state: fx.returnPreview.state },
    accept: { file: SHA, base: fx.plan.base, take: ['c3e18a5f7d02'], same: { '5d94b0e6a1c7': 'same' } }, undo: { result: '51aa7c3e-08d2-4f6b-9b17-e4c0a2d85f63' },
};

beforeEach(() => {
    fake = handoverFake(fx);
    plain = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const u = new URL(url);
        const path = u.pathname.split('/').slice(2).join('/');
        plain.push({ method: init.method!, path, headers: init.headers as Record<string, string> });
        // The device's gateway seals what goes through it; the bridge itself takes nothing unsealed.
        const r = answerHandover(fake, { method: init.method!, path, query: u.searchParams, body: typeof init.body === 'string' ? JSON.parse(init.body) : null, sealed: path.startsWith('device/') });
        return new Response(JSON.stringify(r?.body ?? { error: 'Not found.' }), { status: r?.status ?? 404, headers: { 'content-type': 'application/json' } });
    });
    tunnel.answer = inner => {
        const r = answerHandover(fake, { method: inner.m, path: inner.p, body: inner.b, sealed: true });
        return { ok: true, status: r?.status ?? 404, json: r?.body ?? null };
    };
});
afterEach(() => { vi.unstubAllGlobals(); });

/** Every read, for the answers that are the same for all. */
const READS: [string, () => Promise<B.HandoverAnswer<unknown>>][] = [
    ['preview', () => B.readHandoverPreview(BASE, { tasks: ['T0042'], to: 'person' })],
    ['texts', () => B.readHandoverTexts(BASE, 'T0042', 'person')],
    ['job', () => B.readHandoverJob(BASE, 'ho-1')],
    ['file', () => B.readHandoverFile(BASE, SHA)],
    ['return', () => B.readHandoverReturn(BASE, ['T0042'])],
    ['plan', () => B.readHandoverPlan(BASE, SHA)],
    ['plan more', () => B.readHandoverPlanMore(BASE, SHA, 'c81f02d9', 200)],
    ['result', () => B.readHandoverResult(BASE, '51aa7c3e-08d2-4f6b-9b17-e4c0a2d85f63')],
    ['undo', () => B.readHandoverUndo(BASE, 'T0042')],
    ['review', () => B.readHandoverReview(BASE, SHA)],
];

describe('reading', () => {
    it('the preview asks exactly what was chosen; an answer to an older question is not used', async () => {
        const r = await B.readHandoverPreview(BASE, { tasks: ['T0042'], to: 'person', with: ['M0012', 'I0003'], without: ['M0007'], drop: ['0c9e41aa7f526bd8'], seq: 8 });
        expect(r.ok && r.value.seq).toBe(8);
        expect(Object.fromEntries(new URLSearchParams(fake.asked[0]!.query))).toMatchObject({ task: 'T0042', to: 'person', with: 'M0012,I0003', without: 'M0007', drop: '0c9e41aa7f526bd8', seq: '8' });
        fake.replies['GET handover/preview'] = { status: 200, body: { ...fx.preview, seq: 7 } };
        expect(await B.readHandoverPreview(BASE, { tasks: ['T0042'], to: 'person', seq: 9 })).toMatchObject({ ok: false, refused: { code: 'unreadable' } });
        delete fake.replies['GET handover/preview'];
        const many = await B.readHandoverPreview(BASE, { tasks: ['T0042', 'T0045', 'T0047'], to: 'computer' });
        expect(many.ok && many.value.tasks.length).toBe(3);
        expect((await B.readHandoverPreview(BASE, { line: 'G0003', to: 'person' })).ok).toBe(true);
    });

    it('a task handed over: refused without its handover, its preview with it', async () => {
        const handover = '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54';
        fake.handed = { T0042: handover };
        expect(await B.readHandoverPreview(BASE, { tasks: ['T0042'], to: 'person', seq: 1 })).toMatchObject({ ok: true, value: { can: false, refusal: { code: 'task.handed' } } });
        expect(await B.readHandoverPreview(BASE, { tasks: ['T0042'], to: 'person', again: handover, seq: 2 })).toMatchObject({ ok: true, value: { can: true, bytes: fx.preview.bytes } });
        expect(new URLSearchParams(fake.asked[1]!.query).get('again')).toBe(handover);
        const asked = fake.asked.length;
        expect((await B.readHandoverPreview(BASE, { tasks: ['T0042'], to: 'person', again: 'a b' })).ok).toBe(false);
        expect(fake.asked.length).toBe(asked);
    });

    it('a file put aside, what is in it, its plan and more of it', async () => {
        expect(await B.readHandoverFile(BASE, SHA)).toMatchObject({ ok: false, refused: { code: 'handover.file-gone' } });
        expect(await B.putHandoverFile(BASE, new Blob(['x']), SHA, 'T0042 výsledek.zip')).toEqual({ ok: true, value: { file: SHA } });
        expect(plain[1]!.headers['X-Strom-Name']).toBe(encodeURIComponent('T0042 výsledek.zip'));
        expect((await B.putHandoverFile(BASE, new Blob(['x']), SHA, `${'a'.repeat(199)}😀\ud800`)).ok).toBe(true);
        expect(await B.readHandoverFile(BASE, SHA)).toMatchObject({ ok: true, value: { kind: 'result', research: { here: true } } });
        expect(await B.readHandoverPlan(BASE, SHA)).toMatchObject({ ok: true, value: { base: 'c81f02d9' } });
        expect(await B.readHandoverPlanMore(BASE, SHA, 'c81f02d9', 200)).toMatchObject({ ok: true, value: { new: [{ key: 'b60c4f8821de' }], next: null } });
        fake.replies[`GET handover/files/${SHA}/plan/new`] = { status: 200, body: { new: [], next: 200 } };
        expect(await B.readHandoverPlanMore(BASE, SHA, 'c81f02d9', 200)).toMatchObject({ value: { next: null } });
        expect(B.handoverScanUrl(BASE, SHA, 'M-1')).toBe(`${BASE}/handover/files/${SHA}/scan/M-1`);
        expect(B.handoverScanUrl(BASE, SHA, '../x')).toBe('');
        expect(await B.readHandoverReview(BASE, SHA)).toMatchObject({ value: { state: 'idle', proposals: [] } });
        expect(await B.startHandoverReview(BASE, SHA, 'c81f02d9')).toEqual({ ok: true, value: true });
        fake.review!.done = 3;
        fake.review!.state = 'done';
        expect(await B.readHandoverReview(BASE, SHA)).toMatchObject({ value: { state: 'done', proposals: [{}, {}, { match: false }] } });
        expect(await B.startHandoverReview(BASE, SHA, 'c81f02d9', ['c3e18a5f7d02'])).toEqual({ ok: true, value: true });
        expect(await B.stopHandoverReview(BASE, SHA)).toEqual({ ok: true, value: true });
    });

    it('an older research, a busy one, no answer, an answer that is not one', async () => {
        const bridge = globalThis.fetch;
        fake.features = [];
        for (const [name, read] of READS) {
            vi.stubGlobal('fetch', bridge);
            expect(await read(), name).toMatchObject({ ok: false, refused: { code: 'unsupported', status: 404 } });
            vi.stubGlobal('fetch', async () => new Response('{"code":"research.busy"}', { status: 503, headers: { 'Retry-After': '3' } }));
            expect(await read(), name).toMatchObject({ ok: false, refused: { code: 'research.busy', retryAfter: 3 } });
            vi.stubGlobal('fetch', async () => { throw new TypeError('gone'); });
            expect(await read(), name).toMatchObject({ ok: false, refused: { code: 'network', status: 0 } });
            for (const text of ['<html>', '[]', 'null', '{}']) {
                vi.stubGlobal('fetch', async () => new Response(text, { status: 200 }));
                expect(await read(), `${name}: ${text}`).toMatchObject({ ok: false, refused: { code: 'unreadable' } });
            }
        }
    });

    it('a wrong id is not asked for', async () => {
        const bad = await Promise.all([
            B.readHandoverPreview(BASE, { tasks: [], to: 'person' }), B.readHandoverPreview(BASE, { tasks: ['T1/../x'], to: 'person' }), B.readHandoverPreview(BASE, { tasks: ['T0042'], to: 'person', with: ['a,b'] }),
            B.readHandoverJob(BASE, '../status'), B.readHandoverFile(BASE, 'e3'), B.readHandoverResult(BASE, ''), B.readHandoverUndo(BASE, 'P0007'), B.markHandoverTextsRead(BASE, 'T0042', []),
        ]);
        expect(bad.map(r => !r.ok && r.refused.code)).toEqual(bad.map(() => 'handover.body'));
        expect(plain).toEqual([]);
    });

    it('stops when it is no longer wanted', async () => {
        vi.stubGlobal('fetch', (_u: string, init: RequestInit) => new Promise((_, no) => init.signal!.addEventListener('abort', () => no(new Error('aborted')))));
        const ctl = new AbortController();
        const r = B.readHandoverJob(BASE, 'ho-1', { signal: ctl.signal });
        ctl.abort();
        expect(await r).toMatchObject({ ok: false, refused: { code: 'network' } });
        expect(await B.readHandoverJob(BASE, 'ho-1', { timeoutMs: 5 })).toMatchObject({ ok: false, refused: { code: 'network' } });
    });
});

describe('a person\'s actions', () => {
    it('each goes sealed only, with exactly its keys', async () => {
        for (const a of HANDOVER_ACTIONS) expect(await B.postHandover(HERE, a, B.newHandoverAsk(), BODIES[a] as never), a).toMatchObject({ ok: true });
        expect(plain).toEqual([]);
        expect(fake.asked.every(x => x.sealed)).toBe(true);
        expect(fake.done.map(d => d.action)).toEqual([...HANDOVER_ACTIONS]);
        const body = (a: HandoverAction): Record<string, unknown> => { const { ask, ...rest } = fake.done.find(d => d.action === a)!.body; expect(ask).toMatch(/^[0-9a-f-]{36}$/); return rest; };
        const { ask: _ask, without: _none, ...hand } = fx.hand;
        expect(body('hand')).toEqual(hand);
        const { ask: _ask2, ...accept } = fx.accept;
        expect(body('accept')).toEqual(accept);
        expect(body('return')).toEqual({ tasks: [{ id: 'T0042', done: false, left: 'Chybí matrika oddaných 1861–1870.' }], state: fx.returnPreview.state });
        expect(body('snooze')).toEqual({ handover: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54' });
        expect(body('again')).toEqual({ handover: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54', tasks: ['T0042'], to: { kind: 'computer' }, expect: { bytes: 1, texts: 0 } });
    });

    it('without a pairing nothing is sent, never plainly instead', async () => {
        for (const a of HANDOVER_ACTIONS) {
            expect(await B.postHandover(null, a, ASK, BODIES[a] as never), a).toMatchObject({ ok: false, refused: { code: 'unpaired' } });
            tunnel.answer = () => ({ ok: false, code: 'unpaired', status: 0 });
            expect(await B.postHandover(HERE, a, ASK, BODIES[a] as never), a).toMatchObject({ ok: false, refused: { code: 'unpaired' } });
            tunnel.answer = () => ({ ok: true, status: 403, json: { code: 'handover.person', pair: 'device/here' } });
            expect(await B.postHandover(HERE, a, ASK, BODIES[a] as never), a).toMatchObject({ ok: false, refused: { code: 'handover.person' } });
        }
        expect(plain).toEqual([]);
        expect(fake.asked).toEqual([]);
        // And the bridge would refuse it.
        expect(answerHandover(fake, { method: 'POST', path: 'handover/accept', body: {}, sealed: false })).toMatchObject({ status: 403, body: { code: 'handover.person' } });
    });

    it('a device: only what a device may, through its gateway', async () => {
        for (const a of HANDOVER_ACTIONS) {
            expect(await B.postHandover(DEVICE, a, B.newHandoverAsk(), BODIES[a] as never), a)
                .toMatchObject(HANDOVER_DEVICE_ACTIONS.has(a) ? { ok: true } : { ok: false, refused: { code: 'device.computer-only' } });
        }
        expect(plain.map(p => p.path).sort()).toEqual([...HANDOVER_DEVICE_ACTIONS].map(a => `device/handover/${a}`).sort());
    });

    it('no answer: the same again is done once', async () => {
        const answer = tunnel.answer!;
        tunnel.answer = inner => { answer(inner); return { ok: false, code: 'network', status: 0 }; };
        expect(await B.postHandover(HERE, 'accept', ASK, BODIES.accept)).toMatchObject({ ok: false, refused: { code: 'network' } });
        expect(fake.asked).toHaveLength(1);
        tunnel.answer = answer;
        expect(await B.postHandover(HERE, 'accept', ASK, BODIES.accept)).toMatchObject({ ok: true, value: { result: '51aa7c3e-08d2-4f6b-9b17-e4c0a2d85f63', written: { new: 7 }, undo: true } });
        expect(fake.done).toHaveLength(1);
    });

    it('the plan moved meanwhile; a large one is written on its way; a tunnel that fails', async () => {
        expect(await B.postHandover(HERE, 'accept', ASK, { file: SHA, base: 'other', take: [] })).toMatchObject({ ok: false, refused: { code: 'result.moved', params: { plan: { base: 'c81f02d9' } } } });
        fake.replies['POST device/handover/accept'] = { status: 202, body: { job: 'ho-9' } };
        expect(await B.postHandover(HERE, 'accept', ASK, { file: SHA, base: 'c81f02d9', own: true })).toEqual({ ok: true, value: { job: 'ho-9' } });
        for (const [code, want] of [['replay', 'replay'], ['large', 'handover.body'], ['bad', 'unknown'], ['clock', 'unknown']]) {
            tunnel.answer = () => ({ ok: false, code, status: 400 });
            expect(await B.postHandover(HERE, 'undo', ASK, BODIES.undo)).toMatchObject({ refused: { code: want } });
        }
    });

    it('a wrong body is not sent', async () => {
        const hand = BODIES.hand;
        const bad: [HandoverAction, unknown][] = [
            ['hand', { ...hand, tasks: [] }], ['hand', { ...hand, tasks: ['X1'] }], ['hand', { ...hand, fromName: ' ' }], ['hand', { ...hand, to: { kind: 'person', name: '  ' } }], ['hand', { ...hand, aboutLiving: ['T0099'] }], ['hand', { ...hand, with: ['a b'] }],
            ['again', hand], ['open', { file: 'x' }], ['undo', { result: '' }], ['reveal', { result: 'a/b' }],
            ['return', { tasks: [{ id: 'T0042', done: false }] }], ['return', { tasks: [{ id: 'T0042', done: false, left: 'x'.repeat(2001) }] }],
            ['accept', { file: SHA, base: 'b', take: ['c 1'] }], ['accept', { file: SHA, base: 'b', take: [], same: { s: 'maybe' } }],
            ['accept', { file: SHA, base: 'b', take: Array.from({ length: 9000 }, (_, i) => `c-${i}`) }],
        ];
        for (const [a, b] of bad) expect(await B.postHandover(HERE, a, ASK, b as never), `${a} ${JSON.stringify(b).slice(0, 80)}`).toMatchObject({ ok: false, refused: { code: 'handover.body' } });
        expect(await B.postHandover(HERE, 'undo', 'x', BODIES.undo)).toMatchObject({ ok: false, refused: { code: 'handover.body' } });
        expect(fake.asked).toEqual([]);
    });
});

describe('a work and who decides', () => {
    it('is followed to its end, or cancelled', async () => {
        const r = await B.postHandover(HERE, 'hand', ASK, BODIES.hand);
        const job = r.ok ? r.value.job : '';
        const seen: unknown[] = [];
        for (let i = 0; i < 3; i++) { const j = await B.readHandoverJob(BASE, job); if (j.ok) seen.push([j.value.state, j.value.phase, j.value.cancel]); }
        expect(seen).toEqual([['running', 'reading', true], ['running', 'scans', true], ['done', 'written', false]]);
        expect(await B.cancelHandoverJob(BASE, job)).toMatchObject({ ok: false, refused: { code: 'handover.too-late' } });
        const second = await B.postHandover(HERE, 'hand', B.newHandoverAsk(), BODIES.hand);
        expect(await B.cancelHandoverJob(BASE, second.ok ? second.value.job : '')).toMatchObject({ ok: true, value: { state: 'cancelled' } });
        expect(await B.markHandoverTextsRead(BASE, 'T0042', ['0c9e41aa7f526bd8'])).toEqual({ ok: true, value: 0 });
    });

    it('back to the person at once, to the agent only by the link', async () => {
        expect(await B.setHandoverDecide(BASE, 'own', 'human')).toEqual({ ok: true, value: { own: 'human', other: 'human' } });
        fake.decideApp = true;
        expect(await B.setHandoverDecide(BASE, 'other', 'agent', true)).toEqual({ ok: true, value: { own: 'human', other: 'agent' } });
        expect(fake.asked[fake.asked.length - 1]!.body).toEqual({ source: 'other', decide: 'agent', confirmed: true });
        // The person needs no confirming.
        await B.setHandoverDecide(BASE, 'other', 'human', true);
        expect(fake.asked[fake.asked.length - 1]!.body).toEqual({ source: 'other', decide: 'human' });
        expect(await B.setHandoverDecide(BASE, 'own', 'agent')).toMatchObject({ ok: false, refused: { code: 'handover.decide-link', params: { link: fx.decideLink.link } } });
    });
});
