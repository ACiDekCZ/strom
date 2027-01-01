/**
 * The summary's sentences (spec 204 §8) say what the write really does: over
 * random pairs of trees in every scope their numbers are compared with the
 * tree before and after; then the cases the generator does not make. Which
 * sentence can come in which scope is checked too. Invented persons only.
 */

import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { createMergeState, updateMatchDecision } from '../merge/matching.js';
import { changedPeople } from '../merge/couple-fills.js';
import { exportPlan } from '../merge/plan-export.js';
import { isCopyOfTarget } from '../merge/steps/step2-who.js';
import { applyPlan, buildPlan, FILL_KEYS, planCounts, type MergePlan, type PlanRules, type PlanScope, type WizardChoices } from '../merge/plan.js';
import { summaryLines, type SummaryKey, type SummaryLine } from '../merge/summary.js';
import { planList } from '../merge/steps/step5-plan.js';
import type { MergeState, MergeWizardState } from '../merge/types.js';
import { recordGroups } from '../merge/undo-view.js';
import { taskLine } from '../merge/wizard-task.js';
import { StorageManager } from '../storage.js';
import { getCurrentLanguage, setLanguage, strings, type Language } from '../strings.js';
import type { MergeRecord, Person, PersonId, PlanSource, StromData, TreeId } from '../types.js';
import { decorateCouples, mulberry32, randomDecisions, sourceTree, targetTree } from './helpers/merge-trees.js';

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

/** The couples the tree had that gained a detail: one that was empty, or something more beside what was there. */
function couplesFilled(before: StromData, after: StromData): string[] {
    const keys = ['startDate', 'startPlace', 'endDate', 'endPlace', 'address', 'photo', 'ages', 'note', 'sourceIds', 'divorceSourceIds', 'participants', 'events', 'story'] as const;
    const out: string[] = [];
    for (const u of Object.values(before.partnerships)) {
        const v = after.partnerships[u.id];
        if (!v) continue;
        for (const k of keys) {
            if (JSON.stringify(u[k]) === JSON.stringify(v[k])) continue;
            const single = k !== 'ages' && k !== 'note' && !Array.isArray(v[k]);
            // Both trees said it and the import's holds: a decided difference, not a gap.
            if (single && u[k]) continue;
            out.push(`${u.id}|${k}`);
        }
    }
    return out.sort();
}

