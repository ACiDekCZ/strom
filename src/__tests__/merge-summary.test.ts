/**
 * The summary's sentences (spec 204 §8) say what the write really does: over
 * random pairs of trees in every scope their numbers are compared with the
 * tree before and after; then the cases the generator does not make. Which
 * sentence can come in which scope is checked too. Invented persons only.
 */

import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { createMergeState, updateMatchDecision } from '../merge/matching.js';
import { applyPlan, buildPlan, type MergePlan, type PlanRules, type PlanScope, type WizardChoices } from '../merge/plan.js';
import { summaryLines, type SummaryKey, type SummaryLine } from '../merge/summary.js';
import { planList } from '../merge/steps/step5-plan.js';
import type { MergeState, MergeWizardState } from '../merge/types.js';
import { taskLine } from '../merge/wizard-task.js';
import { StorageManager } from '../storage.js';
import { getCurrentLanguage, setLanguage, strings, type Language } from '../strings.js';
import type { Person, PersonId, PlanSource, StromData, TreeId } from '../types.js';
import { mulberry32, randomDecisions, sourceTree, targetTree } from './helpers/merge-trees.js';

const AT = '2026-06-15T12:00:00.000Z';
const SCOPES: readonly PlanScope[] = ['a', 'b', 'c', 'd', 's'];

const choices = (scope: PlanScope, source: StromData, o: Partial<WizardChoices> = {}): WizardChoices => ({
    mode: 'add', targetTreeId: 'tree-klenovec' as TreeId, scope, swapped: false,
    source: { kind: scope === 's' ? 'share' : 'ged', label: 'klenovcovi.ged', persons: Object.values(source.persons).filter(p => !p.isPlaceholder).length } as PlanSource,
    targetName: 'Klenovcovi', targetFingerprint: 'fp', planId: 'mp-sum', createdAt: AT, ...o,
});

function person(id: string, first: string, last: string, o: Partial<Person> = {}): Person {
    return { id: id as PersonId, firstName: first, lastName: last, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...o };
}

function tree(people: Person[], couples: Array<[string, string, string, string[]]> = []): StromData {
    const d = { persons: Object.fromEntries(people.map(p => [p.id, p])), partnerships: {} } as unknown as StromData;
    for (const [id, a, b, kids] of couples) {
        (d.partnerships as Record<string, unknown>)[id] = { id, person1Id: a, person2Id: b, childIds: kids, status: 'married' };
        for (const x of [a, b]) {
            d.persons[x as PersonId].partnerships.push(id as never);
            d.persons[x as PersonId].childIds.push(...kids as PersonId[]);
        }
        for (const k of kids) d.persons[k as PersonId].parentIds.push(a as PersonId, b as PersonId);
    }
    return d;
}

const line = (lines: SummaryLine[], key: SummaryKey): SummaryLine | undefined => lines.find(l => l.key === key);
/** The number a sentence says (its first one; the names of the trees here have none). */
const said = (lines: SummaryLine[], key: SummaryKey): number => Number(/\d+/.exec(line(lines, key)?.text.replace(/ /g, '') ?? '')?.[0] ?? 0);

/** The details of a person as the tree keeps them; the links and the marks of where a value came from aside. */
const LINKS = new Set(['id', 'partnerships', 'parentIds', 'childIds', 'isPlaceholder', 'importedParents', 'importedValues']);
const details = (p: Person): Record<string, unknown> => Object.fromEntries(Object.entries(p).filter(([k, v]) => !LINKS.has(k) && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));

/** A list that keeps all it had and gains something (sources, name variants) is filled in, not changed. */
const grown = (a: unknown, b: unknown): boolean => Array.isArray(a) && Array.isArray(b) && a.every(x => b.some(y => JSON.stringify(x) === JSON.stringify(y)));

/** What the write did to the people the tree had: whose empty details it filled, whose others it changed. */
function reality(before: StromData, after: StromData): { filled: Set<string>; changed: Set<string> } {
    const filled = new Set<string>();
    const changed = new Set<string>();
    for (const p of Object.values(before.persons)) {
        const q = after.persons[p.id];
        if (!q || p.isPlaceholder) continue;
        const a = details(p), b = details(q);
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
            if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
            (a[k] === undefined || grown(a[k], b[k]) ? filled : changed).add(p.id);
        }
    }
    return { filled, changed };
}

async function written(plan: MergePlan, state: MergeState): Promise<{ data: StromData; joined: number; added: string[] }> {
    const res = await applyPlan(plan, structuredClone(state.existingData), structuredClone(state.incomingData));
    expect(res.issues).toEqual([]);
    return { data: res.data!, joined: res.record!.joined.length, added: Object.keys(res.data!.persons).filter(id => !state.existingData.persons[id as PersonId]) };
}

