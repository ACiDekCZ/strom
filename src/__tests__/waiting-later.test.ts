/**
 * A task set aside until its images are tried again, read alone to be saved by hand (0101, `waiting.later`):
 * the bridge's answer typed (unknown actions and a missing address borne), its refusals, and the request itself.
 * Invented data only.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { getWaitingLater, waitingLaterReply } from '../research-waiting-write.js';

afterEach(() => { vi.unstubAllGlobals(); });

const LATER = { at: '2026-11-21T14:30:00.000Z', tries: 2, recordset: 'B0012', images: '12-13' };
const item = (more: Record<string, unknown> = {}) => ({
    id: 'T0104', what: 'Matrika Lhota', kind: 'images', on: 'x', actions: ['images', 'folder', 'hum'],
    inbox: { dir: 'inbox/T0104', have: 0, want: 2, missing: [12, 13] }, later: LATER, ...more,
});

describe('a set-aside task read alone', () => {
    it('its item with when it is tried again; no address is fine, an unknown action too', () => {
        const r = waitingLaterReply(200, { item: item(), rev: 'h1' });
        expect(r).toMatchObject({ ok: true, item: { id: 'T0104', kind: 'images', later: LATER, inbox: { want: 2, missing: [12, 13] } } });
        expect(r.ok && r.item.actions).toEqual(expect.arrayContaining(['images', 'folder']));
        expect(r.ok && r.item.url).toBeFalsy();
    });

    it('not such a task: invalid, never half an item', () => {
        for (const body of [null, 'x', {}, { item: null }, { item: item({ later: undefined }) }, { item: item({ later: { at: 'soon' } }) },
            { item: item({ kind: 'letter' }) }, { item: item({ id: 'nic' }) }]) {
            expect(waitingLaterReply(200, body)).toMatchObject({ ok: false, code: 'invalid' });
        }
    });

    it('set aside no more, handed to another, the research busy', () => {
        expect(waitingLaterReply(404, { code: 'waiting.none' })).toMatchObject({ ok: false, code: 'none' });
        expect(waitingLaterReply(409, { code: 'task.handed' })).toMatchObject({ ok: false, code: 'handed' });
        expect(waitingLaterReply(503, { code: 'research.busy' })).toMatchObject({ ok: false, code: 'busy' });
    });

    it('asked by GET of the task itself; what is no task number never leaves', async () => {
        const asked: [string, string | undefined][] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
            asked.push([url.split('?')[0], init.method]);
            return { status: 200, json: async () => ({ item: item(), rev: 'h1' }), headers: { get: () => null } } as unknown as Response;
        }));
        expect(await getWaitingLater('http://127.0.0.1:9/tok', 'T0104')).toMatchObject({ ok: true });
        expect(await getWaitingLater('http://127.0.0.1:9/tok', '../T0104')).toMatchObject({ ok: false });
        expect(asked).toEqual([['http://127.0.0.1:9/tok/waiting/T0104', 'GET']]);
    });
});
