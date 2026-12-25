import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { personListAgentMethods } from '../ui/person-list-agent-ui.js';
import { DataManager } from '../data.js';
import { rememberListTask, pendingListTasks, type PendingListTask } from '../list-task-store.js';
import { strings } from '../strings.js';
import type { PersonId, PersonList, TreeId } from '../types.js';

/** A list's task in the research's queue (spec 190 U4 §9): its words, "Open the list ›", a dropped task. Invented data. */

const TREE = 'tree-q' as TreeId;
/** A fixed clock, away from midnight UTC: the task was given a minute before. */
const NOW = '2026-12-17T14:01:00.000Z';
const GIVEN = '2026-12-17T14:00:00.000Z';

const store = new Map<string, string>();
const fakeStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
};

const pending = (o: Partial<PendingListTask> = {}): PendingListTask => ({
    list: 'pl-9', name: 'Vystěhovalci do Ameriky', request: 'Vystěhovalci do Ameriky podle pramenů.', task: 'T0007', state: 'queued',
    at: GIVEN, ...o,
});

const inTree = {
    id: 'pl-1', name: 'Vojáci', dynamic: false, personIds: ['p1' as PersonId], updated: '2026-12-01T10:00:00.000Z',
    request: { text: 'Vojáci 1914–1918', at: '2026-12-17T10:00:00.000Z', task: 'T0004' },
} as PersonList;

/** The UI's `this` for the module's methods: Lists of people closed unless said. */
function ctx(o: { open?: boolean } = {}) {
    const c = {
        isPersonListsOpen: vi.fn(() => !!o.open),
        queuePersonListsRender: vi.fn(),
        showPersonLists: vi.fn(),
        listAgentSelectPending: vi.fn(),
        leaveOverviewSheet: vi.fn(),
        openQueueList: vi.fn(),
    };
    return c;
}

/** A button as the queue's row would hold it, without a DOM. */
interface FakeButton { type: string; className: string; textContent: string; dataset: Record<string, string>; onclick: ((e: { stopPropagation(): void }) => void) | null }

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(NOW));
    store.clear();
    vi.stubGlobal('localStorage', fakeStorage);
    vi.spyOn(DataManager, 'getCurrentTreeId').mockReturnValue(TREE);
    vi.spyOn(DataManager, 'getPersonLists').mockReturnValue([inTree]);
    vi.spyOn(DataManager, 'getPersonList').mockImplementation((id: string) => (id === inTree.id ? inTree : undefined));
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('a list\'s task in the queue\'s row (§9)', () => {
    it('says the list and its brief for a task of the kind list, in the tree or still waiting; nothing for others', () => {
        rememberListTask(TREE, pending());
        const view = personListAgentMethods.queueListTaskViews.call(ctx() as never);
        expect(view({ id: 'T0004', taskKind: 'list' })).toEqual({ text: strings.lists.agent.queueRow('Vojáci', 'Vojáci 1914–1918'), listId: 'pl-1' });
        expect(view({ id: 'T0007', taskKind: 'list' })).toEqual({
            text: strings.lists.agent.queueRow('Vystěhovalci do Ameriky', 'Vystěhovalci do Ameriky podle pramenů.'), listId: 'pl-9',
        });
        // Not a list's task, or one the app does not know: the research's own text stays.
        expect(view({ id: 'T0004', taskKind: 'instruction' })).toBeNull();
        expect(view({ id: 'T0099', taskKind: 'list' })).toBeNull();
    });

    it('reads the tree\'s lists once for one drawing of the queue', () => {
        const view = personListAgentMethods.queueListTaskViews.call(ctx() as never);
        view({ id: 'T0004', taskKind: 'list' });
        view({ id: 'T0005', taskKind: 'list' });
        expect(DataManager.getPersonLists).toHaveBeenCalledTimes(1);
    });

    it('puts "Open the list ›" after the kind, as the house page\'s link, without a mark; nothing without a list', () => {
        const made: FakeButton[] = [];
        vi.stubGlobal('document', {
            createElement: () => {
                const b: FakeButton = { type: '', className: '', textContent: '', dataset: {}, onclick: null };
                made.push(b);
                return b;
            },
        });
        const c = ctx();
        const appended: unknown[][] = [];
        const text = { append: (...a: unknown[]) => { appended.push(a); } } as unknown as HTMLElement;
        personListAgentMethods.appendQueueListLink.call(c as never, text, null);
        expect(made).toHaveLength(0);
        expect(appended).toHaveLength(0);
        personListAgentMethods.appendQueueListLink.call(c as never, text, { listId: 'pl-9' });
        expect(made).toHaveLength(1);
        const btn = made[0];
        expect(btn.type).toBe('button');
        expect(btn.className.split(' ')).toEqual(expect.arrayContaining(['link-button', 'live-queue-house', 'live-queue-list']));
        expect(btn.textContent).toBe(strings.lists.agent.openList);
        expect(btn.dataset.list).toBe('pl-9');
        expect(appended).toEqual([[' ', btn]]);
        // A click opens the list (the row's own click not reached).
        const stop = vi.fn();
        btn.onclick!({ stopPropagation: stop });
        expect(stop).toHaveBeenCalled();
        expect(c.openQueueList).toHaveBeenCalledWith('pl-9');
        // The overview over a narrow window closes first, the list is not under it (1225).
        expect(c.leaveOverviewSheet.mock.invocationCallOrder[0]).toBeLessThan(c.openQueueList.mock.invocationCallOrder[0]);
    });

    it('opens Lists of people on the list in the tree, else on its waiting row', () => {
        const c = ctx();
        personListAgentMethods.openQueueList.call(c as never, 'pl-1');
        expect(c.showPersonLists).toHaveBeenCalledWith({ listId: 'pl-1' });
        expect(c.listAgentSelectPending).not.toHaveBeenCalled();
        const w = ctx();
        personListAgentMethods.openQueueList.call(w as never, 'pl-9');
        expect(w.showPersonLists).toHaveBeenCalledWith();
        expect(w.listAgentSelectPending).toHaveBeenCalledWith('pl-9');
    });
});

