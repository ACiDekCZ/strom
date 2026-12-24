/**
 * "The file sent is missing N of M people" (1224, `waiting.missing`): the one
 * waiting item, its list and its decision as the research sends them
 * (untrusted), what a send's answer says of it and how it is counted.
 * Invented data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WAITING_MISSING_FEATURE, isMissingAskId, sanitizeSends, sanitizeSyncReply, sanitizeWaiting, deviceActionOfBridgeWrite } from '../research-link.js';
import { answerMissingAsk, readMissingAskPreview, readMissingAskWritten, sanitizeMissingAskPreview, sanitizeMissingAskWritten } from '../research-missing-ask.js';
import { replyNotWritten, withMissingAsk, writtenOf } from '../research-sync.js';
import { waitingSection, waitingTaskActions } from '../research-waiting.js';
import { decidedByPerson } from '../waiting-agent-text.js';
import { readOverviewAction } from '../windows/overview-window.js';
import { setLanguage, strings } from '../strings.js';

const BASE = 'http://127.0.0.1:4568/tok';
const ID = 'W-N-I0123';
const ITEM = { id: ID, kind: 'missing', section: 'decide', group: { key: 'app', name: 'Strom', kind: 'other' }, phase: 'todo', actions: ['answer'], on: '',
    at: '2026-12-24T09:10:00.000Z', what: 'V souboru chybí 153 z 435 osob', input: 'I0123', day: '2026-12-24', count: 153, of: 435,
    samples: [{ id: 'P0012', name: 'Anežka Bezinková' }, { id: 'x', name: 'A' }] };
const read = (items: unknown[], on = true) => sanitizeWaiting(items, true, false, false, false, false, false, false, false, false, on);

afterEach(() => { vi.unstubAllGlobals(); setLanguage('en' as never); });

describe('the waiting item', () => {
    it('one, a decision of a person, only with the feature and only well formed', () => {
        const [w] = read([ITEM]);
        expect(w).toMatchObject({ id: ID, kind: 'missing', missingAsk: { input: 'I0123', day: '2026-12-24', count: 153, of: 435, samples: [{ id: 'P0012', name: 'Anežka Bezinková' }] } });
        expect(waitingSection(w)).toBe('decide');
        expect(waitingTaskActions(w)).toBeNull();
        expect(decidedByPerson(w)).toBe(true);
        expect(read([ITEM], false)).toEqual([]);
        expect(read([ITEM, { ...ITEM, id: 'W-N-I0124' }])).toHaveLength(1);
        for (const bad of [{ id: 'W-N-1' }, { id: 'W-D' }, { count: 0 }, { count: '3' }, { of: 100 }, { of: undefined }]) expect(read([{ ...ITEM, ...bad }])).toEqual([]);
    });

    it('its id, and its decisions are the computer\'s, not a device\'s', () => {
        expect([ID, 'W-N-I', 'W-N-I1/x', 'W-S-I0123', null].map(isMissingAskId)).toEqual([true, false, false, false, false]);
        for (const what of ['keep', 'each', 'undo']) expect(deviceActionOfBridgeWrite('POST', `waiting/${ID}`, false, { do: what })).toBe('waiting-import');
    });
});

describe('the list and the decision', () => {
    it('takes each person once; the count covers what is not listed (`more`); the same between windows', () => {
        const p = sanitizeMissingAskPreview({ input: 'I0123', day: '2026-12-24', count: 2, of: 435, more: 7, items: [
            { id: 'P0012', name: 'Anežka Bezinková', backed: true }, { id: 'P0012', name: 'again' }, { id: 'nobody', name: 'x' }, null, { id: 'P0013', name: '' }] })!;
        expect(p).toEqual({ input: 'I0123', day: '2026-12-24', count: 9, of: 435, items: [{ id: 'P0012', name: 'Anežka Bezinková', backed: true }, { id: 'P0013', name: '' }] });
        expect(sanitizeMissingAskPreview(JSON.parse(JSON.stringify(p)))).toEqual(p);
        for (const bad of [null, {}, { count: 3 }]) expect(sanitizeMissingAskPreview(bad)).toBeNull();
    });

    it('the answer: its count, or not said; not ok is none', () => {
        expect(sanitizeMissingAskWritten({ ok: true, kept: 153, asked: 9 }, 'keep')).toEqual({ answer: 'keep', kept: 153 });
        expect(sanitizeMissingAskWritten({ ok: true, asked: 153 }, 'each')).toEqual({ answer: 'each', asked: 153 });
        expect(sanitizeMissingAskWritten({ ok: true }, 'undo')).toEqual({ answer: 'undo' });
        expect(sanitizeMissingAskWritten({ ok: false }, 'keep')).toBeNull();
        expect(readMissingAskWritten({ answer: 'keep', kept: 2 })).toEqual({ answer: 'keep', kept: 2 });
        expect(readMissingAskWritten({ answer: 'take' })).toBeNull();
    });

    it('goes to waiting/W-N-I… of the bridge; another id is not sent', async () => {
        const sent: unknown[] = [];
        vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
            sent.push([init.method, url.replace(/\?.*$/, ''), init.body ? JSON.parse(String(init.body)) : null]);
            return new Response(JSON.stringify(init.method === 'GET' ? { count: 1, of: 9, items: [{ id: 'P0012', name: 'A' }] } : { ok: true, kept: 1 }), { status: 200 });
        });
        expect((await readMissingAskPreview(BASE, ID)).ok).toBe(true);
        expect((await answerMissingAsk(BASE, ID, 'keep')).ok).toBe(true);
        expect((await answerMissingAsk(BASE, 'W-D', 'keep')).ok).toBe(false);
        expect(sent).toEqual([['GET', `${BASE}/waiting/${ID}/preview`, null], ['POST', `${BASE}/waiting/${ID}`, { do: 'keep' }]]);
    });

    it('from the overview\'s own window: the list and the two decisions; no undo, nothing taking all away', () => {
        for (const what of ['preview', 'keep', 'each']) expect(readOverviewAction('waiting-missing', { itemId: ID, do: what })).toMatchObject({ args: { itemId: ID, do: what } });
        for (const what of ['undo', 'take', undefined]) expect(readOverviewAction('waiting-missing', { itemId: ID, do: what })).toBeNull();
    });
});

describe('a send that left the question', () => {
    const REPLY = { ok: true, inbox: false, intake: 'a1b2c3', changes: 3, applied: 3, conflicts: [], missing: { id: ID, count: 153, of: 435 } };
    it('is read from its answer and its record only with the feature', () => {
        expect(sanitizeSyncReply(REPLY, [WAITING_MISSING_FEATURE]).missing).toEqual({ id: ID, count: 153, of: 435 });
        expect(sanitizeSyncReply(REPLY, []).missing).toBeUndefined();
        for (const missing of [null, [], { id: 'X0001', count: 1, of: 2 }, { id: ID, count: 0, of: 2 }]) expect(sanitizeSyncReply({ ...REPLY, missing }, [WAITING_MISSING_FEATURE]).missing).toBeUndefined();
        const rec = { intake: 'a1b2c3', state: 'written', at: '2026-12-24T09:10:00Z', missing: REPLY.missing };
        expect(sanitizeSends([rec], false, false, true)![0].missing).toEqual({ id: ID, count: 153, of: 435 });
        expect(sanitizeSends([rec])![0].missing).toBeUndefined();
    });

    it('is one of the changes counted, nothing of it written and nothing of it not written', () => {
        const nw = replyNotWritten(sanitizeSyncReply(REPLY, [WAITING_MISSING_FEATURE]), { written: true, codes: true, removedOn: true, asks: 1 });
        expect(nw).toMatchObject({ count: 0, unexplained: 0 });
        expect(writtenOf(3, 1)).toBe(2);
        expect(withMissingAsk(undefined, REPLY.missing)).toEqual({ conflicts: null, refs: [], missing: true });
        expect(withMissingAsk({ conflicts: 1, refs: ['P0001'] }, undefined)).toEqual({ conflicts: 1, refs: ['P0001'] });
    });
});

it('the title in every language, with the right form of the number', () => {
    const said = (lang: string, n: number, of: number): string => { setLanguage(lang as never); return strings.live.missingAsk.title(n, of); };
    expect(said('en', 153, 435)).toBe('Missing from the file sent: 153 of 435 people');
    expect(said('cs', 153, 435)).toBe('V odeslaném souboru chybí 153 z 435 osob');
    expect(said('de', 153, 435)).toBe('In der gesendeten Datei fehlen 153 von 435 Personen');
    expect(said('pl', 153, 435)).toBe('W wysłanym pliku brakuje 153 z 435 osób');
});
