/**
 * The same GEDCOM file merged again into the tree made of it, its families
 * naming one parent only: nothing comes in, no "?" partner and no empty
 * couple, also when the file does not name the program that wrote it; and
 * the sentence of step 1 counts so. A file of other data merges as before.
 * Invented persons only.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { convertToStrom, parseGedcom } from '../ged-parser.js';
import { createMergeState } from '../merge/matching.js';
import { applyPlan, buildPlan, planCounts, repeatCounts, type PlanRules, type WizardChoices } from '../merge/plan.js';
import { StorageManager } from '../storage.js';
import type { StromData } from '../types.js';

const PEOPLE = 24, FAMILIES = 12;
/** Fathers and their children; family `alone` more: of the first father, with nobody in it. */
function ged(program: string, alone = false, extra: string[] = []): string {
    const l = ['0 HEAD', ...(program ? [`1 SOUR ${program}`] : []), '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8'];
    for (let i = 0; i < PEOPLE; i++) {
        l.push(`0 @I${i}@ INDI`, `1 NAME Velemír${i} /Modřín/`, '1 SEX M', '1 BIRT', `2 DATE ${1700 + i}`);
        if (i < FAMILIES) l.push(`1 FAMS @F${i}@`);
        if (!i && alone) l.push('1 FAMS @F99@');
        if (i) l.push(`1 FAMC @F${(i - 1) >> 1}@`);
    }
    for (let i = 0; i < FAMILIES; i++) l.push(`0 @F${i}@ FAM`, `1 HUSB @I${i}@`, ...[2 * i + 1, 2 * i + 2].filter(c => c < PEOPLE).map(c => `1 CHIL @I${c}@`));
    if (alone) l.push('0 @F99@ FAM', '1 HUSB @I0@');
    return [...l, ...extra, '0 TRLR'].join('\n');
}
const load = (text: string, sha: string): StromData =>
    convertToStrom(parseGedcom(text), { importOrigin: { at: '2026-05-04', file: 'modrin.ged', encoding: 'utf-8', sha: sha.repeat(64) } }).data;

async function merge(target: StromData, source: StromData, scope: WizardChoices['scope'], rule: string): Promise<{ data: StromData; counts: ReturnType<typeof planCounts>; joined: number }> {
    const state = createMergeState(target, source);
    const plan = buildPlan(state, {
        mode: 'add', targetTreeId: 'tree-m' as WizardChoices['targetTreeId'], scope, swapped: false, source: { kind: 'ged', label: 'modrin.ged', persons: 0 },
        targetName: 'Modřínovi', targetFingerprint: 'fp', planId: 'mp-1', createdAt: '2026-05-04T10:00:00.000Z', rules: { all: rule } as PlanRules,
    });
    const res = await applyPlan(plan, target, source);
    expect(res.issues).toEqual([]);
    return { data: res.data, counts: planCounts(plan), joined: plan.items.length };
}
const size = (d: StromData): [number, number] => [Object.keys(d.persons).length, Object.keys(d.partnerships).length];

describe('a file of families of one parent, merged again', () => {
    beforeAll(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-05-04T10:00:00Z'));
        vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never);
    });
    afterAll(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

    for (const program of ['', 'Kronika']) for (const alone of [false, true]) for (const scope of ['a', 'b', 'c'] as const) for (const rule of ['tree', 'both']) {
        it(`${program || 'no program'}, ${alone ? 'one with nobody else, ' : ''}scope ${scope}, ${rule}: nothing new, also a third time`, async () => {
            const target = load(ged(program, alone), 'a');
            const once = (await merge(target, load(ged(program, alone), 'a'), scope, rule)).data;
            expect(size(once)).toEqual(size(target));
            expect(size((await merge(once, load(ged(program, alone), 'a'), scope, rule)).data)).toEqual(size(target));
        });
    }

    it('step 1 says all are joined and nobody is new', () => {
        for (const program of ['', 'Kronika']) {
            expect(repeatCounts(load(ged(program), 'a'), load(ged(program), 'a'), null)).toEqual({ joined: PEOPLE, fresh: 0 });
        }
        const target = load(ged(''), 'a');
        delete target.persons[Object.keys(target.persons).find(id => target.persons[id as never].firstName === 'Velemír23') as never];
        expect(repeatCounts(load(ged(''), 'a'), target, null)).toEqual({ joined: PEOPLE - 1, fresh: 1 });
    });

    it('another file of no named program tells nothing by its record numbers', () => {
        expect(repeatCounts(load(ged(''), 'b'), load(ged(''), 'a'), null)).toEqual({ joined: 0, fresh: PEOPLE });
    });
});
