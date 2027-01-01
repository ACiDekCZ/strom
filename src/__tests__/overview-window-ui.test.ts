/**
 * The main window's UI side of the Research overview in a window of its own
 * (spec 079 K3, 6g): the state it sends there (the followed research's
 * session, else the open tree's viewed without following, opened for the
 * window), safe to clone and without the bridge's address; each action the
 * window asks for runs today's function; with the window open the overview
 * does not open here (⤢ and Research › Research overview bring the window to
 * the front, their tooltip says so); the window closed, the overview it
 * showed without following goes with it.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const fake = vi.hoisted(() => ({ live: null as unknown, viewing: null as unknown }));

vi.mock('../ui/research-ui.js', async (importOriginal) => {
    const orig = await importOriginal<typeof import('../ui/research-ui.js')>();
    return {
        ...orig,
        liveSession: () => fake.live,
        overviewViewing: () => fake.viewing,
        researchSession: () => fake.live ?? null,
    };
});

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import type { LiveSession } from '../ui/research-ui.js';
import type { TreeId } from '../types.js';
import { overviewWindowMethods } from '../ui/overview-window-ui.js';
import { researchOverviewMethods } from '../ui/research-overview-ui.js';
import { researchActionsMethods } from '../ui/research-actions-ui.js';
import { setOverviewWindowProbe, type OverviewAction } from '../windows/overview-window.js';
import { strings } from '../strings.js';

const TREE = 'ow-tree' as TreeId;
const BASE = 'http://127.0.0.1:47123/Zq8tY2kQw9xLmN4pRs7';

/** A UI where every method not named answers "nothing" (null). */
function fakeUi(overrides: Record<string, unknown>): Record<string, ReturnType<typeof vi.fn>> {
    return new Proxy(overrides, {
        get: (target, key) => (key in target ? target[key as string] : () => null),
    }) as never;
}

function liveOf(o: Partial<LiveSession> = {}): LiveSession {
    return {
        bridge: { base: BASE, status: `${BASE}/status`, ged: '', events: `${BASE}/events`, log: '' },
        researchId: 'R1', treeId: TREE, name: 'Okurkovi research', head: 'h', headAt: '', working: [],
        waiting: [{ id: 'W1', kind: 'question', title: 'Which parish?' }], features: null, accepts: null, queue: [], queueMore: 0,
        update: null, spend: null, lastIntake: null, researches: [{ id: 'D1', name: 'Okurka line', state: 'active' }],
        autoCollapsed: new Set(), seenWaiting: new Set(), waitingPendingOpen: new Set(), overviewShown: new Set(),
        waitingView: {}, seenInSection: 0, startedAt: 0, startPersons: 0, startSources: 0, overview: false, logged: true,
        changes: [], adds: [], recent: null, ended: false, collapsed: false, seenChanges: 0,
        es: { close() {} }, timer: null, statusSoon: null, failures: 0, lostSince: null, chain: Promise.resolve(),
        ...o,
    } as unknown as LiveSession;
}

function stateUi(extra: Record<string, unknown> = {}) {
    return fakeUi({
        activeResearchId: () => 'R1',
        researchLiveState: () => ({ on: true, pending: null, canStart: false, canStop: true, ended: null, note: null }),
        activeResearchAgentless: () => false,
        activeResearchNoAgent: () => false,
        isLiveFollowOn: () => true,
        liveFollowView: () => 'family',
        openOverviewViewing: vi.fn(() => true),
        ...extra,
    });
}

beforeEach(() => {
    fake.live = null;
    fake.viewing = null;
    vi.spyOn(DataManager, 'getCurrentTreeId').mockReturnValue(TREE);
    vi.spyOn(TreeManager, 'getTreeMetadata').mockReturnValue({ id: TREE, name: 'Okurkovi' } as never);
});

