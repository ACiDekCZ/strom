/**
 * The same GEDCOM file merged again: a person of a surname alone, a given
 * name alone or no name, with no family, is the tree's person of the same
 * record (never one more), with or without the program in HEAD SOUR. Two
 * people of one surname stay two; another file joins nobody this way.
 * Invented persons only.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { convertToStrom, parseGedcom } from '../ged-parser.js';
import { AUTO_CONFIRM_SCORE } from '../merge/executor.js';
import { createMergeState, findMatches } from '../merge/matching.js';
import { applyPlan, buildPlan, planCounts, type PlanRules, type WizardChoices } from '../merge/plan.js';
import { StorageManager } from '../storage.js';
import type { Person, StromData } from '../types.js';

/** Records: [name line, burial year]. */
type Rec = readonly [name: string, buried: number];
function ged(program: string, recs: readonly Rec[]): string {
    return ['0 HEAD', ...(program ? [`1 SOUR ${program}`] : []), '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
        '0 @I0@ INDI', '1 NAME Velemír /Modřín/', '1 SEX M', '1 BIRT', '2 DATE 1 MAY 1801',
        ...recs.flatMap(([name, year], i) => [`0 @I${i + 1}@ INDI`, `1 NAME ${name}`.trimEnd(), '1 BURI', `2 DATE ${year}`]),
        '0 TRLR'].join('\n');
}
const load = (text: string, sha: string): StromData =>
    convertToStrom(parseGedcom(text), { importOrigin: { at: '2026-05-04', file: 'modrin.ged', encoding: 'utf-8', sha: sha.repeat(64) } }).data;

async function merge(target: StromData, source: StromData, scope: WizardChoices['scope'] = 'b', rule = 'tree'): Promise<{ data: StromData; counts: ReturnType<typeof planCounts> }> {
    const plan = buildPlan(createMergeState(target, source), {
        mode: 'add', targetTreeId: 'tree-m' as WizardChoices['targetTreeId'], scope, swapped: false, source: { kind: 'ged', label: 'modrin.ged', persons: 0 },
        targetName: 'Modřínovi', targetFingerprint: 'fp', planId: 'mp-1', createdAt: '2026-05-04T10:00:00.000Z', rules: { all: rule } as PlanRules,
    });
    const res = await applyPlan(plan, target, source);
    expect(res.issues).toEqual([]);
    return { data: res.data, counts: planCounts(plan) };
}
const people = (d: StromData): Person[] => Object.values(d.persons);
const buried = (p: Person): string | undefined => p.events?.find(e => e.type === 'burial')?.date;
const javorny = (d: StromData): Person => people(d).find(p => p.lastName === 'Javorný')!;

describe('a person of one name, the same file merged again', () => {
    beforeAll(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-05-04T10:00:00Z'));
        vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never);
    });
    afterAll(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

    const cases: Array<[string, Rec[]]> = [
        ['a surname alone', [['/Javorný/', 1850]]],
        ['a given name alone', [['Dobromila', 1851]]],
        ['no name', [['', 1852]]],
        ['two of one surname', [['/Javorný/', 1850], ['/Javorný/', 1871]]],
        ['two of one given name, one of a surname', [['Dobromila', 1851], ['Dobromila', 1872], ['/Javorný/', 1850]]],
    ];
    for (const program of ['', 'Kronika']) for (const [what, recs] of cases) for (const scope of ['a', 'b', 'c'] as const) for (const rule of ['tree', 'both']) {
        it(`${program || 'no program'}, ${what}, scope ${scope}, ${rule}: nobody new, four merges in a row`, async () => {
            let tree = load(ged(program, recs), 'a');
            for (let i = 0; i < 4; i++) {
                const res = await merge(tree, load(ged(program, recs), 'a'), scope, rule);
                expect(res.counts.added).toBe(0);
                tree = res.data;
                expect(people(tree)).toHaveLength(recs.length + 1);
                expect(people(tree).map(buried).filter(Boolean).map(d => d!.slice(0, 4)).sort()).toEqual(recs.map(r => String(r[1])).sort());
            }
        });
    }

    it('merged into another tree first, then again and again', async () => {
        for (const program of ['', 'Kronika']) {
            const file = ged(program, [['/Javorný/', 1850], ['Dobromila', 1851]]);
            let tree = (await merge(load(ged('Jiný', [['Bořek /Lipový/', 1799]]), 'c'), load(file, 'a'))).data;
            const size = people(tree).length;
            for (let i = 0; i < 3; i++) tree = (await merge(tree, load(file, 'a'))).data;
            expect(people(tree)).toHaveLength(size);
        }
    });

    it('pairs each record with itself, not with another of its surname', () => {
        const file = ged('', [['/Javorný/', 1850], ['/Javorný/', 1871]]);
        const tree = load(file, 'a');
        delete tree.persons[people(tree).find(p => buried(p)?.startsWith('1850'))!.id];
        const found = findMatches(tree, load(file, 'a')).filter(m => m.incomingPerson.lastName === 'Javorný');
        expect(found.map(m => [buried(m.existingPerson), buried(m.incomingPerson)])).toEqual([['1871', '1871']]);
    });

    it('the tree says another surname since: offered, not joined by itself', () => {
        const file = ged('', [['/Javorný/', 1850]]);
        const tree = load(file, 'a');
        Object.assign(javorny(tree), { firstName: 'Bořek', lastName: 'Lipový' });
        const [m] = findMatches(tree, load(file, 'a')).filter(x => x.incomingPerson.lastName === 'Javorný');
        expect(m.existingPerson.lastName).toBe('Lipový');
        expect(m.score).toBeLessThan(AUTO_CONFIRM_SCORE);
    });

    it('a given name written in the tree since: still that person', () => {
        const file = ged('', [['/Javorný/', 1850]]);
        const tree = load(file, 'a');
        javorny(tree).firstName = 'Bořek';
        const [m] = findMatches(tree, load(file, 'a')).filter(x => x.incomingPerson.lastName === 'Javorný');
        expect(m.score).toBeGreaterThanOrEqual(AUTO_CONFIRM_SCORE);
    });

    it('another file with the same record number and surname joins nobody', () => {
        for (const program of ['', 'Kronika']) {
            const found = findMatches(load(ged(program, [['/Javorný/', 1850]]), 'a'), load(ged(program, [['/Javorný/', 1871]]), 'b'));
            expect(found.filter(m => m.incomingPerson.lastName === 'Javorný')).toEqual([]);
        }
    });
});

