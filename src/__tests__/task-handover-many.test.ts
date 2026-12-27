import { describe, expect, it } from 'vitest';
import samples from './fixtures/task-handover.json';
import real from './fixtures/task-handover-many.json';
import { handoverFake, answerHandover, wayResult, type HandoverFake, type HandoverWay } from './helpers/handover-fake.js';
import {
    sanitizeHandoverJob, sanitizeHandoverPlan, sanitizeHandoverPreview, sanitizeHandoverResultState, sanitizeHandoverReturnPreview, sanitizeHandoverUndone, sanitizeHandoverUndoPreview,
} from '../task-handover.js';
import { acceptedLead, acceptLead, noChoices, planClosed, planTasksNow, undoneTogether } from '../task-handover-accept.js';
import { handoverLetterMany, handoverRefusedText, returnLines } from '../task-handover-view.js';
import { getStringsForLang } from '../strings.js';

/**
 * What the research's bridge really answers for several tasks (spec 201 U7b; invented people), read by the app, and
 * the fake bridge held to the same shapes: a test against it must not pass on what the research never says.
 */

type Rec = Record<string, unknown>;

describe('the research\'s own answers about several tasks', () => {
    it('the work done: how each task left stands in the letter before any status', () => {
        const job = sanitizeHandoverJob(real['job-done'])!;
        expect(job.whatOuts).toEqual([{ id: 'T0001', whatOut: 'Křest Vojtěcha Lhotáka' }, { id: 'T0004', whatOut: 'Přečíst křest' }, { id: 'T0008', whatOut: 'Křest svědka' }]);
        const letter = handoverLetterMany({ kind: 'person', to: 'Karel', tasks: job.tasks, research: 'Vzorní', outs: job.whatOuts }, 'cs');
        expect(letter).toContain('Křest Vojtěcha Lhotáka; Přečíst křest; Křest svědka');
    });

    it('none of the picked can go: a sentence of its own', () => {
        const p = sanitizeHandoverPreview(real['preview-none'])!;
        expect(p.refusal!.code).toBe('task.hand-none');
        expect(handoverRefusedText(p.refusal!, 'cs')).toBe(getStringsForLang('cs').live.handover.giveManyNone);
    });

    it('a lone dash is the agent saying nothing is left, never words of it', () => {
        const p = sanitizeHandoverReturnPreview(real['return-preview'])!;
        expect(p.tasks.map(t => [t.id, t.left?.text])).toEqual([['T0001', undefined], ['T0004', 'listy 5–9']]);
    });

    it('the summary of each task, as it is in the file', () => {
        const p = sanitizeHandoverReturnPreview(real['return-preview'])!;
        expect(p.summary).toBeUndefined();
        expect(p.tasks.map(t => [t.id, t.summary?.text])).toEqual([['T0001', 'Křest nalezen'], ['T0004', 'Zatím nic']]);
    });

    it('the second result returns only what was not told before', () => {
        const p = sanitizeHandoverPlan(real['plan-second'])!;
        expect(planTasksNow(p).map(t => t.id)).toEqual(['T0004', 'T0008']);
        expect(planClosed(p)).toEqual([]);
        expect(acceptLead(p, noChoices(), 'cs')).toContain(getStringsForLang('cs').live.handover.acceptDoneMany(2, 0));
    });

    it('accepted: a task accepted with a result before is no news', () => {
        const p = sanitizeHandoverPlan(real['plan-second'])!;
        const a = { result: p.result.id, written: { new: 2 }, left: 0, head: '', undo: true, tasks: ['T0001', 'T0004', 'T0008'].map(id => ({ id, state: 'done' as const })) } as unknown as Parameters<typeof acceptedLead>[0];
        const L = getStringsForLang('cs').live.handover;
        expect(acceptedLead(a, 'cs', 0, p)).toContain(`${L.acceptedTaskDone('T0004')} ${L.acceptedTaskDone('T0008')}`);
        expect(acceptedLead(a, 'cs', 0, p)).not.toContain('T0001');
    });

    it('one task of three returned: it stands as it was returned, not as the whole file', () => {
        const p = sanitizeHandoverPlan(real['plan'])!;
        const one = { ...p, result: { ...p.result, done: false }, tasks: p.tasks.filter(t => t.id === 'T0001') };
        expect(one.tasks[0]!.done).toBe(true);
        expect(acceptLead(one, noChoices(), 'cs')).toContain(getStringsForLang('cs').live.handover.acceptDone);
        expect(acceptLead({ ...one, tasks: [{ ...one.tasks[0]!, done: false }] }, noChoices(), 'cs')).toContain(getStringsForLang('cs').live.handover.acceptUnfinished);
    });

    it('a later result: no example where the research names one of the whole file', () => {
        const first = sanitizeHandoverReturnPreview(real['return-preview'])!;
        expect(returnLines(first, 'cs')[0]!.example).toBe('Matrika Lhota 1850');
        const p = { ...first, prev: { n: 1, at: '2026-12-27T20:28:26Z' }, sincePrev: { sources: 1 } };
        expect(returnLines(p, 'cs')[0]).toEqual({ text: getStringsForLang('cs').live.handover.retSources(1), example: '' });
    });

    it('a later result of a research that names examples of what is new only: each is shown', () => {
        const p = sanitizeHandoverReturnPreview(real['return-preview-since'])!;
        expect(p.counts.sources).toBe(2);
        expect(returnLines(p, 'cs', true).map(l => l.example)).toEqual(['Matrika Lhota 1851', 'Vojtěch Lhoták (1850–1910): bydliště 1849']);
    });

    it('an undo: how many go back is said by the tasks, not by the numbers; only some are handed over again', () => {
        const p = sanitizeHandoverUndoPreview(real['undo-preview'])!;
        expect(p.counts.tasks).toBe(0);
        expect(undoneTogether(p, [])).toEqual(['T0001', 'T0004', 'T0008']);
        expect(p.result.handed).toBe(true);
        expect(sanitizeHandoverUndone(real.undo)!.tasks.filter(t => t.state === 'handed').map(t => t.id)).toEqual(['T0008']);
        expect(sanitizeHandoverResultState(real['result-accepted'])!.tasks).toHaveLength(3);
    });
});