describe('a waiting list\'s task dropped from the queue (§9)', () => {
    it('forgets the waiting list (its row goes) and gives it back for the toast; Undo brings it back as queued', () => {
        rememberListTask(TREE, pending({ state: 'running' }));
        const c = ctx({ open: true });
        const dropped = personListAgentMethods.listTaskDropped.call(c as never, 'T0007');
        expect(dropped?.list).toBe('pl-9');
        expect(dropped?.name).toBe('Vystěhovalci do Ameriky');
        expect(pendingListTasks(TREE)).toEqual([]);
        expect(c.queuePersonListsRender).toHaveBeenCalled();
        expect(strings.lists.agent.toastDropped(dropped!.name)).toContain('Vystěhovalci do Ameriky');
        personListAgentMethods.listTaskWoken.call(c as never, dropped!);
        expect(pendingListTasks(TREE)).toEqual([{ ...pending(), at: dropped!.at, state: 'queued' }]);
    });

    it('leaves alone a task it does not know; an addition to a list already in the tree goes quietly', () => {
        rememberListTask(TREE, pending({ list: 'pl-1', name: 'Vojáci', task: 'T0004', fill: true }));
        const c = ctx();
        expect(personListAgentMethods.listTaskDropped.call(c as never, 'T0099')).toBeNull();
        expect(pendingListTasks(TREE)).toHaveLength(1);
        // Nothing to say of the list (it stays as it is, no waiting row): only its entry goes.
        expect(personListAgentMethods.listTaskDropped.call(c as never, 'T0004')).toBeNull();
        expect(pendingListTasks(TREE)).toEqual([]);
    });

    it('does not bring back a list that has come with the tree meanwhile', () => {
        const c = ctx();
        personListAgentMethods.listTaskWoken.call(c as never, pending({ list: 'pl-1', task: 'T0004' }));
        expect(pendingListTasks(TREE)).toEqual([]);
    });
});
