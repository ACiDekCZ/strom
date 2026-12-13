/**
 * The contract of the Research overview in a window of its own (spec 079 K3):
 * a snapshot crosses as a structured clone and names nothing of the bridge's
 * address or token; a session gives up its stream, timers and promise chain;
 * the actions an overview window may ask for are checked before they run (a
 * research link is named, never an address).
 */

import { describe, it, expect } from 'vitest';
import type { LiveSession } from '../../ui/research-ui.js';
import {
    OVERVIEW_ACTION_IDS, OVERVIEW_ACTIONS_TO_MAIN, bridgeSecrets, cloneSafe, overviewSessionData, overviewSessionFromData, readOverviewAction,
} from '../overview-window.js';

const BASE = 'http://127.0.0.1:47123/b/Zq8tY2kQw9xLmN4p/';

class FakeEventSource { close(): void { /* nothing */ } }

function session(): LiveSession {
    return {
        bridge: { base: BASE, status: `${BASE}status`, ged: `${BASE}ged`, events: `${BASE}events`, log: `${BASE}log` },
        researchId: 'R1', treeId: 't1', name: 'Okurkovi', head: 'abc', headAt: '', working: [], waiting: [
            { id: 'W1', kind: 'question', title: 'Answer it', note: `see ${BASE}x` },
        ], features: null, accepts: null, queue: [], queueMore: 0, update: null, spend: null, lastIntake: null, researches: [],
        autoCollapsed: new Set(['queue']), seenWaiting: new Set(['W1']), waitingPendingOpen: new Set(), overviewShown: new Set(),
        waitingView: { open: new Set(['W1']) }, seenInSection: 0, startedAt: 1, startPersons: 2, startSources: 3, overview: true,
        logged: false, changes: [], adds: [], recent: null, ended: false, collapsed: false, seenChanges: 0,
        es: new FakeEventSource(), timer: setTimeout(() => {}, 0), statusSoon: setTimeout(() => {}, 0), failures: 0, lostSince: null,
        chain: Promise.resolve(),
    } as unknown as LiveSession;
}

describe('the snapshot crosses windows', () => {
    it('a session: no bridge, stream, timers or chain; a structured clone takes it; the token is nowhere', () => {
        const s = session();
        const data = overviewSessionData(s, bridgeSecrets(s.bridge.base));
        for (const k of ['bridge', 'es', 'timer', 'statusSoon', 'chain']) expect(k in data).toBe(false);
        const cloned = structuredClone(data);
        expect(cloned.name).toBe('Okurkovi');
        expect(cloned.autoCollapsed).toEqual(new Set(['queue']));
        expect(JSON.stringify({ ...cloned, sets: [...cloned.seenWaiting] })).not.toContain('Zq8tY2kQw9xLmN4p');
        // A string naming the bridge is left out, the item stays.
        expect(cloned.waiting[0]).toEqual({ id: 'W1', kind: 'question', title: 'Answer it' });
        clearTimeout(s.timer!);
        clearTimeout(s.statusSoon!);
    });

    it('cloneSafe leaves out functions, promises, DOM-like and other class instances; keeps Maps, Sets and Dates', () => {
        const out = cloneSafe({
            n: 1, f: () => 1, p: Promise.resolve(), c: new FakeEventSource(), list: [1, () => 2, 'x'],
            m: new Map<string, unknown>([['a', 1], ['b', () => 1]]), d: new Date(5), nested: { ok: true, bad: Symbol('s') },
        }) as Record<string, unknown>;
        expect(out).toEqual({ n: 1, list: [1, null, 'x'], m: new Map([['a', 1]]), d: new Date(5), nested: { ok: true } });
        expect(() => structuredClone(out)).not.toThrow();
    });

    it('bridgeSecrets: the address and its token, whatever form the address takes', () => {
        expect(bridgeSecrets(BASE, null, '')).toEqual(expect.arrayContaining([BASE, 'Zq8tY2kQw9xLmN4p']));
        expect(bridgeSecrets('http://127.0.0.1:1/?t=SECRETSECRET')).toContain('t=SECRETSECRET');
    });

    it('the window\'s session has an empty bridge: nothing it draws reaches the bridge', () => {
        const s = overviewSessionFromData(overviewSessionData(session(), [BASE]));
        expect(s.bridge).toEqual({ base: '', status: '', ged: '', events: '', log: '' });
        expect(s.es).toBeNull();
        expect(s.timer).toBeNull();
    });
});

