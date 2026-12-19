/**
 * An answer's change when only its excerpt is known here (the queue and the status give 200 characters, `cut`):
 * its whole text is read from the bridge (`GET tasks/<T…>/answer` → `{whole, at}`, `waiting.answer.whole`) into
 * the field, Save locked until it comes; the change sends the whole text with what was added, `expect` its `at`.
 * A research without it, or a failed read: Save never allowed (the answer would be cut short). Invented data only.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import type { LiveAnswered } from '../../research-link.js';
import { getWaitingAnswerWhole, waitingAnswerWholeReply, WAITING_ANSWER_WHOLE_FEATURE } from '../../research-waiting-write.js';
import { setLanguage, strings } from '../../strings.js';
import { installMiniDom } from '../../__tests__/helpers/mini-dom.js';

type Core = typeof import('../queue-answered-core.js');
let core: Core;
let uninstall: () => void;
beforeAll(async () => {
    uninstall = installMiniDom().uninstall;
    core = await import('../queue-answered-core.js');
}, 60000);
afterAll(() => uninstall());
afterEach(() => {
    core.resetQueueAnsweredForTests();
    setLanguage('en');
    vi.unstubAllGlobals();
});

const BASE = 'http://127.0.0.1:47321/0123456789abcdef';
const TREE = 'tree-fiskovi';
const AT = '2026-12-19T14:41:00.000Z';
const WHOLE_AT = '2026-12-19T14:41:00.500Z';
const WHOLE = `${'Matriční úřad Smrkov zápis o křtu Anny Fíškové nenašel. '.repeat(5)}Matriky do roku 1910 předal okresnímu archivu.`;
const excerpt = (): LiveAnswered => ({ at: AT, text: `${WHOLE.slice(0, 199)}…`, cut: true, givenIn: 'app', undo: true });
const flush = () => new Promise(r => setTimeout(r, 0));

function form(o: { whole?: () => Promise<{ text: string; at?: string } | null>; edit?: (text: string, expect?: string) => Promise<'saved'> } = {}) {
    const edit = vi.fn(o.edit ?? (async () => 'saved' as const));
    const f = core.answerEditForm({
        treeId: TREE, task: 'T0105', a: excerpt(), idPrefix: 'test-edit', edit, close: () => {},
        ...(o.whole ? { whole: o.whole } : {}),
    });
    return { f, edit };
}

describe('the whole text of an answer from the bridge', () => {
    it('the feature word', () => {
        expect(WAITING_ANSWER_WHOLE_FEATURE).toBe('waiting.answer.whole');
    });

    it('its reply: the whole text with its at; no text or too long a text is not one', () => {
        expect(waitingAnswerWholeReply(200, { whole: WHOLE, at: WHOLE_AT })).toEqual({ ok: true, text: WHOLE, at: WHOLE_AT });
        expect(waitingAnswerWholeReply(200, { whole: `  ${WHOLE}\r\n` })).toEqual({ ok: true, text: WHOLE });
        expect(waitingAnswerWholeReply(200, { whole: '' })).toMatchObject({ ok: false, code: 'invalid' });
        expect(waitingAnswerWholeReply(200, { whole: 'x'.repeat(4001) })).toMatchObject({ ok: false, code: 'invalid' });
        expect(waitingAnswerWholeReply(404, { code: 'answer.none' })).toMatchObject({ ok: false, code: 'none' });
        expect(waitingAnswerWholeReply(404, null)).toMatchObject({ ok: false, code: 'unknown' });
    });

    it('a GET of the task\'s answer; a task id it does not take is not asked', async () => {
        const fetch = vi.fn(async () => new Response(JSON.stringify({ whole: WHOLE, at: WHOLE_AT }), { status: 200 }));
        vi.stubGlobal('fetch', fetch);
        expect(await getWaitingAnswerWhole(BASE, 'T0105')).toEqual({ ok: true, text: WHOLE, at: WHOLE_AT });
        const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
        expect(url.split('?')[0]).toBe(`${BASE}/tasks/T0105/answer`);
        expect(init.method).toBe('GET');
        expect(await getWaitingAnswerWhole(BASE, '../x')).toMatchObject({ ok: false, code: 'invalid' });
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('readAnswerWhole: null when the bridge refuses (an older research: 404)', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
        expect(await core.readAnswerWhole(BASE, 'T0105')).toBeNull();
    });
});

describe('Edit answer of an excerpt', () => {
    it('while the whole text is read: the field read only, Save locked, the line says it loads', async () => {
        let give: (w: { text: string; at?: string } | null) => void = () => {};
        const { f, edit } = form({ whole: () => new Promise(r => { give = r; }) });
        expect(f.textarea.readOnly).toBe(true);
        expect(f.canSend).toBe(false);
        expect(f.root.dataset.whole).toBe('loading');
        expect(f.root.querySelector('.waiting-answer__cut')?.textContent).toBe(strings.live.waitingTask.answerEditLoading);
        expect(await f.submit()).toBeNull();
        expect(edit).not.toHaveBeenCalled();
        give({ text: WHOLE, at: WHOLE_AT });
        await flush();
        expect(f.canSend).toBe(true);
    });

    it('the whole text in the field; Save sends it whole with what was added, expect its at', async () => {
        const { f, edit } = form({ whole: async () => ({ text: WHOLE, at: WHOLE_AT }) });
        await flush();
        expect(f.textarea.value).toBe(WHOLE);
        expect(f.textarea.readOnly).toBe(false);
        expect(f.root.dataset.whole).toBeUndefined();
        expect(f.root.querySelector('.waiting-answer__cut')).toBeNull();
        f.textarea.value = `${WHOLE} Archiv odpoví do měsíce.`;
        expect(await f.submit()).toBe('saved');
        expect(edit).toHaveBeenCalledWith(`${WHOLE} Archiv odpoví do měsíce.`, WHOLE_AT);
    });

    it('a research without the whole text: Save never allowed, the line says the answer would be cut short', async () => {
        const { f, edit } = form();
        expect(f.canSend).toBe(false);
        expect(f.textarea.readOnly).toBe(true);
        expect(f.root.dataset.whole).toBe('missing');
        expect(f.root.querySelector('.waiting-answer__cut')?.textContent).toBe(strings.live.waitingTask.answerEditMissing);
        expect(f.root.querySelector('.waiting-answer__send')?.getAttribute('aria-disabled')).toBe('true');
        expect(await f.submit()).toBeNull();
        expect(edit).not.toHaveBeenCalled();
    });

    it('a failed read (null or thrown): Save locked as without it', async () => {
        for (const whole of [async () => null, async () => { throw new Error('gone'); }]) {
            const { f, edit } = form({ whole });
            await flush();
            expect(f.root.dataset.whole).toBe('missing');
            expect(f.canSend).toBe(false);
            expect(await f.submit()).toBeNull();
            expect(edit).not.toHaveBeenCalled();
        }
    });

    it('an answer sent here (its whole text known): nothing read, Save free', async () => {
        core.rememberOwnAnswer(TREE, 'T0105', WHOLE, AT);
        const whole = vi.fn(async () => null);
        const { f } = form({ whole });
        expect(whole).not.toHaveBeenCalled();
        expect(f.textarea.value).toBe(WHOLE);
        expect(f.canSend).toBe(true);
    });

    it('the lines in four languages, none addressing the reader', () => {
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            setLanguage(lang);
            const T = strings.live.waitingTask;
            expect(T.answerEditLoading).toBeTruthy();
            expect(T.answerEditMissing).toBeTruthy();
            expect(T.answerEditMissing).not.toMatch(/\b([Yy]ou|[Yy]our|Sie|Ihre?|du|vaš|váš|Váš|tvoj)\b/);
        }
    });
});