/** Every number of the sentences against the write, and every opened line in the detailed list. */
async function check(plan: MergePlan, state: MergeState): Promise<SummaryLine[]> {
    const lines = summaryLines(plan, state, 'future');
    const after = await written(plan, state);
    const fresh = after.added.filter(id => !after.data.persons[id as PersonId].isPlaceholder);
    expect(said(lines, 'added'), 'added').toBe(fresh.length);
    expect(said(lines, 'joined'), 'joined').toBe(plan.items.filter(i => i.kind === 'person-join' && i.on && !i.standIn).length);
    const real = reality(state.existingData, after.data);
    const people = (key: SummaryKey): string[] => [...new Set((line(lines, key)?.keys ?? []).map(k => k.slice(2).split('|')[0]))].sort();
    expect(said(lines, 'fills'), 'fills').toBe(people('fills').length);
    expect(said(lines, 'changes'), 'changes').toBe(people('changes').length);
    expect(people('fills'), 'filled in the tree').toEqual([...real.filled].sort());
    expect(people('changes'), 'changed in the tree').toEqual([...real.changed].sort());
    const total = said(lines, 'added') + said(lines, 'joined') + said(lines, 'skipped');
    expect(total + plan.items.filter(i => i.kind === 'person-pending').length, 'everyone of the import').toBe(plan.source.persons);
    // What applies tells the same differences as the summary, one number for both (204 K3).
    if (plan.scope === 'c' || plan.scope === 'd' || plan.scope === 's') {
        const at = { step: 4, reached: 4, compared: true, choices: choices(plan.scope, state.incomingData) } as unknown as MergeWizardState;
        const decidedPlan = { ...plan, groups: [], items: plan.items.filter(i => i.kind !== 'person-pending') } as MergePlan;
        const told = taskLine(at, decidedPlan, { comparing: false, writing: false, path: [1, 2, 4, 5], pairs: { of: 0, auto: 0, decided: 0 } }).state;
        const n = [...told.matchAll(/\((\d+)[^)]*\)/g)].reduce((s, m) => s + Number(m[1]), 0);
        // With the tree's side everywhere it names the tree, no number.
        if (/\d/.test(told)) expect(n, `differences: ${told}`).toBe(said(lines, 'decided'));
    }
    // Every sentence opens on lines the detailed list has, in the groups it names.
    const list = planList(plan, state);
    for (const l of lines) {
        const has = new Set(l.groups.flatMap(g => list.filter(x => x.key === g).flatMap(x => [...x.lines, ...x.kept].map(y => y.key))));
        expect(l.keys.filter(k => !has.has(k)), `${l.key} opens`).toEqual([]);
    }
    return lines;
}

const ALLOWED: Record<PlanScope, SummaryKey[]> = {
    a: ['added', 'joined', 'links', 'changes', 'placeholders', 'decided', 'skipped', 'kept'],
    b: ['added', 'joined', 'links', 'fills', 'changes', 'placeholders', 'decided', 'skipped', 'kept'],
    c: ['added', 'joined', 'links', 'fills', 'changes', 'placeholders', 'decided', 'skipped', 'kept'],
    d: ['joined', 'links', 'fills', 'changes', 'placeholders', 'decided', 'skipped', 'kept'],
    s: ['added', 'joined', 'links', 'fills', 'changes', 'placeholders', 'decided', 'skipped', 'kept'],
};