describe('the fake bridge says what the research says', () => {
    const TASKS: HandoverWay['tasks'] = [
        { id: 'T0042', what: 'Křest', done: true }, { id: 'T0045', what: 'Svatba', done: false, left: 'listy 5–9' }, { id: 'T0046', what: 'Svědek', done: true },
    ];
    const fake = (over: Partial<HandoverWay> = {}): HandoverFake => handoverFake(samples, { way: { tasks: TASKS, results: [], accepted: [], ...over } });
    const get = (f: HandoverFake, path: string, query = ''): Rec =>
        structuredClone(answerHandover(f, { method: 'GET', path, query: new URLSearchParams(query), sealed: false })!.body) as Rec;
    const post = (f: HandoverFake, action: string, body: Rec): Rec =>
        structuredClone(answerHandover(f, { method: 'POST', path: `device/handover/${action}`, body: { ask: `ask-${action}`, ...body }, sealed: true })!.body) as Rec;
    /** The names of the fields that are there, of the answer and of each of its tasks. */
    const said = (o: Rec): string[] => Object.keys(o).filter(k => o[k] !== undefined);
    const ofTasks = (o: Rec): string[] => [...new Set((o.tasks as (Rec | string)[]).flatMap(t => (typeof t === 'string' ? ['id'] : said(t))))].sort();
    const second = { results: [{ n: 1, tasks: [{ id: 'T0042', done: true }, { id: 'T0045', done: false }] }, { n: 2, tasks: [{ id: 'T0046', done: true }] }] };

    it.each([
        ['return-preview', () => get(fake(), 'handover/return/preview', 'tasks=T0042,T0045')],
        ['plan-second', () => { const f = fake({ ...second, accepted: [1] }); f.files.x = {}; return get(f, 'handover/files/x/plan'); }],
        ['undo-preview', () => get(fake({ ...second, accepted: [1, 2] }), 'tasks/T0046/undo')],
        ['undo', () => post(fake({ ...second, accepted: [1, 2] }), 'undo', { result: wayResult(2) })],
        ['preview-none', () => { const s = structuredClone(samples) as Rec; (s.previewMany as Rec).tasks = [{ id: 'T0042', what: 'Křest', can: false, code: 'task.hand-nothing', params: {} }]; return get(handoverFake(s), 'handover/preview', 'tasks=T0042&to=person'); }],
    ] as const)('%s: the same fields of the tasks', (name, answer) => {
        const a = answer();
        const r = real[name] as unknown as Rec;
        expect(ofTasks(a)).toEqual(ofTasks(r));
        for (const k of ['counts', 'undone']) if (r[k] && name.startsWith('undo')) expect((a[k] as Rec).tasks).toBe((r[k] as Rec).tasks);
        for (const k of ['code', 'tasks', 'waits', 'summary']) expect([k, k in a && a[k] !== undefined]).toEqual([k, k in r]);
    });

    it('a second result: what was accepted before is told, an unfinished one stays open, and the undo leaves both', () => {
        const f = fake({ ...second, accepted: [1] });
        f.files.x = {};
        const plan = get(f, 'handover/files/x/plan');
        expect((plan.tasks as Rec[]).map(t => [t.id, t.state, t.told])).toEqual([['T0042', 'done', true], ['T0045', 'open', true], ['T0046', 'handed', undefined]]);
        const done = post(f, 'accept', { base: plan.base, take: [] });
        expect((done.tasks as Rec[]).map(t => t.state)).toEqual(['done', 'open', 'done']);
        expect((post(f, 'undo', { result: wayResult(2) }).tasks as Rec[]).map(t => t.state)).toEqual(['done', 'open', 'handed']);
        expect((get(f, `handover/results/${wayResult(2)}`).tasks as Rec[]).map(t => t.state)).toEqual(['done', 'open', 'handed']);
    });

    it('the work done names each task as it left', () => {
        const f = fake();
        (f.samples.previewMany as Rec).tasks = TASKS.map(t => ({ id: t.id, what: t.what, can: true }));
        const job = post(f, 'hand', { tasks: TASKS.map(t => t.id) }).job as string;
        let end: Rec = {};
        for (let i = 0; i < 8 && end.state !== 'done'; i++) end = get(f, `handover/jobs/${job}`);
        expect((end.whatOuts as Rec[]).map(said)).toEqual((real['job-done'].whatOuts as Rec[]).map(said));
    });
});
