/**
 * The same import merged again with something more in it: what the tree keeps
 * alongside already ("Keep both") is not added a second time, a wedding
 * witness is one person whether written by name or linked, and both go back
 * by Undo. The list of lines not taken over protects the living. Invented
 * persons only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMergeState } from '../merge/matching.js';
import { applyPlan, buildPlan, planCounts, type MergePlan, type PlanRules, type WizardChoices } from '../merge/plan.js';
import * as planExport from '../merge/plan-export.js';
import { applyUndo } from '../merge/undo-plan.js';
import { addPersonMedia, personMedia } from '../media.js';
import { StorageManager } from '../storage.js';
import { setLanguage, strings } from '../strings.js';
import type { MergeRecord, Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';

const id = (s: string): PersonId => s as PersonId;
const PNG = (n: number): string => `data:image/png;base64,${Buffer.from(`invented picture ${n}`).toString('base64')}`;

function person(pid: string, first: string, o: Partial<Person> = {}): Person {
    return { id: id(pid), firstName: first, lastName: 'Modřín', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], deathDate: '1910', ...o };
}
function tree(people: Person[], couple?: Partial<Partnership> & { of: [string, string] }): StromData {
    const data: StromData = { persons: Object.fromEntries(people.map(p => [p.id, p])), partnerships: {} };
    if (couple) {
        const { of, ...rest } = couple;
        const u = { id: `u-${of[0]}` as PartnershipId, person1Id: id(of[0]), person2Id: id(of[1]), childIds: [], status: 'married' as const, ...rest };
        data.partnerships[u.id] = u;
        for (const p of of) data.persons[id(p)].partnerships.push(u.id);
    }
    return data;
}

async function merge(target: StromData, source: StromData, pairs: Record<string, string>, o: Partial<WizardChoices> = {}): Promise<{ plan: MergePlan; data: StromData; record: MergeRecord }> {
    const state = createMergeState(target, source);
    state.decisions.clear();
    for (const s of Object.keys(source.persons)) state.decisions.set(id(s), pairs[s] ? { type: 'manual_match', targetId: id(pairs[s]) } : { type: 'reject' });
    delete state.updateOnly;
    const plan = buildPlan(state, {
        mode: 'add', targetTreeId: 'tree-m' as WizardChoices['targetTreeId'], scope: 'c', swapped: false, source: { kind: 'ged', label: 'modrin.ged', persons: 0 },
        targetName: 'Modřínovi', targetFingerprint: 'fp', planId: `mp-${Object.keys(target.persons).length}`, createdAt: '2026-05-04T10:00:00.000Z',
        rules: { all: 'both' } as PlanRules, ...o,
    });
    const before = structuredClone(target);
    const res = await applyPlan(plan, target, source);
    expect(res.issues).toEqual([]);
    expect(target).toEqual(before);
    return { plan, data: res.data, record: res.record };
}

beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-05-04T10:00:00Z'));
});
afterAll(() => { setLanguage('en'); vi.useRealTimers(); });
beforeEach(() => {
    setLanguage('en');
    vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never);
});

/** The tree's Velemír, and the import's with another birth, death and photo. */
const target = (): StromData => tree([person('t1', 'Velemír', { birthDate: '1850', birthPlace: 'Křemenná', photo: PNG(1) })]);
const source = (o: Partial<Person> = {}): StromData =>
    tree([person('s1', 'Velemír', { birthDate: '1852-03-12', birthPlace: 'Mechová', deathDate: '1911', photo: PNG(2), ...o })]);
const alts = (d: StromData): string[] => (d.persons[id('t1')].events ?? []).filter(e => e.type === 'custom').map(e => `${e.customLabel}|${e.date ?? ''}|${e.place ?? ''}`).sort();
const photos = (d: StromData): number => personMedia(d, id('t1')).length;

describe('"Keep both", the same import merged again', () => {
    it.each(['en', 'cs'] as const)('with something more in it: the alternative records and the photo stay once (second time in %s)', async lang => {
        const first = await merge(target(), source(), { s1: 't1' });
        expect(alts(first.data)).toEqual(['Birth (alternative record)|1852-03-12|Mechová', 'Death (alternative record)|1911|']);
        expect(photos(first.data)).toBe(1);

        setLanguage(lang);
        const again = await merge(first.data, source({ occupation: 'kovář' } as Partial<Person>), { s1: 't1' });
        expect(alts(again.data)).toEqual(alts(first.data));
        expect(photos(again.data)).toBe(1);
        // The plan does not promise a change that does not happen; the differences stay decided as "both".
        expect(planCounts(again.plan).alongside).toBe(0);
        expect(again.plan.items.filter(i => i.kind === 'field-both')).toHaveLength(4);
    });

    it('another value is added: another date, another place of the same date, another photo', async () => {
        const first = await merge(target(), source(), { s1: 't1' });
        const again = await merge(first.data, source({ birthPlace: 'Hrbolce', deathDate: '1912', photo: PNG(3) }), { s1: 't1' });
        expect(alts(again.data)).toEqual(['Birth (alternative record)|1852-03-12|Hrbolce', 'Birth (alternative record)|1852-03-12|Mechová',
            'Death (alternative record)|1911|', 'Death (alternative record)|1912|']);
        expect(photos(again.data)).toBe(2);
        expect(planCounts(again.plan).alongside).toBe(4);
    });

    it('a photo the person already has among their files is not added', async () => {
        const t = target();
        addPersonMedia(t, id('t1'), { id: 'att-own', name: 'own.png', mimeType: 'image/png', dataUrl: PNG(2), sizeBytes: 10, kind: 'photo' });
        expect(photos((await merge(t, source(), { s1: 't1' })).data)).toBe(1);
    });

    it('undo of the second merge leaves what the first one added', async () => {
        const first = await merge(target(), source(), { s1: 't1' });
        const again = await merge(first.data, source({ birthPlace: 'Hrbolce' }), { s1: 't1' });
        expect(alts(again.data)).toHaveLength(3);
        expect(undone(again)).toEqual(first.data);
    });
});