beforeAll(() => {
    vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(AT));
});
afterAll(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('the sentences say what the write does', () => {
    it.each(SCOPES)('random trees, scope %s', async scope => {
        const seen = new Set<SummaryKey>();
        for (let seed = 1; seed <= 40; seed++) {
            const rnd = mulberry32(seed * 7919);
            const target = targetTree(rnd);
            const source = sourceTree(target, rnd);
            const state = createMergeState(target, source);
            randomDecisions(state, rnd);
            const rules: PlanRules = { all: rnd() < 0.5 ? 'mine' : 'import' };
            const plan = buildPlan(state, choices(scope, source, { rules }));
            const lines = await check(plan, state);
            for (const l of lines) seen.add(l.key);
            expect(lines[lines.length - 1].key).toBe('kept');
        }
        expect([...seen].filter(k => !ALLOWED[scope].includes(k))).toEqual([]);
        expect(seen.has('joined') && seen.has('kept')).toBe(true);
    });
});

/** Otakar with "? + ?" in the tree, his real parents in the import; Marie recorded as a man; a note; one new, one left out. */
function hand(): { target: StromData; source: StromData } {
    return {
        target: tree([
            person('t-otakar', 'Otakar', 'Klenovec', { birthDate: '1871-02-03', notes: 'Kovář.' }),
            person('t-x', '?', '', { isPlaceholder: true }), person('t-y', '?', '', { isPlaceholder: true, gender: 'female' }),
            person('t-marie', 'Marie', 'Klenovcová', { birthDate: '1840-05-14' }),
        ], [['t-u', 't-x', 't-y', ['t-otakar']]]),
        source: tree([
            person('s-otakar', 'Otakar', 'Klenovec', { birthDate: '1871-02-03', notes: 'Sloužil u dragounů.' }),
            person('s-otec', 'Hostivít', 'Klenovec', { birthDate: '1832' }), person('s-matka', 'Bohdana', 'Klenovcová', { gender: 'female', birthDate: '1845' }),
            person('s-marie', 'Marie', 'Klenovcová', { gender: 'female', birthDate: '1840-05-14' }),
            person('s-kvido', 'Kvido', 'Hrbolec', { birthDate: '1900' }),
        ], [['s-u', 's-otec', 's-matka', ['s-otakar']]]),
    };
}

function handPlan(scope: PlanScope): { plan: MergePlan; state: MergeState } {
    const { target, source } = hand();
    const state = createMergeState(target, source);
    updateMatchDecision(state, 's-marie' as PersonId, 'confirm');
    const plan = buildPlan(state, choices(scope, source, {
        rules: { all: 'mine', value: { 't-marie|gender': 'import' } }, leftOut: ['s-kvido' as PersonId],
    }));
    return { plan, state };
}

describe('"? + ?", the sex chosen at a pair, a note, one left out', () => {
    const lang = getCurrentLanguage();
    afterEach(() => setLanguage(lang));

    it.each(SCOPES)('scope %s', async scope => {
        setLanguage('cs');
        const { plan, state } = handPlan(scope);
        const lines = await check(plan, state);
        const text = Object.fromEntries(lines.map(l => [l.key, l.text]));
        const note = scope === 'c' || scope === 'd' || scope === 's';
        expect(text.joined).toBe('2 osoby se spojí s osobami, které tam už jsou (1 sama, 1 rozhodnuto).');
        expect(text.changes).toBe(note ? 'U 2 osob se změní údaje: Otakar Klenovec, Marie Klenovcová, pohlaví žena (zvoleno u dvojice).'
            : 'U 1 osoby se změní údaje: Marie Klenovcová, pohlaví žena (zvoleno u dvojice).');
        if (scope === 'd') {
            expect(text.added).toBeUndefined();
            expect(text.placeholders).toBeUndefined();
            expect(text.skipped).toBe('3 osoby se nepřidají.');
        } else {
            expect(text.added).toBe('Do stromu Klenovcovi přibudou 2 osoby.');
            expect(text.placeholders).toBe('Neznámí rodiče „? + ?“ se nahradí skutečnými: Otakar Klenovec.');
            expect(text.skipped).toBe('1 osoba se nepřidá.');
        }
        expect(text.kept).toBe('Soubor klenovcovi.ged se nezmění.');
        expect(line(lines, 'changes')!.step).toBe(note ? 4 : 2);
    });

    it('once written they are said in the past, and nothing is left without a text', () => {
        for (const l of ['cs', 'en', 'de', 'pl'] as Language[]) {
            setLanguage(l);
            const { plan, state } = handPlan('c');
            const future = summaryLines(plan, state, 'future');
            const past = summaryLines(plan, state, 'past');
            expect(past.map(x => x.key)).toEqual(future.map(x => x.key));
            for (const [i, x] of past.entries()) {
                expect(x.text).toMatch(/\.$/);
                expect(x.text).not.toContain('undefined');
                if (x.key !== 'decided') expect(x.text).not.toBe(future[i].text);
            }
        }
        setLanguage('cs');
        const { plan, state } = handPlan('b');
        expect(summaryLines(plan, state, 'past').map(x => x.text)).toEqual([
            'Do stromu Klenovcovi přibyly 2 osoby.',
            '2 osoby se spojily s osobami, které tam už byly.',
            'U 1 osoby se změnily údaje: Marie Klenovcová, pohlaví žena (zvoleno u dvojice).',
            'Neznámí rodiče „? + ?“ se nahradili skutečnými: Otakar Klenovec.',
            '1 osoba se nepřidala.',
            'Soubor klenovcovi.ged se nezměnil.',
        ]);
    });

    it('a tree with a research says nothing is sent by itself; a tree as the source stays', () => {
        setLanguage('cs');
        const { target, source } = hand();
        const state = createMergeState(target, source);
        const w = choices('b', source, { targetResearch: true });
        const plan = buildPlan(state, { ...w, source: { ...w.source, kind: 'tree', label: 'Hrbolci' } });
        const lines = summaryLines(plan, state, 'future');
        expect(line(lines, 'research')!.text).toBe(strings.mergeWizard.resStep5('Klenovcovi'));
        expect(line(lines, 'kept')!.text).toBe('Strom Hrbolci se nezmění.');
        expect(summaryLines(plan, state, 'past').some(l => l.key === 'research')).toBe(false);
    });
});