async function written(plan: MergePlan, state: MergeState): Promise<{ data: StromData; record: MergeRecord; joined: number; added: string[] }> {
    const res = await applyPlan(plan, structuredClone(state.existingData), structuredClone(state.incomingData));
    expect(res.issues).toEqual([]);
    return { data: res.data!, record: res.record!, joined: res.record!.joined.length, added: Object.keys(res.data!.persons).filter(id => !state.existingData.persons[id as PersonId]) };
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
    // The couples: the sentence, the detailed list and the record's own list say the same as the write.
    const couples = couplesFilled(state.existingData, after.data);
    expect([...(line(lines, 'couples')?.keys ?? [])].map(k => k.slice(2)).sort(), 'filled at couples').toEqual(couples);
    expect(said(lines, 'couples'), 'couples').toBe(new Set(couples.map(k => k.split('|')[0])).size);
    expect(recordGroups(after.record, after.data).find(g => g.key === 'coupleFills')?.lines.map(l => l.key.slice(2)).sort() ?? [], 'the record').toEqual(couples);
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
    b: ['added', 'joined', 'links', 'fills', 'couples', 'changes', 'placeholders', 'decided', 'skipped', 'kept'],
    c: ['added', 'joined', 'links', 'fills', 'couples', 'changes', 'placeholders', 'decided', 'skipped', 'kept'],
    d: ['joined', 'links', 'fills', 'couples', 'changes', 'placeholders', 'decided', 'skipped', 'kept'],
    s: ['added', 'joined', 'links', 'fills', 'couples', 'changes', 'placeholders', 'decided', 'skipped', 'kept'],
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
            decorateCouples(target, rnd, 'stromu');
            decorateCouples(source, rnd, 'importu');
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
        expect(seen.has('couples')).toBe(scope !== 'a');
    });

    it.each(['c', 'd', 's'] as const)('random trees with both kept, scope %s: the couples filled in are those the write fills, also the second time', async scope => {
        let noted = 0;
        for (let seed = 1; seed <= 40; seed++) {
            const rnd = mulberry32(seed * 7919);
            const start = targetTree(rnd);
            const source = sourceTree(start, rnd);
            decorateCouples(start, rnd, 'stromu');
            decorateCouples(source, rnd, 'importu');
            let target = start;
            for (const round of [1, 2]) {
                const state = createMergeState(target, structuredClone(source));
                if (round === 1) randomDecisions(state, rnd);
                const plan = buildPlan(state, choices(scope, source, { rules: { all: 'both' } }));
                const after = await written(plan, state);
                const told = plan.items.flatMap(i => i.kind === 'couple-fill' ? [`${i.couple}|${i.field}`] : []).sort();
                expect(told, `seed ${seed}, merge ${round}`).toEqual(couplesFilled(state.existingData, after.data));
                noted += plan.items.filter(i => i.kind === 'relation' && i.rel === 'marriage' && i.choice === 'both').length;
                target = after.data;
            }
        }
        expect(noted).toBeGreaterThan(10);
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

describe('the details of a couple the tree already has (a marriage of 1878, the import knows its place and a note)', () => {
    const couple = (): { target: StromData; source: StromData } => {
        const people = (): Person[] => [person('m', 'Vavřinec', 'Klenovec', { birthDate: '1850', deathDate: '1920' }), person('w', 'Apolena', 'Hrbolcová', { gender: 'female', birthDate: '1855', deathDate: '1930' })];
        const target = tree(people(), [['u1', 'm', 'w', []]]);
        const source = tree(people(), [['u9', 'm', 'w', []]]);
        Object.values(target.partnerships)[0].startDate = '1878';
        Object.assign(Object.values(source.partnerships)[0], { startDate: '1878', startPlace: 'Hrbolce', note: 'Svatba v kapli.' });
        return { target, source };
    };
    const planned = (scope: PlanScope): { state: MergeState; plan: MergePlan; lines: SummaryLine[] } => {
        const { target, source } = couple();
        const state = createMergeState(target, source);
        for (const m of state.matches) updateMatchDecision(state, m.incomingId, 'confirm');
        const plan = buildPlan(state, choices(scope, source));
        return { state, plan, lines: summaryLines(plan, state, 'future') };
    };

    it('the summary names the couple, the list its details; whatever the write fills', async () => {
        for (const scope of ['b', 'c', 'd', 's'] as const) {
            const { state, plan, lines } = planned(scope);
            const said = lines.find(l => l.key === 'couples');
            expect(said?.text, scope).toContain('Vavřinec Klenovec & Apolena Hrbolcová');
            expect([...said!.keys].sort()).toEqual(['m:u1|note', 'm:u1|startPlace']);
            const res = await applyPlan(plan, state.existingData, state.incomingData);
            expect(Object.values(res.data!.partnerships)[0]).toMatchObject({ startDate: '1878', startPlace: 'Hrbolce', note: 'Svatba v kapli.' });
            expect(recordGroups(res.record!, res.data!).find(g => g.key === 'coupleFills')?.lines.map(l => l.text).sort())
                .toEqual([strings.mergeWizard.coupleFieldNames.note, strings.mergeWizard.coupleFieldNames.startPlace].sort());
            expect(changedPeople([res.record!], res.data, FILL_KEYS), 'both partners changed').toBe(2);
            expect(isCopyOfTarget({ plan, counts: planCounts(plan), choices: choices(scope, state.incomingData) }), 'not a copy').toBe(false);
        }
    });

    it('scope a joins the people only: nothing is said and nothing filled', async () => {
        const { state, plan, lines } = planned('a');
        expect(lines.find(l => l.key === 'couples')).toBeUndefined();
        const res = await applyPlan(plan, state.existingData, state.incomingData);
        expect(Object.values(res.data!.partnerships)[0].startPlace).toBeUndefined();
        expect(changedPeople([res.record!], res.data, FILL_KEYS)).toBe(0);
    });

    it('the saved list names the couple and the detail, no value', () => {
        const { state, plan } = planned('b');
        const { txt } = exportPlan(plan, { source: state.incomingData, target: state.existingData, year: 2026 });
        expect(txt).toContain(`${strings.mergeWizard.gCoupleFills} (2)`);
        expect(txt).toContain(strings.mergeWizard.coupleFieldNames.startPlace);
        expect(txt).not.toContain('Svatba v kapli');
    });
});

describe('the same file merged a second time brings nothing (1227, finding 1)', () => {
    const PHOTO = (c: string): string => `data:image/jpeg;base64,/9j/${c.repeat(400)}`;
    const trees = (): { target: StromData; source: StromData } => {
        const people = (birthPlace: string, photo: string): Person[] => [
            person('m', 'Vavřinec', 'Klenovec', { birthDate: '1850', deathDate: '1920', birthPlace, photo }),
            person('w', 'Apolena', 'Hrbolcová', { gender: 'female', birthDate: '1855', deathDate: '1930' }),
        ];
        const target = tree(people('Hrbolce', PHOTO('A')), [['u1', 'm', 'w', []]]);
        const source = tree(people('Klenovec Dolní', PHOTO('B')), [['u9', 'm', 'w', []]]);
        Object.values(target.partnerships)[0].startDate = '1878';
        Object.assign(Object.values(source.partnerships)[0], { startDate: '1880', startPlace: 'Křemenná' });
        return { target, source };
    };
    const planned = (target: StromData, source: StromData, scope: PlanScope, all: 'mine' | 'import' | 'both'): { state: MergeState; plan: MergePlan } => {
        const state = createMergeState(structuredClone(target), structuredClone(source));
        for (const m of state.matches) updateMatchDecision(state, m.incomingId, 'confirm');
        return { state, plan: buildPlan(state, choices(scope, source, { rules: { all } })) };
    };
    const content = (d: StromData): string => JSON.stringify([
        Object.values(d.persons).map(p => [p.birthPlace, p.photo, p.notes, p.events, p.nameVariants]), Object.values(d.partnerships).map(u => [u.startDate, u.startPlace, u.note]),
        Object.values(d.media ?? {}).length,
    ]);

    it.each([['mine', 'b'], ['mine', 'c'], ['import', 'c'], ['both', 'c'], ['both', 'd']] as const)('who is right: %s, scope %s', async (all, scope) => {
        const { target, source } = trees();
        const one = planned(target, source, scope, all);
        expect(one.plan.items.some(i => i.kind === 'couple-fill'), 'the first merge fills the couple in').toBe(true);
        const first = await applyPlan(one.plan, one.state.existingData, one.state.incomingData);
        expect(first.ok).toBe(true);
        const u = Object.values(first.data!.partnerships)[0];
        if (all === 'both') {
            expect(u.note).toContain(strings.mergeWizard.importSays('1880, Křemenná'));
            expect(first.data!.persons['m' as PersonId].events).toHaveLength(1);
        }

        const two = planned(first.data!, source, scope, all);
        expect(two.plan.items.filter(i => i.kind === 'couple-fill'), 'nothing more to fill in').toEqual([]);
        const ctx = { plan: two.plan, counts: planCounts(two.plan), choices: choices(scope, source) };
        // Kept differences of scope c are still the import's to bring (step 4): that is no copy, as before.
        expect(isCopyOfTarget(ctx)).toBe(!(all === 'mine' && scope === 'c'));
        if (all === 'both') return;
        const second = await applyPlan(two.plan, two.state.existingData, two.state.incomingData);
        expect(content(second.data!)).toBe(content(first.data!));
    });

    it('only missing people: the sentence names the option that fills the couple in, with its name on the screen, and only when there is something', () => {
        const { target, source } = trees();
        const line = (t: StromData, src: StromData, scope: PlanScope): string => {
            const { state, plan } = planned(t, src, scope, 'mine');
            const ws = { step: 2, compared: true, state, choices: choices(scope, src) } as unknown as MergeWizardState;
            const copy = isCopyOfTarget({ plan, counts: planCounts(plan), choices: ws.choices });
            expect(copy).toBe(true);
            return taskLine(ws, plan, { copy, path: [1, 2, 5] } as never).state;
        };
        const lang = getCurrentLanguage();
        try {
            for (const l of ['en', 'cs', 'de', 'pl'] as Language[]) {
                setLanguage(l);
                const W = strings.mergeWizard;
                expect(line(target, source, 'a')).toBe(`${W.stateCopy} ${W.stateCopyCouples(W.scopeB)} ${W.stateCopyDiffer(2, W.scopeC)}`);
                expect(W.stateCopyCouples(W.scopeB)).toContain(W.scopeB);
                expect(W.stateCopyDiffer(2, W.scopeC)).toContain(W.scopeC);
                // The couple the same on both sides: nothing any option would fill in.
                expect(line(target, structuredClone(target), 'a')).toBe(W.stateCopy);
            }
        } finally {
            setLanguage(lang);
        }
    });
});