afterEach(() => {
    setOverviewWindowProbe(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('the state sent to the overview window', () => {
    it('followed: the live session, clone-safe, without the bridge\'s address or token', () => {
        fake.live = liveOf();
        const state = overviewWindowMethods.overviewWindowState.call(stateUi() as never);
        expect(state).toMatchObject({
            v: 1, treeId: TREE, treeName: 'Okurkovi', researchId: 'R1', researchName: 'Okurkovi research', source: 'live', bridgeUp: true, viewing: null,
        });
        expect(state.session?.waiting.map(w => w.id)).toEqual(['W1']);
        expect(state.extras.follow).toEqual({ on: true, view: 'family' });
        expect(state.extras.liveSwitch?.on).toBe(true);
        expect(() => structuredClone(state)).not.toThrow();
        const text = JSON.stringify(state);
        expect(text).not.toContain('Zq8tY2kQw9xLmN4pRs7');
        expect(text).not.toContain('47123');
        expect(state.session && 'es' in state.session).toBe(false);
    });

    it('D: the tree\'s "Verifying" and the pill\'s light go along when there are some, null when none', () => {
        fake.live = liveOf();
        const none = overviewWindowMethods.overviewWindowState.call(stateUi() as never);
        expect(none.extras.verify).toBeNull();
        expect(none.extras.highlight).toBeNull();
        const ui = stateUi({
            treeVerifyNow: () => ({ waiting: 4, stop: true, bulk: true }),
            evidenceHighlightNow: () => ({ kind: 'direction', label: 'Okurka line' }),
        });
        const state = overviewWindowMethods.overviewWindowState.call(ui as never);
        expect(state.extras.verify).toEqual({ waiting: 4, stop: true, bulk: true });
        expect(state.extras.highlight).toEqual({ kind: 'direction', label: 'Okurka line' });
        expect(() => structuredClone(state)).not.toThrow();
    });

    it('145 T9 §7: the houses the research knows go along (read here), none without them; a house\'s page opens here', () => {
        fake.live = liveOf();
        expect(overviewWindowMethods.overviewWindowState.call(stateUi({ knowsHousesNow: () => [] }) as never).extras.houses).toBeUndefined();
        const house = { key: 'x:belokamen|16', conflict: false, name: 'Bělokamen čp. 16', personRef: null, words: ['U Prouzalů'], house: true, houseId: 'belokamen|16', title: 'Bělokamen čp. 16', holders: 3, residents: 5, look: true, unknown: 2 };
        const state = overviewWindowMethods.overviewWindowState.call(stateUi({ knowsHousesNow: () => [house] }) as never);
        expect(state.extras.houses).toEqual([house]);
        expect(() => structuredClone(state)).not.toThrow();
        const ui = fakeUi({ treeHouseOf: vi.fn((id: string) => (id === 'belokamen|16' ? { id } : null)), openHouse: vi.fn() });
        const run = (a: OverviewAction) => overviewWindowMethods.runOverviewWindowAction.call(ui as never, a);
        expect(run({ action: 'open-house', args: { houseId: 'belokamen|16', section: 'unknown' } })).toBe(true);
        expect(ui.openHouse).toHaveBeenCalledWith('belokamen|16', undefined, { section: 'unknown' });
        expect(run({ action: 'open-house', args: { houseId: 'belokamen|99' } })).toBe(false);
        expect(ui.openHouse).toHaveBeenCalledTimes(1);
    });

    it('190 §9: a list\'s task of the Queue opens Lists of people here, on the list or its waiting row', () => {
        const ui = fakeUi({ openQueueList: vi.fn() });
        expect(overviewWindowMethods.runOverviewWindowAction.call(ui as never, { action: 'open-list', args: { listId: 'pl-9' } })).toBe(true);
        expect(ui.openQueueList).toHaveBeenCalledWith('pl-9');
    });

    it('201 A1: handing a task over from the overview window opens here', () => {
        const ui = fakeUi({ showHandover: vi.fn(), showHandoverTakeBack: vi.fn(), handoverSnooze: vi.fn(async () => undefined), showHandoverReturn: vi.fn() });
        const run = (d: 'give' | 'again' | 'take-back' | 'snooze' | 'return') => overviewWindowMethods.runOverviewWindowAction.call(ui as never, { action: 'handover', args: { do: d, task: 'T0042' } });
        expect((['give', 'again', 'take-back', 'snooze', 'return'] as const).map(run)).toEqual([true, true, true, true, true]);
        expect(ui.showHandoverReturn).toHaveBeenCalledTimes(1);
        expect((ui.showHandover as ReturnType<typeof vi.fn>).mock.calls).toEqual([['T0042', { again: false }], ['T0042', { again: true }]]);
        expect(ui.showHandoverTakeBack).toHaveBeenCalledWith('T0042', null, undefined, false);
        expect(ui.handoverSnooze).toHaveBeenCalledWith('T0042');
    });

    it('201 U9: several tasks and a line from the overview window open here', () => {
        const ui = fakeUi({ showHandover: vi.fn() });
        const line = { id: 'G0001', name: 'Vzorní', n: 3 };
        const run = (args: unknown) => overviewWindowMethods.runOverviewWindowAction.call(ui as never, { action: 'handover', args } as never);
        expect(run({ do: 'give', task: 'T0045', tasks: ['T0045', 'T0046'] })).toBe(true);
        expect(run({ do: 'line', line })).toBe(true);
        expect((ui.showHandover as ReturnType<typeof vi.fn>).mock.calls).toEqual([[['T0045', 'T0046'], { again: false }], [[], { line }]]);
    });

    it('D: a tree without research says no verification, the light of its tree still goes along', () => {
        const ui = stateUi({
            activeResearchId: () => null,
            treeVerifyNow: () => ({ waiting: 4, stop: true, bulk: true }),
            evidenceHighlightNow: () => ({ kind: 'changed', label: 'Changed' }),
        });
        const state = overviewWindowMethods.overviewWindowState.call(ui as never);
        expect(state.extras.verify).toBeNull();
        expect(state.extras.highlight).toEqual({ kind: 'changed', label: 'Changed' });
    });

    it('a following that lost its bridge says so', () => {
        fake.live = liveOf({ lostSince: 5 });
        expect(overviewWindowMethods.overviewWindowState.call(stateUi() as never).bridgeUp).toBe(false);
    });

    it('not followed: the research viewed without following (opened for the window when none is)', () => {
        const ui = stateUi();
        const state = overviewWindowMethods.overviewWindowState.call(ui as never);
        expect(ui.openOverviewViewing).toHaveBeenCalledTimes(1);
        expect(state.source).toBeNull();
        fake.viewing = { treeId: TREE, researchId: 'R1', kind: 'tree', session: liveOf({ bridge: { base: '', status: '', ged: '', events: '', log: '' } }), status: null, refreshedAt: 0, working: null, agentStarted: false, logHead: '', waitingAt: 7 };
        const again = overviewWindowMethods.overviewWindowState.call(ui as never);
        expect(ui.openOverviewViewing).toHaveBeenCalledTimes(1);
        expect(again).toMatchObject({ source: 'tree', bridgeUp: false, viewing: { kind: 'tree', waitingAt: 7 } });
    });

    it('a tree without research: an empty state, nothing opened', () => {
        const ui = stateUi({ activeResearchId: () => null });
        const state = overviewWindowMethods.overviewWindowState.call(ui as never);
        expect(state).toMatchObject({ researchId: null, source: null, session: null });
        expect(ui.openOverviewViewing).not.toHaveBeenCalled();
    });

    it('the research\'s status goes along as read here: its features and sends, whether its bridge answers, not its lists or address', () => {
        fake.live = liveOf();
        const status = {
            treeId: 'R1', name: 'Okurkovi research', features: ['hypotheses.accept.link', 'hypothesis.decide.link'],
            sends: [{ id: 'S1', at: '2026-11-26T10:00:00Z', state: 'written', input: 'I0042' }],
            waiting: [{ id: 'W1' }], queue: [{ id: 'T1' }], working: [], researches: [], note: `see ${BASE}/status`,
        };
        const ui = stateUi({ researchStatusOf: (id: string) => (id === 'R1' ? status : null), researchBridgeUp: () => false });
        const state = overviewWindowMethods.overviewWindowState.call(ui as never);
        expect(state.status?.up).toBe(false);
        expect(state.status?.status).toMatchObject({ name: 'Okurkovi research', features: status.features, sends: status.sends });
        for (const k of ['waiting', 'queue', 'working', 'researches', 'note']) expect(state.status?.status).not.toHaveProperty(k);
        expect(JSON.stringify(state)).not.toContain('Zq8tY2kQw9xLmN4pRs7');
        expect(() => structuredClone(state)).not.toThrow();
        // No status here: none sent.
        expect(overviewWindowMethods.overviewWindowState.call(stateUi() as never).status).toBeUndefined();
    });

    it('a locked tree: its name and that it is locked, nothing of its research (followed or not)', () => {
        fake.live = liveOf();
        vi.spyOn(DataManager, 'isLocked').mockReturnValue(true);
        const ui = stateUi();
        const state = overviewWindowMethods.overviewWindowState.call(ui as never);
        expect(state).toMatchObject({ treeId: TREE, treeName: 'Okurkovi', researchId: null, researchName: '', source: null, session: null, viewing: null, locked: true });
        expect(ui.openOverviewViewing).not.toHaveBeenCalled();
        const text = JSON.stringify(state);
        expect(text).not.toContain('Okurkovi research');
        expect(text).not.toContain('W1');
        const withStatus = stateUi({ researchStatusOf: () => ({ name: 'Okurkovi research', features: [] }), researchBridgeUp: () => true });
        expect(overviewWindowMethods.overviewWindowState.call(withStatus as never).status).toBeUndefined();
    });
});

describe('the window\'s actions run today\'s functions', () => {
    const run = (ui: unknown, a: OverviewAction) => overviewWindowMethods.runOverviewWindowAction.call(ui as never, a);

    it('a file of a book\'s inbox set aside: its answer written here, the outcome back to the window; an item not here, gone', async () => {
        const a = { file: '3.jpg.other-than-M0042', recordset: 'B0001', image: 3, kind: 'other', media: 'M0042', at: '' };
        fake.live = liveOf({ waiting: [{ id: 'aside:B0001/3.jpg.other-than-M0042', what: a.file, on: '', at: '', kind: 'aside', section: 'decide', book: 'B0001', aside: a }] as never });
        const ui = fakeUi({ writeAsideAnswer: vi.fn(async () => ({ ok: true })) });
        const s = fake.live as LiveSession;
        await expect(run(ui, { action: 'waiting-aside', args: { itemId: 'aside:B0001/3.jpg.other-than-M0042', do: 'image', image: 7 } })).resolves.toEqual({ ok: true });
        expect(ui.writeAsideAnswer).toHaveBeenCalledWith(s, s.waiting[0], 'image', 7);
        expect(run(ui, { action: 'waiting-aside', args: { itemId: 'W9', do: 'discard' } })).toEqual({ ok: false, gone: true });
        expect(ui.writeAsideAnswer).toHaveBeenCalledTimes(1);
    });

    it('each action reaches its function with its arguments', async () => {
        fake.live = liveOf();
        const ui = fakeUi({
            overviewShowPerson: vi.fn(), startPersonHighlight: vi.fn(), startFollowLive: vi.fn(), stopLiveFollow: vi.fn(),
            setLiveFollow: vi.fn(), setLiveFollowView: vi.fn(), setWorkingLine: vi.fn(), moveDirection: vi.fn(),
            changeDirectionState: vi.fn(async () => true), sendWaitingAnswer: vi.fn(async () => 'saved'),
            showPersonResearchDialog: vi.fn(), showWaitingPlaces: vi.fn(), answerResearchTask: vi.fn(),
            activeResearchLink: vi.fn(() => 'strom-research://chat?tree=R1'), launchResearchLink: vi.fn(),
            acceptHypothesisProposals: vi.fn(), markWaitingUnsent: vi.fn(async () => {}), openDirectionForm: vi.fn(),
            showDirectionFoundInTree: vi.fn(() => true),
        });
        const s = fake.live as LiveSession;
        run(ui, { action: 'show-person', args: { personId: 'P1' } });
        expect(ui.overviewShowPerson).toHaveBeenCalledWith('P1', 'docked');
        run(ui, { action: 'show-people', args: { title: 'Changed', personIds: ['P1', 'P2'] } });
        expect(ui.startPersonHighlight).toHaveBeenCalledWith('changed', 'Changed', ['P1', 'P2'], null);
        // What a line found: its people lit up as by its link here.
        expect(run(ui, { action: 'direction-found', args: { directionId: 'D1' } })).toBe(true);
        expect(ui.showDirectionFoundInTree).toHaveBeenCalledWith(s.researches[0], 'docked');
        expect(run(ui, { action: 'direction-found', args: { directionId: 'gone' } })).toBe(false);
        // Its outcome goes back to the window, which shows the state till then (§11.2).
        run(ui, { action: 'follow-live' });
        expect(ui.startFollowLive).toHaveBeenCalledWith('window');
        run(ui, { action: 'stop-follow' });
        expect(ui.stopLiveFollow).toHaveBeenCalled();
        run(ui, { action: 'follow-tree', args: { on: false } });
        expect(ui.setLiveFollow).toHaveBeenCalledWith(false);
        run(ui, { action: 'follow-view', args: { view: 'fan' } });
        expect(ui.setLiveFollowView).toHaveBeenCalledWith('fan');
        run(ui, { action: 'line-select', args: { directionId: 'D1' } });
        expect(ui.setWorkingLine).toHaveBeenCalledWith('D1');
        run(ui, { action: 'line-move', args: { directionId: 'D1', move: 'up' } });
        expect(ui.moveDirection).toHaveBeenCalledWith('D1', 'up');
        await run(ui, { action: 'line-state', args: { directionId: 'D1', do: 'done', reason: 'found' } });
        expect(ui.changeDirectionState).toHaveBeenCalledWith(s.researches[0], 'done', { reason: 'found' });
        run(ui, { action: 'line-edit', args: { directionId: 'D1' } });
        expect(ui.openDirectionForm).toHaveBeenCalledWith({ mode: 'edit', direction: s.researches[0] });
        await expect(run(ui, { action: 'waiting-answer', args: { itemId: 'W1', text: 'Kutná Hora' } })).resolves.toBe('saved');
        expect(ui.sendWaitingAnswer).toHaveBeenCalledWith(s, s.waiting[0], 'Kutná Hora', undefined, undefined);
        expect(run(ui, { action: 'waiting-answer', args: { itemId: 'gone', text: 'x' } })).toBe('gone');
        run(ui, { action: 'waiting-unsent', args: { itemId: 'W1' } });
        expect(ui.markWaitingUnsent).toHaveBeenCalledWith(s, 'W1');
        run(ui, { action: 'person-research', args: { personId: 'P1', conflict: 'C1' } });
        expect(ui.showPersonResearchDialog).toHaveBeenCalledWith('P1', { conflict: 'C1' });
        run(ui, { action: 'waiting-places', args: { focus: 'Kutná Hora' } });
        expect(ui.showWaitingPlaces).toHaveBeenCalledWith('Kutná Hora');
        run(ui, { action: 'answer-task', args: { itemId: 'W1' } });
        expect(ui.answerResearchTask).toHaveBeenCalledWith(s.waiting[0]);
        run(ui, { action: 'hypotheses-accept', args: { ids: ['H1'] } });
        expect(ui.acceptHypothesisProposals).toHaveBeenCalledWith(['H1']);
        // A research link: built here for the open tree, launched with its mark's kind.
        run(ui, { action: 'research-link', args: { link: 'chat', params: { person: 'P0012' }, kind: 'agent' } });
        expect(ui.activeResearchLink).toHaveBeenCalledWith('chat', { person: 'P0012' });
        expect(ui.launchResearchLink).toHaveBeenCalledWith('strom-research://chat?tree=R1', 'agent');
    });

    it('a run started in the window (spec 181 §3): its own agent, model and effort reach the link unchanged, then the start', () => {
        fake.live = liveOf();
        const url = 'strom-research://work?tree=R1&do=tasks&task=T0412,T0413&agent=opencode&model=&effort=high';
        const ui = fakeUi({ activeResearchLink: vi.fn(() => url), beginRunWork: vi.fn(), launchResearchLink: vi.fn() });
        const params = { workDo: 'tasks', workTasks: ['T0412', 'T0413'], runWith: { agent: 'opencode', model: '', effort: 'high' } };
        run(ui, { action: 'research-link', args: { link: 'work', params, kind: 'agent' } });
        expect(ui.activeResearchLink).toHaveBeenCalledWith('work', params);
        expect(ui.beginRunWork).toHaveBeenCalledWith(url, undefined);
        expect(ui.launchResearchLink).not.toHaveBeenCalled();
    });

    it('"Add file" of the window: the write\'s outcome goes back, the snapshot says the write runs meanwhile (§11.2)', async () => {
        fake.live = liveOf({ waiting: [{ id: 'T7', kind: 'question', actions: ['file'] }] } as unknown as Partial<LiveSession>);
        let finish!: (v: unknown) => void;
        const writeWaitingFile = vi.fn(() => new Promise((res) => { finish = res; }));
        const ui = stateUi({ liveWaitingWrites: () => ({ file: true }), writeWaitingFile, sendWaitingFile: vi.fn() });
        const file = { name: 'a.jpg' } as unknown as File;
        const asked = run(ui, { action: 'waiting-file', args: { itemId: 'T7', file } }) as Promise<unknown>;
        expect(writeWaitingFile).toHaveBeenCalledWith(fake.live, 'T7', file);
        expect(ui.sendWaitingFile).not.toHaveBeenCalled();
        expect(overviewWindowMethods.overviewWindowState.call(ui as never)?.extras.fileSending).toEqual(['T7']);
        const done = { ok: true, sha: 'abc' };
        finish(done);
        await expect(asked).resolves.toEqual(done);
        expect(overviewWindowMethods.overviewWindowState.call(ui as never)?.extras.fileSending).toBeUndefined();
    });

    it('D: the bulk verification opens here, Stop is written here, each only when the research offers it', async () => {
        const showVerifyBulkDialog = vi.fn();
        let finish!: (v: unknown) => void;
        const writeVerifyStop = vi.fn(() => new Promise((res) => { finish = res; }));
        const off = fakeUi({ verifyBulkAvailable: () => false, treeVerifyNow: () => null, showVerifyBulkDialog, writeVerifyStop });
        expect(run(off, { action: 'verify-bulk' })).toBe(false);
        expect(run(off, { action: 'verify-stop' })).toBe(false);
        expect(showVerifyBulkDialog).not.toHaveBeenCalled();
        expect(writeVerifyStop).not.toHaveBeenCalled();
        const on = stateUi({ verifyBulkAvailable: () => true, treeVerifyNow: () => ({ waiting: 3, stop: true, bulk: true }), showVerifyBulkDialog, writeVerifyStop });
        expect(run(on, { action: 'verify-bulk' })).toBe(true);
        expect(showVerifyBulkDialog).toHaveBeenCalledTimes(1);
        // Stop's outcome goes back to the window's button; the snapshot says the write runs meanwhile (§11.2).
        const asked = run(on, { action: 'verify-stop' }) as Promise<unknown>;
        expect(writeVerifyStop).toHaveBeenCalledTimes(1);
        expect(overviewWindowMethods.overviewWindowState.call(on as never)?.extras.verifyStopping).toBe(true);
        finish({ ok: false, text: 'Locked.' });
        await expect(asked).resolves.toEqual({ ok: false, text: 'Locked.' });
        expect(overviewWindowMethods.overviewWindowState.call(on as never)?.extras.verifyStopping).toBeUndefined();
    });

    it('"Work on the queue…" opened in the window: the bridge asked here, only its work goes back (1225)', async () => {
        const freshWorkState = vi.fn(async (): Promise<unknown> => ({ work: { gate: '80 %' }, bridge: { base: 'http://127.0.0.1:1/secret' } }));
        fake.live = null;
        expect(run(fakeUi({ freshWorkState }), { action: 'work-state' })).toBeNull();
        expect(freshWorkState).not.toHaveBeenCalled();
        fake.live = liveOf();
        const ui = stateUi({ freshWorkState });
        await expect(run(ui, { action: 'work-state' })).resolves.toEqual({ work: { gate: '80 %' } });
        expect(freshWorkState).toHaveBeenCalledTimes(1);
        // The bridge does not answer: nothing, the dialog stays by what was known.
        freshWorkState.mockResolvedValueOnce(null);
        await expect(run(ui, { action: 'work-state' })).resolves.toBeNull();
    });

    it('"All questions" of the window: read here, its failure goes back, the snapshot says the read runs meanwhile (§11.2)', async () => {
        fake.live = liveOf();
        let finish!: (v: string | null) => void;
        const readWaitingGroupNote = vi.fn(() => new Promise<string | null>((res) => { finish = res; }));
        const off = stateUi({ liveWaitingWrites: () => ({}), readWaitingGroupNote });
        expect(run(off, { action: 'waiting-group-note', args: { group: 'questions', name: 'Questions' } })).toBe(false);
        const ui = stateUi({ liveWaitingWrites: () => ({ note: true }), readWaitingGroupNote, showWaitingGroupNote: vi.fn() });
        const asked = run(ui, { action: 'waiting-group-note', args: { group: 'questions', name: 'Questions' } }) as Promise<unknown>;
        expect(readWaitingGroupNote).toHaveBeenCalledWith(fake.live, 'questions', 'Questions');
        expect(ui.showWaitingGroupNote).not.toHaveBeenCalled();
        expect(overviewWindowMethods.overviewWindowState.call(ui as never)?.extras.noteReading).toEqual(['questions']);
        finish('No text yet.');
        await expect(asked).resolves.toEqual({ failed: 'No text yet.' });
        expect(overviewWindowMethods.overviewWindowState.call(ui as never)?.extras.noteReading).toBeUndefined();
    });

    it('D: the light ends here only while it still lights the group the window named', () => {
        const endEvidenceHighlight = vi.fn();
        const ui = fakeUi({ evidenceHighlightKind: () => 'changed', endEvidenceHighlight });
        expect(run(ui, { action: 'highlight-end', args: { kind: 'direction' } })).toBe(false);
        expect(endEvidenceHighlight).not.toHaveBeenCalled();
        expect(run(ui, { action: 'highlight-end', args: { kind: 'changed' } })).toBe(true);
        expect(endEvidenceHighlight).toHaveBeenCalledTimes(1);
    });

    it('a task\'s place asked from the window is written here, with today\'s function', async () => {
        fake.live = liveOf();
        const changeTaskOrder = vi.fn(async () => true);
        await expect(run(fakeUi({ changeTaskOrder }), { action: 'queue-order', args: { task: 'T1', do: 'last' } })).resolves.toBe(true);
        expect(changeTaskOrder).toHaveBeenCalledWith('T1', 'last');
    });

    it('queue.next: Do next and its Undo from the window written here, their outcome (with the place before) answered', async () => {
        fake.live = liveOf({ features: ['queue.next'] });
        const out = { ok: true, was: { own: 'next', at: '2026-11-13T08:00:00Z' } };
        const writeTaskOrder = vi.fn(async () => out);
        const changeTaskOrder = vi.fn(async () => true);
        const ui = fakeUi({ writeTaskOrder, changeTaskOrder });
        await expect(run(ui, { action: 'queue-order', args: { task: 'T1', do: 'next' } })).resolves.toEqual(out);
        expect(writeTaskOrder).toHaveBeenCalledWith('T1', { do: 'next' });
        await run(ui, { action: 'queue-order', args: { task: 'T1', do: 'restore', was: {} } });
        expect(writeTaskOrder).toHaveBeenLastCalledWith('T1', { do: 'restore', was: {} });
        expect(changeTaskOrder).not.toHaveBeenCalled();
        // Without queue.next: today's function.
        fake.live = liveOf();
        await run(ui, { action: 'queue-order', args: { task: 'T1', do: 'next' } });
        expect(changeTaskOrder).toHaveBeenCalledWith('T1', 'next');
    });

    it('queue.next without following: Do next from the window written here for the research viewed through its bridge', async () => {
        const viewed = liveOf({ features: ['queue.next'] });
        fake.viewing = { treeId: TREE, researchId: 'R1', kind: 'bridge', session: viewed, status: null, refreshedAt: 1, working: false, agentStarted: false, logHead: '', waitingAt: 0 };
        const out = { ok: true, was: {} };
        const writeTaskOrder = vi.fn(async () => out);
        const changeTaskOrder = vi.fn(async () => true);
        const ui = fakeUi({ writeTaskOrder, changeTaskOrder });
        await expect(run(ui, { action: 'queue-order', args: { task: 'T1', do: 'next' } })).resolves.toEqual(out);
        expect(writeTaskOrder).toHaveBeenCalledWith('T1', { do: 'next' });
        expect(changeTaskOrder).not.toHaveBeenCalled();
    });

    it('a page of the queue or its search asked from the window is read here from the bridge and answered (queue-list)', async () => {
        const urls: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (u: string) => {
            urls.push(u);
            return new Response(JSON.stringify({
                items: [{ id: 'T0815', text: 'Matriky Smrkov 115', state: 'next', pos: 115 }], total: 1, from: 0, q: 'T0815',
                match: { T0815: 'id' }, rev: '3f9c2a71b0d4e8a5', head: 'h1',
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }));
        const ask: OverviewAction = { action: 'queue-list', args: { filter: { research: 'G0001', q: 'T0815' }, from: 0, count: 50 } };
        // A research whose queue is not read by pages: no page, no request.
        fake.live = liveOf({ features: ['queue.search'] });
        await expect(run(fakeUi({}), ask)).resolves.toEqual({ ok: false, code: 'failed' });
        expect(urls).toEqual([]);
        fake.live = liveOf({ features: ['queue.page', 'queue.search'] });
        const r = await run(fakeUi({}), ask);
        expect(urls).toHaveLength(1);
        expect(urls[0].startsWith(`${BASE}/queue?`)).toBe(true);
        expect(new URL(urls[0]).searchParams.get('q')).toBe('T0815');
        expect(new URL(urls[0]).searchParams.get('research')).toBe('G0001');
        expect(r).toEqual({
            ok: true, items: [expect.objectContaining({ id: 'T0815', pos: 115 })], total: 1, from: 0, next: null, rev: '3f9c2a71b0d4e8a5', head: 'h1',
            match: { T0815: 'id' },
        });
        // The answer names no bridge (it crosses to the window as it is).
        expect(JSON.stringify(r)).not.toContain('127.0.0.1');
        // Without the bridge (following lost): no page now, the window asks again (away-ask.ts).
        fake.live = liveOf({ features: ['queue.page', 'queue.search'], lostSince: 1 } as Partial<LiveSession>);
        await expect(run(fakeUi({}), ask)).resolves.toEqual({ ok: false, code: 'away' });
        expect(urls).toHaveLength(1);
    });

    it('Turn on only turns on: a research that runs is not stopped, its answer waited for ~10 s (1126)', () => {
        const start = vi.fn();
        const toggle = vi.fn();
        const off = fakeUi({ researchLiveState: () => ({ on: false, pending: null, canStart: true, canStop: false, ended: 'stopped', note: null }), startResearchLive: start, toggleResearchLive: toggle });
        expect(run(off, { action: 'turn-on' })).toBe(true);
        expect(start).toHaveBeenCalledWith(TREE, { limitMs: 10_000 });
        start.mockClear();
        const on = fakeUi({ researchLiveState: () => ({ on: true, pending: null, canStart: false, canStop: true, ended: null, note: null }), startResearchLive: start, toggleResearchLive: toggle });
        expect(run(on, { action: 'turn-on' })).toBe(false);
        expect(start).not.toHaveBeenCalled();
        expect(toggle).not.toHaveBeenCalled();
    });

    it('Stop without following: nothing', () => {
        const stop = vi.fn();
        expect(run(fakeUi({ stopLiveFollow: stop }), { action: 'stop-follow' })).toBe(false);
        expect(stop).not.toHaveBeenCalled();
    });
});

describe('6g: the main window while the overview is in its own window', () => {
    it('opening the overview here brings the window to the front instead', () => {
        const focus = vi.fn();
        setOverviewWindowProbe({ open: () => true, focus });
        const ui = fakeUi({ openOverviewViewing: vi.fn(() => true), renderLivePanel: vi.fn() });
        researchOverviewMethods.openResearchOverview.call(ui as never);
        expect(focus).toHaveBeenCalledTimes(1);
        expect(ui.openOverviewViewing).not.toHaveBeenCalled();
        expect(ui.renderLivePanel).not.toHaveBeenCalled();
    });

    it('without the window: it opens here as before', () => {
        const focus = vi.fn();
        setOverviewWindowProbe({ open: () => false, focus });
        const ui = fakeUi({ openOverviewViewing: vi.fn(() => false) });
        researchOverviewMethods.openResearchOverview.call(ui as never);
        expect(ui.openOverviewViewing).toHaveBeenCalledTimes(1);
        expect(focus).not.toHaveBeenCalled();
    });

    it('Research › Research overview says the window has it', () => {
        const menuUi = (): never => <never>fakeUi({
            researchMenuShown: () => true, activeResearchId: () => 'R1', researchAnyAnnounced: () => true, researchLinkAvailable: () => true,
            researchSyncCapable: () => true, researchBridgeFresh: () => true, activeResearchArchive: () => false, activeResearchAgentAway: () => false,
            activeResearchModeKnown: () => true, isFollowingActiveResearch: () => false, researchWaitingCount: () => 0,
            researchBlockChangesElsewhere: () => false, researchOlderBlockHtml: () => '', historyManageAvailable: () => false,
        });
        const row = () => researchActionsMethods.researchMenuModel.call(menuUi()).first[0];
        expect(row().title).toBeUndefined();
        setOverviewWindowProbe({ open: () => true, focus: () => {} });
        expect(row()).toMatchObject({ id: 'research-item-overview', title: strings.win.overviewInWindow });
    });

    it('the window opened: the overview here closes; closed: the overview it showed without following goes', async () => {
        fake.live = liveOf({ overview: true });
        const opened = fakeUi({ closeResearchOverview: vi.fn(), renderLivePanel: vi.fn() });
        overviewWindowMethods.overviewWindowOpenChanged.call(opened as never, true);
        expect(opened.closeResearchOverview).toHaveBeenCalledTimes(1);
        const closed = fakeUi({ closeOverviewViewing: vi.fn(), renderLivePanel: vi.fn() });
        overviewWindowMethods.overviewWindowOpenChanged.call(closed as never, false);
        expect(closed.closeOverviewViewing).toHaveBeenCalledTimes(1);
        expect((fake.live as LiveSession).overview).toBe(false);
        expect(closed.renderLivePanel).toHaveBeenCalled();
    });
});
