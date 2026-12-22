/**
 * "Deleted in the app, still in the research" (1222, `waiting.deleted`): the
 * one waiting item, its list and its decision, as the research sends them
 * (untrusted), what may go out, and the older window's value (`older`).
 * Invented data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sanitizeWaiting, waitingConflictFields, WAITING_DELETED_ID } from '../research-link.js';
import {
    DELETED_ASK_MAX, answerDeletedAsk, deletedAskAnswer, readDeletedAskPreview, readDeletedAskWritten, sanitizeDeletedAskPreview, sanitizeDeletedAskWritten,
} from '../research-deleted-ask.js';
import { waitingSection } from '../research-waiting.js';
import { readOverviewAction } from '../windows/overview-window.js';
import { conflictSidesSaid } from '../conflict-devices.js';
import { setLanguage, strings } from '../strings.js';

const BASE = 'http://127.0.0.1:4568/tok';
const ITEM = { id: 'W-D', kind: 'deleted', section: 'decide', group: { key: 'app', name: 'Strom', kind: 'other' }, phase: 'todo', actions: ['answer'],
    at: '2026-12-01T10:00:00.000Z', count: 3, what: 'Smazáno v aplikaci' };
const read = (items: unknown[], deleted = true) => sanitizeWaiting(items, true, false, false, false, false, false, false, false, deleted);
const key = (n: number): string => `d${n.toString(16).padStart(10, '0')}`;

afterEach(() => { vi.unstubAllGlobals(); });

describe('the waiting item', () => {
    it('one, a decision, only with the feature and only well formed', () => {
        const [w] = read([ITEM]);
        expect(w).toMatchObject({ id: WAITING_DELETED_ID, kind: 'deleted', deletedAsk: { count: 3 } });
        expect(waitingSection(w)).toBe('decide');
        expect(read([ITEM], false).filter(x => x.kind === 'deleted')).toEqual([]);
        expect(read([ITEM, ITEM])).toHaveLength(1);
        for (const bad of [{ id: 'W-X' }, { count: 0 }, { count: '3' }, { count: -1 }]) expect(read([{ ...ITEM, ...bad }])).toEqual([]);
    });
});

describe('the list', () => {
    it('takes each key once; an unknown kind is "other"; a broken day or key is left out', () => {
        const p = sanitizeDeletedAskPreview({ count: 5, items: [
            { key: key(1), what: 'fact', person: 'P0001', name: 'Matouš Kvítek', text: 'povolání: tkadlec', sentAt: '2026-12-01T10:00:00.000Z', backed: true },
            { key: key(1), what: 'person' }, { key: 'x', what: 'fact' }, null,
            { key: key(2), what: 'something new', person: 'nobody', name: 'A', text: 'b', sentAt: 'never', backed: 'yes' },
        ] })!;
        expect(p.items).toEqual([
            { key: key(1), what: 'fact', person: 'P0001', name: 'Matouš Kvítek', text: 'povolání: tkadlec', sentAt: '2026-12-01T10:00:00.000Z', backed: true },
            { key: key(2), what: 'other', name: 'A', text: 'b', sentAt: '' },
        ]);
        expect(p.count).toBe(5);
        expect(sanitizeDeletedAskPreview({ count: 0, items: [{ key: key(1) }] })!.count).toBe(1);
        expect(sanitizeDeletedAskPreview({ count: 3 })).toBeNull();
        expect(sanitizeDeletedAskPreview(null)).toBeNull();
    });

    it('how many changes nothing tells any more (`more`): only a whole number above 0; the same between windows', () => {
        const items = [{ key: key(1), what: 'fact' }];
        const p = sanitizeDeletedAskPreview({ count: 1, items, more: 7 })!;
        expect(p.more).toBe(7);
        expect(sanitizeDeletedAskPreview(JSON.parse(JSON.stringify(p)))).toEqual(p);
        for (const more of [undefined, 0, -1, 1.5, '7', null]) expect(sanitizeDeletedAskPreview({ count: 1, items, more })).not.toHaveProperty('more');
    });

    it('said with the right forms of the number in every language', () => {
        const said = (lang: string, n: number): string => { setLanguage(lang as never); return strings.live.deletedAsk.untold(n); };
        expect([1, 3, 5].map(n => said('cs', n).split(' ze ')[0])).toEqual(['Nezapsaná zůstala ještě 1 změna', 'Nezapsané zůstaly ještě 3 změny', 'Nezapsaných zůstalo ještě 5 změn']);
        expect([1, 3].map(n => said('en', n).split(',')[0])).toEqual(['1 more change of the same sends was not written', '3 more changes of the same sends were not written']);
        expect([1, 3].map(n => said('de', n).split(',')[0])).toEqual(['1 weitere Änderung derselben Sendungen wurde nicht geschrieben', '3 weitere Änderungen derselben Sendungen wurden nicht geschrieben']);
        expect([1, 3, 5, 22].map(n => said('pl', n).split(' z ')[0])).toEqual(['Nie zapisano jeszcze 1 zmiany', 'Nie zapisano jeszcze 3 zmian', 'Nie zapisano jeszcze 5 zmian', 'Nie zapisano jeszcze 22 zmian']);
        setLanguage('en' as never);
    });
});

describe('the decision', () => {
    it('take with keys, keep and undo without; nothing else goes', () => {
        expect(deletedAskAnswer('take', [key(1), key(2), key(1)])).toEqual({ do: 'take', items: [key(1), key(2)] });
        expect(deletedAskAnswer('keep')).toEqual({ do: 'keep' });
        expect(deletedAskAnswer('undo')).toEqual({ do: 'undo' });
        for (const bad of [['take'], ['take', []], ['take', ['x']], ['keep', [key(1)]], ['own']] as [string, unknown?][]) expect(deletedAskAnswer(...bad)).toBeNull();
        const many = Array.from({ length: DELETED_ASK_MAX + 1 }, (_, i) => key(i));
        expect(deletedAskAnswer('take', many)).toBeNull();
        expect(deletedAskAnswer('take', many.slice(1))).not.toBeNull();
    });

    it('the answer read: the counts, how many were gone; another answer than asked is none', () => {
        expect(sanitizeDeletedAskWritten({ answer: 'take', taken: 2, kept: 1, missing: [key(9)] }, 'take')).toEqual({ answer: 'take', taken: 2, kept: 1, missing: 1 });
        expect(sanitizeDeletedAskWritten({ answer: 'keep', taken: 0, kept: 3 }, 'keep')).toEqual({ answer: 'keep', kept: 3 });
        expect(sanitizeDeletedAskWritten({ answer: 'undo', restored: 2 }, 'undo')).toEqual({ answer: 'undo', restored: 2 });
        expect(sanitizeDeletedAskWritten({ answer: 'keep' }, 'take')).toBeNull();
        expect(readDeletedAskWritten({ answer: 'take', taken: 2, kept: 1, missing: 1 })).toEqual({ answer: 'take', taken: 2, kept: 1, missing: 1 });
        expect(readDeletedAskWritten('take')).toBeNull();
    });

    it('goes to waiting/W-D of the bridge; one that is not valid is not sent', async () => {
        const sent: { url: string; method: string; body: unknown }[] = [];
        vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
            sent.push({ url, method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : null });
            return new Response(JSON.stringify(init.method === 'GET' ? { count: 1, items: [{ key: key(1), what: 'name' }] } : { answer: 'take', taken: 1, kept: 2 }), { status: 200 });
        });
        expect((await readDeletedAskPreview(BASE)).ok).toBe(true);
        expect((await answerDeletedAsk(BASE, { do: 'take', items: [key(1)] })).ok).toBe(true);
        expect((await answerDeletedAsk(BASE, { do: 'take', items: [] })).ok).toBe(false);
        expect(sent.map(s => [s.method, s.url.replace(/\?.*$/, ''), s.body])).toEqual([
            ['GET', `${BASE}/waiting/W-D/preview`, null], ['POST', `${BASE}/waiting/W-D`, { do: 'take', items: [key(1)] }]]);
    });

    it('from the overview\'s own window: the list, take, keep; no undo and no broken key', () => {
        const ask = (args: unknown) => readOverviewAction('waiting-deleted', args);
        expect(ask({ itemId: 'W-D', do: 'preview' })).toMatchObject({ args: { do: 'preview' } });
        expect(ask({ itemId: 'W-D', do: 'take', items: [key(1)] })).toMatchObject({ args: { do: 'take', items: [key(1)] } });
        expect(ask({ itemId: 'W-D', do: 'keep' })).toMatchObject({ args: { do: 'keep' } });
        for (const bad of [{ do: 'undo' }, { do: 'take', items: ['x'] }, { do: 'take' }, {}]) expect(ask({ itemId: 'W-D', ...bad })).toBeNull();
    });
});

describe('a value of an older window (`older`)', () => {
    beforeEach(() => setLanguage('en' as never));
    const item = { take: true, fact: 'value', older: true, values: { user: '1865', research: '1866' } };
    it('both values are read, one of them may be empty; said as the older and the newer one', () => {
        expect(waitingConflictFields(item).conflict).toMatchObject({ older: true, values: { user: '1865', research: '1866' } });
        expect(waitingConflictFields({ ...item, values: { user: '', research: '1866' } }).conflict).toMatchObject({ values: { user: '', research: '1866' } });
        expect(waitingConflictFields({ ...item, older: 'yes' }).conflict?.older).toBeUndefined();
        const older = conflictSidesSaid({ older: true }, { user: '1865', research: '1866' });
        expect(older).toContain('1865');
        expect(older).toContain('1866');
        expect(older).not.toBe(conflictSidesSaid({}, { user: '1865', research: '1866' }));
    });
    it('a deleted transcript, page or citation says what was deleted', () => {
        const said = ['source', 'cite'].map(gone => conflictSidesSaid({ gone } as never, { user: '', research: 'x' }));
        const whole = conflictSidesSaid({ gone: 'fact' } as never, { user: '', research: 'x' });
        for (const s of said) expect(s).not.toBe(whole);
    });
});