/** The tree without what the merge did. */
function undone(m: { data: StromData; record: MergeRecord }): StromData {
    const { data, kept } = applyUndo(m.record, structuredClone(m.data));
    expect(kept).toEqual([]);
    delete data.merges;
    return data;
}

describe('a wedding witness written by name and as a person', () => {
    const couple = (a: string, b: string, participants: Partnership['participants']): Partial<Partnership> & { of: [string, string] } => ({ of: [a, b], startDate: '1878', participants });
    const base = (participants?: Partnership['participants']): StromData =>
        tree([person('t1', 'Velemír'), person('t2', 'Dobroslava', { gender: 'female' })], couple('t1', 't2', participants));
    const file = (note?: string): StromData => tree([person('s1', 'Velemír'), person('s2', 'Dobroslava', { gender: 'female' }), person('s3', 'Kojata')],
        couple('s1', 's2', [{ id: 'w1', role: 'witness', personId: id('s3'), ...(note ? { note } : {}) }]));
    const both = { s1: 't1', s2: 't2' };
    const witnesses = (d: StromData): Partnership['participants'] => d.partnerships['u-t1' as PartnershipId].participants;

    it('left out the first time and added the second: one witness, now linked; undo gives the name back', async () => {
        const first = await merge(base(), file(), both, { leftOut: [id('s3')] });
        expect(witnesses(first.data)).toEqual([expect.objectContaining({ role: 'witness', name: 'Kojata Modřín' })]);
        expect(witnesses(first.data)![0].personId).toBeUndefined();
        const again = await merge(first.data, file('soused'), both);
        expect(witnesses(again.data)).toHaveLength(1);
        const w = witnesses(again.data)![0];
        expect(again.data.persons[w.personId!].firstName).toBe('Kojata');
        expect(w.note).toBe('soused');
        expect(witnesses(undone(again))).toEqual(witnesses(first.data));
        // And left out again: still the one.
        expect(witnesses((await merge(again.data, file('soused'), both, { leftOut: [id('s3')] })).data)).toEqual(witnesses(again.data));
    });

    it('another name, another role, another note or a person the name is not stays a witness of its own', async () => {
        for (const own of [
            { id: 'o', role: 'witness', name: 'Kvido Modřín' }, { id: 'o', role: 'officiant', name: 'Kojata Modřín' }, { id: 'o', role: 'witness', name: 'Kojata Modřín', note: 'mlynář' },
        ] as NonNullable<Partnership['participants']>) {
            const after = witnesses((await merge(base([own]), file('soused'), both)).data)!;
            expect(after).toHaveLength(2);
            expect(after[0]).toEqual(own);
        }
        const t = base([{ id: 'o', role: 'witness', name: 'Kojata Modřín', linkRejected: [id('t3')] }]);
        t.persons[id('t3')] = person('t3', 'Kojata');
        expect(witnesses((await merge(t, file(), { ...both, s3: 't3' })).data)).toHaveLength(2);
    });

    it('a father and a son of one name, one linked and one by name only, stay two', async () => {
        const f = file();
        f.partnerships['u-s1' as PartnershipId].participants!.push({ id: 'w2', role: 'witness', name: 'Kojata Modřín' });
        const first = await merge(base(), f, both);
        expect(witnesses(first.data)).toHaveLength(2);
        expect(witnesses((await merge(base([{ id: 'o', role: 'witness', name: 'Kojata Modřín' }]), f, both)).data)).toHaveLength(2);
    });
});

describe('the saved list of lines not taken over', () => {
    const dropped = [{ tag: 'FOOX', count: 2, example: 'Lubor Jilemnický: pila v Mechové', label: 'Dílna, Lubor Jilemnický' }];
    const list = (birthDate: string, deathDate?: string): string => planExport.exportNotTaken('Lubor_Jilemnický.ged', dropped, {
        source: tree([{ ...person('s1', 'Lubor', { birthDate, deathDate }), lastName: 'Jilemnický' }]), target: tree([]), year: 2026,
    });

    it('names no living person: no first value, the name in the label and the file name shortened', () => {
        const text = list('1990-02-03');
        expect(text).not.toMatch(/Lubor|Jilemnický|pila/);
        expect(text).toContain('FOOX');
        expect(text).toContain('2×');
        expect(text).toContain('Dílna');
    });

    it('with nobody living in the file it is written whole', () => {
        const text = list('1850', '1910');
        expect(text).toContain(strings.mergeWizard.notTakenItem('FOOX – Dílna, Lubor Jilemnický', 2, dropped[0].example));
        expect(text.split('\n')[0]).toContain('Lubor_Jilemnický.ged');
    });
});
