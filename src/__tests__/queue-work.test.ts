/**
 * "Work on the queue…" (spec 052 §5): the research's `work` link, what the
 * status says about it (`work.link`, `run.tasks`, `/status.work`), when the
 * action is offered, and what the dialog reads and sends.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
    RUN_TASKS_FEATURE, STATUS_BUSY_FEATURE, WORK_GATE_OFF_FEATURE, WORK_LINK_FEATURE, researchSchemeUrl, sanitizeLiveStatus, sanitizeLiveWork, workTaskIds, workTasksCount,
    type LiveDirection, type LiveQueueItem, type LiveRunWire, type LiveWorker,
} from '../research-link.js';
import {
    queueWorkCounted, queueWorkFirst, queueWorkMore, queueWorkMoreCount, queueWorkOffer, queueWorkParams, queueWorkRest, queueWorkSessionLine,
    lineWorkQueue, workConfirmText, workDialogAddsUp, workDialogAgents, generalWorkQueue, queueWorkSkipsText, queueWorkLimitText,
    type QueueWorkContext, type QueueWorkState,
} from '../ui/queue-work-dialog.js';
import { setLanguage, strings } from '../strings.js';

const TREE = '0b9e1c2a-4f3d-4c5e-8a7b-1d2e3f4a5b6c';
const OK: QueueWorkContext = { live: true, linkAvailable: true, noAgent: false, phone: false };
const task = (id: string, extra: Partial<LiveQueueItem> = {}): LiveQueueItem => ({ id, text: `Task ${id}`, state: 'next', ...extra });

describe('the work link', () => {
    it('is built for automatic work or a count of 1–100 only', () => {
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'loop' })).toBe(`strom-research://work?tree=${TREE}&do=loop`);
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'tasks', n: 7 })).toBe(`strom-research://work?tree=${TREE}&do=tasks&n=7`);
        // As the overview's window hands it over: text.
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'tasks', n: '100' })).toBe(`strom-research://work?tree=${TREE}&do=tasks&n=100`);
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'tasks', n: 0 })).toBeNull();
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'tasks', n: 101 })).toBeNull();
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'tasks' })).toBeNull();
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'loop', n: 5 })).toBeNull();
        expect(researchSchemeUrl('work', { tree: TREE })).toBeNull();
    });

    it('the most agents at once raised in the terminal: a whole number from 1 to 99, nothing else', () => {
        expect(researchSchemeUrl('runs', { tree: TREE, max: 6 })).toBe(`strom-research://runs?tree=${TREE}&max=6`);
        for (const max of [undefined, 0, -1, 2.5, 100, NaN]) expect(researchSchemeUrl('runs', { tree: TREE, max }), String(max)).toBeNull();
    });

    it('names exactly the tasks of "Process now": 1–100 task ids, never with a count (spec 065 K7.2)', () => {
        const link = (workTasks: readonly string[], extra: { n?: number } = {}) => researchSchemeUrl('work', { tree: TREE, workDo: 'tasks', workTasks, ...extra });
        expect(link(['T0412', 'T0413', 'T0414'])).toBe(`strom-research://work?tree=${TREE}&do=tasks&task=T0412,T0413,T0414`);
        // Each task once, in its first place.
        expect(link(['T0413', 'T0412', 'T0413'])).toBe(`strom-research://work?tree=${TREE}&do=tasks&task=T0413,T0412`);
        const hundred = Array.from({ length: 100 }, (_, i) => `T${1000 + i}`);
        expect(link(hundred)).toBe(`strom-research://work?tree=${TREE}&do=tasks&task=${hundred.join(',')}`);
        expect(link([...hundred, 'T2000'])).toBeNull();
        expect(link([])).toBeNull();
        for (const bad of ['P0412', 'T', 'T12345678', '', ' T0412', 'T0412;', 'Т0412', 'T04,12', 'task']) expect(link(['T0001', bad])).toBeNull();
        expect(link(['T0412'], { n: 3 })).toBeNull();
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'loop', workTasks: ['T0412'] })).toBeNull();
        expect(workTaskIds('T0412')).toBeNull();
        expect(workTaskIds([1, 2])).toBeNull();
    });

    it('reads a count as a whole number 1–100', () => {
        expect([workTasksCount(1), workTasksCount('5'), workTasksCount(' 42 '), workTasksCount('007'), workTasksCount(100)]).toEqual([1, 5, 42, 7, 100]);
        for (const bad of [0, 101, 2.5, '', '1e2', '-3', 'abc', '1000', null, undefined, NaN]) expect(workTasksCount(bad)).toBeNull();
    });

    it('the dialog\'s choice makes the link\'s parameters (a wrong count none)', () => {
        expect(queueWorkParams('loop', '999')).toEqual({ workDo: 'loop' });
        expect(queueWorkParams('tasks', '12')).toEqual({ workDo: 'tasks', n: '12' });
        expect(queueWorkParams('tasks', '0')).toBeNull();
        expect(queueWorkParams('tasks', '')).toBeNull();
        expect(queueWorkParams('tasks', undefined)).toBeNull();
    });
});

describe('the status of work', () => {
    it('reads /status.work only with work.link', () => {
        const raw = { tree: TREE, features: [WORK_LINK_FEATURE, RUN_TASKS_FEATURE], work: { gate: 'Plan 80 %', minutes: 60 } };
        expect(sanitizeLiveStatus(raw)!.work).toEqual({ gate: 'Plan 80 %', minutes: 60 });
        expect(sanitizeLiveStatus({ ...raw, work: { gate: null, minutes: 90 } })!.work).toEqual({ gate: null, minutes: 90 });
        expect(sanitizeLiveStatus({ ...raw, features: [] })!.work).toBeUndefined();
        expect(sanitizeLiveStatus({ ...raw, work: 'yes' })!.work).toBeUndefined();
    });

    it('a gate is a name or null; minutes a count', () => {
        expect(sanitizeLiveWork({ gate: null })).toEqual({ gate: null, minutes: 0 });
        expect(sanitizeLiveWork({ minutes: 30 })).toBeNull();
        expect(sanitizeLiveWork({ gate: 7, minutes: 30 })).toBeNull();
        expect(sanitizeLiveWork({ gate: 'x'.repeat(300), minutes: 30 })!.gate!.length).toBeLessThanOrEqual(120);
    });

    it('a gate switched off (work.gateOff) only from a research that announces it, only with no gate', () => {
        const raw = { tree: TREE, features: [WORK_LINK_FEATURE, WORK_GATE_OFF_FEATURE], work: { gate: null, gateOff: true, minutes: 60 } };
        expect(sanitizeLiveStatus(raw)!.work).toEqual({ gate: null, gateOff: true, minutes: 60 });
        expect(sanitizeLiveStatus({ ...raw, features: [WORK_LINK_FEATURE] })!.work).toEqual({ gate: null, minutes: 60 });
        expect(sanitizeLiveStatus({ ...raw, work: { gate: 'Plan 80 %', gateOff: true, minutes: 60 } })!.work).toEqual({ gate: 'Plan 80 %', minutes: 60 });
        expect(sanitizeLiveStatus({ ...raw, work: { gate: null, gateOff: 'yes', minutes: 60 } })!.work).toEqual({ gate: null, minutes: 60 });
    });
});

describe('when Work on the queue is offered', () => {
    const state = (extra: Partial<QueueWorkState> = {}): QueueWorkState => ({ features: [WORK_LINK_FEATURE, RUN_TASKS_FEATURE], queue: [task('T1')], ...extra });

    it('with work.link, a live bridge, an agent, the link opened here, not on a phone', () => {
        expect(queueWorkOffer(state(), OK)).toBe('offer');
        expect(queueWorkOffer(state({ features: [RUN_TASKS_FEATURE] }), OK)).toBe('none');
        expect(queueWorkOffer(state({ features: null }), OK)).toBe('none');
        expect(queueWorkOffer(state(), { ...OK, live: false })).toBe('none');
        expect(queueWorkOffer(state(), { ...OK, noAgent: true })).toBe('none');
        expect(queueWorkOffer(state(), { ...OK, linkAvailable: false })).toBe('none');
        expect(queueWorkOffer(state(), { ...OK, phone: true })).toBe('none');
        expect(queueWorkOffer(null, OK)).toBe('none');
    });

    it('while a session or a run works: At work in its place', () => {
        const features = [WORK_LINK_FEATURE, RUN_TASKS_FEATURE, STATUS_BUSY_FEATURE];
        expect(queueWorkOffer(state({ features, busy: { sessions: 1, runs: 0 } }), OK)).toBe('busy');
        expect(queueWorkOffer(state({ features, busy: { sessions: 0, runs: 1 } }), OK)).toBe('busy');
        expect(queueWorkOffer(state({ features, busy: { sessions: 0, runs: 0 } }), OK)).toBe('offer');
        // Nothing offered stays nothing (a phone, an archive) even at work.
        expect(queueWorkOffer(state({ features, busy: { sessions: 1, runs: 0 } }), { ...OK, phone: true })).toBe('none');
    });

    it('Only [n] tasks with run.tasks', () => {
        expect(queueWorkCounted(state())).toBe(true);
        expect(queueWorkCounted(state({ features: [WORK_LINK_FEATURE] }))).toBe(false);
    });
});

describe('what the dialog shows', () => {
    beforeEach(() => setLanguage('en'));

    it('first up: a task set next, else the first of the whole queue, else the first up next', () => {
        expect(queueWorkFirst([task('T1', { state: 'parked' }), task('T2'), task('T3', { own: 'next' })])!.id).toBe('T3');
        expect(queueWorkFirst([task('T5', { pos: 2 }), task('T4', { pos: 1 })])!.id).toBe('T4');
        expect(queueWorkFirst([task('T1', { state: 'parked' }), task('T7')])!.id).toBe('T7');
        expect(queueWorkFirst([task('T1', { state: 'parked' })])).toBeNull();
    });

    it('the session\'s line from what the bridge says', () => {
        expect(queueWorkSessionLine(undefined)).toBe('');
        expect(queueWorkSessionLine({ gate: null, minutes: 0 })).toBe('');
        expect(queueWorkSessionLine({ gate: null, minutes: 45 })).toBe('Session up to 45 min');
        expect(queueWorkSessionLine({ gate: 'Plan 80 %', minutes: 180 })).toBe('Session up to 3 h · subscription gate: Plan 80 %');
        expect(queueWorkSessionLine({ gate: 'Plan', minutes: 90 })).toBe('Session up to 1 h 30 min · subscription gate: Plan');
        expect(queueWorkSessionLine({ gate: null, gateOff: true, minutes: 60 })).toBe(`Session up to 1 h · ${strings.live.queueWorkGateOff}`);
        expect(queueWorkSessionLine({ gate: null, gateOff: true, minutes: 0 })).toBe(strings.live.queueWorkGateOff);
    });

    it('a count\'s words agree with it in every language', () => {
        const words = (): string[] => [1, 2, 5].map(n => strings.live.queueWorkOnlyWord(n));
        expect(words()).toEqual(['task', 'tasks', 'tasks']);
        expect(strings.live.queueWorkOnlyHint(1)).toMatch(/^Stops after 1 completed task;/);
        setLanguage('cs');
        expect(words()).toEqual(['úkol', 'úkoly', 'úkolů']);
        expect(strings.live.queueWorkOnlyHint(1)).toMatch(/^Skončí po 1 vyřízeném úkolu;/);
        setLanguage('de');
        expect(words()).toEqual(['Aufgabe', 'Aufgaben', 'Aufgaben']);
        setLanguage('pl');
        expect(words()).toEqual(['zadanie', 'zadania', 'zadań']);
        setLanguage('en');
    });
});

describe('More under First up', () => {
    beforeEach(() => setLanguage('en'));
    const counts = (next: number) => ({ research: {}, branch: {}, next, parked: 0, rev: '0123456789abcdef' });
    const ids = (q: readonly LiveQueueItem[]) => q.map(x => x.id);

    it('the tasks after the first: not parked, not "never", the one set next first, then by place', () => {
        const queue = [
            task('T1', { pos: 1 }), task('T2', { state: 'parked' }), task('T3', { pos: 4 }), task('T4', { pos: 3, offLine: 'never' }),
            task('T5', { pos: 2 }), task('T6', { own: 'next' }), task('T7'),
        ];
        const first = queueWorkFirst(queue);
        expect(first!.id).toBe('T6');
        // T6 is the first: T1 comes after it; a task without a place after those with one.
        expect(ids(queueWorkMore(queue, first))).toEqual(['T1', 'T5', 'T3', 'T7']);
        // A second task set next stays before the placed ones.
        const two = [task('T1', { pos: 1 }), task('T2', { own: 'next', pos: 3 }), task('T3', { own: 'next', pos: 2 })];
        expect(ids(queueWorkMore(two, queueWorkFirst(two)))).toEqual(['T3', 'T1']);
    });

    it('without places: the status\'s order, stable', () => {
        const queue = [task('T9'), task('T2'), task('T5', { state: 'parked' }), task('T4')];
        expect(ids(queueWorkMore(queue, queueWorkFirst(queue)))).toEqual(['T2', 'T4']);
        const alone = [task('T1')];
        expect(queueWorkMore(alone, queueWorkFirst(alone))).toEqual([]);
        expect(queueWorkMore([], null)).toEqual([]);
    });

    it('the count: none without more, the counts\' next less the first, "n+" for a full status without counts', () => {
        const state = (queue: LiveQueueItem[], extra: Partial<QueueWorkState> = {}): QueueWorkState => ({ queue, ...extra });
        const one = [task('T1')];
        expect(queueWorkMoreCount(state(one), queueWorkMore(one, one[0]))).toBeNull();
        const three = [task('T1'), task('T2'), task('T3')];
        const more3 = queueWorkMore(three, three[0]);
        expect(queueWorkMoreCount(state(three), more3)).toBe('2');
        expect(queueWorkMoreCount(state(three, { queueCounts: counts(57) }), more3)).toBe('56');
        // Counts behind what is listed (a status between two counts): never fewer than the rows.
        expect(queueWorkMoreCount(state(three, { queueCounts: counts(1) }), more3)).toBe('2');
        const full = Array.from({ length: 20 }, (_, i) => task(`T${i + 1}`));
        expect(queueWorkMoreCount(state(full), queueWorkMore(full, full[0]))).toBe('19+');
        expect(queueWorkMoreCount(state(full, { queueCounts: counts(20) }), queueWorkMore(full, full[0]))).toBe('19');
    });

    it('the rest past the rows: unknown without counts, never below 0', () => {
        const three = [task('T1'), task('T2'), task('T3')];
        const more = queueWorkMore(three, three[0]);
        expect(queueWorkRest({ queue: three }, more)).toBeNull();
        expect(queueWorkRest({ queue: three, queueCounts: counts(57) }, more)).toBe(54);
        expect(queueWorkRest({ queue: three, queueCounts: counts(3) }, more)).toBe(0);
        expect(queueWorkRest({ queue: three, queueCounts: counts(1) }, more)).toBe(0);
    });

    it('its words in every language', () => {
        const L = () => strings.live;
        expect([L().queueWorkMore('12'), L().queueWorkLess, L().queueWorkRest(1), L().queueWorkRest(37)])
            .toEqual(['More (12)', 'Hide more', 'and 1 more task in the queue', 'and 37 more tasks in the queue']);
        setLanguage('cs');
        expect([L().queueWorkMore('19+'), L().queueWorkLess, L().queueWorkRest(1), L().queueWorkRest(3), L().queueWorkRest(37)])
            .toEqual(['Další (19+)', 'Skrýt další', 'a ještě 1 úkol ve frontě', 'a ještě 3 úkoly ve frontě', 'a ještě 37 úkolů ve frontě']);
        setLanguage('de');
        expect([L().queueWorkMore('12'), L().queueWorkRest(1), L().queueWorkRest(37)])
            .toEqual(['Weitere (12)', 'und 1 weitere Aufgabe in der Warteschlange', 'und 37 weitere Aufgaben in der Warteschlange']);
        setLanguage('pl');
        expect([L().queueWorkMore('12'), L().queueWorkRest(1), L().queueWorkRest(3), L().queueWorkRest(37)])
            .toEqual(['Kolejne (12)', 'i jeszcze 1 zadanie w kolejce', 'i jeszcze 3 zadania w kolejce', 'i jeszcze 37 zadań w kolejce']);
        setLanguage('en');
    });
});

describe('a direction\'s own run (spec 126 U10 §2)', () => {
    const LINES = ['run.lines', 'run.agents', 'work.link', 'run.tasks', 'queue.page'];
    const dir = (id: string, name: string): LiveDirection => ({ id, name, state: 'active', tasks: 0 } as LiveDirection);
    const wire = (id: string, research: string | null): LiveRunWire => ({ id, research, agent: 'claude', agentName: 'Claude', since: '2026-11-21T09:42:00Z', state: 'working' });
    const AGENTS = [{ id: 'claude', name: 'Claude', default: true as const }, { id: 'codex', name: 'Codex' }];
    const base = (extra: Partial<QueueWorkState> = {}): QueueWorkState => ({
        features: LINES, queue: [], working: [], runs: [], agents: AGENTS,
        researches: [dir('G0001', 'Kubíčkovi z Dolní Lhoty'), dir('G0002', 'Malí z Horní Vsi'), dir('G0003', 'Šustrovi')], ...extra,
    });

    beforeEach(() => setLanguage('en'));

    it('takes the direction\'s queue: its tasks and those helping it, first and more as for the whole queue', () => {
        const queue = [
            task('T0301', { research: 'G0001', pos: 1 }),
            task('T0305', { research: 'G0002', pos: 2 }),
            task('T0306', { pos: 3, why: { kind: 'helps', research: 'G0002' } as LiveQueueItem['why'] }),
            task('T0307', { research: 'G0003', pos: 4 }),
            task('T0308', { research: 'G0002', pos: 5 }),
            task('T0309', { kind: 'history', research: 'G0002', pos: 6 }),
        ];
        const q = lineWorkQueue(base({ queue }), 'G0002');
        expect(q.map(x => x.id)).toEqual(['T0305', 'T0306', 'T0308']);
        const first = queueWorkFirst(q);
        expect(first?.id).toBe('T0305');
        expect(queueWorkMore(q, first).map(x => x.id)).toEqual(['T0306', 'T0308']);
        // The direction's count up next, not the whole queue's.
        const st = base({ queue: q, queueCounts: { research: { G0002: 7 }, branch: {}, next: 40, parked: 0, rev: '0' } });
        expect(queueWorkMoreCount(st, queueWorkMore(q, first), 7)).toBe('6');
        expect(queueWorkRest(st, queueWorkMore(q, first), 7)).toBe(4);
        expect(strings.live.lineRunRest(4)).toBe("and 4 more of the direction's tasks in the queue");
    });

    it('the link\'s parameters carry the direction and its agent (the agent only with a direction)', () => {
        expect(queueWorkParams('tasks', 5, { research: 'G0002', agent: 'codex' })).toEqual({ workDo: 'tasks', n: '5', research: 'G0002', agent: 'codex' });
        expect(queueWorkParams('loop', '', { research: 'G0002' })).toEqual({ workDo: 'loop', research: 'G0002' });
        expect(queueWorkParams('loop', '', { agent: 'codex' })).toEqual({ workDo: 'loop' });
        expect(queueWorkParams('tasks', 0, { research: 'G0002' })).toBeNull();
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'tasks', n: '5', research: 'G0002', agent: 'codex' }))
            .toBe(`strom-research://work?tree=${TREE}&do=tasks&n=5&research=G0002&agent=codex`);
    });

    it('says usage adds up only while a run works (an older research: never)', () => {
        expect(workDialogAddsUp(base())).toBe(0);
        expect(workDialogAddsUp(base({ runs: [wire('run-1a07', 'G0001')] }))).toBe(1);
        expect(workDialogAddsUp(base({ runs: [wire('run-1a07', 'G0001'), wire('run-8f2c', null)] }))).toBe(2);
        expect(workDialogAddsUp(base({ features: ['work.link'], runs: [wire('run-1a07', 'G0001')] }))).toBe(0);
        expect(strings.live.runsAddUp(2)).toBe('2 agents are already working. Subscription usage adds up.');
    });

    it('offers the agent only with two or more agents and run.agents', () => {
        expect(workDialogAgents(base())?.map(a => a.id)).toEqual(['claude', 'codex']);
        expect(workDialogAgents(base({ agents: [AGENTS[0]] }))).toBeNull();
        expect(workDialogAgents(base({ features: ['run.lines', 'work.link'] }))).toBeNull();
        expect(workDialogAgents(base({ agents: undefined }))).toBeNull();
    });

    it('the footer\'s sentence: the terminal confirms unless the research says it starts at once', () => {
        expect(workConfirmText(undefined)).toBe(strings.live.queueWorkConfirm);
        expect(workConfirmText({ gate: null, minutes: 0, confirm: 'ask' })).toBe(strings.live.queueWorkConfirm);
        expect(workConfirmText({ gate: null, minutes: 0, confirm: 'no' })).toBe(strings.live.lineRunConfirm);
        // The gate switched off: nothing is asked, it starts at once.
        expect(workConfirmText({ gate: null, gateOff: true, minutes: 0, confirm: 'ask' })).toBe(strings.live.lineRunConfirm);
    });

    it('a device (spec 157): no Ctrl-C or Finish and stop, the device\'s own Stop run and End now in Now', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(lang);
            const L = strings.live;
            for (const work of [undefined, { gate: null, minutes: 0, confirm: 'no' as const }]) {
                const text = workConfirmText(work, true);
                expect(text).toContain(L.stopRun);
                expect(text).toContain(L.runEndNow);
                expect(text).not.toMatch(/Ctrl|Strg|Dokončit a skončit|Finish and stop|Abschließen und beenden|Dokończ i zakończ/);
            }
            expect(workConfirmText(undefined, false)).toBe(L.queueWorkConfirm);
        }
        setLanguage('en');
    });
});

describe('the most runs at once and the whole queue beside the directions\' runs (spec 126 U10 §5, §6)', () => {
    const LINES = ['run.lines', 'run.limit', 'work.link', 'run.tasks', 'queue.page'];
    const dir = (id: string, name: string, order: number): LiveDirection => ({ id, name, state: 'active', tasks: 0, order } as LiveDirection);
    const wire = (id: string, research: string | null, session?: string): LiveRunWire =>
        ({ id, research, agent: 'claude', agentName: 'Claude', since: '2026-11-21T09:42:00Z', state: 'working', ...(session ? { session } : {}) });
    const row = (extra: Partial<LiveWorker> = {}): LiveWorker => ({ who: 'Claude', since: '2026-11-21T09:42:00Z', task: 'T0231 Baptism', ...extra });
    const base = (extra: Partial<QueueWorkState> = {}): QueueWorkState => ({
        features: LINES, queue: [task('T0101')], working: [], runs: [],
        researches: [dir('G0001', 'Kubíčkovi z Dolní Lhoty', 0), dir('G0002', 'Malí z Horní Vsi', 1), dir('G0003', 'Šustrovi', 2)], ...extra,
    });

    beforeEach(() => setLanguage('en'));

    it('only the directions\' runs at work: offered; the general run or a session of no run: busy', () => {
        expect(queueWorkOffer(base({ runs: [wire('run-1a07', 'G0001')], working: [row({ run: 'run-1a07' })] }), OK)).toBe('offer');
        expect(queueWorkOffer(base({ runs: [wire('run-8f2c', null)] }), OK)).toBe('busy');
        // A conversation: a row of working[] none of the runs holds.
        expect(queueWorkOffer(base({ runs: [wire('run-1a07', 'G0001', 's1')], working: [row({ session: 's1' }), row({ session: 's9' })] }), OK)).toBe('busy');
        expect(queueWorkOffer(base({ runs: [wire('run-1a07', 'G0001', 's1')], working: [row({ session: 's1' })] }), OK)).toBe('offer');
    });

    it('at the most runs at once: held (limit), the starts on their way counted, the runs ended not', () => {
        const three = [wire('run-1a07', 'G0001'), wire('run-2b11', 'G0002'), wire('run-3c22', 'G0003')];
        expect(queueWorkOffer(base({ runs: three, limits: { maxRuns: 3, running: 3 } }), OK)).toBe('limit');
        expect(queueWorkOffer(base({ runs: three.slice(0, 2), limits: { maxRuns: 3, running: 2 } }), OK)).toBe('offer');
        expect(queueWorkOffer(base({ runs: three.slice(0, 2), limits: { maxRuns: 3, running: 2 } }), { ...OK, starting: 1 })).toBe('limit');
        // 3 when the research says no limit.
        expect(queueWorkOffer(base({ runs: three }), OK)).toBe('limit');
        expect(queueWorkOffer(base({ runs: three, limits: { maxRuns: 4, running: 3 } }), OK)).toBe('offer');
        expect(queueWorkLimitText(base({ runs: three }))).toBe(strings.live.runsLimitReached(3));
        // Nothing offered stays nothing even at the limit.
        expect(queueWorkOffer(base({ runs: three }), { ...OK, phone: true })).toBe('none');
    });

    it('an older research (no run.lines, no runs): as before', () => {
        const features = [WORK_LINK_FEATURE, RUN_TASKS_FEATURE, STATUS_BUSY_FEATURE];
        expect(queueWorkOffer({ features, queue: [task('T1')], busy: { sessions: 1, runs: 0 } }, OK)).toBe('busy');
        expect(queueWorkOffer({ features, queue: [task('T1')], busy: { sessions: 0, runs: 0 } }, OK)).toBe('offer');
        expect(queueWorkOffer({ features: [...LINES], queue: [task('T1')] }, OK)).toBe('offer');
        expect(generalWorkQueue({ features, queue: [task('T1', { research: 'G0001' })] }).skips).toEqual([]);
    });

    it('First up skips the tasks of a direction with its own run (and those helping it); its count without them', () => {
        const queue = [
            task('T0390', { research: 'G0001', pos: 1 }),
            task('T0391', { pos: 2, why: { kind: 'helps', research: 'G0001' } as LiveQueueItem['why'] }),
            task('T0392', { research: 'G0002', pos: 3 }),
            task('T0393', { pos: 4 }),
        ];
        const st = base({ queue, runs: [wire('run-1a07', 'G0001')], queueCounts: { research: { G0001: 5, G0002: 3 }, branch: {}, next: 12, parked: 0, rev: '0', general: 6 } });
        const g = generalWorkQueue(st);
        expect(g.queue.map(q => q.id)).toEqual(['T0392', 'T0393']);
        expect(queueWorkFirst(g.queue)?.id).toBe('T0392');
        expect(g.total).toBe(6);
        expect(g.skips.map(d => d.id)).toEqual(['G0001']);
        // Without a run of a direction: the whole queue.
        expect(generalWorkQueue(base({ queue })).queue.map(q => q.id)).toEqual(['T0390', 'T0391', 'T0392', 'T0393']);
    });

    it('says which directions it skips, one or more, in the directions\' order', () => {
        const st = base({ runs: [wire('run-3c22', 'G0003'), wire('run-1a07', 'G0001')] });
        const skips = generalWorkQueue(st).skips;
        expect(skips.map(d => d.id)).toEqual(['G0001', 'G0003']);
        expect(queueWorkSkipsText([])).toBeNull();
        expect(queueWorkSkipsText(skips.slice(0, 1))).toBe('Skips the direction Kubíčkovi z Dolní Lhoty (its own agent works on it).');
        expect(queueWorkSkipsText(skips)).toBe('Skips the directions Kubíčkovi z Dolní Lhoty, Šustrovi (their own agents work on them).');
        setLanguage('cs');
        expect(queueWorkSkipsText(skips.slice(0, 1))).toBe('Přeskočí linii Kubíčkovi z Dolní Lhoty (pracuje na ní vlastní agent).');
        setLanguage('pl');
        expect(queueWorkSkipsText(skips)).toMatch(/^Pominie linie /);
        setLanguage('en');
    });
});