describe('the actions an overview window may ask for', () => {
    it('every action of the list is known to the check', () => {
        expect(new Set(OVERVIEW_ACTION_IDS).size).toBe(OVERVIEW_ACTION_IDS.length);
        for (const id of OVERVIEW_ACTIONS_TO_MAIN) expect(OVERVIEW_ACTION_IDS).toContain(id);
    });

    it('valid ones pass with only what they take', () => {
        expect(readOverviewAction('show-person', { personId: 'P1', extra: 1 })).toEqual({ action: 'show-person', args: { personId: 'P1' } });
        expect(readOverviewAction('line-move', { directionId: 'D1', move: { drop: 2 } })).toEqual({ action: 'line-move', args: { directionId: 'D1', move: { drop: 2 } } });
        expect(readOverviewAction('waiting-audit', { itemId: 'T0412', do: 'keep' })).toEqual({ action: 'waiting-audit', args: { itemId: 'T0412', do: 'keep' } });
        // Fix only with the preview's stamp (spec 109 §2); its preview read and Undo with the item alone.
        expect(readOverviewAction('waiting-audit', { itemId: 'T0412', do: 'fix' })).toBeNull();
        expect(readOverviewAction('waiting-audit', { itemId: 'T0412', do: 'fix', expect: 'T0412@2026-11-12T09:14:03Z' }))
            .toEqual({ action: 'waiting-audit', args: { itemId: 'T0412', do: 'fix', expect: 'T0412@2026-11-12T09:14:03Z' } });
        expect(readOverviewAction('waiting-audit', { itemId: 'T0412', do: 'preview', expect: 'x' })).toEqual({ action: 'waiting-audit', args: { itemId: 'T0412', do: 'preview' } });
        expect(readOverviewAction('waiting-audit', { itemId: 'T0412', do: 'unfix' })).toEqual({ action: 'waiting-audit', args: { itemId: 'T0412', do: 'unfix' } });
        expect(readOverviewAction('waiting-audit', { itemId: 'T0412', do: 'fix', expect: 'x'.repeat(121) })).toBeNull();
        expect(readOverviewAction('waiting-audit', { itemId: 'T0412', do: 'delete' })).toBeNull();
        expect(readOverviewAction('hover-person', { personId: null })).toEqual({ action: 'hover-person', args: { personId: null } });
        expect(readOverviewAction('turn-on', undefined)).toEqual({ action: 'turn-on' });
        expect(readOverviewAction('direction-found', { directionId: 'D1' })).toEqual({ action: 'direction-found', args: { directionId: 'D1' } });
        expect(readOverviewAction('research-link', { link: 'chat', params: { tree: 'other', person: 'P0012' } }))
            .toEqual({ action: 'research-link', args: { link: 'chat', params: { person: 'P0012' } } });
        // Work on the queue (spec 052 §5): the choice as text, the agent's toast in the main window.
        expect(readOverviewAction('research-link', { link: 'work', params: { workDo: 'tasks', n: '7' }, kind: 'agent' }))
            .toEqual({ action: 'research-link', args: { link: 'work', params: { workDo: 'tasks', n: '7' }, kind: 'agent' } });
        // The run's own agent, model and effort (spec 181 §3) pass unchanged, an empty model too.
        const runWith = { workDo: 'loop', runWith: { agent: 'opencode', model: '', effort: 'high' } };
        expect(readOverviewAction('research-link', { link: 'work', params: runWith, kind: 'agent' }))
            .toEqual({ action: 'research-link', args: { link: 'work', params: runWith, kind: 'agent' } });
        expect(readOverviewAction('research-link', { link: 'work', params: { workDo: 'tasks', workTasks: ['T0412', 'T0413'], runWith: { model: 'sonnet' } } }))
            .toEqual({ action: 'research-link', args: { link: 'work', params: { workDo: 'tasks', workTasks: ['T0412', 'T0413'], runWith: { model: 'sonnet' } } } });
        // A page of the queue or of its search (spec 052 §1 in the window): the filter, the text as the bridge takes it, where and how many.
        expect(readOverviewAction('queue-list', { filter: { state: 'next' }, from: 50, count: 50, slot: 'queue' }))
            .toEqual({ action: 'queue-list', args: { filter: { state: 'next' }, from: 50, count: 50 } });
        expect(readOverviewAction('queue-list', { filter: { research: 'G0002', q: '  Fíška  ' }, from: 0, count: 50 }))
            .toEqual({ action: 'queue-list', args: { filter: { research: 'G0002', q: 'Fíška' }, from: 0, count: 50 } });
        expect(readOverviewAction('queue-list', { filter: { q: 'x'.repeat(150) }, from: 0, count: 50 }))
            .toEqual({ action: 'queue-list', args: { filter: { q: 'x'.repeat(100) }, from: 0, count: 50 } });
        // An empty text: the queue's own pages.
        expect(readOverviewAction('queue-list', { filter: { q: '   ' }, from: 0, count: 50 }))
            .toEqual({ action: 'queue-list', args: { filter: {}, from: 0, count: 50 } });
        // The Queue's filter by tags (spec 180): several kinds and lines, "up next"; anything else refused.
        expect(readOverviewAction('queue-list', { filter: { kinds: ['records', 'census'], researches: ['G0001', 'G0002'], own: 'next' }, from: 0, count: 50 }))
            .toEqual({ action: 'queue-list', args: { filter: { kinds: ['records', 'census'], researches: ['G0001', 'G0002'], own: 'next' }, from: 0, count: 50 } });
        expect(readOverviewAction('queue-list', { filter: { kinds: ['letters'] }, from: 0, count: 50 })).toBeNull();
        expect(readOverviewAction('queue-list', { filter: { own: 'last' }, from: 0, count: 50 })).toBeNull();
        // A task's own place in the queue (K3 – S2 #1): written by the main window.
        expect(readOverviewAction('queue-order', { task: 'T1', do: 'next', extra: 1 })).toEqual({ action: 'queue-order', args: { task: 'T1', do: 'next' } });
        expect(readOverviewAction('queue-order', { task: 'T1', do: 'default' })).toEqual({ action: 'queue-order', args: { task: 'T1', do: 'default' } });
        // queue.next's Undo: the place before, as the bridge said it.
        expect(readOverviewAction('queue-order', { task: 'T1', do: 'restore', was: { own: 'next', at: '2026-11-13T08:00:00Z' } }))
            .toEqual({ action: 'queue-order', args: { task: 'T1', do: 'restore', was: { own: 'next', at: '2026-11-13T08:00:00Z' } } });
        expect(readOverviewAction('queue-order', { task: 'T1', do: 'restore', was: {} })).toEqual({ action: 'queue-order', args: { task: 'T1', do: 'restore', was: {} } });
        expect(readOverviewAction('queue-order', { task: 'T1', do: 'restore' })).toBeNull();
        expect(readOverviewAction('queue-order', { task: 'T1', do: 'restore', was: { own: 'next' } })).toBeNull();
        // The tree's "Verifying" (D): the bulk dialog opens in the main window (brought forward), Stop is written there.
        expect(readOverviewAction('verify-bulk', { extra: 1 })).toEqual({ action: 'verify-bulk' });
        expect(readOverviewAction('verify-stop', undefined)).toEqual({ action: 'verify-stop' });
        expect(OVERVIEW_ACTIONS_TO_MAIN.has('verify-bulk')).toBe(true);
        expect(OVERVIEW_ACTIONS_TO_MAIN.has('verify-stop')).toBe(false);
        // The tree's choice beside "Outside the directions": Research for this tree opens in the main window (brought forward).
        expect(readOverviewAction('offline-settings', { extra: 1 })).toEqual({ action: 'offline-settings' });
        expect(OVERVIEW_ACTIONS_TO_MAIN.has('offline-settings')).toBe(true);
        // Settings… of "Faster by downloading" (spec 105 §3): Research for this tree at Books in the main window (brought forward).
        expect(readOverviewAction('books-settings', { extra: 1 })).toEqual({ action: 'books-settings' });
        expect(OVERVIEW_ACTIONS_TO_MAIN.has('books-settings')).toBe(true);
        // The pill's light ended (a filter with nobody left): the kind it lit.
        expect(readOverviewAction('highlight-end', { kind: 'changed', label: 'x' })).toEqual({ action: 'highlight-end', args: { kind: 'changed' } });
        expect(OVERVIEW_ACTIONS_TO_MAIN.has('highlight-end')).toBe(false);
    });

    it('anything else is refused', () => {
        expect(readOverviewAction('eval', {})).toBeNull();
        expect(readOverviewAction('show-person', { personId: '' })).toBeNull();
        expect(readOverviewAction('line-state', { directionId: 'D1', do: 'delete' })).toBeNull();
        expect(readOverviewAction('line-move', { directionId: 'D1', move: { drop: -1 } })).toBeNull();
        expect(readOverviewAction('follow-view', { view: 'table' })).toBeNull();
        // A research link is one of the research's actions with plain parameters, never an address.
        expect(readOverviewAction('research-link', { link: 'https://example.org' })).toBeNull();
        expect(readOverviewAction('research-link', { link: 'chat', params: { person: { toString: 1 } } })).toBeNull();
        expect(readOverviewAction('research-link', { link: 'work', params: { workDo: 'loop', runWith: { agent: 7 } } })).toBeNull();
        expect(readOverviewAction('research-link', { link: 'work', params: { workDo: 'loop', runWith: { url: 'x' } } })).toBeNull();
        expect(readOverviewAction('research-link', { link: 'work', params: { workDo: 'loop', runWith: ['claude'] } })).toBeNull();
        expect(readOverviewAction('waiting-file', { itemId: 'W1', file: 'not a file' })).toBeNull();
        // spec 185: an answer's files are files only; "Replace with this one" needs the answer's time it replaces.
        expect(readOverviewAction('waiting-answer', { itemId: 'W1', text: 'x', files: ['not a file'] })).toBeNull();
        expect(readOverviewAction('waiting-answer-edit', { itemId: 'W1', text: 'x' })).toBeNull();
        expect(readOverviewAction('waiting-answer-edit', { itemId: 'W1', text: 'x', expect: '2026-12-13T10:00:00Z' }))
            .toEqual({ action: 'waiting-answer-edit', args: { itemId: 'W1', text: 'x', expect: '2026-12-13T10:00:00Z' } });
        if (typeof File !== 'undefined') {
            const f = new File(['a'], 'odpoved.pdf', { type: 'application/pdf' });
            expect(readOverviewAction('waiting-answer', { itemId: 'W1', text: 'x', files: [f] })).toEqual({ action: 'waiting-answer', args: { itemId: 'W1', text: 'x', files: [f] } });
        }
        expect(readOverviewAction('queue-list', { filter: { state: 'all' }, from: 0, count: 50 })).toBeNull();
        expect(readOverviewAction('queue-list', { filter: { q: 7 }, from: 0, count: 50 })).toBeNull();
        expect(readOverviewAction('queue-list', { filter: {}, from: -1, count: 50 })).toBeNull();
        expect(readOverviewAction('queue-list', { filter: {}, from: 0, count: 500 })).toBeNull();
        expect(readOverviewAction('queue-list', { filter: {}, from: 0 })).toBeNull();
        // The lists' old asks (the pages came with the snapshot then): no longer actions.
        expect(readOverviewAction('queue-more', { filter: {}, slot: 'queue' })).toBeNull();
        expect(readOverviewAction('queue-retry', { filter: {}, slot: 'queue' })).toBeNull();
        expect(OVERVIEW_ACTION_IDS).not.toContain('queue-more');
        expect(readOverviewAction('queue-order', { task: 'T1', do: 'first' })).toBeNull();
        expect(readOverviewAction('queue-order', { task: '', do: 'next' })).toBeNull();
        // The Queue's selection (spec 180 K1): its run's write or its Undo, checked as the bridge would.
        expect(readOverviewAction('queue-bulk', { do: 'next', tasks: ['T1', 'T2'] })).toEqual({ action: 'queue-bulk', args: { do: 'next', tasks: ['T1', 'T2'] } });
        expect(readOverviewAction('queue-bulk', { do: 'restore', was: [{ task: 'T1', state: 'parked', until: '2027-01-05' }] }))
            .toEqual({ action: 'queue-bulk', args: { do: 'restore', was: [{ task: 'T1', state: 'parked', until: '2027-01-05' }] } });
        expect(readOverviewAction('queue-bulk', { do: 'next', tasks: [] })).toBeNull();
        expect(readOverviewAction('queue-bulk', { do: 'first', tasks: ['T1'] })).toBeNull();
        expect(readOverviewAction('highlight-end', {})).toBeNull();
        expect(readOverviewAction('highlight-end', { kind: 3 })).toBeNull();
    });
});

describe('a task for the agent asked of the main window (spec 173 U4 §9)', () => {
    it('takes its dialog and a task\'s changes, both shown in the main window', () => {
        expect(readOverviewAction('agent-task', { extra: 1 })).toEqual({ action: 'agent-task', args: {} });
        expect(readOverviewAction('agent-task-changes', { task: 'T0900' })).toEqual({ action: 'agent-task-changes', args: { task: 'T0900' } });
        expect(readOverviewAction('agent-task-changes', {})).toBeNull();
        expect(readOverviewAction('agent-task-changes', { task: 5 })).toBeNull();
        expect(OVERVIEW_ACTIONS_TO_MAIN.has('agent-task')).toBe(true);
        expect(OVERVIEW_ACTIONS_TO_MAIN.has('agent-task-changes')).toBe(true);
    });
});
