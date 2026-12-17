/**
 * "Add from the brief" and "Save and add" of a list the tree has (spec 190 U4 §5): what the toast says, and when.
 * Regression: the toast "the agent found no more people" came on any change of the data as soon as the list's open
 * task was not this one — at once after "Save and add" (the brief saved before the task is in the tree) and after
 * any edit made here; it waits now for the queue to say the task ended and counts only the research's proposals.
 * Invented data only.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toasts: string[] = [];
vi.mock('../ui/toast.js', () => ({
    showToast: (text: string) => { toasts.push(text); return { dismiss() {} }; },
}));

import { agentAddedBy, endedFillTasks, fillTaskOutcome, personListAgentMethods } from '../ui/person-list-agent-ui.js';
import { LIST_TASK_GRACE_MS, pendingListTasks, rememberListTask, type PendingListTask } from '../list-task-store.js';
import { DataManager } from '../data.js';
import { setLanguage, strings } from '../strings.js';
import type { PersonId, PersonList } from '../types.js';

const id = (s: string) => s as PersonId;
const GIVEN = '2026-12-17T14:00:00.000Z';
const T0 = Date.parse(GIVEN);
/** "Now" of the toasts' tests: a fixed clock, away from midnight UTC, a minute after the task was given. */
const NOW = '2026-12-17T14:01:00.000Z';
const TREE = 'tree-fill';

const fill = (o: Partial<PendingListTask> = {}): PendingListTask => ({
    list: 'pl1', name: 'Emigrants', request: 'Emigrants to America', task: 'T0042', state: 'queued', at: GIVEN, fill: true, ...o,
});

function list(o: Partial<PersonList> = {}): PersonList {
    return {
        id: 'pl1', name: 'Emigrants', dynamic: false, sort: 'manual', updated: GIVEN, personIds: [id('orm')],
        request: { text: 'Emigrants to America', at: '2026-12-15T09:00:00.000Z' }, ...o,
    };
}

beforeEach(() => setLanguage('en'));

describe('when an addition ended (§5)', () => {
    it('ends when the queue no longer lists a task it listed, or one given more than the grace ago', () => {
        const p = fill();
        expect(endedFillTasks([p], [{ id: 'T0042' }], new Set(), T0 + 5_000)).toEqual([]);
        // Listed before, gone now: ended.
        expect(endedFillTasks([p], [], new Set(['T0042']), T0 + 5_000)).toEqual([p]);
        // Never listed: waits for the grace, then ended.
        expect(endedFillTasks([p], [], new Set(), T0 + 5_000)).toEqual([]);
        expect(endedFillTasks([p], [], new Set(), T0 + LIST_TASK_GRACE_MS + 1)).toEqual([p]);
        // A new list's task (not an addition) or one already done is not touched here.
        expect(endedFillTasks([fill({ fill: undefined })], [], new Set(['T0042']), T0 + 5_000)).toEqual([]);
        expect(endedFillTasks([fill({ state: 'done' })], [], new Set(['T0042']), T0 + 5_000)).toEqual([]);
    });

    it('counts the research\'s proposals of the task (or since it, unnamed); never people added here by hand', () => {
        const l = list({
            personIds: [id('orm'), id('tav'), id('ysa'), id('hand')],
            proposed: [
                { person: id('tav'), at: '2026-12-17T14:03:00.000Z', task: 'T0042' },
                { person: id('ysa'), at: '2026-12-17T14:04:00.000Z' },
                { person: id('old'), at: '2026-12-10T10:00:00.000Z' },
                { person: id('other'), at: '2026-12-17T14:05:00.000Z', task: 'T0040' },
            ],
        });
        expect(agentAddedBy(l, fill())).toBe(2);
    });

    it('says nothing before the task ended, whatever changed meanwhile; then added n, or none only with the tree caught up', () => {
        // The brief saved with the task (the list's own task is not this one): nothing yet.
        expect(fillTaskOutcome(list(), fill(), true)).toBeNull();
        expect(fillTaskOutcome(list({ personIds: [id('orm'), id('hand')] }), fill({ state: 'running' }), true)).toBeNull();
        const withTwo = list({ proposed: [{ person: id('tav'), at: '2026-12-17T14:03:00.000Z', task: 'T0042' }] });
        expect(fillTaskOutcome(withTwo, fill({ state: 'done' }), false)).toEqual({ added: 1 });
        // Ended with nothing in the tree yet: wait for the research's version, then "found no more".
        expect(fillTaskOutcome(list(), fill({ state: 'done' }), false)).toBeNull();
        expect(fillTaskOutcome(list(), fill({ state: 'done' }), true)).toEqual({ added: 0 });
    });
});

describe('the toasts of an addition (listTasksArrived)', () => {
    const store = new Map<string, string>();
    let current: PersonList;
    let caughtUp: boolean;
    const self = {
        listTasksCaughtUp: () => caughtUp,
        isPersonListsOpen: () => false,
        showPersonLists: () => {},
        personListsSelId: () => null,
        selectPersonList: () => {},
        queuePersonListsRender: () => {},
    };
    const arrived = () => (personListAgentMethods.listTasksArrived as (this: unknown) => void).call(self);

    beforeEach(() => {
        toasts.length = 0;
        store.clear();
        (globalThis as { localStorage?: unknown }).localStorage = {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => { store.set(k, v); },
            removeItem: (k: string) => { store.delete(k); },
        };
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(Date.parse(NOW));
        current = list();
        caughtUp = true;
        vi.spyOn(DataManager, 'getCurrentTreeId').mockReturnValue(TREE as never);
        vi.spyOn(DataManager, 'getPersonList').mockImplementation(lid => (lid === current.id ? current : undefined));
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        delete (globalThis as { localStorage?: unknown }).localStorage;
    });

    it('Save and add: the brief saved and a person added here bring no toast while the task waits', () => {
        rememberListTask(TREE, fill({ at: NOW, task: 'T0101' }));
        current = list({ request: { text: 'Emigrants to America by ship', at: NOW } });
        arrived();
        current = list({ personIds: [id('orm'), id('hand')] });
        arrived();
        expect(toasts).toEqual([]);
        expect(pendingListTasks(TREE).map(p => p.task)).toEqual(['T0101']);
    });

    it('the task ended: "the agent added n" from its proposals once, the entry forgotten', () => {
        rememberListTask(TREE, fill({ at: NOW, task: 'T0102', state: 'done' }));
        current = list({ personIds: [id('orm'), id('tav')], proposed: [{ person: id('tav'), at: NOW, task: 'T0102' }] });
        arrived();
        arrived();
        expect(toasts).toEqual([strings.lists.agent.toastAdded('Emigrants', 1)]);
        expect(pendingListTasks(TREE)).toEqual([]);
    });

    it('the task ended without proposals: "found no more" only once the tree has the research\'s version', () => {
        rememberListTask(TREE, fill({ at: NOW, task: 'T0103', state: 'done' }));
        caughtUp = false;
        arrived();
        expect(toasts).toEqual([]);
        caughtUp = true;
        arrived();
        expect(toasts).toEqual([strings.lists.agent.toastNone('Emigrants')]);
    });
});
