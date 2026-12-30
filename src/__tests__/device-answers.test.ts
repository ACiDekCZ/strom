import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { memoryKv, setDeviceKv, type DeviceKv } from '../device/device-store';
import {
    answerHoldOf, changeRefusedFile, deviceAnswerKept, deviceAnswers, deviceAnswerTasks, deviceReads, dropDeviceAnswer, dropDeviceRead, filesOfKept, keepDeviceAnswer,
    keepDeviceRead, loadDeviceAnswer, readAnswersKept, releaseDeviceAnswer, sendDeviceAnswer,
} from '../device/device-answers';
import { fileRefusedText } from '../waiting-file-refusal';
import { devicePhotoCount, discardDevicePhotos } from '../device/device-photos';

const TREE = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const BASE = 'https://pracovna.test/__device/tree';
const A = { tree: TREE, task: 'T0007', what: 'Křest Jana Pýchavky', text: 'Fol. 12.', expect: '2026-11-25T10:30:00Z', answerEdit: true, sent: 0 };
const files = (n = 2): File[] => Array.from({ length: n }, (_, i) => new File([new Uint8Array([1, 2, i])], `strana-${i + 1}.jpg`, { type: 'image/jpeg' }));

interface Req { m: string; url: string; ask: string | null; body: unknown }
let reqs: Req[];
let steps: (Response | 'down')[];
const json = (s: number, body: unknown): Response => new Response(JSON.stringify(body), { status: s, headers: { 'Content-Type': 'application/json' } });

let kv: DeviceKv;
beforeEach(() => {
    kv = memoryKv();
    setDeviceKv(kv);
    reqs = [];
    steps = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
        reqs.push({ m: init.method ?? 'GET', url: String(url), ask: new Headers(init.headers).get('X-Strom-Ask'), body: init.body });
        const step = steps.shift();
        if (step === 'down') throw new TypeError('Failed to fetch');
        return step ?? json(200, { id: 'I0001', task: 'T0007', head: '4d8b0f2a16c3' });
    });
});
afterEach(() => {
    vi.unstubAllGlobals();
    setDeviceKv(null);
});

const puts = () => reqs.filter(r => r.m === 'PUT');
const posts = () => reqs.filter(r => r.m === 'POST');

