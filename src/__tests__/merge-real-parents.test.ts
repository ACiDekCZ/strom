/**
 * Unknown parents replaced by real ones (spec 204 §7): "? + ?" of the tree
 * becomes the parents the import knows, for brothers and sisters too, with no
 * "?" left over; it can be kept, and the merge undone gives the "?" back.
 * Where it is not sure who is who, the question stays. Invented persons only.
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createMergeState } from '../merge/matching.js';
import { applyPlan, buildPlan, MergePlan, MergeRecord, planNeedsStep4, PlanScope, WizardChoices } from '../merge/plan.js';
import { applyUndo, undoPreview } from '../merge/undo-plan.js';
import { planList } from '../merge/steps/step5-plan.js';
import { danglingReferences } from '../merge/merge-check.js';
import { hasPairs, wizardPath } from '../merge/wizard-steps.js';
import type { MergeState } from '../merge/types.js';
import { StorageManager } from '../storage.js';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';

const id = (s: string): PersonId => s as PersonId;

function choices(over: Partial<WizardChoices> = {}): WizardChoices {
    return {
        mode: 'add', targetTreeId: 'tree-l' as WizardChoices['targetTreeId'], scope: 'b', swapped: false,
        source: { kind: 'tree', label: 'Lhotečtí', persons: 0 }, targetName: 'Modřínovi', targetFingerprint: 'fp', planId: 'mp-real', createdAt: '2026-05-04T10:00:00.000Z',
        ...over,
    };
}

/** A tree from short lines: people "id sex", families [id, a, b, ...children]. "?…" ids are stand-ins. */
function tree(people: string[], families: string[][]): StromData {
    const data: StromData = { persons: {}, partnerships: {} };
    for (const line of people) {
        const [pid, sex] = line.split(' ');
        const unknown = pid.startsWith('?');
        const p: Person = {
            id: id(pid), firstName: unknown ? '?' : pid.slice(1), lastName: unknown ? '' : 'Lhotecký', isPlaceholder: unknown,
            gender: sex === 'f' ? 'female' : sex === 'm' ? 'male' : 'unknown', partnerships: [], parentIds: [], childIds: [],
        };
        data.persons[p.id] = p;
    }
    for (const [uid, a, b, ...kids] of families) {
        const u: Partnership = { id: uid as PartnershipId, person1Id: id(a), person2Id: id(b), childIds: kids.map(id), status: 'married' };
        data.partnerships[u.id] = u;
        for (const p of [a, b]) { data.persons[id(p)].partnerships.push(u.id); data.persons[id(p)].childIds.push(...u.childIds); }
        for (const k of u.childIds) data.persons[k].parentIds.push(id(a), id(b));
    }
    return data;
}

function stateOf(target: StromData, source: StromData, pairs: Record<string, string>): MergeState {
    const state = createMergeState(target, source);
    state.decisions.clear();
    for (const s of Object.keys(source.persons) as PersonId[]) {
        if (source.persons[s].isPlaceholder) continue;
        state.decisions.set(s, pairs[s] ? { type: 'manual_match', targetId: id(pairs[s]) } : { type: 'reject' });
    }
    delete state.updateOnly;
    return state;
}

const relations = (plan: MergePlan): string[] => plan.items.flatMap(i => i.kind === 'relation' ? [`${i.rel}:${i.choice}`] : []);
const unknown = (d: StromData): string[] => Object.values(d.persons).filter(p => p.isPlaceholder).map(p => p.id).sort();
const names = (d: StromData, pid: string): string[] => d.persons[id(pid)].parentIds.map(p => d.persons[p].firstName).sort();

/** The tree for comparing: no history, no order of keys, no empty extras. */
function bare(d: StromData): unknown {
    return JSON.parse(JSON.stringify({ persons: d.persons, partnerships: d.partnerships }));
}

