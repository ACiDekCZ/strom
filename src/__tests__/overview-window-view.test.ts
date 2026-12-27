/**
 * The Research overview's own window (spec 079 K3, §6), the window's side:
 * what it draws from the main window's snapshot, that it never reaches the
 * research's bridge (no request to another origin, no event stream), and
 * that each control of the overview asks the main window for its action
 * (`research-action`) with the ids and arguments the main window runs.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import type { LiveSession } from '../ui/research-ui.js';
import type { LiveDirection, LiveWaiting } from '../research-link.js';
import type { PersonId, TreeId } from '../types.js';
import {
    gatedOverviewPort, guardOverviewWindowNetwork, overviewWindowDrawn, overviewWindowOverrides, startOverviewWindowView,
    type OverviewWindowHost, type OverviewWindowPort,
} from '../ui/overview-window-view.js';
import { overviewWindowScreen } from '../ui/overview-window-states.js';
import { waitingAuditShown } from '../ui/waiting-task-ui.js';
import {
    OVERVIEW_STATE_VERSION, emptyOverviewExtras, type OverviewActionId, type OverviewResearchState, type OverviewSessionData, readOverviewAction } from '../windows/overview-window.js';
import { strings } from '../strings.js';
import { SECTION_PREFS_EVENT, SECTION_PREFS_KEY } from '../ui/live-section-prefs.js';

const TREE = 'ow-tree' as TreeId;
const BRIDGE = 'http://127.0.0.1:47123/Zq8tY2kQw9xLmN4pRs7';

function sessionData(o: Partial<OverviewSessionData> = {}): OverviewSessionData {
    return {
        researchId: 'R1', treeId: TREE, name: 'Okurkovi research', head: 'h', headAt: '', working: [],
        waiting: [{ id: 'W1', kind: 'question', title: 'Which parish?' }], features: null, accepts: null, queue: [], queueMore: 0,
        update: null, spend: null, lastIntake: null, researches: [{ id: 'D1', name: 'Okurka line', state: 'active' }],
        autoCollapsed: new Set(), seenWaiting: new Set(['W1']), waitingPendingOpen: new Set(), overviewShown: new Set(),
        waitingView: { open: new Set(), fresh: new Set() }, seenInSection: 0, startedAt: 0, startPersons: 0, startSources: 0,
        overview: false, logged: true, changes: [], adds: [], recent: null, ended: false, collapsed: false, seenChanges: 0,
        failures: 0, lostSince: null,
        ...o,
    } as unknown as OverviewSessionData;
}

function stateOf(o: Partial<OverviewResearchState> = {}): OverviewResearchState {
    return {
        v: OVERVIEW_STATE_VERSION, at: 1000, treeId: TREE, treeName: 'Okurkovi', researchId: 'R1', researchName: 'Okurkovi research',
        source: 'live', bridgeUp: true, session: sessionData(), viewing: null, extras: emptyOverviewExtras(),
        ...o,
    };
}

function portSpy() {
    const sent: { action: OverviewActionId; args: unknown }[] = [];
    const port = {
        send: vi.fn((action: OverviewActionId, args?: unknown) => { sent.push({ action, args }); }),
        ask: vi.fn(async (_a: OverviewActionId, _args: unknown, _ms: number): Promise<unknown> => 'saved'),
        focusMain: vi.fn(),
    } satisfies OverviewWindowPort;
    return { port, sent };
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('what the window draws from a snapshot', () => {
    it('followed: the live session, opened, with an empty bridge', () => {
        const d = overviewWindowDrawn(stateOf(), null);
        expect(d.viewing).toBeNull();
        expect(d.live?.researchId).toBe('R1');
        expect(d.live?.overview).toBe(true);
        expect(d.live?.bridge).toEqual({ base: '', status: '', ged: '', events: '', log: '' });
        expect(d.live?.es).toBeNull();
        expect(d.fresh).toEqual([]);
    });

    it('viewed through the bridge or from the tree: the viewing with its kind and what it was said', () => {
        const viewing = { follow: undefined, refreshedAt: 50, working: null, agentStarted: true, logHead: 'lh', waitingAt: 7 };
        const d = overviewWindowDrawn(stateOf({ source: 'bridge', viewing: viewing as never }), null);
        expect(d.live).toBeNull();
        expect(d.viewing).toMatchObject({ treeId: TREE, researchId: 'R1', kind: 'bridge', refreshedAt: 50, agentStarted: true, logHead: 'lh', waitingAt: 7 });
        expect(d.viewing?.session.overview).toBe(true);
        expect(overviewWindowDrawn(stateOf({ source: 'tree' }), null).viewing?.kind).toBe('tree');
    });

    it('nothing to draw: no session or no source', () => {
        expect(overviewWindowDrawn(stateOf({ session: null }), null)).toEqual({ live: null, viewing: null, fresh: [] });
        expect(overviewWindowDrawn(stateOf({ source: null }), null)).toEqual({ live: null, viewing: null, fresh: [] });
    });

    it('the same research again: this window\'s folds and seen items stay; items new since are said', () => {
        const first = overviewWindowDrawn(stateOf(), null).live as LiveSession;
        first.collapsed = true;
        first.overviewShown.add('queue');
        const next = stateOf({
            session: sessionData({
                collapsed: false, seenWaiting: new Set(), waiting: [
                    { id: 'W1', kind: 'question', title: 'Which parish?' } as unknown as LiveWaiting,
                    { id: 'W2', kind: 'question', title: 'Which year?' } as unknown as LiveWaiting,
                ],
            }),
        });
        const d = overviewWindowDrawn(next, first);
        expect(d.live?.collapsed).toBe(true);
        expect([...(d.live?.overviewShown ?? [])]).toEqual(['queue']);
        expect(d.fresh.map(w => w.id)).toEqual(['W2']);
        expect(d.live?.seenWaiting.has('W2')).toBe(true);
        // Another research: the main window's view, nothing said as new.
        const other = overviewWindowDrawn(stateOf({ session: sessionData({ researchId: 'R2' }) }), first);
        expect(other.live?.collapsed).toBe(false);
        expect(other.fresh).toEqual([]);
    });
});

describe('the window asks no bridge', () => {
    function fakeWindow() {
        const fetch = vi.fn(async (_input: unknown, _init?: unknown) => new Response('ok'));
        const opened: string[] = [];
        class EventSource { constructor(url: string) { opened.push(url); } }
        const win = { fetch, EventSource, location: { href: 'http://localhost:8742/strom.html?okno=overview', origin: 'http://localhost:8742' } };
        return { win: win as unknown as Window & typeof globalThis, fetch, opened };
    }

    it('a request to the bridge is refused before it is made; the app\'s own origin, data: and blob: pass', async () => {
        const { win, fetch } = fakeWindow();
        const restore = guardOverviewWindowNetwork(win);
        await expect(win.fetch(`${BRIDGE}/status`)).rejects.toThrow(TypeError);
        await expect(win.fetch(new URL(`${BRIDGE}/queue`))).rejects.toThrow(TypeError);
        await expect(win.fetch(new Request(`${BRIDGE}/log`))).rejects.toThrow(TypeError);
        expect(fetch).not.toHaveBeenCalled();
        await win.fetch('/strom.html');
        await win.fetch('data:text/plain,x');
        expect(fetch).toHaveBeenCalledTimes(2);
        restore();
        await win.fetch(`${BRIDGE}/status`);
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('no event stream is made', () => {
        const { win, opened } = fakeWindow();
        const restore = guardOverviewWindowNetwork(win);
        expect(() => new win.EventSource(`${BRIDGE}/events`)).toThrow(TypeError);
        expect(opened).toEqual([]);
        restore();
        new win.EventSource(`${BRIDGE}/events`);
        expect(opened).toEqual([`${BRIDGE}/events`]);
    });
});

describe('the overview\'s controls ask the main window', () => {
    const W1 = { id: 'W1', kind: 'question', title: 'Which parish?' } as unknown as LiveWaiting;
    const D1 = { id: 'D1', name: 'Okurka line', state: 'active' } as unknown as LiveDirection;

    function overrides(state: OverviewResearchState | null = stateOf()) {
        const spy = portSpy();
        const o = overviewWindowOverrides(spy.port, () => state) as Record<string, (...a: unknown[]) => unknown>;
        return { ...spy, o };
    }

    it('actions in the tree go with their ids and bring the main window forward', () => {
        const { o, sent, port } = overrides();
        o.overviewShowPerson('P1' as PersonId);
        o.showDirectionInTree(D1);
        o.showDirectionFoundInTree(D1);
        o.startPersonHighlight('changed', 'Changed', ['P1', 'P2'] as PersonId[]);
        o.showPersonResearchDialog('P3' as PersonId, { hypo: { id: 'H1' } });
        o.showWaitingPlaces('Kutná Hora');
        o.openDirectionForm({ mode: 'edit', direction: D1 });
        o.openDirectionForm({ mode: 'new' });
        expect(sent).toEqual([
            { action: 'show-person', args: { personId: 'P1' } },
            { action: 'show-direction', args: { directionId: 'D1' } },
            { action: 'direction-found', args: { directionId: 'D1' } },
            { action: 'show-people', args: { title: 'Changed', personIds: ['P1', 'P2'] } },
            { action: 'person-research', args: { personId: 'P3', hypo: 'H1' } },
            { action: 'waiting-places', args: { focus: 'Kutná Hora' } },
            { action: 'line-edit', args: { directionId: 'D1' } },
            { action: 'line-new', args: undefined },
        ]);
        expect(port.focusMain).toHaveBeenCalledTimes(sent.length);
    });

    it('actions that stay where they are: sent, the main window stays behind', async () => {
        const { o, sent, port } = overrides();
        o.stopLiveFollow();
        o.setLiveFollow(false);
        o.setLiveFollowView('fan');
        await o.toggleResearchLive();
        await o.changeDirectionState(D1, 'done', { reason: 'found' });
        expect(await o.changeDirectionState(D1, 'delete')).toBe(false);
        o.moveDirection('D1', 'up');
        await o.markWaitingSent(null, W1);
        await o.markWaitingUnsent(null, 'W1');
        await o.markWaitingGroupSent(null, 'repo:R1');
        o.askWaitingHypothesis({ id: 'H1' }, 'decide', 'a');
        o.acceptHypothesisProposals(['H1', 'H2']);
        o.answerResearchTask(W1);
        expect(sent).toEqual([
            { action: 'stop-follow', args: undefined },
            { action: 'follow-tree', args: { on: false } },
            { action: 'follow-view', args: { view: 'fan' } },
            { action: 'turn-on', args: undefined },
            { action: 'line-state', args: { directionId: 'D1', do: 'done', reason: 'found' } },
            { action: 'line-move', args: { directionId: 'D1', move: 'up' } },
            { action: 'waiting-sent', args: { itemId: 'W1' } },
            { action: 'waiting-unsent', args: { itemId: 'W1' } },
            { action: 'waiting-group-sent', args: { group: 'repo:R1' } },
            { action: 'hypothesis-ask', args: { hypothesisId: 'H1', do: 'decide', variant: 'a' } },
            { action: 'hypotheses-accept', args: { ids: ['H1', 'H2'] } },
            { action: 'answer-task', args: { itemId: 'W1' } },
        ]);
        expect(port.focusMain).not.toHaveBeenCalled();
    });

    it('Leave as is at a finding (spec 109 §4): asked of the main window, the row gone here at once; Undo too', async () => {
        const { o, sent, port } = overrides();
        const audit = { kinds: ['images-as-text'], fix: 'whole' as const, stamp: 'T0377@2026-11-12T09:00:00Z' };
        const w = { id: 'T0377', what: 'x', on: 'user', at: '', audit } as LiveWaiting;
        const s = { treeId: 'tree-w', ended: false, lostSince: null } as unknown as LiveSession;
        const renderResearchOverview = vi.fn();
        await o.keepWaitingAudit.call({ renderResearchOverview }, s, w);
        expect(waitingAuditShown(s, w)).toBeNull();
        await o.unkeepWaitingAudit.call({ renderResearchOverview }, s, 'T0377');
        expect(waitingAuditShown(s, w)).toEqual(audit);
        expect(sent).toEqual([
            { action: 'waiting-audit', args: { itemId: 'T0377', do: 'keep' } },
            { action: 'waiting-audit', args: { itemId: 'T0377', do: 'unkeep' } },
        ]);
        expect(renderResearchOverview).toHaveBeenCalledTimes(2);
        expect(port.focusMain).not.toHaveBeenCalled();
        // The research unavailable: nothing asked.
        await o.keepWaitingAudit.call({ renderResearchOverview }, { ...s, lostSince: 1 }, w);
        expect(sent).toHaveLength(2);
    });

    it('Fix at a finding (spec 109 §2): the preview and the write asked of the main window, its answers read again; Undo too', async () => {
        const { o, sent, port } = overrides();
        const w = { id: 'T0377', what: 'x', on: 'user', at: '' } as LiveWaiting;
        const s = { treeId: 'tree-w', ended: false, lostSince: null } as unknown as LiveSession;
        const preview = {
            task: 'T0377', can: 'whole', stamp: 'T0377@2026-11-12T09:00:00Z', left: [], unknown: [],
            changes: [{ op: 'folder', task: 'T0377', book: 'B0003', folder: 'Smyšlenka 3 N' }, { op: 'delete', task: 'T0377' }],
        };
        port.ask.mockResolvedValueOnce({ ok: true, preview });
        const read = await o.readWaitingAuditPreview(s, w);
        expect(port.ask).toHaveBeenLastCalledWith('waiting-audit', { itemId: 'T0377', do: 'preview' }, 30_000);
        expect(read).toEqual({ ok: true, preview: { ...preview, changes: [preview.changes[0]] } });
        // A preview that is not one, a refusal, no answer.
        port.ask.mockResolvedValueOnce({ ok: true, preview: { ...preview, stamp: 'has space' } });
        expect(await o.readWaitingAuditPreview(s, w)).toMatchObject({ ok: false, code: 'network' });
        port.ask.mockResolvedValueOnce({ ok: false, code: 'audit-changed', status: 409 });
        expect(await o.readWaitingAuditPreview(s, w)).toMatchObject({ ok: false, code: 'audit-changed' });
        port.ask.mockResolvedValueOnce(null);
        expect(await o.readWaitingAuditPreview(s, w)).toMatchObject({ ok: false, code: 'network' });

        port.ask.mockResolvedValueOnce({ ok: true, task: 'T0377', tasks: ['T0377', 'bad'], woke: ['T0377'] });
        expect(await o.writeWaitingAuditFix(s, w, preview.stamp)).toEqual({ ok: true, task: 'T0377', tasks: ['T0377'], woke: ['T0377'], head: '' });
        expect(port.ask).toHaveBeenLastCalledWith('waiting-audit', { itemId: 'T0377', do: 'fix', expect: preview.stamp }, 30_000);
        port.ask.mockResolvedValueOnce({ ok: false, code: 'locked', status: 423 });
        expect(await o.writeWaitingAuditFix(s, w, preview.stamp)).toMatchObject({ ok: false, code: 'locked' });

        await o.undoWaitingAuditFix(s, 'T0377');
        expect(sent).toEqual([{ action: 'waiting-audit', args: { itemId: 'T0377', do: 'unfix' } }]);
        expect(port.focusMain).not.toHaveBeenCalled();
    });

    it('a file of a book\'s inbox set aside: answered by the main window; done or gone, the item goes here at once; no answer, why', async () => {
        const { o, port } = overrides();
        const a = { file: '3.jpg.other-than-M0042', recordset: 'B0001', image: 3, kind: 'other', media: 'M0042', at: '' };
        const w = { id: 'aside:B0001/3.jpg.other-than-M0042', what: a.file, on: '', at: '', kind: 'aside', section: 'decide', book: 'B0001', aside: a } as LiveWaiting;
        const other = { id: 'T0001', what: 'x', on: 'user', at: '' } as LiveWaiting;
        const s = { ended: false, lostSince: null, waiting: [w, other] } as unknown as LiveSession;
        port.ask.mockResolvedValueOnce({ ok: false, text: 'Number 7 already has another scan.', retry: false, tone: 'danger' });
        expect(await o.writeAsideAnswer(s, w, 'image', 7)).toEqual({ ok: false, text: 'Number 7 already has another scan.', retry: false, tone: 'danger' });
        expect(port.ask).toHaveBeenLastCalledWith('waiting-aside', { itemId: w.id, do: 'image', image: 7 }, 30_000);
        expect(s.waiting).toHaveLength(2);
        port.ask.mockResolvedValueOnce(null);
        expect(await o.writeAsideAnswer(s, w, 'take')).toMatchObject({ ok: false, retry: true });
        expect(port.ask).toHaveBeenLastCalledWith('waiting-aside', { itemId: w.id, do: 'take' }, 30_000);
        port.ask.mockResolvedValueOnce({ ok: false, gone: true });
        expect(await o.writeAsideAnswer(s, w, 'discard')).toEqual({ ok: false, gone: true });
        expect(s.waiting).toEqual([other]);
    });

    it('an answer waits for the main window\'s outcome (no answer: failed)', async () => {
        const { o, port } = overrides();
        await expect(o.sendWaitingAnswer(null, W1, 'Kutná Hora')).resolves.toBe('saved');
        expect(port.ask).toHaveBeenCalledWith('waiting-answer', { itemId: 'W1', text: 'Kutná Hora' }, 30_000);
        port.ask.mockResolvedValueOnce(null);
        await expect(o.sendWaitingAnswer(null, W1, 'x')).resolves.toBe('fail');
    });

    it('a task\'s place in the queue is asked of the main window; its write and refusal read from the snapshot', async () => {
        const extras = { ...emptyOverviewExtras(), taskOrder: { busy: ['T2'], problems: { T3: 'The agent is at work on it' } } };
        const { o, sent, port } = overrides(stateOf({ extras }));
        const closeLiveTaskMenu = vi.fn();
        await expect(o.changeTaskOrder.call({ closeLiveTaskMenu }, 'T1', 'next')).resolves.toBe(true);
        expect(closeLiveTaskMenu).toHaveBeenCalled();
        expect(sent).toEqual([{ action: 'queue-order', args: { task: 'T1', do: 'next' } }]);
        expect(port.focusMain).not.toHaveBeenCalled();
        expect(o.taskOrderBusy('T2')).toBe(true);
        expect(o.taskOrderBusy('T1')).toBe(false);
        expect(o.taskOrderProblem('T3')).toBe('The agent is at work on it');
        expect(o.taskOrderProblem('T1')).toBe('');
    });

    it('D: the tree\'s "Verifying" is the snapshot\'s; the bulk dialog opens in the main window (forward), Stop stays here', async () => {
        const verify = { waiting: 4, stop: true, bulk: true };
        const { o, sent, port } = overrides(stateOf({ extras: { ...emptyOverviewExtras(), verify } }));
        expect(o.treeVerifyNow()).toEqual(verify);
        expect(overrides().o.treeVerifyNow()).toBeNull();
        // Stop asks the main window and waits for its answer (said under the button here), no fire-and-forget send.
        port.ask.mockResolvedValueOnce({ ok: true });
        await expect(o.writeVerifyStop()).resolves.toEqual({ ok: true });
        expect(port.ask).toHaveBeenCalledWith('verify-stop', undefined, expect.any(Number));
        expect(sent).toEqual([]);
        expect(port.focusMain).not.toHaveBeenCalled();
        o.showVerifyBulkDialog();
        expect(sent[0]).toEqual({ action: 'verify-bulk', args: undefined });
        expect(port.focusMain).toHaveBeenCalledTimes(1);
    });

    it('"Work on the queue…" opened here takes the fresh work of the main window\'s bridge, nothing without its answer (1225)', async () => {
        const { o, port } = overrides();
        port.ask.mockResolvedValueOnce({ work: { gate: '80 %' } });
        await expect(o.freshWorkState('r1')).resolves.toEqual({ work: { gate: '80 %' } });
        expect(port.ask).toHaveBeenCalledWith('work-state', undefined, expect.any(Number));
        port.ask.mockResolvedValueOnce(null);
        await expect(o.freshWorkState('r1')).resolves.toBeNull();
        expect(port.focusMain).not.toHaveBeenCalled();
    });

    it('145 T9 §7: the houses of What the research knows are the snapshot\'s; a house\'s row opens its page in the main window', () => {
        const house = { key: 'x:belokamen|16', conflict: false, name: 'Bělokamen čp. 16', personRef: null, words: ['U Prouzalů'], house: true, houseId: 'belokamen|16', title: 'Bělokamen čp. 16', holders: 3, residents: 5, look: true, unknown: 2 };
        const { o, sent, port } = overrides(stateOf({ extras: { ...emptyOverviewExtras(), houses: [house] as never } }));
        expect(o.knowsHousesNow()).toEqual([house]);
        expect(overrides().o.knowsHousesNow()).toEqual([]);
        o.openHouse('belokamen|16');
        o.openHouse('belokamen|16', undefined, { section: 'unknown' });
        expect(sent).toEqual([
            { action: 'open-house', args: { houseId: 'belokamen|16' } },
            { action: 'open-house', args: { houseId: 'belokamen|16', section: 'unknown' } },
        ]);
        expect(port.focusMain).toHaveBeenCalledTimes(2);
        expect(readOverviewAction('open-house', { houseId: 'belokamen|16', section: 'unknown' })).toEqual(sent[1]);
        expect(readOverviewAction('open-house', { houseId: 'belokamen|16', section: 'history' })).toBeNull();
        expect(readOverviewAction('open-house', { houseId: '' })).toBeNull();
    });

    it('190 §9: a list\'s task in the Queue opens its list in the main window', () => {
        const { o, sent, port } = overrides();
        o.openQueueList('pl-9');
        expect(sent).toEqual([{ action: 'open-list', args: { listId: 'pl-9' } }]);
        expect(port.focusMain).toHaveBeenCalledTimes(1);
        expect(readOverviewAction('open-list', { listId: 'pl-9' })).toEqual(sent[0]);
        expect(readOverviewAction('open-list', { listId: '' })).toBeNull();
    });

    it('handing several tasks or a line over (spec 201 U9): the main window gets every task, or the line', () => {
        const { o, sent } = overrides();
        const line = { id: 'G0001', name: 'Vzorní', n: 3 };
        o.showHandover(['T0045', 'T0046']);
        o.showHandover([], { line });
        o.showHandover(['T0045']);
        expect(sent).toEqual([
            { action: 'handover', args: { do: 'give', task: 'T0045', tasks: ['T0045', 'T0046'] } },
            { action: 'handover', args: { do: 'line', line } },
            { action: 'handover', args: { do: 'give', task: 'T0045' } },
        ]);
        for (const s of sent) expect(readOverviewAction('handover', s.args)).toEqual(s);
        // One of them is no task, or more than a file holds: nothing at all, never a part.
        const many = (tasks: unknown) => readOverviewAction('handover', { do: 'give', task: 'T0045', tasks });
        expect(many(['T0045', 'x'])).toBeNull();
        expect(many('T0045')).toBeNull();
        expect(many(Array.from({ length: 201 }, (_, i) => `T${i + 1}`))).toBeNull();
        expect(readOverviewAction('handover', { do: 'line', line: { id: 'x', name: 'Vzorní', n: 3 } })).toBeNull();
        expect(readOverviewAction('handover', { do: 'line', line: { id: 'G0001', name: 'Vzorní', n: 0 } })).toBeNull();
    });

    it('handing a task over (spec 201 A1): its dialogs and writes stand in the main window', () => {
        const { o, sent } = overrides();
        o.showHandover('T0045');
        o.showHandover('T0042', { again: true });
        o.showHandoverTakeBack('T0042');
        void o.handoverSnooze('T0042');
        o.handoverAcceptOpen('T0042');
        o.showHandoverUndo(null as never, 'T0042');
        expect(sent).toEqual((['give', 'again', 'take-back', 'snooze', 'accept', 'undo'] as const).map((d, i) => ({ action: 'handover', args: { do: d, task: i ? 'T0042' : 'T0045' } })));
        for (const s of sent) expect(readOverviewAction('handover', s.args)).toEqual(s);
        expect(readOverviewAction('handover', { do: 'return', task: 'T0042' })).toEqual({ action: 'handover', args: { do: 'return', task: 'T0042' } });
        // The look of a result at the row (spec 201 A8): shown and stopped by the main window.
        for (const d of ['review', 'review-stop']) expect(readOverviewAction('handover', { do: d, task: 'T0042' })).toEqual({ action: 'handover', args: { do: d, task: 'T0042' } });
        expect(readOverviewAction('handover', { do: 'open', task: 'T0042' })).toBeNull();
        expect(readOverviewAction('handover', { do: 'give', task: 'T0042<b>' })).toBeNull();
        expect(readOverviewAction('handover', { do: 'give' })).toBeNull();
    });

    it('Stop of a run (spec 126 U10 §4) asks the main window and says its answer; no answer is the main window\'s silence', async () => {
        const { o, sent, port } = overrides();
        port.ask.mockResolvedValueOnce({ ok: true });
        await expect(o.writeRunStop('run-1a07')).resolves.toEqual({ ok: true });
        expect(port.ask).toHaveBeenCalledWith('run-stop', { run: 'run-1a07' }, expect.any(Number));
        port.ask.mockResolvedValueOnce({ ok: false, text: 'Not saved, the research is busy.' });
        await expect(o.writeRunStop('run-1a07')).resolves.toEqual({ ok: false, text: 'Not saved, the research is busy.' });
        port.ask.mockResolvedValueOnce(null);
        await expect(o.writeRunStop('run-1a07')).resolves.toEqual({ ok: false, text: strings.busy.mainWindowSilent });
        expect(sent).toEqual([]);
        expect(readOverviewAction('run-stop', { run: 'run-1a07' })).toEqual({ action: 'run-stop', args: { run: 'run-1a07' } });
        expect(readOverviewAction('run-stop', {})).toBeNull();
    });

    it('"Retry all with the agent" of a place (spec 089 §4) asks the main window; what it took back goes here at once', async () => {
        const { o, sent, port } = overrides();
        const group = { key: 'repo:R0412', kind: 'archive', name: 'Moravský zemský archiv v Brně' };
        const s = {
            waiting: [
                { id: 'T0412', group }, { id: 'T0415', group }, { id: 'T0430', group },
                { id: 'T0425', group: { key: 'host:lipnik.example', kind: 'web', name: 'lipnik.example' } },
            ],
        } as unknown as LiveSession;
        const renderResearchOverview = vi.fn();
        port.ask.mockResolvedValueOnce({ ok: true, retried: ['T0412', 'T0415'], group: 'repo:R0412', head: '' });
        const r = await o.retryWaitingGroup.call({ renderResearchOverview }, s, 'repo:R0412');
        expect(port.ask).toHaveBeenLastCalledWith('waiting-group-agent-retry', { group: 'repo:R0412' }, expect.any(Number));
        expect(r).toEqual({ ok: true, retried: ['T0412', 'T0415'], group: 'repo:R0412', head: '' });
        expect(s.waiting.map(w => w.id)).toEqual(['T0430', 'T0425']);
        expect(renderResearchOverview).toHaveBeenCalledTimes(1);
        // Refused or the main window silent: nothing goes, the outcome as it came (null: no answer).
        port.ask.mockResolvedValueOnce({ ok: false, code: 'down', status: 0, reason: '' });
        await expect(o.retryWaitingGroup.call({ renderResearchOverview }, s, 'repo:R0412')).resolves.toMatchObject({ ok: false, code: 'down' });
        port.ask.mockResolvedValueOnce(null);
        await expect(o.retryWaitingGroup.call({ renderResearchOverview }, s, 'repo:R0412')).resolves.toBeNull();
        expect(s.waiting).toHaveLength(2);
        expect(renderResearchOverview).toHaveBeenCalledTimes(1);
        expect(sent).toEqual([]);
        expect(readOverviewAction('waiting-group-agent-retry', { group: 'repo:R0412' }))
            .toEqual({ action: 'waiting-group-agent-retry', args: { group: 'repo:R0412' } });
        expect(readOverviewAction('waiting-group-agent-retry', {})).toBeNull();
    });

    it('Stop and "All questions": the main window silent for 10 s is said here; a snapshot of the work keeps it waiting', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
        try {
            const verify = { waiting: 4, stop: true, bulk: true };
            const silent = overrides(stateOf({ extras: { ...emptyOverviewExtras(), verify } }));
            silent.port.ask.mockImplementation(() => new Promise(() => {}));
            const stop = silent.o.writeVerifyStop() as Promise<unknown>;
            await vi.advanceTimersByTimeAsync(10_500);
            await expect(stop).resolves.toEqual({ ok: false, text: strings.busy.mainWindowSilent });
            const note = silent.o.readWaitingGroupNote(null, 'questions', 'Questions') as Promise<unknown>;
            expect(silent.port.focusMain).toHaveBeenCalledTimes(1);
            expect(silent.port.ask).toHaveBeenLastCalledWith('waiting-group-note', { group: 'questions', name: 'Questions' }, expect.any(Number));
            await vi.advanceTimersByTimeAsync(10_500);
            await expect(note).resolves.toBe(strings.busy.mainWindowSilent);

            // The main window says the work runs (its snapshot): no silence, its answer awaited.
            const extras = { ...emptyOverviewExtras(), verify, verifyStopping: true, noteReading: ['questions'] };
            const heard = overrides(stateOf({ extras }));
            let answerStop!: (v: unknown) => void;
            let answerNote!: (v: unknown) => void;
            heard.port.ask.mockImplementationOnce(() => new Promise(r => { answerStop = r; }));
            heard.port.ask.mockImplementationOnce(() => new Promise(r => { answerNote = r; }));
            const stop2 = heard.o.writeVerifyStop() as Promise<unknown>;
            const note2 = heard.o.readWaitingGroupNote(null, 'questions', 'Questions') as Promise<unknown>;
            let settled = false;
            void Promise.all([stop2, note2]).then(() => { settled = true; });
            await vi.advanceTimersByTimeAsync(15_000);
            expect(settled).toBe(false);
            answerStop({ ok: false, text: 'Locked.' });
            answerNote({ failed: null });
            await vi.advanceTimersByTimeAsync(300);
            await expect(stop2).resolves.toEqual({ ok: false, text: 'Locked.' });
            await expect(note2).resolves.toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });

    it('the tree\'s choice beside "Outside the directions": Research for this tree opens in the main window (forward)', () => {
        const { o, sent, port } = overrides(stateOf());
        o.openOffLineSettings();
        expect(sent).toEqual([{ action: 'offline-settings', args: undefined }]);
        expect(port.focusMain).toHaveBeenCalledTimes(1);
    });

    it('Settings… of "Faster by downloading": Research for this tree at Books opens in the main window (forward)', () => {
        const { o, sent, port } = overrides(stateOf());
        o.openBooksSettings();
        expect(sent).toEqual([{ action: 'books-settings', args: undefined }]);
        expect(port.focusMain).toHaveBeenCalledTimes(1);
    });

    it('the tree\'s choice is offered as a link only where the main window says Research for this tree has its group', () => {
        expect(overrides(stateOf()).o.offLineSettingsOffered(null)).toBe(false);
        expect(overrides(stateOf({ extras: { ...emptyOverviewExtras(), offLineSettings: true } })).o.offLineSettingsOffered(null)).toBe(true);
        expect(overrides(stateOf({ extras: { ...emptyOverviewExtras(), offLineSettings: false } })).o.offLineSettingsOffered(null)).toBe(false);
    });

    it('D: the main window\'s light is the snapshot\'s; its end asked there by kind; a light after a filter leaves the main window behind', () => {
        const highlight = { kind: 'changed', label: 'Changed · Persons' };
        const { o, sent, port } = overrides(stateOf({ extras: { ...emptyOverviewExtras(), highlight } }));
        expect(o.evidenceHighlightKind()).toBe('changed');
        expect(o.evidenceHighlightNow()).toEqual(highlight);
        o.endEvidenceHighlight();
        expect(sent).toEqual([{ action: 'highlight-end', args: { kind: 'changed' } }]);
        o.startPersonHighlight('changed', 'Changed · Sources', ['P2'] as PersonId[], null, { quiet: true });
        expect(sent[1]).toEqual({ action: 'show-people', args: { title: 'Changed · Sources', personIds: ['P2'] } });
        expect(port.focusMain).not.toHaveBeenCalled();
        // No light: nothing to end, nothing said.
        const none = overrides();
        expect(none.o.evidenceHighlightKind()).toBeNull();
        expect(none.o.evidenceHighlightNow()).toBeNull();
        none.o.endEvidenceHighlight();
        expect(none.sent).toEqual([]);
    });

    it('the main window\'s state is read from the snapshot', () => {
        const extras = { ...emptyOverviewExtras(), agentless: true, follow: { on: true, view: 'fan' as const } };
        const { o } = overrides(stateOf({ extras }));
        expect(o.activeResearchId()).toBe('R1');
        expect(o.isFollowingActiveResearch()).toBe(true);
        expect(o.activeResearchAgentless()).toBe(true);
        expect(o.isLiveFollowOn()).toBe(true);
        expect(o.liveFollowView()).toBe('fan');
        expect(overrides(stateOf({ source: 'bridge' })).o.isFollowingActiveResearch()).toBe(false);
        expect(overrides(null).o.activeResearchId()).toBeNull();
    });
});

describe('the window\'s start', () => {
    function fakeUi() {
        return { renderResearchOverview: vi.fn(), openWaitingItems: vi.fn() };
    }

    it('a snapshot is taken in and drawn; anything else is not', () => {
        const ui = fakeUi();
        const { port } = portSpy();
        const view = startOverviewWindowView(ui as never, port, () => 'Okurkovi');
        expect(view.apply({ type: 'nonsense' })).toBe(false);
        expect(ui.renderResearchOverview).not.toHaveBeenCalled();
        expect(view.apply(stateOf())).toBe(true);
        expect(view.state()?.researchId).toBe('R1');
        expect(ui.renderResearchOverview).toHaveBeenCalledTimes(1);
        // The renderer's calls are the window's now: an action asks the main window.
        (ui as unknown as { stopLiveFollow(): void }).stopLiveFollow();
        expect(port.send).toHaveBeenCalledWith('stop-follow', undefined);
        view.stop();
    });

    it('a section\'s choice, here or in another window, draws the window again', () => {
        const doc = new EventTarget();
        const win = new EventTarget();
        vi.stubGlobal('document', doc);
        vi.stubGlobal('window', win);
        const ui = fakeUi();
        const view = startOverviewWindowView(ui as never, portSpy().port, () => 'Okurkovi');
        view.apply(stateOf());
        expect(ui.renderResearchOverview).toHaveBeenCalledTimes(1);
        doc.dispatchEvent(new CustomEvent(SECTION_PREFS_EVENT));
        expect(ui.renderResearchOverview).toHaveBeenCalledTimes(2);
        // Written by the main window: the browser's storage event.
        win.dispatchEvent(Object.assign(new Event('storage'), { key: SECTION_PREFS_KEY }));
        expect(ui.renderResearchOverview).toHaveBeenCalledTimes(3);
        win.dispatchEvent(Object.assign(new Event('storage'), { key: 'something-else' }));
        expect(ui.renderResearchOverview).toHaveBeenCalledTimes(3);
        view.stop();
        doc.dispatchEvent(new CustomEvent(SECTION_PREFS_EVENT));
        expect(ui.renderResearchOverview).toHaveBeenCalledTimes(3);
    });
});

describe('the queue\'s pages and its search in the window (spec 052 §1 there, queue-list)', () => {
    function fakeUi() {
        return { renderResearchOverview: vi.fn(), openWaitingItems: vi.fn(), queueListsChanged: vi.fn((draw: () => void) => draw()) };
    }
    const paged = (features: string[], o: Partial<OverviewResearchState> = {}) => stateOf({
        session: sessionData({ features, queueCounts: { next: 120, parked: 1, research: {}, branch: {}, rev: '3f9c2a71b0d4e8a5' } } as Partial<OverviewSessionData>),
        ...o,
    });

    it('with queue.search the window reads its queue by pages, each page asked of the main window and drawn when it comes', async () => {
        const ui = fakeUi();
        const { port } = portSpy();
        port.ask.mockImplementation(async () => ({ ok: true, items: [{ id: 'T0815', text: 'Matriky', state: 'next', pos: 115 }], total: 1, from: 0, rev: '', head: '', match: { T0815: 'id' } }));
        const fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);
        const view = startOverviewWindowView(ui as never, port, () => 'Okurkovi');
        view.apply(paged(['queue.page', 'queue.search']));
        const { queuePaged } = await import('../ui/research-ui.js');
        expect(queuePaged(overviewWindowDrawn(view.state()!, null).live)).toBe(true);
        const { requestQueueList, queueList } = await import('../research-queue-pages.js');
        requestQueueList('', { q: 'T0815' }, 'search');
        expect(port.ask).toHaveBeenCalledWith('queue-list', { filter: { q: 'T0815' }, from: 0, count: 50 }, expect.any(Number));
        await vi.waitFor(() => expect(queueList('', { q: 'T0815' })?.total).toBe(1));
        expect(queueList('', { q: 'T0815' })?.match).toEqual({ T0815: 'id' });
        // The page came: the window drawn again (its own states with it).
        expect(ui.queueListsChanged).toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();
        view.stop();
    });

    it('D: Undo of Do next places the task in the window\'s pages where the main window\'s answer says, at once', async () => {
        const ui = fakeUi();
        const { port } = portSpy();
        const page = [
            { id: 'T0815', text: 'Matriky Smrkov', state: 'next', pos: 1, own: 'next' },
            { id: 'T0001', text: 'A', state: 'next', pos: 2 },
            { id: 'T0002', text: 'B', state: 'next', pos: 3 },
            { id: 'T0003', text: 'C', state: 'next', pos: 4 },
        ];
        port.ask.mockImplementation(async (action: OverviewActionId) => (action === 'queue-list'
            ? { ok: true, items: page, total: 4, from: 0, rev: '', head: '' }
            : { ok: true, was: null, task: { id: 'T0815', text: 'Matriky Smrkov', state: 'next', pos: 3, why: { kind: 'research' } } }));
        const view = startOverviewWindowView(ui as never, port, () => 'Okurkovi');
        view.apply(paged(['queue.page', 'queue.search', 'queue.next']));
        const { requestQueueList, queueList } = await import('../research-queue-pages.js');
        requestQueueList('', {}, 'queue');
        await vi.waitFor(() => expect(queueList('', {})?.total).toBe(4));
        const o = overviewWindowOverrides(port, () => view.state()) as Record<string, (...a: unknown[]) => Promise<unknown>>;
        const render = vi.fn();
        const out = await o.writeTaskOrder.call({ renderResearchOverview: render }, 'T0815', { do: 'restore', was: {} });
        expect(out).toMatchObject({ ok: true, task: { id: 'T0815', pos: 3 } });
        expect(port.ask).toHaveBeenLastCalledWith('queue-order', { task: 'T0815', do: 'restore', was: {} }, expect.any(Number));
        const items = queueList('', {})!.items;
        expect(items.map(x => `${x.id}@${x.pos}`)).toEqual(['T0001@1', 'T0002@2', 'T0815@3', 'T0003@4']);
        expect(items.find(x => x.id === 'T0815')?.own).toBeUndefined();
        expect(render).toHaveBeenCalled();
        view.stop();
    });

    it('without queue.search, with the bridge down or the tree locked: the window\'s queue as before (no pages)', async () => {
        const { queuePaged } = await import('../ui/research-ui.js');
        const ui = fakeUi();
        const view = startOverviewWindowView(ui as never, portSpy().port, () => 'Okurkovi');
        const drawnOf = (st: OverviewResearchState) => {
            view.apply(st);
            return overviewWindowDrawn(st, null).live;
        };
        expect(queuePaged(drawnOf(paged(['queue.page'])))).toBe(false);
        expect(queuePaged(drawnOf(paged(['queue.page', 'queue.search'], { bridgeUp: false })))).toBe(false);
        expect(queuePaged(drawnOf(paged(['queue.page', 'queue.search'])))).toBe(true);
        view.stop();
        // The main window's own overview (no window): its bridge as before.
        expect(queuePaged(drawnOf(paged(['queue.page', 'queue.search'])))).toBe(false);
    });
});

describe('the window\'s states (§6 states 3–5)', () => {
    const screen = (state: OverviewResearchState | null, connection: 'connecting' | 'connected' | 'main-closed' = 'connected', lastHeardAt = 0) =>
        overviewWindowScreen({ state, connection, lastHeardAt });

    it('before the main window\'s first state: loading; nobody to send it (closed): nothing but the strip', () => {
        expect(screen(null, 'connecting')).toEqual({ content: 'loading', closed: false, asOf: 0, off: false });
        expect(screen(null, 'main-closed', 500)).toEqual({ content: 'blank', closed: true, asOf: 500, off: false });
    });

    it('the tree\'s research while its overview is opened by the main window: loading', () => {
        expect(screen(stateOf({ session: null, source: null })).content).toBe('loading');
        expect(screen(stateOf({ source: null })).content).toBe('loading');
        expect(screen(stateOf({ session: null, source: null }), 'main-closed').content).toBe('blank');
    });

    it('the main window on a tree without research (state 4): no research; with research again: the overview', () => {
        expect(screen(stateOf({ researchId: null, session: null, source: null, treeName: 'Plain' })).content).toBe('no-research');
        expect(screen(stateOf()).content).toBe('overview');
    });

    it('the research not running (state 3): the overview from the tree, off', () => {
        expect(screen(stateOf({ source: 'tree', bridgeUp: false }))).toMatchObject({ content: 'overview', off: true, closed: false });
        expect(screen(stateOf({ source: 'bridge' })).off).toBe(false);
        expect(screen(stateOf({ source: 'live' })).off).toBe(false);
    });

    it('the main window closed (state 5): the last state frozen as of when it was last heard', () => {
        expect(screen(stateOf({ at: 1000 }), 'main-closed', 4000)).toEqual({ content: 'overview', closed: true, asOf: 4000, off: false });
        expect(screen(stateOf({ at: 5000 }), 'main-closed', 4000).asOf).toBe(5000);
        // The main window back (its reload): live again.
        expect(screen(stateOf({ at: 5000 }), 'connected', 9000).closed).toBe(false);
    });

    it('closed: nothing is sent and an asked outcome is none', async () => {
        let closed = true;
        const { port, sent } = portSpy();
        const gated = gatedOverviewPort(port, () => closed);
        gated.send('stop-follow');
        gated.focusMain();
        await expect(gated.ask('waiting-answer', { itemId: 'W1', text: 'x' }, 10)).resolves.toBeNull();
        expect(sent).toEqual([]);
        expect(port.ask).not.toHaveBeenCalled();
        expect(port.focusMain).not.toHaveBeenCalled();
        closed = false;
        gated.send('stop-follow');
        expect(sent).toEqual([{ action: 'stop-follow', args: undefined }]);
    });

    it('a window whose main window closed: the overview\'s controls post nothing; back: they post again', async () => {
        let connection: 'connected' | 'main-closed' = 'main-closed';
        const host: OverviewWindowHost = {
            connection: () => connection, lastHeardAt: () => 4000, treeGone: () => false, locked: () => false,
            makeMain: vi.fn(), openStrom: vi.fn(), closeWindow: vi.fn(), goToMain: vi.fn(), formatTime: () => '14:32',
        };
        const ui = { renderResearchOverview: vi.fn(), openWaitingItems: vi.fn(), closeLiveTaskMenu: vi.fn() };
        const { port, sent } = portSpy();
        const view = startOverviewWindowView(ui as never, port, () => 'Okurkovi', host);
        view.apply(stateOf());
        expect(view.screen()).toMatchObject({ content: 'overview', closed: true, asOf: 4000 });
        const o = ui as unknown as Record<string, (...a: unknown[]) => unknown>;
        o.stopLiveFollow();
        o.overviewShowPerson('P1');
        await o.toggleResearchLive();
        await o.changeTaskOrder('T1', 'next');
        await expect(o.sendWaitingAnswer(null, { id: 'W1' }, 'x')).resolves.toBe('fail');
        expect(sent).toEqual([]);
        expect(port.ask).not.toHaveBeenCalled();
        expect(port.focusMain).not.toHaveBeenCalled();
        connection = 'connected';
        o.stopLiveFollow();
        expect(sent).toEqual([{ action: 'stop-follow', args: undefined }]);
        view.stop();
    });
});

describe('the tree deleted or locked in the main window (§3.5b, §3.6)', () => {
    const screen = (state: OverviewResearchState | null, o: { gone?: boolean; locked?: boolean; connection?: 'connected' | 'main-closed' } = {}) =>
        overviewWindowScreen({ state, connection: o.connection ?? 'connected', lastHeardAt: 0, gone: o.gone, locked: o.locked });
    const lockedState = () => stateOf({ researchId: null, researchName: '', source: null, session: null, locked: true });

    it('deleted: the state with Close window, before anything the snapshot holds (the main window\'s next tree too)', () => {
        expect(screen(stateOf(), { gone: true }).content).toBe('gone');
        expect(screen(null, { gone: true }).content).toBe('gone');
        expect(screen(stateOf({ researchId: null, session: null, source: null }), { gone: true }).content).toBe('gone');
        expect(screen(lockedState(), { gone: true }).content).toBe('gone');
        // The main window closed meanwhile: the strip stays with it.
        expect(screen(stateOf(), { gone: true, connection: 'main-closed' })).toMatchObject({ content: 'gone', closed: true });
    });

    it('locked: the snapshot says it; without one the status does', () => {
        expect(screen(lockedState()).content).toBe('locked');
        expect(screen(lockedState(), { locked: false }).content).toBe('locked');
        expect(screen(null, { locked: true }).content).toBe('locked');
        // The unlocked snapshot came before the status: the overview.
        expect(screen(stateOf(), { locked: true }).content).toBe('overview');
        expect(screen(null).content).toBe('loading');
    });

    function stateHost(over: Partial<OverviewWindowHost> = {}): OverviewWindowHost {
        return {
            connection: () => 'connected', lastHeardAt: () => 0, treeGone: () => false, locked: () => false,
            makeMain: vi.fn(), openStrom: vi.fn(), closeWindow: vi.fn(), goToMain: vi.fn(), formatTime: () => '14:32',
            ...over,
        };
    }

    it('locked: nothing of the research is kept, the main window\'s locked snapshot is; unlocked: the overview again', () => {
        let locked = false;
        const host = stateHost({ locked: () => locked });
        const ui = { renderResearchOverview: vi.fn(), openWaitingItems: vi.fn() };
        const view = startOverviewWindowView(ui as never, portSpy().port, () => 'Okurkovi', host);
        view.apply(stateOf());
        expect(view.screen().content).toBe('overview');
        // The status says locked first: what was drawn goes at once.
        locked = true;
        view.render();
        expect(view.state()).toBeNull();
        expect(view.screen().content).toBe('locked');
        // The main window's snapshot of a locked tree: its name only.
        expect(view.apply(lockedState())).toBe(true);
        expect(view.state()?.locked).toBe(true);
        expect(view.state()?.session).toBeNull();
        expect(view.screen().content).toBe('locked');
        // Unlocked: the snapshot comes before the status, and is drawn.
        view.apply(stateOf({ at: 2000 }));
        expect(view.screen().content).toBe('overview');
        locked = false;
        view.render();
        expect(view.state()?.researchId).toBe('R1');
        expect(view.screen().content).toBe('overview');
        view.stop();
    });

    it('deleted: the snapshot of the main window\'s next tree is kept, not drawn; another tree in the window: drawn', () => {
        let gone = false;
        const host = stateHost({ treeGone: () => gone });
        const ui = { renderResearchOverview: vi.fn(), openWaitingItems: vi.fn() };
        const view = startOverviewWindowView(ui as never, portSpy().port, () => 'Okurkovi', host);
        view.apply(stateOf());
        gone = true;
        view.apply(stateOf({ treeName: 'Other', researchId: null, session: null, source: null }));
        expect(view.screen().content).toBe('gone');
        expect(view.state()?.treeName).toBe('Other');
        gone = false;
        view.render();
        expect(view.screen().content).toBe('no-research');
        view.stop();
    });
});

describe('the research\'s status as the main window has it (O2-O4)', () => {
    const FEATURES = ['hypotheses.accept.link', 'hypothesis.decide.link'];
    const SENDS = [{ id: 'S1', at: '2026-11-26T10:00:00Z', state: 'written', input: 'I0042' }];
    const withStatus = (up: boolean, o: Partial<OverviewResearchState> = {}) => stateOf({
        status: { status: { treeId: 'R1', name: 'Okurkovi research', features: FEATURES, sends: SENDS }, up }, ...o,
    });
    const HYPO = { id: 'H0022', pickable: true, variants: [{ id: 'A' }, { id: 'B' }] };

    async function windowUi() {
        const { researchSyncMethods } = await import('../ui/research-sync-ui.js');
        const { hypothesisWaitingMethods } = await import('../ui/hypothesis-waiting-ui.js');
        const { DataManager } = await import('../data.js');
        vi.spyOn(DataManager, 'isReadOnly').mockReturnValue(false);
        return {
            renderResearchOverview: vi.fn(), openWaitingItems: vi.fn(),
            researchStatusOf: researchSyncMethods.researchStatusOf,
            researchBridgeUp: researchSyncMethods.researchBridgeUp,
            researchHypothesisPickable: researchSyncMethods.researchHypothesisPickable,
            hypothesesAcceptAvailable: hypothesisWaitingMethods.hypothesesAcceptAvailable,
            // The research's links announced on this computer (the main window's too).
            researchLinkAvailable: () => true,
            // Not paired here: a hypothesis decided through the link (spec 174 U4 §5).
            researchDecideMode: () => 'link',
        } as Record<string, (...a: unknown[]) => unknown>;
    }

    it('Accept proposals and a hypothesis decided in place are offered as in the main window; their clicks ask the main window', async () => {
        const ui = await windowUi();
        const { port } = portSpy();
        const view = startOverviewWindowView(ui as never, port, () => 'Okurkovi');
        view.apply(withStatus(true));
        expect(ui.hypothesesAcceptAvailable()).toBe(true);
        expect(ui.researchHypothesisPickable(HYPO)).toBe('pick');
        expect(ui.researchBridgeUp('R1')).toBe(true);
        // A device's sends in Progress read from the same status.
        expect((ui.researchStatusOf('R1') as { sends: unknown }).sends).toEqual(SENDS);
        // The lists the session carries are the status's here too.
        expect((ui.researchStatusOf('R1') as { waiting: { id: string }[] }).waiting.map(w => w.id)).toEqual(['W1']);
        (ui.acceptHypothesisProposals as (ids: string[]) => void)(['H0022']);
        expect(port.send).toHaveBeenCalledWith('hypotheses-accept', { ids: ['H0022'] });
        (ui.askWaitingHypothesis as (h: unknown, what: string, v?: string) => void)(HYPO, 'decide', 'B');
        expect(port.send).toHaveBeenCalledWith('hypothesis-ask', { hypothesisId: 'H0022', do: 'decide', variant: 'B' });
        view.stop();
    });

    it('the main window\'s bridge down: said down here too; no status, another research, a locked tree or the window\'s end: none here', async () => {
        const ui = await windowUi();
        const view = startOverviewWindowView(ui as never, portSpy().port, () => 'Okurkovi');
        view.apply(withStatus(false));
        expect(ui.researchBridgeUp('R1')).toBe(false);
        expect(ui.hypothesesAcceptAvailable()).toBe(true);
        view.apply(stateOf());
        expect(ui.researchStatusOf('R1')).toBeNull();
        expect(ui.hypothesesAcceptAvailable()).toBe(false);
        expect(ui.researchHypothesisPickable(HYPO)).toBe('old');
        view.apply(withStatus(true));
        view.apply(stateOf({ researchId: 'R2', session: sessionData({ researchId: 'R2' }), status: { status: { features: [] }, up: true } }));
        expect(ui.researchStatusOf('R1')).toBeNull();
        expect(ui.researchBridgeUp('R2')).toBe(true);
        view.apply(stateOf({ locked: true, researchId: null, session: null, source: null }));
        expect(ui.researchStatusOf('R2')).toBeNull();
        view.apply(withStatus(true));
        view.stop();
        expect(ui.researchStatusOf('R1')).toBeNull();
    });
});