/** A file of Strom Research: numbers in REFN, no import record in the tree. */
type Numbered = readonly [number: string, name: string, buried: number];
function researchGed(recs: readonly Numbered[]): string {
    return ['0 HEAD', '1 SOUR STROM_RESEARCH', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
        ...recs.flatMap(([number, name, year]) => [`0 @${number}@ INDI`, `1 NAME ${name}`, `1 REFN ${number}`, '2 TYPE strom-research', '1 BURI', `2 DATE ${year}`]),
        '0 TRLR'].join('\n');
}

describe('a person of one name in a file of Strom Research', () => {
    beforeAll(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-05-04T10:00:00Z'));
        vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never);
    });
    afterAll(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
    const NAMED: Numbered[] = [['P0001', 'Velemír /Modřín/', 1861], ['P0002', 'Milada /Olšová/', 1862]];
    const file = researchGed([...NAMED, ['P0003', '/Javorný/', 1850], ['P0004', '/Javorný/', 1871], ['P0005', 'Dobromila', 1851]]);

    for (const rule of ['tree', 'both']) it(`the same file four times (${rule}): nobody new, two of one surname stay two`, async () => {
        let tree = load(file, 'a');
        expect(tree.imports).toBeUndefined();
        for (let i = 0; i < 4; i++) {
            const res = await merge(tree, load(file, 'a'), 'a', rule);
            expect(res.counts.added).toBe(0);
            tree = res.data;
            expect(people(tree).map(p => `${p.refn} ${buried(p)}`).sort()).toEqual(['P0001 1861', 'P0002 1862', 'P0003 1850', 'P0004 1871', 'P0005 1851']);
        }
    });

    const pairs = (tree: string, other: string): number => findMatches(load(tree, 'a'), load(other, 'b')).filter(m => !m.existingPerson.firstName.trim().replace('?', '')).length;
    it('another research of the same numbers joins nobody by them, even of the same surname and details', () => {
        expect(pairs(file, researchGed([['P0001', 'Bořek /Habr/', 1861], ['P0002', 'Zdena /Jilmová/', 1862], ['P0003', '/Javorný/', 1850]]))).toBe(0);
    });
    it('no fully named person to tell the research by: joined to nobody', () => {
        expect(pairs(researchGed([['P0003', '/Javorný/', 1850]]), researchGed([['P0003', '/Javorný/', 1850]]))).toBe(0);
    });
    it('a changed file: the person of other details or of another number is not joined', () => {
        expect(pairs(file, researchGed([...NAMED, ['P0003', '/Javorný/', 1899]]))).toBe(0);
        expect(pairs(file, researchGed([...NAMED, ['P0009', '/Javorný/', 1850]]))).toBe(0);
        expect(pairs(file, researchGed([...NAMED, ['P0003', '/Habr/', 1850]]))).toBe(0);
    });
});