async function write(target: StromData, source: StromData, pairs: Record<string, string>, over: Partial<WizardChoices> = {}): Promise<{ plan: MergePlan; data: StromData; record: MergeRecord }> {
    const plan = buildPlan(stateOf(target, source, pairs), choices(over));
    const before = structuredClone(target);
    const res = await applyPlan(plan, target, source);
    expect(res.issues).toEqual([]);
    expect(res.ok).toBe(true);
    expect(target).toEqual(before);
    expect([...danglingReferences(res.data).values()].flat()).toEqual([]);
    for (const p of Object.values(res.data.persons)) {
        expect(p.parentIds.length).toBeLessThanOrEqual(2);
        for (const k of p.childIds) expect(res.data.persons[k].parentIds).toContain(p.id);
        for (const u of p.partnerships) expect(res.data.partnerships[u]).toBeTruthy();
    }
    // The merge undone gives the tree as it was.
    const undone = applyUndo(res.record, res.data, { at: '2026-06-01T09:00:00.000Z' });
    expect(undone.kept).toEqual([]);
    expect(undone.record.state).toBe('undone');
    expect(bare(undone.data)).toEqual(bare(before));
    expect(Object.keys(undone.data.persons)).toEqual(Object.keys(before.persons));
    return { plan, data: res.data, record: res.record };
}

beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-05-04T10:00:00Z'));
});
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => { vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never); });

/** The tree: a brother and a sister under "? + ?". */
const siblings = (): StromData => tree(['?q1 m', '?q2 f', 'tBohumila f', 'tRadim m'], [['uq', '?q1', '?q2', 'tBohumila', 'tRadim']]);
/** The import: her parents, and a brother the tree does not have. */
const known = (): StromData => tree(['sBohumila f', 'sMatyáš m', 'sRozálie f', 'sHynek m'], [['us', 'sMatyáš', 'sRozálie', 'sBohumila', 'sHynek']]);

describe('"? + ?" replaced by the real parents', () => {
    it.each(['a', 'b', 'c', 's'] as PlanScope[])('for the brother too, no "?" left, nothing asked (scope %s)', async scope => {
        const t = siblings();
        const { plan, data } = await write(t, known(), { sBohumila: 'tBohumila' }, { scope });
        expect(relations(plan)).toEqual(['unknown-parents:import']);
        expect(unknown(data)).toEqual([]);
        expect(names(data, 'tBohumila')).toEqual(['Matyáš', 'Rozálie']);
        expect(names(data, 'tRadim')).toEqual(['Matyáš', 'Rozálie']);
        const unions = Object.values(data.partnerships);
        expect(unions).toHaveLength(1);
        expect(unions[0].childIds.map(k => data.persons[k].firstName).sort()).toEqual(['Bohumila', 'Hynek', 'Radim']);
        // The way does not get a step for it.
        if (scope === 'a' || scope === 'b') expect(planNeedsStep4(plan)).toBe('skip');
        expect(hasPairs(plan)).toBe(true);
        expect(wizardPath(choices({ scope }), plan)).not.toContain(4);
    });

    it('said in the summary with the names', () => {
        const state = stateOf(siblings(), known(), { sBohumila: 'tBohumila' });
        const group = planList(buildPlan(state, choices()), state).find(g => g.key === 'unknownParents');
        expect(group?.count).toBe(1);
        expect(group?.summary).toContain('“? + ?”');
        expect(group?.summary).toContain('Bohumila');
        expect(group?.lines[0].text).toContain('Matyáš');
        expect(group?.lines[0].text).toContain('Rozálie');
    });

    it('parents already in the tree take the place as well (scope d), their one couple kept', async () => {
        const t = tree(['?q1 m', '?q2 f', 'tBohumila f', 'tMatyáš m', 'tRozálie f', 'tHynek m'],
            [['uq', '?q1', '?q2', 'tBohumila'], ['ut', 'tMatyáš', 'tRozálie', 'tHynek']]);
        const { data } = await write(t, known(), { sBohumila: 'tBohumila', sMatyáš: 'tMatyáš', sRozálie: 'tRozálie' }, { scope: 'd' });
        expect(unknown(data)).toEqual([]);
        expect(Object.keys(data.partnerships)).toEqual(['ut']);
        expect(data.persons[id('tBohumila')].parentIds.sort()).toEqual(['tMatyáš', 'tRozálie']);
    });

    it('kept as "? + ?" when chosen: the tree as before, the parents without a link', async () => {
        const { plan, data } = await write(siblings(), known(), { sBohumila: 'tBohumila' }, { relations: { 'parents|sBohumila': 'mine' } });
        expect(relations(plan)).toEqual(['unknown-parents:mine']);
        expect(unknown(data)).toEqual(['?q1', '?q2']);
        expect(data.persons[id('tBohumila')].parentIds).toEqual(['?q1', '?q2']);
        expect(data.persons[id('tRadim')].parentIds).toEqual(['?q1', '?q2']);
    });

    it('a choice saved for the second child of the family holds for the family (a merge begun in the version before)', () => {
        const s = tree(['sBohumila f', 'sRadim m', 'sMatyáš m', 'sRozálie f'], [['us', 'sMatyáš', 'sRozálie', 'sBohumila', 'sRadim']]);
        const state = stateOf(siblings(), s, { sBohumila: 'tBohumila', sRadim: 'tRadim' });
        expect(relations(buildPlan(state, choices()))).toEqual(['unknown-parents:import']);
        expect(relations(buildPlan(state, choices({ relations: { 'parents|sRadim': 'mine' } })))).toEqual(['unknown-parents:mine']);
    });

    it('a link of the family unticked in the plan keeps the "?"', async () => {
        const { data } = await write(siblings(), known(), { sBohumila: 'tBohumila' }, { offLinks: ['sBohumila<sMatyáš'] });
        expect(unknown(data)).toEqual(['?q1', '?q2']);
    });
});