describe('an answer with files kept on the device (spec 157 K3.8)', () => {
    it('taken: the files, then the text, each under its own key; nothing stays', async () => {
        expect(await keepDeviceAnswer(A, files())).toBe(true);
        expect(await devicePhotoCount()).toBe(2);
        const res = await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true });
        expect(res?.kind).toBe('saved');
        expect(puts()).toHaveLength(2);
        expect(posts()).toHaveLength(1);
        const asks = reqs.map(r => r.ask);
        expect(asks.every(a => /^[\w-]{16,64}$/.test(a ?? ''))).toBe(true);
        expect(new Set(asks).size).toBe(3);
        expect(await deviceAnswers()).toEqual([]);
        expect(await devicePhotoCount()).toBe(0);
    });

    it('a gateway that announces no `ask` gets no key', async () => {
        await keepDeviceAnswer(A, files());
        await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: false });
        expect(reqs.map(r => r.ask)).toEqual([null, null, null]);
    });

    it('the computer away at the second file: the first is not sent again, the second goes under the same key', async () => {
        await keepDeviceAnswer(A, files());
        steps = [json(200, { id: 'I0001' }), 'down'];
        expect((await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true }))?.kind).toBe('waits');
        expect((await loadDeviceAnswer(TREE, 'T0007'))?.sent).toBe(1);
        const lost = puts()[1];
        reqs = [];
        expect((await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true }))?.kind).toBe('saved');
        expect(puts()).toHaveLength(1);
        expect(puts()[0]).toMatchObject({ url: lost.url, ask: lost.ask });
    });

    it('the answer to the text lost: the text goes again under the same key, no file does', async () => {
        await keepDeviceAnswer(A, files());
        steps = [json(200, {}), json(200, {}), 'down'];
        expect((await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true }))?.kind).toBe('waits');
        const first = posts()[0].ask;
        reqs = [];
        expect((await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true }))?.kind).toBe('saved');
        expect(puts()).toHaveLength(0);
        expect(posts().map(r => r.ask)).toEqual([first]);
    });

    it('two sendings at once write it once', async () => {
        await keepDeviceAnswer(A, files(1));
        const [a, b] = await Promise.all([1, 2].map(() => sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true })));
        expect([a?.kind, b]).toEqual(['saved', null]);
        expect(posts()).toHaveLength(1);
    });

    it('not known whether it was written (409 ask.unknown): held, never sent by itself; Send again is the person\'s, under a new key', async () => {
        await keepDeviceAnswer(A, files(1));
        steps = [json(200, {}), json(409, { code: 'ask.unknown' })];
        const res = await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true });
        expect(res).toMatchObject({ kind: 'held', hold: 'unsure' });
        const was = posts()[0].ask;
        reqs = [];
        expect(await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true })).toBeNull();
        expect(reqs).toEqual([]);
        expect(await releaseDeviceAnswer(TREE, 'T0007')).toBe(true);
        expect((await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true }))?.kind).toBe('saved');
        expect(puts()).toHaveLength(0);
        expect(posts()[0].ask).not.toBe(was);
    });

    it('discarded while it goes: the text is not sent, nothing comes back', async () => {
        await keepDeviceAnswer(A, files());
        const sending = sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true });
        await dropDeviceAnswer(TREE, 'T0007');
        expect(await sending).toBeNull();
        expect(posts()).toHaveLength(0);
        expect(await deviceAnswers()).toEqual([]);
    });

    it('a storage that takes nothing: said, nothing half kept', async () => {
        setDeviceKv({ ...kv, put: async () => { throw new DOMException('full', 'QuotaExceededError'); } });
        expect(await keepDeviceAnswer(A, files())).toBe(false);
        expect(await deviceAnswers()).toEqual([]);
    });

    it('what waits for the computer goes again; what the research refuses waits for the person', () => {
        for (const code of ['network', 'busy', 'locked', 'full', 'held'] as const) expect(answerHoldOf({ code, status: 503 }, true)).toBeNull();
        expect(answerHoldOf({ code: 'answered', status: 409 })).toBe('answered');
        expect(answerHoldOf({ code: 'none', status: 404 })).toBe('gone');
        expect(answerHoldOf({ code: 'type', status: 415 }, true)).toBe('file');
        expect(answerHoldOf({ code: 'unsure', status: 409 })).toBe('unsure');
    });

    it('a file the research never takes (422 media.cut-short): not sent over and over, why is kept; taken out, the rest goes once (157 N1)', async () => {
        await keepDeviceAnswer(A, files(3));
        steps = [json(200, {}), json(422, { code: 'media.cut-short', params: { kind: 'JPEG' } })];
        const res = await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true });
        expect(res).toMatchObject({ kind: 'held', hold: 'file' });
        const held = await loadDeviceAnswer(TREE, 'T0007');
        expect(held).toMatchObject({ sent: 1, hold: 'file', refused: { code: 'file-refused', media: { code: 'media.cut-short' } } });
        expect(fileRefusedText(held!.photos[1].name, held!.refused!)).toMatch(/^strana-2\.jpg: [A-Z].*\.$/);
        reqs = [];
        expect(await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true })).toBeNull();
        expect(reqs).toEqual([]);
        expect(await changeRefusedFile(TREE, 'T0007', null)).toBe(true);
        expect((await loadDeviceAnswer(TREE, 'T0007'))?.refused).toBeUndefined();
        expect((await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true }))?.kind).toBe('saved');
        expect(puts()).toHaveLength(1);
        expect(posts()).toHaveLength(1);
        expect(await devicePhotoCount()).toBe(0);
    });

    it('the refused file replaced: the new one goes under a key of its own, the one before it never again', async () => {
        await keepDeviceAnswer(A, files());
        steps = [json(200, {}), json(422, { code: 'media.cut-short' })];
        await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true });
        const was = puts()[1];
        reqs = [];
        const whole = new File([new Uint8Array([9, 9, 9, 9])], 'cela.jpg', { type: 'image/jpeg' });
        expect(await changeRefusedFile(TREE, 'T0007', whole)).toBe(true);
        expect((await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true }))?.kind).toBe('saved');
        expect(puts()).toHaveLength(1);
        expect(puts()[0].ask).not.toBe(was.ask);
        expect(puts()[0].url).not.toBe(was.url);
        expect(posts()).toHaveLength(1);
        // Nothing refused any more: nothing to change.
        expect(await changeRefusedFile(TREE, 'T0007', null)).toBe(false);
    });

    it('its only file taken out: the text alone still waits and goes', async () => {
        await keepDeviceAnswer(A, files(1));
        steps = [json(409, { code: 'waiting.image-unknown', missing: [31, 32] })];
        await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true });
        const held = await loadDeviceAnswer(TREE, 'T0007');
        expect(held).toMatchObject({ hold: 'file', refused: { code: 'image-unknown', missing: [31, 32] } });
        reqs = [];
        expect(await changeRefusedFile(TREE, 'T0007', null)).toBe(true);
        expect((await deviceAnswers()).map(a => a.photos.length)).toEqual([0]);
        expect((await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true }))?.kind).toBe('saved');
        expect(reqs.map(r => r.m)).toEqual(['POST']);
    });

    it('what may pass by itself waits as before: busy, a full disk, a file changed on the way', async () => {
        await keepDeviceAnswer(A, files(1));
        for (const step of [json(503, { code: 'research.busy' }), json(507, { code: 'disk.full' }), json(409, { code: 'media.sha-differs' })]) {
            steps = [step];
            expect((await sendDeviceAnswer(BASE, TREE, 'T0007', { ask: true }))?.kind).toBe('waits');
        }
        expect(answerHoldOf({ code: 'unknown', status: 422 }, true)).toBe('refused');
        expect(answerHoldOf({ code: 'unknown', status: 404 }, true)).toBeNull();
        expect(answerHoldOf({ code: 'type', status: 415 })).not.toBe('file');
    });

    it('the tasks with an answer here are known without the storage once read; another research\'s are not mixed in', async () => {
        await keepDeviceAnswer(A, files(1));
        expect(await readAnswersKept()).toBe(true);
        expect(await readAnswersKept()).toBe(false);
        expect(deviceAnswerKept(TREE, 'T0007')).toBe(true);
        expect(deviceAnswerKept(TREE, 'T0008')).toBe(false);
        expect([...await deviceAnswerTasks('jiny')]).toEqual([]);
        await discardDevicePhotos();
        expect(await readAnswersKept()).toBe(true);
        expect(deviceAnswerKept(TREE, 'T0007')).toBe(false);
    });
});

describe('pages to read kept on the device', () => {
    const R = { tree: TREE, person: 'p1', note: '', readers: 1 as const, asked: '["a"]' };

    it('the key stays for the same request, another request has its own; one record', async () => {
        const one = await keepDeviceRead(null, R, files());
        expect(one.kept).toBe(true);
        const again = await keepDeviceRead(one.read, R, files());
        expect(again.read.ask).toBe(one.read.ask);
        const other = await keepDeviceRead(again.read, { ...R, asked: '["b"]' }, files(1));
        expect(other.read.ask).not.toBe(one.read.ask);
        const kept = await deviceReads();
        expect(kept).toHaveLength(1);
        expect(filesOfKept(kept[0].photos).map(f => [f.name, f.type])).toEqual([['strana-1.jpg', 'image/jpeg']]);
        await dropDeviceRead(kept[0]);
        expect(await deviceReads()).toEqual([]);
    });
});
