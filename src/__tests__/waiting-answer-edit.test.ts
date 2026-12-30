/**
 * Spec 185 (§1, §3, §8, V4), the bridge's half: the person's answer to a letter, a family's question or another item
 * goes first in the queue and a file before its text says the text follows — both only with `waiting.answer.edit`
 * (an older research refuses `first` as a bad body); an answer twice is 409 `waiting.answered` with the first one;
 * an answer is changed by `POST tasks/<T…>/answer`; a device does it only when its gateway says so.
 * Invented tasks, archives and families only.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
    LiveWaiting, WAITING_ANSWER_EDIT_FEATURE, deviceActionOfBridgeWrite, holdsSaid, researchDeviceAllows, setResearchDeviceState, liveAnswered, sanitizeQueue, sanitizeWaiting,
} from '../research-link.js';
import { LETTER_ORDER, waitingActions, waitingAsk, waitingLetterKind } from '../research-waiting.js';
import {
    ANSWER_FOLLOWS_HEADER, NO_WAITING_WRITES, WAITING_ANSWER_FEATURE, WaitingWrites, answerSendPlan, answerWaiting, editWaitingAnswer, undoWaitingAnswer,
    putWaitingFile, sendWaitingAnswerWithFiles, waitingAnswerReply, waitingFileReply, waitingWrites,
} from '../research-waiting-write.js';
import { deviceResearchFeatures } from '../device/device-research-data.js';

const BASE = 'http://127.0.0.1:47321/0123456789abcdef';
const HEAD = 'c'.repeat(40);
const AT = '2026-12-02T10:14:00Z';
const ANSWERED_AT = '2026-12-02T14:41:00Z';

const items = (raw: Record<string, unknown>[]): LiveWaiting[] => sanitizeWaiting(raw, true);
const letter = (extra: Record<string, unknown> = {}) => ({
    id: 'T0021', what: 'Dopis na MěÚ Smrkov o zápisu narození Anny Svobodové', at: AT, kind: 'letter', section: 'letter',
    on: 'Zda úřad zápis našel a kam případně odkázal.', actions: ['answer', 'file', 'sent', 'note', 'folder', 'chat'], ...extra,
});
const family = (extra: Record<string, unknown> = {}) => ({
    id: 'T0022', what: 'Zeptat se tety Fíškové na sestry Anny', at: AT, kind: 'family', section: 'family',
    on: 'Kolik měla Anna sester a kdy se rodina přistěhovala.', actions: ['answer', 'chat'], ...extra,
});
const other = (extra: Record<string, unknown> = {}) => ({
    id: 'T0023', what: 'Najít rodinnou bibli Svobodových', at: AT, kind: 'other', section: 'other', actions: ['answer'], ...extra,
});

const EDIT: WaitingWrites = { ...NO_WAITING_WRITES, answer: true, file: true, sent: true, answerEdit: true };
const D1: WaitingWrites = { ...EDIT, answerEdit: false };
const keys = (list: ReturnType<typeof waitingActions>) => list?.map(a => `${a.key}:${a.via}${a.ai ? '+ai' : ''}`) ?? null;

describe('what the status says', () => {
    it('waiting.answer.edit only beside waiting.answer', () => {
        expect(WAITING_ANSWER_EDIT_FEATURE).toBe('waiting.answer.edit');
        expect(waitingWrites({ features: [WAITING_ANSWER_FEATURE, WAITING_ANSWER_EDIT_FEATURE], accepts: null }).answerEdit).toBe(true);
        expect(waitingWrites({ features: [WAITING_ANSWER_FEATURE], accepts: null }).answerEdit).toBe(false);
        expect(waitingWrites({ features: [WAITING_ANSWER_EDIT_FEATURE], accepts: null }).answerEdit).toBe(false);
        expect(NO_WAITING_WRITES.answerEdit).toBe(false);
    });

    it('a device: its research\'s feature', () => {
        expect(deviceResearchFeatures({ features: ['glance', WAITING_ANSWER_EDIT_FEATURE] }).answerEdit).toBe(true);
        expect(deviceResearchFeatures({ features: ['glance'] }).answerEdit).toBeUndefined();
    });

    it('an answer as the research says it, checked', () => {
        expect(liveAnswered({ at: ANSWERED_AT, text: ' Zápis nenalezen. ', givenIn: 'app', device: { id: 'dev-1', name: 'Telefon' }, by: 'person', undo: true }))
            .toEqual({ at: ANSWERED_AT, text: 'Zápis nenalezen.', givenIn: 'app', device: { id: 'dev-1', name: 'Telefon' }, undo: true });
        expect(liveAnswered({ at: ANSWERED_AT, text: 'Začátek…', cut: true, givenIn: 'terminal' }))
            .toEqual({ at: ANSWERED_AT, text: 'Začátek…', cut: true, givenIn: 'terminal' });
        expect(liveAnswered({ at: 'včera', text: 'x' })).toBeNull();
        expect(liveAnswered({ at: ANSWERED_AT, text: '   ' })).toBeNull();
        expect(liveAnswered('x')).toBeNull();
        expect(liveAnswered({ at: ANSWERED_AT, text: 'a'.repeat(5000) })).toMatchObject({ cut: true });
    });

    it('a word of where it was given not known here is dropped; undo: false kept', () => {
        expect(liveAnswered({ at: ANSWERED_AT, text: 'Zápis nenalezen.', givenIn: 'fax', undo: false }))
            .toEqual({ at: ANSWERED_AT, text: 'Zápis nenalezen.', undo: false });
    });

    it('the excerpt: NFC, at most 200 characters as a person sees them, never half an emoji', () => {
        const nfd = 'Zápis'.normalize('NFD');
        expect(liveAnswered({ at: ANSWERED_AT, text: nfd, givenIn: 'app' })?.text).toBe('Zápis');
        const long = `${'a'.repeat(198)}👨‍👩‍👧‍👦👨‍👩‍👧‍👦b`;
        const a = liveAnswered({ at: ANSWERED_AT, text: long, givenIn: 'app' })!;
        expect(a.cut).toBe(true);
        expect(a.text).toBe(`${'a'.repeat(198)}👨‍👩‍👧‍👦…`);
    });

    it('a queued task\'s answer only from a research with waiting.answer.edit (§4)', () => {
        const raw = [{ id: 'T0021', text: 'Dopis na MěÚ Smrkov', state: 'next', pos: 1,
            answered: { at: ANSWERED_AT, text: 'Úřad zápis nenašel.', givenIn: 'app', device: { id: 'dev-1', name: 'Telefon' }, by: 'person', undo: true } }];
        expect(sanitizeQueue(raw, true, true, 20, true, holdsSaid(['waiting.answer', WAITING_ANSWER_EDIT_FEATURE]))[0].answered)
            .toEqual({ at: ANSWERED_AT, text: 'Úřad zápis nenašel.', givenIn: 'app', device: { id: 'dev-1', name: 'Telefon' }, undo: true });
        expect(sanitizeQueue(raw, true, true, 20, true, holdsSaid(['waiting.answer']))[0].answered).toBeUndefined();
        // Bad: no time, no text — the task stays, without an answer.
        const bad = [{ ...raw[0], answered: { at: 'teď', text: 'x' } }];
        expect(sanitizeQueue(bad, true, true, 20, true, holdsSaid([WAITING_ANSWER_EDIT_FEATURE]))[0]).toMatchObject({ id: 'T0021' });
        expect(sanitizeQueue(bad, true, true, 20, true, holdsSaid([WAITING_ANSWER_EDIT_FEATURE]))[0].answered).toBeUndefined();
    });
});

describe('where it is answered (§1)', () => {
    it('a letter, a family\'s question, another item: the answer through the bridge first, no terminal', () => {
        const [l, f, o] = items([letter(), family(), other()]);
        expect(keys(waitingActions(l, { writes: EDIT, links: true, phone: false })))
            .toEqual(['answer:bridge', 'file:bridge', 'sent:bridge', 'note:terminal', 'folder:terminal', 'chat:terminal+ai']);
        expect(keys(waitingActions(f, { writes: EDIT, links: true, phone: false }))).toEqual(['answer:bridge', 'chat:terminal+ai']);
        expect(keys(waitingActions(o, { writes: EDIT, links: false, phone: false }))).toEqual(['answer:bridge']);
        // A phone: the answer alone (nothing of the terminal).
        expect(keys(waitingActions(l, { writes: EDIT, links: true, phone: true }))).toEqual(['answer:bridge', 'file:bridge', 'sent:bridge']);
        // D1 (an answer that cannot be changed afterwards): the same places, the same form.
        expect(keys(waitingActions(f, { writes: D1, links: true, phone: false }))).toEqual(['answer:bridge', 'chat:terminal+ai']);
    });

    it('LETTER_ORDER: the answer leads; a sent letter goes back to do instead of Sent', () => {
        expect(LETTER_ORDER[0]).toBe('answer');
        const [sent] = items([letter({ phase: 'sent', sentAt: AT })]);
        expect(keys(waitingActions(sent, { writes: EDIT, links: true, phone: false }))?.slice(0, 3)).toEqual(['answer:bridge', 'file:bridge', 'unsent:bridge']);
        // Without the bridge's Sent: Sent by the task link, back to do not at all.
        expect(keys(waitingActions(items([letter()])[0], { writes: { ...EDIT, sent: false }, links: true, phone: false }))).toContain('sent:terminal');
        expect(keys(waitingActions(sent, { writes: { ...EDIT, sent: false }, links: true, phone: false }))).not.toContain('unsent:terminal');
    });

    it('without waiting.answer, or a task not offering the answer: as before (null)', () => {
        const [l, f] = items([letter(), family({ actions: ['chat'] })]);
        expect(waitingActions(l, { writes: NO_WAITING_WRITES, links: true, phone: false })).toBeNull();
        expect(waitingActions(f, { writes: EDIT, links: true, phone: false })).toBeNull();
        expect(waitingLetterKind(f)).toBe(false);
        // An older research naming no actions: the answer.
        expect(waitingLetterKind(items([other({ actions: undefined })])[0])).toBe(true);
        expect(waitingLetterKind(items([{ ...other(), kind: 'takeover' }])[0])).toBe(false);
    });

    it('the question above the form: what the task waits on, never "user"', () => {
        expect(waitingAsk({ on: ' Zda úřad zápis našel. ' })).toBe('Zda úřad zápis našel.');
        expect(waitingAsk({ on: 'user' })).toBe('');
        expect(waitingAsk({})).toBe('');
    });
});

describe('first and X-Strom-Answer-Follows only with waiting.answer.edit (§3, V4)', () => {
    it('the plan', () => {
        expect(answerSendPlan({ answerEdit: true }, { file: true, text: true })).toEqual({ first: true, follows: true });
        expect(answerSendPlan({ answerEdit: true }, { file: false, text: true })).toEqual({ first: true, follows: false });
        expect(answerSendPlan({ answerEdit: true }, { file: true, text: false })).toEqual({ first: false, follows: false });
        expect(answerSendPlan({ answerEdit: false }, { file: true, text: true })).toEqual({ first: false, follows: false });
        expect(answerSendPlan({}, { file: true, text: true })).toEqual({ first: false, follows: false });
    });

    let calls: { url: string; init: RequestInit }[] = [];
    const replies = (...list: [number, unknown][]) => {
        calls = [];
        let i = 0;
        vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
            calls.push({ url, init });
            const [status, body] = list[Math.min(i++, list.length - 1)];
            return new Response(JSON.stringify(body), { status });
        }));
    };
    afterEach(() => vi.unstubAllGlobals());
    const file = () => new File(['%PDF-1.4 odpověď úřadu Smrkov'], 'odpoved-smrkov.pdf', { type: 'application/pdf' });
    const headersOf = (i: number) => calls[i].init.headers as Record<string, string>;

    it('with the feature: the file says its text follows, then the answer goes first', async () => {
        replies([200, { input: 'I0042', state: 'waiting', follows: true }],
            [200, { task: 'T0021', state: 'open', pos: 1, head: HEAD, answered: { at: ANSWERED_AT, text: 'Zápis nenalezen.', givenIn: 'app', by: 'person', undo: true } }]);
        const sent = await sendWaitingAnswerWithFiles(BASE, 'T0021', { text: 'Zápis nenalezen.', expect: AT }, [file()], { answerEdit: true });
        expect(sent).toMatchObject({ sentFiles: 1, res: { ok: true, task: 'T0021', pos: 1, state: 'open', answered: { at: ANSWERED_AT, undo: true } } });
        expect(calls).toHaveLength(2);
        expect(calls[0].init.method).toBe('PUT');
        expect(headersOf(0)[ANSWER_FOLLOWS_HEADER]).toBe('1');
        expect(headersOf(0)['X-Strom-Task']).toBe('T0021');
        expect(JSON.parse(calls[1].init.body as string)).toEqual({ do: 'answer', text: 'Zápis nenalezen.', expect: AT, first: true });
    });

    it('without it (an older research): no header, no first; its "none" after the file counts as saved', async () => {
        replies([200, { input: 'I0042' }], [404, { code: 'waiting.none' }]);
        const sent = await sendWaitingAnswerWithFiles(BASE, 'T0021', { text: 'Zápis nenalezen.', expect: AT }, [file()], { answerEdit: false });
        expect(sent).toEqual({ sentFiles: 1, res: { ok: true, task: 'T0021', head: '' } });
        expect(headersOf(0)[ANSWER_FOLLOWS_HEADER]).toBeUndefined();
        expect(JSON.parse(calls[1].init.body as string)).toEqual({ do: 'answer', text: 'Zápis nenalezen.', expect: AT });
    });

    it('no file: no PUT, the answer first only with the feature; "none" without a file stays "none"', async () => {
        replies([200, { task: 'T0022', state: 'open', head: HEAD }]);
        await sendWaitingAnswerWithFiles(BASE, 'T0022', { text: 'Tři sestry.' }, [], { answerEdit: true });
        expect(calls).toHaveLength(1);
        expect(JSON.parse(calls[0].init.body as string)).toEqual({ do: 'answer', text: 'Tři sestry.', first: true });
        replies([404, { code: 'waiting.none' }]);
        const gone = await sendWaitingAnswerWithFiles(BASE, 'T0022', { text: 'Tři sestry.' }, [], { answerEdit: false });
        expect(gone.res).toMatchObject({ ok: false, code: 'none' });
        expect(JSON.parse(calls[0].init.body as string)).toEqual({ do: 'answer', text: 'Tři sestry.' });
    });

    it('a refused file: the text is not sent; a try again sends only the files not sent yet', async () => {
        replies([200, { input: 'I0042', state: 'waiting', follows: true }], [503, { code: 'research.busy' }]);
        const first = await sendWaitingAnswerWithFiles(BASE, 'T0021', { text: 'Zápis nenalezen.' }, [file(), file()], { answerEdit: true });
        expect(first).toMatchObject({ sentFiles: 1, atFile: true, res: { ok: false, code: 'busy' } });
        expect(calls).toHaveLength(2);
        replies([200, { input: 'I0043', state: 'waiting', follows: true }], [200, { task: 'T0021', state: 'open', head: HEAD }]);
        const again = await sendWaitingAnswerWithFiles(BASE, 'T0021', { text: 'Zápis nenalezen.' }, [file(), file()], { answerEdit: true }, { from: 1 });
        expect(again).toMatchObject({ sentFiles: 2, res: { ok: true } });
        expect(calls).toHaveLength(2);
        expect(headersOf(0)[ANSWER_FOLLOWS_HEADER]).toBe('1');
    });

    it('a file alone (no text after it): no header', async () => {
        replies([200, { input: 'I0042' }]);
        await putWaitingFile(BASE, 'T0021', file());
        expect(headersOf(0)[ANSWER_FOLLOWS_HEADER]).toBeUndefined();
        replies([200, { input: 'I0042', state: 'waiting', follows: true }]);
        expect(await putWaitingFile(BASE, 'T0021', file(), { follows: true })).toMatchObject({ ok: true, input: 'I0042', follows: true });
        expect(headersOf(0)[ANSWER_FOLLOWS_HEADER]).toBe('1');
    });

    it('first: true only as asked', async () => {
        replies([200, { task: 'T0023', state: 'open', head: HEAD }]);
        await answerWaiting(BASE, 'T0023', { text: 'Bible je u tety.', first: false });
        expect(JSON.parse(calls[0].init.body as string)).toEqual({ do: 'answer', text: 'Bible je u tety.' });
    });
});

describe('an answer twice, an answer changed (§3, §5)', () => {
    it('409 waiting.answered: the first answer with it', () => {
        const r = waitingAnswerReply(409, { code: 'waiting.answered', id: 'T0021', answer: { text: 'Zápis nenalezen.', at: ANSWERED_AT, givenIn: 'app', device: { id: 'dev-1', name: 'Telefon' } } });
        expect(r).toMatchObject({ ok: false, code: 'answered', status: 409, answer: { text: 'Zápis nenalezen.', at: ANSWERED_AT, givenIn: 'app', device: { id: 'dev-1', name: 'Telefon' } } });
        expect(waitingAnswerReply(409, { code: 'waiting.answered', id: 'T0021' })).toMatchObject({ ok: false, code: 'answered' });
        expect(waitingAnswerReply(409, { code: 'waiting.answered' })).not.toHaveProperty('answer');
    });

    it('the edit\'s refusals by their codes', () => {
        expect(waitingAnswerReply(409, { code: 'answer.taken', id: 'T0021', session: 'S0004' })).toMatchObject({ code: 'taken' });
        expect(waitingAnswerReply(409, { code: 'answer.changed', id: 'T0021', at: ANSWERED_AT })).toMatchObject({ code: 'answer-changed', at: ANSWERED_AT });
        expect(waitingAnswerReply(409, { code: 'answer.no-undo', id: 'T0021' })).toMatchObject({ code: 'no-undo' });
        expect(waitingAnswerReply(404, { code: 'answer.none' })).toMatchObject({ code: 'none' });
        expect(waitingAnswerReply(404, { code: 'task.none' })).toMatchObject({ code: 'none' });
        expect(waitingAnswerReply(400, { code: 'answer.body' })).toMatchObject({ code: 'bad-body' });
        expect(waitingAnswerReply(423, { code: 'locked' })).toMatchObject({ code: 'locked' });
        expect(waitingAnswerReply(503, { code: 'research.busy' }, '7')).toMatchObject({ code: 'busy', retryAfter: 7 });
    });

    it('a file\'s reply: follows only as the research says it', () => {
        expect(waitingFileReply(200, { input: 'I0042', state: 'waiting', follows: true })).toEqual({ ok: true, input: 'I0042', follows: true });
        expect(waitingFileReply(200, { input: 'I0042', state: 'open', follows: true })).toEqual({ ok: true, input: 'I0042' });
    });

    describe('POST tasks/<T…>/answer', () => {
        let calls: { url: string; init: RequestInit }[] = [];
        afterEach(() => vi.unstubAllGlobals());
        const reply = (status: number, body: unknown) => {
            calls = [];
            vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
                calls.push({ url, init });
                return new Response(JSON.stringify(body), { status });
            }));
        };

        it('edit: the text and the answer\'s at as expected', async () => {
            reply(200, { task: 'T0021', state: 'open', head: HEAD, answered: { at: '2026-12-02T15:00:00Z', text: 'Zápis je ve SOkA.', givenIn: 'app', by: 'person', undo: true } });
            expect(await editWaitingAnswer(BASE, 'T0021', { text: ' Zápis je ve SOkA. ', expect: ANSWERED_AT }))
                .toMatchObject({ ok: true, task: 'T0021', state: 'open', answered: { text: 'Zápis je ve SOkA.' } });
            expect(calls[0].url).toMatch(/\/tasks\/T0021\/answer\?app=/);
            expect(calls[0].init.method).toBe('POST');
            expect(JSON.parse(calls[0].init.body as string)).toEqual({ do: 'edit', text: 'Zápis je ve SOkA.', expect: ANSWERED_AT });
        });

        it('undo: only the answer\'s at as expected; the task waits again', async () => {
            reply(200, { task: 'T0021', state: 'waiting', waitingOn: 'MěÚ Smrkov', head: HEAD, parent: 'd'.repeat(40) });
            expect(await undoWaitingAnswer(BASE, 'T0021', { expect: ANSWERED_AT }))
                .toMatchObject({ ok: true, task: 'T0021', state: 'waiting', head: HEAD });
            expect(calls[0].url).toMatch(/\/tasks\/T0021\/answer\?app=/);
            expect(calls[0].init.method).toBe('POST');
            expect(JSON.parse(calls[0].init.body as string)).toEqual({ do: 'undo', expect: ANSWERED_AT });
        });

        it.each([
            [409, { code: 'answer.taken', id: 'T0021', session: 'S0042' }, 'taken'],
            [409, { code: 'answer.changed', id: 'T0021', at: '2026-12-02T15:00:00Z' }, 'answer-changed'],
            [409, { code: 'answer.no-undo', id: 'T0021' }, 'no-undo'],
            [404, { code: 'answer.none' }, 'none'],
            [404, { code: 'task.none' }, 'none'],
            [400, { code: 'answer.body' }, 'bad-body'],
            [423, { code: 'locked' }, 'locked'],
            [503, { code: 'research.busy' }, 'busy'],
        ])('undo refused %i: %s', async (status, body, code) => {
            reply(status, body);
            expect(await undoWaitingAnswer(BASE, 'T0021', { expect: ANSWERED_AT })).toMatchObject({ ok: false, code });
        });

        it('undo not sent: no expect, a wrong task', async () => {
            reply(200, {});
            expect(await undoWaitingAnswer(BASE, 'T0021', { expect: '' })).toMatchObject({ ok: false, code: 'invalid' });
            expect(await undoWaitingAnswer(BASE, 'X1', { expect: ANSWERED_AT })).toMatchObject({ ok: false, code: 'invalid' });
            expect(calls).toHaveLength(0);
        });

        it('not sent: no expect, no text, a wrong task', async () => {
            reply(200, {});
            expect(await editWaitingAnswer(BASE, 'T0021', { text: 'x', expect: '' })).toMatchObject({ ok: false, code: 'invalid' });
            expect(await editWaitingAnswer(BASE, 'T0021', { text: '  ', expect: ANSWERED_AT })).toMatchObject({ ok: false, code: 'invalid' });
            expect(await editWaitingAnswer(BASE, 'X1', { text: 'x', expect: ANSWERED_AT })).toMatchObject({ ok: false, code: 'invalid' });
            expect(calls).toHaveLength(0);
        });
    });
});

describe('a device', () => {
    it('the edit is its own action, drawn only when the gateway says so', () => {
        expect(deviceActionOfBridgeWrite('POST', 'tasks/T0021/answer')).toBe('waiting-answer-edit');
        expect(deviceActionOfBridgeWrite('POST', 'waiting/T0021', false, { do: 'answer', text: 'x', first: true })).toBe('waiting-answer');
        expect(deviceActionOfBridgeWrite('POST', 'tasks')).toBe('agent-task');
        expect(deviceActionOfBridgeWrite('POST', 'tasks/T0021')).toBeNull();
    });

    it('the whole text of an answer is read on a phone only when device.actions says waiting.answer.whole (1219)', () => {
        try {
            expect(deviceActionOfBridgeWrite('GET', 'tasks/T0021/answer')).toBeNull();
            setResearchDeviceState({ origin: 'https://device.test', trees: [], computer: 'Desk', actions: ['waiting.answer.edit'] });
            expect(researchDeviceAllows('waiting-answer-edit')).toBe(true);
            expect(researchDeviceAllows('waiting-answer-whole')).toBe(false);
            setResearchDeviceState({ origin: 'https://device.test', trees: [], computer: 'Desk', actions: ['waiting.answer.edit', 'waiting.answer.whole'] });
            expect(researchDeviceAllows('waiting-answer-whole')).toBe(true);
            setResearchDeviceState(null);
            expect(researchDeviceAllows('waiting-answer-whole')).toBe(true);
        } finally {
            setResearchDeviceState(null);
        }
    });
});