describe('one of the parents unknown', () => {
    it('the real mother takes the place beside the father both trees know; the couple keeps its place', async () => {
        const t = tree(['tVít m', '?q f', 'tBohumila f', 'tRadim m', 'tEliška f', 'tJan m'],
            [['uq', 'tVít', '?q', 'tBohumila', 'tRadim'], ['u2', 'tVít', 'tEliška', 'tJan']]);
        t.partnerships['uq' as PartnershipId].isPrimary = true;
        const s = tree(['sVít m', 'sRozálie f', 'sBohumila f'], [['us', 'sVít', 'sRozálie', 'sBohumila']]);
        const { data } = await write(t, s, { sBohumila: 'tBohumila', sVít: 'tVít' });
        expect(unknown(data)).toEqual([]);
        expect(names(data, 'tRadim')).toEqual(['Rozálie', 'Vít']);
        const first = data.partnerships[data.persons[id('tVít')].partnerships[0]];
        expect(first.isPrimary).toBe(true);
        expect(first.childIds).toEqual(expect.arrayContaining(['tBohumila', 'tRadim']));
    });

    it('the import knows only the father: he replaces one "?", the other stays the only one', async () => {
        const s = tree(['sBohumila f', 'sMatyáš m', '?p f', 'sHynek m'], [['us', 'sMatyáš', '?p', 'sBohumila', 'sHynek']]);
        const { data } = await write(siblings(), s, { sBohumila: 'tBohumila' });
        expect(unknown(data)).toHaveLength(1);
        for (const k of ['tBohumila', 'tRadim']) expect(names(data, k)).toEqual(['?', 'Matyáš']);
        expect(Object.values(data.partnerships)).toHaveLength(1);
        expect(Object.values(data.partnerships)[0].childIds).toHaveLength(3);
    });

    it('a lone father without a family of his own in the import', async () => {
        const s = tree(['sBohumila f', 'sMatyáš m'], []);
        s.persons[id('sBohumila')].parentIds = [id('sMatyáš')];
        s.persons[id('sMatyáš')].childIds = [id('sBohumila')];
        const { data } = await write(siblings(), s, { sBohumila: 'tBohumila' });
        expect(unknown(data)).toEqual(['?q2']);
        expect(names(data, 'tRadim')).toEqual(['?', 'Matyáš']);
    });

    it('another father than the tree knows stays a question', () => {
        const t = tree(['tVít m', '?q f', 'tBohumila f'], [['uq', 'tVít', '?q', 'tBohumila']]);
        const s = tree(['sMatyáš m', 'sBohumila f'], []);
        s.persons[id('sBohumila')].parentIds = [id('sMatyáš')];
        s.persons[id('sMatyáš')].childIds = [id('sBohumila')];
        expect(relations(buildPlan(stateOf(t, s, { sBohumila: 'tBohumila' }), choices()))).toEqual(['third-parent:mine']);
    });
});

