/**
 * What the import and merge guide asks and where its primary button goes
 * (spec 204 §2, §3): every step has a task and says how much is left, also
 * when nothing is; the primary button always leads on, to what waits first.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { primaryAction, taskLine, type PrimaryContext, type TaskContext } from '../merge/wizard-task.js';
import type { MergePlan, PlanItem, WizardChoices } from '../merge/plan.js';
import type { MergeWizardState } from '../merge/types.js';
import type { WizardStep } from '../merge/wizard-steps.js';
import type { PersonId, TreeId } from '../types.js';
import { getStringsForLang, setLanguage, strings } from '../strings.js';

const LANGS = ['cs', 'en', 'de', 'pl'] as const;

function ws(step: WizardStep, c: Partial<WizardChoices> = {}, compared = step > 1): MergeWizardState {
    return {
        step, reached: step, compared,
        choices: {
            mode: 'add', scope: 'a', targetTreeId: 't1' as TreeId, targetName: 'Bělokamenští', swapped: false,
            source: { kind: 'tree', label: 'Lhotečtí', persons: 64 }, planId: 'p', createdAt: '2026-05-04T10:00:00.000Z', ...c,
        } as WizardChoices,
    };
}

function plan(o: { pairs?: number; groups?: number } = {}): MergePlan {
    const items: PlanItem[] = [];
    for (let i = 0; i < (o.pairs ?? 0); i++) items.push({ kind: 'person-pending', id: `p${i}` as PersonId, candidate: 't' as PersonId, score: 60 });
    const groups = Array.from({ length: o.groups ?? 0 }, (_, i) => ({ key: `g${i}`, persons: [], decision: null }));
    return { items, groups, conflicts: { differences: 0, unions: 0 } } as unknown as MergePlan;
}

const tctx = (o: Partial<TaskContext> = {}): TaskContext => ({ comparing: false, writing: false, path: [1, 2, 5], pairs: { of: 21, auto: 18, decided: 0 }, ...o });
const pctx = (o: Partial<PrimaryContext> = {}): PrimaryContext => ({
    comparing: false, writing: false, written: false, path: [1, 2, 5], asking: false, copy: false, encrypted: false, live: false, failed: false,
    counts: { added: 43, joined: 21, newTree: 100 }, ...o,
});

beforeEach(() => { setLanguage('cs'); });

describe('taskLine', () => {
    it('step 2 says how many pairs are left, of how many, and how many joined themselves', () => {
        const at = taskLine(ws(2), plan({ pairs: 1 }), tctx());
        expect(at).toEqual({ task: 'Je to tatáž osoba?', state: 'Zbývá rozhodnout 1 z 21 dvojic. 18 osob se poznalo samo.', kind: 'wait' });
        expect(taskLine(ws(2), plan({ pairs: 3 }), tctx({ pairs: { of: 3, auto: 0, decided: 0 } })).state).toBe('Zbývá rozhodnout 3 ze 3 dvojic.');
    });

    it('step 2 with nothing left says so: all by themselves, all decided, or where the way goes', () => {
        const W = strings.mergeWizard;
        expect(taskLine(ws(2), plan(), tctx()).state).toBe(W.statePairsAutoOnly(18));
        expect(taskLine(ws(2), plan(), tctx({ pairs: { of: 21, auto: 18, decided: 3 } }))).toMatchObject({ state: W.statePairsDone, kind: 'done' });
        expect(taskLine(ws(2), plan(), tctx({ path: [1, 2, 3, 5], pairs: { of: 21, auto: 18, decided: 3 } })).state).toBe(W.statePairsDoneStep(W.steps[2]));
        // Everyone in one list: the task is the list, whoever waits in it.
        expect(taskLine(ws(2), plan({ pairs: 3 }), tctx({ overview: true }))).toMatchObject({ task: W.taskOverview(64, W.fromTree('Lhotečtí')), state: W.stateOverview, kind: 'wait' });
        expect(taskLine(ws(2), plan(), tctx({ pairs: { of: 0, auto: 0, decided: 0 } })).state).toBe(W.stateNoPairs(W.fromTree('Lhotečtí'), 'Bělokamenští', 64));
    });

    it('a pair or a group that waits is said in every later step', () => {
        const W = strings.mergeWizard;
        for (const step of [3, 4, 5] as const) {
            expect(taskLine(ws(step), plan({ pairs: 2 }), tctx())).toMatchObject({ kind: 'wait', state: W.statePairsLeft(2, 21) });
            expect(taskLine(ws(step), plan({ groups: 2 }), tctx())).toMatchObject({ kind: 'wait', state: W.stateGroupsLeft(2) });
        }
    });

    it('step 3 says who is added, or that some are left out', () => {
        const W = strings.mergeWizard;
        expect(taskLine(ws(3), plan(), tctx({ whom: { n: 43, of: 43 } })).task).toBe(W.taskWhom(43));
        expect(taskLine(ws(3), plan(), tctx({ whom: { n: 40, of: 43 } })).task).toBe(W.taskWhomSome(40, 43));
    });

    it('step 3 speaks of unticking only while someone added has a checkbox', () => {
        const W = strings.mergeWizard;
        const at = (items: unknown[], groups: unknown[] = []) =>
            taskLine(ws(3), { ...plan(), items, groups } as unknown as MergePlan, tctx({ whom: { n: items.length, of: 5 } })).state;
        const add = (id: string) => ({ kind: 'person-add', id, on: true });
        const own = { key: 'g', kind: 'family', persons: ['a'], decision: { kind: 'own-tree' } };
        expect(at([add('a')])).toBe(W.stateWhom);
        expect(at([add('a')], [own])).toBe(W.stateWhomNone);
        expect(at([add('a'), add('b')], [own, { key: 's', kind: 'singles', persons: ['b'], decision: { kind: 'loose' } }])).toBe(W.stateWhom);
        expect(at([{ kind: 'skip', id: 'a' }], [{ key: 's', kind: 'singles', persons: ['a'], decision: { kind: 'skip' } }])).toBe(W.stateWhomNone);
    });

    it('the write and what follows it name the tree', () => {
        const W = strings.mergeWizard;
        expect(taskLine(ws(5), plan(), tctx({ writing: true }))).toMatchObject({ task: W.writingTask('Bělokamenští'), state: W.writingSafe });
        expect(taskLine(ws(6, { writtenAt: '2026-05-04T10:05:00.000Z' }), plan(), tctx()).task).toBe(W.doneTitle('Bělokamenští'));
        expect(taskLine(ws(6, { into: 'new' }), plan(), tctx({ newTree: 'Oba' }))).toMatchObject({ task: W.doneTitleNew('Oba'), state: W.doneStateNew });
    });

    it('every step on every way has a task and a state, in every language', () => {
        const ways: Array<Partial<WizardChoices>> = [
            {}, { scope: 'c' }, { scope: 'd' }, { mode: 'compare' }, { mode: 'new' }, { json: true }, { into: 'new' }, { targetTreeId: null },
            { source: { kind: 'ged', label: 'Lhotečtí.ged', persons: 64 } }, { source: { kind: 'ged', label: 'nic.ged', persons: 0 } },
        ];
        for (const lang of LANGS) {
            setLanguage(lang);
            for (const c of ways) for (const step of [1, 2, 3, 4, 5, 6] as const) for (const p of [plan(), plan({ pairs: 1 }), plan({ groups: 1 })]) {
                const line = taskLine(ws(step, c), p, tctx({ whom: { n: 1, of: 2 }, newTree: 'Nový' }));
                expect(line.task, `${lang} ${step} ${JSON.stringify(c)}`).toMatch(/\S/);
                expect(line.state, `${lang} ${step} ${JSON.stringify(c)}`).toMatch(/\S/);
                expect(line.task + line.state).not.toMatch(/undefined|NaN|null/);
            }
        }
    });
});

describe('primaryAction', () => {
    it('goes along the way and names where', () => {
        const W = strings.mergeWizard;
        expect(primaryAction(ws(1), null, pctx())).toMatchObject({ action: 'compare', label: W.btnCompare(64, 'Bělokamenští') });
        expect(primaryAction(ws(1, {}, true), plan(), pctx())).toMatchObject({ action: 'step', to: 2, label: W.btnNext(W.steps[1]) });
        expect(primaryAction(ws(2), plan(), pctx())).toMatchObject({ action: 'step', to: 5, label: W.btnToSummary });
        expect(primaryAction(ws(2), plan(), pctx({ path: [1, 2, 4, 5] }))).toMatchObject({ action: 'step', to: 4, label: W.btnNext(W.steps[3]) });
        expect(primaryAction(ws(5), plan(), pctx())).toMatchObject({ action: 'write', label: 'Přidat 43 osob a spojit 21' });
        expect(primaryAction(ws(6), plan(), pctx({ written: true }))).toMatchObject({ action: 'done' });
    });

    it('gives way to the question on the screen; leads to the first one waiting from anywhere else', () => {
        const W = strings.mergeWizard;
        expect(primaryAction(ws(2), plan({ pairs: 3 }), pctx({ asking: true }))).toBeNull();
        for (const step of [2, 3, 4, 5] as const) {
            expect(primaryAction(ws(step), plan({ pairs: 3, groups: 1 }), pctx())).toMatchObject({ action: 'pair', enabled: true, label: W.btnNextPending(3) });
        }
        for (const step of [3, 4, 5] as const) {
            expect(primaryAction(ws(step), plan({ groups: 1 }), pctx({ path: [1, 2, 3, 5] }))).toMatchObject({ action: 'group', enabled: true, label: W.btnNextPending(1) });
        }
    });

    it('a step beside the way leads back to the summary', () => {
        expect(primaryAction(ws(4), plan(), pctx())).toMatchObject({ action: 'summary', to: 5, label: strings.mergeWizard.btnBackToSummary });
        expect(primaryAction(ws(3), plan(), pctx({ path: [1, 2, 3, 5] }))).toMatchObject({ action: 'step', to: 5 });
    });

    it('step 1 that cannot compare offers what helps, never a dead button', () => {
        const none = { targetTreeId: null };
        expect(primaryAction(ws(1, none), null, pctx())).toMatchObject({ action: 'pickTarget', enabled: true });
        expect(primaryAction(ws(1, none), null, pctx({ live: true }))).toMatchObject({ action: 'endFollow', enabled: true });
        expect(primaryAction(ws(1), null, pctx({ encrypted: true }))).toMatchObject({ action: 'unlock', enabled: true });
        expect(primaryAction(ws(1, { source: { kind: 'ged', label: 'x', persons: 0 } }), null, pctx())).toMatchObject({ action: 'close' });
        expect(primaryAction(ws(1, { json: true }), null, pctx())).toMatchObject({ action: 'json' });
        expect(primaryAction(ws(1, { mode: 'new' }), plan(), pctx({ path: [1, 5] }))).toMatchObject({ action: 'step', to: 5, label: strings.mergeWizard.btnToSummaryN(64) });
    });

    it('only running work turns it off', () => {
        expect(primaryAction(ws(1), null, pctx({ comparing: true }))).toMatchObject({ action: 'busy', enabled: false });
        expect(primaryAction(ws(5), plan(), pctx({ writing: true }))).toMatchObject({ action: 'busy', enabled: false });
        expect(primaryAction(ws(5), plan(), pctx({ failed: true }))).toMatchObject({ action: 'write', label: strings.mergeWizard.tryAgain });
        expect(primaryAction(ws(5, { mode: 'compare' }), plan(), pctx())).toMatchObject({ action: 'savePlan' });
        expect(primaryAction(ws(2), plan(), pctx({ copy: true }))).toMatchObject({ action: 'close' });
    });

    it('the write button says what is written, in every language', () => {
        for (const lang of LANGS) {
            const W = getStringsForLang(lang).mergeWizard;
            expect(W.btnWriteSum(43, 21)).toMatch(/43.*21/);
            expect(W.btnWriteSum(43, 0)).not.toContain('0');
            expect(W.btnWriteSum(0, 21)).not.toMatch(/\b0\b/);
        }
    });
});
