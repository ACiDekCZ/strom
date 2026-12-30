/**
 * A list's task for the agent through the bridge (spec 190 U4, §4): the bodies sent, the answer read, every refusal
 * with its kind, a busy research's wait, the one quiet retry after sending the tree for a list the research does not
 * know yet; the device's remembered tasks of a tree (≤ 50, ≤ 30 days, one per list) and their states from the queue.
 * Invented lists only.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    LIST_TASK_RETRY_DEFAULT_S, LIST_TASK_RETRY_MAX_S, createListTask, listTaskBody, listTaskErrorOf, parseListTaskGiven,
} from '../list-task-bridge.js';
import {
    LIST_TASKS_MAX, forgetListTask, listTasksKey, pendingListTasks, rememberListTask, updateListTaskStates, type ListTaskStorage,
    type PendingListTask,
} from '../list-task-store.js';
import {
    LISTS_AGENT_FEATURE, QUEUE_TASK_KINDS, RESEARCH_BRIDGE_MARKS, deviceAllows, queueTaskKindOf, researchShowcaseShown,
} from '../research-link.js';

const BASE = 'http://127.0.0.1:7777/abc123';
const GIVEN = { list: 'L7', task: 'T0042', again: false, made: true, head: '9b8c7d6e5f40', parent: '3f2a9c1e5b7d' };

afterEach(() => vi.unstubAllGlobals());

type Call = { url: string; body: unknown };
function stub(...answers: (Response | Error)[]): Call[] {
    const calls: Call[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)) });
        const a = answers.shift() ?? new Error('no more answers');
        if (a instanceof Error) throw a;
        return a;
    });
    return calls;
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

describe('the body of a list’s task', () => {
    it('a new list: its name and brief trimmed, the highlight as the app keeps it', () => {
        expect(listTaskBody({ name: '  Soldiers ', request: ' Soldiers of the war\r\nwith a source ' }))
            .toEqual({ body: { name: 'Soldiers', request: 'Soldiers of the war\nwith a source' } });
        const alert = { on: true, symbol: { t: 'emoji', v: '⚔️' }, where: { card: true, table: false }, gift: false } as const;
        const made = listTaskBody({ name: 'Soldiers', request: 'Soldiers', alert });
        expect(made && 'body' in made && made.body.alert).toMatchObject({ on: true, symbol: { t: 'emoji', v: '⚔️' } });
    });

    it('a list of the tree: its id, with a new brief or none (the stored one)', () => {
        expect(listTaskBody({ list: 'L7' })).toEqual({ body: { list: 'L7' } });
        expect(listTaskBody({ list: 'L7', request: 'Both wars' })).toEqual({ body: { list: 'L7', request: 'Both wars' } });
    });

    it('no name or list: nothing to send; no brief or one over 2 000 characters: list.request before sending', () => {
        expect(listTaskBody({ name: ' ', request: 'Soldiers' })).toBeNull();
        expect(listTaskBody({ list: '' })).toBeNull();
        expect(listTaskBody({ name: 'Soldiers', request: '  ' })).toEqual({ refused: 'list.request' });
        expect(listTaskBody({ list: 'L7', request: ' ' })).toEqual({ refused: 'list.request' });
        expect(listTaskBody({ name: 'Soldiers', request: 'x'.repeat(2001) })).toEqual({ refused: 'list.request' });
        expect(listTaskBody({ name: 'Soldiers', request: 'x'.repeat(2000) })).not.toHaveProperty('refused');
    });
});

describe('the answer', () => {
    it('is read with its list, task, again, made and heads; anything else is no answer', () => {
        expect(parseListTaskGiven(GIVEN)).toEqual(GIVEN);
        expect(parseListTaskGiven({ list: 'L7', task: 'T5', again: true, head: 'nothex!' })).toEqual({ list: 'L7', task: 'T5', again: true, made: false });
        expect(parseListTaskGiven({ list: 'L7', task: 'X5' })).toBeNull();
        expect(parseListTaskGiven({ task: 'T5' })).toBeNull();
        expect(parseListTaskGiven('ok')).toBeNull();
    });

    it('every refusal by its code; a busy research’s wait from Retry-After (seconds or a date), else 30 s, at most 10 min', () => {
        for (const code of ['list.exists', 'list.request', 'list.auto', 'list.agent', 'list.large', 'lists.task', 'list.unknown', 'list.kind']) {
            expect(listTaskErrorOf({ status: 409, body: { code, text: 'Said.' } })).toEqual({ kind: code, status: 409, code, text: 'Said.' });
        }
        expect(listTaskErrorOf({ status: 400, body: { code: 'list.body' } }).kind).toBe('other');
        expect(listTaskErrorOf({ status: 500, body: 'oops' })).toEqual({ kind: 'other', status: 500, code: '', text: '' });
        expect(listTaskErrorOf(null)).toEqual({ kind: 'net', status: 0, code: 'down', text: '' });
        expect(listTaskErrorOf({ status: 503, body: { code: 'research.busy' }, retryAfter: '12' }).retryAfter).toBe(12);
        const now = Date.parse('2026-12-17T14:00:00Z');
        expect(listTaskErrorOf({ status: 503, body: { code: 'research.busy' }, retryAfter: 'Thu, 17 Dec 2026 14:01:30 GMT' }, now).retryAfter).toBe(90);
        expect(listTaskErrorOf({ status: 503, body: { code: 'research.busy' }, retryAfter: null }).retryAfter).toBe(LIST_TASK_RETRY_DEFAULT_S);
        expect(listTaskErrorOf({ status: 503, body: {}, retryAfter: '99999' })).toMatchObject({ kind: 'research.busy', retryAfter: LIST_TASK_RETRY_MAX_S });
        expect(listTaskErrorOf({ status: 503, body: { code: 'research.busy', retryAfter: 7 } }).retryAfter).toBe(7);
    });
});

describe('createListTask', () => {
    it('posts once to /lists/task and gives the answer; again:true only updated the open task', async () => {
        const calls = stub(json(GIVEN), json({ ...GIVEN, again: true, made: false }));
        expect(await createListTask(BASE, { name: 'Soldiers', request: 'Soldiers of the war' })).toEqual({ ok: true, value: GIVEN });
        expect(calls[0].url).toMatch(/^http:\/\/127\.0\.0\.1:7777\/abc123\/lists\/task(\?|$)/);
        expect(calls[0].body).toEqual({ name: 'Soldiers', request: 'Soldiers of the war' });
        const again = await createListTask(BASE, { list: 'L7' });
        expect(again).toMatchObject({ ok: true, value: { again: true, made: false } });
        expect(calls).toHaveLength(2);
    });

    it('a refusal with its kind and the research’s sentence; a busy research with its wait', async () => {
        stub(json({ code: 'list.exists', text: 'A list of that name exists.' }, 409));
        expect(await createListTask(BASE, { name: 'Soldiers', request: 'x' }))
            .toEqual({ ok: false, error: { kind: 'list.exists', status: 409, code: 'list.exists', text: 'A list of that name exists.' } });
        stub(json({ code: 'research.busy' }, 503, { 'Retry-After': '45' }));
        expect(await createListTask(BASE, { list: 'L7' })).toMatchObject({ ok: false, error: { kind: 'research.busy', retryAfter: 45 } });
        stub(new Error('refused'));
        expect(await createListTask(BASE, { list: 'L7' })).toMatchObject({ ok: false, error: { kind: 'net' } });
        stub(json({ nonsense: true }));
        expect(await createListTask(BASE, { list: 'L7' })).toMatchObject({ ok: false, error: { kind: 'other' } });
    });

    it('nothing is sent for a missing name, brief or base', async () => {
        const calls = stub(json(GIVEN));
        expect(await createListTask(BASE, { name: 'Soldiers', request: 'x'.repeat(2001) })).toMatchObject({ ok: false, error: { kind: 'list.request' } });
        expect(await createListTask(BASE, { name: '', request: 'x' })).toMatchObject({ ok: false, error: { kind: 'other' } });
        expect(await createListTask('', { list: 'L7' })).toMatchObject({ ok: false });
        expect(calls).toHaveLength(0);
    });

    it('list.unknown: the tree sent, then the task once more; a second list.unknown stays', async () => {
        const calls = stub(json({ code: 'list.unknown' }, 404), json(GIVEN));
        const sendTree = vi.fn(async () => undefined);
        expect(await createListTask(BASE, { list: 'L7', request: 'Both wars' }, { sendTree })).toEqual({ ok: true, value: GIVEN });
        expect(sendTree).toHaveBeenCalledTimes(1);
        expect(calls.map(c => c.body)).toEqual([{ list: 'L7', request: 'Both wars' }, { list: 'L7', request: 'Both wars' }]);

        const twice = stub(json({ code: 'list.unknown' }, 404), json({ code: 'list.unknown' }, 404), json(GIVEN));
        const failing = vi.fn(async () => { throw new Error('sync failed'); });
        expect(await createListTask(BASE, { list: 'L7' }, { sendTree: failing })).toMatchObject({ ok: false, error: { kind: 'list.unknown' } });
        expect(twice).toHaveLength(2);
        // Without a way to send the tree: no second try.
        const once = stub(json({ code: 'list.unknown' }, 404), json(GIVEN));
        expect(await createListTask(BASE, { list: 'L7' })).toMatchObject({ ok: false, error: { kind: 'list.unknown' } });
        expect(once).toHaveLength(1);
    });
});

describe('the bridge’s research-link entries', () => {
    it('the feature, the queue kind, the marks, a device and the showcase', () => {
        expect(LISTS_AGENT_FEATURE).toBe('lists.agent');
        expect(QUEUE_TASK_KINDS).toContain('list');
        expect(queueTaskKindOf('list')).toBe('list');
        expect(queueTaskKindOf('LIST')).toBe('list');
        expect(RESEARCH_BRIDGE_MARKS['list-task']).toBe('bridgeAgent');
        expect(RESEARCH_BRIDGE_MARKS['list-describe']).toBe('bridgeAgent');
        expect(deviceAllows('list-task', ['lists.task'], ['lists.agent'])).toBe(true);
        expect(deviceAllows('list-task', [], ['lists.agent'])).toBe(false);
        expect(deviceAllows('list-describe', ['lists.task'], ['lists.agent'])).toBe(true);
        expect(deviceAllows('list-describe', [], ['lists.agent'])).toBe(false);
        expect(researchShowcaseShown('list-task')).toBe('hide');
    });
});

describe('the remembered tasks of a tree', () => {
    const NOW = Date.parse('2026-12-17T14:00:00Z');
    const memory = (): ListTaskStorage & { map: Map<string, string> } => {
        const map = new Map<string, string>();
        return { map, getItem: k => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: k => void map.delete(k) };
    };
    const entry = (list: string, at: string, over: Partial<PendingListTask> = {}): PendingListTask =>
        ({ list, name: `List ${list}`, request: 'Soldiers', task: 'T1', state: 'queued', at, ...over });

    it('one per list, per tree, oldest first; forgotten when the list came', () => {
        const s = memory();
        rememberListTask('t1', entry('L1', '2026-12-16T10:00:00Z'), s, NOW);
        rememberListTask('t1', entry('L2', '2026-12-15T10:00:00Z', { fill: true }), s, NOW);
        rememberListTask('t1', entry('L1', '2026-12-17T10:00:00Z', { task: 'T2' }), s, NOW);
        rememberListTask('t2', entry('L9', '2026-12-17T10:00:00Z'), s, NOW);
        expect(pendingListTasks('t1', s, NOW).map(e => [e.list, e.task, e.fill])).toEqual([['L2', 'T1', true], ['L1', 'T2', undefined]]);
        expect(pendingListTasks('t2', s, NOW).map(e => e.list)).toEqual(['L9']);
        forgetListTask('t1', 'L1', s);
        forgetListTask('t1', 'L2', s);
        expect(s.map.has(listTasksKey('t1'))).toBe(false);
        expect(s.map.has(listTasksKey('t2'))).toBe(true);
    });

    it('at most 50, none older than 30 days, broken entries and a failing storage ignored', () => {
        const s = memory();
        for (let i = 0; i < 60; i++) rememberListTask('t', entry(`L${i}`, new Date(NOW - (60 - i) * 60_000).toISOString()), s, NOW);
        const kept = pendingListTasks('t', s, NOW);
        expect(kept).toHaveLength(LIST_TASKS_MAX);
        expect(kept[0].list).toBe('L10');
        expect(pendingListTasks('t', s, NOW + 31 * 86_400_000)).toEqual([]);
        s.map.set(listTasksKey('u'), JSON.stringify([{ list: 'L1' }, 'x', entry('L2', '2026-12-16T10:00:00Z', { state: 'odd' as never })]));
        expect(pendingListTasks('u', s, NOW)).toEqual([entry('L2', '2026-12-16T10:00:00Z')]);
        s.map.set(listTasksKey('v'), '{not json');
        expect(pendingListTasks('v', s, NOW)).toEqual([]);
        const broken: ListTaskStorage = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); }, removeItem: () => {} };
        expect(() => rememberListTask('t', entry('L1', '2026-12-16T10:00:00Z'), broken, NOW)).not.toThrow();
        expect(pendingListTasks('t', null, NOW)).toEqual([]);
    });

    it('the queue’s list tasks change their states; other kinds do not', () => {
        const s = memory();
        rememberListTask('t', entry('L1', '2026-12-16T10:00:00Z', { task: 'T5' }), s, NOW);
        expect(updateListTaskStates('t', [{ id: 'T5', taskKind: 'verify', state: 'running' }], s, NOW)).toBe(false);
        expect(updateListTaskStates('t', [{ id: 'T5', taskKind: 'list', state: 'running' }], s, NOW)).toBe(true);
        expect(pendingListTasks('t', s, NOW)[0].state).toBe('running');
        expect(updateListTaskStates('t', [{ id: 'T5', taskKind: 'list', state: 'running' }], s, NOW)).toBe(false);
    });
});