describe('where it is not sure, the question stays and the tree keeps its "?"', () => {
    const cases: Array<[string, (t: StromData, s: StromData) => Record<string, string>]> = [
        ['a "?" with a note', t => { t.persons[id('?q1')].notes = 'A miller'; return {}; }],
        ['a "?" with an occupation', t => { t.persons[id('?q1')].events = [{ id: 'e1', type: 'occupation', value: 'miller' } as never]; return {}; }],
        ['a "?" with a surname', t => { t.persons[id('?q1')].lastName = 'Lhotecký'; return {}; }],
        ['a "?" with parents', t => {
            t.persons[id('tDěd')] = { ...t.persons[id('tRadim')], id: id('tDěd'), parentIds: [], childIds: [id('?q1')] };
            t.persons[id('?q1')].parentIds = [id('tDěd')];
            return {};
        }],
        ['a "?" with a child by another partner', t => {
            const o = tree(['tEliška f', 'tJan m'], []);
            Object.assign(t.persons, o.persons);
            t.partnerships['u2' as PartnershipId] = { id: 'u2' as PartnershipId, person1Id: id('?q1'), person2Id: id('tEliška'), childIds: [id('tJan')], status: 'married' };
            t.persons[id('?q1')].partnerships.push('u2' as PartnershipId);
            t.persons[id('?q1')].childIds.push(id('tJan'));
            t.persons[id('tEliška')].partnerships.push('u2' as PartnershipId);
            t.persons[id('tEliška')].childIds.push(id('tJan'));
            t.persons[id('tJan')].parentIds.push(id('?q1'), id('tEliška'));
            return {};
        }],
        ['a "?" family with a wedding', t => { t.partnerships['uq' as PartnershipId].startDate = '1890'; return {}; }],
        ['a "?" named as a witness elsewhere', t => { t.persons[id('tRadim')].events = [{ id: 'e1', type: 'baptism', participants: [{ role: 'godparent', personId: id('?q1') }] } as never]; return {}; }],
        ['a brother with other parents in the import', (_t, s) => {
            const o = tree(['sRadim m', 'sVít m', 'sEliška f'], [['u3', 'sVít', 'sEliška', 'sRadim']]);
            Object.assign(s.persons, o.persons);
            Object.assign(s.partnerships, o.partnerships);
            return { sRadim: 'tRadim' };
        }],
        ['a half-brother: the same father, another mother', (_t, s) => {
            const o = tree(['sRadim m', 'sEliška f'], []);
            Object.assign(s.persons, o.persons);
            s.partnerships['u3' as PartnershipId] = { id: 'u3' as PartnershipId, person1Id: id('sMatyáš'), person2Id: id('sEliška'), childIds: [id('sRadim')], status: 'married' };
            for (const p of ['sMatyáš', 'sEliška']) { s.persons[id(p)].partnerships.push('u3' as PartnershipId); s.persons[id(p)].childIds.push(id('sRadim')); }
            s.persons[id('sRadim')].parentIds = [id('sMatyáš'), id('sEliška')];
            return { sRadim: 'tRadim' };
        }],
        ['a parent who is a child of the family', () => ({ sMatyáš: 'tRadim' })],
    ];
    it.each(cases)('%s', async (_name, change) => {
        const t = siblings();
        const s = known();
        const more = change(t, s);
        const { plan, data } = await write(t, s, { sBohumila: 'tBohumila', ...more });
        const rel = relations(plan);
        expect(rel.length).toBeGreaterThan(0);
        expect(rel.some(r => r.startsWith('unknown-parents'))).toBe(false);
        expect(rel.every(r => r.endsWith(':mine'))).toBe(true);
        expect(unknown(data)).toEqual(['?q1', '?q2']);
        expect(data.persons[id('tBohumila')].parentIds).toEqual(['?q1', '?q2']);
    });
});

describe('a "?" someone else of the import is joined with by hand', () => {
    it('is that person then, never replaced', async () => {
        const s = known();
        Object.assign(s.persons, tree(['sVít m'], []).persons);
        const { plan, data } = await write(siblings(), s, { sBohumila: 'tBohumila', sVít: '?q1' });
        expect(relations(plan).some(r => r.startsWith('unknown-parents'))).toBe(false);
        expect(data.persons[id('?q1')]).toBeTruthy();
        expect(data.persons[id('tBohumila')].parentIds).toEqual(['?q1', '?q2']);
    });
});

describe('nothing to replace', () => {
    it('"? + ?" in both trees: nothing is added and nothing asked', async () => {
        const s = tree(['?p1 m', '?p2 f', 'sBohumila f', 'sHynek m'], [['us', '?p1', '?p2', 'sBohumila', 'sHynek']]);
        const { plan } = await write(siblings(), s, { sBohumila: 'tBohumila' });
        expect(relations(plan)).toEqual([]);
        expect(plan.items.some(i => i.kind === 'stand-in-fill')).toBe(false);
    });

    it('real parents in the tree, "? + ?" in the import: the tree stays', async () => {
        const t = tree(['tMatyáš m', 'tRozálie f', 'tBohumila f'], [['ut', 'tMatyáš', 'tRozálie', 'tBohumila']]);
        const s = tree(['?p1 m', '?p2 f', 'sBohumila f'], [['us', '?p1', '?p2', 'sBohumila']]);
        const { plan, data } = await write(t, s, { sBohumila: 'tBohumila' });
        expect(relations(plan)).toEqual([]);
        expect(names(data, 'tBohumila')).toEqual(['Matyáš', 'Rozálie']);
        expect(unknown(data)).toEqual([]);
    });
});

describe('undone when a real parent was edited since', () => {
    it.each([['both parents in the import', known()], ['the father alone', (() => {
        const s = tree(['sBohumila f', 'sMatyáš m'], []);
        s.persons[id('sBohumila')].parentIds = [id('sMatyáš')];
        s.persons[id('sMatyáš')].childIds = [id('sBohumila')];
        return s;
    })()]] as Array<[string, StromData]>)('%s: the edited one stays with the children, never three parents, and the choice undoes the rest', async (_name, s) => {
        const t = siblings();
        const { data, record } = await write(t, s, { sBohumila: 'tBohumila' });
        const father = Object.values(data.persons).find(p => p.firstName === 'Matyáš')!;
        const now = structuredClone(data);
        now.persons[father.id].notes = 'Found in the register';
        const first = applyUndo(record, now, { at: '2026-06-01T09:00:00.000Z' });
        expect(undoPreview(record, now).changedSince.map(k => k.person)).toContain(father.id);
        expect(first.data.persons[father.id].notes).toBe('Found in the register');
        for (const k of ['tBohumila', 'tRadim']) {
            const parents = first.data.persons[id(k)].parentIds;
            expect(parents).toContain(father.id);
            expect(parents).toHaveLength(2);
        }
        expect([...danglingReferences(first.data).values()].flat()).toEqual([]);
        expect(unknown(first.data)).toHaveLength(names(first.data, 'tRadim').includes('?') ? 1 : 0);
        expect(first.record.state).toBe('partial');
        for (const p of Object.values(first.data.persons)) for (const u of p.partnerships) expect(first.data.partnerships[u]).toBeTruthy();
        const whole = applyUndo(first.record, first.data, { at: '2026-06-02T09:00:00.000Z', undo: first.kept.map(k => k.id) });
        expect(whole.data.persons[father.id]).toBeUndefined();
        expect(unknown(whole.data)).toEqual(['?q1', '?q2']);
        expect(whole.record.state).toBe('undone');
        expect(bare(whole.data)).toEqual(bare(t));
        for (const k of ['tBohumila', 'tRadim']) expect([...whole.data.persons[id(k)].parentIds].sort()).toEqual(['?q1', '?q2']);
    });
});

describe('undone by parts', () => {
    const parents = (d: StromData, k: string): string[] => [...d.persons[id(k)].parentIds].sort();

    it('both real parents taken back: the "?" come back with their family; the rest later', async () => {
        const t = siblings();
        const { data, record } = await write(t, known(), { sBohumila: 'tBohumila' });
        const own = Object.values(data.persons).filter(p => p.firstName === 'Matyáš' || p.firstName === 'Rozálie').map(p => `p:${p.id}`);
        const part = applyUndo(record, data, { at: '2026-06-01T09:00:00.000Z', only: own });
        expect([...danglingReferences(part.data).values()].flat()).toEqual([]);
        for (const k of ['tBohumila', 'tRadim']) expect(parents(part.data, k)).toEqual(['?q1', '?q2']);
        const rest = applyUndo(part.record, part.data, { at: '2026-06-02T09:00:00.000Z' });
        expect(rest.record.state).toBe('undone');
        expect(bare(rest.data)).toEqual(bare(t));
    });

    it('only the joined sister parted: the family keeps its real parents', async () => {
        const { data, record } = await write(siblings(), known(), { sBohumila: 'tBohumila' });
        const part = applyUndo(record, data, { at: '2026-06-01T09:00:00.000Z', only: ['j:tBohumila'] });
        expect([...danglingReferences(part.data).values()].flat()).toEqual([]);
        for (const k of ['tBohumila', 'tRadim']) expect(names(part.data, k)).toEqual(['Matyáš', 'Rozálie']);
    });
});
